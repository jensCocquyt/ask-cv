import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Options = Record<string, (arg?: string) => void>;
let render: ReturnType<typeof vi.fn<(el: HTMLElement, options: Options) => string>>;
let fetchMock: ReturnType<typeof vi.fn>;

// A fresh module per test: visit.ts keeps the token and the pending check in module state.
async function load() {
  vi.resetModules();
  return import('./visit');
}

beforeEach(() => {
  sessionStorage.clear();
  render = vi.fn<(el: HTMLElement, options: Options) => string>();
  window.turnstile = { render: render as never, remove: () => {} };
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete window.turnstile;
});

describe('visitToken', () => {
  it('shares one bot check between concurrent callers', async () => {
    render.mockImplementation((_el, o: Options) => (setTimeout(() => o.callback('ts')), 'w'));
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ visit: 'v1', questions: 25 })));
    const { visitToken, questionsPerVisit } = await load();

    expect(await Promise.all([visitToken(), visitToken({ renew: true })])).toEqual(['v1', 'v1']);
    expect(render).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(questionsPerVisit()).toBe(25);
  });

  it.each(['timeout-callback', 'expired-callback', 'unsupported-callback', 'error-callback'])('rejects on %s and recovers', async (event) => {
    render.mockImplementationOnce((_el, o: Options) => (setTimeout(() => o[event]()), 'w'));
    render.mockImplementationOnce((_el, o: Options) => (setTimeout(() => o.callback('ts')), 'w'));
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ visit: 'v2', questions: 30 })));
    const { visitToken } = await load();

    await expect(visitToken()).rejects.toThrow();
    expect(await visitToken()).toBe('v2');
  });

  it('rejects when /api/visit refuses the check', async () => {
    render.mockImplementation((_el, o: Options) => (setTimeout(() => o.callback('ts')), 'w'));
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: 'The bot check failed.' }), { status: 403 }));
    const { visitToken } = await load();
    await expect(visitToken()).rejects.toThrow('403');
  });
});
