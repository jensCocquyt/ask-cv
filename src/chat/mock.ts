// Canned replies for `npm run dev:mock`. Quotes come from docs/content.yaml; never part of the production build.
// Trigger words: "real-time", "outside"/"hobbies", a pasted vacancy, "fail", "weather", "limit". Anything else is "Not in the CV".
// mockSend: an email address with "fail" or "limit" in it gives that result.
import { parse } from 'yaml';
import raw from '../../docs/content.yaml?raw';
import type { ChatReply, Citation } from '../../api/src/chat/types';
import { noAnswer, type Question } from './api';
import { QUESTIONS_PER_VISIT, limitText } from './copy';

const content = parse(raw);
const orise = content.experience.find((e: { id: string }) => e.id === 'orise');
const hobbies = content.personal.find((p: { id: string }) => p.id === 'hobbies');

const cite = (n: number, passageId: string, location: string, text: string): Citation => ({ n, passageId, location, text });

function reply(tag: ChatReply['tag'], answer: string, extra: Partial<ChatReply> = {}): ChatReply {
  return { tag, answer, citations: [], requirements: [], suggestions: [], ...extra };
}

function answerFor({ message, pasted }: Question): ChatReply {
  if (pasted) {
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
    return reply('from_cv', 'Yes. At Orise he built a real-time monitoring platform for industrial machines, with the data flows on SignalR and Event Hub.', {
      citations: [
        cite(1, 'experience.orise.built', 'Experience · Orise', orise.built),
        cite(2, 'experience.orise.responsibilities', 'Experience · Orise', orise.responsibilities[4]),
      ],
      suggestions: ['Which stack did he use there?', 'Did he set up the architecture?'],
    });
  }
  if (/outside|hobb/i.test(message)) return reply('personal', `In his words: "${hobbies.text}"`, { suggestions: ['What music does he like?'] });
  if (/fail/i.test(message)) return noAnswer;
  if (/weather/i.test(message)) return reply('outside', "I only answer questions about Jens: his work, his skills and what he's like to work with.", { suggestions: ['Has he built anything real-time?', 'Who is he outside work?'] });
  if (/limit/i.test(message)) return reply('limit', limitText(QUESTIONS_PER_VISIT));
  return reply('not_in_cv', "The CV doesn't say. That one is for Jens.");
}

export async function mockChat(question: Question): Promise<ChatReply> {
  await new Promise((resolve) => setTimeout(resolve, 900));
  return answerFor(question);
}

/** An address with "fail" in it fails, with "limit" hits the per-visit limit. */
export async function mockSend(email: string): Promise<'sent' | 'limit' | 'failed'> {
  await new Promise((resolve) => setTimeout(resolve, 600));
  return /fail/.test(email) ? 'failed' : /limit/.test(email) ? 'limit' : 'sent';
}
