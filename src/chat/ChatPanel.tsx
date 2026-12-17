import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import type { ChatReply, Evidence, Requirement } from '@api/chat/types';
import {
  EMAIL,
  MAX_MESSAGE_CHARS,
  PRIVACY_BEFORE_LINK,
  PRIVACY_LINK,
  READING_LINK,
  SLOW_WAIT,
  STARTERS,
  THINKING,
  TURNSTILE_PRIVACY,
  mailto,
} from './copy';
import { isLinkQuestion } from '@api/jobfit/links';
import { guessLanguage, type Lang } from '@api/chat/language';
import { warmUp } from './api';
import { Markdown } from './Markdown';
import type { Message, useChat } from './useChat';

type ChatState = ReturnType<typeof useChat>;

// In the answer's language, like the requirements the fit check writes.
const GROUPS: Record<Lang, [Evidence, string][]> = {
  en: [
    ['backed', 'Covered by his CV'],
    ['thin', 'Partly covered'],
    ['none', 'Not in his work so far'],
  ],
  nl: [
    ['backed', 'Gedekt door zijn cv'],
    ['thin', 'Deels gedekt'],
    ['none', 'Komt niet voor in zijn werk'],
  ],
};

interface ChatPanelProps {
  chat: ChatState;
  /** Kept by the parent, so a half-typed message survives closing the chat. */
  draft: string;
  onDraft: (text: string) => void;
  onClose: () => void;
}

export function ChatPanel({ chat, draft, onDraft, onClose }: ChatPanelProps) {
  const { visit, send, retry, startOver } = chat;
  const panel = useRef<HTMLElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const { stopped } = visit;
  const limited = Boolean(stopped);
  const last = visit.messages.at(-1);
  const waiting = visit.pending && !visit.writing;
  const slow = useSlowWait(waiting);
  const waitLabel = last?.role === 'visitor' && isLinkQuestion(last.text) ? READING_LINK : slow ? SLOW_WAIT : THINKING;

  useEffect(warmUp, []);
  useFitVisibleArea(panel);

  // The button unmounts with the conversation, so focus goes to the message box instead of the page.
  function restart() {
    startOver();
    document.getElementById('chat-message')?.focus();
  }

  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [visit.messages.length, visit.pending, visit.writing, limited]);

  // On the window, so Escape also works when focus is on the page or a disabled box.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <aside className="chat" aria-label="Ask my CV" ref={panel}>
      <header className="chat__header">
        <h2 className="chat__title">Ask my CV</h2>
        {visit.messages.length > 0 && (
          <button type="button" className="chat__restart" disabled={visit.pending} onClick={restart}>
            <RestartIcon />
            Start over
          </button>
        )}
        <button type="button" className="chat__close" aria-label="Close" onClick={onClose}>
          <CloseIcon />
        </button>
      </header>

      <p className="chat__intro">Let's see how well an LLM knows my CV.</p>

      <div className="chat__log" role="log" ref={log}>
        {visit.messages.length === 0 && <Suggestions items={STARTERS} onPick={send} />}

        {visit.messages.map((m, i) =>
          m.role === 'visitor' ? (
            <VisitorMessage key={i} text={m.text} />
          ) : (
            <Reply key={i} reply={m.reply} question={questionBefore(visit.messages, i)} latest={m === last} onRetry={retry} onAsk={send} />
          ),
        )}

        {waiting && <Waiting label={waitLabel} />}
        {/* Hidden from screen readers while it grows: the status below says so, then they hear the finished answer once. */}
        {visit.pending && visit.writing && (
          <div className="bubble bubble--ai bubble--writing" aria-hidden="true">
            <Markdown text={visit.writing} />
          </div>
        )}
        {stopped && (
          <AssistantMessage>
            <p>{stopped.note}</p>
            <a href={mailto('A question about your CV')}>Email Jens</a>
          </AssistantMessage>
        )}
      </div>
      {/* Always mounted: a live region is only announced reliably when its text changes. */}
      <p className="visually-hidden" role="status">
        {waitingText(visit.pending, visit.writing, waitLabel)}
      </p>

      <Composer text={draft} onText={onDraft} limited={limited} busy={visit.pending} followUp={visit.messages.length > 0} onSend={send} />
    </aside>
  );
}

/**
 * iOS lays the on-screen keyboard over the page instead of shrinking it (Android Chrome shrinks it,
 * see interactive-widget in index.html), so the panel follows the visible area above the keyboard.
 */
function useFitVisibleArea(panel: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const area = window.visualViewport;
    const el = panel.current;
    if (!area || !el) return;
    const fit = () => fitPanel(el, area);
    fit();
    area.addEventListener('resize', fit);
    area.addEventListener('scroll', fit);
    return () => {
      area.removeEventListener('resize', fit);
      area.removeEventListener('scroll', fit);
    };
  }, [panel]);
}

function fitPanel(el: HTMLElement, area: VisualViewport) {
  // Pinch zoom shrinks the visible area too; the panel only follows the keyboard.
  if (Math.abs(area.scale - 1) > 0.01) {
    el.style.removeProperty('--chat-top');
    el.style.removeProperty('--chat-height');
    return;
  }
  el.style.setProperty('--chat-top', `${area.offsetTop}px`);
  el.style.setProperty('--chat-height', `${area.height}px`);
}

/** Most answers start within 3 s. */
const SLOW_WAIT_MS = 4000;

function useSlowWait(waiting: boolean) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setSlow(true), SLOW_WAIT_MS);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [waiting]);
  return slow;
}

function Waiting({ label }: { label: string }) {
  return (
    <div className="waiting" aria-hidden="true">
      <span className="waiting__text">{label}</span>
      <span className="dots">
        <i /> <i /> <i />
      </span>
    </div>
  );
}

function waitingText(pending: boolean, writing: string, label: string) {
  if (!pending) return '';
  if (writing) return 'Writing the answer';
  return label === THINKING ? 'Waiting for the answer' : `${label}…`;
}

function questionBefore(messages: Message[], index: number) {
  const prev = messages[index - 1];
  return prev?.role === 'visitor' ? prev.text : '';
}

interface ReplyProps {
  reply: ChatReply;
  question: string;
  latest: boolean;
  onRetry: () => void;
  onAsk: (question: string) => void;
}

function Reply({ reply, question, latest, onRetry, onAsk }: ReplyProps) {
  return (
    <AssistantMessage>
      <Markdown text={reply.answer} />
      {reply.requirements.length > 0 && <Requirements items={reply.requirements} lang={requirementsLanguage(reply)} />}
      {reply.tag === 'not_in_cv' && <a href={mailto('A question from your site', question)}>Send Jens this question</a>}
      {reply.tag === 'no_answer' && latest && (
        <button type="button" className="chat__retry" onClick={onRetry}>
          Try again
        </button>
      )}
      {/* Only an off-topic reply carries suggestions, and only the latest one offers them. */}
      {latest && reply.suggestions.length > 0 && (
        <div className="try-instead">
          <p>Try instead</p>
          <Suggestions items={reply.suggestions} onPick={onAsk} />
        </div>
      )}
    </AssistantMessage>
  );
}

// The labels follow the requirements, which the fit check writes in the vacancy's language.
function requirementsLanguage(reply: ChatReply): Lang {
  return guessLanguage([reply.requirements.map((r) => r.text).join(' '), reply.answer]);
}

function Requirements({ items, lang }: { items: Requirement[]; lang: Lang }) {
  const id = useId();
  return (
    <div className="requirements">
      {GROUPS[lang].map(([evidence, label]) => {
        const group = items.filter((r) => r.evidence === evidence);
        if (!group.length) return null;
        // Gaps stay one short line, so they never outweigh the matches (Jens, 2026-12-16).
        if (evidence === 'none')
          return (
            <p key={evidence}>
              <strong>{label}:</strong> {group.map((r) => r.text).join(', ')}
            </p>
          );
        return (
          <div key={evidence} className="requirements__group">
            <p id={`${id}-${evidence}`}>
              <strong>{label}</strong>
            </p>
            <ul aria-labelledby={`${id}-${evidence}`}>
              {group.map((r, i) => (
                <li key={`${i}-${r.text}`}>{r.text}</li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

function AssistantMessage({ children }: { children: ReactNode }) {
  return (
    <div className="bubble bubble--ai">
      <span className="visually-hidden">Assistant:</span>
      {children}
    </div>
  );
}

function VisitorMessage({ text }: { text: string }) {
  return (
    <div className="bubble bubble--you">
      <span className="visually-hidden">You:</span>
      <p className="bubble__full">{text}</p>
    </div>
  );
}

function Suggestions({ items, onPick }: { items: string[]; onPick: (question: string) => void }) {
  return (
    <div className="suggestions">
      {items.map((s) => (
        <button type="button" key={s} className="suggestion" onClick={() => onPick(s)}>
          {s}
        </button>
      ))}
    </div>
  );
}

interface ComposerProps {
  text: string;
  onText: (text: string) => void;
  limited: boolean;
  busy: boolean;
  followUp: boolean;
  onSend: (text: string) => void;
}

function Composer({ text, onText: setText, limited, busy, followUp, onSend }: ComposerProps) {
  const [privacy, setPrivacy] = useState(false);
  const length = text.trim().length;
  const tooLong = length > MAX_MESSAGE_CHARS;
  const canSend = !limited && !busy && length > 0 && !tooLong;

  function submit(e?: FormEvent) {
    e?.preventDefault();
    if (!canSend) return;
    onSend(text.trim());
    setText('');
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) submit(e);
  }

  const placeholder = limited ? 'Limit reached' : followUp ? 'Ask a follow-up' : 'Ask, or paste a job link';

  return (
    <form className="composer" onSubmit={submit}>
      <div className="composer__box" data-disabled={limited || undefined}>
        <textarea
          id="chat-message"
          autoFocus
          rows={1}
          aria-label="Your message"
          aria-invalid={tooLong}
          aria-describedby="chat-too-long"
          value={text}
          placeholder={placeholder}
          disabled={limited}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <button type="submit" className="send" disabled={!canSend}>
          Send
        </button>
      </div>
      {/* Always in the DOM, so screen readers announce the text when it appears. */}
      <p id="chat-too-long" role="status" className="composer__hint">
        {tooLong && `Too long: ${length.toLocaleString('en')} of ${MAX_MESSAGE_CHARS.toLocaleString('en')} characters.`}
      </p>
      <p className="composer__foot">
        <button type="button" className="text-button" aria-expanded={privacy} onClick={() => setPrivacy(!privacy)}>
          Privacy
        </button>
        <span aria-hidden="true"> · </span>
        <a href={mailto('A question about your CV')}>Email Jens instead</a>
      </p>
      {privacy && (
        <p className="composer__privacy">
          {PRIVACY_BEFORE_LINK}
          <a href={`mailto:${EMAIL}`}>{PRIVACY_LINK}</a>. {TURNSTILE_PRIVACY.before}
          <a href={TURNSTILE_PRIVACY.url} target="_blank" rel="noreferrer">
            {TURNSTILE_PRIVACY.link} <span className="visually-hidden">(opens in a new tab)</span>
          </a>
          {TURNSTILE_PRIVACY.after}
        </p>
      )}
    </form>
  );
}

function CloseIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" stroke="currentColor" strokeWidth="1.8">
      <path d="M2 2l10 10M12 2L2 12" />
    </svg>
  );
}

function RestartIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 14 14"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M2.5 7a4.5 4.5 0 1 0 1.4-3.3M2.2 1.8v2.6h2.6" />
    </svg>
  );
}
