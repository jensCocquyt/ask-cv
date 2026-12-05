// Runs after both builds (see "build" in package.json): puts the rendered CV into dist/index.html.
// The browser still renders the page itself (src/main.tsx), which replaces this copy.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const { html } = await import(pathToFileURL('dist-ssr/prerender.js').href);
const file = 'dist/index.html';
const page = readFileSync(file, 'utf8');
const empty = '<div id="root"></div>';
if (!page.includes(empty)) throw new Error(`${file} has no ${empty}`);
writeFileSync(file, page.replace(empty, () => `<div id="root">${html()}</div>`));
rmSync('dist-ssr', { recursive: true });
