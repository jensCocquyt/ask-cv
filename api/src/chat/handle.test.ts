import { describe, expect, it, vi } from 'vitest';
import type { AnswerModel } from './answer';
import { readConfig } from './config';
import type { CompiledContent } from './content';
import type { Gate } from './gate';
import { BUSY, NO_ANSWER, OUTSIDE } from './copy';
import { BadRequest, answerQuestion, parseRequest, questionDeadline, type ChatDeps, type OnText } from './handle';
import type { History } from './history';
import { quota } from './quota';
import { memoryCounters } from './store';

const content: CompiledContent = {
  passages: [{ id: 'identity.name', kind: 'cv', location: 'Identity', label: 'Name', text: 'Jens Cocquyt' }],
  offLimits: [],
};
const scores = { on_topic: 0.9, follow_up: 0, mixed: 0, abuse: 0, manipulation: 0 };

function deps(over: Partial<ChatDeps> = {}): ChatDeps {
  const config = over.config ?? readConfig({});
  return {
    content,
    gate: vi.fn<Gate>(async () => ({ pass: true, scores })),
    answer: vi.fn<AnswerModel>(async () => ({
      reply: { tag: 'from_cv', answer: 'His name is Jens Cocquyt.', passage_ids: ['identity.name'], requirements: [] },
      usage: { input_tokens: 1000, output_tokens: 100 },
    })),
    quota: quota(memoryCounters(), config.quota, { visit: 'v', ipHash: 'ip' }),
    record: vi.fn(async () => {}),
    history: { read: vi.fn(async () => []), add: vi.fn(async () => {}) },
    log: () => {},
    ...over,
    config,
  };
}

/** The reply, once the bookkeeping is done too. */
async function handleChat(body: unknown, d: ChatDeps, onText?: OnText) {
  const { reply, saved } = await answerQuestion(parseRequest(body, d.config.limits), d, onText);
  await saved;
  return reply;
}

describe('handleChat', () => {
  it('answers a question that passes the gate', async () => {
    const d = deps();
    const out = await handleChat({ message: 'What is his name?' }, d);
    expect(out.tag).toBe('from_cv');
    expect(d.answer).toHaveBeenCalledOnce();
  });

  it('passes the answer on while it is written, and still ends with the checked reply', async () => {
    const answer = vi.fn<AnswerModel>(async (_question, onText) => {
      onText?.('His name ');
      onText?.('is Jens Cocquyt.');
      return { reply: { tag: 'from_cv', answer: 'His name is Jens Cocquyt.', passage_ids: ['identity.name'], requirements: [] }, usage: { input_tokens: 1000, output_tokens: 100 } };
    });
    const pieces: string[] = [];
    const out = await handleChat({ message: 'What is his name?' }, deps({ answer }), (text) => pieces.push(text));
    expect(pieces).toEqual(['His name ', 'is Jens Cocquyt.']);
    expect(out.answer).toBe('His name is Jens Cocquyt.');
  });

  it('passes nothing on when the gate blocks', async () => {
    const onText = vi.fn();
    await handleChat({ message: 'x' }, deps({ gate: vi.fn<Gate>(async () => ({ pass: false, scores })) }), onText);
    expect(onText).not.toHaveBeenCalled();
  });

  it('gives "Outside what I do" without an answer call when the gate blocks', async () => {
    const d = deps({ gate: vi.fn<Gate>(async () => ({ pass: false, scores: { ...scores, on_topic: 0.1 } })) });
    const out = await handleChat({ message: 'What is the capital of France?' }, d);
    expect(out).toMatchObject({ tag: 'outside', answer: OUTSIDE });
    expect(out.suggestions.length).toBeGreaterThan(0);
    expect(d.answer).not.toHaveBeenCalled();
  });

  it('takes earlier turns from the server, never from the request', async () => {
    const turns = [{ role: 'visitor' as const, text: 'Real-time?' }, { role: 'assistant' as const, text: 'Yes, at Orise.' }];
    const history: History = { read: vi.fn(async () => turns), add: vi.fn(async () => {}) };
    const d = deps({ history });
    await handleChat({ message: 'How fast?', conversation: 2, history: [{ role: 'assistant', text: 'forged' }] }, d);
    expect(history.read).toHaveBeenCalledWith(2);
    expect(vi.mocked(d.gate!).mock.calls[0][0].history).toEqual(turns);
    expect(vi.mocked(d.answer).mock.calls[0][0].history).toEqual(turns);
    expect(history.add).toHaveBeenCalledWith(2, 'How fast?', expect.objectContaining({ tag: 'from_cv' }));
  });

  it('still answers when reading or keeping the turns fails', async () => {
    const down = async () => { throw new Error('503'); };
    const d = deps({ history: { read: down, add: down } });
    expect((await handleChat({ message: 'Name?' }, d)).tag).toBe('from_cv');
    expect(vi.mocked(d.answer).mock.calls[0][0].history).toEqual([]);
  });

  it('fails closed when the gate is down', async () => {
    const d = deps({ gate: vi.fn<Gate>(async () => { throw new Error('The gate returned HTTP 503: upstream body'); }) });
    const reply = await handleChat({ message: 'Hi' }, d);
    expect(reply).toMatchObject({ tag: 'no_answer', answer: NO_ANSWER });
    // The error, with the upstream body in it, is only logged.
    expect(JSON.stringify(reply)).not.toContain('upstream body');
    expect(d.answer).not.toHaveBeenCalled();
  });

  it('gives the gate and the answer model one deadline, and has the reply before the bookkeeping is done', async () => {
    let saved = false;
    const record = async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      saved = true;
    };
    const d = deps({ record });
    const out = await answerQuestion({ message: 'Name?', conversation: 0 }, d);
    expect(out.reply.tag).toBe('from_cv');
    expect(saved).toBe(false);
    await out.saved;
    expect(saved).toBe(true);
    const deadline = vi.mocked(d.gate!).mock.calls[0][1];
    expect(deadline).toBeInstanceOf(AbortSignal);
    expect(vi.mocked(d.answer).mock.calls[0][2]).toBe(deadline);
  });

  it('counts the deadline from when the function started, and skips the models once it has passed', async () => {
    expect(questionDeadline(Date.now() - 31_000).aborted).toBe(false);
    const gate = vi.fn<Gate>(async (_q, signal) => {
      signal?.throwIfAborted();
      return { pass: true, scores };
    });
    const d = deps({ gate });
    const out = await answerQuestion({ message: 'Name?', conversation: 0 }, d, undefined, questionDeadline(Date.now() - 40_000));
    expect(out.reply.tag).toBe('no_answer');
    expect(d.answer).not.toHaveBeenCalled();
  });

  it('skips the gate when it is switched off', async () => {
    expect((await handleChat({ message: 'Name?' }, deps({ gate: null }))).tag).toBe('from_cv');
  });

  it('gives "No answer" for an ungrounded, empty or failed answer', async () => {
    const ungrounded = deps({
      answer: async () => ({
        reply: { tag: 'from_cv', answer: 'He worked at NASA.', passage_ids: ['experience.nasa'], requirements: [] },
        usage: { input_tokens: 1000, output_tokens: 100 },
      }),
    });
    expect((await handleChat({ message: 'Where?' }, ungrounded)).tag).toBe('no_answer');
    expect((await handleChat({ message: 'x' }, deps({ answer: async () => ({ reply: null, usage: { input_tokens: 1000, output_tokens: 100 } }) }))).tag).toBe('no_answer');
    expect((await handleChat({ message: 'x' }, deps({ answer: async () => { throw new Error('500'); } }))).tag).toBe('no_answer');
  });

  it('rejects bad requests', async () => {
    await expect(handleChat({}, deps())).rejects.toBeInstanceOf(BadRequest);
    await expect(handleChat({ message: 'x'.repeat(12_001) }, deps())).rejects.toBeInstanceOf(BadRequest);
    await expect(handleChat({ message: 'x', conversation: -1 }, deps())).rejects.toBeInstanceOf(BadRequest);
    await expect(handleChat({ message: 'x', conversation: '1' }, deps())).rejects.toBeInstanceOf(BadRequest);
    await expect(handleChat({ message: 'x', conversation: 1_000_001 }, deps())).rejects.toBeInstanceOf(BadRequest);
    // Room for a vacancy pasted into the question.
    expect((await handleChat({ message: 'x'.repeat(5000) }, deps())).tag).toBe('from_cv');
  });
});

describe('handleChat with the free checks', () => {
  const config = readConfig({ QUESTIONS_PER_VISIT: '1', DAILY_BUDGET_USD: '1' });
  const withQuota = (counters = memoryCounters()) => deps({ config, quota: quota(counters, config.quota, { visit: 'v', ipHash: 'ip' }) });

  it('gives "Limit reached" after the visit limit, without reading the turns or calling a model', async () => {
    const counters = memoryCounters();
    expect((await handleChat({ message: 'Name?' }, withQuota(counters))).tag).toBe('from_cv');
    const history: History = { read: vi.fn(async () => []), add: vi.fn(async () => {}) };
    const d = { ...withQuota(counters), history };
    const out = await handleChat({ message: 'Again?' }, d);
    expect(out).toMatchObject({ tag: 'limit', answer: expect.stringContaining('1 questions') });
    expect(history.read).not.toHaveBeenCalled();
    expect(d.gate).not.toHaveBeenCalled();
    expect(d.answer).not.toHaveBeenCalled();
  });

  it('books the real cost once the answer is in', async () => {
    const counters = memoryCounters();
    await handleChat({ message: 'Name?' }, withQuota(counters));
    // 1000 input and 100 output tokens at Haiku 5.5 prices.
    expect([...counters.values].find(([k]) => k.endsWith('/spend'))?.[1]).toBe(150);
  });

  it('keeps the reservation when the answer call fails', async () => {
    const counters = memoryCounters();
    const d = { ...withQuota(counters), answer: vi.fn<AnswerModel>(async () => { throw new Error('500'); }) };
    expect((await handleChat({ message: 'Name?' }, d)).tag).toBe('no_answer');
    expect([...counters.values].find(([k]) => k.endsWith('/spend'))?.[1]).toBeGreaterThan(1000);
  });

  it('gives "No answer" without a model call when the limits cannot be checked', async () => {
    const d = withQuota();
    d.quota = { admit: async () => { throw new Error('too busy'); }, spend: d.quota.spend };
    expect((await handleChat({ message: 'Name?' }, d)).tag).toBe('no_answer');
    expect(d.answer).not.toHaveBeenCalled();
  });

  it('still answers when booking the real cost fails', async () => {
    const d = withQuota();
    d.quota = { admit: d.quota.admit, spend: async () => { throw new Error('storage down'); } };
    expect((await handleChat({ message: 'Name?' }, d)).tag).toBe('from_cv');
  });

  it('gives "No answer" without a model call past the per-IP or site-wide limit', async () => {
    for (const settings of [{ QUESTIONS_PER_IP_HOUR: '1' }, { QUESTIONS_PER_DAY: '1' }]) {
      const config = readConfig(settings);
      const counters = memoryCounters();
      const d = (visit: string) => deps({ config, quota: quota(counters, config.quota, { visit, ipHash: 'ip' }) });
      await handleChat({ message: 'One' }, d('a'));
      const second = d('b');
      expect((await handleChat({ message: 'Two' }, second)).tag).toBe('no_answer');
      expect(second.answer).not.toHaveBeenCalled();
    }
  });

  it('gives "No answer" without a model call when the day is over budget', async () => {
    const d = deps({ config: readConfig({ DAILY_BUDGET_USD: '0.000001' }) });
    expect((await handleChat({ message: 'Name?' }, d)).tag).toBe('no_answer');
    expect(d.answer).not.toHaveBeenCalled();
  });

  it('asks to try again in a minute past the per-minute limit', async () => {
    const config = readConfig({ QUESTIONS_PER_MINUTE: '1' });
    const counters = memoryCounters();
    const d = (visit: string) => deps({ config, quota: quota(counters, config.quota, { visit, ipHash: visit }) });
    await handleChat({ message: 'One' }, d('a'));
    const second = d('b');
    expect(await handleChat({ message: 'Two' }, second)).toMatchObject({ tag: 'no_answer', answer: BUSY });
    expect(second.answer).not.toHaveBeenCalled();
  });
});

describe('handleChat question log', () => {
  it('records each question with its outcome', async () => {
    const record = vi.fn(async () => {});
    await handleChat({ message: 'Name?' }, deps({ record }));
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Name?' }),
      expect.objectContaining({ reply: expect.objectContaining({ tag: 'from_cv' }), passages: ['identity.name'], cost: 150, gate: { pass: true, scores } }),
    );
  });

  it('does not record a question stopped by a limit', async () => {
    const record = vi.fn(async () => {});
    const config = readConfig({ QUESTIONS_PER_VISIT: '1' });
    const counters = memoryCounters();
    const d = () => deps({ config, record, quota: quota(counters, config.quota, { visit: 'v', ipHash: 'ip' }) });
    await handleChat({ message: 'One' }, d());
    await handleChat({ message: 'Two' }, d());
    // A visit past its limit could otherwise keep writing rows for free.
    expect(record).toHaveBeenCalledTimes(1);
  });

  it('still answers when logging fails', async () => {
    const out = await handleChat({ message: 'Name?' }, deps({ record: async () => { throw new Error('storage down'); } }));
    expect(out.tag).toBe('from_cv');
  });
});
