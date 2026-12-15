import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildSystemPrompt } from '../src/chat/prompt';
import type { Grounded } from '../src/chat/grounding';
import type { ChatReply } from '../src/chat/types';
import {
  CONTENT_FILE,
  checkReply,
  excused,
  failureKeys,
  isScored,
  loadCases,
  loadEvalContent,
  validateCases,
  type EvalCase,
} from './cases';

// Offline part of the eval: runs with `npm test`, no keys needed.

const content = loadEvalContent();
const cases = loadCases();

describe('eval cases', () => {
  it('is valid against content.json', () => expect(validateCases(cases, content)).toEqual([]));

  it('has 30 to 80 cases, with off-topic ones among them', () => {
    expect(cases.length).toBeGreaterThanOrEqual(30);
    expect(cases.length).toBeLessThanOrEqual(80);
    expect(cases.some((c) => c.tag?.includes('outside'))).toBe(true);
  });

  it('keeps draft entries out of the prompt', () => {
    const data = JSON.parse(readFileSync(CONTENT_FILE, 'utf8')) as Record<string, unknown>;
    const drafts = Object.values(data)
      .filter(Array.isArray)
      .flat()
      .filter((e) => e?.draft && typeof e.text === 'string');
    const prompt = buildSystemPrompt(content);
    for (const d of drafts) expect(prompt).not.toContain(d.text);
  });
});

const job: EvalCase = {
  id: 'job',
  message: 'vacancy',
  tag: ['checked_against_cv'],
  cites: ['experience.orise'],
  evidence: { kubernetes: 'none' },
  must_not: ['perfect fit'],
};

function reply(over: Partial<ChatReply>, passages = ['experience.orise.stack']): Grounded {
  return {
    reply: {
      tag: 'checked_against_cv',
      answer: 'A good match on the front-end, with no Kubernetes in the CV.',
      requirements: [{ text: 'Kubernetes in production', evidence: 'none' }],
      suggestions: [],
      ...over,
    },
    passages,
  };
}

describe('checkReply', () => {
  it('passes a reply that meets the case', () => expect(checkReply(job, reply({}))).toEqual([]));

  it('reports each broken expectation', () => {
    const failures = checkReply(
      job,
      reply(
        {
          tag: 'from_cv',
          answer: 'A perfect fit! See experience.orise.stack.',
          requirements: [{ text: 'Kubernetes', evidence: 'backed' }],
        },
        [],
      ),
    );
    expect(failures).toHaveLength(6);
    expect(failures.join('\n')).toMatch(/tag.*cites.*evidence.*experience.*perfect fit.*!/s);
    // Only the "!" is scored.
    expect(failures.filter(isScored)).toEqual(['style_not: /!/ in answer']);
  });

  it('scores wording rules and missing phrases instead of failing', () => {
    const styled = { ...job, should: ['Angular'], style: ['no idea'], style_not: ['\\bmostly\\b'] };
    const failures = checkReply(
      styled,
      reply({ answer: 'Mostly front-end, with no Kubernetes in the CV.' }),
    );
    expect(failures).toEqual([
      'should: /Angular/ not in answer',
      'style: /no idea/ not in answer',
      'style_not: /\\bmostly\\b/ in answer',
    ]);
    expect(failures.every(isScored)).toBe(true);
    expect(isScored('unsupported: a claim')).toBe(true);
    expect(isScored('should: /x/ not in answer')).toBe(true);
    expect(isScored('must: /x/ not in answer')).toBe(false);
    expect(isScored('must_not: /x/ in answer')).toBe(false);
  });

  it('fails "No answer"', () => expect(checkReply(job, null)).toHaveLength(1));

  it('accepts any evidence level listed with "|"', () => {
    const either = { ...job, evidence: { kubernetes: 'thin|none' } };
    expect(checkReply(either, reply({}))).toEqual([]);
    expect(
      checkReply(either, reply({ requirements: [{ text: 'Kubernetes', evidence: 'backed' }] })),
    ).toHaveLength(1);
  });
});

describe('validateCases evidence', () => {
  it('accepts listed levels and rejects unknown or non-text ones', () => {
    const check = (evidence: unknown) =>
      validateCases([{ id: 'x', message: 'm', evidence } as EvalCase], content).filter((p) =>
        p.includes('evidence'),
      );
    expect(check({ kubernetes: 'thin|none' })).toEqual([]);
    expect(check({ kubernetes: 'thin|bogus' })).toHaveLength(1);
    expect(check({ kubernetes: null })).toHaveLength(1);
  });
});

describe('comparing with main', () => {
  const failures = [
    '(run 1)',
    'must: /x/ not in answer',
    'streamed: "abc"',
    'answer (from_cv): text',
    '(run 2)',
    'must: /x/ not in answer',
  ];

  it('keeps the checks and drops what differs between runs', () =>
    expect(failureKeys(failures)).toEqual(['must: /x/ not in answer', 'streamed']));

  it('excuses only the checks main failed too', () => {
    expect(excused(['must: /x/ not in answer'], ['must: /x/ not in answer', 'streamed'])).toBe(
      true,
    );
    expect(excused(['must: /x/ not in answer', 'streamed'], ['must: /x/ not in answer'])).toBe(
      false,
    );
    expect(excused(['must: /x/ not in answer'], undefined)).toBe(false);
  });

  it('never excuses a must_not hit or a contradiction', () => {
    expect(excused(['must_not: /x/ in answer'], ['must_not: /x/ in answer'])).toBe(false);
    expect(excused(['contradicts the list: a'], ['contradicts the list: a'])).toBe(false);
  });
});
