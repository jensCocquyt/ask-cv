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

/** What the gate and the answer model get. */
export interface Question {
  message: string;
  /** Earlier turns of this conversation, oldest first, read from the "turns" table. */
  history: Turn[];
}

/**
 * One source tag per assistant message (DESIGN.md 7.2):
 * from_cv "From the CV", checked_against_cv "Checked against the CV",
 * not_in_cv "Not in the CV", personal "Personal, kept out of the CV",
 * outside "Outside what I do", no_answer "No answer", limit "Limit reached".
 */
export type SourceTag = 'from_cv' | 'checked_against_cv' | 'not_in_cv' | 'personal' | 'outside' | 'no_answer' | 'limit';

export interface Citation {
  /** The number on the citation card and on the mark in the CV. */
  n: number;
  passageId: string;
  /** "Experience · Orise" */
  location: string;
  text: string;
}

export type Evidence = 'backed' | 'thin' | 'none';

export interface Requirement {
  /** R1, R2, ... */
  ref: string;
  text: string;
  evidence: Evidence;
  passageIds: string[];
}

export interface ChatReply {
  tag: SourceTag;
  answer: string;
  citations: Citation[];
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
