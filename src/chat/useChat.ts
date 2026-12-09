import { useEffect, useReducer, type Dispatch } from 'react';
import type { ChatReply } from '@api/chat/types';
import { isReply, noAnswer, postChat } from './api';
import { NO_ANSWER, PAGE_TIMED_OUT } from './copy';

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
  /** Counts up on "Start over", so the server starts a new history. */
  conversation: number;
}

type Action = { type: 'ask'; question?: VisitorMessage } | { type: 'text'; text: string } | { type: 'reply'; reply: ChatReply } | { type: 'reset' };

const KEY = 'ask-jens.visit';

export function loadVisit(): Visit {
  const empty = { messages: [], limited: false, pending: false, writing: '', conversation: 0 };
  try {
    const saved: Visit | null = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
    if (!saved || !Array.isArray(saved.messages) || !saved.messages.every(isMessage)) return empty;
    // A reload while waiting lost the reply: show it as failed, so "Try again" picks the question up.
    const lost = !saved.limited && saved.messages.at(-1)?.role === 'visitor';
    const conversation = Number.isInteger(saved.conversation) ? saved.conversation : 0;
    return { ...saved, conversation, pending: false, writing: '', messages: lost ? [...saved.messages, { role: 'assistant', reply: noAnswer }] : saved.messages };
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
      return { ...visit, messages: [], writing: '', conversation: visit.conversation + 1 };
  }
}

const RETRIED = new Set([NO_ANSWER, PAGE_TIMED_OUT]);

/** Sends a new question, or with no question retries the last one. */
async function ask(visit: Visit, dispatch: Dispatch<Action>, question?: VisitorMessage) {
  if (visit.pending || visit.limited) return;
  const messages = question ? [...visit.messages, question] : withoutFailedReply(visit.messages);
  const last = messages.at(-1);
  if (last?.role !== 'visitor') return;

  dispatch({ type: 'ask', question });
  const onText = (text: string) => dispatch({ type: 'text', text });
  let reply = await postChat({ message: last.text, conversation: visit.conversation }, onText);
  // A failed or timed-out answer is asked once more before the visitor sees it (Jens, 2026-12-09). Not "Lots of
  // questions" or a blocked bot check: asking again at once won't help there.
  if (RETRIED.has(reply.answer)) {
    dispatch({ type: 'ask' });
    reply = await postChat({ message: last.text, conversation: visit.conversation }, onText);
  }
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
