// Chat copy from DESIGN.md 7 and 10. Settings mirror docs/content.json (copy.test.ts keeps them in sync).

export const EMAIL = 'cocquytjens@gmail.com';
export const QUESTIONS_PER_VISIT = 30;
export const RETENTION_DAYS = 30;
/** The API's MAX_MESSAGE_CHARS default; room for a vacancy pasted into the question. Change both together if that app setting is overridden. */
export const MAX_MESSAGE_CHARS = 12_000;
export const PRIVACY =
  "The assistant on this site is an AI model, hosted on Microsoft Azure. When you ask it something, your question goes to that model to get an answer. I keep the questions for 30 days so I can see what people ask and improve the answers, and then they're deleted. I don't store your name or track you across other sites. Questions about your data: cocquytjens@gmail.com.";

export const WELCOME =
  "Hi. I've read Jens's CV and a few things he approved beyond it. Ask about his work, paste a vacancy to see where he fits and where he doesn't, or ask what he's like outside work.";
export const WELCOME_MARKS = 'When an answer comes from the CV, I mark the passage on the left.';
export const STARTERS = ['Has he built anything real-time?', 'Would Jens fit our team?', 'Who is he outside work?'];
export const NO_ANSWER = "I couldn't get an answer just now. Your question is still here, so you can try again.";
export const limitText = (questions: number) =>
  `That's the limit for one visit: ${questions} questions. The CV is all still here, and Jens answers email himself.`;

export const TAGS = {
  from_cv: ['From the CV', 'tag--cv'],
  checked_against_cv: ['Checked against the CV', 'tag--cv'],
  not_in_cv: ['Not in the CV', 'tag--missing'],
  personal: ['Personal, kept out of the CV', 'tag--personal'],
  outside: ['Outside what I do', 'tag--personal'],
  no_answer: ['No answer', 'tag--missing'],
  welcome: ['AI assistant', 'tag--status'],
  waiting: ['Reading the CV', 'tag--status'],
  limit: ['Limit reached', 'tag--personal'],
} as const;

export type PanelTag = keyof typeof TAGS;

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
