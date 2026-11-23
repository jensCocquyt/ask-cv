import { app, type HttpResponseInit } from '@azure/functions';

// GET /api/health: proves the managed function is deployed and reachable.
export function health(): HttpResponseInit {
  return {
    status: 200,
    jsonBody: { status: 'ok' },
    headers: { 'Cache-Control': 'no-store' },
  };
}

app.http('health', {
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: health,
});
