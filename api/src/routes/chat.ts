import type { Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import { foundryAnswerModel } from '../chat/answer';
import { loggedFetch } from '../chat/usage';
import { requiredConfig } from '../config';
import { loadContent } from '../chat/content';
import { buildSystemPrompt } from '../chat/prompt';
import {
  answerQuestion,
  noAnswer,
  parseRequest,
  questionDeadline,
  type Answered,
  type Asked,
  type ChatDeps,
  type OnText,
} from '../chat/question';
import { tableHistory } from '../chat/history';
import { questionLog } from '../storage/questions';
import { quota } from '../chat/limits';
import type { TableClient } from '@azure/data-tables';
import { openTable, tableCounters, type Counters } from '../storage/tables';
import type { ChatEvent } from '../chat/types';
import { hashIp } from '../visit/token';
import { ipOf, jsonLog, once, type Env, type Log } from '../http/middleware';

// Old rows are purged by the nightly workflow (purge-questions.yml).

type Ready = Omit<ChatDeps, 'log' | 'quota' | 'record' | 'history'> & {
  counters: Counters;
  questions: TableClient;
  turns: TableClient;
  secret: string;
};

/** A missing setting or content.json throws here. */
async function build(): Promise<Ready> {
  const config = requiredConfig('storage', 'secret');
  const content = loadContent();
  const { storage } = config;
  const [counters, questions, turns] = await Promise.all(['counters', 'questions', 'turns'].map((name) => openTable(storage, name)));
  return {
    config,
    content,
    systemChars: buildSystemPrompt(content).length,
    answer: foundryAnswerModel(config.answer, content, loggedFetch(jsonLog.warn)),
    counters: tableCounters(counters),
    questions,
    turns,
    secret: config.secret,
  };
}

const ready = once(build);

export async function chat(c: Context<Env>): Promise<Response> {
  const { visit, log, startedAt } = c.var;
  const deps = await ready();
  let request: Asked;
  try {
    request = parseRequest(c.get('body'), deps.config.limits);
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }

  const ip = ipOf(c);
  const visitor = { visit, ipHash: ip && hashIp(ip, deps.secret) };
  const chatDeps: ChatDeps = {
    ...deps,
    quota: quota(deps.counters, deps.config.quota, visitor),
    record: questionLog(deps.questions, visit),
    history: tableHistory(deps.turns, visit, deps.config.limits),
    log: (msg, data) => log.log(msg, data ?? {}),
  };

  return answerStream(c, (onText) => answerQuestion(request, chatDeps, onText, questionDeadline(startedAt)), log);
}

/** The stream ends once the bookkeeping is saved, so the rows and logs still land. */
export function answerStream(c: Context, work: (onText: OnText) => Promise<Answered>, log: Log): Response {
  const res = streamSSE(c, async (events) => {
    // A visitor who leaves mid-answer must not take the worker down.
    events.onAbort(() => log.warn('the answer stream broke'));
    function send(event: ChatEvent) {
      return events.writeSSE({ data: JSON.stringify(event) });
    }
    let answered: Answered;
    try {
      answered = await work((text) => void send({ text }));
    } catch (err) {
      log.error('chat failed', err);
      answered = { reply: noAnswer(), saved: Promise.resolve() };
    }
    await send({ reply: answered.reply });
    await answered.saved;
  });
  // no-transform: a proxy that compresses may hold the events back until the end.
  res.headers.set('Cache-Control', 'no-store, no-transform');
  // Hop-by-hop headers streamSSE sets; the Functions host does its own framing, so don't pass them on.
  res.headers.delete('Transfer-Encoding');
  res.headers.delete('Connection');
  return res;
}

/** Well above the largest valid request, far below anything abusive. */
export const MAX_CHAT_BYTES = 128 * 1024;
