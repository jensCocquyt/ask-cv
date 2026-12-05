import type { Server } from 'node:http';
import { serve } from '@hono/node-server';
import { createApp, jsonLog } from './server';

const port = Number(process.env.PORT) || 8080;
const server = serve({ fetch: createApp().fetch, port }, () => jsonLog.log(`API listening on ${port}`)) as Server;

// The local server (npm run serve). On SIGTERM: stop taking requests, drop idle keep-alive sockets, and let open answers finish for up to 25 s.
process.on('SIGTERM', () => {
  jsonLog.log('SIGTERM: finishing open requests');
  server.close(() => process.exit(0));
  server.closeIdleConnections();
  setTimeout(() => {
    jsonLog.warn('Open requests did not finish in time; exiting');
    process.exit(0);
  }, 25_000).unref();
});
