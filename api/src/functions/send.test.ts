import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HttpRequest, InvocationContext } from '@azure/functions';
import { readConfig } from '../chat/config';
import { MaybeSent, type Mailer } from '../chat/send';
import { memoryCounters } from '../chat/store';
import { issueVisit } from '../chat/visit';
import { send, sendQuestion, type Ready } from './send';

const context = { log: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as InvocationContext;
const req = { body: new Blob(['{}']).stream(), headers: new Headers() } as unknown as HttpRequest;

describe('POST /api/send-question', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('is off with the chat', async () => {
    vi.stubEnv('CHAT_ENABLED', '');
    expect((await send(req, context)).status).toBe(503);
  });

  it('rejects an oversized body', async () => {
    vi.stubEnv('CHAT_ENABLED', 'true');
    const big = { body: new Blob(['x'.repeat(20_000)]).stream(), headers: new Headers() } as unknown as HttpRequest;
    expect((await send(big, context)).status).toBe(413);
  });

  it('needs a visit before touching storage', async () => {
    vi.stubEnv('CHAT_ENABLED', 'true');
    vi.stubEnv('CHAT_SECRET', 's3cret');
    expect((await send(req, context)).status).toBe(401);
  });

  it('fails loudly without its settings', async () => {
    vi.stubEnv('CHAT_ENABLED', 'true');
    vi.stubEnv('CHAT_SECRET', 's3cret');
    vi.stubEnv('ACS_CONNECTION_STRING', '');
    const withVisit = { body: new Blob([JSON.stringify({ visit: issueVisit('s3cret') })]).stream(), headers: new Headers() } as unknown as HttpRequest;
    expect((await send(withVisit, context)).status).toBe(500);
  });
});

describe('sendQuestion', () => {
  const config = readConfig({ SENDS_PER_VISIT: '2', SENDS_PER_IP_DAY: '2' });
  const ask = (b: { visit: string }, ip: string | undefined, r: Ready, log = vi.fn()) =>
    sendQuestion({ body: b, visit: b.visit, ip, ready: r, context: { log } as unknown as InvocationContext });
  function ready(mail: Mailer = vi.fn(async () => {})) {
    return { config, secret: 's3cret', counters: memoryCounters(), mail } satisfies Ready;
  }
  // The visit id, as endpoint() passes it once the token checks out.
  const body = (over: object = {}) => ({ visit: randomUUID(), question: 'Rates?', email: 'a@b.be', ...over });
  const total = (r: ReturnType<typeof ready>) => [...r.counters.values.values()].reduce((a, b) => a + b, 0);

  it('emails Jens with the visitor as reply-to', async () => {
    const r = ready();
    expect(await ask(body(), '203.0.113.7', r)).toEqual([200, { sent: true }]);
    expect(r.mail).toHaveBeenCalledWith(expect.objectContaining({ replyTo: 'a@b.be' }));
  });

  it('needs valid input', async () => {
    expect((await ask(body({ email: 'nope' }), '203.0.113.7', ready()))[0]).toBe(400);
  });

  it('limits sends per visit', async () => {
    const r = ready();
    const b = body();
    for (let i = 0; i < 2; i++) await ask(b, '203.0.113.7', r);
    expect(await ask(b, '203.0.113.7', r)).toEqual([429, { error: 'Send limit reached for this visit.' }]);
  });

  it('limits sends per IP and gives the visit its send back', async () => {
    const r = ready();
    for (let i = 0; i < 2; i++) await ask(body(), '203.0.113.7', r);
    const b = body();
    expect(await ask(b, '203.0.113.7', r)).toEqual([429, { error: 'Send limit reached for today.' }]);
    // Another IP can still use the same visit.
    expect((await ask(b, '198.51.100.1', r))[0]).toBe(200);
  });

  it('caps sends per day site-wide', async () => {
    const r = { ...ready(), config: readConfig({ SENDS_PER_DAY: '2' }) };
    for (const ip of ['1.1.1.1', '2.2.2.2']) expect((await ask(body(), ip, r))[0]).toBe(200);
    expect((await ask(body(), '3.3.3.3', r))[0]).toBe(429);
  });

  it('refuses to send without a client IP', async () => {
    const r = ready();
    expect((await ask(body(), undefined, r))[0]).toBe(403);
    expect(r.counters.values.size).toBe(0);
  });

  it('gives the visit count back when storage fails on the IP count', async () => {
    const r = ready();
    const counters = { add: (p: string, row: string, a: number, m?: number) => (p.startsWith('send-') && a > 0 ? Promise.reject(new Error('busy')) : r.counters.add(p, row, a, m)) };
    await expect(ask(body(), '203.0.113.7', { ...r, counters })).rejects.toThrow('busy');
    expect(total(r)).toBe(0);
  });

  it('still answers 502 when giving a count back fails', async () => {
    const r = ready(async () => { throw new Error('ACS down'); });
    const counters = { add: (p: string, row: string, a: number, m?: number) => (a < 0 ? Promise.reject(new Error('busy')) : r.counters.add(p, row, a, m)) };
    expect((await ask(body(), '203.0.113.7', { ...r, counters }))[0]).toBe(502);
  });

  it('gives the counters back when the email fails', async () => {
    const r = ready(async () => { throw new Error('ACS down'); });
    expect((await ask(body(), '203.0.113.7', r))[0]).toBe(502);
    expect(total(r)).toBe(0);
  });

  it('keeps the counters when the email may have gone out', async () => {
    const r = ready(async () => { throw new MaybeSent('slow'); });
    expect(await ask(body(), '203.0.113.7', r)).toEqual([202, { sent: true, confirmed: false }]);
    expect(total(r)).toBe(3);
  });

  it('keeps the address out of the log when the error quotes it', async () => {
    const r = ready(async () => { throw new Error('Invalid reply-to A@B.BE and a%40b.be'); });
    const logged = vi.fn();
    await ask(body(), '203.0.113.7', r, logged);
    expect(JSON.stringify(logged.mock.calls).toLowerCase()).not.toMatch(/a@b\.be|a%40b/);
  });
});
