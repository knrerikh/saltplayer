# Proposal

## Why

A public torrent (the Stranger Things S03 2160p release, #126) plays smoothly for a while, then stops for 20–75 s at a time while the status shows a good download speed. The cause is a peer that sends corrupt blocks: in a 6-minute run, 1983 MB were received and only 455 MB stored, because 362 pieces of 4 MB failed hash verification. A piece is assembled from blocks of many peers, so one such peer spoils nearly every piece it touches. WebTorrent 2.8.5 resets the piece and keeps asking the same peer, so the useful speed falls below the video's bitrate.

## What Changes

- The player keeps a fingerprint (hash) of every block it receives, together with the peer that sent it, until the piece is verified.
- When a piece is verified, any block a peer sent for it that differs from the verified data proves that peer sent corrupt data. That peer is disconnected and banned for the rest of the session. This is libtorrent's "smart ban": the verdict rests on evidence, so a peer that was only unlucky enough to share a piece with a bad one is not banned.
- A banned address is not connected to again, whether it comes back from a tracker, DHT or as an incoming connection.
- Web seeds are never banned: they are HTTP servers without a peer address, and they are only a fallback (#108).
- Nothing changes for torrents without corrupt peers. There is no UI; each ban is logged.

## Capabilities

### New Capabilities
- `torrent-peers`: how the player treats the peers of a torrent; starting with banning peers proven to send corrupt data.

### Modified Capabilities
None.

## Impact

- New module in `src/main` (the block fingerprints and the ban decision), attached to each torrent in `TorrentEngine.load()`; the client gets a ban list it consults before connecting to a peer.
- Relies on WebTorrent/bittorrent-protocol internals: the wire's `piece` event, the torrent's `verified` event, `torrent.store.get()` and `client.blocked.contains()`. WebTorrent is pinned at 2.8.5; tests pin these contracts.
- Small CPU cost: a SHA-1 of each 16 KB block, under 1% of a core at 6 MB/s. Memory stays small: about 6 KB per piece still in flight, dropped when the piece is verified.
- Docs: ARCHITECTURE (resilience), TESTING, CHANGELOG. The CHANGELOG entry of #124 is reworded: it named CPU throttling as the cause of these stalls, which this investigation disproved.
