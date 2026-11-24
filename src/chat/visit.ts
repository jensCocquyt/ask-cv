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
const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
// Cloudflare's test key always passes. The real one comes from the Turnstile widget in the Cloudflare dashboard.
const SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY || (import.meta.env.PROD ? '' : '1x00000000000000000000AA');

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

/** Runs the check in the panel's #turnstile box. It only shows itself when Cloudflare wants an interaction. */
async function turnstileToken(): Promise<string> {
  if (!SITE_KEY) throw new Error('VITE_TURNSTILE_SITE_KEY is not set');
  await loadScript();
  const turnstile = window.turnstile!;
  const box = document.getElementById('turnstile') ?? document.body;
  let id = '';
  return new Promise<string>((resolve, reject) => {
    id = turnstile.render(box, {
      sitekey: SITE_KEY,
      appearance: 'interaction-only',
      callback: resolve,
      'error-callback': () => reject(new Error('Turnstile failed')),
    });
  }).finally(() => turnstile.remove(id));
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
  const res = await fetch('/api/visit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ turnstile: await turnstileToken() }),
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
