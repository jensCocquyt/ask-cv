import { createAnthropic } from '@ai-sdk/anthropic';
import { Output, stepCountIs, streamText, type LanguageModel } from 'ai';
import { addUsage, cachedSystem, tokens, type Usage } from './calls';
import type { ChatConfig } from './config';
import type { CompiledContent } from './content';
import { answerFeed, ModelReply, type PartialReply } from './ground';
import { foundryToken } from './identity';
import { jobFitCheck, type FitRequirement, type JobFitCheck } from './jobfit';
import { cachedJobText } from './jobpage';
import { jobFitTool, PASTED_DUTCH, pastedDutch, type ReadJobPage } from './jobtool';
import { buildSystemPrompt, buildUserMessage } from './prompt';
import type { Question } from './types';

// One streamed call that may call check_job_fit before it writes the reply.

export interface Answer {
  /** Null for a refusal. */
  reply: ModelReply | null;
  usage: Usage;
  fit?: FitRequirement[];
  /** Set when check_job_fit failed; the model then wrote the list itself. */
  fitError?: string;
  pageError?: string;
  timing?: Timing;
}

/** Keeps how long the model took to start, null when it didn't. */
export type TimedError = Error & { firstOutputMs?: number | null };

interface Timing {
  /** Per step, until its first output (thinking included). */
  model_first_ms: (number | null)[];
  model_step_ms: number[];
  tool_ms: number;
}

type StepPerformance = { timeToFirstOutputMs: number | undefined; stepTimeMs: number; toolExecutionMs: Readonly<Record<string, number>> };

function timing(steps: { performance: StepPerformance }[]): Timing {
  return {
    model_first_ms: steps.map((s) => s.performance.timeToFirstOutputMs ?? null),
    model_step_ms: steps.map((s) => s.performance.stepTimeMs),
    tool_ms: steps.reduce((ms, s) => ms + Object.values(s.performance.toolExecutionMs).reduce((a, b) => a + b, 0), 0),
  };
}

/** Any failure other than a refusal throws. The signal ends the call, retries included. */
export type AnswerModel = (question: Question, onText?: (text: string) => void, signal?: AbortSignal) => Promise<Answer>;

export function foundryModel(config: ChatConfig['answer'], fetchFn?: typeof fetch) {
  const { apiKey, resource, baseURL } = config;
  if (!(resource || baseURL)) {
    throw new Error('The answer model is not configured: set ANTHROPIC_FOUNDRY_RESOURCE (or _BASE_URL).');
  }
  // Foundry's base URL has no API version; a trailing /v1 is not doubled.
  const url = (baseURL ?? `https://${resource}.services.ai.azure.com/anthropic/`).replace(/\/?(v1\/?)?$/, '/v1');
  // Without a key: the managed identity, which needs the "Azure AI User" role on the Foundry resource.
  const auth = apiKey ? { apiKey } : { authToken: foundryToken() };
  return createAnthropic({ ...auth, baseURL: url, fetch: fetchFn });
}

export function foundryAnswerModel(config: ChatConfig['answer'], content: CompiledContent, fetchFn?: typeof fetch): AnswerModel {
  const model = foundryModel(config, fetchFn)(config.model);
  return answerModel(model, config, content, jobFitCheck(model, config, content), cachedJobText());
}

const ANSWER_MS = 40_000;

export function answerModel(
  model: LanguageModel,
  config: ChatConfig['answer'],
  content: CompiledContent,
  checkFit: JobFitCheck,
  readJobPage: ReadJobPage,
): AnswerModel {
  const system = cachedSystem(buildSystemPrompt(content));

  return async (question, onText, signal) => {
    const prompt = buildUserMessage(question.message, question.history);
    const jobFit = jobFitTool(question, prompt, checkFit, readJobPage);
    // The English tool result still pulls a Dutch job match to English, so the answer step gets it as an instruction too.
    const answerSystem = pastedDutch(question.message) ? [system, { role: 'system' as const, content: PASTED_DUTCH }] : system;
    // streamText keeps API errors in the stream: thrown here, so a failed call isn't a quiet "No output".
    let failure: unknown;
    const timeout = AbortSignal.timeout(ANSWER_MS);
    const started = Date.now();
    let firstOutputMs: number | undefined;
    const result = streamText({
      model,
      system,
      messages: [{ role: 'user', content: prompt }],
      tools: { check_job_fit: jobFit.tool },
      // The tool runs in the first step only, but stays defined: Anthropic rejects the thinking block when the tools change between steps.
      prepareStep: ({ stepNumber }) => (stepNumber > 0 ? { toolChoice: 'none' as const, instructions: answerSystem, providerOptions: options(config.jobFitEffort) } : undefined),
      stopWhen: stepCountIs(2),
      maxOutputTokens: config.maxTokens,
      output: Output.object({ schema: ModelReply }),
      providerOptions: options(config.effort),
      maxRetries: 1,
      abortSignal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      onError: ({ error }) => void (failure = error),
      onChunk: () => void (firstOutputMs ??= Date.now() - started),
    });
    try {
      await streamSteps(result.partialOutputStream, content, onText);
      if (failure) throw failure;
      const [finish, total, checked, steps] = await Promise.all([result.finishReason, result.totalUsage, jobFit.run.checked, result.steps]);
      const usage = checked ? addUsage(tokens(total), checked.usage) : tokens(total);
      const fit = checked?.requirements ?? undefined;
      const done = { usage, fit, fitError: checked?.error, pageError: jobFit.run.pageError, timing: timing(steps) };
      if (finish === 'content-filter') return { reply: null, ...done };
      return { reply: await result.output, ...done };
    } catch (err) {
      // A visitor who left is not a timeout.
      const ranOut = timeout.aborted || (signal?.reason as Error | undefined)?.name === 'TimeoutError';
      const error = ranOut ? new DOMException('The answer ran out of time.', 'TimeoutError') : err;
      if (error instanceof Error) (error as TimedError).firstOutputMs = firstOutputMs ?? null;
      throw error;
    }
  };
}

function options(effort: ChatConfig['answer']['effort']) {
  return { anthropic: { effort, structuredOutputMode: 'outputFormat' as const } };
}

/** Each step writes the reply from the start, so a shorter answer than the last one means a new step. */
async function streamSteps(partials: AsyncIterable<PartialReply>, content: CompiledContent, onText?: (text: string) => void) {
  let shown = false;
  function show(text: string) {
    shown = true;
    onText?.(text);
  }
  let feed = onText && answerFeed(content, show);
  let last = -1;
  for await (const partial of partials) {
    const length = typeof partial.answer === 'string' ? partial.answer.length : -1;
    if (onText && length < last) feed = shown ? undefined : answerFeed(content, show);
    last = length;
    feed?.(partial);
  }
}
