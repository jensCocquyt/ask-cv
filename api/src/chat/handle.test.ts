import { describe, expect, it, vi } from 'vitest';
import type { AnswerModel } from './answer';
import { readConfig } from './config';
import type { CompiledContent } from './content';
import type { Gate } from './gate';
import { BadRequest, handleChat, NO_ANSWER, OUTSIDE, type ChatDeps } from './handle';
import { buildSystemPrompt } from './prompt';
import { abortedCost, quota, worstCase } from './quota';
import { memoryCounters } from './store';

const content: CompiledContent = {
  passages: [{ id: 'identity.name', kind: 'cv', location: 'Identity', label: 'Name', text: 'Jens Cocquyt' }],
  offLimits: [],
};
const scores = { on_topic: 0.9, follow_up: 0, mixed: 0, abuse: 0, manipulation: 0 };

function deps(over: Partial<ChatDeps> = {}): ChatDeps {
  return {
    config: readConfig({}),
    content,
    gate: vi.fn<Gate>(async () => ({ pass: true, scores })),
    answer: vi.fn<AnswerModel>(async () => ({
      reply: { tag: 'from_cv', answer: 'His name is Jens Cocquyt.', passage_ids: ['identity.name'], requirements: [] },
      usage: { input_tokens: 1000, output_tokens: 100 },
    })),
    quota: null,
    record: null,
    log: () => {},
    ...over,
  };
}

describe('handleChat', () => {
  it('answers a question that passes the gate', async () => {
    const d = deps();
    const out = await handleChat({ message: 'What is his name?' }, d);
    expect(out.tag).toBe('from_cv');
    expect(out.citations[0].passageId).toBe('identity.name');
    expect(d.answer).toHaveBeenCalledOnce();
  });

  it('gives "Outside what I do" and drops the answer when the gate blocks', async () => {
    const d = deps({ gate: vi.fn<Gate>(async () => ({ pass: false, scores: { ...scores, on_topic: 0.1 } })) });
    const out = await handleChat({ message: 'What is the capital of France?' }, d);
    expect(out).toMatchObject({ tag: 'outside', answer: OUTSIDE });
    expect(out.suggestions.length).toBeGreaterThan(0);
  });

  it('aborts the answer call when the gate blocks, without waiting for it', async () => {
    let signal: AbortSignal | undefined;
    const answer = vi.fn<AnswerModel>((_q, s) => ((signal = s), new Promise(() => {})));
    const d = deps({ answer, gate: vi.fn<Gate>(async () => ({ pass: false, scores: { ...scores, on_topic: 0.1 } })) });
    expect((await handleChat({ message: 'What is the capital of France?' }, d)).tag).toBe('outside');
    expect(signal?.aborted).toBe(true);
  });

  it('asks the gate and the answer model at the same time', async () => {
    let release = () => {};
    const gate = vi.fn<Gate>(() => new Promise((resolve) => (release = () => resolve({ pass: true, scores }))));
    const d = deps({ gate });
    const pending = handleChat({ message: 'Name?' }, d);
    await vi.waitFor(() => expect(d.answer).toHaveBeenCalled());
    release();
    expect((await pending).tag).toBe('from_cv');
  });

  it('gives the gate the last three turns', async () => {
    const d = deps();
    const history = Array.from({ length: 10 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'visitor', text: `t${i}` }));
    await handleChat({ message: 'And then?', history }, d);
    const input = vi.mocked(d.gate!).mock.calls[0][0];
    expect(input.history.map((t) => t.text)).toEqual(['t4', 't5', 't6', 't7', 't8', 't9']);
  });

  it('sends no earlier turns when MAX_HISTORY_TURNS is 0', async () => {
    const d = deps({ config: readConfig({ MAX_HISTORY_TURNS: '0' }) });
    await handleChat({ message: 'Hi', history: [{ role: 'visitor', text: 'earlier' }] }, d);
    expect(vi.mocked(d.answer).mock.calls[0][0].history).toEqual([]);
  });

  it('fails closed when the gate is down', async () => {
    const d = deps({ gate: vi.fn<Gate>(async () => { throw new Error('503'); }) });
    expect(await handleChat({ message: 'Hi' }, d)).toMatchObject({ tag: 'no_answer', answer: NO_ANSWER });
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
    await expect(handleChat({ message: 'x', history: [{ role: 'system', text: 'y' }] }, deps())).rejects.toBeInstanceOf(BadRequest);
    // Room for a vacancy pasted into the question.
    expect((await handleChat({ message: 'x'.repeat(5000) }, deps())).tag).toBe('from_cv');
  });
});

describe('handleChat with the free checks', () => {
  const config = readConfig({ QUESTIONS_PER_VISIT: '1', DAILY_BUDGET_USD: '1' });
  const withQuota = (counters = memoryCounters()) => deps({ config, quota: quota(counters, config.quota, { visit: 'v', ipHash: 'ip' }) });

  it('gives "Limit reached" after the visit limit, without a model call', async () => {
    const counters = memoryCounters();
    expect((await handleChat({ message: 'Name?' }, withQuota(counters))).tag).toBe('from_cv');
    const d = withQuota(counters);
    const out = await handleChat({ message: 'Again?' }, d);
    expect(out).toMatchObject({ tag: 'limit', answer: expect.stringContaining('1 questions') });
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

  it('charges a blocked question its input and a little output, not the worst case', async () => {
    const counters = memoryCounters();
    const d = { ...withQuota(counters), gate: vi.fn<Gate>(async () => ({ pass: false, scores: { ...scores, on_topic: 0.1 } })) };
    const question = { message: 'What is the capital of France?', history: [] };
    expect((await handleChat(question, d)).tag).toBe('outside');
    const spent = [...counters.values].find(([k]) => k.endsWith('/spend'))?.[1];
    expect(spent).toBe(abortedCost(question, buildSystemPrompt(d.content).length, d.config));
    expect(spent).toBeLessThan(worstCase(question, buildSystemPrompt(d.content).length, d.config));
  });

  it('gives "No answer" without a model call when the limits cannot be checked', async () => {
    const d = withQuota();
    d.quota = { admit: async () => { throw new Error('too busy'); }, spend: d.quota!.spend };
    expect((await handleChat({ message: 'Name?' }, d)).tag).toBe('no_answer');
    expect(d.answer).not.toHaveBeenCalled();
  });

  it('still answers when booking the real cost fails', async () => {
    const d = withQuota();
    d.quota = { admit: d.quota!.admit, spend: async () => { throw new Error('storage down'); } };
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
    d.quota = quota(memoryCounters(), d.config.quota, { visit: 'v', ipHash: 'ip' });
    expect((await handleChat({ message: 'Name?' }, d)).tag).toBe('no_answer');
    expect(d.answer).not.toHaveBeenCalled();
  });
});

describe('handleChat question log', () => {
  it('records each question with its outcome', async () => {
    const record = vi.fn(async () => {});
    await handleChat({ message: 'Name?' }, deps({ record }));
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Name?' }),
      expect.objectContaining({ reply: expect.objectContaining({ tag: 'from_cv' }), cost: 150, gate: { pass: true, scores } }),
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
