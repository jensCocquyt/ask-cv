// A rough guess from common words. The model picks its own language; this only names it where the model's pick goes wrong.

import { LINK, isLinkMessage } from './links';
import type { Turn } from './types';

export type Lang = 'en' | 'nl';
/** Languages the assistant doesn't answer in: they get English. */
type Other = 'fr' | 'de';

// Common words that belong to one language only ("is" is in English and Dutch, so it's left out).
const WORDS: Record<Lang | Other, Set<string>> = {
  en: new Set(
    'the a an and of i you he his him what how where who which with for on that this it does do did can has have about work would fit'.split(
      ' ',
    ),
  ),
  nl: new Set(
    'het een van ik je jij hij zijn niet wat hoe waar wie welke met voor op dat die er ook maar nog kan heeft wel naar bij uit over werk zou past hem'.split(
      ' ',
    ),
  ),
  // Only so French ("je", "a") and German aren't taken for Dutch, and a short message in them is answered in English.
  fr: new Set(
    'le la les un une et est du des tu il vous pas que qui quoi comment où avec pour sur ce cette son ses travail a-t-il serait'.split(' '),
  ),
  de: new Set(
    'ich du sie wir ist sind nicht und oder mit mir bitte kannst kennt welche hat haben auf auch noch sprechen deutsch der das ein eine zu von'.split(
      ' ',
    ),
  ),
};

/** Null when it has too few telling words (a bare link, "ok", a name). */
export function languageOf(text: string): Lang | null {
  const lang = detect(text);
  return lang === 'fr' || lang === 'de' ? 'en' : lang;
}

function detect(text: string): Lang | Other | null {
  const words =
    text
      .toLowerCase()
      .replace(/https?:\/\/\S+/g, ' ')
      .match(/[\p{L}'-]+/gu) ?? [];
  const score = { en: 0, nl: 0, fr: 0, de: 0 };
  for (const word of words) for (const lang of ['en', 'nl', 'fr', 'de'] as const) if (WORDS[lang].has(word)) score[lang]++;
  const [best, second] = (Object.entries(score) as [Lang | Other, number][]).sort((a, b) => b[1] - a[1]);
  return best[1] > 0 && best[1] > second[1] ? best[0] : null;
}

/** The newest message that tells, else English. */
export function guessLanguage(messages: string[]): Lang {
  for (let i = messages.length - 1; i >= 0; i--) {
    const lang = languageOf(messages[i]);
    if (lang) return lang;
  }
  return 'en';
}

const NAMES: Record<Lang, string> = { en: 'English', nl: 'Dutch' };

/**
 * The language to state outright, null to leave it to the prompt's rules.
 * A pasted text gets its own language: the English tool result and job page otherwise pull the answer to English.
 * A bare link gets the conversation's. A short message in another language (German, French) gets English: left to the
 * prompt, the model answered "Kannst du Deutsch sprechen?" in German.
 */
export function statedLanguage(message: string, history: Turn[], pasted = !isLinkMessage(message)): Lang | null {
  if (pasted) return languageOf(message);
  if (/\p{L}/u.test(message.replace(LINK, ''))) {
    const lang = detect(message);
    return lang === 'fr' || lang === 'de' ? 'en' : null;
  }
  // Pasted texts are skipped: they may be in another language than the conversation.
  const told = history.filter((t) => t.role === 'visitor' && isLinkMessage(t.text)).map((t) => languageOf(t.text));
  return told.filter((l) => l !== null).at(-1) ?? null;
}

export function answerIn(lang: Lang): string {
  return `Write the answer in ${NAMES[lang]}.`;
}
