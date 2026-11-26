import { groundReply, type AnswerModel, type Usage } from './answer';
import type { ChatConfig } from './config';
import type { CompiledContent } from './content';
import type { Gate, GateScores } from './gate';
import { buildSystemPrompt } from './prompt';
import { answerCost, worstCase, type Admission, type Quota } from './quota';
import type { ChatReply, Question } from './types';

// Copy from DESIGN.md 7.5 and 10.
export const NO_ANSWER = "I couldn't get an answer just now. Your question is still here, so you can try again.";
export const OUTSIDE = "I only answer questions about Jens: his work, his skills and what he's like to work with.";
export const TRY_INSTEAD = ['Has he built anything real-time?', 'Who is he outside work?'];

const reply = (tag: ChatReply['tag'], answer: string, suggestions: string[] = []): ChatReply => ({
  tag,
  answer,
  citations: [],
  requirements: [],
  suggestions,
});
export const noAnswer = () => reply('no_answer', NO_ANSWER);
const outside = () => reply('outside', OUTSIDE, TRY_INSTEAD);
export const limitReached = (n: number) =>
  reply('limit', `That's the limit for one visit: ${n} questions. The CV is all still here, and Jens answers email himself.`);

export interface ChatDeps {
  config: ChatConfig;
  content: CompiledContent;
  /** Null when the gate is switched off (GATE_ENABLED=false). */
  gate: Gate | null;
  answer: AnswerModel;
  /** Counters for this visitor. Null in tests that don't need them. */
  quota: Quota | null;
  /** Keeps the question for review (MIL-22). Null in tests that don't need it. */
  record: ((question: Question, outcome: Outcome) => Promise<unknown>) | null;
  log: (message: string, data?: Record<string, unknown>) => void;
}

export class BadRequest extends Error {}

/** Validates the body and keeps only what the models may see. */
export function parseRequest(body: unknown, limits: ChatConfig['limits']): Question {
  const { message, history = [] } = (body ?? {}) as Record<string, unknown>;
  if (typeof message !== 'string' || !message.trim()) throw new BadRequest('"message" must be a non-empty string.');
  if (!Array.isArray(history)) throw new BadRequest('"history" must be an array.');

  if (message.length > limits.messageChars) throw new BadRequest(`"message" is longer than ${limits.messageChars} characters.`);

  // Keep the last few turns (a turn is a question and its answer). Trim first, so a long forged history is never walked.
  const recent = limits.historyTurns ? history.slice(-limits.historyTurns * 2) : [];
  const turns = recent.map((t) => {
    const { role, text } = (t ?? {}) as Record<string, unknown>;
    if ((role !== 'visitor' && role !== 'assistant') || typeof text !== 'string') {
      throw new BadRequest('Each history turn needs "role" ("visitor" or "assistant") and "text".');
    }
    return { role, text: text.slice(0, limits.historyChars) } as const;
  });

  return { message: message.trim(), history: turns };
}

/** What happened to one question: the reply, and what it took to get there. */
export interface Outcome {
  reply: ChatReply;
  /** Micro-dollars. Undefined when not known (the answer call failed). */
  cost?: number;
  gate?: { pass: boolean; scores: GateScores };
  /** The free check that stopped the question. */
  limit?: Admission;
}

/** Free checks first, then the gate, the answer model and the grounding check. Every failure becomes "No answer". */
export async function handleChat(body: unknown, deps: ChatDeps): Promise<ChatReply> {
  const question = parseRequest(body, deps.config.limits);
  const outcome = await checkAndAsk(question, deps);
  // A question stopped by a limit is not logged: it costs nothing, so logging it would let a visit write rows without limit.
  if (deps.record && !outcome.limit) await deps.record(question, outcome).catch((err) => deps.log('logging the question failed', { error: (err as Error).message }));
  return outcome.reply;
}

async function checkAndAsk(question: Question, deps: ChatDeps): Promise<Outcome> {
  const { config, content, quota, log } = deps;
  if (!quota) return ask(question, deps);

  const reserved = worstCase(question, buildSystemPrompt(content).length, config);
  // Storage trouble fails closed, but as "No answer" rather than a 500.
  const admitted = await quota.admit(reserved).catch((err) => log('limits not checked', { error: (err as Error).message }));
  if (!admitted) return { reply: noAnswer(), cost: 0 };
  if (admitted === 'visit') return { reply: limitReached(config.quota.perVisit), cost: 0, limit: admitted };
  if (admitted !== 'ok') {
    log('limit', { reason: admitted });
    return { reply: noAnswer(), cost: 0, limit: admitted };
  }

  const outcome = await ask(question, deps);
  // An unknown cost keeps the full reservation. The reservation already over-counts, so a failed correction must not cost the visitor the answer.
  await quota.spend((outcome.cost ?? reserved) - reserved).catch((err) => log('booking the cost failed', { error: (err as Error).message }));
  return outcome;
}

/** What a dropped answer call still cost. */
async function spentOn(answering: Promise<{ usage: Usage } | { error: Error }>, config: ChatConfig) {
  const result = await answering;
  return 'usage' in result ? answerCost(result.usage, config.prices) : 0;
}

/**
 * The gate and the answer model run at the same time, so the visitor waits for one call, not two.
 * The answer is only shown when the gate passes; a blocked question still pays for its answer call.
 */
async function ask(question: Question, { config, content, gate, answer, log }: ChatDeps): Promise<Outcome> {
  const gateCost = gate ? config.prices.gateCall : 0;
  const started = Date.now();
  const answering = answer(question).then(
    (result) => ({ ...result, ms: Date.now() - started }),
    (err: Error) => ({ error: err, ms: Date.now() - started }),
  );

  let verdict: Outcome['gate'];
  if (gate) {
    try {
      verdict = await gate(question);
      log('gate', { pass: verdict.pass, ms: Date.now() - started, ...verdict.scores });
      if (!verdict.pass) return { reply: outside(), cost: gateCost + (await spentOn(answering, config)), gate: verdict };
    } catch (err) {
      // Fail closed: without the gate's verdict the answer is not shown.
      log('gate failed', { error: (err as Error).message });
      return { reply: noAnswer(), cost: gateCost + (await spentOn(answering, config)) };
    }
  }

  const result = await answering;
  if ('error' in result) {
    log('answer failed', { error: result.error.message, ms: result.ms });
    return { reply: noAnswer(), gate: verdict };
  }
  const { reply: raw, usage } = result;
  const cost = gateCost + answerCost(usage, config.prices);
  const grounded = raw && groundReply(raw, content);
  log(grounded ? 'answer' : 'answer not usable', { tag: raw?.tag, passage_ids: raw?.passage_ids, cost, ms: result.ms, output_tokens: usage.output_tokens });
  return { reply: grounded || noAnswer(), cost, gate: verdict };
}
