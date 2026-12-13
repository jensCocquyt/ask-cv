import { z } from 'zod';
import type { TimedError, AnswerModel } from './answer';
import type { ChatConfig } from './config';
import type { CompiledContent } from './content';
import { FIXED, limitText } from './copy';
import type { History } from './history';
import { guessLanguage, type Lang } from './language';
import { isLinkQuestion } from './links';
import { groundReply } from './ground';
import { answerCost, failedCost, worstCase, type Admission, type Quota } from './quota';
import type { ChatReply, Question } from './types';

function reply(tag: ChatReply['tag'], answer: string, suggestions: string[] = []): ChatReply {
  return { tag, answer, requirements: [], suggestions };
}
export const noAnswer = (lang: Lang = 'en') => reply('no_answer', FIXED[lang].noAnswer);

export interface ChatDeps {
  config: ChatConfig;
  content: CompiledContent;
  answer: AnswerModel;
  quota: Quota;
  record: (question: Question, outcome: Outcome) => Promise<unknown>;
  history: History;
  log: (message: string, data?: Record<string, unknown>) => void;
  /** The system prompt's length, for the cost estimates. */
  systemChars: number;
}

const MAX_CONVERSATION = 1_000_000;

export interface Asked {
  message: string;
  conversation: number;
}

/** Validates the body, and throws with the reason a 400 gives. Earlier turns are never taken from it. */
export function parseRequest(body: unknown, limits: ChatConfig['limits']): Asked {
  const empty = '"message" must be a non-empty string.';
  const conversation = `"conversation" must be a whole number from 0 to ${MAX_CONVERSATION}.`;
  const schema = z.object({
    message: z
      .string(empty)
      .refine((message) => message.trim(), empty)
      .max(limits.messageChars, `"message" is longer than ${limits.messageChars} characters.`),
    conversation: z.number(conversation).int(conversation).min(0, conversation).max(MAX_CONVERSATION, conversation).default(0),
  });
  const isObject = typeof body === 'object' && body !== null && !Array.isArray(body);
  const parsed = schema.safeParse(isObject ? body : {});
  if (!parsed.success) throw new Error(parsed.error.issues[0].message);
  return { message: parsed.data.message.trim(), conversation: parsed.data.conversation };
}

export interface Outcome {
  reply: ChatReply;
  /** The passages the answer rests on. Kept in the question log, never sent to the browser. */
  passages: string[];
  /** Micro-dollars. Undefined when not known (the answer call failed). */
  cost?: number;
}

/** What the answer model writes, passed on piece by piece. The reply at the end replaces it. */
export type OnText = (text: string) => void;

export interface Answered {
  reply: ChatReply;
  /** Done when the cost is booked, the question logged and the turn kept. Never rejects. */
  saved: Promise<unknown>;
}

// How long a visitor waits before "No answer". Room for a job link: the page (5 s), the fit check (12 s) and two model steps.
// The browser calls the Function App directly, so no proxy cuts the request sooner.
const QUESTION_MS = 45_000;

export function questionDeadline(startedAt = Date.now()): AbortSignal {
  const left = startedAt + QUESTION_MS - Date.now();
  return left > 0 ? AbortSignal.timeout(left) : AbortSignal.abort(new DOMException('The question ran out of time.', 'TimeoutError'));
}

/** For .catch(): logs why a step failed and carries on without it. */
function failed(log: ChatDeps['log'], what: string) {
  return (err: unknown) => log(what, { error: (err as Error).message });
}

function stoppedReply(admitted: Admission | void, config: ChatConfig, lang: Lang): ChatReply {
  if (admitted === 'visit') return reply('limit', limitText(config.quota.perVisit));
  if (admitted === 'busy') return reply('no_answer', FIXED[lang].busy);
  return noAnswer(lang);
}

/**
 * Free checks first, then the answer model and the grounding check. Every failure becomes "No answer".
 * The reply comes back as soon as it is known. The bookkeeping goes on in `saved`.
 */
export async function answerQuestion(
  { message, conversation }: Asked,
  deps: ChatDeps,
  onText?: OnText,
  deadline = questionDeadline(),
): Promise<Answered> {
  const { config, quota, history, log, systemChars } = deps;
  const reserved = worstCase(message, systemChars, config);
  // Storage trouble fails closed, but as "No answer" rather than a 500.
  const admitted = await quota.admit(reserved).catch(failed(log, 'limits not checked'));
  if (admitted !== 'ok') {
    // Not logged as a question: it costs nothing, so logging it would let a visit write rows without limit.
    if (admitted) log('limit', { reason: admitted });
    // The earlier turns aren't read yet: the language comes from this message alone.
    return { reply: stoppedReply(admitted, config, guessLanguage([message])), saved: Promise.resolve() };
  }

  // The earlier turns are read only once the limits let the question through. Without them it is answered without context.
  const turns = await history.read(conversation).catch(failed(log, 'reading the turns failed'));
  const question = { message, history: turns ?? [] };
  const lang = guessLanguage([...question.history.filter((t) => t.role === 'visitor').map((t) => t.text), message]);
  const outcome = await ask(question, deps, deadline, lang, onText);
  const sent = systemChars + message.length + question.history.reduce((chars, turn) => chars + turn.text.length, 0);
  const cost = outcome.cost ?? Math.min(reserved, failedCost(sent, config));
  const saved = Promise.all([
    quota.spend(cost - reserved).catch(failed(log, 'booking the cost failed')),
    deps.record(question, outcome).catch(failed(log, 'logging the question failed')),
    history.add(conversation, message, outcome.reply).catch(failed(log, 'keeping the turn failed')),
  ]);
  return { reply: outcome.reply, saved };
}

async function ask(question: Question, { config, content, answer, log }: ChatDeps, deadline: AbortSignal, lang: Lang, onText?: OnText): Promise<Outcome> {
  try {
    const started = Date.now();
    let firstTextMs: number | undefined;
    function passOn(text: string) {
      firstTextMs ??= Date.now() - started;
      onText?.(text);
    }
    const { reply: raw, usage, fit, fitError, pageError, timing } = await answer(question, onText && passOn, deadline);
    const ms = Date.now() - started;
    const cost = answerCost(usage, config.prices);
    const grounded = raw && groundReply(raw, content, fit, lang);
    log(grounded ? 'answer' : 'answer not usable', {
      tag: raw?.tag,
      passage_ids: raw?.passage_ids,
      job_fit_checked: Boolean(fit),
      job_fit_error: fitError,
      job_page_error: pageError,
      cost,
      ms,
      first_text_ms: firstTextMs,
      ...usage,
      ...timing,
    });
    return { reply: grounded?.reply ?? noAnswer(lang), passages: grounded?.passages ?? [], cost };
  } catch (err) {
    const timedOut = deadline.aborted || (err as Error).name === 'TimeoutError';
    log('answer failed', { error: (err as Error).message, timed_out: timedOut, model_first_ms: (err as TimedError).firstOutputMs });
    // A job link is the slow case: the page, the fit check and two model steps.
    const pageTimedOut = timedOut && isLinkQuestion(question.message);
    return { reply: pageTimedOut ? reply('no_answer', FIXED[lang].pageTimedOut) : noAnswer(lang), passages: [] };
  }
}
