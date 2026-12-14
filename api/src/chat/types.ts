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

/** The panel shows no tag, but acts on it: not_in_cv gets "Send Jens this question", no_answer "Try again", limit closes the composer for the visit, paused until "Start over" or a reload, notice gets neither. */
export type SourceTag = 'from_cv' | 'checked_against_cv' | 'not_in_cv' | 'personal' | 'outside' | 'assistant' | 'no_answer' | 'notice' | 'paused' | 'limit';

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
