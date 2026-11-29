import { createHash } from 'crypto';
import type { EventEmitter } from 'events';

/** The size WebTorrent requests blocks in. */
const BLOCK_LENGTH = 16 * 1024;

/**
 * Pieces whose blocks are remembered at once. A piece is forgotten when it verifies, so
 * only pieces in flight need records; the cap is for pieces that are deselected and never
 * verified. Losing a record can only hide a liar, never accuse an honest peer.
 *
 * Worst case: a piece keeps at most `RECORDS_PER_BLOCK` records per block, so a 4 MB
 * piece (256 blocks) holds 1024 records of about 150 bytes, and 128 pieces come to about
 * 20 MB.
 */
export const MAX_TRACKED_PIECES = 128;
const RECORDS_PER_BLOCK = 4;

const WEB_SEED = 'webSeed';

type StoreCallback = (error: Error | null, data?: Buffer) => void;

export interface TrackedWire extends EventEmitter {
  type?: string;
}

/** The part of a WebTorrent torrent this module relies on. */
export interface TrackedTorrent extends EventEmitter {
  pieceLength: number;
  lastPieceLength: number;
  /** Empty until the metadata is known. */
  pieces: unknown[];
  bitfield: { get(index: number): boolean };
  store: {
    get(index: number, range: { offset: number; length: number }, callback: StoreCallback): void;
  };
}

interface BlockRecord {
  offset: number;
  length: number;
  digest: string;
  wire: TrackedWire;
}

interface PieceRecords {
  blocks: BlockRecord[];
  /** The digests each wire has already sent, per offset. */
  seen: Map<TrackedWire, Set<string>>;
  limit: number;
}

const sha1 = (data: Buffer): string => createHash('sha1').update(data).digest('hex');

/**
 * Bans peers that are proven to send corrupt data ("smart ban", as in libtorrent).
 *
 * Every block a wire delivers is fingerprinted. When a piece is verified, a block whose
 * fingerprint differs from the verified data proves its sender lied; a peer that only
 * shared a failed piece with a liar is left alone. The store is read only when blocks
 * of one offset disagree, which never happens without a corrupt peer.
 *
 * `ban` is called once per lying wire; disconnecting it is up to the caller.
 */
export function trackCorruptPeers(
  torrent: TrackedTorrent,
  ban: (wire: TrackedWire, pieceIndex: number) => void,
): void {
  const pieces = new Map<number, PieceRecords>();
  const banned = new WeakSet<TrackedWire>();
  /** Pieces a web seed sent a block of: its blocks are not kept, but it may have been the good copy. */
  const webSeeded = new Set<number>();

  /** The length of a block WebTorrent would request at `offset`, or 0 if it requests none there. */
  const requestedLength = (index: number, offset: number): number => {
    if (!Number.isInteger(index) || index < 0 || index >= torrent.pieces.length) return 0;
    if (offset % BLOCK_LENGTH !== 0) return 0;
    const pieceLength = index === torrent.pieces.length - 1 ? torrent.lastPieceLength : torrent.pieceLength;
    return Math.max(0, Math.min(BLOCK_LENGTH, pieceLength - offset));
  };

  const record = (wire: TrackedWire, index: number, offset: number, block: Buffer): void => {
    // Unsolicited blocks and late duplicates of a verified piece prove nothing.
    const expected = requestedLength(index, offset);
    if (expected === 0 || block.length !== expected || torrent.bitfield.get(index)) return;

    let piece = pieces.get(index);
    if (!piece) {
      piece = { blocks: [], seen: new Map(), limit: RECORDS_PER_BLOCK * Math.ceil(torrent.pieceLength / BLOCK_LENGTH) };
      pieces.set(index, piece);
      if (pieces.size > MAX_TRACKED_PIECES) pieces.delete(pieces.keys().next().value as number);
    }
    // A peer could otherwise grow the list without bound by repeating blocks.
    if (piece.blocks.length >= piece.limit) return;
    const digest = sha1(block);
    const key = `${offset}:${digest}`;
    const sent = piece.seen.get(wire) ?? new Set<string>();
    if (sent.has(key)) return;
    sent.add(key);
    piece.seen.set(wire, sent);
    piece.blocks.push({ offset, length: block.length, digest, wire });
  };

  torrent.on('wire', (wire: TrackedWire) => {
    if (wire.type === WEB_SEED) {
      wire.on('piece', (index: number, offset: number, block: Buffer) => {
        if (block.length > 0 && requestedLength(index, offset) > 0 && !torrent.bitfield.get(index)) webSeeded.add(index);
      });
      return;
    }
    wire.on('piece', (index: number, offset: number, block: Buffer) => record(wire, index, offset, block));
  });

  torrent.on('verified', (index: number) => {
    const blocks = pieces.get(index)?.blocks;
    pieces.delete(index);
    if (!blocks) return;

    // A corrupt block that a web seed later corrected is alone at its offset.
    const disputed = disputedOffsets(blocks, webSeeded.delete(index));
    disputed.forEach((length, offset) => {
      torrent.store.get(index, { offset, length }, (error, stored) => {
        if (error || !stored) return;
        const truth = sha1(stored);
        const liars = new Set(
          blocks.filter((b) => b.offset === offset && b.digest !== truth).map((b) => b.wire),
        );
        liars.forEach((wire) => {
          if (!banned.has(wire)) {
            banned.add(wire);
            ban(wire, index);
          }
        });
      });
    });
  });
}

/**
 * Offsets (with block length) at which received blocks have more than one digest, or all
 * of them when `checkAll` says the verified data may have come from elsewhere.
 */
function disputedOffsets(blocks: BlockRecord[], checkAll: boolean): Map<number, number> {
  const digests = new Map<number, Set<string>>();
  const lengths = new Map<number, number>();
  for (const { offset, digest, length } of blocks) {
    const seen = digests.get(offset) ?? new Set<string>();
    seen.add(digest);
    digests.set(offset, seen);
    lengths.set(offset, length);
  }
  for (const [offset, seen] of digests) if (!checkAll && seen.size < 2) lengths.delete(offset);
  return lengths;
}
