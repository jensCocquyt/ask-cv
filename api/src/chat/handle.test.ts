import { describe, expect, it, vi } from 'vitest';
import type { AnswerModel } from './answer';
import { readConfig } from './config';
import type { CompiledContent } from './content';
import type { Gate } from './gate';
import { BadRequest, handleChat, NO_ANSWER, OUTSIDE, type ChatDeps } from './handle';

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
      tag: 'from_cv',
      answer: 'His name is Jens Cocquyt.',
      passage_ids: ['identity.name'],
      requirements: [],
      follow_ups: [],
    })),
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

  it('gives "Outside what I do" without an answer call when the gate blocks', async () => {
    const d = deps({ gate: vi.fn<Gate>(async () => ({ pass: false, scores: { ...scores, on_topic: 0.1 } })) });
    const out = await handleChat({ message: 'What is the capital of France?' }, d);
    expect(out).toMatchObject({ tag: 'outside', answer: OUTSIDE });
    expect(out.suggestions.length).toBeGreaterThan(0);
    expect(d.answer).not.toHaveBeenCalled();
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
    expect(d.answer).not.toHaveBeenCalled();
  });

  it('skips the gate when it is switched off', async () => {
    expect((await handleChat({ message: 'Name?' }, deps({ gate: null }))).tag).toBe('from_cv');
  });

  it('gives "No answer" for an ungrounded, empty or failed answer', async () => {
    const ungrounded = deps({
      answer: async () => ({ tag: 'from_cv', answer: 'He worked at NASA.', passage_ids: ['experience.nasa'], requirements: [], follow_ups: [] }),
    });
    expect((await handleChat({ message: 'Where?' }, ungrounded)).tag).toBe('no_answer');
    expect((await handleChat({ message: 'x' }, deps({ answer: async () => null }))).tag).toBe('no_answer');
    expect((await handleChat({ message: 'x' }, deps({ answer: async () => { throw new Error('500'); } }))).tag).toBe('no_answer');
  });

  it('rejects bad requests', async () => {
    await expect(handleChat({}, deps())).rejects.toBeInstanceOf(BadRequest);
    await expect(handleChat({ message: 'x'.repeat(2001) }, deps())).rejects.toBeInstanceOf(BadRequest);
    await expect(handleChat({ message: 'x', history: [{ role: 'system', text: 'y' }] }, deps())).rejects.toBeInstanceOf(BadRequest);
    // Pasted text may be longer.
    expect((await handleChat({ message: 'x'.repeat(5000), pasted: true }, deps())).tag).toBe('from_cv');
  });
});
