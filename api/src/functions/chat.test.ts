import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HttpRequest, InvocationContext } from '@azure/functions';
import { issueVisit } from '../chat/visit';
import type { ChatEvent, ChatReply } from '../chat/types';
import { chat, answerStream } from './chat';

const context = { log: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as InvocationContext;
function req(body: string): HttpRequest {
  return { body: new Blob([body]).stream(), headers: new Headers() } as unknown as HttpRequest;
}
const request = req(JSON.stringify({ message: 'Hi', visit: issueVisit('s3cret') }));

describe('answerStream', () => {
  const reply: ChatReply = { tag: 'not_in_cv', answer: "The CV doesn't say.", citations: [], requirements: [], suggestions: [] };

  async function eventsOf(work: Parameters<typeof answerStream>[0]): Promise<ChatEvent[]> {
    const text = await new Response(answerStream(work, context) as unknown as BodyInit).text();
    return text.split('\n\n').filter(Boolean).map((event) => JSON.parse(event.replace(/^data: /, '')));
  }

  it('sends the text as it is written, then the reply', async () => {
    const events = await eventsOf(async (onText) => {
      onText('The CV ');
      onText("doesn't say.");
      return reply;
    });
    expect(events).toEqual([{ text: 'The CV ' }, { text: "doesn't say." }, { reply }]);
  });

  it('ends with "No answer" when the work fails', async () => {
    const events = await eventsOf(async (onText) => {
      onText('Half an ');
      throw new Error('boom');
    });
    expect(events.at(-1)).toMatchObject({ reply: { tag: 'no_answer' } });
  });

  it('finishes the work when the visitor has left', async () => {
    let done = false;
    const stream = answerStream(async (onText) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      onText('late');
      done = true;
      return reply;
    }, context);
    stream.destroy(new Error('gone'));
    await vi.waitFor(() => expect(done).toBe(true));
  });
});

describe('chat kill switch', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('is off unless CHAT_ENABLED=true', async () => {
    vi.stubEnv('CHAT_ENABLED', '');
    expect((await chat(request, context)).status).toBe(503);
    vi.stubEnv('CHAT_ENABLED', 'false');
    expect((await chat(request, context)).status).toBe(503);
  });

  it('needs a valid visit token', async () => {
    vi.stubEnv('CHAT_ENABLED', 'true');
    vi.stubEnv('CHAT_SECRET', 's3cret');
    const hours13 = Date.now() - 13 * 3600_000;
    for (const visit of [undefined, 'forged.1.x', issueVisit('other'), issueVisit('s3cret', hours13)]) {
      expect((await chat(req(JSON.stringify({ message: 'Hi', visit })), context)).status).toBe(401);
    }
  });

  it('fails loudly with a 500 when on but the models are not configured', async () => {
    vi.stubEnv('CHAT_ENABLED', 'true');
    vi.stubEnv('CHAT_SECRET', 's3cret');
    vi.stubEnv('ANTHROPIC_FOUNDRY_API_KEY', '');
    const res = await chat(request, context);
    expect(res.status).toBe(500);
    expect((res.jsonBody as { tag: string }).tag).toBe('no_answer');
  });

  it('rejects oversized bodies with a 413', async () => {
    vi.stubEnv('CHAT_ENABLED', 'true');
    expect((await chat(req('x'.repeat(200_000)), context)).status).toBe(413);
  });

  it('rejects a body that is not JSON', async () => {
    vi.stubEnv('CHAT_ENABLED', 'true');
    expect((await chat(req('not json'), context)).status).toBe(400);
  });
});
