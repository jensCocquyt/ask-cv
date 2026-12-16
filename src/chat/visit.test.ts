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
  window.turnstile = { render, remove: () => {} } as unknown as Turnstile.Turnstile;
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
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ visit: 'v1' })));
    const { visitToken } = await load();

    expect(await Promise.all([visitToken(), visitToken({ renew: true })])).toEqual(['v1', 'v1']);
    expect(render).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(['timeout-callback', 'expired-callback', 'unsupported-callback', 'error-callback'])(
    'rejects on %s and recovers',
    async (event) => {
      render.mockImplementationOnce((_el, o: Options) => (setTimeout(() => o[event]()), 'w'));
      render.mockImplementationOnce((_el, o: Options) => (setTimeout(() => o.callback('ts')), 'w'));
      fetchMock.mockResolvedValue(new Response(JSON.stringify({ visit: 'v2' })));
      const { visitToken } = await load();

      await expect(visitToken()).rejects.toThrow();
      expect(await visitToken()).toBe('v2');
    },
  );

  it('gives up on a check that never calls back, and the next question tries again', async () => {
    vi.useFakeTimers();
    try {
      const remove = vi.fn();
      window.turnstile!.remove = remove;
      render.mockImplementationOnce(() => 'w');
      render.mockImplementationOnce((_el, o: Options) => (setTimeout(() => o.callback('ts')), 'w'));
      fetchMock.mockResolvedValue(new Response(JSON.stringify({ visit: 'v3' })));
      const { visitToken } = await load();

      const first = expect(visitToken()).rejects.toThrow('did not run');
      await vi.advanceTimersByTimeAsync(15_000);
      await first;
      expect(remove).toHaveBeenCalledWith('w');

      const second = visitToken();
      await vi.advanceTimersByTimeAsync(0);
      expect(await second).toBe('v3');
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects at once when render throws', async () => {
    render.mockImplementation(() => {
      throw new Error('bad site key');
    });
    const { visitToken } = await load();
    await expect(visitToken()).rejects.toThrow('did not run');
  });

  it('skips the check when the script loads after the timeout', async () => {
    vi.useFakeTimers();
    try {
      delete window.turnstile;
      const { visitToken } = await load();

      const first = expect(visitToken()).rejects.toThrow('did not run');
      await vi.advanceTimersByTimeAsync(15_000);
      await first;

      window.turnstile = { render, remove: () => {} } as unknown as Turnstile.Turnstile;
      document.head.querySelector('script')!.dispatchEvent(new Event('load'));
      await vi.advanceTimersByTimeAsync(0);
      expect(render).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('reuses a script still loading after a timeout', async () => {
    vi.useFakeTimers();
    try {
      delete window.turnstile;
      document.head.querySelectorAll('script').forEach((el) => el.remove());
      const { visitToken } = await load();

      const first = expect(visitToken()).rejects.toThrow('did not run');
      await vi.advanceTimersByTimeAsync(15_000);
      await first;
      const second = expect(visitToken()).rejects.toThrow('did not run');
      await vi.advanceTimersByTimeAsync(15_000);
      await second;
      expect(document.head.querySelectorAll('script')).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits for the visitor once Turnstile asks for an interaction', async () => {
    vi.useFakeTimers();
    try {
      let pass: (token: string) => void = () => {};
      render.mockImplementation((_el, o: Options) => {
        o['before-interactive-callback']();
        pass = o.callback;
        return 'w';
      });
      fetchMock.mockResolvedValue(new Response(JSON.stringify({ visit: 'v4' })));
      const { visitToken } = await load();

      const token = visitToken();
      await vi.advanceTimersByTimeAsync(60_000);
      pass('ts');
      expect(await token).toBe('v4');
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives /api/visit a time limit', async () => {
    render.mockImplementation((_el, o: Options) => (setTimeout(() => o.callback('ts')), 'w'));
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ visit: 'v5' })));
    const { visitToken } = await load();
    await visitToken();
    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it('rejects when /api/visit refuses the check', async () => {
    render.mockImplementation((_el, o: Options) => (setTimeout(() => o.callback('ts')), 'w'));
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: 'The bot check failed.' }), { status: 403 }));
    const { visitToken } = await load();
    await expect(visitToken()).rejects.toThrow('403');
  });
});
