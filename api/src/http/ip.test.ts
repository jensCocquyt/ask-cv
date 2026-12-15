import { describe, expect, it } from 'vitest';
import { clientIp, hashIp } from './ip';

describe('client IP', () => {
  it('takes the last entry, which the Function App added, without the port', () => {
    // As measured on the Function App: a forged entry from the client, then the client with a port.
    expect(clientIp('6.6.6.6, 203.0.113.9:59358')).toBe('203.0.113.9');
    expect(clientIp('6.6.6.6, 203.0.113.9')).toBe('203.0.113.9');
    expect(clientIp('6.6.6.6, [2001:db8::1]:443')).toBe('2001:db8::1');
    expect(clientIp('6.6.6.6, 2001:db8::1')).toBe('2001:db8::1');
    expect(clientIp(null)).toBeUndefined();
  });

  it('counts from the end when told to', () => {
    expect(clientIp('1.2.3.4, 172.214.47.41:13410, 20.36.144.196:53373', 2)).toBe('172.214.47.41');
    // Fewer entries than that: the one hop in front of us.
    expect(clientIp('203.0.113.7:51234', 2)).toBe('203.0.113.7');
  });

  it('is stored as a keyed hash', () => {
    expect(hashIp('203.0.113.7', 'a')).not.toContain('203');
    expect(hashIp('203.0.113.7', 'a')).not.toBe(hashIp('203.0.113.7', 'b'));
  });
});
