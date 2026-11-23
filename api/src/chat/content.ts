import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';

// Turns docs/content.yaml into the passages the assistant may cite.
// Called once per cold start by deps() in functions/chat.ts.

export type PassageKind = 'cv' | 'personal' | 'opinion';

export interface Passage {
  /** "experience.orise.stack" */
  id: string;
  kind: PassageKind;
  /** Shown on a citation card: "Experience · Orise". */
  location: string;
  label: string;
  text: string;
}

export interface CompiledContent {
  passages: Passage[];
  offLimits: string[];
}

type Value = string | number | string[];
type Entry = Record<string, Value | boolean> & { id?: string; draft?: boolean; topic?: string };

const KIND: Record<string, PassageKind> = { personal: 'personal', opinions: 'opinion' };
const TITLE: Record<string, string> = { personal: 'Personal', opinions: 'Opinions' };
// In these sections every field of an entry is its own passage; elsewhere an entry is one passage.
const FIELD_PER_PASSAGE = new Set(['identity', 'contact', 'experience']);
// Fields that name an entry rather than say something about it.
const NOT_CONTENT = new Set(['id', 'draft', 'company', 'topic']);

const titleCase = (key: string) => key.charAt(0).toUpperCase() + key.slice(1).replace(/_/g, ' ');
const show = (value: Value) => (Array.isArray(value) ? value.join(value.some((v) => v.includes(',')) ? '; ' : ', ') : String(value));

/** "role: X; period: Y" for an entry that is one passage, or just its text. */
function entryText(entry: Entry): string {
  if (typeof entry.text === 'string') return entry.text;
  return Object.entries(entry)
    .filter(([key]) => !NOT_CONTENT.has(key))
    .map(([key, value]) => `${titleCase(key)}: ${show(value as Value)}`)
    .join('; ');
}

/** Passages for one entry: an object in a list (experience) or a whole section (identity). */
function entryPassages(section: string, entry: Entry, idPrefix: string, location: string): Passage[] {
  const kind = KIND[section] ?? 'cv';
  if (!FIELD_PER_PASSAGE.has(section)) {
    return [{ id: idPrefix, kind, location, label: entry.topic ?? '', text: entryText(entry) }];
  }
  return Object.entries(entry)
    .filter(([key]) => !NOT_CONTENT.has(key))
    .map(([key, value]) => ({
      id: `${idPrefix}.${key.replace(/_/g, '-')}`,
      kind,
      location,
      label: titleCase(key),
      text: show(value as Value),
    }));
}

export function compileContent(yamlText: string): CompiledContent {
  const data = parse(yamlText) as Record<string, unknown>;
  const passages: Passage[] = [];

  for (const [section, body] of Object.entries(data)) {
    if (section === 'off_limits' || section === 'settings') continue;
    const sectionTitle = TITLE[section] ?? titleCase(section);
    if (!Array.isArray(body)) {
      passages.push(...entryPassages(section, body as Entry, section, sectionTitle));
      continue;
    }
    for (const entry of body as Entry[]) {
      if (entry.draft) continue;
      if (!entry.id) throw new Error(`content.yaml: an entry in "${section}" has no id`);
      const location = entry.company ? `${sectionTitle} · ${entry.company}` : sectionTitle;
      passages.push(...entryPassages(section, entry, `${section}.${entry.id}`, location));
    }
  }

  const ids = passages.map((p) => p.id);
  const duplicate = ids.find((id, i) => ids.indexOf(id) !== i);
  if (duplicate) throw new Error(`content.yaml: duplicate id "${duplicate}"`);

  return { passages, offLimits: (data.off_limits as string[] | undefined) ?? [] };
}

/** Reads the content.yaml copied next to the function at build time, or the repository's docs folder. */
export function loadContent(): CompiledContent {
  const candidates = [
    path.resolve(__dirname, '../../content/content.yaml'),
    path.resolve(__dirname, '../../../docs/content.yaml'),
  ];
  const file = candidates.find((p) => existsSync(p));
  if (!file) throw new Error(`content.yaml not found in ${candidates.join(' or ')}`);
  return compileContent(readFileSync(file, 'utf8'));
}
