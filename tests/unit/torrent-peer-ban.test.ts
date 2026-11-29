import { describe, it, expect, vi } from 'vitest';
import { EventEmitter } from 'events';

const ctor = vi.hoisted(() => vi.fn());

vi.mock('webtorrent', () => {
  function MockWebTorrent(this: any, opts: any) {
    ctor(opts);
    this.on = vi.fn();
  }
  return { default: MockWebTorrent, WebTorrent: MockWebTorrent };
});

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: vi.fn(() => []) } }));

const BLOCK = 16 * 1024;

async function createEngine(): Promise<any> {
  const { TorrentEngine } = await import('@/main/torrent');
  return new TorrentEngine({ ensureInitialized: vi.fn(), getTempDir: vi.fn() } as any);
}

function mockTorrent(): any {
  const torrent: any = new EventEmitter();
  torrent.store = { get: vi.fn((_i: number, _r: unknown, cb: any) => cb(null, Buffer.alloc(BLOCK, 1))) };
  torrent.pieceLength = BLOCK;
  torrent.lastPieceLength = BLOCK;
  torrent.pieces = [null, null];
  torrent.bitfield = { get: () => false };
  torrent.wires = [];
  torrent.removePeer = vi.fn();
  torrent.originalAddPeer = vi.fn(() => ({}));
  torrent._addPeer = torrent.originalAddPeer;
  return torrent;
}

function mockWire(remoteAddress: string, type = 'tcpOutgoing'): any {
  const wire: any = new EventEmitter();
  Object.assign(wire, { remoteAddress, type, destroy: vi.fn() });
  return wire;
}

/** A liar and an honest peer both sent block 0 of piece 0; the piece verified. */
function exposeLiar(torrent: any, liar: any, liarPeerId = '1.2.3.4:6881'): void {
  const honest = mockWire('10.0.0.2');
  torrent.emit('wire', honest, '10.0.0.2:6881');
  torrent.emit('wire', liar, liarPeerId);
  liar.emit('piece', 0, 0, Buffer.alloc(BLOCK, 2));
  honest.emit('piece', 0, 0, Buffer.alloc(BLOCK, 1));
  torrent.emit('verified', 0);
}

describe('TorrentEngine peer bans (#126)', () => {
  it('gives the client a blocked list that starts empty', async () => {
    const engine = await createEngine();

    await engine.initializeClient();

    expect(engine.client.blocked.contains('1.2.3.4')).toBe(false);
  });

  it('bans and disconnects a peer that sent a corrupt block', async () => {
    const engine = await createEngine();
    await engine.initializeClient();
    const torrent = mockTorrent();
    const liar = mockWire('1.2.3.4');
    engine.banCorruptPeers(torrent);

    exposeLiar(torrent, liar);

    expect(liar.destroy).toHaveBeenCalled();
    expect(engine.client.blocked.contains('1.2.3.4')).toBe(true);
    expect(engine.client.blocked.contains('10.0.0.2')).toBe(false);
  });

  it("closes the liar's connection at once instead of letting the wire wind down", async () => {
    const engine = await createEngine();
    await engine.initializeClient();
    const torrent = mockTorrent();
    engine.banCorruptPeers(torrent);

    exposeLiar(torrent, mockWire('1.2.3.4'), '1.2.3.4:6881');

    expect(torrent.removePeer).toHaveBeenCalledWith('1.2.3.4:6881');
    expect(torrent.removePeer).not.toHaveBeenCalledWith('10.0.0.2:6881');
  });

  it('destroys a lying wire that has no address without touching the list', async () => {
    const engine = await createEngine();
    await engine.initializeClient();
    const torrent = mockTorrent();
    const liar = mockWire('');
    delete liar.remoteAddress;
    engine.banCorruptPeers(torrent);

    exposeLiar(torrent, liar);

    expect(liar.destroy).toHaveBeenCalled();
    expect(engine.client.blocked.contains('10.0.0.2')).toBe(false);
  });

  it('destroys the other live wires from a banned IP', async () => {
    const engine = await createEngine();
    await engine.initializeClient();
    const torrent = mockTorrent();
    const sibling = mockWire('1.2.3.4');
    const bystander = mockWire('10.0.0.3');
    torrent.wires.push(sibling, bystander);
    engine.banCorruptPeers(torrent);

    exposeLiar(torrent, mockWire('::ffff:1.2.3.4'));

    expect(sibling.destroy).toHaveBeenCalled();
    expect(bystander.destroy).not.toHaveBeenCalled();
  });

  it('disconnects every wire of the banned IP even when removing one shortens torrent.wires', async () => {
    const engine = await createEngine();
    await engine.initializeClient();
    const torrent = mockTorrent();
    const siblings = [mockWire('1.2.3.4'), mockWire('1.2.3.4'), mockWire('1.2.3.4')];
    siblings.forEach((wire, i) => { wire.peerId = `1.2.3.4:${7000 + i}`; torrent.wires.push(wire); });
    torrent.removePeer = vi.fn((id: string) => {
      const at = torrent.wires.findIndex((w: any) => w.peerId === id);
      if (at >= 0) torrent.wires.splice(at, 1);
    });
    engine.banCorruptPeers(torrent);
    siblings.forEach((wire) => torrent.emit('wire', wire, wire.peerId));

    exposeLiar(torrent, mockWire('1.2.3.4'), '1.2.3.4:6881');

    siblings.forEach((wire) => expect(torrent.removePeer).toHaveBeenCalledWith(wire.peerId));
  });

  it('drops queued connections to the banned IP and keeps the others', async () => {
    const engine = await createEngine();
    await engine.initializeClient();
    const torrent = mockTorrent();
    const queuedBanned = { id: '1.2.3.4:7000', addr: '1.2.3.4:7000' };
    const queuedOther = { id: '[::1]:7000', addr: '[::1]:7000' };
    torrent._queue = [queuedBanned, queuedOther];
    engine.banCorruptPeers(torrent);

    exposeLiar(torrent, mockWire('1.2.3.4'), '1.2.3.4:6881');

    expect(torrent._queue).toEqual([queuedOther]);
    expect(torrent.removePeer).toHaveBeenCalledWith('1.2.3.4:7000');
    expect(torrent.removePeer).not.toHaveBeenCalledWith('[::1]:7000');
  });

  it('destroys a banned peer that connects to the player', async () => {
    const engine = await createEngine();
    await engine.initializeClient();
    const torrent = mockTorrent();
    engine.banCorruptPeers(torrent);
    exposeLiar(torrent, mockWire('1.2.3.4'));

    const incoming = mockWire('::ffff:1.2.3.4', 'tcpIncoming');
    torrent.emit('wire', incoming);

    expect(incoming.destroy).toHaveBeenCalled();
  });

  it('does not reconnect to a banned peer, but still connects to others', async () => {
    const engine = await createEngine();
    await engine.initializeClient();
    const torrent = mockTorrent();
    const originalAddPeer = torrent.originalAddPeer;
    engine.banCorruptPeers(torrent);
    exposeLiar(torrent, mockWire('1.2.3.4'));

    expect(torrent._addPeer('1.2.3.4:6881', 'tcp')).toBeNull();
    expect(torrent._addPeer('10.0.0.2:6881', 'tcp')).not.toBeNull();
    expect(originalAddPeer).toHaveBeenCalledTimes(1);
  });

  it('keeps the bans for the next torrent but not for a new engine', async () => {
    const engine = await createEngine();
    await engine.initializeClient();
    const first = mockTorrent();
    engine.banCorruptPeers(first);
    exposeLiar(first, mockWire('1.2.3.4'));

    const second = mockTorrent();
    engine.banCorruptPeers(second);
    expect(second._addPeer('1.2.3.4:6881', 'tcp')).toBeNull();

    const fresh = await createEngine();
    await fresh.initializeClient();
    expect(fresh.client.blocked.contains('1.2.3.4')).toBe(false);
  });
});
