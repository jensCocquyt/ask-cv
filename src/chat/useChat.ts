import { useEffect, useReducer, type Dispatch } from 'react';
import type { ChatReply } from '@api/chat/types';
import { isReply, noAnswer, postChat } from './api';

export type VisitorMessage = { role: 'visitor'; text: string };
export type Message = VisitorMessage | { role: 'assistant'; reply: ChatReply };

/** Kept in sessionStorage, so it survives a reload. */
interface Visit {
  messages: Message[];
  /** Set by a limit reply, with its text. A visit limit lasts; a pause (per-IP or daily limit) ends with "Start over" or a reload. */
  stopped?: { tag: 'limit' | 'paused'; note: string };
  pending: boolean;
  writing: string;
  /** Counts up on "Start over". */
  conversation: number;
}

type Action =
  { type: 'ask'; question?: VisitorMessage } | { type: 'text'; text: string } | { type: 'reply'; reply: ChatReply } | { type: 'reset' };

const KEY = 'ask-jens.visit';

export function loadVisit(): Visit {
  const empty = { messages: [], pending: false, writing: '', conversation: 0 };
  try {
    const saved: Visit | null = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
    if (!saved || !Array.isArray(saved.messages) || !saved.messages.every(isMessage)) return empty;
    const stopped = lasting(saved.stopped);
    // A reload while waiting lost the reply: show it as failed, so "Try again" picks the question up.
    const lost = !stopped && saved.messages.at(-1)?.role === 'visitor';
    const messages: Message[] = lost ? [...saved.messages, { role: 'assistant', reply: noAnswer }] : saved.messages;
    const conversation = Number.isInteger(saved.conversation) ? saved.conversation : 0;
    return { messages, stopped, conversation, pending: false, writing: '' };
  } catch {
    return empty;
  }
}

/** Only a visit limit outlasts a reload or "Start over". */
function lasting(stopped: Visit['stopped']): Visit['stopped'] {
  return stopped?.tag === 'limit' && typeof stopped.note === 'string' ? stopped : undefined;
}

function isMessage(m: Message) {
  return m?.role === 'visitor' ? typeof m.text === 'string' : m?.role === 'assistant' && isReply(m.reply);
}

function saveVisit(visit: Visit) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(visit));
  } catch {
    // Private mode or full storage: the visit just doesn't survive a reload.
  }
}

function withoutFailedReply(messages: Message[]): Message[] {
  const last = messages.at(-1);
  return last?.role === 'assistant' && last.reply.tag === 'no_answer' ? messages.slice(0, -1) : messages;
}

function reduce(visit: Visit, action: Action): Visit {
  switch (action.type) {
    case 'ask':
      return action.question
        ? { ...visit, pending: true, writing: '', messages: [...visit.messages, action.question] }
        : { ...visit, pending: true, writing: '', messages: withoutFailedReply(visit.messages) };
    case 'text':
      return { ...visit, writing: visit.writing + action.text };
    case 'reply':
      // The limit message is the panel's own, shown once below the conversation.
      if (action.reply.tag === 'limit' || action.reply.tag === 'paused') {
        return { ...visit, pending: false, writing: '', stopped: { tag: action.reply.tag, note: action.reply.answer } };
      }
      return { ...visit, pending: false, writing: '', messages: [...visit.messages, { role: 'assistant', reply: action.reply }] };
    case 'reset':
      return { ...visit, stopped: lasting(visit.stopped), messages: [], writing: '', conversation: visit.conversation + 1 };
  }
}

/** With no question, retries the last one. */
async function ask(visit: Visit, dispatch: Dispatch<Action>, question?: VisitorMessage) {
  if (visit.pending || visit.stopped) return;
  const messages = question ? [...visit.messages, question] : withoutFailedReply(visit.messages);
  const last = messages.at(-1);
  if (last?.role !== 'visitor') return;

  dispatch({ type: 'ask', question });
  const reply = await postChat({ message: last.text, conversation: visit.conversation }, (text) => dispatch({ type: 'text', text }));
  dispatch({ type: 'reply', reply });
}

export function useChat() {
  const [visit, dispatch] = useReducer(reduce, undefined, loadVisit);
  useEffect(() => saveVisit(visit), [visit]);

  return {
    visit,
    send: (text: string) => ask(visit, dispatch, { role: 'visitor', text }),
    retry: () => ask(visit, dispatch),
    startOver: () => dispatch({ type: 'reset' }),
  };
}
