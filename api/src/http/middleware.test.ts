import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { issueVisit, readVisit } from '../visit/token';
import type { Log } from '../log';
import {
  jsonBody,
  maxBytes,
  onError,
  perRequest,
  requireVisit,
  switchedOn,
  type Env,
} from './middleware';

const context = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
function req(body: string): Request {
  return new Request('http://localhost/api/t', { method: 'POST', body });
}

function spec({
  needsVisit = true,
  max = 1000,
  handle = vi.fn(async (c: Context<Env>) => c.json({ ok: true })),
} = {}) {
  const checks = needsVisit ? [jsonBody, requireVisit] : [jsonBody];
  function handler(request: Request, log: Log) {
    const app = new Hono<Env>().use(perRequest(log));
    app.onError(onError);
    return app.post('/api/t', switchedOn, maxBytes(max), ...checks, handle).request(request);
  }
  return { handle, handler };
}

function chunked(chunks: string[], length?: number) {
  let read = 0;
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (read === chunks.length) return controller.close();
        controller.enqueue(new TextEncoder().encode(chunks[read++]));
      },
    },
    { highWaterMark: 0 },
  );
  const headers = length === undefined ? undefined : { 'content-length': String(length) };
  const request = new Request('http://localhost/api/t', {
    method: 'POST',
    body,
    headers,
    duplex: 'half',
  } as RequestInit);
  return { request, read: () => read };
}

describe('chat route checks', () => {
  afterEach(() => vi.unstubAllEnvs());
  function on() {
    vi.stubEnv('CHAT_ENABLED', 'true');
    vi.stubEnv('CHAT_SECRET', 's3cret');
  }

  it('logs the raw X-Forwarded-For only when asked, even with the chat off', async () => {
    const log = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const { handler } = spec();
    const request = () =>
      new Request('http://localhost/api/t', {
        method: 'POST',
        body: '{}',
        headers: { 'x-forwarded-for': '6.6.6.6, 203.0.113.9' },
      });
    await handler(request(), log);
    expect(log.log).not.toHaveBeenCalled();
    vi.stubEnv('LOG_FORWARDED_FOR', 'true');
    await handler(request(), log);
    expect(log.log).toHaveBeenCalledWith('x-forwarded-for', '6.6.6.6, 203.0.113.9');
  });

  it('is off unless CHAT_ENABLED=true', async () => {
    vi.stubEnv('CHAT_ENABLED', '');
    const { handler, handle } = spec();
    expect((await handler(req('{}'), context)).status).toBe(503);
    expect(handle).not.toHaveBeenCalled();
  });

  it('stays a clean 503 when an unrelated setting is invalid', async () => {
    vi.stubEnv('CHAT_ENABLED', '');
    vi.stubEnv('ANSWER_EFFORT_JOB_FIT', 'max');
    const { handler } = spec();
    expect((await handler(req('{}'), context)).status).toBe(503);
  });

  it('rejects an oversized body and a body that is not JSON', async () => {
    on();
    const { handler, handle } = spec();
    expect((await handler(req('x'.repeat(2000)), context)).status).toBe(413);
    expect((await handler(req('not json'), context)).status).toBe(400);
    expect(handle).not.toHaveBeenCalled();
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
    const { handler, handle } = spec({ needsVisit: false, max: 7 });
    expect((await handler(chunked(['"', 'é'.repeat(3), '"']).request, context)).status).toBe(413);
    expect((await handler(chunked(['"é', 'é"']).request, context)).status).toBe(200);
    expect(handle.mock.calls[0][0].get('body')).toBe('éé');
  });

  it('checks the visit before the handler runs', async () => {
    on();
    const { handler, handle } = spec();
    for (const visit of [undefined, 'forged.1.x', await issueVisit('other', 12)]) {
      expect((await handler(req(JSON.stringify({ visit })), context)).status).toBe(401);
    }
    expect(handle).not.toHaveBeenCalled();
  });

  it('passes the visit id to the handler', async () => {
    on();
    const { handler, handle } = spec();
    const visit = await issueVisit('s3cret', 12);
    const res = await handler(req(JSON.stringify({ visit })), context);
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(handle.mock.calls[0][0].get('visit')).toBe(await readVisit(visit, 's3cret'));
  });

  it('answers a bad request with its status and reason, without logging it', async () => {
    on();
    const log = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const { handler } = spec({
      needsVisit: false,
      handle: vi.fn(async () => {
        throw new HTTPException(400, { message: '"message" must be a non-empty string.' });
      }),
    });
    const res = await handler(req('{}'), log);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: '"message" must be a non-empty string.' });
    expect(log.error).not.toHaveBeenCalled();
  });

  it('turns a thrown error into a logged 500', async () => {
    on();
    const log = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const { handler } = spec({
      needsVisit: false,
      handle: vi.fn(async () => {
        throw new Error('Set X.');
      }),
    });
    const res = await handler(req('{}'), log);
    expect(res.status).toBe(500);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.json()).toEqual({ error: 'The chat is not available.' });
    expect(log.error).toHaveBeenCalledWith('/api/t failed', expect.any(Error));
  });

  it('fails loudly with a 500 without CHAT_SECRET', async () => {
    vi.stubEnv('CHAT_ENABLED', 'true');
    vi.stubEnv('CHAT_SECRET', '');
    const { handler, handle } = spec();
    expect((await handler(req(JSON.stringify({ visit: 'x' })), context)).status).toBe(500);
    expect(handle).not.toHaveBeenCalled();
  });
});
