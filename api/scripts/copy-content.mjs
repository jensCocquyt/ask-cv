// Copies docs/CONTENT.md next to the function at build time, so a deploy updates the page
// and the assistant together. The function compiles it into passages on its first call.
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const from = resolve(here, '../../docs/CONTENT.md');
const to = resolve(here, '../content/CONTENT.md');
mkdirSync(dirname(to), { recursive: true });
copyFileSync(from, to);
console.log(`Copied ${from} to ${to}`);
