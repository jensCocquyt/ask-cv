import { afterEach, describe, expect, it, vi } from 'vitest';

// API_URL is read when the module loads, so each case loads it fresh.
async function load(url: string | undefined) {
  vi.resetModules();
  if (url !== undefined) vi.stubEnv('VITE_API_URL', url);
  return import('./apiUrl');
}

afterEach(() => vi.unstubAllEnvs());

describe('apiUrl', () => {
  it('puts the API address in front of the path', async () => {
    const { apiUrl } = await load('https://api.example.com');
    expect(apiUrl('/api/chat')).toBe('https://api.example.com/api/chat');
  });

  it('drops trailing slashes from the address', async () => {
    const { apiUrl } = await load('https://api.example.com//');
    expect(apiUrl('/api/health')).toBe('https://api.example.com/api/health');
  });

  it('keeps the path on this site when no address is set', async () => {
    const { apiUrl } = await load('');
    expect(apiUrl('/api/visit')).toBe('/api/visit');
  });
});
