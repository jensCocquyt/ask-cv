import type { ChatReply, ChatRequest } from '../../api/src/chat/types';
import { NO_ANSWER } from './copy';

export const noAnswer: ChatReply = { tag: 'no_answer', answer: NO_ANSWER, citations: [], requirements: [], suggestions: [] };

/** POST /api/chat. Never throws: a failure is "No answer", HTTP 429 is the visit limit. */
export async function postChat(request: ChatRequest): Promise<ChatReply | 'limit'> {
  // `npm run dev:mock` answers from canned replies, so the panel works without Foundry keys.
  if (import.meta.env.MODE === 'mock') return (await import('./mock')).mockChat(request);
  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    });
    if (res.status === 429) return 'limit';
    return res.ok ? await res.json() : noAnswer;
  } catch {
    return noAnswer;
  }
}
