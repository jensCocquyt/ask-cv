import { z } from 'zod';
import type { AnswerModel } from './answer';
import { isRateLimited } from './usage';
import type { ChatConfig } from '../config';
import type { CompiledContent } from './content';
import { FIXED, limitText } from './replies';
import type { History } from './history';
import { guessLanguage, type Lang } from './language';
import { isLinkQuestion } from '../jobfit/links';
import { groundReply } from './grounding';
import { answerCost, failedCost, worstCase, type Admission, type Quota } from './limits';
import { chatReply, type ChatReply, type Question } from './types';

export const noAnswer = (lang: Lang = 'en') => chatReply('no_answer', FIXED[lang].noAnswer);

export interface ChatDeps {
  config: ChatConfig;
  content: CompiledContent;
  answer: AnswerModel;
  quota: Quota;
  record: (question: Question, outcome: Outcome) => Promise<unknown>;
  history: History;
  log: (message: string, data?: Record<string, unknown>) => void;
  systemChars: number;
}

const MAX_CONVERSATION = 1_000_000;

export interface Asked {
  message: string;
  conversation: number;
}

/** Throws with the reason a 400 gives. Earlier turns are never taken from the body. */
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
  /** Never sent to the browser. */
  passages: string[];
  /** Micro-dollars. Undefined when the answer call failed. */
  cost?: number;
}

export type OnText = (text: string) => void;

export interface Answered {
  reply: ChatReply;
  /** Never rejects. */
  saved: Promise<unknown>;
}

// Room for a job link: the page (5 s), the fit check (12 s) and two model steps.
const QUESTION_MS = 45_000;

export function questionDeadline(startedAt = Date.now()): AbortSignal {
  const left = startedAt + QUESTION_MS - Date.now();
  return left > 0 ? AbortSignal.timeout(left) : AbortSignal.abort(new DOMException('The question ran out of time.', 'TimeoutError'));
}

function failed(log: ChatDeps['log'], what: string) {
  return (err: unknown) => log(what, { error: (err as Error).message });
}

/** Each limit says which one it is; only a storage failure is "No answer". */
function stoppedReply(admitted: Admission | void, config: ChatConfig, lang: Lang): ChatReply {
  switch (admitted) {
    case 'visit':
      return chatReply('limit', limitText(config.quota.perVisit, lang));
    case 'ip':
      return chatReply('paused', FIXED[lang].ipLimit);
    case 'site':
    case 'budget':
      return chatReply('paused', FIXED[lang].closed);
    case 'busy':
      return chatReply('notice', FIXED[lang].busy);
    default:
      return noAnswer(lang);
  }
}

/** "?" or only emoji: nothing to answer. */
const isBlank = (message: string) => !/[\p{L}\p{N}]/u.test(message);

/** Every failure becomes "No answer". The bookkeeping goes on in `saved`. */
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
    // Not logged: that would let a visit write rows without limit.
    if (admitted) log('limit', { reason: admitted });
    return { reply: stoppedReply(admitted, config, guessLanguage([message])), saved: Promise.resolve() };
  }

  // Read only once the limits let the question through.
  const turns = await history.read(conversation).catch(failed(log, 'reading the turns failed'));
  const question = { message, history: turns ?? [] };
  const lang = guessLanguage([...question.history.filter((t) => t.role === 'visitor').map((t) => t.text), message]);
  if (isBlank(message)) {
    // Counts toward the visit, but costs nothing.
    const saved = quota.spend(-reserved).catch(failed(log, 'booking the cost failed'));
    return { reply: chatReply('notice', FIXED[lang].blank, { suggestions: FIXED[lang].tryInstead }), saved };
  }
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

async function ask(
  question: Question,
  { config, content, answer, log }: ChatDeps,
  deadline: AbortSignal,
  lang: Lang,
  onText?: OnText,
): Promise<Outcome> {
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
    const rateLimited = isRateLimited(err);
    log('answer failed', { error: (err as Error).message, timed_out: timedOut, rate_limited: rateLimited });
    if (rateLimited) return { reply: chatReply('notice', FIXED[lang].busy), passages: [] };
    const pageTimedOut = timedOut && isLinkQuestion(question.message);
    return { reply: pageTimedOut ? chatReply('no_answer', FIXED[lang].pageTimedOut) : noAnswer(lang), passages: [] };
  }
}
