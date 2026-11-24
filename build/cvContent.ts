import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import type { Plugin } from 'vite';

// Only these sections of docs/content.yaml reach the browser. Personal facts, opinions and settings stay server side.
const CV_SECTIONS = ['identity', 'experience', 'skills', 'education', 'contact'];
const ID = 'virtual:cv-content';

function isDraft(value: unknown) {
  return typeof value === 'object' && value !== null && (value as { draft?: unknown }).draft === true;
}

/** Drops every entry marked `draft: true`, at any depth. */
export function withoutDrafts<T>(value: T): T {
  if (Array.isArray(value)) return value.filter((item) => !isDraft(item)).map(withoutDrafts) as T;
  if (typeof value !== 'object' || value === null) return value;
  const kept = Object.entries(value).filter(([, item]) => !isDraft(item));
  return Object.fromEntries(kept.map(([key, item]) => [key, withoutDrafts(item)])) as T;
}

// The summary is cited by the assistant but not shown on the page.
const IDENTITY_FIELDS = ['name', 'eyebrow', 'intro', 'cv_last_updated'];

export function cvContent(yamlText: string) {
  const data = parse(yamlText) as Record<string, unknown>;
  const identity = data.identity as Record<string, unknown>;
  const cv = Object.fromEntries(CV_SECTIONS.map((section) => [section, data[section]]));
  cv.identity = Object.fromEntries(IDENTITY_FIELDS.map((field) => [field, identity[field]]));
  return withoutDrafts(cv);
}

/** `import content from 'virtual:cv-content'` gives the CV subset of the given YAML file as JSON. */
export function cvContentPlugin(yamlPath: string): Plugin {
  const file = resolve(yamlPath);
  return {
    name: 'cv-content',
    resolveId: (id) => (id === ID ? `\0${ID}` : undefined),
    load(id) {
      if (id !== `\0${ID}`) return;
      this.addWatchFile(file);
      return `export default ${JSON.stringify(cvContent(readFileSync(file, 'utf8')))};`;
    },
  };
}
