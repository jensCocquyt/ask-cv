import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import type { ChatReply, Citation, Evidence, Requirement } from '../../api/src/chat/types';
import { MAX_MESSAGE_CHARS, PRIVACY, STARTERS, WELCOME, limitText, mailto } from './copy';
import { questionsPerVisit } from './visit';
import type { Message, useChat } from './useChat';

type ChatState = ReturnType<typeof useChat>;

const PHONE = '(max-width: 600px)';
const GROUPS: [Evidence, string][] = [
  ['backed', 'Backed by a passage in the CV'],
  ['thin', 'Mentioned, but thin'],
  ['none', 'Nothing found'],
];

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
        <AssistantMessage>
          <p>{WELCOME}</p>
        </AssistantMessage>
        {visit.messages.length === 0 && <Suggestions items={STARTERS} onPick={send} />}

        {visit.messages.map((m, i) =>
          m.role === 'visitor' ? (
            <VisitorMessage key={i} text={m.text} />
          ) : (
            <Reply key={i} reply={m.reply} question={questionBefore(visit.messages, i)} latest={m === last} onRetry={retry} onPick={send} onClose={onClose} />
          ),
        )}

        {visit.pending && (
          <AssistantMessage status>
            <span className="dots" aria-label="Waiting for the answer">
              <i /> <i /> <i />
            </span>
          </AssistantMessage>
        )}
        {limited && (
          <AssistantMessage>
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
      <AssistantMessage>
        <p>{reply.answer}</p>
        {reply.requirements.length > 0 && <Requirements items={reply.requirements} />}
        {reply.citations.length > 0 && (
          <p className="sources">
            From the CV:{' '}
            {uniquePlaces(reply.citations).map((c, i) => (
              <span key={c.n}>
                {i > 0 && ', '}
                <a href={`#${c.passageId}`} onClick={(e) => showInCv(e, c.passageId, onClose)}>
                  {place(c.location)}
                </a>
              </span>
            ))}
          </p>
        )}
        {open.length > 0 && (
          <a href={mailto('Open questions from a vacancy', open.map((r) => r.text).join('\n'))}>Ask Jens about the gaps</a>
        )}
        {reply.tag === 'not_in_cv' && <a href={mailto('A question from your site', question)}>Send Jens this question</a>}
        {reply.tag === 'no_answer' && latest && (
          <button type="button" className="chat__retry" onClick={onRetry}>
            Try again
          </button>
        )}
      </AssistantMessage>
      {latest && reply.suggestions.length > 0 && <Suggestions items={reply.suggestions.slice(0, 2)} onPick={onPick} />}
    </>
  );
}

/** "Experience · Orise" → "Orise". */
function place(location: string) {
  return location.split(' · ').at(-1);
}

/** One link per place: the first passage cited there. */
function uniquePlaces(citations: Citation[]) {
  return citations.filter((c, i) => citations.findIndex((d) => place(d.location) === place(c.location)) === i);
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
            <h3>{label}</h3>
            <ul>
              {group.map((r) => (
                <li key={r.ref}>
                  <span className={`dot dot--${evidence}`} aria-hidden="true" />
                  {r.text}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function AssistantMessage({ status, children }: { status?: boolean; children: ReactNode }) {
  return (
    <div className="bubble bubble--ai" role={status ? 'status' : undefined}>
      {children}
    </div>
  );
}

function VisitorMessage({ text }: { text: string }) {
  return (
    <div className="bubble bubble--you">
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
  limited: boolean;
  busy: boolean;
  followUp: boolean;
  onSend: (text: string) => void;
  onStartOver: () => void;
}

function Composer({ limited, busy, followUp, onSend, onStartOver }: ComposerProps) {
  const [text, setText] = useState('');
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

  const placeholder = limited ? 'Limit reached for this visit' : followUp ? 'Ask a follow-up' : 'Ask about Jens';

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
        Answers come from Jens's CV.{' '}
        <button type="button" className="text-button" aria-expanded={privacy} onClick={() => setPrivacy(!privacy)}>
          Privacy
        </button>
        {followUp && (
          <>
            {' · '}
            <button type="button" className="text-button" disabled={busy} onClick={onStartOver}>
              Start over
            </button>
          </>
        )}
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
