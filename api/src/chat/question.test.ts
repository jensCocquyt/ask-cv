import type { LanguageModel } from 'ai';
import { APICallError, RetryError } from 'ai';
import { describe, expect, it, vi, type Mock } from 'vitest';
import { readConfig } from '../config';
import { memoryCounters } from '../storage/tables';
import { streamAnswer, type ModelResult } from './answer';
import type { CompiledContent } from './content';
import type { History } from './history';
import { limitsFor } from './limits';
import { buildSystemPrompt } from './prompt';
import { answerQuestion, questionDeadline, type QuestionDeps } from './question';
import { FIXED, NO_ANSWER } from './replies';
import { readChatRequest } from './request';
import type { ChatEvent, ChatReply, Question } from './types';

type OnText = (text: string) => void;

vi.mock('./answer', () => ({ streamAnswer: vi.fn() }));

const content: CompiledContent = {
  passages: [
    { id: 'identity.name', kind: 'cv', location: 'Identity', label: 'Name', text: 'Jens Cocquyt' },
  ],
  offLimits: [],
};

/** streamAnswer, called as (question, onText, signal). */
type AnswerModel = (
  question: Question,
  onText?: OnText,
  signal?: AbortSignal,
) => Promise<ModelResult>;

async function named(): Promise<ModelResult> {
  return {
    reply: {
      tag: 'from_cv',
      answer: 'His name is Jens Cocquyt.',
      passage_ids: ['identity.name'],
      requirements: [],
    },
    usage: {
      input_tokens: 1000,
      cached_input_tokens: 0,
      cache_write_tokens: 0,
      output_tokens: 100,
    },
  };
}

/** The deps for one question; `answer` stands in for the model call. */
function deps(
  over: Partial<QuestionDeps> & { answer?: AnswerModel } = {},
): QuestionDeps & { answer: Mock<AnswerModel> } {
  const config = over.config ?? readConfig({});
  const answer = vi.fn<AnswerModel>(over.answer ?? named);
  vi.mocked(streamAnswer).mockImplementation((input) =>
    answer(input.question, input.emit && ((text) => input.emit!({ text })), input.signal),
  );
  return {
    content,
    model: {} as LanguageModel,
    systemPrompt: buildSystemPrompt(content),
    limits: limitsFor(memoryCounters(), config.quota, { visit: 'v', ipHash: 'ip' }),
    record: vi.fn(async () => {}),
    history: { read: vi.fn(async () => []), add: vi.fn(async () => {}) },
    log: () => {},
    ...over,
    config,
    answer,
  };
}

/** The reply, once the bookkeeping is done too. */
async function handleChat(body: unknown, d: QuestionDeps, onText?: OnText) {
  let reply: ChatReply | undefined;
  await answerQuestion(readChatRequest(body, d.config.limits), d, (event) => {
    if ('text' in event) onText?.(event.text);
    else reply = event.reply;
  });
  return reply!;
}

describe('handleChat', () => {
  it('answers a question about Jens', async () => {
    const d = deps();
    const out = await handleChat({ message: 'What is his name?' }, d);
    expect(out.tag).toBe('from_cv');
    expect(d.answer).toHaveBeenCalledOnce();
  });

  it('logs the tokens, cached ones included, and where the time went', async () => {
    const log = vi.fn();
    const answer = vi.fn<AnswerModel>(async () => ({
      reply: {
        tag: 'from_cv',
        answer: 'His name is Jens Cocquyt.',
        passage_ids: ['identity.name'],
        requirements: [],
      },
      usage: {
        input_tokens: 5000,
        cached_input_tokens: 4000,
        cache_write_tokens: 0,
        output_tokens: 100,
      },
      timing: { model_first_ms: [900], model_step_ms: [1200], tool_ms: 0 },
    }));
    await handleChat({ message: 'What is his name?' }, deps({ answer, log }));
    expect(log).toHaveBeenCalledWith(
      'answer',
      expect.objectContaining({
        input_tokens: 5000,
        cached_input_tokens: 4000,
        cache_write_tokens: 0,
        output_tokens: 100,
      }),
    );
    expect(log).toHaveBeenCalledWith(
      'answer',
      expect.objectContaining({ model_first_ms: [900], model_step_ms: [1200], tool_ms: 0 }),
    );
  });

  it('passes the answer on while it is written, and still ends with the checked reply', async () => {
    const answer = vi.fn<AnswerModel>(async (_question, onText) => {
      onText?.('His name ');
      onText?.('is Jens Cocquyt.');
      return {
        reply: {
          tag: 'from_cv',
          answer: 'His name is Jens Cocquyt.',
          passage_ids: ['identity.name'],
          requirements: [],
        },
        usage: {
          input_tokens: 1000,
          cached_input_tokens: 0,
          cache_write_tokens: 0,
          output_tokens: 100,
        },
      };
    });
    const pieces: string[] = [];
    const out = await handleChat({ message: 'What is his name?' }, deps({ answer }), (text) =>
      pieces.push(text),
    );
    expect(pieces).toEqual(['His name ', 'is Jens Cocquyt.']);
    expect(out.answer).toBe('His name is Jens Cocquyt.');
  });

  it('gives the fixed "Outside what I do" copy and suggestions, and passes none of the model\'s text on', async () => {
    const answer = vi.fn<AnswerModel>(async (_question, onText) => {
      // What the model writes for an "outside" reply is never shown, so a feed that works passes nothing on.
      void onText;
      return {
        reply: {
          tag: 'outside',
          answer: 'Paris is the capital.',
          passage_ids: [],
          requirements: [],
        },
        usage: {
          input_tokens: 1000,
          cached_input_tokens: 0,
          cache_write_tokens: 0,
          output_tokens: 20,
        },
      };
    });
    const onText = vi.fn();
    const out = await handleChat(
      { message: 'What is the capital of France?' },
      deps({ answer }),
      onText,
    );
    expect(out).toMatchObject({ tag: 'outside', answer: FIXED.en.outside });
    expect(out.suggestions.length).toBeGreaterThan(0);
    expect(onText).not.toHaveBeenCalled();
  });

  it('gives the fixed copy in the language the visitor writes in', async () => {
    const outside = vi.fn<AnswerModel>(async () => ({
      reply: { tag: 'outside', answer: 'x', passage_ids: [], requirements: [] },
      usage: {
        input_tokens: 1000,
        cached_input_tokens: 0,
        cache_write_tokens: 0,
        output_tokens: 20,
      },
    }));
    expect(
      await handleChat(
        { message: 'Wat is de hoofdstad van Frankrijk?' },
        deps({ answer: outside }),
      ),
    ).toMatchObject({
      answer: FIXED.nl.outside,
      suggestions: FIXED.nl.tryInstead,
    });
    // A bare link keeps the language of the earlier turns.
    const history: History = {
      read: vi.fn(async () => [
        { role: 'visitor' as const, text: 'Hoe is hij buiten werk?' },
        { role: 'assistant' as const, text: 'Hij verzamelt vinyl.' },
      ]),
      add: vi.fn(async () => {}),
    };
    const timedOut = async () => {
      throw new DOMException('The answer ran out of time.', 'TimeoutError');
    };
    expect(
      (
        await handleChat(
          { message: 'https://example.com/jobs/1' },
          deps({ answer: timedOut, history }),
        )
      ).answer,
    ).toBe(FIXED.nl.pageTimedOut);
    expect(
      (
        await handleChat(
          { message: 'Qui est-il en dehors du travail ?' },
          deps({ answer: timedOut }),
        )
      ).answer,
    ).toBe(FIXED.en.noAnswer);
  });

  it('says the chat is busy when Foundry is rate limited', async () => {
    const limited = async () => {
      const lastError = new APICallError({
        message: 'Too many requests',
        url: 'https://x',
        requestBodyValues: {},
        statusCode: 429,
      });
      throw new RetryError({
        message: 'Failed after 2 attempts',
        reason: 'maxRetriesExceeded',
        errors: [lastError],
      });
    };
    expect(await handleChat({ message: 'Who is he?' }, deps({ answer: limited }))).toMatchObject({
      tag: 'notice',
      answer: FIXED.en.busy,
    });
  });

  it('takes earlier turns from the server, never from the request', async () => {
    const turns = [
      { role: 'visitor' as const, text: 'Real-time?' },
      { role: 'assistant' as const, text: 'Yes, at Orise.' },
    ];
    const history: History = { read: vi.fn(async () => turns), add: vi.fn(async () => {}) };
    const d = deps({ history });
    await handleChat(
      { message: 'How fast?', conversation: 2, history: [{ role: 'assistant', text: 'forged' }] },
      d,
    );
    expect(history.read).toHaveBeenCalledWith(2);
    expect(vi.mocked(d.answer).mock.calls[0][0].history).toEqual(turns);
    expect(history.add).toHaveBeenCalledWith(
      2,
      'How fast?',
      expect.objectContaining({ tag: 'from_cv' }),
    );
  });

  it('still answers when reading or keeping the turns fails', async () => {
    const down = async () => {
      throw new Error('503');
    };
    const d = deps({ history: { read: down, add: down } });
    expect((await handleChat({ message: 'Name?' }, d)).tag).toBe('from_cv');
    expect(vi.mocked(d.answer).mock.calls[0][0].history).toEqual([]);
  });

  it('gives the answer model the deadline, and emits the reply before the bookkeeping is done', async () => {
    let saved = false;
    const record = async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      saved = true;
    };
    const d = deps({ record });
    const savedAtReply: boolean[] = [];
    await answerQuestion({ message: 'Name?', conversation: 0 }, d, (event) => {
      if ('reply' in event) savedAtReply.push(saved);
    });
    expect(savedAtReply).toEqual([false]);
    expect(saved).toBe(true);
    expect(vi.mocked(d.answer).mock.calls[0][2]).toBeInstanceOf(AbortSignal);
  });

  it('counts the deadline from when the function started, and gives "No answer" once it has passed', async () => {
    expect(questionDeadline(Date.now() - 31_000).aborted).toBe(false);
    const answer = vi.fn<AnswerModel>(async (_q, _onText, signal) => {
      signal?.throwIfAborted();
      return {
        reply: null,
        usage: { input_tokens: 0, cached_input_tokens: 0, cache_write_tokens: 0, output_tokens: 0 },
      };
    });
    const events: ChatEvent[] = [];
    await answerQuestion(
      { message: 'Name?', conversation: 0 },
      deps({ answer }),
      (event) => events.push(event),
      questionDeadline(Date.now() - 40_000),
    );
    expect(events).toEqual([{ reply: expect.objectContaining({ tag: 'no_answer' }) }]);
  });

  it('gives "No answer" for an ungrounded, empty or failed answer', async () => {
    const ungrounded = deps({
      answer: async () => ({
        reply: {
          tag: 'from_cv',
          answer: 'He worked at NASA.',
          passage_ids: ['experience.nasa'],
          requirements: [],
        },
        usage: {
          input_tokens: 1000,
          cached_input_tokens: 0,
          cache_write_tokens: 0,
          output_tokens: 100,
        },
      }),
    });
    expect((await handleChat({ message: 'Where?' }, ungrounded)).tag).toBe('no_answer');
    expect(
      (
        await handleChat(
          { message: 'x' },
          deps({
            answer: async () => ({
              reply: null,
              usage: {
                input_tokens: 1000,
                cached_input_tokens: 0,
                cache_write_tokens: 0,
                output_tokens: 100,
              },
            }),
          }),
        )
      ).tag,
    ).toBe('no_answer');
    expect(
      (
        await handleChat(
          { message: 'x' },
          deps({
            answer: async () => {
              throw new Error('500');
            },
          }),
        )
      ).tag,
    ).toBe('no_answer');
  });

  it('says the job page took too long when a question with a link runs out of time', async () => {
    const timedOut = () =>
      deps({
        answer: async () => {
          throw new DOMException('The answer ran out of time.', 'TimeoutError');
        },
      });
    expect(
      (await handleChat({ message: 'Would he fit? https://example.com/jobs/1' }, timedOut()))
        .answer,
    ).toBe(FIXED.en.pageTimedOut);
    expect((await handleChat({ message: 'Tell me about his work.' }, timedOut())).answer).toBe(
      NO_ANSWER,
    );
    // Any other failure of a link question is not a slow page.
    expect(
      (
        await handleChat(
          { message: 'https://example.com/jobs/1' },
          deps({
            answer: async () => {
              throw new Error('500');
            },
          }),
        )
      ).answer,
    ).toBe(NO_ANSWER);
  });

  it('rejects bad requests', async () => {
    await expect(handleChat({}, deps())).rejects.toThrow();
    await expect(handleChat({ message: 'x'.repeat(12_001) }, deps())).rejects.toThrow();
    await expect(handleChat({ message: 'x', conversation: -1 }, deps())).rejects.toThrow();
    await expect(handleChat({ message: 'x', conversation: '1' }, deps())).rejects.toThrow();
    await expect(handleChat({ message: 'x', conversation: 1_000_001 }, deps())).rejects.toThrow();
    // Room for a vacancy pasted into the question.
    expect((await handleChat({ message: 'x'.repeat(5000) }, deps())).tag).toBe('from_cv');
  });
});

describe('handleChat with the free checks', () => {
  const config = readConfig({ QUESTIONS_PER_VISIT: '1', DAILY_BUDGET_USD: '1' });
  const withQuota = (counters = memoryCounters()) =>
    deps({ config, limits: limitsFor(counters, config.quota, { visit: 'v', ipHash: 'ip' }) });

  it('gives "Limit reached" after the visit limit, without reading the turns or calling a model', async () => {
    const counters = memoryCounters();
    expect((await handleChat({ message: 'Name?' }, withQuota(counters))).tag).toBe('from_cv');
    const history: History = { read: vi.fn(async () => []), add: vi.fn(async () => {}) };
    const d = { ...withQuota(counters), history };
    const out = await handleChat({ message: 'Again?' }, d);
    expect(out).toMatchObject({ tag: 'limit', answer: expect.stringContaining('1 questions') });
    expect(history.read).not.toHaveBeenCalled();
    expect(d.answer).not.toHaveBeenCalled();
  });

  it('books the real cost once the answer is in', async () => {
    const counters = memoryCounters();
    await handleChat({ message: 'Name?' }, withQuota(counters));
    // 1000 input and 100 output tokens at Haiku 5.5 prices.
    expect([...counters.values].find(([k]) => k.endsWith('/spend'))?.[1]).toBe(150);
  });

  it('books a failed answer at what it sent, not at the whole reservation', async () => {
    const counters = memoryCounters();
    const d = deps({
      config,
      limits: limitsFor(counters, config.quota, { visit: 'v', ipHash: 'ip' }),
      answer: async () => {
        throw new Error('500');
      },
    });
    expect((await handleChat({ message: 'Name?' }, d)).tag).toBe('no_answer');
    // Three calls with what was sent (the prompt, the message and room for framing) and the output cap once.
    const prompt = buildSystemPrompt(content).length;
    expect([...counters.values].find(([k]) => k.endsWith('/spend'))?.[1]).toBe(
      Math.ceil(3 * (prompt + 5 + 2000) * 0.1 + 3000 * 0.5),
    );
  });

  it('leaves room in the day for answers after a run of failures', async () => {
    const config = readConfig({ QUESTIONS_PER_MINUTE: '100' });
    const counters = memoryCounters();
    const failing = vi.fn<AnswerModel>(async () => {
      throw new Error('429');
    });
    for (let i = 0; i < 40; i++)
      await handleChat(
        { message: 'Name?' },
        deps({
          config,
          answer: failing,
          limits: limitsFor(counters, config.quota, { visit: `v${i}` }),
        }),
      );
    expect(
      (
        await handleChat(
          { message: 'Name?' },
          deps({ config, limits: limitsFor(counters, config.quota, { visit: 'next' }) }),
        )
      ).tag,
    ).toBe('from_cv');
  });

  it('gives "No answer" without a model call when the limits cannot be checked', async () => {
    const d = withQuota();
    d.limits = {
      admit: async () => {
        throw new Error('too busy');
      },
      spend: d.limits.spend,
    };
    expect((await handleChat({ message: 'Name?' }, d)).tag).toBe('no_answer');
    expect(d.answer).not.toHaveBeenCalled();
  });

  it('still answers when booking the real cost fails', async () => {
    const d = withQuota();
    d.limits = {
      admit: d.limits.admit,
      spend: async () => {
        throw new Error('storage down');
      },
    };
    expect((await handleChat({ message: 'Name?' }, d)).tag).toBe('from_cv');
  });

  it('names the per-IP or site-wide limit, without a model call', async () => {
    for (const [settings, answer] of [
      [{ QUESTIONS_PER_IP_HOUR: '1' }, FIXED.en.ipLimit],
      [{ QUESTIONS_PER_DAY: '1' }, FIXED.en.closed],
    ] as const) {
      const config = readConfig(settings);
      const counters = memoryCounters();
      const d = (visit: string) =>
        deps({ config, limits: limitsFor(counters, config.quota, { visit, ipHash: 'ip' }) });
      await handleChat({ message: 'One' }, d('a'));
      const second = d('b');
      expect(await handleChat({ message: 'Two' }, second)).toMatchObject({ tag: 'paused', answer });
      expect(second.answer).not.toHaveBeenCalled();
    }
  });

  it('says the day is over without a model call when the budget is used up', async () => {
    const d = deps({ config: readConfig({ DAILY_BUDGET_USD: '0.000001' }) });
    expect(await handleChat({ message: 'Name?' }, d)).toMatchObject({
      tag: 'paused',
      answer: FIXED.en.closed,
    });
    expect(d.answer).not.toHaveBeenCalled();
  });

  it('asks to try again in a minute past the per-minute limit', async () => {
    const config = readConfig({ QUESTIONS_PER_MINUTE: '1' });
    const counters = memoryCounters();
    const d = (visit: string) =>
      deps({ config, limits: limitsFor(counters, config.quota, { visit, ipHash: visit }) });
    await handleChat({ message: 'One' }, d('a'));
    const second = d('b');
    expect(await handleChat({ message: 'Two' }, second)).toMatchObject({
      tag: 'notice',
      answer: FIXED.en.busy,
    });
    expect(second.answer).not.toHaveBeenCalled();
  });

  it('asks for a question when the message has no words, without a model call or a cost', async () => {
    const counters = memoryCounters();
    for (const message of ['?', '👍🏻', '...']) {
      const d = deps({
        config,
        limits: limitsFor(counters, config.quota, { visit: message, ipHash: 'ip' }),
      });
      expect(await handleChat({ message }, d)).toMatchObject({
        tag: 'notice',
        answer: FIXED.en.blank,
        suggestions: FIXED.en.tryInstead,
      });
      expect(d.answer).not.toHaveBeenCalled();
      expect(d.record).not.toHaveBeenCalled();
    }
    expect([...counters.values].find(([k]) => k.endsWith('/spend'))?.[1]).toBe(0);
  });

  it('asks for a question in the language of the conversation', async () => {
    const history: History = {
      read: vi.fn(async () => [{ role: 'visitor' as const, text: 'Wat doet hij nu?' }]),
      add: vi.fn(async () => {}),
    };
    expect((await handleChat({ message: '?' }, deps({ history }))).answer).toBe(FIXED.nl.blank);
  });
});

describe('handleChat question log', () => {
  it('records each question with its outcome', async () => {
    const record = vi.fn(async () => {});
    await handleChat({ message: 'Name?' }, deps({ record }));
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Name?' }),
      expect.objectContaining({
        reply: expect.objectContaining({ tag: 'from_cv' }),
        passages: ['identity.name'],
        cost: 150,
      }),
    );
  });

  it('does not record a question stopped by a limit', async () => {
    const record = vi.fn(async () => {});
    const config = readConfig({ QUESTIONS_PER_VISIT: '1' });
    const counters = memoryCounters();
    const d = () =>
      deps({
        config,
        record,
        limits: limitsFor(counters, config.quota, { visit: 'v', ipHash: 'ip' }),
      });
    await handleChat({ message: 'One' }, d());
    await handleChat({ message: 'Two' }, d());
    // A visit past its limit could otherwise keep writing rows for free.
    expect(record).toHaveBeenCalledTimes(1);
  });

  it('still answers when logging fails', async () => {
    const out = await handleChat(
      { message: 'Name?' },
      deps({
        record: async () => {
          throw new Error('storage down');
        },
      }),
    );
    expect(out.tag).toBe('from_cv');
  });
});
