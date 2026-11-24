import { describe, expect, it, vi } from 'vitest';
import type { HttpRequest, InvocationContext } from '@azure/functions';
import { endpoint, once } from './endpoint';

const context = { log: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as InvocationContext;
const request = { body: new Blob(['{}']).stream(), headers: new Headers() } as unknown as HttpRequest;

describe('once', () => {
  it('keeps a good build and retries a failed one', async () => {
    const build = vi.fn().mockRejectedValueOnce(new Error('no')).mockResolvedValue(1);
    const ready = once(build);
    await expect(ready()).rejects.toThrow('no');
    expect(await ready()).toBe(1);
    expect(await ready()).toBe(1);
    expect(build).toHaveBeenCalledTimes(2);
  });
});

describe('endpoint', () => {
  it('turns a handler failure into a 500 with the unavailable body', async () => {
    vi.stubEnv('CHAT_ENABLED', 'true');
    const handler = endpoint({ name: 't', maxBytes: 100, ready: () => 1, unavailable: { error: 'down' }, handle: () => Promise.reject(new Error('x')) });
    const res = await handler(request, context);
    expect(res.status).toBe(500);
    expect(res.jsonBody).toEqual({ error: 'down' });
    expect(res.headers).toEqual({ 'Cache-Control': 'no-store' });
    vi.unstubAllEnvs();
  });
});
