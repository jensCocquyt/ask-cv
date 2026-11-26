import { app, type HttpRequest, type HttpResponseInit } from '@azure/functions';
import { Readable } from 'node:stream';

// TEMPORARY (diag/stream-probe): does Static Web Apps pass a stream through, or buffer it?
// GET or POST /api/stream-probe?type=sse|ndjson|plain: six chunks, half a second apart.
app.setup({ enableHttpStream: true });

const TYPES: Record<string, string> = { sse: 'text/event-stream', ndjson: 'application/x-ndjson', plain: 'text/plain; charset=utf-8' };

async function* chunks() {
  for (let i = 1; i <= 6; i++) {
    yield `data: chunk ${i} written at ${Date.now()}\n\n`;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

export function probe(request: HttpRequest): HttpResponseInit {
  return {
    status: 200,
    body: Readable.from(chunks()),
    headers: {
      'Content-Type': TYPES[request.query.get('type') ?? 'sse'] ?? TYPES.sse,
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    },
  };
}

app.http('stream-probe', { methods: ['GET', 'POST'], authLevel: 'anonymous', handler: probe });
