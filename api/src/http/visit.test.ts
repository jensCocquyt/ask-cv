import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readVisit } from '../chat/visit';
import { endpoint, type Log } from './endpoint';
import { visit as spec } from './visit';

const context = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
const visit = (request: Request, log: Log) => new Hono().post('/api/visit', ...endpoint(spec, log)).request(request);
function req(body: unknown): Request {
  return new Request('http://localhost/api/visit', { method: 'POST', body: JSON.stringify(body), headers: { 'x-forwarded-for': '203.0.113.7:5000' } });
}

describe('POST /api/visit', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  function on() {
    vi.stubEnv('CHAT_ENABLED', 'true');
    vi.stubEnv('CHAT_SECRET', 's3cret');
    vi.stubEnv('TURNSTILE_SECRET_KEY', 'ts');
  }

  it('is off with the chat', async () => {
    vi.stubEnv('CHAT_ENABLED', '');
    expect((await visit(req({ turnstile: 't' }), context)).status).toBe(503);
  });

  it('issues a signed visit when Turnstile passes', async () => {
    on();
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true })));
    const res = await visit(req({ turnstile: 't' }), context);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { visit: string; questions: number };
    expect(body.questions).toBe(30);
    expect(await readVisit(body.visit, 's3cret')).not.toBeNull();
  });

  it('refuses a failed or missing bot check', async () => {
    on();
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: false })));
    expect((await visit(req({ turnstile: 't' }), context)).status).toBe(403);
    expect((await visit(req({}), context)).status).toBe(400);
  });

  it('rejects an oversized body', async () => {
    on();
    expect((await visit(req({ turnstile: 'x'.repeat(5000) }), context)).status).toBe(413);
  });

  it('fails loudly without its settings', async () => {
    vi.stubEnv('CHAT_ENABLED', 'true');
    vi.stubEnv('CHAT_SECRET', '');
    expect((await visit(req({ turnstile: 't' }), context)).status).toBe(500);
  });
});
