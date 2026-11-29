import { describe, it, expect, vi } from 'vitest';
import { EventEmitter } from 'events';
import { trackCorruptPeers, MAX_TRACKED_PIECES } from '@/main/corrupt-peers';

const PIECE_COUNT = 2000;

const BLOCK = 16 * 1024;
/** The first offset past the end of the 2-block pieces of these tests. */
const PIECE_LENGTH_FOR_TEST = 2 * BLOCK;
const GOOD = Buffer.alloc(BLOCK, 1);
const BAD = Buffer.alloc(BLOCK, 2);

class FakeWire extends EventEmitter {
  constructor(readonly name: string, readonly type = 'tcpOutgoing') {
    super();
  }
}

class FakeTorrent extends EventEmitter {
  pieceLength = BLOCK * 2;
  lastPieceLength = BLOCK * 2;
  pieces: unknown[] = new Array(PIECE_COUNT).fill(null);
  verifiedPieces = new Set<number>();
  bitfield = { get: (index: number) => this.verifiedPieces.has(index) };
  stored = new Map<string, Buffer>();
  readError: Error | null = null;
  store = {
    get: vi.fn((index: number, range: { offset: number; length: number }, cb: (err: Error | null, data?: Buffer) => void) => {
      if (this.readError) return cb(this.readError);
      cb(null, this.stored.get(`${index}:${range.offset}`));
    }),
  };

  connect(name: string, type?: string): FakeWire {
    const wire = new FakeWire(name, type);
    this.emit('wire', wire);
    return wire;
  }

  verify(index: number, blocks: Record<number, Buffer> = { 0: GOOD, [BLOCK]: GOOD }): void {
    for (const [offset, data] of Object.entries(blocks)) this.stored.set(`${index}:${offset}`, data);
    this.verifiedPieces.add(index);
    this.emit('verified', index);
  }
}

function setup() {
  const torrent = new FakeTorrent();
  const ban = vi.fn();
  trackCorruptPeers(torrent as any, ban);
  return { torrent, ban };
}

describe('trackCorruptPeers', () => {
  it('bans a peer whose block differs from the verified piece', () => {
    const { torrent, ban } = setup();
    const liar = torrent.connect('liar');
    const honest = torrent.connect('honest');

    liar.emit('piece', 3, 0, BAD);
    honest.emit('piece', 3, 0, GOOD);
    honest.emit('piece', 3, BLOCK, GOOD);
    torrent.verify(3);

    expect(ban).toHaveBeenCalledTimes(1);
    expect(ban).toHaveBeenCalledWith(liar, 3);
  });

  it('keeps an honest peer that shared the piece with a liar', () => {
    const { torrent, ban } = setup();
    const liar = torrent.connect('liar');
    const honest = torrent.connect('honest');

    liar.emit('piece', 0, 0, BAD);
    liar.emit('piece', 0, BLOCK, BAD);
    honest.emit('piece', 0, 0, GOOD);
    honest.emit('piece', 0, BLOCK, GOOD);
    torrent.verify(0);

    expect(ban.mock.calls.map(([wire]) => wire.name)).toEqual(['liar']);
  });

  it('bans a peer once however many blocks were wrong', () => {
    const { torrent, ban } = setup();
    const liar = torrent.connect('liar');
    const honest = torrent.connect('honest');

    liar.emit('piece', 0, 0, BAD);
    liar.emit('piece', 0, BLOCK, BAD);
    honest.emit('piece', 0, 0, GOOD);
    honest.emit('piece', 0, BLOCK, GOOD);
    torrent.verify(0);

    expect(ban).toHaveBeenCalledTimes(1);
  });

  it('bans no one when two peers send the same good block', () => {
    const { torrent, ban } = setup();
    const a = torrent.connect('a');
    const b = torrent.connect('b');

    a.emit('piece', 1, 0, GOOD);
    b.emit('piece', 1, 0, GOOD);
    a.emit('piece', 1, BLOCK, GOOD);
    torrent.verify(1);

    expect(ban).not.toHaveBeenCalled();
  });

  it('does not read the store when all digests agree', () => {
    const { torrent } = setup();
    const a = torrent.connect('a');
    const b = torrent.connect('b');

    a.emit('piece', 1, 0, GOOD);
    b.emit('piece', 1, 0, GOOD);
    torrent.verify(1);

    expect(torrent.store.get).not.toHaveBeenCalled();
  });

  it('reads only the offsets whose digests differ', () => {
    const { torrent } = setup();
    const liar = torrent.connect('liar');
    const honest = torrent.connect('honest');

    liar.emit('piece', 0, 0, BAD);
    honest.emit('piece', 0, 0, GOOD);
    honest.emit('piece', 0, BLOCK, GOOD);
    torrent.verify(0);

    expect(torrent.store.get).toHaveBeenCalledTimes(1);
    expect(torrent.store.get).toHaveBeenCalledWith(0, { offset: 0, length: BLOCK }, expect.any(Function));
  });

  it('ignores web seeds', () => {
    const { torrent, ban } = setup();
    const seed = torrent.connect('seed', 'webSeed');
    const honest = torrent.connect('honest');

    seed.emit('piece', 0, 0, BAD);
    honest.emit('piece', 0, 0, GOOD);
    torrent.verify(0);

    expect(ban).not.toHaveBeenCalled();
  });

  it('bans no one when the store cannot be read, and forgets the piece', () => {
    const { torrent, ban } = setup();
    const liar = torrent.connect('liar');
    const honest = torrent.connect('honest');
    liar.emit('piece', 0, 0, BAD);
    honest.emit('piece', 0, 0, GOOD);
    torrent.readError = new Error('file truncated');

    torrent.verify(0);
    torrent.readError = null;
    torrent.verify(0);

    expect(ban).not.toHaveBeenCalled();
    expect(torrent.store.get).toHaveBeenCalledTimes(1);
  });

  it('forgets a piece once it is verified', () => {
    const { torrent, ban } = setup();
    const liar = torrent.connect('liar');
    const honest = torrent.connect('honest');
    liar.emit('piece', 0, 0, BAD);
    honest.emit('piece', 0, 0, GOOD);
    torrent.verify(0);
    ban.mockClear();

    torrent.verify(0);

    expect(ban).not.toHaveBeenCalled();
  });

  it('keeps records for a bounded number of pieces, oldest first out', () => {
    const { torrent, ban } = setup();
    const liar = torrent.connect('liar');
    const honest = torrent.connect('honest');
    liar.emit('piece', 0, 0, BAD);
    honest.emit('piece', 0, 0, GOOD);
    for (let index = 1; index <= MAX_TRACKED_PIECES; index++) honest.emit('piece', index, 0, GOOD);

    torrent.verify(0);
    expect(ban).not.toHaveBeenCalled();

    liar.emit('piece', MAX_TRACKED_PIECES, 0, BAD);
    torrent.verify(MAX_TRACKED_PIECES);
    expect(ban).toHaveBeenCalledWith(liar, MAX_TRACKED_PIECES);
  });

  it('judges a wire that connected before the metadata arrived', () => {
    const torrent = new FakeTorrent();
    const metadata = torrent.pieces;
    torrent.pieces = [];
    const ban = vi.fn();
    trackCorruptPeers(torrent as any, ban);
    const liar = torrent.connect('liar');
    const honest = torrent.connect('honest');

    torrent.pieces = metadata;
    liar.emit('piece', 0, 0, BAD);
    honest.emit('piece', 0, 0, GOOD);
    torrent.verify(0);

    expect(ban).toHaveBeenCalledWith(liar, 0);
  });

  it('ignores blocks that are not the shape WebTorrent requests', () => {
    const { torrent, ban } = setup();
    const honest = torrent.connect('honest');
    const odd = torrent.connect('odd');

    honest.emit('piece', 0, 0, GOOD);
    odd.emit('piece', 0, 0, Buffer.alloc(100, 9));
    odd.emit('piece', 0, 100, Buffer.alloc(BLOCK, 9));
    torrent.verify(0);

    expect(ban).not.toHaveBeenCalled();
    expect(torrent.store.get).not.toHaveBeenCalled();
  });

  it('expects the shorter length for the last piece', () => {
    const { torrent, ban } = setup();
    torrent.lastPieceLength = 1000;
    const last = PIECE_COUNT - 1;
    const liar = torrent.connect('liar');
    const honest = torrent.connect('honest');

    liar.emit('piece', last, 0, Buffer.alloc(1000, 2));
    honest.emit('piece', last, 0, Buffer.alloc(1000, 1));
    honest.emit('piece', last, 0, GOOD); // a full block does not fit the last piece
    torrent.verify(last, { 0: Buffer.alloc(1000, 1) });

    expect(ban).toHaveBeenCalledTimes(1);
    expect(ban).toHaveBeenCalledWith(liar, last);
  });

  it('ignores a piece index out of range', () => {
    const { torrent, ban } = setup();
    const a = torrent.connect('a');
    const b = torrent.connect('b');

    for (const index of [PIECE_COUNT, -1]) {
      a.emit('piece', index, 0, BAD);
      b.emit('piece', index, 0, GOOD);
    }
    torrent.verify(PIECE_COUNT);
    torrent.verify(-1);

    expect(ban).not.toHaveBeenCalled();
  });

  it('does not record blocks of a piece that is already verified', () => {
    const { torrent, ban } = setup();
    const liar = torrent.connect('liar');
    const honest = torrent.connect('honest');
    honest.emit('piece', 0, 0, GOOD);
    torrent.verify(0);

    liar.emit('piece', 0, 0, BAD);
    honest.emit('piece', 0, 0, GOOD);
    torrent.emit('verified', 0);

    expect(ban).not.toHaveBeenCalled();
    expect(torrent.store.get).not.toHaveBeenCalled();
  });

  it('stops recording after four times the blocks of a piece', () => {
    const { torrent, ban } = setup();
    const noisy = Array.from({ length: 10 }, (_, i) => torrent.connect(`noisy${i}`));
    const liar = torrent.connect('liar');
    const honest = torrent.connect('honest');
    // 2 blocks per piece: room for 8 records
    noisy.slice(0, 8).forEach((wire) => wire.emit('piece', 0, 0, GOOD));
    liar.emit('piece', 0, 0, BAD);
    honest.emit('piece', 0, 0, GOOD);

    torrent.verify(0);

    expect(ban).not.toHaveBeenCalled();
  });

  it('counts the same block from the same wire once', () => {
    const { torrent, ban } = setup();
    const wire = torrent.connect('greedy');
    const liar = torrent.connect('liar');
    for (let i = 0; i < 20; i++) wire.emit('piece', 0, 0, GOOD);
    liar.emit('piece', 0, 0, BAD);

    torrent.verify(0);

    expect(ban).toHaveBeenCalledWith(liar, 0);
  });

  it('is not made to forget a corrupt block by empty blocks for many pieces', () => {
    const { torrent, ban } = setup();
    const liar = torrent.connect('liar');
    const honest = torrent.connect('honest');
    const flooder = torrent.connect('flooder');
    liar.emit('piece', 0, 0, BAD);
    for (let index = 1; index < MAX_TRACKED_PIECES * 2; index++) {
      flooder.emit('piece', index, PIECE_LENGTH_FOR_TEST, Buffer.alloc(0));
    }
    honest.emit('piece', 0, 0, GOOD);

    torrent.verify(0);

    expect(ban).toHaveBeenCalledWith(liar, 0);
  });

  it('bans a peer whose corrupt block was corrected by a web seed', () => {
    const { torrent, ban } = setup();
    const liar = torrent.connect('liar');
    const seed = torrent.connect('seed', 'webSeed');
    liar.emit('piece', 0, 0, BAD);
    seed.emit('piece', 0, 0, GOOD);
    seed.emit('piece', 0, BLOCK, GOOD);

    torrent.verify(0);

    expect(ban.mock.calls.map(([wire]) => wire.name)).toEqual(['liar']);
  });
});
