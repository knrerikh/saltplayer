/**
 * The IPs banned for this session. Bans are by IP, not IP:port: a peer that comes back
 * from another port is the same source.
 */
export class PeerBanList {
  private readonly addresses = new Set<string>();

  ban(address: string): void {
    this.addresses.add(normalizeAddress(address));
  }

  has(address: string): boolean {
    return this.addresses.has(normalizeAddress(address));
  }

  /** The `client.blocked` contract of WebTorrent, which calls only this. */
  contains(host: string): boolean {
    return this.has(host);
  }
}

/** Makes `[::1]`, `::FFFF:1.2.3.4` and `1.2.3.4` comparable. */
export function normalizeAddress(address: string): string {
  const host = address.replace(/^\[|\]$/g, '').toLowerCase();
  return host.replace(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/, '$1');
}

/** The host of an `ip:port` or `[ipv6]:port` string. */
export function hostOfPeerAddress(peer: string): string {
  return peer.slice(0, peer.lastIndexOf(':'));
}
