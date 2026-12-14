import { describe, expect, it, vi } from 'vitest';
import { loggedFetch } from './calls';

describe('loggedFetch', () => {
  it('logs a call that failed, and passes every response on', async () => {
    const warn = vi.fn();
    const statuses = [200, 429];
    const fetchFn = vi.fn(async () => new Response('{}', { status: statuses.shift(), headers: { 'retry-after': '7' } }));
    const logged = loggedFetch(warn, fetchFn as unknown as typeof fetch);
    expect((await logged('https://x.example')).status).toBe(200);
    expect((await logged('https://x.example')).status).toBe(429);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(
      'model call failed',
      expect.objectContaining({ status: 429, retry_after: '7', headers_ms: expect.any(Number) }),
    );
  });
});
