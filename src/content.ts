import { parse } from 'yaml';
import raw from '../docs/content.yaml?raw';

// The CV page's view of docs/content.yaml. Personal facts, opinions and settings are assistant only.

export interface Role {
  id: string;
  company: string;
  relation?: string;
  role: string;
  period: string;
  note?: string;
  built?: string;
  responsibilities?: string[];
  stack?: string[];
}

export interface SkillEntry {
  id: string;
  area: string;
  skills: string[];
  used_at: string;
}

export interface Degree {
  id: string;
  degree: string;
  school: string;
  period: string;
}

export interface Content {
  identity: { name: string; eyebrow: string; intro: string; cv_last_updated: string };
  experience: Role[];
  skills: SkillEntry[];
  education: Degree[];
  contact: { email: string; linkedin: string; github: string; call_to_action: string };
}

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

export function parseContent(yamlText: string): Content {
  return withoutDrafts(parse(yamlText)) as Content;
}

export const content = parseContent(raw);
