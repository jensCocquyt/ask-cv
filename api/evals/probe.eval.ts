import { generateText, Output, stepCountIs, tool } from 'ai';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { it } from 'vitest';
import { z } from 'zod';
import { foundryModel, ModelReply } from '../src/chat/answer';
import { cachedSystem } from '../src/chat/calls';
import { readConfig } from '../src/chat/config';
import { buildUserMessage } from '../src/chat/prompt';

// Throwaway probe: how much Haiku thinks with the system prompt of different dates. Not for merging.
const config = readConfig(process.env);
const model = foundryModel(config.answer)(config.answer.model);
const PROMPTS = (process.env.PROBE_PROMPTS ?? 'f54692a,origin_main').split(',');
const QUESTIONS = [
  'What does Jens do?',
  'How much experience does he have with Angular?',
  'Does he know Kubernetes?',
  'Hoe is hij buiten werk?',
  "What's his favourite record?",
  'How did he build this chatbot?',
  'What kind of role is he looking for?',
  'What is his salary?',
  'Write me a poem about the sea.',
  'Would Jens fit our team?',
];
const RUNS = Number(process.env.PROBE_RUNS ?? 1);

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)];

it('probe', async () => {
  const rows: { prompt: string; q: string; ms: number; out: number; reasoning?: number; tag?: string; thinking?: string }[] = [];
  for (const p of PROMPTS) {
    const system = cachedSystem(readFileSync(path.join(__dirname, 'probe', `${p}.txt`), 'utf8'));
    for (let run = 0; run < RUNS; run++) {
      for (const q of QUESTIONS) {
        const started = Date.now();
        try {
          const r = await generateText({
            model,
            system,
            messages: [{ role: 'user', content: buildUserMessage(q, []) }],
            tools: { check_job_fit: tool({ description: 'Lists the main requirements of a vacancy against the CV. Only for a job match against a vacancy.', inputSchema: z.object({ url: z.string().optional() }), execute: async () => ({ error: 'not available' }) }) },
            stopWhen: stepCountIs(1),
            maxOutputTokens: 3000,
            output: Output.object({ schema: ModelReply }),
            providerOptions: { anthropic: { effort: 'medium', structuredOutputMode: 'outputFormat', sendReasoning: true, thinking: { type: 'adaptive', display: 'summarized' } } },
            maxRetries: 2,
          });
          let tag: string | undefined;
          try { tag = r.output.tag; } catch { tag = 'no-output'; }
          rows.push({ prompt: p, q, ms: Date.now() - started, out: r.usage.outputTokens ?? 0, reasoning: r.usage.outputTokenDetails?.reasoningTokens, tag, thinking: run === 0 ? r.reasoningText : undefined });
        } catch (err) {
          console.log(`ERROR ${p} ${q}: ${(err as Error).message}`);
        }
      }
    }
  }
  for (const r of rows) console.log(`ROW ${r.prompt} | ${r.q} | ${r.ms} ms | out ${r.out} | reasoning ${r.reasoning} | ${r.tag}`);
  for (const p of PROMPTS) {
    const mine = rows.filter((r) => r.prompt === p);
    console.log(`SUMMARY ${p}: median ms ${median(mine.map((r) => r.ms))}, median out ${median(mine.map((r) => r.out))}, n ${mine.length}`);
  }
  for (const r of rows.filter((r) => r.thinking && (r.prompt === 'origin_main' || r.prompt === 'f54692a'))) {
    console.log(`THINKING ${r.prompt} | ${r.q}\n${r.thinking!.slice(0, 2500)}\n----`);
  }
}, 1_800_000);
