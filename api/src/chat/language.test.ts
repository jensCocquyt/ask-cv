import { describe, expect, it } from 'vitest';
import { guessLanguage, languageOf, statedLanguage } from './language';

describe('languageOf', () => {
  it('tells English and Dutch apart', () => {
    expect(languageOf('How did he build this chatbot?')).toBe('en');
    expect(languageOf('Hoe is hij buiten werk?')).toBe('nl');
    expect(languageOf('Would Jens fit our team?')).toBe('en');
    expect(languageOf('Zou Jens in ons team passen?')).toBe('nl');
    // No French: it gets English, also when it has "je" in it.
    expect(
      languageOf('Je cherche un développeur pour mon équipe, est-ce que Jens serait disponible ?'),
    ).toBe('en');
    expect(languageOf('Qui est-il en dehors du travail ?')).toBe('en');
    expect(languageOf('Welche Programmiersprachen kennt Jens?')).toBe('en');
  });

  it('gives no answer for a text with nothing telling in it', () => {
    expect(languageOf('https://www.linkedin.com/jobs/view/4488952030/?trackingId=abc')).toBeNull();
    expect(languageOf('ok')).toBeNull();
    expect(languageOf('Rammstein')).toBeNull();
  });
});

describe('guessLanguage', () => {
  it('takes the newest message that tells, else English', () => {
    expect(
      guessLanguage(['Hoe is hij buiten werk?', 'https://www.linkedin.com/jobs/view/1/']),
    ).toBe('nl');
    expect(guessLanguage(['Hoe is hij buiten werk?', 'What does he do now?'])).toBe('en');
    expect(guessLanguage(['ok'])).toBe('en');
    expect(guessLanguage([])).toBe('en');
  });
});

describe('statedLanguage', () => {
  const dutch = [{ role: 'visitor' as const, text: 'Hoe is hij buiten werk?' }];
  const link = 'https://jobs.example.com/1';

  it('names a pasted text by its own language, and leaves a short question to the rules', () => {
    const vacancy = 'Wij zoeken een ontwikkelaar die met ons team aan het platform werkt. '.repeat(
      10,
    );
    expect(statedLanguage(vacancy, [])).toBe('nl');
    expect(statedLanguage('What does he do now?', dutch)).toBeNull();
  });

  it('answers a short message in another language in English', () => {
    expect(statedLanguage('Kannst du bitte Deutsch mit mir sprechen?', dutch)).toBe('en');
    expect(statedLanguage('Est-ce que vous pouvez parler français ?', [])).toBe('en');
    // Few telling words, "du" in both French and German: still English.
    expect(statedLanguage('Hast du Zeit?', [])).toBe('en');
    expect(statedLanguage('Praat Duits', [])).toBeNull();
    expect(statedLanguage('Can you answer in French from now on?', [])).toBeNull();
    // Dutch with words that look German ("der", "das" aren't Dutch, "met" isn't "mit") stays with the prompt.
    expect(statedLanguage('Spreekt hij ook Duits of Frans?', [])).toBeNull();
    expect(statedLanguage('Heeft hij met Angular gewerkt?', [])).toBeNull();
    expect(statedLanguage('Heeft hij noch Java noch Go gebruikt?', [])).toBeNull();
    expect(statedLanguage('Is hij de man van de klant?', [])).toBeNull();
    expect(statedLanguage('Hoe zit het met zijn ervaring in de zorg?', [])).toBeNull();
  });

  it('answers a pasted German vacancy in English', () =>
    expect(
      statedLanguage('Wir suchen einen Angular Entwickler mit Erfahrung und Teamgeist', [], true),
    ).toBe('en'));

  it('counts a short message as pasted when the caller says so (a job match without a link)', () => {
    expect(statedLanguage('Wij zoeken een Angular developer met ervaring', [], true)).toBe('nl');
    expect(statedLanguage('Wij zoeken een Angular developer met ervaring', [])).toBeNull();
  });

  it("gives a bare link the conversation's language", () => {
    expect(statedLanguage(link, dutch)).toBe('nl');
    expect(statedLanguage(link, [])).toBeNull();
    expect(statedLanguage(`Past hij hierbij? ${link}`, dutch)).toBeNull();
  });
});
