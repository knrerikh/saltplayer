import { createHash } from 'crypto';
import type { EventEmitter } from 'events';

/**
 * Pieces whose blocks are remembered at once. A piece is normally forgotten when it
 * verifies; the cap is for pieces that are deselected and never verified. A 4 MB piece
 * holds 256 records of about 150 bytes, so the worst case is about 20 MB.
 */
export const MAX_TRACKED_PIECES = 512;

const WEB_SEED = 'webSeed';

type StoreCallback = (error: Error | null, data?: Buffer) => void;

export interface TrackedWire extends EventEmitter {
  type?: string;
}

/** The part of a WebTorrent torrent this module relies on. */
export interface TrackedTorrent extends EventEmitter {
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
  const pieces = new Map<number, BlockRecord[]>();
  const banned = new WeakSet<TrackedWire>();

  const record = (wire: TrackedWire, index: number, offset: number, block: Buffer): void => {
    let blocks = pieces.get(index);
    if (!blocks) {
      blocks = [];
      pieces.set(index, blocks);
      if (pieces.size > MAX_TRACKED_PIECES) pieces.delete(pieces.keys().next().value as number);
    }
    blocks.push({ offset, length: block.length, digest: sha1(block), wire });
  };

  torrent.on('wire', (wire: TrackedWire) => {
    if (wire.type === WEB_SEED) return;
    wire.on('piece', (index: number, offset: number, block: Buffer) => record(wire, index, offset, block));
  });

  torrent.on('verified', (index: number) => {
    const blocks = pieces.get(index);
    pieces.delete(index);
    if (!blocks) return;

    const disputed = disputedOffsets(blocks);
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

/** Offsets (with block length) at which received blocks have more than one digest. */
function disputedOffsets(blocks: BlockRecord[]): Map<number, number> {
  const digests = new Map<number, Set<string>>();
  const lengths = new Map<number, number>();
  for (const { offset, digest, length } of blocks) {
    const seen = digests.get(offset) ?? new Set<string>();
    seen.add(digest);
    digests.set(offset, seen);
    lengths.set(offset, length);
  }
  for (const [offset, seen] of digests) if (seen.size < 2) lengths.delete(offset);
  return lengths;
}
