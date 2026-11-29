import { describe, it, expect } from 'vitest';
import { PeerBanList, hostOfPeerAddress } from '@/main/peer-ban-list';

describe('PeerBanList', () => {
  it('knows only the banned addresses', () => {
    const list = new PeerBanList();
    list.ban('1.2.3.4');

    expect(list.contains('1.2.3.4')).toBe(true);
    expect(list.contains('1.2.3.5')).toBe(false);
  });

  it('treats IPv4-mapped IPv6, brackets and case as the same address', () => {
    const list = new PeerBanList();
    list.ban('::ffff:1.2.3.4');
    list.ban('[FE80::1]');

    expect(list.contains('1.2.3.4')).toBe(true);
    expect(list.contains('fe80::1')).toBe(true);
  });
});

describe('hostOfPeerAddress', () => {
  it('strips the port of IPv4 and bracketed IPv6 addresses', () => {
    expect(hostOfPeerAddress('1.2.3.4:6881')).toBe('1.2.3.4');
    expect(hostOfPeerAddress('[::1]:6881')).toBe('[::1]');
  });
});
