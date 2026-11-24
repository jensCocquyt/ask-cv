import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatReply } from '../../api/src/chat/types';
import { Chat } from './Chat';
import { historyOf, loadVisit, type Message } from './useChat';

const fromCv: ChatReply = {
  tag: 'from_cv',
  answer: 'Yes. At Orise he built a real-time platform.',
  citations: [{ n: 1, passageId: 'experience.orise.built', location: 'Experience · Orise', text: 'A real-time monitoring platform.' }],
  requirements: [],
  suggestions: ['Which stack did he use there?'],
};
const notInCv: ChatReply = { tag: 'not_in_cv', answer: "The CV doesn't say.", citations: [], requirements: [], suggestions: [] };

let fetchMock: ReturnType<typeof vi.fn>;

function respond(status: number, body?: unknown) {
  fetchMock.mockResolvedValueOnce(new Response(body === undefined ? null : JSON.stringify(body), { status }));
}

async function ask(text: string) {
  fireEvent.change(screen.getByLabelText('Your message'), { target: { value: text } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));
}

const sentBody = (call: number) => JSON.parse(fetchMock.mock.calls[call][1].body);

beforeEach(() => {
  sessionStorage.clear();
  sessionStorage.setItem('ask-jens.token', 'v1');
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  Element.prototype.scrollTo = () => {};
});
afterEach(() => vi.unstubAllGlobals());

function open() {
  render(<Chat><p>CV</p></Chat>);
  fireEvent.click(screen.getByRole('button', { name: 'Ask about Jens' }));
}

describe('Chat', () => {
  it('opens with the welcome message and starters, and focuses the message box', () => {
    open();
    expect(screen.getByText('AI assistant')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Has he built anything real-time?' })).toBeInTheDocument();
    expect(screen.getByLabelText('Your message')).toHaveFocus();
  });

  it('keeps the id "turnstile" free, so window.turnstile stays the Cloudflare script', () => {
    open();
    expect(document.getElementById('turnstile')).toBeNull();
    expect(document.getElementById('turnstile-box')).not.toBeNull();
  });

  it('shows the answer with its source tag and citation', async () => {
    open();
    respond(200, fromCv);
    await ask('Has he built anything real-time?');

    expect(sentBody(0)).toMatchObject({ message: 'Has he built anything real-time?', history: [] });
    expect(sentBody(0).visit).toMatch(/^v/);
    expect(screen.getByText('From the CV')).toBeInTheDocument();
    expect(screen.getByText('A real-time monitoring platform.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Show in CV/ })).toHaveAttribute('href', '#experience.orise.built');
    expect(screen.getByText('Ask next')).toBeInTheDocument();
  });

  it('"Show in CV" opens the passage\'s details and focuses it', async () => {
    Element.prototype.scrollIntoView = vi.fn();
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => cb());
    render(
      <Chat>
        <details>
          <summary>Orise</summary>
          <p data-passage="experience.orise.built">A real-time monitoring platform.</p>
        </details>
      </Chat>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Ask about Jens' }));
    respond(200, fromCv);
    await ask('Has he built anything real-time?');
    fireEvent.click(screen.getByRole('link', { name: /Show in CV/ }));

    const passage = document.querySelector<HTMLElement>('[data-passage="experience.orise.built"]')!;
    expect(passage.closest('details')!.open).toBe(true);
    expect(passage).toHaveFocus();
  });

  it('sends earlier turns with the next question', async () => {
    open();
    respond(200, fromCv);
    await ask('Has he built anything real-time?');
    respond(200, notInCv);
    await ask('How fast was it?');

    expect(sentBody(1).history).toEqual([
      { role: 'visitor', text: 'Has he built anything real-time?' },
      { role: 'assistant', text: fromCv.answer },
    ]);
  });

  it('links an unanswered question to an email to Jens', async () => {
    open();
    respond(200, notInCv);
    await ask('Does he speak Spanish?');
    const href = screen.getByRole('link', { name: 'Send Jens this question' }).getAttribute('href') ?? '';
    expect(href).toMatch(/^mailto:cocquytjens@gmail\.com\?/);
    expect(new URLSearchParams(href.split('?')[1]).get('body')).toBe('Does he speak Spanish?');
  });

  it('keeps the conversation when closed and counts answers on the button', async () => {
    open();
    respond(200, fromCv);
    await ask('Has he built anything real-time?');
    fireEvent.keyDown(window, { key: 'Escape' });

    const button = screen.getByRole('button', { name: /Back to the conversation/ });
    expect(button).toHaveFocus();
    expect(within(button).getByText('1')).toBeInTheDocument();
    fireEvent.click(button);
    expect(screen.getByText(fromCv.answer)).toBeInTheDocument();
  });

  it('shows "No answer" for a malformed reply', async () => {
    open();
    respond(200, { tag: 'from_cv', answer: 'x' });
    await ask('Has he built anything real-time?');
    expect(screen.getByText('No answer')).toBeInTheDocument();
  });

  it('shows "No answer" on a failure and retries the same question', async () => {
    open();
    respond(503, { error: 'The chat is switched off.' });
    await ask('Has he built anything real-time?');
    expect(screen.getByText('No answer')).toBeInTheDocument();

    respond(200, fromCv);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Try again' })));
    expect(sentBody(1).message).toBe('Has he built anything real-time?');
    expect(screen.queryByText('No answer')).not.toBeInTheDocument();
    expect(screen.getAllByText('Has he built anything real-time?')).toHaveLength(1);
  });

  it('gets a new visit token after a 401 and asks again', async () => {
    window.turnstile = { render: (_el, options) => ((options.callback as (t: string) => void)('ts'), 'w1'), remove: () => {} };
    open();
    respond(401, { error: 'Start a visit first (POST /api/visit).' });
    respond(200, { visit: 'v2', questions: 30 });
    respond(200, fromCv);
    await ask('Has he built anything real-time?');


    expect(await screen.findByText('From the CV')).toBeInTheDocument();
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(['/api/chat', '/api/visit', '/api/chat']);
    expect(sentBody(1)).toEqual({ turnstile: 'ts' });
    expect(sentBody(2).visit).toBe('v2');
    expect(sessionStorage.getItem('ask-jens.questions')).toBe('30');
    delete window.turnstile;
  });

  it('disables the message box at the visit limit', async () => {
    sessionStorage.setItem('ask-jens.questions', '20');
    open();
    respond(200, { ...notInCv, tag: 'limit', answer: 'Limit' });
    await ask('Has he built anything real-time?');
    expect(screen.getByText('Limit reached')).toBeInTheDocument();
    expect(screen.getByText(/limit for one visit: 20 questions/)).toBeInTheDocument();
    expect(screen.getByLabelText('Your message')).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Email Jens' })).toBeInTheDocument();
  });

  it('links the open questions of a vacancy to an email to Jens', async () => {
    open();
    respond(200, {
      tag: 'checked_against_cv',
      answer: 'Partly.',
      citations: [],
      requirements: [
        { ref: 'R1', text: 'React', evidence: 'backed', passageIds: [] },
        { ref: 'R2', text: 'Kotlin', evidence: 'none', passageIds: [] },
        { ref: 'R3', text: 'Go', evidence: 'none', passageIds: [] },
      ],
      suggestions: [],
    } satisfies ChatReply);
    await ask('Does he fit?');
    const href = screen.getByRole('link', { name: 'Send Jens the two open questions' }).getAttribute('href') ?? '';
    const params = new URLSearchParams(href.split('?')[1]);
    expect(params.get('subject')).toBe('Open questions from a vacancy');
    expect(params.get('body')).toBe('R2: Kotlin\nR3: Go');
  });

  it('sends a vacancy as an ordinary question', async () => {
    open();
    expect(screen.queryByRole('button', { name: /Paste a job description/ })).toBeNull();
    respond(200, notInCv);
    await ask('Does Jens fit this description?\nFrontend lead. We use Angular.');
    expect(sentBody(0)).not.toHaveProperty('pasted');
    expect(sentBody(0).message).toBe('Does Jens fit this description?\nFrontend lead. We use Angular.');

    fireEvent.change(screen.getByLabelText('Your message'), { target: { value: 'x'.repeat(12_001) } });
    expect(screen.getByRole('status')).toHaveTextContent('Too long: 12,001 of 12,000 characters.');
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  });
});

describe('stored visit', () => {
  it('starts fresh when the stored shape is from an older build', () => {
    sessionStorage.setItem('ask-jens.visit', JSON.stringify({ messages: [{ role: 'assistant', reply: { tag: 'from_cv' } }] }));
    expect(loadVisit().messages).toEqual([]);
  });
});

describe('historyOf', () => {
  const q = (text: string): Message => ({ role: 'visitor', text });
  const a = (tag: ChatReply['tag'], answer: string): Message => ({ role: 'assistant', reply: { ...notInCv, tag, answer } });

  it('keeps the last three answered turns and skips failed or declined ones', () => {
    const messages = [q('1'), a('from_cv', 'a1'), q('2'), a('no_answer', 'x'), q('3'), a('outside', 'x'), q('4'), a('personal', 'a4'), q('5'), a('not_in_cv', 'a5'), q('6'), a('from_cv', 'a6')];
    expect(historyOf(messages).map((t) => t.text)).toEqual(['4', 'a4', '5', 'a5', '6', 'a6']);
  });
});
