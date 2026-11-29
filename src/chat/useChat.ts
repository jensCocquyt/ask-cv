import { useEffect, useReducer, type Dispatch } from 'react';
import type { ChatReply, Turn } from '../../api/src/chat/types';
import { isReply, noAnswer, postChat } from './api';

export type VisitorMessage = { role: 'visitor'; text: string };
export type Message = VisitorMessage | { role: 'assistant'; reply: ChatReply };

/** One visit: kept in sessionStorage, so it survives closing the chat and reloading the tab. */
export interface Visit {
  messages: Message[];
  /** The function answered "Limit reached". "Start over" keeps it. */
  limited: boolean;
  pending: boolean;
  /** The answer so far, while it is being written. */
  writing: string;
}

type Action = { type: 'ask'; question?: VisitorMessage } | { type: 'text'; text: string } | { type: 'reply'; reply: ChatReply } | { type: 'reset' };

const KEY = 'ask-jens.visit';
const HISTORY_MESSAGES = 6;
// Declined or failed answers say nothing the next question can build on.
const SKIP_IN_HISTORY = new Set<ChatReply['tag']>(['no_answer', 'outside', 'limit']);

export function loadVisit(): Visit {
  const empty = { messages: [], limited: false, pending: false, writing: '' };
  try {
    const saved: Visit | null = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
    if (!saved || !Array.isArray(saved.messages) || !saved.messages.every(isMessage)) return empty;
    // A reload while waiting lost the reply: show it as failed, so "Try again" picks the question up.
    const lost = !saved.limited && saved.messages.at(-1)?.role === 'visitor';
    return { ...saved, pending: false, writing: '', messages: lost ? [...saved.messages, { role: 'assistant', reply: noAnswer }] : saved.messages };
  } catch {
    return empty;
  }
}

function isMessage(m: Message) {
  return m?.role === 'visitor' ? typeof m.text === 'string' : m?.role === 'assistant' && isReply(m.reply);
}

function saveVisit(visit: Visit) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(visit));
  } catch {
    // Private mode or storage full: the visit still works, it just doesn't survive a reload.
  }
}

/** The earlier question/answer pairs worth sending with a new question, oldest first. */
export function historyOf(messages: Message[]): Turn[] {
  const turns: Turn[] = [];
  messages.forEach((m, i) => {
    const next = messages[i + 1];
    if (m.role === 'visitor' && next?.role === 'assistant' && !SKIP_IN_HISTORY.has(next.reply.tag)) {
      turns.push({ role: 'visitor', text: m.text }, { role: 'assistant', text: next.reply.answer });
    }
  });
  return turns.slice(-HISTORY_MESSAGES);
}

/** Drops a trailing "No answer", so a retry asks the same question again. */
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
      if (action.reply.tag === 'limit') return { ...visit, pending: false, writing: '', limited: true };
      return { ...visit, pending: false, writing: '', messages: [...visit.messages, { role: 'assistant', reply: action.reply }] };
    case 'reset':
      return { ...visit, messages: [], writing: '' };
  }
}

/** Sends a new question, or with no question retries the last one. */
async function ask(visit: Visit, dispatch: Dispatch<Action>, question?: VisitorMessage) {
  if (visit.pending || visit.limited) return;
  const messages = question ? [...visit.messages, question] : withoutFailedReply(visit.messages);
  const last = messages.at(-1);
  if (last?.role !== 'visitor') return;

  dispatch({ type: 'ask', question });
  const reply = await postChat({ message: last.text, history: historyOf(messages.slice(0, -1)) }, (text) => dispatch({ type: 'text', text }));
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
