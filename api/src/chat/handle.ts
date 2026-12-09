import { groundReply, type TimedError, type AnswerModel } from './answer';
import type { ChatConfig } from './config';
import type { CompiledContent } from './content';
import { FIXED, limitText } from './copy';
import type { History } from './history';
import { guessLanguage, type Lang } from './language';
import { isLinkQuestion } from './links';
import { buildSystemPrompt } from './prompt';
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
  /** Counters for this visitor. */
  quota: Quota;
  /** Keeps the question for review. */
  record: (question: Question, outcome: Outcome) => Promise<unknown>;
  /** Earlier turns of this visit. */
  history: History;
  log: (message: string, data?: Record<string, unknown>) => void;
}

export class BadRequest extends Error {}

const MAX_CONVERSATION = 1_000_000;

/** A validated request body. */
export interface Asked {
  message: string;
  conversation: number;
}

/** Validates the body. Earlier turns are never taken from it. */
export function parseRequest(body: unknown, limits: ChatConfig['limits']): Asked {
  const { message, conversation = 0 } = (body ?? {}) as Record<string, unknown>;
  if (typeof message !== 'string' || !message.trim()) throw new BadRequest('"message" must be a non-empty string.');
  if (message.length > limits.messageChars) throw new BadRequest(`"message" is longer than ${limits.messageChars} characters.`);
  if (!Number.isInteger(conversation) || (conversation as number) < 0 || (conversation as number) > MAX_CONVERSATION) {
    throw new BadRequest(`"conversation" must be a whole number from 0 to ${MAX_CONVERSATION}.`);
  }
  return { message: message.trim(), conversation: conversation as number };
}

/** What happened to one question: the reply, and what it took to get there. */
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

/** The deadline for a question that reached the function at `startedAt` (ms). */
export function questionDeadline(startedAt = Date.now()): AbortSignal {
  const left = startedAt + QUESTION_MS - Date.now();
  return left > 0 ? AbortSignal.timeout(left) : AbortSignal.abort(new DOMException('The question ran out of time.', 'TimeoutError'));
}

/** The fixed "Outside" copy in the visitor's language. The model's own answers keep theirs. */
function inLanguage(r: ChatReply, lang: Lang): ChatReply {
  return r.tag === 'outside' ? { ...r, answer: FIXED[lang].outside, suggestions: FIXED[lang].tryInstead } : r;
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
  const { config, content, quota, history, log } = deps;
  const systemChars = buildSystemPrompt(content).length;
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
    const { reply: raw, usage, fit, fitError, timing } = await answer(question, onText && passOn, deadline);
    const ms = Date.now() - started;
    const cost = answerCost(usage, config.prices);
    const grounded = raw && groundReply(raw, content, fit);
    log(grounded ? 'answer' : 'answer not usable', {
      tag: raw?.tag,
      passage_ids: raw?.passage_ids,
      job_fit_checked: Boolean(fit),
      job_fit_error: fitError,
      cost,
      ms,
      first_text_ms: firstTextMs,
      input_tokens: usage.input_tokens,
      cached_input_tokens: usage.cached_input_tokens,
      cache_write_tokens: usage.cache_write_tokens,
      output_tokens: usage.output_tokens,
      ...timing,
    });
    return { reply: grounded ? inLanguage(grounded.reply, lang) : noAnswer(lang), passages: grounded?.passages ?? [], cost };
  } catch (err) {
    const timedOut = deadline.aborted || (err as Error).name === 'TimeoutError';
    log('answer failed', { error: (err as Error).message, timed_out: timedOut, model_first_ms: (err as TimedError).firstOutputMs });
    // A job link is the slow case: the page, the fit check and two model steps.
    const pageTimedOut = timedOut && isLinkQuestion(question.message);
    return { reply: pageTimedOut ? reply('no_answer', FIXED[lang].pageTimedOut) : noAnswer(lang), passages: [] };
  }
}
