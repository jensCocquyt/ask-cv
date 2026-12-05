// The contract between the chat function and the chat panel.

export interface Turn {
  role: 'visitor' | 'assistant';
  text: string;
}

export interface ChatRequest {
  /** The visit token from POST /api/visit. */
  visit: string;
  /** The visitor's new message. */
  message: string;
  /** Counts up on "Start over". Earlier turns come from the server's history of this conversation. */
  conversation?: number;
}

/** What the answer model gets. */
export interface Question {
  message: string;
  /** Earlier turns of this conversation, oldest first, read from the "turns" table. */
  history: Turn[];
}

/**
 * What kind of reply it is. The panel shows no tag (DESIGN.md 2), but acts on it:
 * not_in_cv gets the "Send Jens this question" link (assistant, a reply about the assistant itself, doesn't), no_answer "Try again", limit closes the composer.
 */
export type SourceTag = 'from_cv' | 'checked_against_cv' | 'not_in_cv' | 'personal' | 'outside' | 'assistant' | 'no_answer' | 'limit';

export type Evidence = 'backed' | 'thin' | 'none';

export interface Requirement {
  text: string;
  evidence: Evidence;
}

export interface ChatReply {
  tag: SourceTag;
  answer: string;
  /** Job match only: requirements grouped by evidence, never a score. */
  requirements: Requirement[];
  /** "Try instead" questions for an off-topic message. */
  suggestions: string[];
}

/**
 * POST /api/chat answers with server-sent events, each `data:` line one of these: pieces of the answer
 * while it is written, then the reply. The reply replaces the pieces, so text that fails the checks at the end doesn't stay.
 */
export type ChatEvent = { text: string } | { reply: ChatReply };
