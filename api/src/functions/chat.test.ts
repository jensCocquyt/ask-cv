import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HttpRequest, InvocationContext } from '@azure/functions';
import { chat } from './chat';

const context = { log: vi.fn(), error: vi.fn() } as unknown as InvocationContext;
const request = { json: async () => ({ message: 'Hi' }) } as unknown as HttpRequest;

describe('chat kill switch', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('is off unless CHAT_ENABLED=true', async () => {
    vi.stubEnv('CHAT_ENABLED', '');
    expect((await chat(request, context)).status).toBe(503);
    vi.stubEnv('CHAT_ENABLED', 'false');
    expect((await chat(request, context)).status).toBe(503);
  });

  it('fails loudly with a 500 when on but the models are not configured', async () => {
    vi.stubEnv('CHAT_ENABLED', 'true');
    vi.stubEnv('ANTHROPIC_FOUNDRY_API_KEY', '');
    const res = await chat(request, context);
    expect(res.status).toBe(500);
    expect((res.jsonBody as { tag: string }).tag).toBe('no_answer');
  });
});
