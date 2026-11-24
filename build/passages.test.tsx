import { readFileSync } from 'node:fs';
import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { compileContent } from '../api/src/chat/content';
import { App } from '../src/App';

it('tags CV text only with passage ids the assistant can cite', () => {
  const { container } = render(<App />);
  const cited = new Set(compileContent(JSON.parse(readFileSync('docs/content.json', 'utf8'))).passages.map((p) => p.id));
  const tagged = [...container.querySelectorAll('[data-passage]')].map((el) => el.getAttribute('data-passage'));
  expect(tagged.length).toBeGreaterThan(0);
  expect(tagged.filter((id) => !cited.has(id!))).toEqual([]);
});
