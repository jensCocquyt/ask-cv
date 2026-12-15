import { describe, expect, it, vi } from 'vitest';
import { verifyTurnstile } from './turnstile';

describe('verifyTurnstile', () => {
  it('posts the secret, token and IP, and reads success', async () => {
    const fetchFn = vi.fn(async () => Response.json({ success: true }));
    expect(
      await verifyTurnstile('tok', '203.0.113.7', 'sec', fetchFn as unknown as typeof fetch),
    ).toBe(true);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
    expect(Object.fromEntries(init.body as URLSearchParams)).toEqual({
      secret: 'sec',
      response: 'tok',
      remoteip: '203.0.113.7',
    });
  });

  it('fails on success: false and throws on an HTTP error', async () => {
    expect(
      await verifyTurnstile('tok', undefined, 'sec', (async () =>
        Response.json({ success: false })) as unknown as typeof fetch),
    ).toBe(false);
    await expect(
      verifyTurnstile(
        'tok',
        undefined,
        'sec',
        (async () => new Response('', { status: 500 })) as unknown as typeof fetch,
      ),
    ).rejects.toThrow();
  });
});
