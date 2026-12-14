import cv from 'virtual:cv-content';

// The CV sections of docs/content.json, without drafts and assistant-only fields (build/cvContent.ts).

type ContentFile = typeof import('../docs/content.json');

export type Role = ContentFile['experience'][number];
export type SkillEntry = Omit<ContentFile['skills'][number], 'years' | 'also_used' | 'experience'>;
export type Degree = ContentFile['education'][number];

export interface Cv {
  identity: Pick<ContentFile['identity'], 'name' | 'eyebrow' | 'intro' | 'spoken_languages' | 'cv_last_updated'>;
  experience: Role[];
  skills: SkillEntry[];
  education: Degree[];
  contact: ContentFile['contact'];
}

export const content = cv;
