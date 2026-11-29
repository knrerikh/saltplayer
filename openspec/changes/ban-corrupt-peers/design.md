# Design

## Context

See proposal.md – Why. The current state of the code:

- `TorrentEngine.load()` (`src/main/torrent.ts`) calls `client.add()` and keeps the returned torrent. Wires (peer connections) can appear before the metadata of a magnet arrives.
- WebTorrent 2.8.5 requests 16 KB blocks from wires and assembles them into a `Piece`. A piece records its `sources` but drops them in `flush()`, before the hash check. On a mismatch, WebTorrent replaces the piece with a fresh one and emits `warning` ("Piece N failed verification"). It never acts against the wires.
- bittorrent-protocol's wire emits `piece(index, offset, buffer)` for every block it receives. The torrent emits `wire(wire, addr)` for each new connection and `verified(index)` once a piece's hash matches. The verified data can be read back with `torrent.store.get(index, { offset, length }, cb)`.
- `torrent.addPeer()` skips any address for which `client.blocked.contains(host)` is true. That covers peers from trackers, DHT and PEX. `client.blocked` exists only when a `blocklist` option is passed, and incoming connections do not consult it.

## Goals / Non-Goals

**Goals:**
- A verdict per peer that rests on evidence (a block that differs from the verified piece), so no honest peer is banned.
- No measurable cost when nothing is corrupt.
- A design testable without the network, plus one end-to-end test against a real WebTorrent client.

**Non-Goals:**
- Persisting bans across sessions, sharing them between users, or loading external blocklists.
- Judging peers by speed, by choking or by unsolicited messages.
- Telling the user in the UI. A ban is logged only.
- Fixing WebTorrent itself. If upstream gains its own ban later, this module can be removed.

## Decisions

1. **Smart ban: compare against the verified piece rather than count failures.**
   - *Rejected: strikes per failed piece.* When one peer corrupts most pieces, the honest peers that share those pieces collect almost as many strikes. In #126, 75% of pieces failed, and any threshold would either ban good peers or wait too long.
   - *Rejected: ban when a failed piece came from a single peer.* Pieces are spread over many wires, so this rarely applies.
   - *Chosen.* A block that differs from the verified data is proof. This is what libtorrent does, and it needs no tuning constants.

2. **Fingerprint every block on arrival; read verified data only when needed.**
   - Each block is hashed (SHA-1 via `crypto`, 20 bytes) and recorded as `{ offset, digest, wire }` under its piece index.
   - On `verified(index)`, if every offset of the piece has a single distinct digest, nobody lied: the records are dropped without reading the store. This is the normal case.
   - Only offsets with differing digests are read back from the store, hashed, and compared. The wires whose digest differs are banned.
   - *Rejected: keeping the block buffers themselves instead of digests.* That holds megabytes per failed attempt until the piece verifies.
   - *Rejected: hooking `Piece.flush()` to keep `sources`.* That reaches into a private class of a dependency, and `sources` says who contributed but not whose block was wrong.

3. **The failure event is not needed.** Comparing digests at verification time works however many attempts a piece took, and with duplicate blocks from hotswapped requests. So the code does not parse WebTorrent's warning text. The warning is only counted for the log.

4. **Bound the memory.** Records for a piece are dropped when it is verified. A piece that is deselected and never finished would otherwise keep its records forever, so the tracker keeps records for at most 512 pieces, evicting the oldest first. That is about 20 MB at worst with 4 MB pieces, and far less in practice, since only pieces in flight have records.

5. **One ban list per engine, consulted in two places.**
   - The engine owns a `Set` of banned IPs for the session.
   - `client.blocked` is set to an object with `contains(host)` backed by that set. WebTorrent calls only `contains`, and this covers trackers, DHT and PEX.
   - Each torrent's `wire` handler destroys a wire from a banned IP at once, which covers incoming connections.
   - WebTorrent re-dials a closed peer after 1, 5 and 15 s through the private `_addPeer`, which skips the `client.blocked` check of `addPeer`. The engine therefore wraps each torrent's `_addPeer` to refuse a banned host. `removePeer` would not help, because the reconnect timer adds the peer back.
   - Peers are banned by IP, not IP:port, as in libtorrent: a peer that reconnects from another port is still the same source.

6. **Web seeds are skipped.** Wires with `type === 'webSeed'` are not recorded, so they are never judged (spec: Web seeds are not banned).

7. **Shape of the code.**
   - A small module `src/main/corrupt-peers.ts` exports a function that attaches to a torrent-like object (`on('wire')`, `on('verified')`, `store.get`) and calls `ban(wire, piece)`.
   - `src/main/peer-ban-list.ts` holds the session's IPs. Its normalisation makes `[::1]`, `::ffff:1.2.3.4` and `1.2.3.4` comparable, and it serves as `client.blocked`.
   - Unit tests drive it with EventEmitter fakes.
   - `TorrentEngine` attaches it right after `client.add()` and owns the ban list.

## Risks / Trade-offs

- [Relies on WebTorrent internals: the wire's `piece` event, the torrent's `verified` event, `store.get`, `client.blocked.contains`, and the private `_addPeer` used for reconnects and `_queue` of pending connections] → WebTorrent is pinned at 2.8.5. An end-to-end test with a real client and a lying peer fails if any of these changes.
- [Hashing cost] → about 400 blocks/s at 6 MB/s, each a 16 KB SHA-1: well under 1% of a core.
- [Banning by IP: an honest peer behind the same CGNAT or LAN address as the liar is banned too] → accepted, as in libtorrent. Bans last for the session only, which limits the damage. All live connections from a banned IP are closed.
- [Only well-formed blocks are judged] → a block counts only when it has the shape WebTorrent requests (16 KB aligned, or the shorter last block of a piece), so an unsolicited block of another size can neither frame an honest peer nor hide a liar. Blocks of pieces already verified are ignored, and the records per piece are capped.
- [A piece whose good data was read from a corrupt store] → the store holds only data that passed its SHA-1, so the reference is trusted.
- [The store read races with `releaseFile()` truncating a file] → a read error drops the records without banning anyone.

## Migration Plan

None. The change is in-process and session-scoped. Rollback is removing the attach call.
