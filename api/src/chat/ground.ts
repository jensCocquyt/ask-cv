import { z } from 'zod';
import type { CompiledContent } from './content';
import { FIXED } from './copy';
import { FitRequirement } from './jobfit';
import type { Lang } from './language';
import type { ChatReply } from './types';

// Holds the model's reply to the approved content: while it streams (answerFeed) and once it is done (groundReply).

// The structured reply the answer model must return. The model writes the fields in this order.
export const ModelReply = z.object({
  tag: z.enum(['from_cv', 'checked_against_cv', 'not_in_cv', 'personal', 'outside', 'assistant']),
  // Before the answer, so a "From the CV" or "Personal" answer's passages are checked before any of it is shown (see answerFeed).
  passage_ids: z.array(z.string()),
  answer: z.string(),
  requirements: z.array(FitRequirement),
});
export type ModelReply = z.infer<typeof ModelReply>;

/** The reply while the model writes it, as the AI SDK reads it from the unfinished JSON. */
export type PartialReply = { tag?: unknown; passage_ids?: unknown; answer?: unknown };

/**
 * The passage kinds an answer with this tag must rest on. None for a tag whose text has no passage check:
 * "Not in the CV" and job-match text streams as written (DESIGN.md 7.5).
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
 * An "Outside" reply gets the fixed copy and suggestions in the visitor's language, whatever the model wrote. Returns null ("No answer") when a "From the CV" or "Personal"
 * answer has no valid passage of the right kind, or a job match has no requirements.
 */
export function groundReply(reply: ModelReply, content: CompiledContent, fit?: FitRequirement[], lang: Lang = 'en'): Grounded | null {
  if (reply.tag === 'outside') return { reply: { tag: 'outside', answer: FIXED[lang].outside, requirements: [], suggestions: FIXED[lang].tryInstead }, passages: [] };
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
