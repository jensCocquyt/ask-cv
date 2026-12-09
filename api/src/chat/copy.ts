// Chat copy from DESIGN.md 7 and 10. The chat panel shows the same texts, so it imports them from here.

import type { Lang } from './language';

/** The texts the API sends as they are, in the language the visitor writes in (Jens, 2026-12-09). */
export const FIXED: Record<Lang, { noAnswer: string; pageTimedOut: string; busy: string; outside: string; tryInstead: string[] }> = {
  en: {
    noAnswer: 'I drifted off mid-answer. Try me again?',
    // When a question with a job link runs out of time (Jens, 2026-12-09).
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
  fr: {
    noAnswer: "J'ai perdu le fil en cours de réponse. Vous réessayez ?",
    pageTimedOut: "La lecture de cette offre a pris trop de temps. Réessayez, ou donnez-moi les principales exigences.",
    busy: 'Beaucoup de questions en ce moment. Réessayez dans une minute.',
    outside: "Je réponds uniquement aux questions sur Jens : son travail, ses compétences et comment c'est de travailler avec lui.",
    tryInstead: ['A-t-il déjà construit quelque chose en temps réel ?', 'Qui est-il en dehors du travail ?'],
  },
};

// The English texts, which the chat panel shows for its own failures too.
export const NO_ANSWER = FIXED.en.noAnswer;
export const PAGE_TIMED_OUT = FIXED.en.pageTimedOut;
export const BUSY = FIXED.en.busy;
export const OUTSIDE = FIXED.en.outside;
export const TRY_INSTEAD = FIXED.en.tryInstead;

export function limitText(questions: number) {
  return `That's the limit for one visit: ${questions} questions. The CV is all still here, and Jens answers email himself.`;
}

/** The longest message, unless the MAX_MESSAGE_CHARS app setting says otherwise: room for a vacancy pasted into the question. */
export const MAX_MESSAGE_CHARS = 12_000;
