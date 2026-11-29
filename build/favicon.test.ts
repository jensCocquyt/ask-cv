import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const favicon = readFileSync('public/favicon.svg', 'utf8');
const tokens = readFileSync('src/styles/tokens.css', 'utf8');

function token(name: string) {
  return tokens.match(new RegExp(`${name}: (#[0-9A-Fa-f]{6})`))?.[1];
}

// A favicon can't read tokens.css, so its two colours are copies.
it('uses the accent and ink colours from tokens.css', () => {
  expect(favicon).toContain(`fill="${token('--accent')}"`);
  expect(favicon).toContain(`fill="${token('--ink')}"`);
});
