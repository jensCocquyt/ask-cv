import { createAnthropic } from '@ai-sdk/anthropic';
import { Output, stepCountIs, streamText, type LanguageModel } from 'ai';
import { addUsage, cachedSystem, tokens, type Usage } from './calls';
import type { ChatConfig } from './config';
import type { CompiledContent } from './content';
import { answerFeed, ModelReply, type PartialReply } from './ground';
import { foundryToken } from './identity';
import { jobFitCheck, type FitRequirement, type JobFitCheck } from './jobfit';
import { cachedJobText } from './jobpage';
import { jobFitTool, type ReadJobPage } from './jobtool';
import { buildSystemPrompt, buildUserMessage } from './prompt';
import type { Question } from './types';

// The answer model: one streamed Haiku call that may call check_job_fit (jobtool.ts) before it writes the reply.


export interface Answer {
  /** Null for a refusal. */
  reply: ModelReply | null;
  /** Every model call of the question, the job-fit check included. */
  usage: Usage;
  /** The requirements from check_job_fit, when the model called it and it worked. */
  fit?: FitRequirement[];
  /** Why check_job_fit failed, when it did. The model then wrote the list itself. */
  fitError?: string;
  /** Why the job page couldn't be read, when it couldn't. */
  pageError?: string;
  timing?: Timing;
}

/** A failed answer, with how long the model took to start, if it started (null when it didn't). */
export type TimedError = Error & { firstOutputMs?: number | null };

/** Where an answer's time went, for the log. */
export interface Timing {
  /** Per model step: until its first output (thinking included), so a slow or retried call shows here. */
  model_first_ms: (number | null)[];
  model_step_ms: number[];
  /** check_job_fit: the job page and the fit check. */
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

/**
 * Calls the answer model. Any failure other than a refusal throws.
 * onText gets the answer text piece by piece while the model writes it. The reply at the end is what counts.
 * The signal ends the call, retries included.
 */
export type AnswerModel = (question: Question, onText?: (text: string) => void, signal?: AbortSignal) => Promise<Answer>;

/** Claude in Microsoft Foundry, through its Anthropic endpoint. */
export function foundryModel(config: ChatConfig['answer'], fetchFn?: typeof fetch) {
  const { apiKey, resource, baseURL } = config;
  if (!(resource || baseURL)) {
    throw new Error('The answer model is not configured: set ANTHROPIC_FOUNDRY_RESOURCE (or _BASE_URL).');
  }
  // Foundry's base URL is given without the API version, a /v1 at the end is not doubled.
  const url = (baseURL ?? `https://${resource}.services.ai.azure.com/anthropic/`).replace(/\/?(v1\/?)?$/, '/v1');
  // Without a key: the managed identity, which needs the "Azure AI User" role on the Foundry resource.
  const auth = apiKey ? { apiKey } : { authToken: foundryToken() };
  return createAnthropic({ ...auth, baseURL: url, fetch: fetchFn });
}

/** Claude Haiku in Microsoft Foundry, with the check_job_fit tool. */
export function foundryAnswerModel(config: ChatConfig['answer'], content: CompiledContent, fetchFn?: typeof fetch): AnswerModel {
  const model = foundryModel(config, fetchFn)(config.model);
  return answerModel(model, config, content, jobFitCheck(model, config, content), cachedJobText());
}

/** Both steps of an answer, the job page and the fit check included. Inside the question's deadline (handle.ts). */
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
    // streamText keeps API errors in the stream: kept here and thrown, so a failed call isn't a quiet "No output".
    let failure: unknown;
    const timeout = AbortSignal.timeout(ANSWER_MS);
    const started = Date.now();
    // Until the model's first output, thinking included: logged for a failed answer too (see TimedError).
    let firstOutputMs: number | undefined;
    const result = streamText({
      model,
      system,
      messages: [{ role: 'user', content: prompt }],
      tools: { check_job_fit: jobFit.tool },
      // The tool can run in the first step only; the second step writes the reply, a job match, at its own effort. The tool
      // stays defined there: Anthropic rejects the first step's thinking block when the tools list changes between steps.
      prepareStep: ({ stepNumber }) => (stepNumber > 0 ? { toolChoice: 'none' as const, providerOptions: options(config.jobFitEffort) } : undefined),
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
      // However the SDK reports it, a call that ran out of time says so, and the chat shows its own copy for it.
      // Only this call's own limit or the question's deadline: a visitor who left is not a timeout.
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

/**
 * Passes the answer text on while the model writes it. Each step of a job match writes the reply from the start,
 * so a shorter answer than the last one means a new step. Should a step write text and then call the tool, its text
 * stays shown and the next step's isn't added to it: the final reply replaces it when the question ends.
 */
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
