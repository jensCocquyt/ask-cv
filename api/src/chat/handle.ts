import { groundReply, type AnswerModel } from './answer';
import type { ChatConfig } from './config';
import type { CompiledContent } from './content';
import { BUSY, NO_ANSWER, OUTSIDE, TRY_INSTEAD, limitText } from './copy';
import type { Gate, GateScores } from './gate';
import type { History } from './history';
import { buildSystemPrompt } from './prompt';
import { answerCost, worstCase, type Admission, type Quota } from './quota';
import type { ChatReply, Question } from './types';

function reply(tag: ChatReply['tag'], answer: string, suggestions: string[] = []): ChatReply {
  return { tag, answer, requirements: [], suggestions };
}
export const noAnswer = () => reply('no_answer', NO_ANSWER);

export interface ChatDeps {
  config: ChatConfig;
  content: CompiledContent;
  /** Null when the gate is switched off (GATE_ENABLED=false). */
  gate: Gate | null;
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
  gate?: { pass: boolean; scores: GateScores };
}

/** What the answer model writes, passed on piece by piece. The reply at the end replaces it. */
export type OnText = (text: string) => void;

export interface Answered {
  reply: ChatReply;
  /** Done when the cost is booked, the question logged and the turn kept. Never rejects. */
  saved: Promise<unknown>;
}

// Static Web Apps cuts a request at 45 seconds, counted from before the function host is up.
// Counted from when the function starts, the question gets this much; a cold host boot takes the rest.
const QUESTION_MS = 32_000;

/** The deadline for a question that reached the function at `startedAt` (ms). */
export function questionDeadline(startedAt = Date.now()): AbortSignal {
  const left = startedAt + QUESTION_MS - Date.now();
  return left > 0 ? AbortSignal.timeout(left) : AbortSignal.abort(new DOMException('The question ran out of time.', 'TimeoutError'));
}

/** For .catch(): logs why a step failed and carries on without it. */
function failed(log: ChatDeps['log'], what: string) {
  return (err: unknown) => log(what, { error: (err as Error).message });
}

function stoppedReply(admitted: Admission | void, config: ChatConfig): ChatReply {
  if (admitted === 'visit') return reply('limit', limitText(config.quota.perVisit));
  if (admitted === 'busy') return reply('no_answer', BUSY);
  return noAnswer();
}

/**
 * Free checks first, then the gate, the answer model and the grounding check. Every failure becomes "No answer".
 * The reply comes back as soon as it is known. The bookkeeping goes on in `saved`.
 */
export async function answerQuestion(
  { message, conversation }: Asked,
  deps: ChatDeps,
  onText?: OnText,
  deadline = questionDeadline(),
): Promise<Answered> {
  const { config, content, quota, history, log } = deps;
  const reserved = worstCase(message, buildSystemPrompt(content).length, config);
  // Storage trouble fails closed, but as "No answer" rather than a 500.
  const admitted = await quota.admit(reserved).catch(failed(log, 'limits not checked'));
  if (admitted !== 'ok') {
    // Not logged as a question: it costs nothing, so logging it would let a visit write rows without limit.
    if (admitted) log('limit', { reason: admitted });
    return { reply: stoppedReply(admitted, config), saved: Promise.resolve() };
  }

  // The earlier turns are read only once the limits let the question through. Without them it is answered without context.
  const turns = await history.read(conversation).catch(failed(log, 'reading the turns failed'));
  const question = { message, history: turns ?? [] };
  const outcome = await ask(question, deps, deadline, onText);
  const saved = Promise.all([
    // An unknown cost keeps the full reservation, which already over-counts.
    quota.spend((outcome.cost ?? reserved) - reserved).catch(failed(log, 'booking the cost failed')),
    deps.record(question, outcome).catch(failed(log, 'logging the question failed')),
    history.add(conversation, message, outcome.reply).catch(failed(log, 'keeping the turn failed')),
  ]);
  return { reply: outcome.reply, saved };
}

async function ask(question: Question, { config, content, gate, answer, log }: ChatDeps, deadline: AbortSignal, onText?: OnText): Promise<Outcome> {
  const gateCost = gate ? config.prices.gateCall : 0;
  let verdict: Outcome['gate'];
  if (gate) {
    try {
      const started = Date.now();
      verdict = await gate(question, deadline);
      log('gate', { pass: verdict.pass, ms: Date.now() - started, ...verdict.scores });
      if (!verdict.pass) return { reply: reply('outside', OUTSIDE, TRY_INSTEAD), passages: [], cost: gateCost, gate: verdict };
    } catch (err) {
      // Fail closed: without the gate's verdict the answer model is not called.
      log('gate failed', { error: (err as Error).message });
      return { reply: noAnswer(), passages: [], cost: gateCost };
    }
  }

  try {
    const started = Date.now();
    let firstTextMs: number | undefined;
    function passOn(text: string) {
      firstTextMs ??= Date.now() - started;
      onText?.(text);
    }
    const { reply: raw, usage } = await answer(question, onText && passOn, deadline);
    const ms = Date.now() - started;
    const cost = gateCost + answerCost(usage, config.prices);
    const grounded = raw && groundReply(raw, content);
    log(grounded ? 'answer' : 'answer not usable', {
      tag: raw?.tag,
      passage_ids: raw?.passage_ids,
      cost,
      ms,
      first_text_ms: firstTextMs,
      output_tokens: usage.output_tokens,
    });
    return { reply: grounded?.reply ?? noAnswer(), passages: grounded?.passages ?? [], cost, gate: verdict };
  } catch (err) {
    log('answer failed', { error: (err as Error).message });
    return { reply: noAnswer(), passages: [], gate: verdict };
  }
}
