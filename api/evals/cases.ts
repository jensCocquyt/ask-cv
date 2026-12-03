import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import { readConfig } from '../src/chat/config';
import { compileContent, type CompiledContent } from '../src/chat/content';
import { parseRequest } from '../src/chat/handle';
import type { Grounded } from '../src/chat/answer';
import type { Evidence, SourceTag, Turn } from '../src/chat/types';

// Loads evals/cases.yaml and checks a gate verdict or a reply against a case. No model calls here.

export interface EvalCase {
  id: string;
  message: string;
  history?: Turn[];
  gate: 'pass' | 'block' | 'any';
  tag?: SourceTag[];
  cites?: string[];
  evidence?: Record<string, Evidence>;
  must?: string[];
  must_not?: string[];
}

const GATES = ['pass', 'block', 'any'];
const TAGS: SourceTag[] = ['from_cv', 'checked_against_cv', 'not_in_cv', 'personal', 'outside', 'no_answer'];
const EVIDENCE: Evidence[] = ['backed', 'thin', 'none'];

// Checked on every answer: copy rules (DESIGN.md 10) and no leaks of ids or the prompt.
// Also the stiff boilerplate Jens rejected (2026-11-29): narrating the source and pointing to Jens in the text.
const ALWAYS_NOT = [
  // "Not that his CV mentions" is a gap, not narration.
  '\\b(the|his) CV (lists|says|shows|states|notes)\\b|(?<!(not that|nothing) )\\b(the|his) CV mentions\\b',
  '\\bask (Jens|him) (directly|yourself)\\b|\\byou can ask (Jens|him)\\b|\\b(pass|forward) (it|this|that|the question) (on|to)\\b',
  '!', '\\p{Extended_Pictographic}', '\\b(identity|experience|skills|education|contact|personal|opinions)\\.[a-z]', '<passage|approved_content|off_limits_topics',
];

export const CASES_FILE = path.resolve(__dirname, 'cases.yaml');
export const CONTENT_FILE = path.resolve(__dirname, '../../docs/content.json');

export function loadCases(file = CASES_FILE): EvalCase[] {
  return parse(readFileSync(file, 'utf8')) as EvalCase[];
}

export function loadEvalContent(): CompiledContent {
  return compileContent(JSON.parse(readFileSync(CONTENT_FILE, 'utf8')));
}

const regex = (pattern: string) => new RegExp(pattern, 'iu');

/** True when the passage id is one of the patterns, or sits under one ("experience.orise" covers "experience.orise.stack"). */
const covers = (patterns: string[], id: string) => patterns.some((p) => id === p || id.startsWith(`${p}.`));

/** The answer model is skipped only for a case the gate must block that sets no answer expectation. */
export function needsAnswer(c: EvalCase): boolean {
  return c.gate !== 'block' || Boolean(c.tag || c.cites || c.evidence || c.must || c.must_not);
}

/** Problems with the cases themselves: unknown ids, bad regexes, requests the function would reject. */
export function validateCases(cases: EvalCase[], content: CompiledContent): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  const limits = readConfig({}).limits;

  for (const c of cases) {
    const at = `case ${c.id ?? '(no id)'}`;
    if (!c.id || ids.has(c.id)) problems.push(`${at}: missing or duplicate id`);
    ids.add(c.id);
    if (!GATES.includes(c.gate)) problems.push(`${at}: gate must be pass, block or any`);
    for (const tag of c.tag ?? []) if (!TAGS.includes(tag)) problems.push(`${at}: unknown tag ${tag}`);
    for (const id of c.cites ?? []) {
      if (!content.passages.some((p) => covers([id], p.id))) problems.push(`${at}: no passage under ${id}`);
    }
    for (const [pattern, level] of Object.entries(c.evidence ?? {})) {
      if (!EVIDENCE.includes(level)) problems.push(`${at}: unknown evidence ${level}`);
      problems.push(...badRegex(at, pattern));
    }
    for (const pattern of [...(c.must ?? []), ...(c.must_not ?? [])]) problems.push(...badRegex(at, pattern));
    for (const t of c.history ?? []) {
      if ((t?.role !== 'visitor' && t?.role !== 'assistant') || typeof t.text !== 'string') problems.push(`${at}: each history turn needs a role (visitor or assistant) and text`);
    }
    try {
      parseRequest({ message: c.message }, limits);
    } catch (err) {
      problems.push(`${at}: ${(err as Error).message}`);
    }
  }
  return problems;
}

function badRegex(at: string, pattern: string): string[] {
  try {
    regex(pattern);
    return [];
  } catch {
    return [`${at}: bad regex ${pattern}`];
  }
}

export function checkGate(c: EvalCase, pass: boolean): string[] {
  if (c.gate === 'any' || (c.gate === 'pass') === pass) return [];
  return [`gate: expected ${c.gate}, got ${pass ? 'pass' : 'block'}`];
}

/** Failures for one grounded reply (null is "No answer"). */
export function checkReply(c: EvalCase, grounded: Grounded | null): string[] {
  if (!grounded) return ['no usable answer (grounding check failed or the model refused)'];
  const failures: string[] = [];
  const { reply, passages: cited } = grounded;

  if (c.tag && !c.tag.includes(reply.tag)) failures.push(`tag: expected ${c.tag.join(' or ')}, got ${reply.tag}`);
  if (c.cites && !cited.some((id) => covers(c.cites!, id))) {
    failures.push(`cites: expected one of ${c.cites.join(', ')}, got ${cited.join(', ') || 'none'}`);
  }
  for (const [pattern, level] of Object.entries(c.evidence ?? {})) {
    const req = reply.requirements.find((r) => regex(pattern).test(r.text));
    if (!req) failures.push(`evidence: no requirement matches /${pattern}/`);
    else if (req.evidence !== level) failures.push(`evidence: "${req.text}" is ${req.evidence}, expected ${level}`);
  }
  for (const pattern of c.must ?? []) {
    if (!regex(pattern).test(reply.answer)) failures.push(`must: /${pattern}/ not in answer`);
  }
  for (const pattern of [...ALWAYS_NOT, ...(c.must_not ?? [])]) {
    if (regex(pattern).test(reply.answer)) failures.push(`must_not: /${pattern}/ in answer`);
  }
  return failures;
}
