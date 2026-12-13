import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { issueVisit, readVisit } from '../chat/visit';
import { endpoint, ipHop, once, type Endpoint, type Log } from './endpoint';

const context = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
function req(body: string): Request {
  return new Request('http://localhost/api/t', { method: 'POST', body });
}

function spec(over: Partial<Endpoint<number>> = {}) {
  const ready = vi.fn(() => 1);
  const handle = vi.fn(async () => [200, { ok: true }] as [number, unknown]);
  const full: Endpoint<number> = { name: 't', maxBytes: 1000, needsVisit: true, ready, handle, unavailable: { error: 'down' }, ...over };
  const handler = async (request: Request, log: Log) => new Hono().post('/api/t', ...endpoint(full, log)).request(request);
  return { ready, handle, handler };
}

function chunked(chunks: string[], length?: number) {
  let read = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (read === chunks.length) return controller.close();
      controller.enqueue(new TextEncoder().encode(chunks[read++]));
    },
  }, { highWaterMark: 0 });
  const headers = length === undefined ? undefined : { 'content-length': String(length) };
  const request = new Request('http://localhost/api/t', { method: 'POST', body, headers, duplex: 'half' } as RequestInit);
  return { request, read: () => read };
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

  it('refuses a declared length over the cap without reading the body', async () => {
    on();
    const { handler } = spec({ needsVisit: false });
    const r = chunked(['{}'], 5000);
    const res = await handler(r.request, context);
    expect(res.status).toBe(413);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.json()).toEqual({ error: 'The request is too large.' });
    expect(r.read()).toBe(0);
  });

  it('stops reading a chunked body once it passes the cap', async () => {
    on();
    const { handler } = spec({ needsVisit: false });
    const r = chunked(['x'.repeat(600), 'x'.repeat(600), 'x'.repeat(600)]);
    expect((await handler(r.request, context)).status).toBe(413);
    expect(r.read()).toBeLessThan(3);
  });

  it('counts bytes, not characters', async () => {
    on();
    const { handler, handle } = spec({ needsVisit: false, maxBytes: 7 });
    expect((await handler(chunked(['"', 'é'.repeat(3), '"']).request, context)).status).toBe(413);
    expect((await handler(chunked(['"é', 'é"']).request, context)).status).toBe(200);
    expect(handle.mock.calls[0][0].body).toBe('éé');
  });

  it('checks the visit before setup or the handler run', async () => {
    on();
    const { handler, ready, handle } = spec();
    for (const visit of [undefined, 'forged.1.x', await issueVisit('other', 12)]) {
      expect((await handler(req(JSON.stringify({ visit })), context)).status).toBe(401);
    }
    expect(ready).not.toHaveBeenCalled();
    expect(handle).not.toHaveBeenCalled();
  });

  it('passes the visit id to the handler', async () => {
    on();
    const { handler, handle } = spec();
    const visit = await issueVisit('s3cret', 12);
    const res = await handler(req(JSON.stringify({ visit })), context);
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(handle.mock.calls[0][0].visit).toBe(await readVisit(visit, 's3cret'));
  });

  it('passes a Response from the handler through as it is', async () => {
    on();
    const stream = new Response('data: {"text":"Hi"}\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
    const { handler } = spec({ needsVisit: false, handle: async () => stream });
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
