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
    return res.ok ? await res.json() : noAnswer;
  } catch {
    return noAnswer;
  }
}

function send(question: Question, visit: string) {
  return fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ visit, ...question }),
  });
}
