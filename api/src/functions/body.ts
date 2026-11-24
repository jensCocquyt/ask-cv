import type { HttpRequest } from '@azure/functions';

/** The body as text, or null when it is over max bytes. Stops reading once past max, so a chunked upload isn't buffered whole. */
export async function readBody(request: HttpRequest, max: number): Promise<string | null> {
  if (Number(request.headers.get('content-length')) > max) return null;
  if (!request.body) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body) {
    size += chunk.byteLength;
    if (size > max) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}
