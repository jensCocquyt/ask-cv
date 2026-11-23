import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

// Turns docs/CONTENT.md into the passages the assistant may use.
//
// Rules (see the technical plan, "Staying grounded in CONTENT.md"):
// - Every passage gets a stable id built from its section, sub-heading and label.
// - A line with an unfilled placeholder ("[ROLE]", "[ ... ]") is left out.
// - A line marked **confirm** is left out. A heading marked **confirm** leaves out
//   everything under it, and a prose line marked **confirm** leaves out the table
//   that follows it.
// - Prose lines are notes to Jens, not content, and are never passages.
// The visible CV reads CONTENT.md separately and keeps showing its placeholders.

export type PassageKind = 'cv' | 'personal' | 'opinion';

export interface Passage {
  id: string;
  kind: PassageKind;
  /** Where the passage sits, as shown on a citation card: "Experience · Orise". */
  location: string;
  label: string;
  text: string;
}

export interface CompiledContent {
  passages: Passage[];
  /** Section 9 topics, filled in by Jens, that the assistant must decline. */
  offLimits: string[];
}

const SECTION_KIND: Record<string, PassageKind | 'off-limits' | 'skip'> = {
  identity: 'cv',
  experience: 'cv',
  skills: 'cv',
  'selected-work': 'cv',
  education: 'cv',
  contact: 'cv',
  'approved-personal-facts': 'personal',
  'opinions-the-assistant-may-give-in-your-name': 'opinion',
  'off-limits': 'off-limits',
  settings: 'skip',
};

const SECTION_ID: Record<string, string> = {
  'approved-personal-facts': 'personal',
  'opinions-the-assistant-may-give-in-your-name': 'opinions',
};

const CONFIRM = /\*\*confirm\*\*|\(\s*\**\s*confirm\b/i;
// A placeholder is a bracket that starts with one of the template's placeholder words ("[ROLE]", "[MONTH YEAR]"),
// holds an ellipsis ("[ ... ]") or ends in a question ("[2023 OR 2024?]").
// Other brackets, such as "[sic]", "[AWS]" or "[CI/CD]", are content.
const PLACEHOLDER =
  /\[\s*(?:\.\.\.|…|(?:ROLES?|YEARS?|MONTH|TOPIC|SCHOOL|FILE|DEGREE|ISSUER|PROJECT|PHOTO|YOUR|WHY|OWN|EMAIL|CERTIFICATION|TO DO|E\.G\.)(?![A-Za-z]))[^\]]*\]|\[[^\]]*\?\s*\]/;

export function slug(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function cleanHeading(text: string): string {
  return text.replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
}

function stripMarkdown(text: string): string {
  return text.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
}

/** "**Label:** value" or "**Label**: value" → [label, value]; otherwise [null, text]. */
function splitLabel(text: string): [string | null, string] {
  const m = /^\*\*(.+?):\*\*\s*(.*)$/.exec(text) ?? /^\*\*(.+?)\*\*:\s*(.*)$/.exec(text);
  return m ? [stripMarkdown(m[1]), m[2].trim()] : [null, text.trim()];
}

/** Splits "money (rates, salary), family" on commas and semicolons outside brackets. */
function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of text) {
    if (ch === '(') depth++;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if ((ch === ',' || ch === ';') && depth === 0) {
      parts.push(current);
      current = '';
    } else current += ch;
  }
  parts.push(current);
  return parts;
}

/** Id for an item without a label: its first words, so reordering items keeps the id. */
function textId(text: string): string {
  return slug(stripMarkdown(text).split(/\s+/).slice(0, 6).join(' ')) || 'item';
}

export function compileContent(markdown: string): CompiledContent {
  const passages: Passage[] = [];
  const offLimits: string[] = [];
  const usedIds = new Set<string>();

  let sectionKey = '';
  let sectionTitle = '';
  let sub: { id: string; title: string; skipped: boolean } | null = null;
  let tableSkipped = false;
  let tableHeader: string[] | null = null;
  // A labelled item with no value ("**Responsibilities:**") whose points follow, indented.
  let parent: { label: string; skipped: boolean; count: number } | null = null;

  const addPassage = (label: string | null, text: string, idTail?: string) => {
    const kind = SECTION_KIND[sectionKey];
    if (kind !== 'cv' && kind !== 'personal' && kind !== 'opinion') return;
    const base = [SECTION_ID[sectionKey] ?? sectionKey, sub?.id, idTail ?? (label ? slug(label) : textId(text))]
      .filter(Boolean)
      .join('.');
    let id = base;
    for (let n = 2; usedIds.has(id); n++) id = `${base}-${n}`;
    usedIds.add(id);
    passages.push({
      id,
      kind,
      location: [sectionTitle, sub?.title].filter(Boolean).join(' · '),
      label: label ?? '',
      text: stripMarkdown(text),
    });
  };

  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();

    const section = /^##\s+(?:\d+\.\s*)?(.+)$/.exec(line);
    if (section && !line.startsWith('###')) {
      sectionTitle = cleanHeading(section[1]);
      sectionKey = slug(sectionTitle);
      sub = null;
      tableSkipped = false;
      tableHeader = null;
      parent = null;
      continue;
    }

    const subHeading = /^###\s+(.+)$/.exec(line);
    if (subHeading) {
      const title = cleanHeading(subHeading[1]);
      sub = { id: slug(title), title, skipped: CONFIRM.test(line) || PLACEHOLDER.test(title) };
      tableSkipped = false;
      tableHeader = null;
      parent = null;
      continue;
    }

    if (!line || line.startsWith('#') || !sectionKey) continue;
    if (sub?.skipped) continue;

    if (line.startsWith('|')) {
      const cells = line.slice(1, line.endsWith('|') ? -1 : undefined).split('|').map((c) => c.trim());
      if (cells.every((c) => /^:?-+:?$/.test(c))) continue; // separator row
      if (!tableHeader) {
        tableHeader = cells;
        continue;
      }
      if (tableSkipped || cells.some((c) => PLACEHOLDER.test(c) || CONFIRM.test(c))) continue;
      const [first, ...rest] = cells;
      const text = rest.map((c, i) => `${tableHeader?.[i + 1] ?? ''}: ${c}`).join('; ');
      addPassage(first, text);
      continue;
    }
    tableHeader = null;

    const item = /^(?:[-*]|\d+\.)\s+(.*)$/.exec(line);
    if (!item) {
      // Section 9 is one prose line: "Topics the assistant must decline ...: rates, family".
      if (SECTION_KIND[sectionKey] === 'off-limits' && !PLACEHOLDER.test(line) && !CONFIRM.test(line)) {
        const list = line.includes(':') ? line.slice(line.indexOf(':') + 1) : '';
        offLimits.push(...splitTopLevel(list).map(stripMarkdown).filter(Boolean));
      }
      // Other prose lines are notes to Jens. If one asks for confirmation, so does the table after it.
      tableSkipped = CONFIRM.test(line);
      continue;
    }

    const body = item[1];
    if (/^\s/.test(raw) && parent) {
      // An indented point under a labelled item: "experience.orise.responsibilities.2".
      parent.count++;
      if (parent.skipped || CONFIRM.test(body) || PLACEHOLDER.test(body)) continue;
      addPassage(parent.label, body, `${slug(parent.label)}.${parent.count}`);
      continue;
    }

    parent = null;
    const [label, value] = splitLabel(body);
    if (label !== null && !value) {
      parent = { label, skipped: CONFIRM.test(body) || PLACEHOLDER.test(body), count: 0 };
      continue;
    }
    if (CONFIRM.test(body) || PLACEHOLDER.test(body)) continue;

    if (SECTION_KIND[sectionKey] === 'off-limits') {
      offLimits.push(stripMarkdown(body));
      continue;
    }
    addPassage(label, value);
  }

  return { passages, offLimits };
}

/**
 * Reads the CONTENT.md copied next to the function at build time
 * (scripts/copy-content.mjs), falling back to the repository's docs folder.
 */
export function loadContent(): CompiledContent {
  const candidates = [
    path.resolve(__dirname, '../../content/CONTENT.md'),
    path.resolve(__dirname, '../../../docs/CONTENT.md'),
  ];
  const file = candidates.find((p) => existsSync(p));
  if (!file) throw new Error(`CONTENT.md not found in ${candidates.join(' or ')}`);
  return compileContent(readFileSync(file, 'utf8'));
}
