import type { AnswerModel } from './answer';
import { groundReply } from './answer';
import type { ChatConfig } from './config';
import type { CompiledContent } from './content';
import type { Gate, GateScores } from './gate';
import type { ChatReply, ChatRequest, Turn } from './types';

// Copy from DESIGN.md 7.5 and 10.
export const NO_ANSWER = "I couldn't get an answer just now. Your question is still here, nothing was lost.";
export const OUTSIDE = "I only answer questions about Jens: his work, his skills and what he's like to work with.";
export const TRY_INSTEAD = ['Has he built anything real-time?', 'Who is he outside work?'];

export interface ChatDeps {
  config: ChatConfig;
  content: CompiledContent;
  /** Null when the gate is switched off (GATE_ENABLED=false). */
  gate: Gate | null;
  answer: AnswerModel;
  log: (message: string, data?: Record<string, unknown>) => void;
}

export class BadRequest extends Error {}

export function noAnswer(): ChatReply {
  return { tag: 'no_answer', answer: NO_ANSWER, citations: [], requirements: [], suggestions: [] };
}

export function outside(): ChatReply {
  return { tag: 'outside', answer: OUTSIDE, citations: [], requirements: [], suggestions: TRY_INSTEAD };
}

/** Validates the body and keeps only what the models may see. */
export function parseRequest(body: unknown, limits: ChatConfig['limits']): Required<ChatRequest> {
  if (!body || typeof body !== 'object') throw new BadRequest('Send a JSON object.');
  const { message, pasted, history } = body as Record<string, unknown>;
  if (typeof message !== 'string' || !message.trim()) throw new BadRequest('"message" must be a non-empty string.');
  // "pasted" comes from the client, so it only raises the length caps (bounded by the app settings).
  // It buys no exemption at the gate: the manipulation question covers pasted text too.
  const isPasted = pasted === true;
  const max = isPasted ? limits.pastedChars : limits.messageChars;
  if (message.length > max) throw new BadRequest(`"message" is longer than ${max} characters.`);

  if (history !== undefined && !Array.isArray(history)) throw new BadRequest('"history" must be an array.');
  const turns: Turn[] = [];
  // Trim first, so a long forged history is never walked.
  const recent = limits.historyTurns ? ((history as unknown[] | undefined) ?? []).slice(-limits.historyTurns * 2) : [];
  for (const t of recent) {
    const { role, text } = (t ?? {}) as Record<string, unknown>;
    if ((role !== 'visitor' && role !== 'assistant') || typeof text !== 'string') {
      throw new BadRequest('Each history turn needs "role" ("visitor" or "assistant") and "text".');
    }
    turns.push({ role, text: text.slice(0, limits.historyChars) });
  }
  // A turn is a visitor message and its answer: keep the last few.
  return { message: message.trim(), pasted: isPasted, history: turns };
}

export async function handleChat(body: unknown, deps: ChatDeps): Promise<ChatReply> {
  const request = parseRequest(body, deps.config.limits);

  if (deps.gate) {
    let scores: GateScores;
    try {
      const result = await deps.gate({ message: request.message, pasted: request.pasted, history: request.history.slice(-6) });
      scores = result.scores;
      deps.log('gate', { pass: result.pass, ...scores });
      if (!result.pass) return outside();
    } catch (err) {
      // Fail closed: without the gate's verdict the answer model is not called.
      deps.log('gate failed', { error: (err as Error).message });
      return noAnswer();
    }
  }

  try {
    const reply = await deps.answer({ message: request.message, pasted: request.pasted, history: request.history });
    if (!reply) {
      deps.log('answer unusable');
      return noAnswer();
    }
    const grounded = groundReply(reply, deps.content);
    if (!grounded) {
      deps.log('answer not grounded', { tag: reply.tag, passage_ids: reply.passage_ids });
      return noAnswer();
    }
    deps.log('answer', { tag: grounded.tag, citations: grounded.citations.map((c) => c.passageId) });
    return grounded;
  } catch (err) {
    deps.log('answer failed', { error: (err as Error).message });
    return noAnswer();
  }
}
