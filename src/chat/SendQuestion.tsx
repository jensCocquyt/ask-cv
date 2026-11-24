import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { sendQuestion, type SendResult } from './api';
import { MAX_QUESTION_CHARS, mailto } from './copy';

const RESULT: Record<SendResult, string> = {
  sent: 'Sent. Jens will answer by email.',
  // The API answers 429 for the per-visit and the daily limits alike.
  limit: 'Sending limit reached for now.',
  failed: "That didn't send.",
};

/** "Send Jens this question": the question, prefilled and editable, plus the visitor's email address. */
export function SendQuestion({ label, question }: { label: string; question: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(question);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SendResult>();
  const opener = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const wasOpen = useRef(false);
  const tooLong = text.trim().length > MAX_QUESTION_CHARS;
  const blank = !text.trim();

  // Focus follows the form (DESIGN.md 11): into it on open, to the status once sent, back to the opener on cancel.
  useEffect(() => {
    // Only on a real close, so a mount (run twice in StrictMode) never takes focus.
    if (open) field.current?.focus();
    else if (wasOpen.current) opener.current?.focus();
    wasOpen.current = open;
  }, [open]);

  // A failure keeps the form open; focus goes to the status so the fallback link is next.
  useEffect(() => {
    if (result) status.current?.focus();
  }, [result]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (tooLong || blank) return;
    // Cleared first, so a repeated failure is announced and focused again.
    setResult(undefined);
    setBusy(true);
    try {
      setResult(await sendQuestion(text.trim(), email.trim()));
    } finally {
      setBusy(false);
    }
  }

  function cancel() {
    setOpen(false);
    setResult(undefined);
  }

  return (
    <>
      {!open && (
        <button ref={opener} type="button" className="text-button send-question__open" onClick={() => setOpen(true)}>
          {label}
        </button>
      )}
      {open && result !== 'sent' && (
        <form className="send-question" onSubmit={submit}>
          <label className="mono-label" htmlFor={`${id}-q`}>
            Your question
          </label>
          <textarea
            ref={field}
            id={`${id}-q`}
            rows={3}
            required
            aria-invalid={tooLong}
            aria-describedby={tooLong ? `${id}-long` : undefined}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          {tooLong && (
            <p id={`${id}-long`} className="send-question__hint">
              Too long: {text.trim().length} of {MAX_QUESTION_CHARS} characters.
            </p>
          )}
          <label className="mono-label" htmlFor={`${id}-e`}>
            Your email, so Jens can answer
          </label>
          <input id={`${id}-e`} type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <div className="send-question__row">
            <button type="submit" className="send" disabled={busy || blank || tooLong || result === 'limit'}>
              {busy ? 'Sending' : 'Send to Jens'}
            </button>
            <button type="button" className="text-button" onClick={cancel}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {/* Always in the DOM, so screen readers announce the text when it arrives. */}
      <p ref={status} role="status" tabIndex={-1} className="send-question__status">
        {result && RESULT[result]}
        {result && result !== 'sent' && (
          <>
            {' '}
            <a href={mailto('A question from your site', text)}>Email Jens instead</a>
          </>
        )}
      </p>
    </>
  );
}
