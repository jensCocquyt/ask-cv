import { serve } from '@hono/node-server';
import { createApp, jsonLog } from './server';

// The local server (npm run serve). In Azure the same app runs as a Function (functions/index.ts).
const port = Number(process.env.PORT) || 8080;
serve({ fetch: createApp().fetch, port }, () => jsonLog.log(`API listening on ${port}`));
