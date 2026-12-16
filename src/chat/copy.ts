import type { Lang } from '@api/chat/language';
// Settings mirror docs/content.json; copy.test.ts keeps them in sync.

export const EMAIL = 'cocquytjens@gmail.com';
export const RETENTION_DAYS = 30;
/** Ends with "contact me.", which ChatPanel turns into an email link. */
export const PRIVACY =
  "The assistant on this site is an AI model hosted on Microsoft Azure. Your question is sent to that model to generate an answer. Questions are kept for 30 days to improve the answers, then deleted. If you paste a link to a job page, the site fetches that page to read the job description. Please leave out confidential details: what you type is stored with your question. I don't store your name or track you across other sites. For questions about your data, contact me.";
export const PRIVACY_LINK = 'contact me';
export const PRIVACY_BEFORE_LINK = PRIVACY.slice(0, -`${PRIVACY_LINK}.`.length);
/** Cloudflare requires this link for an Invisible Turnstile widget. */
export const TURNSTILE_PRIVACY = {
  before: "A Cloudflare Turnstile check runs in the background to keep bots out (see Cloudflare's ",
  link: 'Turnstile Privacy Addendum',
  url: 'https://www.cloudflare.com/turnstile-privacy-policy/',
  after: ').',
};

export const THINKING = 'Thinking';

export const READING_LINK = 'Reading the link';

export const SLOW_WAIT = "Reading Jens's CV";

/** The only URLs an answer may link (copy.test.ts checks), shown as short text so a long URL doesn't break mid-word. */
export const LINK_TEXT: Record<Lang, Record<string, string>> = {
  en: {
    'https://github.com/jensCocquyt/ask-cv': 'ask-cv on GitHub',
    'https://www.discogs.com/user/jens.cocquyt/collection': 'his Discogs collection',
    'https://www.linkedin.com/in/jenscocquyt/': 'his LinkedIn profile',
    'https://github.com/jensCocquyt/': 'his GitHub profile',
  },
  nl: {
    'https://github.com/jensCocquyt/ask-cv': 'ask-cv op GitHub',
    'https://www.discogs.com/user/jens.cocquyt/collection': 'zijn Discogs-collectie',
    'https://www.linkedin.com/in/jenscocquyt/': 'zijn LinkedIn-profiel',
    'https://github.com/jensCocquyt/': 'zijn GitHub-profiel',
  },
};
export const LINKS = Object.keys(LINK_TEXT.en);

export const STARTERS = ['What does Jens do at Orise?', 'How did he build this chatbot?', 'Check a job link against his CV'];
export { MAX_MESSAGE_CHARS, NO_ANSWER } from '@api/chat/replies';
/** The API turned the message down (a 400: empty, too long, or a malformed request): asking the same again won't help. */
export const INVALID_MESSAGE = "I couldn't take that message. Try a shorter one, or put it differently.";
export const BOT_CHECK_FAILED = "The bot check didn't load, so I can't answer. A content blocker may be stopping it.";

/** Mail clients refuse mailto links much past 2000 characters, so a long body is cut. */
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
