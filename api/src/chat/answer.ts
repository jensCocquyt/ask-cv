import AnthropicFoundry from '@anthropic-ai/foundry-sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import type { ChatConfig } from './config';
import type { CompiledContent } from './content';
import { foundryToken } from './identity';
import { buildSystemPrompt, buildUserMessage } from './prompt';
import type { ChatReply, Question } from './types';

// The structured reply the answer model must return. The model writes the fields in this order.
export const ModelReply = z.object({
  tag: z.enum(['from_cv', 'checked_against_cv', 'not_in_cv', 'personal']),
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

/** Claude Haiku in Microsoft Foundry. */
export function foundryAnswerModel(config: ChatConfig['answer'], content: CompiledContent, fetchFn?: typeof fetch): AnswerModel {
  const { apiKey, resource, baseURL } = config;
  if (!(resource || baseURL)) {
    throw new Error('The answer model is not configured: set ANTHROPIC_FOUNDRY_RESOURCE (or _BASE_URL).');
  }
  // Without a key: the managed identity, which needs the "Azure AI User" role on the Foundry resource.
  const auth = apiKey ? { apiKey } : { azureADTokenProvider: foundryToken() };
  const client = new AnthropicFoundry({ ...auth, resource, baseURL, timeout: 30_000, maxRetries: 1, fetch: fetchFn });
  const system = buildSystemPrompt(content);

  return async ({ message, history }, onText, signal) => {
    const stream = client.messages.stream(
      {
        model: config.model,
        max_tokens: config.maxTokens,
        system,
        messages: [{ role: 'user', content: buildUserMessage(message, history) }],
        output_config: { effort: config.effort, format: zodOutputFormat(ModelReply) },
      },
      { signal },
    );
    if (onText) {
      const feed = answerFeed(content, onText);
      stream.on('text', (_delta, json) => feed(json));
    }
    const response = await stream.finalMessage();
    return { reply: response.stop_reason === 'end_turn' ? response.parsed_output : null, usage: response.usage };
  };
}

/**
 * The passage kinds an answer with this tag must rest on. None for a tag whose text has no passage check:
 * "Not in the CV" and job-match text streams as written (Jens's decision, 2026-11-29; DESIGN.md 7.5).
 */
const KINDS: Record<ModelReply['tag'], string[] | null> = { from_cv: ['cv', 'opinion'], personal: ['personal'], checked_against_cv: null, not_in_cv: null };

// One piece of a JSON string: plain text, a \uXXXX escape, or a short escape.
const PIECE = /[^"\\]+|\\u[0-9a-fA-F]{4}|\\[^u]/y;

/** The text of a JSON string that may still be open. An escape that isn't complete yet is left out. */
function openString(raw: string): string {
  let end = 0;
  PIECE.lastIndex = 0;
  while (PIECE.test(raw)) end = PIECE.lastIndex;
  const text: string = JSON.parse(`"${raw.slice(0, end)}"`);
  // Half an emoji: wait for the other half.
  return /[\uD800-\uDBFF]$/.test(text) ? text.slice(0, -1) : text;
}

/** What the reply holds so far, once the model has started on the answer. Null before that, or when it can't be read. */
export function partialReply(json: string): { tag: string; passageIds: unknown; answer: string } | null {
  const start = /"answer"\s*:\s*"/.exec(json);
  if (!start) return null;
  try {
    const head = JSON.parse(json.slice(0, start.index).replace(/,\s*$/, '') + '}');
    return { tag: head.tag, passageIds: head.passage_ids, answer: openString(json.slice(start.index + start[0].length)) };
  } catch {
    return null;
  }
}

/**
 * Passes the answer text on while the model writes it. Nothing is passed on for a "From the CV" or
 * "Personal" answer without a valid passage: that reply ends as "No answer", so none of it is shown.
 * Like groundReply, this checks that a cited passage exists, not that the text follows from it.
 */
export function answerFeed(content: CompiledContent, onText: (text: string) => void) {
  let sent = 0;
  let usable: boolean | undefined;
  return function (json: string) {
    if (usable === false) return;
    const part = partialReply(json);
    if (!part) return;
    const kinds = Object.hasOwn(KINDS, part.tag) ? KINDS[part.tag as ModelReply['tag']] : [];
    const ids = Array.isArray(part.passageIds) ? part.passageIds : [];
    // A tag we don't know has no kinds that fit, so it shows nothing.
    usable ??= !kinds || content.passages.some((p) => ids.includes(p.id) && kinds.includes(p.kind));
    if (!usable || part.answer.length <= sent) return;
    onText(part.answer.slice(sent));
    sent = part.answer.length;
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
 * Unknown passage ids are dropped. Returns null ("No answer") when a "From the CV" or "Personal"
 * answer has no valid passage of the right kind, or a job match has no requirements.
 */
export function groundReply(reply: ModelReply, content: CompiledContent): Grounded | null {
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
