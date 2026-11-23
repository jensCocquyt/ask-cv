import { app, type HttpRequest, type HttpResponseInit, type InvocationContext } from '@azure/functions';
import { foundryAnswerModel } from '../chat/answer';
import { readConfig } from '../chat/config';
import { loadContent } from '../chat/content';
import { decisionGate } from '../chat/gate';
import { BadRequest, handleChat, noAnswer, type ChatDeps } from '../chat/handle';

// POST /api/chat: { message, pasted?, history? } → ChatReply (see chat/types.ts).
// CHAT_ENABLED is the kill switch. The other free checks (bot check, limits, budget) come with MIL-20.

let cached: Omit<ChatDeps, 'log'> | null = null;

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

const headers = { 'Cache-Control': 'no-store' };

/** Well above the largest valid request (pasted text plus earlier turns), far below anything abusive. */
const MAX_BODY_BYTES = 128 * 1024;

export async function chat(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  // Kill switch, read on every call so flipping the app setting needs no deploy.
  if (process.env.CHAT_ENABLED !== 'true') {
    return { status: 503, jsonBody: { error: 'The chat is switched off.' }, headers };
  }

  // Reject oversized bodies before reading them. The character caps in handleChat do the fine-grained check.
  const length = Number(request.headers.get('content-length') ?? '0');
  if (length > MAX_BODY_BYTES) {
    return { status: 413, jsonBody: { error: 'The request is too large.' }, headers };
  }

  let body: unknown;
  try {
    const text = await request.text();
    if (Buffer.byteLength(text) > MAX_BODY_BYTES) {
      return { status: 413, jsonBody: { error: 'The request is too large.' }, headers };
    }
    body = JSON.parse(text);
  } catch {
    return { status: 400, jsonBody: { error: 'Send a JSON body.' }, headers };
  }

  let ready: Omit<ChatDeps, 'log'>;
  try {
    ready = deps();
  } catch (err) {
    // A setup fault (missing setting, CONTENT.md not found) fails loudly with a 500, not a quiet "No answer".
    context.error('chat is not configured', (err as Error).message);
    return { status: 500, jsonBody: noAnswer(), headers };
  }

  // Logged on every request, so a gate left off by mistake shows up in the logs straight away.
  if (!ready.gate) context.warn('GATE_ENABLED=false: the chat runs without the topic and abuse gate.');

  try {
    const reply = await handleChat(body, { ...ready, log: (msg, data) => context.log(msg, data ?? {}) });
    return { status: 200, jsonBody: reply, headers };
  } catch (err) {
    if (err instanceof BadRequest) return { status: 400, jsonBody: { error: err.message }, headers };
    context.error('chat failed', err);
    return { status: 200, jsonBody: noAnswer(), headers };
  }
}

app.http('chat', {
  methods: ['POST'],
  authLevel: 'anonymous',
  handler: chat,
});
