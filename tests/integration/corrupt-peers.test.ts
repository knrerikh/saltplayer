import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from 'vitest';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as http from 'http';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
// Not a direct dependency: the wire is what WebTorrent itself speaks, so the liar
// speaks the real protocol.
import Wire from 'bittorrent-protocol';
import { hostMediaTools } from '@/main/media-tools';
import { FALLBACK_TRACKERS, TorrentEngine } from '@/main/torrent';
import { StorageManager } from '@/main/storage';
import { IPC_CHANNELS } from '@/shared/types';

const send = vi.fn();

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: vi.fn(() => [{ webContents: { send } }]) },
}));

const PIECE_LENGTH = 16 * 1024;
const TEST_TIMEOUT_MS = 90_000;
const BAN_TIMEOUT_MS = 40_000;
/** How long a connection that must not happen is given to show up. */
const QUIET_PERIOD_MS = 2_500;
/** The honest seed is slow on purpose, so the liar's blocks arrive first. */
const HONEST_UPLOAD_LIMIT = 1024 * 1024;
const HONEST_SEED_DELAY_MS = 300;

/** The honest seed on IPv6 loopback and the liar on IPv4 loopback: bans are by IP. */
const HONEST_HOST = '::1';
const LIAR_HOST = '127.0.0.1';

interface Fixture {
  filePath: string;
  bytes: Buffer;
  torrentPath: string;
  infoHash: string;
}

/** Speaks BitTorrent, advertises everything and answers every request with inverted bytes. */
class LyingPeer {
  readonly connections: net.Socket[] = [];
  blocksServed = 0;
  private readonly server = net.createServer((socket) => this.accept(socket));
  private readonly files = new Map<string, Buffer>();

  get connectionCount(): number {
    return this.connections.length;
  }

  get port(): number {
    return (this.server.address() as net.AddressInfo).port;
  }

  get address(): string {
    return `${LIAR_HOST}:${this.port}`;
  }

  serve(fixture: Fixture): void {
    this.files.set(fixture.infoHash, fixture.bytes);
  }

  listen(): Promise<void> {
    return new Promise((resolve) => this.server.listen(0, LIAR_HOST, resolve));
  }

  close(): void {
    this.connections.forEach((socket) => socket.destroy());
    this.server.close();
  }

  private accept(socket: net.Socket): void {
    this.connections.push(socket);
    socket.on('error', () => {});

    const wire = new Wire();
    socket.pipe(wire as unknown as NodeJS.WritableStream).pipe(socket);
    wire.on('error', () => socket.destroy());

    wire.once('handshake', (infoHash: string) => {
      const bytes = this.files.get(infoHash);
      if (!bytes) return socket.destroy();

      wire.handshake(infoHash, Buffer.alloc(20, 7));
      const pieces = Math.ceil(bytes.length / PIECE_LENGTH);
      const bitfield = Buffer.alloc(Math.ceil(pieces / 8));
      for (let i = 0; i < pieces; i++) bitfield[i >> 3] |= 0x80 >> (i % 8);
      wire.bitfield(bitfield);
      // Like a real peer: unchoke on interest, or WebTorrent never sees it and drops us as choked.
      wire.on('interested', () => wire.unchoke());

      wire.on('request', (index: number, offset: number, length: number, respond: (err: Error | null, data?: Buffer) => void) => {
        const start = index * PIECE_LENGTH + offset;
        const altered = Buffer.from(bytes.subarray(start, start + length));
        for (let i = 0; i < altered.length; i++) altered[i] ^= 0xff;
        this.blocksServed++;
        respond(null, altered);
      });
    });
  }
}

/**
 * WebTorrent v2 is ESM, and its WebRTC polyfill needs a native binary the repository
 * does not build; torrent.ts stubs it the same way.
 */
async function loadWebTorrent(): Promise<any> {
  const Module = require('module') as { _load: (request: string, ...rest: unknown[]) => unknown };
  const originalLoad = Module._load;
  const stub = new Proxy({}, { get: () => function Noop() { return new Proxy({}, { get: () => () => {} }); } });
  Module._load = function (this: unknown, request: string, ...rest: unknown[]) {
    return request.includes('node_datachannel.node') ? stub : originalLoad.call(this, request, ...rest);
  };
  try {
    const module = await import('webtorrent');
    return await module.default;
  } finally {
    Module._load = originalLoad;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readAll(url: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => resolve(Buffer.concat(chunks)));
        res.on('error', reject);
      })
      .on('error', reject);
  });
}

/** The raw stream of the current torrent, without the query the player adds. */
async function streamUrl(): Promise<string> {
  const url = await vi.waitFor(
    () => {
      const call = send.mock.calls.filter(([name]) => name === IPC_CHANNELS.VIDEO_URL).pop();
      if (!call) throw new Error('No video URL sent yet');
      return new URL(call[1] as string);
    },
    { timeout: 30_000 },
  );
  url.search = '';
  return url.toString();
}

describe('Peers that send corrupt data (#126)', () => {
  let dir: string;
  let fixtures: Fixture[];
  let seeder: any;
  let honestWireClosings: number;
  let liar: LyingPeer;
  let liarDisconnected: boolean;
  let engines: TorrentEngine[];

  /** A few MB of high-bitrate noisy video: a couple of hundred pieces of 16 KB. */
  function generateVideo(name: string, seconds: number): string {
    const filePath = path.join(dir, name);
    execFileSync(hostMediaTools().ffmpeg, [
      '-v', 'error',
      '-f', 'lavfi', '-i', `testsrc2=duration=${seconds}:size=640x360:rate=25`,
      '-vf', 'noise=alls=60:allf=t',
      // moov first: ffprobe on a stream that is still downloading cannot seek to the end.
      '-c:v', 'mpeg4', '-b:v', '6M', '-an', '-movflags', '+faststart',
      filePath,
    ]);
    return filePath;
  }

  async function seed(filePath: string): Promise<Fixture> {
    const torrent: any = await new Promise((resolve) =>
      seeder.seed(filePath, { pieceLength: PIECE_LENGTH, announce: [] }, resolve),
    );
    torrent.on('wire', (wire: any) => wire.on('close', () => { honestWireClosings++; }));
    const torrentPath = path.join(dir, `${torrent.infoHash}.torrent`);
    fs.writeFileSync(torrentPath, torrent.torrentFile);
    const fixture = { filePath, bytes: fs.readFileSync(filePath), torrentPath, infoHash: torrent.infoHash };
    liar.serve(fixture);
    return fixture;
  }

  beforeAll(async () => {
    // The test brings its own peers. An announce to a public tracker that is cut short
    // rejects inside bittorrent-tracker, unhandled, and fails the run.
    FALLBACK_TRACKERS.length = 0;
    // Not `saltplayer-*`: StorageManager deletes those as stale sessions, even mid-test.
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corrupt-peers-test-'));
    fs.mkdirSync(path.join(dir, 'sessions'));
    const files = [generateVideo('first.mp4', 1.5), generateVideo('second.mp4', 1.2)];

    const WebTorrent = await loadWebTorrent();
    seeder = new WebTorrent({
      dht: false, tracker: false, lsd: false, utp: false, webSeeds: false,
      uploadLimit: HONEST_UPLOAD_LIMIT,
    });
    await new Promise<void>((resolve) => (seeder.listening ? resolve() : seeder.once('listening', resolve)));

    liar = new LyingPeer();
    await liar.listen();
    honestWireClosings = 0;
    fixtures = [];
    for (const file of files) fixtures.push(await seed(file));
  }, 60_000);

  beforeEach(() => {
    engines = [];
    liarDisconnected = false;
  });

  afterEach(async () => {
    await Promise.all(engines.map((engine) => engine.destroy()));
    send.mockClear();
    resetLiar();
  });

  afterAll(async () => {
    liar?.close();
    if (seeder) await new Promise<void>((resolve) => seeder.destroy(() => resolve()));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  /** Downloads go under the test's own dir, so they are removed with the fixtures. */
  function newEngine(): TorrentEngine {
    const engine = new TorrentEngine(new StorageManager({ baseDir: path.join(dir, 'sessions') }));
    engines.push(engine);
    return engine;
  }

  /**
   * Notes when the leecher closes its connection to the liar. Watched on the leecher's
   * own socket: with unsent data queued, macOS may tell the liar only seconds later, when
   * the download is over. A finished torrent drops the peers it no longer needs, which is
   * not a ban, so only a close during the download counts.
   */
  function watchLiarConnection(torrent: any): void {
    torrent.on('wire', (wire: any, peerId: string) => {
      if (wire.remoteAddress !== LIAR_HOST) return;
      torrent._peers.get(peerId).conn.once('close', () => {
        if (!torrent.done) liarDisconnected = true;
      });
    });
  }

  /** The honest seed joins `honestDelay` ms after the liar, so the liar's blocks come first. */
  async function addPeers(engine: TorrentEngine, withLiar: boolean, honestDelay = HONEST_SEED_DELAY_MS): Promise<void> {
    const torrent = (engine as any).currentTorrent;
    if (withLiar) {
      watchLiarConnection(torrent);
      torrent.addPeer(liar.address);
      await sleep(honestDelay);
    }
    torrent.addPeer(`[${HONEST_HOST}]:${seeder.torrentPort}`);
  }

  function liarGetsDisconnected(): Promise<void> {
    return vi.waitFor(
      () => {
        if (liar.blocksServed === 0) throw new Error('The liar never served a block: the harness is not exercising a ban');
        if (!liarDisconnected) throw new Error('The leecher never closed the liar connection: not banned');
      },
      { timeout: BAN_TIMEOUT_MS, interval: 200 },
    );
  }

  /** The leecher must not reach the liar's server, however long it is given. */
  async function expectNoNewConnection(engine: TorrentEngine): Promise<void> {
    const torrent = (engine as any).currentTorrent;
    // A finished torrent connects to no one, which would make this pass for nothing.
    expect(torrent.done).toBe(false);
    const before = liar.connectionCount;
    torrent.addPeer(liar.address);
    await sleep(QUIET_PERIOD_MS);
    expect(liar.connectionCount).toBe(before);
  }

  function resetLiar(): void {
    liar.connections.splice(0).forEach((socket) => socket.destroy());
    liar.blocksServed = 0;
  }

  async function startAndRead(fixture: Fixture, withLiar: boolean): Promise<{ engine: TorrentEngine; data: Promise<Buffer> }> {
    const engine = newEngine();
    await engine.load(fixture.torrentPath);
    // The URL is sent only once the engine has probed the stream, which needs data.
    await addPeers(engine, withLiar);
    const data = readAll(await streamUrl());
    data.catch(() => {}); // an engine torn down after a failed assertion aborts the read
    return { engine, data };
  }

  it('bans a peer that sends altered data and keeps the honest seed', async () => {
    const [first] = fixtures;
    const closingsBefore = honestWireClosings;
    const { data } = await startAndRead(first, true);

    await liarGetsDisconnected();
    const received = await data;

    expect(received.equals(first.bytes)).toBe(true);
    expect(honestWireClosings).toBe(closingsBefore);
  }, TEST_TIMEOUT_MS);

  it('bans no one when the only peer is honest', async () => {
    const [first] = fixtures;
    const closingsBefore = honestWireClosings;
    const { data } = await startAndRead(first, false);

    const received = await data;

    expect(received.equals(first.bytes)).toBe(true);
    expect(honestWireClosings).toBe(closingsBefore);
    expect(liar.connectionCount).toBe(0);
  }, TEST_TIMEOUT_MS);

  it('does not connect again to a banned peer offered for the same torrent', async () => {
    const [first] = fixtures;
    const { engine, data } = await startAndRead(first, true);
    await liarGetsDisconnected();

    await expectNoNewConnection(engine);
    await data;
  }, TEST_TIMEOUT_MS);

  it('does not connect to a banned peer for another torrent in the same session', async () => {
    const [first, second] = fixtures;
    const { engine, data } = await startAndRead(first, true);
    await liarGetsDisconnected();
    await data;

    // The first torrent's stream URL is gone with its server.
    send.mockClear();
    await engine.load(second.torrentPath);
    // The URL is sent only once the engine has probed the stream, which needs data.
    (engine as any).currentTorrent.addPeer(`[${HONEST_HOST}]:${seeder.torrentPort}`);
    const secondData = readAll(await streamUrl());
    secondData.catch(() => {});

    await expectNoNewConnection(engine);
    expect((await secondData).equals(second.bytes)).toBe(true);
  }, TEST_TIMEOUT_MS);

  it('may connect to the banned peer again in a new session', async () => {
    const [first, second] = fixtures;
    const { data } = await startAndRead(first, true);
    await liarGetsDisconnected();
    await data;
    await Promise.all(engines.splice(0).map((engine) => engine.destroy()));
    send.mockClear();
    const connectionsBefore = liar.connectionCount;

    const fresh = newEngine();
    await fresh.load(second.torrentPath);
    (fresh as any).currentTorrent.addPeer(liar.address);

    await vi.waitFor(
      () => expect(liar.connectionCount).toBeGreaterThan(connectionsBefore),
      { timeout: 15_000, interval: 200 },
    );
  }, TEST_TIMEOUT_MS);
});
