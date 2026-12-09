import { describe, expect, it } from 'vitest';
import { guessLanguage, languageOf } from './language';

describe('languageOf', () => {
  it('tells English and Dutch apart', () => {
    expect(languageOf('How did he build this chatbot?')).toBe('en');
    expect(languageOf('Hoe is hij buiten werk?')).toBe('nl');
    expect(languageOf('Would Jens fit our team?')).toBe('en');
    expect(languageOf('Zou Jens in ons team passen?')).toBe('nl');
    // No French: it gets English, also when it has "je" in it.
    expect(languageOf('Je cherche un développeur pour mon équipe, est-ce que Jens serait disponible ?')).toBe('en');
    expect(languageOf('Qui est-il en dehors du travail ?')).toBe('en');
  });

  it('gives no answer for a text with nothing telling in it', () => {
    expect(languageOf('https://www.linkedin.com/jobs/view/4488952030/?trackingId=abc')).toBeNull();
    expect(languageOf('ok')).toBeNull();
    expect(languageOf('Rammstein')).toBeNull();

  });
});

describe('guessLanguage', () => {
  it('takes the newest message that tells, else English', () => {
    expect(guessLanguage(['Hoe is hij buiten werk?', 'https://www.linkedin.com/jobs/view/1/'])).toBe('nl');
    expect(guessLanguage(['Hoe is hij buiten werk?', 'What does he do now?'])).toBe('en');
    expect(guessLanguage(['ok'])).toBe('en');
    expect(guessLanguage([])).toBe('en');
  });
});
