// Canned replies for `npm run dev:mock`. Quotes come from docs/content.json; never part of the production build.
// Trigger words: "chatbot", "real-time", "outside"/"hobbies", "fit"/"vacancy", "fail", "weather", "limit". Anything else is "Not in the CV".
import content from '../../docs/content.json';
import type { ChatReply } from '@api/chat/types';
import { noAnswer, type Question } from './api';
import { OUTSIDE, TRY_INSTEAD } from '@api/chat/copy';
import { QUESTIONS_PER_VISIT, limitText } from './copy';

const hobbies = content.personal.find((p) => p.id === 'hobbies')!;
const thisSite = content.personal.find((p) => p.id === 'this-site')!;

function reply(tag: ChatReply['tag'], answer: string, extra: Partial<ChatReply> = {}): ChatReply {
  return { tag, answer, requirements: [], suggestions: [], ...extra };
}

function answerFor({ message }: Question): ChatReply {
  if (/\bfit|vacancy/i.test(message)) {
    return reply('checked_against_cv', 'A good part of this vacancy is backed by the CV. One requirement has nothing behind it.', {
      requirements: [
        { text: 'Angular and TypeScript', evidence: 'backed' },
        { text: 'Azure', evidence: 'backed' },
        { text: 'React', evidence: 'thin' },
        { text: 'Kubernetes', evidence: 'none' },
      ],
    });
  }
  if (/chatbot/i.test(message)) return reply('personal', `In his words: "${thisSite.text}"`);
  if (/real-?time/i.test(message)) {
    return reply('from_cv', 'Yes. At Orise he works on a **near real-time monitoring platform** for industrial machines:\n- telemetry ingestion in .NET, stored in ADX\n- live data flows on SignalR and Event Hub');
  }
  if (/outside|hobb/i.test(message)) return reply('personal', `In his words: "${hobbies.text}"`);
  if (/fail/i.test(message)) return noAnswer;
  if (/weather/i.test(message)) return reply('outside', OUTSIDE, { suggestions: TRY_INSTEAD });
  if (/limit/i.test(message)) return reply('limit', limitText(QUESTIONS_PER_VISIT));
  if (/^praat|can you (speak|answer) in/i.test(message)) return reply('assistant', 'I answer in English, Dutch or French.');
  return reply('not_in_cv', 'No idea, honestly.');
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Writes the answer word by word, like the real function does. */
export async function mockChat(question: Question, onText: (text: string) => void): Promise<ChatReply> {
  const reply = answerFor(question);
  await wait(600);
  // Only the answer model's text comes in pieces; the function's own messages come whole.
  if (['outside', 'no_answer', 'limit'].includes(reply.tag)) return reply;
  for (const word of reply.answer.match(/\S+\s*/g) ?? []) {
    onText(word);
    await wait(40);
  }
  return reply;
}
