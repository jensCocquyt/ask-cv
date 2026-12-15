import { describe, expect, it, vi } from 'vitest';
import type { HttpRequest, InvocationContext } from '@azure/functions';
import { adapt } from './azure';

function request(method: string, headers: Record<string, string>, body?: string) {
  return {
    url: 'https://ask-cv-api.azurewebsites.net/api/chat',
    method,
    headers: new Headers(headers),
    body: body === undefined ? null : new Blob([body]).stream(),
  } as unknown as HttpRequest;
}

describe('the Functions adapter', () => {
  it('hands the app a plain Request and passes its Response back as it is', async () => {
    const fetch = vi.fn(
      async (req: Request) =>
        new Response(`got ${await req.text()} from ${req.headers.get('x-forwarded-for')}`, {
          status: 201,
          headers: { 'Content-Type': 'text/event-stream' },
        }),
    );
    const res = await adapt(fetch)(
      request('POST', { 'x-forwarded-for': '1.2.3.4' }, '{}'),
      {} as InvocationContext,
    );
    expect(fetch.mock.calls[0][0].url).toBe('https://ask-cv-api.azurewebsites.net/api/chat');
    expect(res).toMatchObject({ status: 201, headers: { 'content-type': 'text/event-stream' } });
    expect(await new Response(res.body as ReadableStream).text()).toBe('got {} from 1.2.3.4');
  });

  it('passes a request without a body', async () => {
    const fetch = vi.fn(async (req: Request) => new Response(req.method));
    const res = await adapt(fetch)(request('OPTIONS', {}), {} as InvocationContext);
    expect(await new Response(res.body as ReadableStream).text()).toBe('OPTIONS');
  });
});
