import { z } from 'zod';
import type { CompiledContent } from './content';
import { FIXED } from './replies';
import { FitRequirement } from '../jobfit/check';
import type { Lang } from './language';
import { chatReply, MODEL_TAGS, type ChatReply } from './types';

// Holds the model's reply to the approved content, while it streams and at the end.

// The model writes the fields in this order.
export const ModelReply = z.object({
  tag: z.enum(MODEL_TAGS),
  // Before the answer, so its passages are checked before any of it is shown.
  passage_ids: z.array(z.string()),
  answer: z.string(),
  requirements: z.array(FitRequirement),
});
export type ModelReply = z.infer<typeof ModelReply>;
type ModelTag = ModelReply['tag'];

export type PartialReply = { tag?: unknown; passage_ids?: unknown; answer?: unknown };

function validIds(ids: string[], kinds: string[], content: CompiledContent): string[] {
  return ids.filter((id) => content.passages.some((p) => p.id === id && kinds.includes(p.kind)));
}

/**
 * The passages a reply rests on, null when its tag needs passages it doesn't have.
 * Checks that the passages exist, not that the text follows from them.
 */
function grounding(
  tag: ModelTag,
  ids: string[],
  content: CompiledContent,
): { tag: ModelTag; passages: string[] } | null {
  switch (tag) {
    case 'from_cv': {
      const passages = validIds(ids, ['cv', 'opinion'], content);
      if (passages.length) return { tag, passages };
      // Resting only on personal passages, so it is "Personal".
      return grounding('personal', ids, content);
    }
    case 'personal': {
      const passages = validIds(ids, ['personal'], content);
      return passages.length ? { tag, passages } : null;
    }
    case 'assistant':
      // A reply about the assistant itself cites nothing. One that does talks about Jens without a passage check.
      return ids.length ? null : { tag, passages: [] };
    case 'checked_against_cv':
    case 'not_in_cv':
      return { tag, passages: [] };
    case 'outside':
      // Its text is never shown.
      return null;
  }
}

/** The answer's new text as it grows, once its tag and passages pass the same check as groundReply. */
export function textFeed(content: CompiledContent): (part: PartialReply) => string {
  let sent = 0;
  let usable: boolean | undefined;
  return function (part) {
    if (usable === false || typeof part.answer !== 'string') return '';
    const tag = MODEL_TAGS.find((t) => t === part.tag);
    const ids = Array.isArray(part.passage_ids)
      ? part.passage_ids.filter((id) => typeof id === 'string')
      : [];
    usable ??= tag !== undefined && grounding(tag, ids, content) !== null;
    // Half an emoji: wait for the other half.
    const answer = part.answer.replace(/[\uD800-\uDBFF]$/, '');
    if (!usable || answer.length <= sent) return '';
    const text = answer.slice(sent);
    sent = answer.length;
    return text;
  };
}

export interface Grounded {
  reply: ChatReply;
  passages: string[];
}

export const MAX_REQUIREMENTS = 15;
const MAX_REQUIREMENT_CHARS = 120;

/** Null ("No answer") when the reply fails its passage check, or a job match has no requirements. */
export function groundReply(
  reply: ModelReply,
  content: CompiledContent,
  fit?: FitRequirement[],
  lang: Lang = 'en',
): Grounded | null {
  if (reply.tag === 'outside')
    return {
      reply: chatReply('outside', FIXED[lang].outside, { suggestions: FIXED[lang].tryInstead }),
      passages: [],
    };
  const answer = reply.answer.trim();
  if (!answer) return null;
  if (reply.tag === 'checked_against_cv')
    return jobMatch(answer, fit ?? reply.requirements, content);
  const grounded = grounding(reply.tag, reply.passage_ids, content);
  return grounded && { reply: chatReply(grounded.tag, answer), passages: grounded.passages };
}

/** The list from check_job_fit wins over one the model wrote itself, even an empty one ("No answer"). */
function jobMatch(
  answer: string,
  listed: FitRequirement[],
  content: CompiledContent,
): Grounded | null {
  if (!listed.length) return null;
  const passages = new Set<string>();
  // The model read a visitor's text, so its list is held to the prompt's limits here.
  const requirements = listed.slice(0, MAX_REQUIREMENTS).map((r) => {
    const ids = validIds(r.passage_ids, ['cv', 'opinion'], content);
    for (const id of ids) passages.add(id);
    return {
      text: r.text.trim().slice(0, MAX_REQUIREMENT_CHARS).trim(),
      evidence: ids.length ? r.evidence : ('none' as const),
    };
  });
  return {
    reply: chatReply('checked_against_cv', answer, { requirements }),
    passages: [...passages],
  };
}
