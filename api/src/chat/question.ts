import type { LanguageModel } from 'ai';
import type { ChatConfig } from '../config';
import { isLinkQuestion } from '../jobfit/links';
import { streamAnswer } from './answer';
import type { CompiledContent } from './content';
import { answerCost, failedCost, worstCase } from './cost';
import { groundReply } from './grounding';
import type { History } from './history';
import { guessLanguage, type Lang } from './language';
import type { Admission, Limits } from './limits';
import { isRateLimited } from './model';
import { FIXED, limitText, noAnswer } from './replies';
import type { ChatInput } from './request';
import { chatReply, type ChatReply, type Emit, type Question } from './types';

// One question, start to end: limits, earlier turns, the model, then the bookkeeping.

type LogLine = (message: string, data?: Record<string, unknown>) => void;

export interface QuestionDeps {
  config: ChatConfig;
  content: CompiledContent;
  model: LanguageModel;
  systemPrompt: string;
  limits: Limits;
  history: History;
  record: (question: Question, outcome: Outcome) => Promise<unknown>;
  log: LogLine;
}

export interface Outcome {
  reply: ChatReply;
  /** Never sent to the browser. */
  passages: string[];
  /** Micro-dollars. Undefined when the answer call failed. */
  cost?: number;
}

// Room for a job link: the page (5 s), the fit check (12 s) and two model steps.
const QUESTION_MS = 45_000;

export function questionDeadline(startedAt = Date.now()): AbortSignal {
  const left = startedAt + QUESTION_MS - Date.now();
  if (left > 0) return AbortSignal.timeout(left);
  return AbortSignal.abort(new DOMException('The question ran out of time.', 'TimeoutError'));
}

/**
 * Emits the answer text as it is written, then the reply, and returns once the bookkeeping
 * (cost, question log, turn) is saved. Every failure becomes a reply, never a throw.
 */
export async function answerQuestion(
  { message, conversation }: ChatInput,
  deps: QuestionDeps,
  emit: Emit,
  deadline = questionDeadline(),
): Promise<void> {
  const { config, systemPrompt, limits, history, log } = deps;

  const reserved = worstCase(message, systemPrompt.length, config);
  // Storage trouble fails closed, but as "No answer" rather than a 500.
  const admission = await limits.admit(reserved).catch(logFailure(log, 'limits not checked'));
  if (admission !== 'ok') {
    // Logged, but not recorded: that would let a visit past its limit write rows for free.
    if (admission) log('limit', { reason: admission });
    emit({ reply: limitReply(admission, config.quota.perVisit, guessLanguage([message])) });
    return;
  }

  // Read only once the limits let the question through.
  const turns = await history.read(conversation).catch(logFailure(log, 'reading the turns failed'));
  const question: Question = { message, history: turns ?? [] };
  const lang = guessLanguage([...visitorTexts(question), message]);

  if (isBlank(message)) {
    emit({
      reply: chatReply('notice', FIXED[lang].blank, { suggestions: FIXED[lang].tryInstead }),
    });
    // Counts toward the visit, but costs nothing.
    await limits.spend(-reserved).catch(logFailure(log, 'booking the cost failed'));
    return;
  }

  const outcome = await ask(question, deps, emit, deadline, lang);
  emit({ reply: outcome.reply });
  await save(question, conversation, outcome, reserved, deps);
}

/** The model's answer, checked against the CV. Its text goes out through emit as it is written. */
async function ask(
  question: Question,
  deps: QuestionDeps,
  emit: Emit,
  deadline: AbortSignal,
  lang: Lang,
): Promise<Outcome> {
  const { config, content, model, systemPrompt, log } = deps;
  const started = Date.now();

  try {
    const result = await streamAnswer({
      model,
      config: config.answer,
      content,
      systemPrompt,
      question,
      emit,
      signal: deadline,
    });
    const cost = answerCost(result.usage, config.prices);
    const grounded = result.reply && groundReply(result.reply, content, result.fit, lang);

    log(grounded ? 'answer' : 'answer not usable', {
      tag: result.reply?.tag,
      passage_ids: result.reply?.passage_ids,
      job_fit_checked: Boolean(result.fit),
      job_fit_error: result.fitError,
      job_page_error: result.pageError,
      cost,
      ms: Date.now() - started,
      ...result.usage,
      ...result.timing,
    });

    return { reply: grounded?.reply ?? noAnswer(lang), passages: grounded?.passages ?? [], cost };
  } catch (err) {
    const timedOut = deadline.aborted || (err as Error).name === 'TimeoutError';
    const rateLimited = isRateLimited(err);
    log('answer failed', {
      error: (err as Error).message,
      timed_out: timedOut,
      rate_limited: rateLimited,
    });

    if (rateLimited) return { reply: chatReply('notice', FIXED[lang].busy), passages: [] };
    if (timedOut && isLinkQuestion(question.message))
      return { reply: chatReply('no_answer', FIXED[lang].pageTimedOut), passages: [] };
    return { reply: noAnswer(lang), passages: [] };
  }
}

/** Books the real cost, logs the question and keeps the turn. Failures are logged, never thrown. */
async function save(
  question: Question,
  conversation: number,
  outcome: Outcome,
  reserved: number,
  deps: QuestionDeps,
) {
  const { config, systemPrompt, limits, history, record, log } = deps;
  const sentChars =
    systemPrompt.length +
    question.message.length +
    question.history.reduce((chars, turn) => chars + turn.text.length, 0);
  const cost = outcome.cost ?? Math.min(reserved, failedCost(sentChars, config));

  await Promise.all([
    limits.spend(cost - reserved).catch(logFailure(log, 'booking the cost failed')),
    record(question, outcome).catch(logFailure(log, 'logging the question failed')),
    history
      .add(conversation, question.message, outcome.reply)
      .catch(logFailure(log, 'keeping the turn failed')),
  ]);
}

function visitorTexts(question: Question): string[] {
  return question.history.filter((t) => t.role === 'visitor').map((t) => t.text);
}

/** "?" or only emoji: nothing to answer. */
function isBlank(message: string): boolean {
  return !/[\p{L}\p{N}]/u.test(message);
}

function logFailure(log: LogLine, what: string) {
  return (err: unknown) => log(what, { error: (err as Error).message });
}

/** Each limit names itself; a storage failure (no admission) is "No answer". */
function limitReply(admission: Admission | void, perVisit: number, lang: Lang): ChatReply {
  switch (admission) {
    case 'visit':
      return chatReply('limit', limitText(perVisit, lang));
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
