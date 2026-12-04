import { describe, expect, it, vi } from 'vitest';
import type { HttpRequest, InvocationContext } from '@azure/functions';
import { adapt } from './index';

describe('the Functions adapter', () => {
  it('hands the handler a plain Request and passes its Response back as it is', async () => {
    const handler = vi.fn(async (request: Request) => new Response(`got ${await request.text()} from ${request.headers.get('x-forwarded-for')}`, { status: 201, headers: { 'Content-Type': 'text/event-stream' } }));
    const req = { url: 'http://localhost/api/chat', method: 'POST', headers: new Headers({ 'x-forwarded-for': '1.2.3.4' }), body: new Blob(['{}']).stream() } as unknown as HttpRequest;
    const res = await adapt(handler)(req, {} as InvocationContext);
    expect(res).toMatchObject({ status: 201, headers: { 'content-type': 'text/event-stream' } });
    expect(await new Response(res.body as ReadableStream).text()).toBe('got {} from 1.2.3.4');
  });
});
