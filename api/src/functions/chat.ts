import { app, type HttpRequest, type HttpResponseInit, type InvocationContext } from '@azure/functions';
import { foundryAnswerModel } from '../chat/answer';
import { readConfig } from '../chat/config';
import { loadContent } from '../chat/content';
import { decisionGate } from '../chat/gate';
import { BadRequest, handleChat, noAnswer, type ChatDeps } from '../chat/handle';

// POST /api/chat: { message, pasted?, history? } → ChatReply (see chat/types.ts).
// The free checks (kill switch, bot check, limits, budget) come with MIL-20.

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

export async function chat(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return { status: 400, jsonBody: { error: 'Send a JSON body.' }, headers };
  }

  let ready: Omit<ChatDeps, 'log'>;
  try {
    ready = deps();
  } catch (err) {
    context.error('chat is not configured', (err as Error).message);
    return { status: 200, jsonBody: noAnswer(), headers };
  }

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
