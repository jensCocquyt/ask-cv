import type { ChatReply, ChatRequest } from '../../api/src/chat/types';
import { NO_ANSWER } from './copy';
import { visitToken } from './visit';

export type Question = Omit<ChatRequest, 'visit'>;
export type SendResult = 'sent' | 'limit' | 'failed';

const mock = import.meta.env.MODE === 'mock';

export const noAnswer: ChatReply = { tag: 'no_answer', answer: NO_ANSWER, citations: [], requirements: [], suggestions: [] };

/** POST /api/chat. Never throws: any failure is "No answer". */
export async function postChat(question: Question): Promise<ChatReply> {
  // `npm run dev:mock` answers from canned replies, so the panel works without Foundry keys.
  if (mock) return (await import('./mock')).mockChat(question);
  try {
    const res = await post('/api/chat', question);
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

/** POST /api/send-question: emails Jens the question, with the visitor's address as reply-to. */
export async function sendQuestion(question: string, email: string): Promise<SendResult> {
  if (mock) return (await import('./mock')).mockSend(email);
  try {
    const res = await post('/api/send-question', { question, email });
    return res.ok ? 'sent' : res.status === 429 ? 'limit' : 'failed';
  } catch {
    return 'failed';
  }
}

/** Posts with the visit token. A 401 means it expired: one new bot check, then the same request again. */
async function post(path: string, body: object) {
  const res = await postWith(path, body, await visitToken());
  return res.status === 401 ? postWith(path, body, await visitToken({ renew: true })) : res;
}

function postWith(path: string, body: object, visit: string) {
  return fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ visit, ...body }),
  });
}
