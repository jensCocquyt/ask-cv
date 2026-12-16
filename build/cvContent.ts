import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { HtmlTagDescriptor, Plugin } from 'vite';

// Only these sections of docs/content.json reach the browser. Personal facts, opinions and settings stay server side.
const CV_SECTIONS = ['identity', 'experience', 'skills', 'education', 'contact'];
const ID = 'virtual:cv-content';

function isDraft(value: unknown) {
  return typeof value === 'object' && value !== null && (value as { draft?: unknown }).draft === true;
}

function withoutDrafts<T>(value: T): T {
  if (Array.isArray(value)) return value.filter((item) => !isDraft(item)).map(withoutDrafts) as T;
  if (typeof value !== 'object' || value === null) return value;
  const kept = Object.entries(value).filter(([, item]) => !isDraft(item));
  return Object.fromEntries(kept.map(([key, item]) => [key, withoutDrafts(item)])) as T;
}

// Field by field, so a new field stays server side.
const FIELDS: Record<string, string[]> = {
  identity: ['name', 'eyebrow', 'intro', 'spoken_languages', 'cv_last_updated'],
  contact: ['email', 'linkedin', 'github', 'call_to_action'],
};

// Only the assistant reads these.
const ASSISTANT_ONLY: Record<string, string[]> = { skills: ['years', 'also_used', 'experience'] };

function pick(section: string, value: unknown) {
  const hidden = ASSISTANT_ONLY[section];
  if (hidden && Array.isArray(value)) {
    return value.map((entry) => Object.fromEntries(Object.entries(entry as object).filter(([key]) => !hidden.includes(key))));
  }
  const fields = FIELDS[section];
  if (!fields || !value) return value;
  const entry = value as Record<string, unknown>;
  return Object.fromEntries(fields.map((field) => [field, entry[field]]));
}

/** With the chat off, the intro ends with `intro_without_chat`'s line instead of pointing at the assistant. */
export function cvContent(data: Record<string, unknown>, chat = true) {
  const identity = data.identity as Record<string, unknown> | undefined;
  const source = chat || !identity ? data : { ...data, identity: { ...identity, intro: identity.intro_without_chat } };
  return withoutDrafts(Object.fromEntries(CV_SECTIONS.map((section) => [section, pick(section, source[section])])));
}

export function headTags(data: Record<string, unknown>, siteUrl?: string, chat = true): HtmlTagDescriptor[] {
  // Through cvContent, so a draft or a field that stays server side can't reach the tags.
  const cv = cvContent(data, chat);
  const { name, eyebrow, intro } = (cv.identity ?? {}) as Record<string, unknown>;
  if (![name, eyebrow, intro].every((field) => typeof field === 'string')) {
    throw new Error('content.json: identity needs a published name, eyebrow and intro for the head tags');
  }
  const title = `${name}, ${eyebrow}`;
  const meta = (attrs: Record<string, string>): HtmlTagDescriptor => ({ tag: 'meta', attrs, injectTo: 'head' });
  return [
    { tag: 'title', children: title, injectTo: 'head' },
    meta({ name: 'description', content: intro as string }),
    meta({ property: 'og:type', content: 'profile' }),
    meta({ property: 'og:title', content: title }),
    meta({ property: 'og:description', content: intro as string }),
    // The large card only with the image, which needs SITE_URL.
    meta({ name: 'twitter:card', content: siteUrl ? 'summary_large_image' : 'summary' }),
    ...(siteUrl ? linkTags(siteUrl, title) : []),
    personData(name as string, eyebrow as string, (cv.contact ?? {}) as Record<string, string>, siteUrl),
  ];
}

/** schema.org Person for search engines. The eyebrow reads "Job title · Place". */
function personData(name: string, eyebrow: string, contact: Record<string, string>, siteUrl?: string): HtmlTagDescriptor {
  const [jobTitle, place] = eyebrow.split(' · ');
  const person = {
    '@context': 'https://schema.org',
    '@type': 'Person',
    name,
    jobTitle,
    ...(place && { address: { '@type': 'PostalAddress', addressLocality: place } }),
    ...(siteUrl && { url: new URL('/', siteUrl).href }),
    sameAs: [contact.linkedin, contact.github].filter(Boolean),
  };
  // Escaped, so no text from the content file can close the script element.
  return {
    tag: 'script',
    attrs: { type: 'application/ld+json' },
    children: JSON.stringify(person).replace(/</g, '\\u003c'),
    injectTo: 'head',
  };
}

/** Canonical and og: URLs must be absolute, so only with SITE_URL. */
function linkTags(siteUrl: string, title: string): HtmlTagDescriptor[] {
  const home = new URL('/', siteUrl).href;
  return [
    { tag: 'link', attrs: { rel: 'canonical', href: home }, injectTo: 'head' },
    { tag: 'meta', attrs: { property: 'og:url', content: home }, injectTo: 'head' },
    // public/og-card.png, the share card (1200x630).
    { tag: 'meta', attrs: { property: 'og:image', content: new URL('/og-card.png', siteUrl).href }, injectTo: 'head' },
    { tag: 'meta', attrs: { property: 'og:image:width', content: '1200' }, injectTo: 'head' },
    { tag: 'meta', attrs: { property: 'og:image:height', content: '630' }, injectTo: 'head' },
    { tag: 'meta', attrs: { property: 'og:image:alt', content: `${title}: name, intro line and portrait` }, injectTo: 'head' },
  ];
}

/** `virtual:cv-content` is the CV subset of the content file. Also fills the head tags. */
export function cvContentPlugin(contentPath: string, siteUrl?: string, chat = true): Plugin {
  const file = resolve(contentPath);
  return {
    name: 'cv-content',
    transformIndexHtml: () => headTags(JSON.parse(readFileSync(file, 'utf8')), siteUrl, chat),
    resolveId: (id) => (id === ID ? `\0${ID}` : undefined),
    load(id) {
      if (id !== `\0${ID}`) return;
      this.addWatchFile(file);
      return `export default ${JSON.stringify(cvContent(JSON.parse(readFileSync(file, 'utf8')), chat))};`;
    },
  };
}
