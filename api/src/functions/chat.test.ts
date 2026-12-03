import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HttpRequest, InvocationContext } from '@azure/functions';
import { foundryAnswerModel } from '../chat/answer';
import { readConfig } from '../chat/config';
import { answerQuestion, type ChatDeps } from '../chat/handle';
import { quota } from '../chat/quota';
import { memoryCounters } from '../chat/store';
import { issueVisit } from '../chat/visit';
import type { ChatEvent, ChatReply } from '../chat/types';
import { chat, answerStream } from './chat';

const context = { log: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as InvocationContext;
function req(body: string): HttpRequest {
  return { body: new Blob([body]).stream(), headers: new Headers() } as unknown as HttpRequest;
}
const request = req(JSON.stringify({ message: 'Hi', visit: issueVisit('s3cret') }));

describe('answerStream', () => {
  const reply: ChatReply = { tag: 'not_in_cv', answer: "The CV doesn't say.", requirements: [], suggestions: [] };

  async function eventsOf(work: Parameters<typeof answerStream>[0]): Promise<ChatEvent[]> {
    const text = await new Response(answerStream(work, context) as unknown as BodyInit).text();
    return text.split('\n\n').filter(Boolean).map((event) => JSON.parse(event.replace(/^data: /, '')));
  }

  it('sends the text as it is written, then the reply', async () => {
    const events = await eventsOf(async (onText) => {
      onText('The CV ');
      onText("doesn't say.");
      return { reply, saved: undefined };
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
      return { reply, saved: undefined };
    }, context);
    stream.destroy(new Error('gone'));
    await vi.waitFor(() => expect(done).toBe(true));
  });
});

describe('a streamed answer, from the model to the browser', () => {
  const content = { passages: [{ id: 'identity.name', kind: 'cv' as const, location: 'Identity', label: 'Name', text: 'Jens Cocquyt' }], offLimits: [] };
  const config = readConfig({});

  /** Foundry's stream for this reply, the JSON cut into pieces of seven characters. */
  function foundry(reply: object) {
    const message = { id: 'msg_1', type: 'message', role: 'assistant', model: 'haiku', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } };
    const events = [
      { type: 'message_start', message },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      ...(JSON.stringify(reply).match(/[^]{1,7}/g) ?? []).map((text) => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } })),
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 10 } },
      { type: 'message_stop' },
    ];
    const body = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
    return (async () => new Response(body, { headers: { 'content-type': 'text/event-stream' } })) as unknown as typeof fetch;
  }

  async function eventsFor(reply: object): Promise<ChatEvent[]> {
    const deps: ChatDeps = {
      config,
      content,
      gate: null,
      answer: foundryAnswerModel({ ...config.answer, apiKey: 'key', resource: 'res' }, content, foundry(reply)),
      quota: quota(memoryCounters(), config.quota, { visit: 'v' }),
      record: async () => {},
      history: { read: async () => [], add: async () => {} },
      log: () => {},
    };
    const stream = answerStream((onText) => answerQuestion({ message: 'Name?', conversation: 0 }, deps, onText), context);
    const text = await new Response(stream as unknown as BodyInit).text();
    return text.split('\n\n').filter(Boolean).map((event) => JSON.parse(event.replace(/^data: /, '')));
  }

  it('sends the answer in pieces that add up to it, then the checked reply', async () => {
    const answer = 'His name is "Jens Cocquyt".\nThat is all \u{1F600}';
    const events = await eventsFor({ tag: 'from_cv', passage_ids: ['identity.name'], answer, requirements: [] });
    const texts = events.filter((e) => 'text' in e).map((e) => e.text);
    expect(texts.length).toBeGreaterThan(2);
    expect(texts.join('')).toBe(answer);
    expect(events.at(-1)).toEqual({ reply: { tag: 'from_cv', answer, requirements: [], suggestions: [] } });
  });

  it('sends no piece of an answer without a real passage, only "No answer"', async () => {
    const events = await eventsFor({ tag: 'from_cv', passage_ids: ['made.up'], answer: 'He worked at NASA.', requirements: [] });
    expect(events).toEqual([{ reply: expect.objectContaining({ tag: 'no_answer' }) }]);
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
