import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HttpRequest, InvocationContext } from '@azure/functions';
import { send } from './send';

const context = { log: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as InvocationContext;
const req = { json: async () => ({}), headers: new Headers() } as unknown as HttpRequest;

describe('POST /api/send-question', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('is off with the chat', async () => {
    vi.stubEnv('CHAT_ENABLED', '');
    expect((await send(req, context)).status).toBe(503);
  });

  it('fails loudly without its settings', async () => {
    vi.stubEnv('CHAT_ENABLED', 'true');
    vi.stubEnv('ACS_CONNECTION_STRING', '');
    expect((await send(req, context)).status).toBe(500);
  });
});
