import type { Context } from 'hono';
import { stream } from 'hono/streaming';
import { foundryAnswerModel } from '../chat/answer';
import { loggedFetch } from '../chat/calls';
import { readConfig } from '../chat/config';
import { loadContent } from '../chat/content';
import { buildSystemPrompt } from '../chat/prompt';
import { answerQuestion, noAnswer, parseRequest, questionDeadline, type Answered, type Asked, type ChatDeps, type OnText } from '../chat/handle';
import { tableHistory } from '../chat/history';
import { questionLog } from '../chat/questions';
import { quota } from '../chat/quota';
import type { TableClient } from '@azure/data-tables';
import { openTable, tableCounters, type Counters } from '../chat/store';
import type { ChatEvent } from '../chat/types';
import { hashIp } from '../chat/visit';
import { once, type Call, type Endpoint, type Log, type Reply } from './endpoint';

// POST /api/chat: { visit, message, conversation? } → server-sent ChatEvents, the last one the ChatReply (see chat/types.ts).
// Free checks, in order: kill switch (CHAT_ENABLED), visit token (bot check), limits and budget.
// Old rows are purged by the nightly workflow (purge-questions.yml).

type Ready = Omit<ChatDeps, 'log' | 'quota' | 'record' | 'history'> & {
  counters: Counters;
  questions: TableClient;
  turns: TableClient;
  secret: string;
};

/** Built on the first request and kept: a missing setting or content.json throws here. */
async function build(): Promise<Ready> {
  const config = readConfig();
  const content = loadContent();
  if (!config.storage || !config.secret) throw new Error('Set STORAGE_ACCOUNT_URL (or STORAGE_CONNECTION_STRING) and CHAT_SECRET.');
  const { storage } = config;
  const [counters, questions, turns] = await Promise.all(['counters', 'questions', 'turns'].map((name) => openTable(storage, name)));
  return {
    config,
    content,
    systemChars: buildSystemPrompt(content).length,
    answer: foundryAnswerModel(config.answer, content, loggedFetch((message, data) => console.warn(JSON.stringify({ level: 'warn', message, data })))),
    counters: tableCounters(counters),
    questions,
    turns,
    secret: config.secret,
  };
}

async function answer({ c, body, visit, ip, ready, log, startedAt }: Call<Ready>): Promise<Reply> {
  let request: Asked;
  try {
    request = parseRequest(body, ready.config.limits);
  } catch (err) {
    return [400, { error: (err as Error).message }];
  }

  const visitor = { visit, ipHash: ip && hashIp(ip, ready.secret) };
  const deps: ChatDeps = {
    ...ready,
    quota: quota(ready.counters, ready.config.quota, visitor),
    record: questionLog(ready.questions, visit),
    history: tableHistory(ready.turns, visit, ready.config.limits),
    log: (msg, data) => log.log(msg, data ?? {}),
  };

  return answerStream(c, (onText) => answerQuestion(request, deps, onText, questionDeadline(startedAt)), log);
}

/**
 * Sends the answer as server-sent events while it is written: text events, then the reply. A failure ends as "No answer".
 * The stream ends once the bookkeeping is saved, so the rows and logs still land.
 */
export function answerStream(c: Context, work: (onText: OnText) => Promise<Answered>, log: Log): Response {
  // Proxies pass text/event-stream through as it is written. Any other type may be held back until the end.
  c.header('Content-Type', 'text/event-stream');
  c.header('Cache-Control', 'no-store, no-transform');
  return stream(c, async (events) => {
    // A visitor who leaves mid-answer must not take the worker down. The question is still finished, booked and logged.
    events.onAbort(() => log.warn('the answer stream broke'));
    function send(event: ChatEvent) {
      void events.write(`data: ${JSON.stringify(event)}\n\n`);
    }
    await work((text) => send({ text }))
      .catch((err) => {
        log.error('chat failed', err);
        return { reply: noAnswer(), saved: undefined };
      })
      .then(({ reply, saved }) => {
        send({ reply });
        return saved;
      })
      .catch((err) => log.error('sending the reply failed', err));
  });
}

/** Well above the largest valid request (pasted text), far below anything abusive. */
const MAX_BODY_BYTES = 128 * 1024;

export const chat: Endpoint<Ready> = {
  name: 'chat',
  maxBytes: MAX_BODY_BYTES,
  needsVisit: true,
  ready: once(build),
  // A setup fault fails loudly with a 500, not a quiet "No answer".
  unavailable: noAnswer(),
  handle: answer,
};
