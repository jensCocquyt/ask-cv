// Canned replies for `npm run dev:mock`. Quotes come from docs/content.json; never part of the production build.
// Trigger words: "real-time", "outside"/"hobbies", "fit"/"vacancy", "fail", "weather", "limit". Anything else is "Not in the CV".
import content from '../../docs/content.json';
import type { ChatReply, Citation } from '../../api/src/chat/types';
import { noAnswer, type Question } from './api';
import { QUESTIONS_PER_VISIT, limitText } from './copy';

const orise = content.experience.find((e) => e.id === 'orise')!;
const hobbies = content.personal.find((p) => p.id === 'hobbies')!;

const cite = (n: number, passageId: string, location: string, text: string): Citation => ({ n, passageId, location, text });

function reply(tag: ChatReply['tag'], answer: string, extra: Partial<ChatReply> = {}): ChatReply {
  return { tag, answer, citations: [], requirements: [], suggestions: [], ...extra };
}

function answerFor({ message }: Question): ChatReply {
  if (/\bfit|vacancy/i.test(message)) {
    return reply('checked_against_cv', 'A good part of this vacancy is backed by the CV. One requirement has nothing behind it.', {
      requirements: [
        { ref: 'R1', text: 'Angular and TypeScript', evidence: 'backed', passageIds: ['experience.orise.stack'] },
        { ref: 'R2', text: 'Azure', evidence: 'backed', passageIds: ['skills.cloud-azure'] },
        { ref: 'R3', text: 'React', evidence: 'thin', passageIds: ['skills.frontend-react'] },
        { ref: 'R4', text: 'Kubernetes', evidence: 'none', passageIds: [] },
      ],
      suggestions: ['What did he build at Orise?'],
    });
  }
  if (/real-?time/i.test(message)) {
    return reply('from_cv', 'Yes. At Orise he built a **real-time monitoring platform** for industrial machines:\n- telemetry ingestion in .NET, stored in ADX\n- live data flows on SignalR and Event Hub', {
      citations: [
        cite(1, 'experience.orise.built', 'Experience · Orise', orise.built!),
        cite(2, 'experience.orise.responsibilities', 'Experience · Orise', orise.responsibilities![3]),
      ],
      suggestions: ['Which stack did he use there?', 'Did he set up the architecture?'],
    });
  }
  if (/outside|hobb/i.test(message)) return reply('personal', `In his words: "${hobbies.text}"`, { suggestions: ['What music does he like?'] });
  if (/fail/i.test(message)) return noAnswer;
  if (/weather/i.test(message)) return reply('outside', "I only answer questions about Jens: his work, his skills and what he's like to work with.", { suggestions: ['Has he built anything real-time?', 'Who is he outside work?'] });
  if (/limit/i.test(message)) return reply('limit', limitText(QUESTIONS_PER_VISIT));
  return reply('not_in_cv', "That isn't on his CV.");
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
