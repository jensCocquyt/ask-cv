// Fixed replies. The chat panel imports these too.

import type { Lang } from './language';
import type { Admission } from './limits';
import { chatReply, type ChatReply } from './types';

interface Fixed {
  noAnswer: string;
  pageTimedOut: string;
  busy: string;
  ipLimit: string;
  closed: string;
  blank: string;
  outside: string;
  tryInstead: string[];
}

export const FIXED: Record<Lang, Fixed> = {
  en: {
    noAnswer: 'I drifted off mid-answer. Try me again?',
    // When a question with a job link runs out of time.
    pageTimedOut:
      'That job page took too long to read. Try again, or tell me the main requirements.',
    busy: 'Lots of questions right now. Try again in a minute.',
    ipLimit:
      "That's a lot of questions from one place in a short time, so I'm pausing for now. Try again later. The CV is all still here, and Jens answers email himself.",
    closed:
      "I've answered all the questions I can for today. Try again tomorrow. The CV is all still here, and Jens answers email himself.",
    blank: 'Ask me anything about Jens: his work, his skills or what he is like to work with.',
    outside:
      "I only answer questions about Jens: his work, his skills and what he's like to work with.",
    tryInstead: ['Has he built anything real-time?', 'Who is he outside work?'],
  },
  nl: {
    noAnswer: 'Ik was even de draad kwijt. Probeer je het nog eens?',
    pageTimedOut:
      'Die vacature lezen duurde te lang. Probeer opnieuw, of geef me de belangrijkste vereisten.',
    busy: 'Er komen nu veel vragen binnen. Probeer het over een minuutje opnieuw.',
    ipLimit:
      'Dat zijn veel vragen van op één plek in korte tijd, dus ik pauzeer even. Probeer het later opnieuw. Het cv staat er nog, en Jens beantwoordt zelf zijn mails.',
    closed:
      'Ik heb voor vandaag alle vragen beantwoord die ik kan. Probeer het morgen opnieuw. Het cv staat er nog, en Jens beantwoordt zelf zijn mails.',
    blank:
      'Vraag me gerust iets over Jens: zijn werk, zijn skills of hoe het is om met hem samen te werken.',
    outside:
      'Ik beantwoord alleen vragen over Jens: zijn werk, zijn skills en hoe het is om met hem samen te werken.',
    tryInstead: ['Heeft hij al iets real-time gebouwd?', 'Hoe is hij buiten werk?'],
  },
};

export const NO_ANSWER = FIXED.en.noAnswer;

export function limitText(questions: number, lang: Lang = 'en') {
  return lang === 'nl'
    ? `Dat is de limiet voor één bezoek: ${questions} vragen. Het cv staat er nog, en Jens beantwoordt zelf zijn mails.`
    : `That's the limit for one visit: ${questions} questions. The CV is all still here, and Jens answers email himself.`;
}

/** Room for a pasted vacancy. The MAX_MESSAGE_CHARS app setting overrides it. */
export const MAX_MESSAGE_CHARS = 12_000;

export function noAnswer(lang: Lang = 'en'): ChatReply {
  return chatReply('no_answer', FIXED[lang].noAnswer);
}

/** Each limit names itself; a storage failure (no admission) is "No answer". */
export function limitReply(admission: Admission | void, perVisit: number, lang: Lang): ChatReply {
  switch (admission) {
    case 'visit':
      return chatReply('limit', limitText(perVisit, lang));
    case 'ip':
      return chatReply('paused', FIXED[lang].ipLimit);
    case 'site':
    case 'budget':
      return chatReply('paused', FIXED[lang].closed);
    case 'busy':
      return chatReply('notice', FIXED[lang].busy);
    default:
      return noAnswer(lang);
  }
}
