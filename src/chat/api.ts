import { createParser } from 'eventsource-parser';
import { chatReply, SOURCE_TAGS, type ChatReply, type ChatRequest } from '@api/chat/types';
import { BOT_CHECK_FAILED, INVALID_MESSAGE, NO_ANSWER } from './copy';
import { apiUrl } from './apiUrl';
import { BOT_CHECK, visitToken } from './visit';

export type Question = Omit<ChatRequest, 'visit'>;

export const noAnswer = chatReply('no_answer', NO_ANSWER);
const botCheckFailed = chatReply('no_answer', BOT_CHECK_FAILED);
const invalid = chatReply('notice', INVALID_MESSAGE);

/** Wakes the API and runs the bot check while the visitor types. */
export function warmUp() {
  // A stored visit skips /api/visit, so this is what wakes an idle API.
  fetch(apiUrl('/api/health')).catch(() => {});
  visitToken().catch(() => {});
}

// Azure's answer when the API didn't start in time. 503 is the chat switched off.
const NOT_STARTED = new Set([500, 502, 504]);
const RETRY_MS = 1000;
const RETRY_WITHIN_MS = 15_000;

/** Never throws: any failure is "No answer". */
export async function postChat(question: Question, onText: (text: string) => void = () => {}): Promise<ChatReply> {
  try {
    await visitToken();
  } catch (err) {
    console.warn('The visit could not start:', err);
    return err instanceof Error && err.message === BOT_CHECK ? botCheckFailed : noAnswer;
  }
  try {
    const started = Date.now();
    let res = await post('/api/chat', question).catch(() => null);
    // The function counts a question only inside the stream, so asking again before one is safe.
    if ((!res || NOT_STARTED.has(res.status)) && Date.now() - started < RETRY_WITHIN_MS) {
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
      res = await post('/api/chat', question);
    }
    if (res?.status === 400) return invalid;
    return res?.ok && res.body ? await readReply(res.body, onText) : noAnswer;
  } catch {
    return noAnswer;
  }
}

async function readReply(body: ReadableStream<Uint8Array>, onText: (text: string) => void): Promise<ChatReply> {
  let reply: ChatReply | undefined;
  const parser = createParser({
    onEvent({ data }) {
      const event = parseEvent(data);
      if (reply) return;
      if (typeof event.text === 'string') onText(event.text);
      if (isReply(event.reply)) reply = event.reply;
    },
  });
  const reader = body.getReader();
  const decoder = new TextDecoder();
  try {
    while (!reply) {
      const { done, value } = await reader.read();
      // The blank line ends a last event that came without one.
      parser.feed(done ? decoder.decode() + '\n\n' : decoder.decode(value, { stream: true }));
      if (done) break;
    }
    return reply ?? noAnswer;
  } finally {
    reader.cancel().catch(() => {});
  }
}

const TAGS = new Set<string>(SOURCE_TAGS);

/** Guards against a malformed body or a stored reply from an older build. */
export function isReply(x: unknown): x is ChatReply {
  const r = x as ChatReply | null;
  return typeof r?.answer === 'string' && TAGS.has(r.tag) && Array.isArray(r.requirements) && Array.isArray(r.suggestions);
}

function parseEvent(json: string): { text?: unknown; reply?: unknown } {
  try {
    return Object(JSON.parse(json));
  } catch {
    return {};
  }
}

/** A 401 means the visit expired: one new bot check, then the same request again. */
async function post(path: string, body: object) {
  const res = await postWith(path, body, await visitToken());
  return res.status === 401 ? postWith(path, body, await visitToken({ renew: true })) : res;
}

function postWith(path: string, body: object, visit: string) {
  return fetch(apiUrl(path), {
    method: 'POST',
    // No Content-Type: text/plain needs no CORS preflight, which the Functions host would answer before the app's CORS check.
    body: JSON.stringify({ visit, ...body }),
  });
}
