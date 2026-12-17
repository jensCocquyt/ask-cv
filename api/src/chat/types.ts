// The contract between the chat function and the chat panel.

export interface Turn {
  role: 'visitor' | 'assistant';
  text: string;
}

export interface ChatRequest {
  visit: string;
  message: string;
  /** Counts up on "Start over". Earlier turns come from the server's history. */
  conversation?: number;
}

export interface Question {
  message: string;
  /** Oldest first. */
  history: Turn[];
}

/** The tags the model writes. */
export const MODEL_TAGS = [
  'from_cv',
  'checked_against_cv',
  'not_in_cv',
  'personal',
  'outside',
  'assistant',
] as const;

/**
 * The model's tags and the ones only the server sets. The panel shows no tag, but acts on it: not_in_cv gets "Send Jens this question",
 * no_answer "Try again", limit closes the composer for the visit, paused until "Start over" or a reload, notice gets neither.
 */
export const SOURCE_TAGS = [...MODEL_TAGS, 'no_answer', 'notice', 'paused', 'limit'] as const;
export type SourceTag = (typeof SOURCE_TAGS)[number];

export type Evidence = 'backed' | 'thin' | 'none';

export interface Requirement {
  text: string;
  evidence: Evidence;
}

export interface ChatReply {
  tag: SourceTag;
  answer: string;
  /** Job match only. Never a score. */
  requirements: Requirement[];
  /** "Try instead" questions for an off-topic message. */
  suggestions: string[];
}

/** Pieces of the answer, then the reply, which replaces them: text that fails the checks at the end doesn't stay. */
export type ChatEvent = { text: string } | { reply: ChatReply };

/** Sends one event to the browser. */
export type Emit = (event: ChatEvent) => void;

export function chatReply(
  tag: SourceTag,
  answer: string,
  more: Partial<Pick<ChatReply, 'requirements' | 'suggestions'>> = {},
): ChatReply {
  return { tag, answer, requirements: [], suggestions: [], ...more };
}
