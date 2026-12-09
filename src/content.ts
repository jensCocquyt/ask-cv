import cv from 'virtual:cv-content';

// The CV subset of docs/content.json, built by build/cvContent.ts. Drafts are already removed.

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
  /** For the assistant only: the site shows `skills`, not these. */
  also_used?: string[];
  /** For the assistant's job match; drafts never get here (build/cvContent.ts drops them). */
  years?: string;
}

export interface Degree {
  id: string;
  degree: string;
  school: string;
  period: string;
}

export interface Content {
  identity: { name: string; eyebrow: string; intro: string; spoken_languages: string[]; cv_last_updated: string };
  experience: Role[];
  skills: SkillEntry[];
  education: Degree[];
  contact: { email: string; linkedin: string; github: string; call_to_action: string };
}

export const content = cv as Content;
