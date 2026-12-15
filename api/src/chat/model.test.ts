import { describe, expect, it, vi } from 'vitest';
import { loggedFetch } from './model';

describe('loggedFetch', () => {
  it('logs a call that failed, and passes every response on', async () => {
    const warn = vi.fn();
    const statuses = [200, 429];
    const fetchFn = vi.fn(
      async () => new Response('{}', { status: statuses.shift(), headers: { 'retry-after': '7' } }),
    );
    const logged = loggedFetch(warn, fetchFn as unknown as typeof fetch);
    expect((await logged('https://x.example')).status).toBe(200);
    expect((await logged('https://x.example')).status).toBe(429);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(
      'model call failed',
      expect.objectContaining({ status: 429, retry_after: '7', headers_ms: expect.any(Number) }),
    );
  });

  it('drops a retry-after longer than the AI SDK should wait', async () => {
    const waits = ['41', '3'];
    const fetchFn = vi.fn(
      async () => new Response('{}', { status: 429, headers: { 'retry-after': waits.shift()! } }),
    );
    const logged = loggedFetch(vi.fn(), fetchFn as unknown as typeof fetch);
    expect((await logged('https://x.example')).headers.get('retry-after')).toBeNull();
    expect((await logged('https://x.example')).headers.get('retry-after')).toBe('3');
  });

  it('reads retry-after-ms too', async () => {
    const fetchFn = vi.fn(
      async () => new Response('{}', { status: 429, headers: { 'retry-after-ms': '41000' } }),
    );
    const res = await loggedFetch(vi.fn(), fetchFn as unknown as typeof fetch)('https://x.example');
    expect(res.headers.get('retry-after-ms')).toBeNull();
  });
});
