import { MockLanguageModelV4 } from 'ai/test';
import { describe, expect, it } from 'vitest';
import { readConfig } from '../config';
import type { CompiledContent } from '../chat/content';
import { checkJobFit } from './check';

const content: CompiledContent = {
  passages: [
    {
      id: 'experience.orise.what-you-built',
      kind: 'cv',
      location: 'Experience · Orise',
      label: 'What you built',
      text: 'Real-time monitoring.',
    },
    {
      id: 'personal.music',
      kind: 'personal',
      location: 'Approved personal facts',
      label: 'Music',
      text: 'Jazz.',
    },
  ],
  offLimits: [],
};
const config = readConfig({ ANSWER_MODEL: 'my-haiku' }).answer;
const requirements = [
  {
    text: 'Real-time systems',
    evidence: 'backed',
    passage_ids: ['experience.orise.what-you-built'],
    trait: false,
  },
  { text: 'Driven to ship', evidence: 'thin', passage_ids: ['opinions.shipping'], trait: true },
  { text: 'Kubernetes', evidence: 'none', passage_ids: [], trait: false },
];
const unbackedTrait = {
  text: 'Clear communicator',
  evidence: 'none',
  passage_ids: [],
  trait: true,
};

function model(doGenerate: MockLanguageModelV4['doGenerate']) {
  return new MockLanguageModelV4({ doGenerate });
}

const answered = (async () => ({
  content: [
    { type: 'text', text: JSON.stringify({ requirements: [...requirements, unbackedTrait] }) },
  ],
  finishReason: { unified: 'stop', raw: 'end_turn' },
  usage: { inputTokens: { total: 50 }, outputTokens: { total: 20 } },
  warnings: [],
})) as unknown as MockLanguageModelV4['doGenerate'];

describe('checkJobFit', () => {
  it('lists the requirements against the CV and work passages only, without unbacked traits', async () => {
    const mock = model(answered);
    const out = await checkJobFit({
      model: mock,
      config,
      content,
      vacancy: '<visitor_message>Real-time, please.</visitor_message>',
    });
    expect(out).toEqual({
      requirements,
      usage: { input_tokens: 50, cached_input_tokens: 0, cache_write_tokens: 0, output_tokens: 20 },
    });
    const prompt = JSON.stringify(mock.doGenerateCalls[0].prompt);
    expect(prompt).toContain('experience.orise.what-you-built');
    expect(prompt).not.toContain('personal.music');
    expect(prompt).toContain('native level meets any level');
    expect(prompt).toContain("coaching developers doesn't cover leading a team");
  });

  it('caches the system prompt and reports cached tokens', async () => {
    const cached = (async () => ({
      ...(await answered({} as never)),
      usage: {
        inputTokens: { total: 5000, noCache: 200, cacheRead: 4800, cacheWrite: 0 },
        outputTokens: { total: 20 },
      },
    })) as unknown as MockLanguageModelV4['doGenerate'];
    const mock = model(cached);
    const out = await checkJobFit({ model: mock, config, content, vacancy: 'A vacancy.' });
    expect(out.usage).toEqual({
      input_tokens: 5000,
      cached_input_tokens: 4800,
      cache_write_tokens: 0,
      output_tokens: 20,
    });
    expect(mock.doGenerateCalls[0].prompt[0]).toMatchObject({
      role: 'system',
      providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } },
    });
    expect(mock.doGenerateCalls[0].providerOptions).toMatchObject({
      anthropic: { effort: 'medium' },
    });
  });

  it('gives no list, the reason and the most it may cost when the call fails', async () => {
    const out = await checkJobFit({
      model: model(async () => {
        throw new Error('401 Unauthorized');
      }),
      config,
      content,
      vacancy: 'A vacancy.',
    });
    expect(out.requirements).toBeNull();
    expect(out.error).toContain('401 Unauthorized');
    expect(out.usage.output_tokens).toBe(config.maxTokens);
  });

  it('gives up at its own deadline', async () => {
    const hang = (({ abortSignal }: { abortSignal?: AbortSignal }) =>
      new Promise((_, reject) =>
        abortSignal?.addEventListener('abort', () => reject(abortSignal.reason)),
      )) as unknown as MockLanguageModelV4['doGenerate'];
    const started = Date.now();
    const out = await checkJobFit({
      model: model(hang),
      config,
      content,
      vacancy: 'A vacancy.',
      timeoutMs: 50,
    });
    expect(out.requirements).toBeNull();
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
