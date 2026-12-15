import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, originAllowed } from './app';

const log = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
const app = createApp(log, ['https://jenscocquyt.dev', 'https://site-*.example.net']);

describe('the Hono server', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('answers the health check', async () => {
    const res = await app.request('/api/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('lets only the listed sites call it from a browser', async () => {
    const preflight = (origin: string) =>
      app.request('/api/chat', {
        method: 'OPTIONS',
        headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' },
      });
    expect(
      (await preflight('https://jenscocquyt.dev')).headers.get('Access-Control-Allow-Origin'),
    ).toBe('https://jenscocquyt.dev');
    expect(
      (await preflight('https://evil.example')).headers.get('Access-Control-Allow-Origin'),
    ).toBeNull();
  });

  it('keeps CORS and no-store on a 500 from a thrown error', async () => {
    vi.stubEnv('CHAT_ENABLED', 'true');
    vi.stubEnv('CHAT_SECRET', '');
    const res = await app.request('/api/chat', {
      method: 'POST',
      body: '{}',
      headers: { Origin: 'https://jenscocquyt.dev' },
    });
    expect(res.status).toBe(500);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://jenscocquyt.dev');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it('matches one host label for a * entry, and nothing more', () => {
    const allowed = ['https://site-*.example.net'];
    expect(originAllowed('https://site-69.example.net', allowed)).toBe(true);
    expect(originAllowed('https://site-.example.net', allowed)).toBe(false);
    expect(originAllowed('https://site-a.evil.com.example.net', allowed)).toBe(false);
    expect(originAllowed('https://site-a.example.net.evil.com', allowed)).toBe(false);
    expect(originAllowed('http://site-69.example.net', allowed)).toBe(false);
  });

  it('matches nothing when the origin is shorter than the text around the *', () => {
    expect(originAllowed('https://ab.net', ['https://ab*b.net'])).toBe(false);
  });

  it('matches nothing for an entry with more than one *', () => {
    expect(originAllowed('https://a-1.b-2.example.net', ['https://a-*.b-*.example.net'])).toBe(
      false,
    );
  });

  it('routes the chat endpoints to their handlers', async () => {
    vi.stubEnv('CHAT_ENABLED', '');
    expect((await app.request('/api/chat', { method: 'POST', body: '{}' })).status).toBe(503);
    expect((await app.request('/api/visit', { method: 'POST', body: '{}' })).status).toBe(503);
    expect((await app.request('/api/chat')).status).toBe(404);
  });
});
