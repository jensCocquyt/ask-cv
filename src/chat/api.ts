import type { ChatReply, ChatRequest } from '@api/chat/types';
import { BOT_CHECK_FAILED, NO_ANSWER } from './copy';
import { apiUrl } from './apiUrl';
import { BOT_CHECK, visitToken } from './visit';

export type Question = Omit<ChatRequest, 'visit'>;

const mock = import.meta.env.MODE === 'mock';

export const noAnswer: ChatReply = { tag: 'no_answer', answer: NO_ANSWER, requirements: [], suggestions: [] };
const botCheckFailed: ChatReply = { ...noAnswer, answer: BOT_CHECK_FAILED };

/** Starts the bot check and wakes the API while the visitor is still typing, so the first answer doesn't wait for both. */
export function warmUp() {
  if (mock) return;
  // A stored visit skips /api/visit, so this is what wakes an API that went idle.
  fetch(apiUrl('/api/health')).catch(() => {});
  visitToken().catch(() => {});
}

// What Azure's front end returns when the API host didn't come up in time (a cold start). 503 is the chat switched off.
const NOT_STARTED = new Set([500, 502, 504]);
const RETRY_MS = 1000;
// A slower failure has used up the visitor's patience: no second wait on top.
const RETRY_WITHIN_MS = 15_000;

/** POST /api/chat. onText gets the answer piece by piece while it is written. Never throws: any failure is "No answer". */
export async function postChat(question: Question, onText: (text: string) => void = () => {}): Promise<ChatReply> {
  // `npm run dev:mock` answers from canned replies, so the panel works without Foundry keys.
  if (mock) return (await import('./mock')).mockChat(question, onText);
  try {
    await visitToken();
  } catch (err) {
    console.warn('The visit could not start:', err);
    // A refused or failed /api/visit is not something a content blocker explains.
    return err instanceof Error && err.message === BOT_CHECK ? botCheckFailed : noAnswer;
  }
  try {
    const started = Date.now();
    let res = await post('/api/chat', question).catch(() => null);
    // No response yet means no stream: the function counts and answers only inside the stream, so asking again is safe.
    if ((!res || NOT_STARTED.has(res.status)) && Date.now() - started < RETRY_WITHIN_MS) {
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
      res = await post('/api/chat', question);
    }
    return res?.ok && res.body ? await readReply(res.body, onText) : noAnswer;
  } catch {
    return noAnswer;
  }
}

/** Reads the server-sent events of the answer: pieces of text, then the reply (see ChatEvent). */
async function readReply(body: ReadableStream<Uint8Array>, onText: (text: string) => void): Promise<ChatReply> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      const lines = (rest + decoder.decode(value, { stream: !done })).split('\n');
      rest = done ? '' : lines.pop()!;
      for (const line of lines.filter((l) => l.startsWith('data:'))) {
        const event = parseEvent(line.slice(5));
        if (typeof event.text === 'string') onText(event.text);
        if (isReply(event.reply)) return event.reply;
      }
      if (done) return noAnswer;
    }
  } finally {
    // The reply is in, or the stream broke: either way nothing more is read.
    reader.cancel().catch(() => {});
  }
}

const TAGS = new Set<string>(['from_cv', 'checked_against_cv', 'not_in_cv', 'personal', 'outside', 'assistant', 'no_answer', 'limit']);

/** Guards the render against a malformed body or a stored reply from an older build. */
export function isReply(x: unknown): x is ChatReply {
  const r = x as ChatReply | null;
  return (
    typeof r?.answer === 'string' &&
    TAGS.has(r.tag) &&
    Array.isArray(r.requirements) &&
    Array.isArray(r.suggestions)
  );
}

/** A line that isn't one of our events is skipped, so it can't cost the visitor the reply that follows. */
function parseEvent(json: string): { text?: unknown; reply?: unknown } {
  try {
    return Object(JSON.parse(json));
  } catch {
    return {};
  }
}

/** Posts with the visit token. A 401 means it expired: one new bot check, then the same request again. */
async function post(path: string, body: object) {
  const res = await postWith(path, body, await visitToken());
  return res.status === 401 ? postWith(path, body, await visitToken({ renew: true })) : res;
}

function postWith(path: string, body: object, visit: string) {
  return fetch(apiUrl(path), {
    method: 'POST',
    // No Content-Type, so the body goes as text/plain and the browser sends no CORS preflight: the Functions host
    // answers preflights itself, before the app's CORS check. The API parses the body as JSON either way.
    body: JSON.stringify({ visit, ...body }),
  });
}
