import { groundReply, type AnswerModel } from './answer';
import type { ChatConfig } from './config';
import type { CompiledContent } from './content';
import type { Gate } from './gate';
import { buildSystemPrompt } from './prompt';
import { answerCost, worstCase, type Quota } from './quota';
import type { ChatReply, Question } from './types';

// Copy from DESIGN.md 7.5 and 10.
export const NO_ANSWER = "I couldn't get an answer just now. Your question is still here, nothing was lost.";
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
  log: (message: string, data?: Record<string, unknown>) => void;
}

export class BadRequest extends Error {}

/** Validates the body and keeps only what the models may see. */
export function parseRequest(body: unknown, limits: ChatConfig['limits']): Question {
  const { message, pasted, history = [] } = (body ?? {}) as Record<string, unknown>;
  if (typeof message !== 'string' || !message.trim()) throw new BadRequest('"message" must be a non-empty string.');
  if (!Array.isArray(history)) throw new BadRequest('"history" must be an array.');

  // "pasted" only raises the length cap. It buys no exemption at the gate.
  const max = pasted === true ? limits.pastedChars : limits.messageChars;
  if (message.length > max) throw new BadRequest(`"message" is longer than ${max} characters.`);

  // Keep the last few turns (a turn is a question and its answer). Trim first, so a long forged history is never walked.
  const recent = limits.historyTurns ? history.slice(-limits.historyTurns * 2) : [];
  const turns = recent.map((t) => {
    const { role, text } = (t ?? {}) as Record<string, unknown>;
    if ((role !== 'visitor' && role !== 'assistant') || typeof text !== 'string') {
      throw new BadRequest('Each history turn needs "role" ("visitor" or "assistant") and "text".');
    }
    return { role, text: text.slice(0, limits.historyChars) } as const;
  });

  return { message: message.trim(), pasted: pasted === true, history: turns };
}

/** Free checks first, then the gate, the answer model and the grounding check. Every failure becomes "No answer". */
export async function handleChat(body: unknown, deps: ChatDeps): Promise<ChatReply> {
  const { config, content, quota, log } = deps;
  const question = parseRequest(body, config.limits);
  if (!quota) return (await ask(question, deps)).reply;

  const reserved = worstCase(question, buildSystemPrompt(content).length, config);
  // Storage trouble fails closed, but as "No answer" rather than a 500.
  const admitted = await quota.admit(reserved).catch((err) => log('limits not checked', { error: (err as Error).message }));
  if (!admitted) return noAnswer();
  if (admitted === 'visit') return limitReached(config.quota.perVisit);
  if (admitted !== 'ok') {
    log('limit', { reason: admitted });
    return noAnswer();
  }

  // An unknown cost (the answer call failed) keeps the full reservation.
  const { reply, cost = reserved } = await ask(question, deps);
  // The reservation already over-counts, so a failed correction must not cost the visitor the answer.
  await quota.spend(cost - reserved).catch((err) => log('booking the cost failed', { error: (err as Error).message }));
  return reply;
}

/** The cost is in micro-dollars, and undefined when it is not known. */
async function ask(question: Question, { config, content, gate, answer, log }: ChatDeps): Promise<{ reply: ChatReply; cost?: number }> {
  const gateCost = gate ? config.prices.gateCall : 0;
  if (gate) {
    try {
      const { pass, scores } = await gate(question);
      log('gate', { pass, ...scores });
      if (!pass) return { reply: outside(), cost: gateCost };
    } catch (err) {
      // Fail closed: without the gate's verdict the answer model is not called.
      log('gate failed', { error: (err as Error).message });
      return { reply: noAnswer(), cost: gateCost };
    }
  }

  try {
    const { reply: raw, usage } = await answer(question);
    const cost = gateCost + answerCost(usage, config.prices);
    const grounded = raw && groundReply(raw, content);
    log(grounded ? 'answer' : 'answer not usable', { tag: raw?.tag, passage_ids: raw?.passage_ids, cost });
    return { reply: grounded || noAnswer(), cost };
  } catch (err) {
    log('answer failed', { error: (err as Error).message });
    return { reply: noAnswer() };
  }
}
