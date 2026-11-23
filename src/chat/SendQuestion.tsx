import { useId, useState, type FormEvent } from 'react';
import { sendQuestion, type SendResult } from './api';
import { mailto } from './copy';

const RESULT: Record<SendResult, string> = {
  sent: 'Sent. Jens will answer by email.',
  limit: "That's the limit for sending questions in one visit.",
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

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setResult(await sendQuestion(text.trim(), email.trim()));
    setBusy(false);
  }

  if (!open) {
    return (
      <button type="button" className="text-button send-question__open" onClick={() => setOpen(true)}>
        {label}
      </button>
    );
  }
  if (result === 'sent') return <p role="status">{RESULT.sent}</p>;

  return (
    <form className="send-question" onSubmit={submit}>
      <label className="mono-label" htmlFor={`${id}-q`}>
        Your question
      </label>
      <textarea id={`${id}-q`} rows={3} required maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
      <label className="mono-label" htmlFor={`${id}-e`}>
        Your email, so Jens can answer
      </label>
      <input id={`${id}-e`} type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      <div className="send-question__row">
        <button type="submit" className="send" disabled={busy || result === 'limit'}>
          {busy ? 'Sending' : 'Send to Jens'}
        </button>
        <button type="button" className="text-button" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
      {result && (
        <p role="status">
          {RESULT[result]} <a href={mailto('A question from your site', text)}>Email Jens instead</a>
        </p>
      )}
    </form>
  );
}
