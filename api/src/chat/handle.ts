import { groundReply, type AnswerModel } from './answer';
import type { ChatConfig } from './config';
import type { CompiledContent } from './content';
import type { Gate, GateScores } from './gate';
import type { History } from './history';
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
  /** Earlier turns of this visit. Null in tests that don't need them. */
  history: History | null;
  log: (message: string, data?: Record<string, unknown>) => void;
}

export class BadRequest extends Error {}

const MAX_CONVERSATION = 1_000_000;

export interface ChatRequest {
  message: string;
  conversation: number;
}

/** Validates the body. Earlier turns are never taken from it. */
export function parseRequest(body: unknown, limits: ChatConfig['limits']): ChatRequest {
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
  /** Micro-dollars. Undefined when not known (the answer call failed). */
  cost?: number;
  gate?: { pass: boolean; scores: GateScores };
  /** The free check that stopped the question. */
  limit?: Admission;
}

/** What the answer model writes, passed on piece by piece. The reply at the end replaces it. */
export type OnText = (text: string) => void;

/** Free checks first, then the gate, the answer model and the grounding check. Every failure becomes "No answer". */
export async function handleChat(body: unknown, deps: ChatDeps, onText?: OnText): Promise<ChatReply> {
  return answerQuestion(parseRequest(body, deps.config.limits), deps, onText);
}

export async function answerQuestion({ message, conversation }: ChatRequest, deps: ChatDeps, onText?: OnText): Promise<ChatReply> {
  const [question, outcome] = await checkAndAsk(message, conversation, deps, onText);
  // A question stopped by a limit is not logged: it costs nothing, so logging it would let a visit write rows without limit.
  if (deps.record && !outcome.limit) await deps.record(question, outcome).catch((err) => deps.log('logging the question failed', { error: (err as Error).message }));
  if (deps.history) await deps.history.add(conversation, message, outcome.reply).catch((err) => deps.log('keeping the turn failed', { error: (err as Error).message }));
  return outcome.reply;
}

/** The earlier turns, read only once the limits let the question through. Without them it is answered without context. */
async function withHistory(message: string, conversation: number, { history, log }: ChatDeps): Promise<Question> {
  const turns = await history?.read(conversation).catch((err) => log('reading the turns failed', { error: (err as Error).message }));
  return { message, history: turns ?? [] };
}

async function checkAndAsk(message: string, conversation: number, deps: ChatDeps, onText?: OnText): Promise<[Question, Outcome]> {
  const { config, content, quota, log } = deps;
  const stopped = (outcome: Outcome): [Question, Outcome] => [{ message, history: [] }, outcome];
  if (!quota) {
    const question = await withHistory(message, conversation, deps);
    return [question, await ask(question, deps, onText)];
  }

  const reserved = worstCase(message, buildSystemPrompt(content).length, config);
  // Storage trouble fails closed, but as "No answer" rather than a 500.
  const admitted = await quota.admit(reserved).catch((err) => log('limits not checked', { error: (err as Error).message }));
  if (!admitted) return stopped({ reply: noAnswer(), cost: 0 });
  if (admitted === 'visit') return stopped({ reply: limitReached(config.quota.perVisit), cost: 0, limit: admitted });
  if (admitted !== 'ok') {
    log('limit', { reason: admitted });
    return stopped({ reply: noAnswer(), cost: 0, limit: admitted });
  }

  const question = await withHistory(message, conversation, deps);
  const outcome = await ask(question, deps, onText);
  // An unknown cost keeps the full reservation. The reservation already over-counts, so a failed correction must not cost the visitor the answer.
  await quota.spend((outcome.cost ?? reserved) - reserved).catch((err) => log('booking the cost failed', { error: (err as Error).message }));
  return [question, outcome];
}

async function ask(question: Question, { config, content, gate, answer, log }: ChatDeps, onText?: OnText): Promise<Outcome> {
  const gateCost = gate ? config.prices.gateCall : 0;
  let verdict: Outcome['gate'];
  if (gate) {
    try {
      const started = Date.now();
      verdict = await gate(question);
      log('gate', { pass: verdict.pass, ms: Date.now() - started, ...verdict.scores });
      if (!verdict.pass) return { reply: outside(), cost: gateCost, gate: verdict };
    } catch (err) {
      // Fail closed: without the gate's verdict the answer model is not called.
      log('gate failed', { error: (err as Error).message });
      return { reply: noAnswer(), cost: gateCost };
    }
  }

  try {
    const started = Date.now();
    let firstTextMs: number | undefined;
    function passOn(text: string) {
      firstTextMs ??= Date.now() - started;
      onText?.(text);
    }
    const { reply: raw, usage } = await answer(question, onText && passOn);
    const ms = Date.now() - started;
    const cost = gateCost + answerCost(usage, config.prices);
    const grounded = raw && groundReply(raw, content);
    log(grounded ? 'answer' : 'answer not usable', { tag: raw?.tag, passage_ids: raw?.passage_ids, cost, ms, first_text_ms: firstTextMs, output_tokens: usage.output_tokens });
    return { reply: grounded || noAnswer(), cost, gate: verdict };
  } catch (err) {
    log('answer failed', { error: (err as Error).message });
    return { reply: noAnswer(), gate: verdict };
  }
}
