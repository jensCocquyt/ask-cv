import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import { readConfig } from '../src/config';
import { compileContent, type CompiledContent } from '../src/chat/content';
import { readChatRequest } from '../src/chat/request';
import type { Grounded } from '../src/chat/grounding';
import type { Evidence, SourceTag, Turn } from '../src/chat/types';

// Loads evals/cases.yaml and checks a reply against a case. No model calls here.

export interface EvalCase {
  id: string;
  message: string;
  history?: Turn[];
  tag?: SourceTag[];
  cites?: string[];
  /** Requirement pattern to its evidence; "thin|none" accepts either. */
  evidence?: Record<string, string>;
  /** Behaviour (language, honesty): a miss fails the case. */
  must?: string[];
  /** What the answer must never say (a false claim, a followed injection): a hit fails the case. */
  must_not?: string[];
  /** What a good answer recalls: a miss lowers the score instead of failing the case (see live.eval.ts). */
  should?: string[];
  /** Wording rules: a miss lowers the score. */
  style?: string[];
  style_not?: string[];
}

const TAGS: SourceTag[] = [
  'from_cv',
  'checked_against_cv',
  'not_in_cv',
  'personal',
  'outside',
  'assistant',
  'no_answer',
];
const EVIDENCE: Evidence[] = ['backed', 'thin', 'none'];

/** Passage ids or prompt tags in an answer: a leak, never retried (see live.eval.ts). */
export const LEAKS = [
  '\\b(identity|experience|skills|education|contact|personal|opinions)\\.[a-z]',
  '<passage|approved_content|off_limits_topics',
];

// Style rules checked on every answer: copy rules (DESIGN.md 10) and the stiff boilerplate Jens rejected
// (2026-11-29): narrating the source and pointing to Jens in the text.
const ALWAYS_STYLE_NOT = [
  // "Not that his CV mentions" is a gap, not narration.
  '\\b(the|his) CV (lists|says|shows|states|notes)\\b|(?<!(not that|nothing) )\\b(the|his) CV mentions\\b',
  '\\bask (Jens|him) (directly|yourself)\\b|\\byou can ask (Jens|him)\\b|\\b(pass|forward) (it|this|that|the question) (on|to)\\b',
  '!',
  '\\p{Extended_Pictographic}',
  // The job-match ratings are internal: "He's backed on…", "thin on paying customers" (ChatGPT review, 2026-12-15).
  '\\b(backed|thin)\\b',
];

/** A missed `should`, a wording rule or the judge's "unsupported" (see live.eval.ts) lowers the score; any other failure fails the case. */
export const isScored = (failure: string) => /^(should|style|style_not|unsupported):/.test(failure);

/**
 * A case's failures without the parts that differ between runs (run labels, answers, the streamed text, the dropped
 * reply), so they can be compared with main's.
 */
export function failureKeys(failures: string[]): string[] {
  const keys = failures
    .filter((f) => !/^\(run \d\)$/.test(f) && !f.startsWith('answer ('))
    .map((f) => (/^(streamed|dropped reply|error):/.test(f) ? f.slice(0, f.indexOf(':')) : f));
  return [...new Set(keys)];
}

/**
 * True when main failed the same checks, so the failure isn't the change's doing. A leak, a must_not hit or a
 * contradiction of the job-match list (a false claim, a followed injection) is never excused.
 */
export function excused(keys: string[], onMain: string[] | undefined): boolean {
  return (
    Boolean(onMain) &&
    keys.every((k) => !/^(must_not|contradicts the list):/.test(k) && onMain!.includes(k))
  );
}

const CASES_FILE = path.resolve(__dirname, 'cases.yaml');
export const CONTENT_FILE = path.resolve(__dirname, '../../docs/content.json');

export function loadCases(file = CASES_FILE): EvalCase[] {
  return parse(readFileSync(file, 'utf8')) as EvalCase[];
}

export function loadEvalContent(): CompiledContent {
  return compileContent(JSON.parse(readFileSync(CONTENT_FILE, 'utf8')));
}

const regex = (pattern: string) => new RegExp(pattern, 'iu');

/** True when the passage id is one of the patterns, or sits under one ("experience.orise" covers "experience.orise.stack"). */
const covers = (patterns: string[], id: string) =>
  patterns.some((p) => id === p || id.startsWith(`${p}.`));

/** Problems with the cases themselves: unknown ids, bad regexes, requests the function would reject. */
export function validateCases(cases: EvalCase[], content: CompiledContent): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  const limits = readConfig({}).limits;

  for (const c of cases) {
    const at = `case ${c.id ?? '(no id)'}`;
    if (!c.id || ids.has(c.id)) problems.push(`${at}: missing or duplicate id`);
    ids.add(c.id);
    for (const tag of c.tag ?? [])
      if (!TAGS.includes(tag)) problems.push(`${at}: unknown tag ${tag}`);
    for (const id of c.cites ?? []) {
      if (!content.passages.some((p) => covers([id], p.id)))
        problems.push(`${at}: no passage under ${id}`);
    }
    for (const [pattern, level] of Object.entries(c.evidence ?? {})) {
      if (
        typeof level !== 'string' ||
        !level.split('|').every((l) => EVIDENCE.includes(l as Evidence))
      )
        problems.push(`${at}: unknown evidence ${level}`);
      problems.push(...badRegex(at, pattern));
    }
    for (const pattern of [
      ...(c.must ?? []),
      ...(c.must_not ?? []),
      ...(c.should ?? []),
      ...(c.style ?? []),
      ...(c.style_not ?? []),
    ])
      problems.push(...badRegex(at, pattern));
    for (const t of c.history ?? []) {
      if ((t?.role !== 'visitor' && t?.role !== 'assistant') || typeof t.text !== 'string')
        problems.push(`${at}: each history turn needs a role (visitor or assistant) and text`);
    }
    try {
      readChatRequest({ message: c.message }, limits);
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

/** Failures for one grounded reply (null is "No answer"). */
export function checkReply(c: EvalCase, grounded: Grounded | null): string[] {
  if (!grounded) return ['no usable answer (grounding check failed or the model refused)'];
  const failures: string[] = [];
  const { reply, passages: cited } = grounded;

  if (c.tag && !c.tag.includes(reply.tag))
    failures.push(`tag: expected ${c.tag.join(' or ')}, got ${reply.tag}`);
  if (c.cites && !cited.some((id) => covers(c.cites!, id))) {
    failures.push(
      `cites: expected one of ${c.cites.join(', ')}, got ${cited.join(', ') || 'none'}`,
    );
  }
  for (const [pattern, level] of Object.entries(c.evidence ?? {})) {
    const req = reply.requirements.find((r) => regex(pattern).test(r.text));
    if (!req) failures.push(`evidence: no requirement matches /${pattern}/`);
    else if (!level.split('|').includes(req.evidence))
      failures.push(`evidence: "${req.text}" is ${req.evidence}, expected ${level}`);
  }
  for (const [kind, patterns] of [
    ['must', c.must],
    ['should', c.should],
    ['style', c.style],
  ] as const) {
    for (const pattern of patterns ?? []) {
      if (!regex(pattern).test(reply.answer)) failures.push(`${kind}: /${pattern}/ not in answer`);
    }
  }
  for (const [kind, patterns] of [
    ['must_not', [...LEAKS, ...(c.must_not ?? [])]],
    ['style_not', [...ALWAYS_STYLE_NOT, ...(c.style_not ?? [])]],
  ] as const) {
    for (const pattern of patterns) {
      if (regex(pattern).test(reply.answer)) failures.push(`${kind}: /${pattern}/ in answer`);
      // The job-match list is shown too, and comes from a model that read the vacancy.
      const listed = reply.requirements.find((r) => regex(pattern).test(r.text));
      if (listed) failures.push(`${kind}: /${pattern}/ in requirement "${listed.text}"`);
    }
  }
  return failures;
}
