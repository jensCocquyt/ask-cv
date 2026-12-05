import { describe, expect, it, vi } from 'vitest';
import { clientIp, hashIp, issueVisit, readVisit, verifyTurnstile } from './visit';

describe('visit token', () => {
  const now = Date.parse('2026-11-23T19:00:00Z');

  it('reads back its own token until it expires', () => {
    const token = issueVisit('s3cret', now);
    const id = readVisit(token, 's3cret', 12, now + 3600_000);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(readVisit(token, 's3cret', 12, now + 13 * 3600_000)).toBeNull();
  });

  it('rejects forged tokens', () => {
    const [id, issued] = issueVisit('s3cret', now).split('.');
    expect(readVisit(`${id}.${issued}.forged`, 's3cret', 12, now)).toBeNull();
    expect(readVisit(issueVisit('other', now), 's3cret', 12, now)).toBeNull();
    expect(readVisit(undefined, 's3cret', 12, now)).toBeNull();
    expect(readVisit('a.b', 's3cret', 12, now)).toBeNull();
  });
});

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

describe('verifyTurnstile', () => {
  it('posts the secret, token and IP, and reads success', async () => {
    const fetchFn = vi.fn(async () => Response.json({ success: true }));
    expect(await verifyTurnstile('tok', '203.0.113.7', 'sec', fetchFn as unknown as typeof fetch)).toBe(true);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
    expect(Object.fromEntries(init.body as URLSearchParams)).toEqual({ secret: 'sec', response: 'tok', remoteip: '203.0.113.7' });
  });

  it('fails on success: false and throws on an HTTP error', async () => {
    expect(await verifyTurnstile('tok', undefined, 'sec', (async () => Response.json({ success: false })) as unknown as typeof fetch)).toBe(false);
    await expect(verifyTurnstile('tok', undefined, 'sec', (async () => new Response('', { status: 500 })) as unknown as typeof fetch)).rejects.toThrow();
  });
});
