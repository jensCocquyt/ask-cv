import { app, type InvocationContext } from '@azure/functions';
import { PassThrough, type Readable } from 'node:stream';
import { foundryAnswerModel } from '../chat/answer';
import { readConfig } from '../chat/config';
import { loadContent } from '../chat/content';
import { decisionGate } from '../chat/gate';
import { BadRequest, answerQuestion, noAnswer, parseRequest, type ChatDeps, type ChatRequest, type OnText } from '../chat/handle';
import { tableHistory } from '../chat/history';
import { questionLog } from '../chat/questions';
import { quota } from '../chat/quota';
import type { TableClient } from '@azure/data-tables';
import { openTable, purgeOlderThan, tableCounters, type Counters } from '../chat/store';
import type { ChatEvent, ChatReply } from '../chat/types';
import { hashIp } from '../chat/visit';
import { endpoint, once, type Call, type Reply } from './endpoint';

// POST /api/chat: { visit, message, conversation? } → server-sent ChatEvents, the last one the ChatReply (see chat/types.ts).
// Free checks, in order: kill switch (CHAT_ENABLED), visit token (bot check), limits and budget.

type Ready = Omit<ChatDeps, 'log' | 'quota' | 'record' | 'history'> & {
  counters: Counters;
  questions: TableClient;
  turns: TableClient;
  secret: string;
  purge: () => Promise<unknown>;
};

/** Built on the first request and kept: a missing setting or content.json throws here. */
async function build(): Promise<Ready> {
  const config = readConfig();
  const content = loadContent();
  if (!config.storage || !config.secret) throw new Error('Set STORAGE_CONNECTION_STRING and CHAT_SECRET.');
  const table = await openTable(config.storage, 'counters');
  const questions = await openTable(config.storage, 'questions');
  const turns = await openTable(config.storage, 'turns');
  return {
    config,
    content,
    gate: config.gate.enabled ? decisionGate(config.gate) : null,
    answer: foundryAnswerModel(config.answer, content),
    counters: tableCounters(table),
    questions,
    turns,
    secret: config.secret,
    // Counters and turns are kept two days: longer than a visit (VISIT_HOURS, at most 48).
    purge: () => Promise.all([purgeOlderThan(table, 2), purgeOlderThan(turns, 2), purgeOlderThan(questions, config.retentionDays)]),
  };
}

let purgedOn = '';

/** Purges old rows once a day, in the background. Tried again on the next request if it fails. */
function purgeDaily(ready: Ready, context: InvocationContext) {
  const today = new Date().toISOString().slice(0, 10);
  if (purgedOn === today) return;
  purgedOn = today;
  ready.purge().catch((err) => {
    purgedOn = '';
    context.warn('purging old rows failed', err);
  });
}

async function answer({ body, visit, ip, ready, context }: Call<Ready>): Promise<Reply> {
  // Logged on every request, so a gate left off by mistake shows up in the logs straight away.
  if (!ready.gate) context.warn('GATE_ENABLED=false: the chat runs without the topic and abuse gate.');
  purgeDaily(ready, context);

  let request: ChatRequest;
  try {
    request = parseRequest(body, ready.config.limits);
  } catch (err) {
    if (err instanceof BadRequest) return [400, { error: err.message }];
    throw err;
  }

  const visitor = { visit, ipHash: ip && hashIp(ip, ready.secret) };
  const deps: ChatDeps = {
    ...ready,
    quota: quota(ready.counters, ready.config.quota, visitor),
    record: questionLog(ready.questions, visit),
    history: tableHistory(ready.turns, visit, ready.config.limits),
    log: (msg, data) => context.log(msg, data ?? {}),
  };

  return answerStream((onText) => answerQuestion(request, deps, onText), context);
}

/**
 * Sends the answer as server-sent events while it is written: text events, then the reply. A failure ends as "No answer".
 * The function isn't done until the stream ends, so the logs still land.
 */
export function answerStream(work: (onText: OnText) => Promise<ChatReply>, context: InvocationContext): Readable {
  const events = new PassThrough();
  // A visitor who leaves mid-answer must not take the worker down. The question is still finished, booked and logged.
  events.on('error', (err) => context.warn('the answer stream broke', err.message));
  function send(event: ChatEvent) {
    events.write(`data: ${JSON.stringify(event)}\n\n`);
  }
  work((text) => send({ text }))
    .catch((err) => {
      context.error('chat failed', err);
      return noAnswer();
    })
    .then((reply) => send({ reply }))
    .catch((err) => context.error('sending the reply failed', err))
    .finally(() => events.end());
  return events;
}

/** Well above the largest valid request (pasted text), far below anything abusive. */
const MAX_BODY_BYTES = 128 * 1024;

export const chat = endpoint({
  name: 'chat',
  maxBytes: MAX_BODY_BYTES,
  needsVisit: true,
  ready: once(build),
  // A setup fault fails loudly with a 500, not a quiet "No answer".
  unavailable: noAnswer(),
  handle: answer,
});

// Without this the whole reply is held back until it is finished.
app.setup({ enableHttpStream: true });

app.http('chat', {
  methods: ['POST'],
  authLevel: 'anonymous',
  handler: chat,
});
