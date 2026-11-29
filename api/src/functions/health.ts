import { app, type HttpRequest, type HttpResponseInit } from '@azure/functions';

// GET /api/health: proves the managed function is deployed and reachable.
export function health(request?: HttpRequest): HttpResponseInit {
  return {
    status: 200,
    jsonBody: { status: 'ok', xff: request?.headers.get('x-forwarded-for') ?? null, clientIp: request?.headers.get('x-azure-clientip') ?? null },
    headers: { 'Cache-Control': 'no-store' },
  };
}

app.http('health', {
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: health,
});
