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

/**
 * Gives one spelling to every way of writing the same IP: no brackets or zone id, IPv6
 * compressed and lowercase, IPv4-mapped IPv6 as plain IPv4.
 */
export function normalizeAddress(address: string): string {
  const host = address.replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  if (!host.includes(':')) return host;

  let canonical: string;
  try {
    canonical = new URL(`http://[${host}]`).hostname.slice(1, -1);
  } catch {
    return host.toLowerCase();
  }
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(canonical);
  if (!mapped) return canonical;
  const [high, low] = [parseInt(mapped[1], 16), parseInt(mapped[2], 16)];
  return `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`;
}

/** The host of an `ip:port` or `[ipv6]:port` string. */
export function hostOfPeerAddress(peer: string): string {
  return peer.slice(0, peer.lastIndexOf(':'));
}
