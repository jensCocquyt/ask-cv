import type { Lang } from '@api/chat/language';
// Chat copy from DESIGN.md 7 and 10. Settings mirror docs/content.json (copy.test.ts keeps them in sync).

export const EMAIL = 'cocquytjens@gmail.com';
export const QUESTIONS_PER_VISIT = 30;
export const RETENTION_DAYS = 30;
/** Ends with "contact me.", which ChatPanel shows as an email link (see PRIVACY_BEFORE_LINK). */
export const PRIVACY =
  "The assistant on this site is an AI model hosted on Microsoft Azure. Your question is sent to that model to generate an answer. Questions are kept for 30 days to improve the answers, then deleted. If you paste a link to a job page, the site fetches that page to read the job description. I don't store your name or track you across other sites. For questions about your data, contact me.";
export const PRIVACY_LINK = 'contact me';
export const PRIVACY_BEFORE_LINK = PRIVACY.slice(0, -`${PRIVACY_LINK}.`.length);
/** Follows PRIVACY. Cloudflare requires a link to this addendum for an Invisible Turnstile widget. */
export const TURNSTILE_PRIVACY = {
  before: "A Cloudflare Turnstile check runs in the background to keep bots out (see Cloudflare's ",
  link: 'Turnstile Privacy Addendum',
  url: 'https://www.cloudflare.com/turnstile-privacy-policy/',
  after: ').',
};

/** Before the dots while the answer is on its way. */
export const THINKING = 'Thinking';

/** In place of THINKING while a question with a link waits: reading the page is the slow part. */
export const READING_LINK = 'Reading the link';

/** Takes the place of THINKING when the answer takes longer than usual. The dots follow it on screen. */
export const SLOW_WAIT = "Reading Jens's CV";

/** The only URLs an answer may turn into links: the ones in content.json passages (copy.test.ts checks), with the
 * short text shown instead of the URL, so a long URL doesn't break mid-word. In the answer's language (Jens, 2026-12-09). */
export const LINK_TEXT: Record<Lang, Record<string, string>> = {
  en: {
    'https://github.com/jensCocquyt/ask-cv': 'ask-cv on GitHub',
    'https://www.discogs.com/user/jens.cocquyt/collection': 'his Discogs collection',
  },
  nl: {
    'https://github.com/jensCocquyt/ask-cv': 'ask-cv op GitHub',
    'https://www.discogs.com/user/jens.cocquyt/collection': 'zijn Discogs-collectie',
  },
};
export const LINKS = Object.keys(LINK_TEXT.en);

export const STARTERS = ['How did he build this chatbot?', 'Would Jens fit our team?', 'Who is he outside work?'];
// One copy of the texts the API sends too.
export { MAX_MESSAGE_CHARS, NO_ANSWER, limitText } from '@api/chat/copy';
/** Shown instead of NO_ANSWER when the Cloudflare check can't run: trying again alone won't help. */
export const BOT_CHECK_FAILED = "The bot check didn't load, so I can't answer. A content blocker may be stopping it.";

/** Mail clients drop or refuse mailto links much past 2000 characters, so a long body is cut (visibly, in the draft). */
const MAX_MAILTO = 1900;

export function mailto(subject: string, body = '') {
  const start = `mailto:${EMAIL}?subject=${encodeURIComponent(subject)}&body=`;
  let chars = Array.from(body); // whole code points, so a cut never splits an emoji
  let text = body;
  while (start.length + encodeURIComponent(text).length > MAX_MAILTO) {
    chars = chars.slice(0, Math.floor(chars.length * 0.9));
    text = `${chars.join('')}…`;
  }
  return start + encodeURIComponent(text);
}
