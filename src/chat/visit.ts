import { QUESTIONS_PER_VISIT } from './copy';
import { apiUrl } from './apiUrl';

// A visit starts with a Cloudflare Turnstile check: POST /api/visit { turnstile } → { visit, questions }.
// The visit token goes with every question; a 401 means it expired, so the panel gets a new one.

interface Turnstile {
  render(el: HTMLElement, options: Record<string, unknown>): string;
  remove(id: string): void;
}

declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

const KEY = 'ask-jens.token';
const QUESTIONS_KEY = 'ask-jens.questions';
const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
// The real key comes from a Turnstile widget in Invisible mode, so visitors never see a checkbox.
// Locally Cloudflare's invisible test key, which always passes.
const SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY || (import.meta.env.PROD ? '' : '1x00000000000000000000BB');

/** What visitToken throws with when Turnstile itself gave no token (its cause says why). */
export const BOT_CHECK = 'The bot check did not run';

let script: Promise<void> | undefined;
let token: string | null = null;
let pending: Promise<string> | undefined;

function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  script ??= new Promise((resolve, reject) => {
    const el = Object.assign(document.createElement('script'), { src: SCRIPT, async: true });
    el.onload = () => resolve();
    el.onerror = () => {
      script = undefined;
      reject(new Error('Turnstile did not load'));
    };
    document.head.append(el);
  });
  return script;
}

/** Runs the check in #turnstile-box. With an Invisible widget nothing shows; a Managed widget would show a checkbox when Cloudflare wants one. */
async function turnstileToken(): Promise<string> {
  if (!SITE_KEY) throw new Error('VITE_TURNSTILE_SITE_KEY is not set');
  await loadScript();
  const turnstile = window.turnstile!;
  const box = document.getElementById('turnstile-box') ?? document.body;
  let id = '';
  return new Promise<string>((resolve, reject) => {
    id = turnstile.render(box, {
      sitekey: SITE_KEY,
      appearance: 'interaction-only',
      callback: resolve,
      // Any of these would otherwise leave the promise, and every later question, waiting forever.
      'error-callback': () => reject(new Error('Turnstile failed')),
      'timeout-callback': () => reject(new Error('Turnstile timed out')),
      'expired-callback': () => reject(new Error('Turnstile expired')),
      'unsupported-callback': () => reject(new Error('Turnstile is not supported')),
    });
  }).finally(() => id && turnstile.remove(id));
}

/** The visit token: the stored one, or a new one after the bot check. Throws when the check fails. */
export async function visitToken({ renew = false } = {}): Promise<string> {
  // Concurrent callers (two sends, or two 401 renewals) share one bot check.
  if (pending) return pending;
  token = renew ? null : (token ?? stored());
  if (token) return token;
  pending = newVisit().finally(() => (pending = undefined));
  return pending;
}

async function newVisit(): Promise<string> {
  const turnstile = await turnstileToken().catch((cause) => {
    throw new Error(BOT_CHECK, { cause });
  });
  const res = await fetch(apiUrl('/api/visit'), {
    method: 'POST',
    // No Content-Type: a plain-text POST needs no CORS preflight (see postWith in api.ts).
    body: JSON.stringify({ turnstile }),
  });
  if (!res.ok) throw new Error(`POST /api/visit: ${res.status}`);
  const { visit, questions } = (await res.json()) as { visit: string; questions?: number };
  token = visit;
  try {
    sessionStorage.setItem(KEY, visit);
    if (questions) sessionStorage.setItem(QUESTIONS_KEY, String(questions));
  } catch {
    // Without storage the token lasts until the tab reloads.
  }
  return visit;
}

/** The visit limit /api/visit reported (the QUESTIONS_PER_VISIT app setting), or content.json's number. */
export function questionsPerVisit(): number {
  try {
    return Number(sessionStorage.getItem(QUESTIONS_KEY)) || QUESTIONS_PER_VISIT;
  } catch {
    return QUESTIONS_PER_VISIT;
  }
}

function stored(): string | null {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}
