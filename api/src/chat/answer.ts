import { Output, smoothStream, stepCountIs, streamText, type LanguageModel } from 'ai';
import type { ChatConfig } from '../config';
import type { FitRequirement } from '../jobfit/check';
import { readJobPage as readJobPageCached, type ReadJobPage } from '../jobfit/page';
import { jobFitTool } from '../jobfit/tool';
import type { CompiledContent } from './content';
import { textFeed, ModelReply, type PartialReply } from './grounding';
import { cachedSystem } from './model';
import { buildUserMessage } from './prompt';
import type { Emit, Question } from './types';
import { addUsage, tokens, type Usage } from './usage';

// One streamed model call that may call check_job_fit before it writes the reply.

export interface StreamAnswerInput {
  model: LanguageModel;
  config: ChatConfig['answer'];
  content: CompiledContent;
  systemPrompt: string;
  question: Question;
  /** Gets the answer text as it is written. */
  emit?: Emit;
  /** Ends the call, retries included. */
  signal?: AbortSignal;
  readJobPage?: ReadJobPage;
}

export interface ModelResult {
  /** Null for a refusal. */
  reply: ModelReply | null;
  usage: Usage;
  fit?: FitRequirement[];
  /** Set when check_job_fit failed; the model then wrote the list itself. */
  fitError?: string;
  pageError?: string;
  timing?: Timing;
}

interface Timing {
  /** Until the first answer text went out. */
  first_text_ms?: number;
  /** Per step, until its first output (thinking included). */
  model_first_ms: (number | null)[];
  model_step_ms: number[];
  tool_ms: number;
}

const ANSWER_MS = 40_000;

// onChunk also sees start, abort and error chunks.
const OUTPUT_CHUNKS = new Set(['text-delta', 'reasoning-delta', 'tool-input-start', 'tool-call']);

/** A refusal gives a null reply; any other failure throws. */
export async function streamAnswer(input: StreamAnswerInput): Promise<ModelResult> {
  const { model, config, content, systemPrompt, question, emit, signal } = input;
  const prompt = buildUserMessage(question.message, question.history);
  const readJobPage = input.readJobPage ?? readJobPageCached;
  const jobFit = jobFitTool({ question, prompt, model, config, content, readJobPage });

  const timeout = AbortSignal.timeout(ANSWER_MS);
  const started = Date.now();
  let firstOutputMs: number | undefined;
  // streamText keeps API errors in the stream; thrown below, so a failed call isn't a quiet "No output".
  let failure: unknown;

  const result = streamText({
    model,
    system: cachedSystem(systemPrompt),
    messages: [{ role: 'user', content: prompt }],
    tools: { check_job_fit: jobFit.tool },
    // The tool runs in the first step only, but stays defined: Anthropic rejects the thinking block when the tools change between steps.
    prepareStep: ({ stepNumber }) =>
      stepNumber > 0
        ? { toolChoice: 'none' as const, providerOptions: options(config.jobFitEffort) }
        : undefined,
    stopWhen: stepCountIs(2),
    maxOutputTokens: config.maxTokens,
    output: Output.object({ schema: ModelReply }),
    providerOptions: options(config.effort),
    maxRetries: 1,
    abortSignal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    // Haiku writes faster than anyone reads: word by word reads as typing.
    experimental_transform: smoothStream({ delayInMs: 15 }),
    onError({ error }) {
      failure = error;
    },
    onChunk({ chunk }) {
      if (OUTPUT_CHUNKS.has(chunk.type)) firstOutputMs ??= Date.now() - started;
    },
  });

  try {
    const firstTextMs = await sendText(result.partialOutputStream, content, started, emit);
    if (failure) throw failure;

    const [finishReason, total, check, steps] = await Promise.all([
      result.finishReason,
      result.totalUsage,
      jobFit.check(),
      result.steps,
    ]);
    const checked = check?.checked;
    const reply = finishReason === 'content-filter' ? null : await result.output;

    return {
      reply,
      usage: checked ? addUsage(tokens(total), checked.usage) : tokens(total),
      fit: checked?.requirements ?? undefined,
      fitError: checked?.error,
      pageError: check?.pageError,
      timing: { first_text_ms: firstTextMs, ...timing(steps) },
    };
  } catch (err) {
    throw timeoutWithProgress(err, timeout, signal, firstOutputMs);
  }
}

function options(effort: ChatConfig['answer']['effort']) {
  return { anthropic: { effort, structuredOutputMode: 'outputFormat' as const } };
}

/**
 * Each step writes the reply from the start, so an answer shorter than the last one means a new step.
 * Returns when the first text went out (ms after `started`).
 */
async function sendText(
  partials: AsyncIterable<PartialReply>,
  content: CompiledContent,
  started: number,
  emit?: Emit,
): Promise<number | undefined> {
  let feed: ((part: PartialReply) => string) | undefined = textFeed(content);
  let firstTextMs: number | undefined;
  let lastLength = -1;
  for await (const partial of partials) {
    const length = typeof partial.answer === 'string' ? partial.answer.length : -1;
    // A second step after text was shown would show the answer twice.
    if (length < lastLength) feed = firstTextMs === undefined ? textFeed(content) : undefined;
    lastLength = length;
    const text = feed?.(partial);
    if (!text) continue;
    firstTextMs ??= Date.now() - started;
    emit?.({ text });
  }
  return firstTextMs;
}

/** A timeout says how far the model got. A visitor who left is not a timeout. */
function timeoutWithProgress(
  err: unknown,
  timeout: AbortSignal,
  signal: AbortSignal | undefined,
  firstOutputMs: number | undefined,
) {
  const ranOut = timeout.aborted || (signal?.reason as Error | undefined)?.name === 'TimeoutError';
  if (!ranOut) return err;

  const progress =
    firstOutputMs === undefined ? 'no output' : `first output after ${firstOutputMs} ms`;
  return new DOMException(`The answer ran out of time (${progress}).`, 'TimeoutError');
}

type StepPerformance = {
  timeToFirstOutputMs: number | undefined;
  stepTimeMs: number;
  toolExecutionMs: Readonly<Record<string, number>>;
};

function timing(steps: { performance: StepPerformance }[]): Timing {
  return {
    model_first_ms: steps.map((s) => s.performance.timeToFirstOutputMs ?? null),
    model_step_ms: steps.map((s) => s.performance.stepTimeMs),
    tool_ms: steps.reduce(
      (ms, s) => ms + Object.values(s.performance.toolExecutionMs).reduce((a, b) => a + b, 0),
      0,
    ),
  };
}
