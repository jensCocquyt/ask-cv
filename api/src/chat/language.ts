// A rough guess at the language a visitor writes in, for the fixed copy (copy.ts). The model picks its own language;
// this only chooses which version of a fixed text to show.

export type Lang = 'en' | 'nl';

// Common words that belong to one language only ("is" is in English and Dutch, so it's left out).
const WORDS: Record<Lang | 'fr', Set<string>> = {
  en: new Set('the a an and of i you he his him what how where who which with for on that this it does do did can has have about work would fit'.split(' ')),
  nl: new Set('het een van ik je jij hij zijn niet wat hoe waar wie welke met voor op dat die er ook maar nog kan heeft wel naar bij uit over werk zou past hem'.split(' ')),
  // Only so French ("je", "a") isn't taken for Dutch: French gets English (Jens, 2026-12-09).
  fr: new Set('le la les un une et est du des tu il vous pas que qui quoi comment où avec pour sur ce cette son ses travail a-t-il serait'.split(' ')),
};

/** The language of one text, or null when it has too few telling words (a bare link, "ok", a name). French is English. */
export function languageOf(text: string): Lang | null {
  const words = text.toLowerCase().replace(/https?:\/\/\S+/g, ' ').match(/[\p{L}'-]+/gu) ?? [];
  const score = { en: 0, nl: 0, fr: 0 };
  for (const word of words) for (const lang of ['en', 'nl', 'fr'] as const) if (WORDS[lang].has(word)) score[lang]++;
  const [best, second] = (Object.entries(score) as [Lang | 'fr', number][]).sort((a, b) => b[1] - a[1]);
  if (!(best[1] > 0 && best[1] > second[1])) return null;
  return best[0] === 'fr' ? 'en' : best[0];
}

/** The language of the newest of these visitor messages that tells, else English. Oldest first, as in the history. */
export function guessLanguage(messages: string[]): Lang {
  for (let i = messages.length - 1; i >= 0; i--) {
    const lang = languageOf(messages[i]);
    if (lang) return lang;
  }
  return 'en';
}
