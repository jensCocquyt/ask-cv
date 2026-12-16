import { apiUrl } from './apiUrl';

// POST /api/visit { turnstile } → { visit }. A 401 on a question means the visit expired.

declare global {
  interface Window {
    turnstile?: Turnstile.Turnstile;
  }
}

const KEY = 'ask-jens.token';
const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
// An Invisible widget's key; locally Cloudflare's test key, which always passes.
const SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY || (import.meta.env.PROD ? '' : '1x00000000000000000000BB');

export const BOT_CHECK = 'The bot check did not run';
// A check that asks for nothing passes in a few seconds; one that never calls back must not hold every question.
const CHECK_MS = 15_000;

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

async function turnstileToken(): Promise<string> {
  if (!SITE_KEY) throw new Error('VITE_TURNSTILE_SITE_KEY is not set');
  let timer: ReturnType<typeof setTimeout> | undefined;
  let id: string | null | undefined;
  let settled = false;
  return new Promise<string>((resolve, reject) => {
    // A script still loading stays in flight; the next question waits on the same one.
    timer = setTimeout(() => reject(new Error('Turnstile did not answer')), CHECK_MS);
    loadScript()
      .then(() => {
        // A script that loads after the timeout must not start a check nobody waits for.
        if (settled) return;
        const box = document.getElementById('turnstile-box') ?? document.body;
        id = window.turnstile!.render(box, {
          sitekey: SITE_KEY,
          appearance: 'interaction-only',
          callback: resolve,
          // The visitor gets Turnstile's own time to tick the box.
          'before-interactive-callback': () => clearTimeout(timer),
          // Without these, every later question waits forever.
          'error-callback': () => reject(new Error('Turnstile failed')),
          'timeout-callback': () => reject(new Error('Turnstile timed out')),
          'expired-callback': () => reject(new Error('Turnstile expired')),
          'unsupported-callback': () => reject(new Error('Turnstile is not supported')),
        });
      })
      .catch(reject);
  }).finally(() => {
    settled = true;
    clearTimeout(timer);
    if (id) window.turnstile?.remove(id);
  });
}

export async function visitToken({ renew = false } = {}): Promise<string> {
  // Concurrent callers share one bot check.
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
    // No Content-Type: see postWith in api.ts.
    body: JSON.stringify({ turnstile }),
    // A request lost on a weak connection would otherwise hold every question.
    signal: AbortSignal.timeout(CHECK_MS),
  });
  if (!res.ok) throw new Error(`POST /api/visit: ${res.status}`);
  const { visit } = (await res.json()) as { visit: string };
  token = visit;
  try {
    sessionStorage.setItem(KEY, visit);
  } catch {
    // Without storage the token lasts until the tab reloads.
  }
  return visit;
}

function stored(): string | null {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}
