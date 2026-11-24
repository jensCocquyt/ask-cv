import type { HttpRequest } from '@azure/functions';

/** The body as text, or null when it is over max bytes. A declared Content-Length over max is refused before reading. */
export async function readBody(request: HttpRequest, max: number): Promise<string | null> {
  if (Number(request.headers.get('content-length')) > max) return null;
  const text = await request.text();
  return Buffer.byteLength(text) > max ? null : text;
}
