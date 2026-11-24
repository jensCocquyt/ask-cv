import { app, type HttpRequest, type HttpResponseInit, type InvocationContext } from '@azure/functions';
import { foundryAnswerModel } from '../chat/answer';
import { readConfig } from '../chat/config';
import { loadContent } from '../chat/content';
import { decisionGate } from '../chat/gate';
import { BadRequest, handleChat, noAnswer, type ChatDeps } from '../chat/handle';
import { questionLog } from '../chat/questions';
import { quota } from '../chat/quota';
import type { TableClient } from '@azure/data-tables';
import { openTable, purgeOlderThan, tableCounters, type Counters } from '../chat/store';
import { clientIp, hashIp, readVisit } from '../chat/visit';
import { readBody } from './body';

// POST /api/chat: { visit, message, pasted?, history? } → ChatReply (see chat/types.ts).
// Free checks, in order: kill switch (CHAT_ENABLED), visit token (bot check), limits and budget.

type Ready = Omit<ChatDeps, 'log' | 'quota' | 'record'> & {
  counters: Counters;
  questions: TableClient;
  secret: string;
  purge: () => Promise<unknown>;
};
let cached: Promise<Ready> | undefined;

/** Built on the first request and kept: a missing setting or content.json throws here. */
async function build(): Promise<Ready> {
  const config = readConfig();
  const content = loadContent();
  if (!config.storage || !config.secret) throw new Error('Set STORAGE_CONNECTION_STRING and CHAT_SECRET.');
  const table = await openTable(config.storage, 'counters');
  const questions = await openTable(config.storage, 'questions');
  return {
    config,
    content,
    gate: config.gate.enabled ? decisionGate(config.gate) : null,
    answer: foundryAnswerModel(config.answer, content),
    counters: tableCounters(table),
    questions,
    secret: config.secret,
    // Counters are kept two days: long enough for every per-day and per-visit check.
    purge: () => Promise.all([purgeOlderThan(table, 2), purgeOlderThan(questions, config.retentionDays)]),
  };
}

function deps(): Promise<Ready> {
  cached ??= build().catch((err) => {
    cached = undefined;
    throw err;
  });
  return cached;
}

let purgedOn = '';

/** Well above the largest valid request (pasted text plus earlier turns), far below anything abusive. */
const MAX_BODY_BYTES = 128 * 1024;

export async function chat(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  const respond = (status: number, jsonBody: unknown) => ({ status, jsonBody, headers: { 'Cache-Control': 'no-store' } });

  // Kill switch, read on every call so flipping the app setting needs no deploy.
  if (process.env.CHAT_ENABLED !== 'true') return respond(503, { error: 'The chat is switched off.' });

  const text = await readBody(request, MAX_BODY_BYTES);
  if (text === null) return respond(413, { error: 'The request is too large.' });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return respond(400, { error: 'Send a JSON body.' });
  }

  let ready, visit;
  try {
    // The visit is checked before anything touches storage or a model.
    const { secret, visitHours } = readConfig();
    if (!secret) throw new Error('Set CHAT_SECRET.');
    visit = readVisit((body as { visit?: unknown } | null)?.visit, secret, visitHours);
    if (!visit) return respond(401, { error: 'Start a visit first (POST /api/visit).' });
    ready = await deps();
  } catch (err) {
    // A setup fault fails loudly with a 500, not a quiet "No answer".
    context.error('chat is not configured', (err as Error).message);
    return respond(500, noAnswer());
  }
  // Logged on every request, so a gate left off by mistake shows up in the logs straight away.
  if (!ready.gate) context.warn('GATE_ENABLED=false: the chat runs without the topic and abuse gate.');

  const ip = clientIp(request.headers.get('x-forwarded-for'));
  const visitor = { visit, ipHash: ip && hashIp(ip, ready.secret) };

  const today = new Date().toISOString().slice(0, 10);
  if (purgedOn !== today) {
    purgedOn = today;
    // Try again on the next request if it fails.
    ready.purge().catch((err) => { purgedOn = ''; context.warn('purging old rows failed', err); });
  }

  try {
    const log = (msg: string, data?: Record<string, unknown>) => context.log(msg, data ?? {});
    return respond(200, await handleChat(body, {
      ...ready,
      quota: quota(ready.counters, ready.config.quota, visitor),
      record: questionLog(ready.questions, visit),
      log,
    }));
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
