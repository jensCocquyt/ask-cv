import { serve } from '@hono/node-server';
import { createApp, jsonLog } from './server';

const port = Number(process.env.PORT) || 8080;
const server = serve({ fetch: createApp().fetch, port }, () => jsonLog.log(`API listening on ${port}`));

// A new revision or a scale-in sends SIGTERM: stop taking requests and let open answers finish.
process.on('SIGTERM', () => server.close(() => process.exit(0)));
