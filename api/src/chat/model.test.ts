import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonLog } from '../log';
import { logAndShortenRetries } from './model';

function fetchReturning(...responses: Response[]) {
  return vi.fn(async () => responses.shift()!) as unknown as typeof fetch;
}

describe('logAndShortenRetries', () => {
  afterEach(() => vi.restoreAllMocks());

  it('logs a call that failed, and passes every response on', async () => {
    const warn = vi.spyOn(jsonLog, 'warn').mockImplementation(() => {});
    const fetchFn = logAndShortenRetries(
      fetchReturning(
        new Response('{}', { status: 200 }),
        new Response('{}', { status: 429, headers: { 'retry-after': '7' } }),
      ),
    );
    expect((await fetchFn('https://x.example')).status).toBe(200);
    expect((await fetchFn('https://x.example')).status).toBe(429);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(
      'model call failed',
      expect.objectContaining({ status: 429, retry_after: '7', headers_ms: expect.any(Number) }),
    );
  });

  it('drops a retry-after longer than the AI SDK should wait', async () => {
    vi.spyOn(jsonLog, 'warn').mockImplementation(() => {});
    const fetchFn = logAndShortenRetries(
      fetchReturning(
        new Response('{}', { status: 429, headers: { 'retry-after': '41' } }),
        new Response('{}', { status: 429, headers: { 'retry-after': '3' } }),
        new Response('{}', { status: 429, headers: { 'retry-after-ms': '41000' } }),
      ),
    );
    expect((await fetchFn('https://x.example')).headers.get('retry-after')).toBeNull();
    expect((await fetchFn('https://x.example')).headers.get('retry-after')).toBe('3');
    expect((await fetchFn('https://x.example')).headers.get('retry-after-ms')).toBeNull();
  });
});
