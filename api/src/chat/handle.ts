import { groundReply, type AnswerModel } from './answer';
import type { ChatConfig } from './config';
import type { CompiledContent } from './content';
import type { Gate } from './gate';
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

export interface ChatDeps {
  config: ChatConfig;
  content: CompiledContent;
  /** Null when the gate is switched off (GATE_ENABLED=false). */
  gate: Gate | null;
  answer: AnswerModel;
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

/** Gate first, then the answer model, then the grounding check. Every failure becomes "No answer". */
export async function handleChat(body: unknown, { config, content, gate, answer, log }: ChatDeps): Promise<ChatReply> {
  const question = parseRequest(body, config.limits);

  if (gate) {
    try {
      const { pass, scores } = await gate(question);
      log('gate', { pass, ...scores });
      if (!pass) return outside();
    } catch (err) {
      // Fail closed: without the gate's verdict the answer model is not called.
      log('gate failed', { error: (err as Error).message });
      return noAnswer();
    }
  }

  try {
    const raw = await answer(question);
    const grounded = raw && groundReply(raw, content);
    log(grounded ? 'answer' : 'answer not usable', { tag: raw?.tag, passage_ids: raw?.passage_ids });
    return grounded || noAnswer();
  } catch (err) {
    log('answer failed', { error: (err as Error).message });
    return noAnswer();
  }
}
