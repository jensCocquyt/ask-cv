// GET /api/health: proves the API is deployed and reachable. The page calls it on load to wake an idle API.
export function health(): Response {
  return Response.json({ status: 'ok' }, { headers: { 'Cache-Control': 'no-store' } });
}
