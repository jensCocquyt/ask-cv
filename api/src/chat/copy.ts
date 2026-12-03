// Chat copy from DESIGN.md 7 and 10. The chat panel shows the same texts, so it imports them from here.

export const NO_ANSWER = "I couldn't get an answer just now. Your question is still here, so you can try again.";
export const BUSY = 'Lots of questions right now. Try again in a minute.';
export const OUTSIDE = "I only answer questions about Jens: his work, his skills and what he's like to work with.";
export const TRY_INSTEAD = ['Has he built anything real-time?', 'Who is he outside work?'];

export function limitText(questions: number) {
  return `That's the limit for one visit: ${questions} questions. The CV is all still here, and Jens answers email himself.`;
}

/** The longest message, unless the MAX_MESSAGE_CHARS app setting says otherwise: room for a vacancy pasted into the question. */
export const MAX_MESSAGE_CHARS = 12_000;
