# Tasks

## 1. Acceptance tests (separate agent, before code)

- [x] 1.1 From the spec scenarios only, write `tests/integration/corrupt-peers.test.ts`. It uses a real WebTorrent leecher created the way `TorrentEngine` creates its client, an honest local seed of a generated file, and a lying peer built on `bittorrent-protocol` over TCP. The lying peer advertises every piece and answers requests with altered bytes. Scenarios: the liar is banned and not reconnected; every byte read from the file matches the original; the honest seed is never banned; with only honest seeds no one is banned; a banned address offered again via `addPeer` is not connected; an address banned in one torrent is refused for a second torrent of the same engine. Verify the file runs and fails for the right reason (no ban happens) before the implementation exists. The implementer may not edit these tests.

## 2. Block fingerprints and the verdict

- [x] 2.1 Add `src/main/corrupt-peers.ts`. It attaches to a torrent-like object, records `{ offset, digest, wire }` per piece from each wire's `piece` event (skipping web seeds), and on `verified` compares digests: it reads the store only for offsets with more than one distinct digest, then bans every wire whose digest differs from the stored data. Records are dropped on verification or after a store read error, and capped at a fixed number of pieces with the oldest evicted. Unit tests with EventEmitter fakes cover: a corrupt block banned, an honest co-contributor kept, duplicate good blocks, no store read when all digests agree, web seeds ignored, a read error bans no one, the eviction cap, and a wire that joins before metadata. Verify with `npx vitest run tests/unit/corrupt-peers.test.ts`.

## 3. Ban list in the engine

- [x] 3.1 `TorrentEngine` owns a session ban list. It sets `client.blocked` to an object whose `contains(host)` reads that list, attaches the corrupt-peer tracker to each torrent returned by `client.add()`, destroys a wire from a banned IP in the torrent's `wire` handler (incoming connections), and logs each ban with the peer address and piece. Extend the mocked-WebTorrent tests (`tests/unit/torrent-magnet-load.test.ts` or a new `tests/unit/torrent-peer-ban.test.ts`) for: the blocked list set on the client, the tracker attached per torrent, a banned wire destroyed on connect, and bans surviving a second `load()` but not a new engine. Verify the acceptance tests from 1.1 pass unchanged.
- [x] 3.2 Docs for this change:
  - ARCHITECTURE: a resilience bullet on corrupt-peer bans, plus a `corrupt-peers.ts` line in the main-process list.
  - TESTING: rows for the new test files.
  - CLAUDE.md: a one-line mention next to `torrent.ts`.
  - CHANGELOG `[Unreleased]`: a Fixed entry for #126, and the #124 entry reworded so it no longer claims CPU throttling caused the stalls.
  - Verify by reading the diff.

## 4. Verification and review

- [ ] 4.1 `npx tsc --noEmit -p .` and `npx vitest run` with no `Errors` line; CI green on macOS, Windows and Linux.
- [ ] 4.2 A fresh-context reviewer (sees only this change's spec and the PR diff) and CodeRabbit review the PR; every comment is fixed or answered.
- [ ] 4.3 Manual check, listed in the PR:
  - Play the Stranger Things S03 magnet for 20+ minutes. A ban shows in the log (`npm run dev` terminal) and the stalls stop.
  - An ordinary torrent loads and plays as before.
  - Measure the wasted share again with the diagnostic: received vs stored.

## Workflow follow-up

- After merge: `/opsx:archive ban-corrupt-peers`.
