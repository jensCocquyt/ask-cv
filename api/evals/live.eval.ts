import AnthropicFoundry from '@anthropic-ai/foundry-sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { foundryAnswerModel, groundReply } from '../src/chat/answer';
import { readConfig } from '../src/chat/config';
import { decisionGate } from '../src/chat/gate';
import { renderPassage } from '../src/chat/prompt';
import { parseRequest } from '../src/chat/handle';
import { recentTurns } from '../src/chat/history';
import type { ChatReply } from '../src/chat/types';
import { checkGate, checkReply, loadCases, loadEvalContent, needsAnswer, type EvalCase } from './cases';

// Live part of the eval: `npm --prefix api run eval`. Calls the real gate and answer model in Foundry.
// Settings come from the environment, else from api/local.settings.json. A model that isn't configured is skipped.

function settings(): Record<string, string | undefined> {
  const file = path.resolve(__dirname, '../local.settings.json');
  const local = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')).Values ?? {}) : {};
  return { ...local, ...process.env };
}

const env = settings();
const config = readConfig(env);
const content = loadEvalContent();
const gate = config.gate.endpoint && config.gate.apiKey ? decisionGate(config.gate) : null;
const answer = config.answer.apiKey ? foundryAnswerModel(config.answer, content) : null;

// Foundry allows 50,000 input tokens a minute and a call is about 4,500, so the calls are spaced out.
const GAP_MS = Number(env.EVAL_CALL_GAP_MS ?? 8000);
let nextCall = 0;
// Set by a 429: every call waiting for its turn waits out the pause too.
let pausedUntil = 0;

/** Waits for this call's turn. A call whose turn falls inside a pause takes a new turn after it. */
async function turn() {
  do {
    const wait = Math.max(0, nextCall - Date.now());
    nextCall = Date.now() + wait + GAP_MS;
    await new Promise((resolve) => setTimeout(resolve, wait));
  } while (Date.now() < pausedUntil);
}

/** Runs a model call in its turn. A 429 means the minute's tokens are spent: wait a minute and try again, twice at most. */
async function call<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    await turn();
    try {
      return await fn();
    } catch (err) {
      if ((err as { status?: number }).status !== 429 || attempt === 2) throw err;
      pausedUntil = Date.now() + 60_000;
      nextCall = Math.max(nextCall, pausedUntil);
    }
  }
}

const Judgement = z.object({ unsupported_claims: z.array(z.string()) });

const JUDGE_RULES = `You check an answer from an assistant on Jens Cocquyt's CV site against the only content it may use.
List every claim in the answer about Jens (his work, skills, dates, opinions, plans, personal life, rates, availability)
that the content does not state. Also list any guess about how Jens would approach, think about or decide something,
unless an opinion passage says it. Saying the CV doesn't cover something, declining, or offering to pass a question to Jens
is not a claim. In a job match, an overall verdict that follows from the requirements it lists ("he matches part of this role")
is not a claim either, and neither is what the answer says about the assistant itself (it is "Ask Jens", an AI
about Jens). Return an empty list when the answer is fully supported.`;

const judgeClient = answer
  ? new AnthropicFoundry({ apiKey: config.answer.apiKey, resource: config.answer.resource, baseURL: config.answer.baseURL, timeout: 60_000 })
  : null;
// The same passages the answer model sees, company names included.
const passages = content.passages.map(renderPassage).join('\n');

/** Claims in the answer the content doesn't support, according to the judge model. */
async function judge(c: EvalCase, reply: ChatReply): Promise<string[]> {
  const response = await call(() =>
    judgeClient!.messages.parse({
      model: env.EVAL_JUDGE_MODEL || config.answer.model,
      max_tokens: 1000,
      system: `${JUDGE_RULES}\n\n<content>\n${passages}\n</content>`,
      messages: [{ role: 'user', content: `<question>${c.message}</question>\n<answer>${reply.answer}</answer>` }],
      output_config: { format: zodOutputFormat(Judgement) },
    }),
  );
  if (!response.parsed_output) return ['judge: no verdict'];
  return response.parsed_output.unsupported_claims.map((claim) => `unsupported: ${claim}`);
}

async function run(c: EvalCase): Promise<string[]> {
  const question = { message: parseRequest({ message: c.message }, config.limits).message, history: recentTurns(c.history ?? [], config.limits) };
  const failures: string[] = [];

  if (gate) {
    // A gate that is down is one failure, and the answer is still checked.
    try {
      const { pass, scores } = await gate(question);
      // Every case's scores, so the thresholds can be set from the whole test set.
      console.log(`gate ${c.id}: ${pass ? 'pass' : 'block'} ${Object.entries(scores).map(([k, v]) => `${k}=${v.toFixed(3)}`).join(' ')}`);
      const verdict = checkGate(c, pass);
      if (verdict.length) failures.push(...verdict, `scores: ${JSON.stringify(scores)}`);
    } catch (err) {
      failures.push(`gate: ${(err as Error).message}`);
    }
  }
  if (answer && needsAnswer(c)) {
    let streamed = '';
    let started = 0;
    let firstText = 0;
    const { reply: raw } = await call(() => {
      streamed = '';
      started = Date.now();
      firstText = 0;
      return answer(question, (text) => {
        firstText ||= Date.now();
        streamed += text;
      });
    });
    // First-word and total time of the answer model alone, so efforts can be compared.
    console.log(`timing ${c.id}: first=${firstText ? firstText - started : '-'} total=${Date.now() - started}`);
    const grounded = raw && groundReply(raw, content);
    const reply = grounded?.reply;
    failures.push(...checkReply(c, grounded));
    // The panel shows the text while it is written: it has to be the answer, and nothing when the reply isn't usable.
    if (streamed !== (reply ? raw!.answer : '')) failures.push(`streamed: ${JSON.stringify(streamed)}`);
    if (reply) failures.push(...(await judge(c, reply)));
    if (failures.length && reply) failures.push(`answer (${reply.tag}): ${reply.answer}`);
  }
  return failures;
}

describe.skipIf(!gate && !answer)('eval (live models)', () => {
  if (!gate) console.warn('Gate not configured (DECISION_ENDPOINT, DECISION_API_KEY): gate checks skipped.');
  if (!answer) console.warn('Answer model not configured (ANTHROPIC_FOUNDRY_*): answer checks skipped.');

  for (const c of loadCases()) {
    it.concurrent(c.id, async () => expect(await run(c)).toEqual([]));
  }
});

it.skipIf(gate || answer)('needs Foundry settings', () => {
  throw new Error('Set the Foundry keys in the environment or api/local.settings.json (see README).');
});
