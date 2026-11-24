import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import type { ChatReply, Evidence, Requirement } from '../../api/src/chat/types';
import { PRIVACY, RETENTION_DAYS, STARTERS, TAGS, WELCOME, WELCOME_MARKS, limitText, mailto, type PanelTag } from './copy';
import { SendQuestion } from './SendQuestion';
import { questionsPerVisit } from './visit';
import type { Message, useChat } from './useChat';

type ChatState = ReturnType<typeof useChat>;

const PHONE = '(max-width: 600px)';
const GROUPS: [Evidence, string][] = [
  ['backed', 'Backed by a passage in the CV'],
  ['thin', 'Mentioned, but thin'],
  ['none', 'Nothing found'],
];
const COUNT_WORDS = ['', 'one', 'two', 'three', 'four', 'five'];

export function ChatPanel({ chat, onClose }: { chat: ChatState; onClose: () => void }) {
  const { visit, send, retry, startOver } = chat;
  const log = useRef<HTMLDivElement>(null);
  const limited = visit.limited;
  const last = visit.messages.at(-1);

  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [visit.messages.length, visit.pending, limited]);

  // On the window, so Escape also works when focus is on the page or a disabled box.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <aside className="chat" aria-label="Ask about Jens">
      <header className="chat__header">
        <span className="ai-badge ai-badge--ink" aria-hidden="true">AI</span>
        <div className="chat__title">
          <h2>Ask about Jens</h2>
          <p>AI assistant, not Jens himself</p>
        </div>
        <button type="button" className="chat__close" onClick={onClose}>
          <span className="chat__close-desktop">
            <CloseIcon /> Close
          </span>
          <span className="chat__close-phone">Back to CV</span>
        </button>
      </header>

      <div className="chat__log" role="log" ref={log}>
        <AssistantMessage tag="welcome">
          <p>{WELCOME}</p>
          <p>{WELCOME_MARKS}</p>
        </AssistantMessage>
        {visit.messages.length === 0 && <Suggestions label="Start with one of these" items={STARTERS} onPick={send} />}

        {visit.messages.map((m, i) =>
          m.role === 'visitor' ? (
            <VisitorMessage key={i} text={m.text} pasted={m.pasted} />
          ) : (
            <Reply key={i} reply={m.reply} question={questionBefore(visit.messages, i)} latest={m === last} onRetry={retry} onPick={send} onClose={onClose} />
          ),
        )}

        {visit.pending && (
          <AssistantMessage tag="waiting" status>
            <span className="dots" aria-label="Waiting for the answer">
              <i /> <i /> <i />
            </span>
          </AssistantMessage>
        )}
        {limited && (
          <AssistantMessage tag="limit">
            <p>{limitText(questionsPerVisit())}</p>
            <a href={mailto('A question about your CV')}>Email Jens</a>
          </AssistantMessage>
        )}
      </div>

      <Composer limited={limited} busy={visit.pending} followUp={visit.messages.length > 0} onSend={send} onStartOver={startOver} />
    </aside>
  );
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
  onPick: (question: string) => void;
  onClose: () => void;
}

function Reply({ reply, question, latest, onRetry, onPick, onClose }: ReplyProps) {
  const open = reply.requirements.filter((r) => r.evidence === 'none');
  return (
    <>
      <AssistantMessage tag={reply.tag}>
        <p>{reply.answer}</p>
        {reply.citations.map((c) => (
          <figure className="citation" key={c.n}>
            <figcaption>
              <span className="citation__n">{c.n}</span>
              <Location text={c.location} />
            </figcaption>
            <blockquote>
              <mark className="mark">{c.text}</mark>
            </blockquote>
            <a className="citation__show" href={`#${c.passageId}`} onClick={(e) => showInCv(e, c.passageId, onClose)}>
              Show in CV <span aria-hidden="true">→</span>
            </a>
          </figure>
        ))}
        {reply.requirements.length > 0 && <Requirements items={reply.requirements} />}
        {reply.requirements.length > 0 && <p className="chat__aside">No score, on purpose.</p>}
        {open.length > 0 && (
          <SendQuestion
            label={open.length === 1 ? 'Send Jens the open question' : `Send Jens the ${COUNT_WORDS[open.length] ?? open.length} open questions`}
            question={`Open questions from a vacancy:\n${open.map((r) => `${r.ref}: ${r.text}`).join('\n')}`}
          />
        )}
        {reply.tag === 'not_in_cv' && <SendQuestion label="Send Jens this question" question={question} />}
        {reply.tag === 'no_answer' && latest && (
          <button type="button" className="chat__retry" onClick={onRetry}>
            Try again
          </button>
        )}
      </AssistantMessage>
      {latest && reply.suggestions.length > 0 && (
        <Suggestions label={reply.tag === 'outside' ? 'Try instead' : 'Ask next'} items={reply.suggestions} onPick={onPick} />
      )}
    </>
  );
}

/** "Experience · Orise": on phone only "Orise" shows (DESIGN.md 8). */
function Location({ text }: { text: string }) {
  const [section, place] = text.includes(' · ') ? text.split(' · ') : ['', text];
  return (
    <span className="citation__where">
      {section && <span className="citation__section">{section} · </span>}
      {place}
    </span>
  );
}

/**
 * Scrolls to the cited passage and focuses it (DESIGN.md 7.3): the field's [data-passage], else its entry's id
 * ("experience.orise.built" → #experience.orise). On phone the sheet covers the CV, so it closes first.
 */
function showInCv(e: MouseEvent, passageId: string, close: () => void) {
  const entryId = passageId.split('.').slice(0, 2).join('.');
  // Compared, not put in a selector: the id comes from the API.
  const field = [...document.querySelectorAll<HTMLElement>('[data-passage]')].find((el) => el.dataset.passage === passageId);
  const target = field ?? document.getElementById(entryId);
  if (!target) return;
  e.preventDefault();
  if (window.matchMedia(PHONE).matches) close();
  // After the close has rendered, so focus doesn't go back to the Ask button.
  requestAnimationFrame(() => focusPassage(target));
}

function focusPassage(target: HTMLElement) {
  const details = target.closest('details');
  if (details) details.open = true;
  if (!target.hasAttribute('tabindex')) target.tabIndex = -1;
  target.scrollIntoView({ block: 'center' });
  target.focus({ preventScroll: true });
}

function Requirements({ items }: { items: Requirement[] }) {
  return (
    <div className="requirements">
      {GROUPS.map(([evidence, label]) => {
        const group = items.filter((r) => r.evidence === evidence);
        if (!group.length) return null;
        return (
          <section key={evidence}>
            <h3 className="mono-label">{label}</h3>
            <ul>
              {group.map((r) => (
                <li key={r.ref}>
                  <span className={`dot dot--${evidence}`} aria-hidden="true" />
                  <span className="requirements__ref">{r.ref}</span> {r.text}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function AssistantMessage({ tag, status, children }: { tag: PanelTag; status?: boolean; children: ReactNode }) {
  const [label, className] = TAGS[tag];
  return (
    <div className="msg msg--ai" role={status ? 'status' : undefined}>
      <span className="ai-badge" aria-hidden="true">AI</span>
      <div className="msg__body">
        <p className="msg__who">
          <span>Ask Jens</span> <span className={`tag ${className}`}>{label}</span>
        </p>
        <div className="bubble bubble--ai">{children}</div>
      </div>
    </div>
  );
}

function VisitorMessage({ text, pasted }: { text: string; pasted: boolean }) {
  const [full, setFull] = useState(false);
  const title = text.split('\n').find((line) => line.trim()) ?? '';
  return (
    <div className="msg msg--you">
      <p className="mono-label">You</p>
      <div className="bubble bubble--you">
        {pasted ? (
          <>
            <p className="bubble__label">Pasted vacancy</p>
            <p className="bubble__title">{title}</p>
            {full && <p className="bubble__full">{text}</p>}
            <button type="button" className="bubble__toggle" aria-expanded={full} onClick={() => setFull(!full)}>
              {full ? 'Hide the full text' : 'Show the full text'}
            </button>
          </>
        ) : (
          <p className="bubble__full">{text}</p>
        )}
      </div>
    </div>
  );
}

function Suggestions({ label, items, onPick }: { label: string; items: string[]; onPick: (question: string) => void }) {
  return (
    <div className="suggestions">
      <p className="mono-label">{label}</p>
      {items.slice(0, 3).map((s) => (
        <button type="button" key={s} className="suggestion" onClick={() => onPick(s)}>
          {s}
        </button>
      ))}
    </div>
  );
}

interface ComposerProps {
  limited: boolean;
  busy: boolean;
  followUp: boolean;
  onSend: (text: string, pasted: boolean) => void;
  onStartOver: () => void;
}

function Composer({ limited, busy, followUp, onSend, onStartOver }: ComposerProps) {
  const [text, setText] = useState('');
  const [pasting, setPasting] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const canSend = !limited && !busy && text.trim().length > 0;

  function submit(e?: FormEvent) {
    e?.preventDefault();
    if (!canSend) return;
    onSend(text.trim(), pasting);
    setText('');
    setPasting(false);
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey && !pasting) submit(e);
  }

  const placeholder = limited ? 'Limit reached for this visit' : pasting ? 'Paste the vacancy text' : followUp ? 'Ask a follow-up' : undefined;

  return (
    <form className="composer" onSubmit={submit}>
      <label className="mono-label" htmlFor="chat-message">
        Your message
      </label>
      <div className="composer__box" data-disabled={limited || undefined}>
        <textarea
          id="chat-message"
          autoFocus
          rows={pasting ? 6 : 2}
          value={text}
          placeholder={placeholder}
          disabled={limited}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className="composer__row">
          <button type="button" className="text-button" disabled={limited} onClick={() => setPasting(!pasting)}>
            {pasting ? 'Type a question instead' : 'Paste a job description'}
          </button>
          <button type="submit" className="send" disabled={!canSend}>
            Send
          </button>
        </div>
      </div>
      <p className="composer__foot">
        Knows only what Jens approved. Answers in English, Dutch or French. Questions are kept for {RETENTION_DAYS} days.{' '}
        <button type="button" className="text-button" aria-expanded={privacy} onClick={() => setPrivacy(!privacy)}>
          Privacy
        </button>{' '}
        <button type="button" className="text-button" disabled={busy || !followUp} onClick={onStartOver}>
          Start over
        </button>
      </p>
      {privacy && <p className="composer__privacy">{PRIVACY}</p>}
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
