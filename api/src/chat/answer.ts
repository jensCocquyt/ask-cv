import AnthropicFoundry from '@anthropic-ai/foundry-sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import type { ChatConfig } from './config';
import type { CompiledContent } from './content';
import { buildSystemPrompt, buildUserMessage } from './prompt';
import type { ChatReply, Citation, Question } from './types';

// The structured reply the answer model must return.
export const ModelReply = z.object({
  tag: z.enum(['from_cv', 'checked_against_cv', 'not_in_cv', 'personal']),
  answer: z.string(),
  passage_ids: z.array(z.string()),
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

/** Calls the answer model. The reply is null for a refusal; any other failure throws, as does an abort. */
export type AnswerModel = (question: Question, signal?: AbortSignal) => Promise<{ reply: ModelReply | null; usage: Usage }>;

/** Claude Haiku in Microsoft Foundry. */
export function foundryAnswerModel(config: ChatConfig['answer'], content: CompiledContent, fetchFn?: typeof fetch): AnswerModel {
  const { apiKey, resource, baseURL } = config;
  if (!apiKey || !(resource || baseURL)) {
    throw new Error('The answer model is not configured: set ANTHROPIC_FOUNDRY_API_KEY and ANTHROPIC_FOUNDRY_RESOURCE (or _BASE_URL).');
  }
  const client = new AnthropicFoundry({ apiKey, resource, baseURL, timeout: 30_000, maxRetries: 1, fetch: fetchFn });
  const system = buildSystemPrompt(content);

  return async ({ message, history }, signal) => {
    const response = await client.messages.parse({
      model: config.model,
      max_tokens: config.maxTokens,
      system,
      messages: [{ role: 'user', content: buildUserMessage(message, history) }],
      output_config: { effort: config.effort, format: zodOutputFormat(ModelReply) },
    }, { signal });
    return { reply: response.stop_reason === 'end_turn' ? response.parsed_output : null, usage: response.usage };
  };
}

/** Keeps the ids that name a passage of one of these kinds, and numbers each new one as a citation. */
function citePassages(ids: string[], kinds: string[], content: CompiledContent, citations: Citation[]): string[] {
  return ids.filter((id) => {
    const p = content.passages.find((x) => x.id === id);
    if (!p || !kinds.includes(p.kind)) return false;
    if (!citations.some((c) => c.passageId === id)) {
      citations.push({ n: citations.length + 1, passageId: id, location: p.location, text: p.text });
    }
    return true;
  });
}

/**
 * Checks the model's reply against the content and turns it into what the chat panel shows.
 * Unknown passage ids are dropped. Returns null ("No answer") when a "From the CV" or "Personal"
 * answer has no valid passage of the right kind, or a job match has no requirements.
 */
export function groundReply(reply: ModelReply, content: CompiledContent): ChatReply | null {
  const answer = reply.answer.trim();
  if (!answer) return null;
  // The panel shows no follow-ups any more, so the model isn't asked for them (fewer tokens, faster answers).
  const suggestions: string[] = [];

  const citations: Citation[] = [];
  const cite = (ids: string[], kinds: string[]) => citePassages(ids, kinds, content, citations);

  switch (reply.tag) {
    case 'from_cv':
    case 'personal': {
      const ok = cite(reply.passage_ids, reply.tag === 'personal' ? ['personal'] : ['cv', 'opinion']).length > 0;
      return ok ? { tag: reply.tag, answer, citations, requirements: [], suggestions } : null;
    }
    case 'checked_against_cv': {
      if (!reply.requirements.length) return null;
      const requirements = reply.requirements.map((r, i) => {
        const passageIds = cite(r.passage_ids, ['cv', 'opinion']);
        // Evidence without a real passage is no evidence.
        return { ref: `R${i + 1}`, text: r.text.trim(), evidence: passageIds.length ? r.evidence : 'none', passageIds };
      });
      return { tag: reply.tag, answer, citations, requirements, suggestions };
    }
    case 'not_in_cv':
      return { tag: reply.tag, answer, citations: [], requirements: [], suggestions };
  }
}
