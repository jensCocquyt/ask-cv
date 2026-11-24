import { describe, expect, it } from 'vitest';
import { questionRow } from './questions';

const question = { message: 'Has he built anything real-time?', pasted: false, history: [{ role: 'visitor' as const, text: 'Hi' }] };
const reply = {
  tag: 'from_cv' as const,
  answer: 'Yes, at Orise.',
  citations: [{ n: 1, passageId: 'experience.orise', location: 'Experience · Orise', text: '...' }],
  requirements: [],
  suggestions: [],
};
const scores = { on_topic: 0.9, follow_up: 0, mixed: 0, abuse: 0, manipulation: 0 };

describe('questionRow', () => {
  it('keeps the question, reply, gate result and cost under the UTC day', () => {
    const row = questionRow('visit-1', question, { reply, cost: 150, gate: { pass: true, scores } }, new Date('2026-11-23T23:30:00Z'));
    expect(row).toMatchObject({
      partitionKey: '2026-11-23',
      visit: 'visit-1',
      message: question.message,
      pasted: false,
      historyTurns: 1,
      tag: 'from_cv',
      answer: 'Yes, at Orise.',
      passages: 'experience.orise',
      gatePass: true,
      cost: 150,
      limit: '',
    });
    expect(JSON.parse(row.gateScores)).toEqual(scores);
    expect(row.rowKey.startsWith('2026-11-23T23:30:00.000Z-')).toBe(true);
  });

  it('marks an unknown cost and a missing gate', () => {
    const row = questionRow('v', question, { reply: { ...reply, tag: 'no_answer', citations: [] } });
    expect(row).toMatchObject({ cost: -1, gatePass: null, gateScores: '', passages: '' });
  });

  it('clips text to what a Table storage property holds', () => {
    expect(questionRow('v', { ...question, message: 'x'.repeat(40_000) }, { reply }).message).toHaveLength(30_000);
  });

  it('keeps the requirements valid JSON under the limit', () => {
    const requirements = Array.from({ length: 200 }, () => ({ text: 'y'.repeat(1000), evidence: 'thin' as const, citations: [] }));
    const json = questionRow('v', question, { reply: { ...reply, tag: 'job_match', requirements } }).requirements;
    expect(json.length).toBeLessThanOrEqual(30_000);
    expect(JSON.parse(json)[0].text).toHaveLength(500);
  });
});
