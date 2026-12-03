import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ChatPanel } from './ChatPanel';
import { useChat } from './useChat';
import './chat.css';

/** Opens the chat and asks a question: for the "Ask about this" links on the CV (DESIGN.md 7.1). */
const AskContext = createContext<(question: string) => void>(() => {});
export const useAsk = () => useContext(AskContext);

/** The page with the Ask button, and the chat docked on the right when it's open. */
export function Chat({ children }: { children: ReactNode }) {
  const chat = useChat();
  const [open, setOpen] = useState(false);
  const askButton = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const answers = chat.visit.messages.filter((m) => m.role === 'assistant').length;

  // Closing returns focus to the Ask button (DESIGN.md 11).
  useEffect(() => {
    if (wasOpen.current && !open) askButton.current?.focus();
    wasOpen.current = open;
  }, [open]);

  function askAbout(question: string) {
    setOpen(true);
    chat.send(question);
  }

  return (
    <AskContext value={askAbout}>
      <div className="layout" data-chat={open ? 'open' : 'closed'}>
        <div className="layout__page">{children}</div>
        {open && <ChatPanel chat={chat} onClose={() => setOpen(false)} />}
        {/* Outside the panel, so it exists even when "Ask about this" sends before the panel renders.
            Not id="turnstile": the browser would expose the div as window.turnstile and the script would never load. */}
        <div id="turnstile-box" className="turnstile" />
        <button ref={askButton} type="button" className="ask-button ask-dock" hidden={open} onClick={() => setOpen(true)}>
          <BubbleIcon />
          <span className="ask-dock__label">{answers ? 'Back to the conversation' : 'Ask my assistant'}</span>
          {answers > 0 && <span className="ask-dock__count" aria-label={`${answers} answers`}>{answers}</span>}
        </button>
      </div>
    </AskContext>
  );
}

function BubbleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6">
      <path d="M3 3.5h12a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H8l-3.5 3v-3H3a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1z" strokeLinejoin="round" />
    </svg>
  );
}
