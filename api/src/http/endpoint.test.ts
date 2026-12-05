import { Readable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { issueVisit } from '../chat/visit';
import { endpoint, ipHop, once } from './endpoint';

const context = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
function req(body: string): Request {
  return new Request('http://localhost/api/t', { method: 'POST', body });
}

function spec(over: Partial<Parameters<typeof endpoint<number>>[0]> = {}) {
  const ready = vi.fn(() => 1);
  const handle = vi.fn(async () => [200, { ok: true }] as [number, unknown]);
  return { ready, handle, handler: endpoint({ name: 't', maxBytes: 1000, needsVisit: true, ready, handle, unavailable: { error: 'down' }, ...over }) };
}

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

describe('ipHop', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('is 1 unless set to a whole number of 1 or more', () => {
    for (const value of ['', '0', '-1', '1.5', 'two']) {
      vi.stubEnv('CLIENT_IP_HOP', value);
      expect(ipHop()).toBe(1);
    }
    vi.stubEnv('CLIENT_IP_HOP', '2');
    expect(ipHop()).toBe(2);
  });
});

describe('endpoint', () => {
  afterEach(() => vi.unstubAllEnvs());
  function on() {
    vi.stubEnv('CHAT_ENABLED', 'true');
    vi.stubEnv('CHAT_SECRET', 's3cret');
  }

  it('logs the raw X-Forwarded-For only when asked, even with the chat off', async () => {
    const log = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const { handler } = spec();
    const request = () => new Request('http://localhost/api/t', { method: 'POST', body: '{}', headers: { 'x-forwarded-for': '6.6.6.6, 203.0.113.9' } });
    await handler(request(), log);
    expect(log.log).not.toHaveBeenCalled();
    vi.stubEnv('LOG_FORWARDED_FOR', 'true');
    await handler(request(), log);
    expect(log.log).toHaveBeenCalledWith('x-forwarded-for', '6.6.6.6, 203.0.113.9');
  });

  it('is off unless CHAT_ENABLED=true', async () => {
    vi.stubEnv('CHAT_ENABLED', '');
    const { handler, ready } = spec();
    expect((await handler(req('{}'), context)).status).toBe(503);
    expect(ready).not.toHaveBeenCalled();
  });

  it('rejects an oversized body and a body that is not JSON', async () => {
    on();
    const { handler, ready } = spec();
    expect((await handler(req('x'.repeat(2000)), context)).status).toBe(413);
    expect((await handler(req('not json'), context)).status).toBe(400);
    expect(ready).not.toHaveBeenCalled();
  });

  it('checks the visit before setup or the handler run', async () => {
    on();
    const { handler, ready, handle } = spec();
    for (const visit of [undefined, 'forged.1.x', issueVisit('other')]) {
      expect((await handler(req(JSON.stringify({ visit })), context)).status).toBe(401);
    }
    expect(ready).not.toHaveBeenCalled();
    expect(handle).not.toHaveBeenCalled();
  });

  it('passes the visit id to the handler', async () => {
    on();
    const { handler, handle } = spec();
    const visit = issueVisit('s3cret');
    const res = await handler(req(JSON.stringify({ visit })), context);
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(handle.mock.calls[0][0].visit).toBe(visit.split('.')[0]);
  });

  it('sends a stream from the handler as server-sent events', async () => {
    on();
    const lines = Readable.from([Buffer.from('data: {"text":"Hi"}\n\n')]);
    const { handler } = spec({ needsVisit: false, handle: async () => lines });
    const res = await handler(req('{}'), context);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('text/event-stream');
    expect(await res.text()).toBe('data: {"text":"Hi"}\n\n');
  });

  it('fails loudly with a 500 when setup fails', async () => {
    on();
    const { handler, handle } = spec({ needsVisit: false, ready: () => { throw new Error('Set X.'); } });
    const res = await handler(req('{}'), context);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'down' });
    expect(handle).not.toHaveBeenCalled();
  });

  it('turns a handler failure into a 500 with the unavailable body', async () => {
    on();
    const { handler } = spec({ needsVisit: false, handle: () => Promise.reject(new Error('x')) });
    const res = await handler(req('{}'), context);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'down' });
  });
});
