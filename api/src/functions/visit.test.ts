import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HttpRequest, InvocationContext } from '@azure/functions';
import { readVisit } from '../chat/visit';
import { visit } from './visit';

const context = { log: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as InvocationContext;
function req(body: unknown): HttpRequest {
  return { body: new Blob([JSON.stringify(body)]).stream(), headers: new Headers({ 'x-forwarded-for': '203.0.113.7:5000' }) } as unknown as HttpRequest;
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
    const body = res.jsonBody as { visit: string; questions: number };
    expect(body.questions).toBe(30);
    expect(readVisit(body.visit, 's3cret', 12)).not.toBeNull();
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
