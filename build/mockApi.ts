// `npm run dev:mock`: canned answers on /api, so the chat works without Foundry keys. Quotes come from docs/content.json.
// Trigger words: "chatbot", "real-time", "outside"/"hobbies", "fit"/"vacancy", "fail", "weather", "limit". Anything else is "Not in the CV".
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import content from '../docs/content.json';
import type { ChatReply } from '../api/src/chat/types';
import { FIXED, NO_ANSWER, limitText } from '../api/src/chat/copy';

const QUESTIONS = content.settings.questions_per_visit;
const hobbies = content.personal.find((p) => p.id === 'hobbies')!;
const thisSite = content.personal.find((p) => p.id === 'this-site')!;
// The function sends its own messages whole; only the answer model's text streams.
const WHOLE = new Set(['outside', 'no_answer', 'limit']);

function reply(tag: ChatReply['tag'], answer: string, extra: Partial<ChatReply> = {}): ChatReply {
  return { tag, answer, requirements: [], suggestions: [], ...extra };
}

function answerFor(message: string): ChatReply {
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
  if (/fail/i.test(message)) return reply('no_answer', NO_ANSWER);
  if (/weather/i.test(message)) return reply('outside', FIXED.en.outside, { suggestions: FIXED.en.tryInstead });
  if (/limit/i.test(message)) return reply('limit', limitText(QUESTIONS));
  if (/^praat|can you (speak|answer) in/i.test(message)) return reply('assistant', 'I answer in English or Dutch.');
  return reply('not_in_cv', 'No idea, honestly.');
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const send = (res: ServerResponse, event: object) => res.write(`data: ${JSON.stringify(event)}\n\n`);

async function chat(req: IncomingMessage, res: ServerResponse) {
  let body = '';
  for await (const chunk of req) body += chunk;
  const answer = answerFor(JSON.parse(body).message);
  res.setHeader('Content-Type', 'text/event-stream');
  await wait(600);
  if (!WHOLE.has(answer.tag)) {
    for (const text of answer.answer.match(/\S+\s*/g) ?? []) {
      send(res, { text });
      await wait(40);
    }
  }
  send(res, { reply: answer });
  res.end();
}

export function mockApiPlugin(): Plugin {
  return {
    name: 'mock-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/health', (_req, res) => res.end());
      server.middlewares.use('/api/visit', (_req, res) => res.end(JSON.stringify({ visit: 'mock', questions: QUESTIONS })));
      server.middlewares.use('/api/chat', (req, res) => void chat(req, res));
    },
  };
}
