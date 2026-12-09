// Chat copy from DESIGN.md 7 and 10. The chat panel shows the same texts, so it imports them from here.

export const NO_ANSWER = 'I drifted off mid-answer. Try me again?';
/** In place of NO_ANSWER when a question with a job link runs out of time (Jens, 2026-12-09). */
export const PAGE_TIMED_OUT = 'That job page took too long to read. Try again, or tell me the main requirements.';
export const BUSY = 'Lots of questions right now. Try again in a minute.';
export const OUTSIDE = "I only answer questions about Jens: his work, his skills and what he's like to work with.";
export const TRY_INSTEAD = ['Has he built anything real-time?', 'Who is he outside work?'];

export function limitText(questions: number) {
  return `That's the limit for one visit: ${questions} questions. The CV is all still here, and Jens answers email himself.`;
}

/** The longest message, unless the MAX_MESSAGE_CHARS app setting says otherwise: room for a vacancy pasted into the question. */
export const MAX_MESSAGE_CHARS = 12_000;
