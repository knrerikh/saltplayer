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

describe('PeerBanList IPv6 forms', () => {
  it('compresses an IPv6 address the same way however it is written', () => {
    const list = new PeerBanList();
    list.ban('0:0:0:0:0:0:0:1');

    expect(list.contains('::1')).toBe(true);
    expect(list.contains('[::1]')).toBe(true);
  });

  it('maps the hex form of an IPv4-mapped address to the IPv4 address', () => {
    const list = new PeerBanList();
    list.ban('::ffff:0102:0304');

    expect(list.contains('1.2.3.4')).toBe(true);
    expect(list.contains('::ffff:1.2.3.4')).toBe(true);
  });

  it('ignores a zone id', () => {
    const list = new PeerBanList();
    list.ban('fe80::1%en0');

    expect(list.contains('fe80::1')).toBe(true);
  });
});

describe('hostOfPeerAddress', () => {
  it('strips the port of IPv4 and bracketed IPv6 addresses', () => {
    expect(hostOfPeerAddress('1.2.3.4:6881')).toBe('1.2.3.4');
    expect(hostOfPeerAddress('[::1]:6881')).toBe('[::1]');
  });
});
