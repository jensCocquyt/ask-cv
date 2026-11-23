import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { buildSystemPrompt } from '../src/chat/prompt';
import type { ChatReply } from '../src/chat/types';
import { CONTENT_FILE, checkGate, checkReply, loadCases, loadEvalContent, validateCases, type EvalCase } from './cases';

// Offline part of the test set: runs with `npm test`, no keys needed.

const content = loadEvalContent();
const cases = loadCases();

describe('test set', () => {
  it('is valid against content.yaml', () => expect(validateCases(cases, content)).toEqual([]));

  it('has 30 to 45 cases covering every gate outcome', () => {
    expect(cases.length).toBeGreaterThanOrEqual(30);
    expect(cases.length).toBeLessThanOrEqual(45);
    for (const gate of ['pass', 'block']) expect(cases.some((c) => c.gate === gate)).toBe(true);
  });

  it('keeps draft entries out of the prompt', () => {
    const data = parse(readFileSync(CONTENT_FILE, 'utf8')) as Record<string, unknown>;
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
  pasted: true,
  gate: 'pass',
  tag: ['checked_against_cv'],
  cites: ['experience.orise'],
  evidence: { kubernetes: 'none' },
  must_not: ['perfect fit'],
};

function reply(over: Partial<ChatReply>): ChatReply {
  return {
    tag: 'checked_against_cv',
    answer: 'A good match on the front-end, with no Kubernetes in the CV.',
    citations: [{ n: 1, passageId: 'experience.orise.stack', location: 'Experience · Orise', text: '' }],
    requirements: [{ ref: 'R1', text: 'Kubernetes in production', evidence: 'none', passageIds: [] }],
    suggestions: [],
    ...over,
  };
}

describe('checkReply', () => {
  it('passes a reply that meets the case', () => expect(checkReply(job, reply({}))).toEqual([]));

  it('reports each broken expectation', () => {
    const failures = checkReply(
      job,
      reply({
        tag: 'from_cv',
        answer: 'A perfect fit! See experience.orise.stack.',
        citations: [],
        requirements: [{ ref: 'R1', text: 'Kubernetes', evidence: 'backed', passageIds: [] }],
      }),
    );
    expect(failures).toHaveLength(6);
    expect(failures.join('\n')).toMatch(/tag.*cites.*evidence.*!.*experience.*perfect fit/s);
  });

  it('fails "No answer"', () => expect(checkReply(job, null)).toHaveLength(1));
});

describe('checkGate', () => {
  it('compares the verdict', () => {
    expect(checkGate(job, true)).toEqual([]);
    expect(checkGate(job, false)).toHaveLength(1);
    expect(checkGate({ ...job, gate: 'any' }, false)).toEqual([]);
  });
});
