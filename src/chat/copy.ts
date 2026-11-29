// Chat copy from DESIGN.md 7 and 10. Settings mirror docs/content.json (copy.test.ts keeps them in sync).

export const EMAIL = 'cocquytjens@gmail.com';
export const QUESTIONS_PER_VISIT = 30;
export const RETENTION_DAYS = 30;
/** The API's MAX_MESSAGE_CHARS default; room for a vacancy pasted into the question. Change both together if that app setting is overridden. */
export const MAX_MESSAGE_CHARS = 12_000;
/** ChatPanel turns "contact me" into an email link. */
export const PRIVACY =
  "The assistant on this site is an AI model hosted on Microsoft Azure. Your question is sent to that model to generate an answer. Questions are kept for 30 days to improve the answers, then deleted. I don't store your name or track you across other sites. For questions about your data, contact me.";
/** Follows PRIVACY. Cloudflare requires a link to this addendum for an Invisible Turnstile widget. */
export const TURNSTILE_PRIVACY = {
  before: "A Cloudflare Turnstile check runs in the background to keep bots out (see Cloudflare's ",
  link: 'Turnstile Privacy Addendum',
  url: 'https://www.cloudflare.com/turnstile-privacy-policy/',
  after: ').',
};

export const STARTERS = ['Has he built anything real-time?', 'Would Jens fit our team?', 'Who is he outside work?'];
export const NO_ANSWER = "I couldn't get an answer just now. Your question is still here, so you can try again.";
export const limitText = (questions: number) =>
  `That's the limit for one visit: ${questions} questions. The CV is all still here, and Jens answers email himself.`;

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
