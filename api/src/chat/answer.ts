import { createAnthropic } from '@ai-sdk/anthropic';
import { Output, streamText } from 'ai';
import { z } from 'zod';
import type { ChatConfig } from './config';
import type { CompiledContent } from './content';
import { OUTSIDE, TRY_INSTEAD } from './copy';
import { foundryToken } from './identity';
import { buildSystemPrompt, buildUserMessage } from './prompt';
import type { ChatReply, Question } from './types';

// The structured reply the answer model must return. The model writes the fields in this order.
export const ModelReply = z.object({
  tag: z.enum(['from_cv', 'checked_against_cv', 'not_in_cv', 'personal', 'outside']),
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

export interface Usage {
  input_tokens: number;
  output_tokens: number;
}

/**
 * Calls the answer model. The reply is null for a refusal; any other failure throws.
 * onText gets the answer text piece by piece while the model writes it. The reply at the end is what counts.
 * The signal ends the call, retries included.
 */
export type AnswerModel = (question: Question, onText?: (text: string) => void, signal?: AbortSignal) => Promise<{ reply: ModelReply | null; usage: Usage }>;

/** Claude in Microsoft Foundry, through its Anthropic endpoint. */
export function foundryModel(config: ChatConfig['answer'], fetchFn?: typeof fetch) {
  const { apiKey, resource, baseURL } = config;
  if (!(resource || baseURL)) {
    throw new Error('The answer model is not configured: set ANTHROPIC_FOUNDRY_RESOURCE (or _BASE_URL).');
  }
  // Foundry's base URL is given without the API version, as the Foundry SDK took it; a /v1 at the end is not doubled.
  const url = (baseURL ?? `https://${resource}.services.ai.azure.com/anthropic/`).replace(/\/?(v1\/?)?$/, '/v1');
  // Without a key: the managed identity, which needs the "Azure AI User" role on the Foundry resource.
  const auth = apiKey ? { apiKey } : { authToken: foundryToken() };
  return createAnthropic({ ...auth, baseURL: url, fetch: fetchFn });
}

/** Claude Haiku in Microsoft Foundry. */
export function foundryAnswerModel(config: ChatConfig['answer'], content: CompiledContent, fetchFn?: typeof fetch): AnswerModel {
  const model = foundryModel(config, fetchFn)(config.model);
  const system = buildSystemPrompt(content);

  return async ({ message, history }, onText, signal) => {
    // streamText keeps API errors in the stream: kept here and thrown, so a failed call isn't a quiet "No output".
    let failure: unknown;
    const result = streamText({
      model,
      system,
      messages: [{ role: 'user', content: buildUserMessage(message, history) }],
      maxOutputTokens: config.maxTokens,
      output: Output.object({ schema: ModelReply }),
      providerOptions: { anthropic: { effort: config.effort, structuredOutputMode: 'outputFormat' } },
      maxRetries: 1,
      abortSignal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000),
      onError: ({ error }) => void (failure = error),
    });
    const feed = onText && answerFeed(content, onText);
    for await (const partial of result.partialOutputStream) feed?.(partial);
    if (failure) throw failure;
    const [finish, usage] = await Promise.all([result.finishReason, result.usage]);
    if (finish === 'content-filter') return { reply: null, usage: tokens(usage) };
    return { reply: await result.output, usage: tokens(usage) };
  };
}

function tokens(usage: { inputTokens?: number; outputTokens?: number }): Usage {
  return { input_tokens: usage.inputTokens ?? 0, output_tokens: usage.outputTokens ?? 0 };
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
    usable ??= !kinds || content.passages.some((p) => ids.includes(p.id) && kinds.includes(p.kind));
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

/**
 * Checks the model's reply against the content and turns it into what the chat panel shows.
 * Unknown passage ids are dropped. An "Outside" reply gets the fixed copy and suggestions, whatever the model wrote. Returns null ("No answer") when a "From the CV" or "Personal"
 * answer has no valid passage of the right kind, or a job match has no requirements.
 */
export function groundReply(reply: ModelReply, content: CompiledContent): Grounded | null {
  if (reply.tag === 'outside') return { reply: { tag: 'outside', answer: OUTSIDE, requirements: [], suggestions: TRY_INSTEAD }, passages: [] };
  const answer = reply.answer.trim();
  if (!answer) return null;

  switch (reply.tag) {
    case 'from_cv':
    case 'personal': {
      const passages = validIds(reply.passage_ids, KINDS[reply.tag] ?? [], content);
      return passages.length ? { reply: { tag: reply.tag, answer, requirements: [], suggestions: [] }, passages } : null;
    }
    case 'checked_against_cv': {
      if (!reply.requirements.length) return null;
      const passages = new Set<string>();
      const requirements = reply.requirements.map((r) => {
        const ids = validIds(r.passage_ids, ['cv', 'opinion'], content);
        for (const id of ids) passages.add(id);
        // Evidence without a real passage is no evidence.
        return { text: r.text.trim(), evidence: ids.length ? r.evidence : ('none' as const) };
      });
      return { reply: { tag: reply.tag, answer, requirements, suggestions: [] }, passages: [...passages] };
    }
    case 'not_in_cv':
      return { reply: { tag: reply.tag, answer, requirements: [], suggestions: [] }, passages: [] };
  }
}
