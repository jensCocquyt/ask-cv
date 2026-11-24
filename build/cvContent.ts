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

// Single-object sections go out field by field, so a new field (a phone number, the summary) stays server side.
const FIELDS: Record<string, string[]> = {
  identity: ['name', 'eyebrow', 'intro', 'cv_last_updated'],
  contact: ['email', 'linkedin', 'github', 'call_to_action'],
};

function pick(section: string, value: unknown) {
  const fields = FIELDS[section];
  if (!fields || !value) return value;
  const entry = value as Record<string, unknown>;
  return Object.fromEntries(fields.map((field) => [field, entry[field]]));
}

export function cvContent(yamlText: string) {
  const data = parse(yamlText) as Record<string, unknown>;
  return withoutDrafts(Object.fromEntries(CV_SECTIONS.map((section) => [section, pick(section, data[section])])));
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
