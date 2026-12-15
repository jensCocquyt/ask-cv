const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export async function verifyTurnstile(
  token: string,
  ip: string | undefined,
  secret: string,
  fetchFn: typeof fetch = fetch,
): Promise<boolean> {
  const form = new URLSearchParams({ secret, response: token });
  if (ip) form.set('remoteip', ip);

  const res = await fetchFn(SITEVERIFY, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Turnstile returned HTTP ${res.status}.`);

  return ((await res.json()) as { success?: unknown }).success === true;
}
