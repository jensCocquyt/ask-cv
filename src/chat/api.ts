import type { ChatReply, ChatRequest } from '../../api/src/chat/types';
import { NO_ANSWER } from './copy';
import { visitToken } from './visit';

export type Question = Omit<ChatRequest, 'visit'>;

export const noAnswer: ChatReply = { tag: 'no_answer', answer: NO_ANSWER, citations: [], requirements: [], suggestions: [] };

/** POST /api/chat. Never throws: any failure is "No answer". */
export async function postChat(question: Question): Promise<ChatReply> {
  // `npm run dev:mock` answers from canned replies, so the panel works without Foundry keys.
  if (import.meta.env.MODE === 'mock') return (await import('./mock')).mockChat(question);
  try {
    let res = await send(question, await visitToken());
    // The visit token expired or the secret changed: one new bot check, then the same question again.
    if (res.status === 401) res = await send(question, await visitToken({ renew: true }));
    const reply: unknown = res.ok ? await res.json() : null;
    return isReply(reply) ? reply : noAnswer;
  } catch {
    return noAnswer;
  }
}

const TAGS = new Set<string>(['from_cv', 'checked_against_cv', 'not_in_cv', 'personal', 'outside', 'no_answer', 'limit']);

/** Guards the render against a malformed body or a stored reply from an older build. */
export function isReply(x: unknown): x is ChatReply {
  const r = x as ChatReply | null;
  return (
    typeof r?.answer === 'string' &&
    TAGS.has(r.tag) &&
    Array.isArray(r.citations) &&
    Array.isArray(r.requirements) &&
    Array.isArray(r.suggestions)
  );
}

function send(question: Question, visit: string) {
  return fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ visit, ...question }),
  });
}
