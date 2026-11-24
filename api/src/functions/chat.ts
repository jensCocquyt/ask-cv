import { app, type HttpRequest, type HttpResponseInit, type InvocationContext } from '@azure/functions';
import { foundryAnswerModel } from '../chat/answer';
import { readConfig } from '../chat/config';
import { loadContent } from '../chat/content';
import { decisionGate } from '../chat/gate';
import { BadRequest, handleChat, noAnswer, type ChatDeps } from '../chat/handle';

// POST /api/chat: { message, pasted?, history? } → ChatReply (see chat/types.ts).
// CHAT_ENABLED is the kill switch. The other free checks (bot check, limits, budget) come with MIL-20.

let cached: Omit<ChatDeps, 'log'> | undefined;

/** Built on the first request and kept: a missing setting or content.json throws here. */
function deps(): Omit<ChatDeps, 'log'> {
  if (!cached) {
    const config = readConfig();
    const content = loadContent();
    cached = {
      config,
      content,
      gate: config.gate.enabled ? decisionGate(config.gate) : null,
      answer: foundryAnswerModel(config.answer, content),
    };
  }
  return cached;
}

/** Well above the largest valid request (pasted text plus earlier turns), far below anything abusive. */
const MAX_BODY_BYTES = 128 * 1024;

export async function chat(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  const respond = (status: number, jsonBody: unknown) => ({ status, jsonBody, headers: { 'Cache-Control': 'no-store' } });

  // Kill switch, read on every call so flipping the app setting needs no deploy.
  if (process.env.CHAT_ENABLED !== 'true') return respond(503, { error: 'The chat is switched off.' });

  const text = await request.text();
  if (Buffer.byteLength(text) > MAX_BODY_BYTES) return respond(413, { error: 'The request is too large.' });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return respond(400, { error: 'Send a JSON body.' });
  }

  let ready;
  try {
    ready = deps();
  } catch (err) {
    // A setup fault fails loudly with a 500, not a quiet "No answer".
    context.error('chat is not configured', (err as Error).message);
    return respond(500, noAnswer());
  }
  // Logged on every request, so a gate left off by mistake shows up in the logs straight away.
  if (!ready.gate) context.warn('GATE_ENABLED=false: the chat runs without the topic and abuse gate.');

  try {
    return respond(200, await handleChat(body, { ...ready, log: (msg, data) => context.log(msg, data ?? {}) }));
  } catch (err) {
    if (err instanceof BadRequest) return respond(400, { error: err.message });
    context.error('chat failed', err);
    return respond(200, noAnswer());
  }
}

app.http('chat', {
  methods: ['POST'],
  authLevel: 'anonymous',
  handler: chat,
});
