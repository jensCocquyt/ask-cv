import { describe, expect, it, vi } from 'vitest';
import type { HttpRequest } from '@azure/functions';
import { readBody } from './body';

function req(body: string, length?: number) {
  const text = vi.fn(async () => body);
  const headers = new Headers(length === undefined ? {} : { 'content-length': String(length) });
  return { request: { text, headers } as unknown as HttpRequest, text };
}

describe('readBody', () => {
  it('refuses a declared length over the cap without reading the body', async () => {
    const { request, text } = req('{}', 5000);
    expect(await readBody(request, 4096)).toBeNull();
    expect(text).not.toHaveBeenCalled();
  });

  it('counts bytes, not characters', async () => {
    expect(await readBody(req('é'.repeat(3)).request, 5)).toBeNull();
    expect(await readBody(req('é'.repeat(2)).request, 5)).toBe('éé');
  });
});
