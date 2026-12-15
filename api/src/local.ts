import { serve } from '@hono/node-server';
import { jsonLog } from './http/middleware';
import { createApp } from './app';

// The local server (npm run serve). In Azure the same app runs as a Function (azure.ts).
const port = Number(process.env.PORT) || 8080;
serve({ fetch: createApp().fetch, port }, () => jsonLog.log(`API listening on ${port}`));
