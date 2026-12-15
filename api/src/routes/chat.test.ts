import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import { limitsFor } from '../chat/limits';
import { foundryProvider } from '../chat/model';
import { buildSystemPrompt } from '../chat/prompt';
import { answerQuestion, type QuestionDeps } from '../chat/question';
import type { ChatEvent, ChatReply } from '../chat/types';
import { readConfig } from '../config';
import type { Log } from '../log';
import { memoryCounters } from '../storage/tables';
import { issueVisit } from '../visit/token';
import { streamEvents } from './chat';

const context = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
function req(body: string): Request {
  return new Request('http://localhost/api/chat', { method: 'POST', body });
}
const request = async () =>
  req(JSON.stringify({ message: 'Hi', visit: await issueVisit('s3cret', 12) }));
const chat = (request: Request, log: Log) => createApp(log).request(request);

type Work = Parameters<typeof streamEvents>[1];

function streamed(work: Work) {
  return new Hono().get('/', (c) => streamEvents(c, work, context)).request('/');
}

async function eventsIn(res: Response): Promise<ChatEvent[]> {
  const text = await res.text();
  return text
    .split('\n\n')
    .filter(Boolean)
    .map((event) => JSON.parse(event.replace(/^data: /, '')));
}

describe('streamEvents', () => {
  const reply: ChatReply = {
    tag: 'not_in_cv',
    answer: "The CV doesn't say.",
    requirements: [],
    suggestions: [],
  };

  async function eventsOf(work: Work): Promise<ChatEvent[]> {
    return eventsIn(await streamed(work));
  }

  it('sends server-sent events that proxies pass on as they are written', async () => {
    const res = await streamed(async () => ({ reply, saved: undefined }));
    expect(res.headers.get('Content-Type')).toBe('text/event-stream');
    expect(res.headers.get('Cache-Control')).toBe('no-store, no-transform');
    expect(res.headers.has('Transfer-Encoding') || res.headers.has('Connection')).toBe(false);
    expect(await res.text()).toBe(`data: ${JSON.stringify({ reply })}\n\n`);
  });

  it('ends the stream only once the bookkeeping is saved', async () => {
    let saved = false;
    const res = await streamed(async () => ({
      reply,
      saved: new Promise((resolve) => setTimeout(resolve, 20)).then(() => (saved = true)),
    }));
    await res.text();
    expect(saved).toBe(true);
  });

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
    const res = await streamed(async (onText) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      onText('late');
      done = true;
      return { reply, saved: undefined };
    });
    await res.body!.cancel();
    await vi.waitFor(() => expect(done).toBe(true));
    expect(context.warn).toHaveBeenCalledWith('the answer stream broke');
  });
});

describe('a streamed answer, from the model to the browser', () => {
  const content = {
    passages: [
      {
        id: 'identity.name',
        kind: 'cv' as const,
        location: 'Identity',
        label: 'Name',
        text: 'Jens Cocquyt',
      },
    ],
    offLimits: [],
  };
  const config = readConfig({});

  /** Foundry's stream for this reply, the JSON cut into pieces of seven characters. */
  function foundry(reply: object) {
    const message = {
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      model: 'haiku',
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 1 },
    };
    const events = [
      { type: 'message_start', message },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      ...(JSON.stringify(reply).match(/[^]{1,7}/g) ?? []).map((text) => ({
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'text_delta', text },
      })),
      { type: 'content_block_stop', index: 0 },
      {
        type: 'message_delta',
        delta: { stop_reason: 'end_turn', stop_sequence: null },
        usage: { output_tokens: 10 },
      },
      { type: 'message_stop' },
    ];
    const body = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
    return (async () =>
      new Response(body, {
        headers: { 'content-type': 'text/event-stream' },
      })) as unknown as typeof fetch;
  }

  async function eventsFor(reply: object): Promise<ChatEvent[]> {
    const deps: QuestionDeps = {
      config,
      content,
      model: foundryProvider(
        { ...config.answer, apiKey: 'key', resource: 'res' },
        foundry(reply),
      )(config.answer.model),
      systemPrompt: buildSystemPrompt(content),
      limits: limitsFor(memoryCounters(), config.quota, { visit: 'v' }),
      record: async () => {},
      history: { read: async () => [], add: async () => {} },
      log: () => {},
    };
    return eventsIn(
      await streamed((onText) =>
        answerQuestion({ message: 'Name?', conversation: 0 }, deps, onText),
      ),
    );
  }

  it('sends the answer in pieces that add up to it, then the checked reply', async () => {
    const answer = 'His name is "Jens Cocquyt".\nThat is all \u{1F600}';
    const events = await eventsFor({
      tag: 'from_cv',
      passage_ids: ['identity.name'],
      answer,
      requirements: [],
    });
    const texts = events.filter((e) => 'text' in e).map((e) => e.text);
    expect(texts.length).toBeGreaterThan(2);
    expect(texts.join('')).toBe(answer);
    expect(events.at(-1)).toEqual({
      reply: { tag: 'from_cv', answer, requirements: [], suggestions: [] },
    });
  });

  it('sends no piece of an answer without a real passage, only "No answer"', async () => {
    const events = await eventsFor({
      tag: 'from_cv',
      passage_ids: ['made.up'],
      answer: 'He worked at NASA.',
      requirements: [],
    });
    expect(events).toEqual([{ reply: expect.objectContaining({ tag: 'no_answer' }) }]);
  });
});

describe('chat kill switch', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('is off unless CHAT_ENABLED=true', async () => {
    vi.stubEnv('CHAT_ENABLED', '');
    expect((await chat(await request(), context)).status).toBe(503);
    vi.stubEnv('CHAT_ENABLED', 'false');
    expect((await chat(await request(), context)).status).toBe(503);
  });

  it('needs a valid visit token', async () => {
    vi.stubEnv('CHAT_ENABLED', 'true');
    vi.stubEnv('CHAT_SECRET', 's3cret');
    const hours13 = Date.now() - 13 * 3600_000;
    for (const visit of [
      undefined,
      'forged.1.x',
      await issueVisit('other', 12),
      await issueVisit('s3cret', 12, hours13),
    ]) {
      expect((await chat(req(JSON.stringify({ message: 'Hi', visit })), context)).status).toBe(401);
    }
  });

  it('fails loudly with a 500 when on but the models are not configured', async () => {
    vi.stubEnv('CHAT_ENABLED', 'true');
    vi.stubEnv('CHAT_SECRET', 's3cret');
    vi.stubEnv('ANTHROPIC_FOUNDRY_RESOURCE', '');
    const res = await chat(await request(), context);
    expect(res.status).toBe(500);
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
