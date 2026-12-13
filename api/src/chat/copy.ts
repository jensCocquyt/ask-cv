// The chat panel imports these too.

import type { Lang } from './language';

export const FIXED: Record<Lang, { noAnswer: string; pageTimedOut: string; busy: string; outside: string; tryInstead: string[] }> = {
  en: {
    noAnswer: 'I drifted off mid-answer. Try me again?',
    // When a question with a job link runs out of time.
    pageTimedOut: 'That job page took too long to read. Try again, or tell me the main requirements.',
    busy: 'Lots of questions right now. Try again in a minute.',
    outside: "I only answer questions about Jens: his work, his skills and what he's like to work with.",
    tryInstead: ['Has he built anything real-time?', 'Who is he outside work?'],
  },
  nl: {
    noAnswer: 'Ik was even de draad kwijt. Probeer je het nog eens?',
    pageTimedOut: 'Die vacature lezen duurde te lang. Probeer opnieuw, of geef me de belangrijkste vereisten.',
    busy: 'Er komen nu veel vragen binnen. Probeer het over een minuutje opnieuw.',
    outside: 'Ik beantwoord alleen vragen over Jens: zijn werk, zijn skills en hoe het is om met hem samen te werken.',
    tryInstead: ['Heeft hij al iets real-time gebouwd?', 'Hoe is hij buiten werk?'],
  },
};

export const NO_ANSWER = FIXED.en.noAnswer;

export function limitText(questions: number) {
  return `That's the limit for one visit: ${questions} questions. The CV is all still here, and Jens answers email himself.`;
}

/** Room for a pasted vacancy. The MAX_MESSAGE_CHARS app setting overrides it. */
export const MAX_MESSAGE_CHARS = 12_000;
