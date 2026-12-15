import type { Context } from 'hono';
import { streamSSE, type SSEStreamingApi } from 'hono/streaming';
import { answerQuestion, questionDeadline, type QuestionDeps } from '../chat/question';
import { limitsFor } from '../chat/limits';
import { tableHistory } from '../chat/history';
import { noAnswer } from '../chat/replies';
import { readChatRequest } from '../chat/request';
import { chatServices } from '../chat/services';
import type { ChatEvent, ChatReply } from '../chat/types';
import { hashIp, ipOf } from '../http/ip';
import type { Env } from '../http/middleware';
import type { Log } from '../log';
import { questionLog } from '../storage/questions';

// POST /api/chat: { visit, message, conversation? } → server-sent events: answer text as it is written, then the reply.

/** Well above the largest valid request, far below anything abusive. */
export const MAX_CHAT_BYTES = 128 * 1024;

export async function chat(c: Context<Env>): Promise<Response> {
  const { visit, log, startedAt } = c.var;
  const services = await chatServices();
  const input = readChatRequest(c.var.body, services.config.limits);

  const ip = ipOf(c);
  const visitor = { visit, ipHash: ip && hashIp(ip, services.config.secret) };
  const deps: QuestionDeps = {
    ...services,
    limits: limitsFor(services.counters, services.config.quota, visitor),
    history: tableHistory(services.turns, visit, services.config.limits),
    record: questionLog(services.questions, visit),
    log: (message, data) => log.log(message, data ?? {}),
  };

  return streamEvents(
    c,
    (onText) => answerQuestion(input, deps, onText, questionDeadline(startedAt)),
    log,
  );
}

type Answered = { reply: ChatReply; saved: Promise<unknown> | undefined };

/** Text pieces while the work runs, then the reply. The stream ends once the bookkeeping is saved, so rows and logs still land. */
export function streamEvents(
  c: Context,
  work: (onText: (text: string) => void) => Promise<Answered>,
  log: Log,
): Response {
  const res = streamSSE(c, async (stream) => {
    // A visitor who leaves mid-answer must not take the worker down.
    stream.onAbort(() => log.warn('the answer stream broke'));

    let answered: Answered;
    try {
      answered = await work((text) => void send(stream, { text }));
    } catch (err) {
      log.error('chat failed', err);
      answered = { reply: noAnswer(), saved: undefined };
    }

    await send(stream, { reply: answered.reply });
    await answered.saved;
  });

  // no-transform: a proxy that compresses may hold the events back until the end.
  res.headers.set('Cache-Control', 'no-store, no-transform');
  // Hop-by-hop headers streamSSE sets; the Functions host does its own framing, so don't pass them on.
  res.headers.delete('Transfer-Encoding');
  res.headers.delete('Connection');
  return res;
}

function send(stream: SSEStreamingApi, event: ChatEvent) {
  return stream.writeSSE({ data: JSON.stringify(event) });
}
