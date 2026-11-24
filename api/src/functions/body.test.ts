import { describe, expect, it } from 'vitest';
import type { HttpRequest } from '@azure/functions';
import { readBody } from './body';

function req(chunks: string[], length?: number) {
  let read = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (read === chunks.length) return controller.close();
      controller.enqueue(new TextEncoder().encode(chunks[read++]));
    },
  }, { highWaterMark: 0 });
  const headers = new Headers(length === undefined ? {} : { 'content-length': String(length) });
  return { request: { body, headers } as unknown as HttpRequest, read: () => read };
}

describe('readBody', () => {
  it('refuses a declared length over the cap without reading the body', async () => {
    const r = req(['{}'], 5000);
    expect(await readBody(r.request, 4096)).toBeNull();
    expect(r.read()).toBe(0);
  });

  it('stops reading a chunked body once it passes the cap', async () => {
    const r = req(['x'.repeat(3000), 'x'.repeat(3000), 'x'.repeat(3000)]);
    expect(await readBody(r.request, 4096)).toBeNull();
    expect(r.read()).toBeLessThan(3);
  });

  it('counts bytes, not characters', async () => {
    expect(await readBody(req(['é'.repeat(3)]).request, 5)).toBeNull();
    expect(await readBody(req(['é', 'é']).request, 5)).toBe('éé');
  });
});
