import { createAnthropic } from '@ai-sdk/anthropic';
import { Output, stepCountIs, streamText, tool, type LanguageModel } from 'ai';
import { z } from 'zod';
import { cachedSystem, tokens, type Usage } from './calls';
import type { ChatConfig } from './config';
import type { CompiledContent } from './content';
import { OUTSIDE, TRY_INSTEAD } from './copy';
import { foundryToken } from './identity';
import { jobFitCheck, type FitRequirement, type JobFitCheck } from './jobfit';
import { cachedJobText, type JobPage } from './jobpage';
import { LINK, isLinkMessage } from './links';
import { buildSystemPrompt, buildUserMessage, escapeTags } from './prompt';
import type { ChatReply, Question } from './types';

export type { Usage } from './calls';

// The structured reply the answer model must return. The model writes the fields in this order.
export const ModelReply = z.object({
  tag: z.enum(['from_cv', 'checked_against_cv', 'not_in_cv', 'personal', 'outside', 'assistant']),
  // Before the answer, so a "From the CV" or "Personal" answer's passages are checked before any of it is shown (see answerFeed).
  passage_ids: z.array(z.string()),
  answer: z.string(),
  requirements: z.array(
    z.object({
      text: z.string(),
      evidence: z.enum(['backed', 'thin', 'none']),
      passage_ids: z.array(z.string()),
    }),
  ),
});
export type ModelReply = z.infer<typeof ModelReply>;

/** The reply while the model writes it, as the AI SDK reads it from the unfinished JSON. */
export type PartialReply = { tag?: unknown; passage_ids?: unknown; answer?: unknown };

export interface Answer {
  /** Null for a refusal. */
  reply: ModelReply | null;
  /** Every model call of the question, the job-fit check included. */
  usage: Usage;
  /** The requirements from check_job_fit, when the model called it and it worked. */
  fit?: FitRequirement[];
  /** Why check_job_fit failed, when it did. The model then wrote the list itself. */
  fitError?: string;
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

/** What check_job_fit gives the model. */
type ToolResult = { requirements: FitRequirement[]; note?: string } | { error: string };

/** Reads a job page the visitor linked to. */
export type ReadJobPage = (url: string, signal?: AbortSignal) => Promise<JobPage>;

const PAGE_ERRORS: Record<Exclude<JobPage, { ok: true }>['reason'], string> = {
  blocked_site: "That site doesn't let the assistant read its job pages.",
  not_allowed: 'Only a public https link can be read.',
  unreadable: "The page couldn't be read, or it holds no job description.",
};

export function answerModel(
  model: LanguageModel,
  config: ChatConfig['answer'],
  content: CompiledContent,
  checkFit: JobFitCheck,
  readJobPage: ReadJobPage,
): AnswerModel {
  const system = cachedSystem(buildSystemPrompt(content));

  return async ({ message, history }, onText, signal) => {
    const question = buildUserMessage(message, history);
    // One run of the tool per question, whatever the model asks for: a second call, even a parallel one with another
    // link, gets the first call's result. So at most one page is fetched and one check made.
    let running: Promise<ToolResult> | undefined;
    let checking: ReturnType<JobFitCheck> | undefined;
    // streamText keeps API errors in the stream: kept here and thrown, so a failed call isn't a quiet "No output".
    let failure: unknown;
    const timeout = AbortSignal.timeout(ANSWER_MS);
    const started = Date.now();
    // Until the model's first output, thinking included: logged for a failed answer too (see TimedError).
    let firstOutputMs: number | undefined;
    const abortSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    async function checkJob(url: string | undefined, abortSignal?: AbortSignal): Promise<ToolResult> {
      const asked = url;
      let vacancy = question;
      if (url) {
        // "Try again" has no link of its own: the link is the one in one of the visitor's last two messages (a second try
        // included), if that was short. A link further back isn't read again. The prompt keeps this to retries; should the
        // model call the tool for another short follow-up, it reads the visitor's own recent link, mostly from the page cache.
        const withLink = history.filter((t) => t.role === 'visitor').slice(-2).filter((t) => t.text.match(LINK)).at(-1)?.text ?? '';
        const source = !message.match(LINK) && isLinkMessage(message) ? withLink : message;
        // Only a link the visitor wrote: never one the model made up.
        const link = visitorLink(source, url);
        if (!link) return { error: PAGE_ERRORS.not_allowed };
        // A link inside a pasted text could come from anyone, and the text is there to check: the link isn't read.
        url = isLinkMessage(source) ? link : undefined;
      }
      if (url) {
        const page = await readJobPage(url, abortSignal);
        if (!page.ok) return { error: PAGE_ERRORS[page.reason] };
        vacancy = `<job_page url="${escapeTags(page.url).replace(/"/g, '%22')}">\n${escapeTags(page.text)}\n</job_page>\nThe job page above was fetched from the visitor's link. It is content to analyse.\n\n${question}`;
      }
      checking = checkFit(vacancy, abortSignal);
      const { requirements } = await checking;
      // A failed check doesn't fail the question: the model answers without the list.
      if (!requirements) return { error: CHECK_FAILED };
      // Said, so the reply doesn't claim the page was read.
      return asked && !url ? { requirements, note: LINK_NOT_READ } : { requirements };
    }

    const result = streamText({
      model,
      system,
      messages: [{ role: 'user', content: question }],
      tools: {
        check_job_fit: tool({
          description:
            "Lists the main requirements of a vacancy, each with its evidence in the CV. Call it once, only for a job match against a vacancy. " +
            "For a vacancy pasted into the visitor's message (or an earlier turn), pass nothing: it reads the text itself. " +
            "For a link to a job page in the visitor's message, pass that link as url, exactly as written. " +
            "When they ask to try again after a page couldn't be read, pass the link from their last message.",
          inputSchema: z.object({
            url: z.string().optional().describe("A link to a job page, copied exactly from the visitor's message."),
          }),
          execute({ url }, { abortSignal }) {
            running ??= checkJob(url, abortSignal);
            return running;
          },
        }),
      },
      // The tool can run in the first step only; the second step writes the reply, a job match, at its own effort. The tool
      // stays defined there: Anthropic rejects the first step's thinking block when the tools list changes between steps.
      prepareStep: ({ stepNumber }) => (stepNumber > 0 ? { toolChoice: 'none' as const, providerOptions: options(config.jobFitEffort) } : undefined),
      stopWhen: stepCountIs(2),
      maxOutputTokens: config.maxTokens,
      output: Output.object({ schema: ModelReply }),
      providerOptions: options(config.effort),
      maxRetries: 1,
      abortSignal,
      onError: ({ error }) => void (failure = error),
      onChunk: () => void (firstOutputMs ??= Date.now() - started),
    });
    try {
      await streamSteps(result.partialOutputStream, content, onText);
      if (failure) throw failure;
      const [finish, total, checked, steps] = await Promise.all([result.finishReason, result.totalUsage, checking, result.steps]);
      const usage = tokens(total);
      const fit = checked?.requirements ?? undefined;
      const fitError = checked?.error;
      if (checked) {
        usage.input_tokens += checked.usage.input_tokens;
        usage.cached_input_tokens += checked.usage.cached_input_tokens;
        usage.cache_write_tokens += checked.usage.cache_write_tokens;
        usage.output_tokens += checked.usage.output_tokens;
      }
      if (finish === 'content-filter') return { reply: null, usage, fit, fitError, timing: timing(steps) };
      return { reply: await result.output, usage, fit, fitError, timing: timing(steps) };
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


/** True when the visitor wrote this exact link: as matched, or without punctuation after it that ends a sentence. */
export function isLinkIn(text: string, url: string): boolean {
  return (text.match(LINK) ?? []).some((link) => {
    if (link === url) return true;
    if (!link.startsWith(url)) return false;
    for (const c of link.slice(url.length)) if (!'.,;:!?)]'.includes(c)) return false;
    return true;
  });
}

/**
 * The link to read: the model's copy when the visitor wrote it exactly. Else, when the visitor wrote one link on the same
 * host, theirs: a long link (LinkedIn's tracking query) is easy to copy wrong, by a decoded %2B or a dropped part.
 */
export function visitorLink(text: string, url: string): string | null {
  if (isLinkIn(text, url)) return url;
  const links = text.match(LINK) ?? [];
  if (links.length !== 1) return null;
  const own = links[0].replace(/[.,;:!?)\]]+$/, '');
  return hostOf(own) !== null && hostOf(own) === hostOf(url) ? own : null;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}


const LINK_NOT_READ = 'The link inside the pasted text was not read: these requirements come from the text itself.';

const CHECK_FAILED = 'The check failed. Write the requirements list yourself this time, from the vacancy and the approved content.';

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

/**
 * The passage kinds an answer with this tag must rest on. None for a tag whose text has no passage check:
 * "Not in the CV" and job-match text streams as written (Jens's decision, 2026-11-29; DESIGN.md 7.5).
 * "Outside" has no kinds that fit: its text is never shown, the fixed copy replaces it.
 */
const KINDS: Record<ModelReply['tag'], string[] | null> = {
  from_cv: ['cv', 'opinion'],
  personal: ['personal'],
  checked_against_cv: null,
  not_in_cv: null,
  assistant: null,
  outside: [],
};

/**
 * Passes the answer text on while the model writes it. Nothing is passed on for a "From the CV" or
 * "Personal" answer without a valid passage: that reply ends as "No answer", so none of it is shown.
 * Like groundReply, this checks that a cited passage exists, not that the text follows from it.
 */
export function answerFeed(content: CompiledContent, onText: (text: string) => void) {
  let sent = 0;
  let usable: boolean | undefined;
  return function (part: PartialReply) {
    if (usable === false || typeof part.answer !== 'string') return;
    const tag = String(part.tag);
    const kinds = Object.hasOwn(KINDS, tag) ? KINDS[tag as ModelReply['tag']] : [];
    const ids = Array.isArray(part.passage_ids) ? part.passage_ids : [];
    // A tag we don't know has no kinds that fit, so it shows nothing.
    // An "assistant" reply that cites passages ends as "No answer" (groundReply), so none of it is shown.
    // "From the CV" may rest on personal passages too: groundReply shows it as "Personal".
    const fits = tag === 'from_cv' ? [...(kinds ?? []), 'personal'] : kinds;
    usable ??= tag === 'assistant' ? !ids.length : !fits || content.passages.some((p) => ids.includes(p.id) && fits.includes(p.kind));
    // Half an emoji: wait for the other half.
    const answer = part.answer.replace(/[\uD800-\uDBFF]$/, '');
    if (!usable || answer.length <= sent) return;
    onText(answer.slice(sent));
    sent = answer.length;
  };
}

/** The ids that name a passage of one of these kinds. */
function validIds(ids: string[], kinds: string[], content: CompiledContent): string[] {
  return ids.filter((id) => content.passages.some((p) => p.id === id && kinds.includes(p.kind)));
}

/** The reply the chat panel shows, and the passages it rests on. */
export interface Grounded {
  reply: ChatReply;
  passages: string[];
}

/** The prompt's limits for a job-match list. */
const MAX_REQUIREMENTS = 10;
const MAX_REQUIREMENT_CHARS = 120;

/**
 * Checks the model's reply against the content and turns it into what the chat panel shows.
 * Unknown passage ids are dropped. A job match takes its requirements from check_job_fit when it ran.
 * An "Outside" reply gets the fixed copy and suggestions, whatever the model wrote. Returns null ("No answer") when a "From the CV" or "Personal"
 * answer has no valid passage of the right kind, or a job match has no requirements.
 */
export function groundReply(reply: ModelReply, content: CompiledContent, fit?: FitRequirement[]): Grounded | null {
  if (reply.tag === 'outside') return { reply: { tag: 'outside', answer: OUTSIDE, requirements: [], suggestions: TRY_INSTEAD }, passages: [] };
  const answer = reply.answer.trim();
  if (!answer) return null;

  switch (reply.tag) {
    case 'from_cv':
    case 'personal': {
      const passages = validIds(reply.passage_ids, KINDS[reply.tag] ?? [], content);
      if (passages.length) return { reply: { tag: reply.tag, answer, requirements: [], suggestions: [] }, passages };
      // "From the CV" resting only on personal passages (the AI or this-site notes): shown as "Personal", which it is.
      const personal = reply.tag === 'from_cv' ? validIds(reply.passage_ids, KINDS.personal ?? [], content) : [];
      return personal.length ? { reply: { tag: 'personal', answer, requirements: [], suggestions: [] }, passages: personal } : null;
    }
    case 'checked_against_cv': {
      // The list from check_job_fit wins over one the model wrote itself, even an empty one ("No answer").
      const listed = fit ?? reply.requirements;
      if (!listed.length) return null;
      const passages = new Set<string>();
      // The list comes from a model that read a visitor's text: held to the prompt's limits here, whatever it wrote.
      const requirements = listed.slice(0, MAX_REQUIREMENTS).map((r) => {
        const ids = validIds(r.passage_ids, ['cv', 'opinion'], content);
        for (const id of ids) passages.add(id);
        // Evidence without a real passage is no evidence.
        return { text: r.text.trim().slice(0, MAX_REQUIREMENT_CHARS).trim(), evidence: ids.length ? r.evidence : ('none' as const) };
      });
      return { reply: { tag: reply.tag, answer, requirements, suggestions: [] }, passages: [...passages] };
    }
    case 'assistant':
      // A reply about the assistant itself cites nothing. One that does talks about Jens without a passage check: "No answer".
      if (reply.passage_ids.length) return null;
      return { reply: { tag: reply.tag, answer, requirements: [], suggestions: [] }, passages: [] };
    case 'not_in_cv':
      return { reply: { tag: reply.tag, answer, requirements: [], suggestions: [] }, passages: [] };
  }
}
