import { useEffect, useRef } from 'react';
import './chat.css';

/** Closing the chat returns focus here. */
export function AskButton({ open, answers, onOpen }: { open: boolean; answers: number; onOpen: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (wasOpen.current && !open) button.current?.focus();
    wasOpen.current = open;
  }, [open]);

  return (
    <button ref={button} type="button" className="ask-button ask-dock" hidden={open} onClick={onOpen}>
      <BubbleIcon />
      <span className="ask-dock__label">{answers ? 'Back to the conversation' : 'Ask my assistant'}</span>
      {/* The phone's visible label; the full one stays for screen readers. */}
      <span className="ask-dock__short" aria-hidden="true">
        {answers ? 'Back' : 'Ask'}
      </span>
      {answers > 0 && (
        <span className="ask-dock__count" aria-label={`${answers} answers`}>
          {answers}
        </span>
      )}
    </button>
  );
}

function BubbleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6">
      <path d="M3 3.5h12a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H8l-3.5 3v-3H3a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1z" strokeLinejoin="round" />
    </svg>
  );
}
