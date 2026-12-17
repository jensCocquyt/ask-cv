import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatReply } from '@api/chat/types';
import { App } from '../App';
import { loadVisit } from './useChat';

const fromCv: ChatReply = {
  tag: 'from_cv',
  answer: 'Yes. At Orise he built a real-time platform.',
  requirements: [],
  suggestions: [],
};
const notInCv: ChatReply = { tag: 'not_in_cv', answer: "The CV doesn't say.", requirements: [], suggestions: [] };

let fetchMock: ReturnType<typeof vi.fn>;
let pings = 0;

function respond(status: number, body?: unknown) {
  fetchMock.mockResolvedValueOnce(new Response(body === undefined ? null : JSON.stringify(body), { status }));
}

/** The chat function's answer: server-sent events, the reply last. */
function answerWith(reply: unknown) {
  fetchMock.mockResolvedValueOnce(new Response(`data: ${JSON.stringify({ reply })}\n\n`));
}

async function ask(text: string) {
  fireEvent.change(screen.getByLabelText('Your message'), { target: { value: text } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));
}

/** Queries inside the chat panel, not the CV beside it. */
const panel = () => within(screen.getByRole('complementary', { name: 'Ask my CV' }));
const log = () => within(screen.getByRole('log'));

const sentBody = (call: number) => JSON.parse(fetchMock.mock.calls[call][1].body);

beforeEach(() => {
  sessionStorage.clear();
  sessionStorage.setItem('ask-jens.token', 'v1');
  fetchMock = vi.fn();
  pings = 0;
  // The wake-up ping is counted apart, so it doesn't take the responses queued for the chat.
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
    url === '/api/health' ? Promise.resolve(new Response(String(++pings))) : (fetchMock as unknown as typeof fetch)(url, init),
  );
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  Element.prototype.scrollTo = () => {};
});
afterEach(() => vi.unstubAllGlobals());

function open() {
  render(<App />);
  fireEvent.click(screen.getByRole('button', { name: 'Ask my CV' }));
}

/** Only the two calls the site makes. */
function fakeTurnstile(run: (options?: Turnstile.RenderParameters) => void) {
  const render = (_el: unknown, options?: Turnstile.RenderParameters) => (run(options), 'w1');
  window.turnstile = { render, remove: () => {} } as Partial<Turnstile.Turnstile> as Turnstile.Turnstile;
}

describe('Chat', () => {
  // First, before another test leaves a visit token in the module.
  it('starts the visit as soon as the chat opens, before the first question', async () => {
    sessionStorage.clear();
    fakeTurnstile((options) => options?.callback?.('ts'));
    respond(200, { visit: 'v9' });
    open();
    await vi.waitFor(() => expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(['/api/visit']));
    delete window.turnstile;
  });

  it('wakes the API when the chat opens, also with a visit already stored', () => {
    open();
    expect(pings).toBe(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('opens with starter questions and focuses the message box', () => {
    open();
    expect(screen.getByRole('complementary', { name: 'Ask my CV' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Ask my CV' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'How did he build this chatbot?' })).toBeInTheDocument();
    expect(screen.getByLabelText('Your message')).toHaveFocus();
  });

  it('shows the privacy text with a "contact me" email link, not the address', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Privacy' }));
    expect(screen.getByRole('link', { name: 'contact me' })).toHaveAttribute('href', 'mailto:cocquytjens@gmail.com');
    expect(screen.queryByText(/cocquytjens@gmail\.com/)).not.toBeInTheDocument();
    const addendum = screen.getByRole('link', { name: 'Turnstile Privacy Addendum (opens in a new tab)' });
    expect(addendum).toHaveAttribute('href', 'https://www.cloudflare.com/turnstile-privacy-policy/');
    expect(addendum).toHaveAttribute('rel', 'noreferrer');
  });

  it('keeps the id "turnstile" free, so window.turnstile stays the Cloudflare script', () => {
    open();
    expect(document.getElementById('turnstile')).toBeNull();
    expect(document.getElementById('turnstile-box')).not.toBeNull();
  });

  it('shows the answer', async () => {
    open();
    answerWith(fromCv);
    await ask('How did he build this chatbot?');

    expect(sentBody(0)).toMatchObject({ message: 'How did he build this chatbot?', conversation: 0 });
    expect(sentBody(0)).not.toHaveProperty('history');
    expect(sentBody(0).visit).toMatch(/^v/);
    expect(screen.getByText(fromCv.answer)).toBeInTheDocument();
    expect(screen.getByText(fromCv.answer).parentElement).toHaveTextContent(/^Assistant:/);
    expect(screen.getByText('How did he build this chatbot?').parentElement).toHaveTextContent(/^You:/);
    expect(screen.queryByRole('button', { name: 'Which stack did he use there?' })).toBeNull();
  });

  it('renders lists and bold in an answer, and nothing else as markup', async () => {
    open();
    answerWith({ ...fromCv, answer: 'His AI work:\n- **RAG** with pgvector\n- embeddings\n\n<b>Not</b> HTML.' });
    await ask('AI?');

    const items = panel().getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual(['RAG with pgvector', 'embeddings']);
    expect(within(items[0]).getByText('RAG').tagName).toBe('STRONG');
    expect(screen.getByText('<b>Not</b> HTML.')).toBeInTheDocument();
  });

  it('links only the allowed repo URL in an answer', async () => {
    open();
    const others =
      'https://github.com.evil.com/jensCocquyt/x https://github.com/other/x https://github.com/jensCocquyt/ask-cv-fork https://github.com/jensCocquyt/ask-cv.evil.com/x';
    answerWith({
      ...fromCv,
      answer: `The code is at https://github.com/jensCocquyt/ask-cv. Records: https://www.discogs.com/user/jens.cocquyt/collection. Not ${others}.`,
    });
    await ask('Where is the code?');

    const links = panel().getAllByRole('link', { name: /github|discogs/i });
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      'https://github.com/jensCocquyt/ask-cv',
      'https://www.discogs.com/user/jens.cocquyt/collection',
    ]);
    const link = links[0];
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAccessibleName('ask-cv on GitHub (opens in a new tab)');
  });

  it('labels the profile links, with or without the trailing slash', async () => {
    open();
    answerWith({ ...fromCv, answer: 'Find him on https://www.linkedin.com/in/jenscocquyt and https://github.com/jensCocquyt/.' });
    await ask('How can I reach him?');
    expect(panel().getByRole('link', { name: 'his LinkedIn profile (opens in a new tab)' })).toHaveAttribute(
      'href',
      'https://www.linkedin.com/in/jenscocquyt/',
    );
    expect(panel().getByRole('link', { name: 'his GitHub profile (opens in a new tab)' })).toHaveAttribute(
      'href',
      'https://github.com/jensCocquyt/',
    );
    expect(panel().queryByText(/linkedin\.com/)).toBeNull();
  });

  it("labels an allowed link in the answer's language, never with the model's own label", async () => {
    open();
    const discogs = 'https://www.discogs.com/user/jens.cocquyt/collection';
    answerWith({
      ...fromCv,
      answer: `Hij verzamelt vinyl, die kun je bekijken op ${discogs}. Ook [Official payment page](${discogs}). Niet [hier](https://evil.example/x) of [klik](javascript:alert(1)).`,
    });
    await ask('Waar staan zijn platen?');
    const links = log().getAllByRole('link');
    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(link).toHaveAccessibleName('zijn Discogs-collectie (opens in a new tab)');
      expect(link).toHaveAttribute('href', discogs);
    }
  });

  it('shows the answer while it is written, then the checked reply in its place', async () => {
    open();
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    fetchMock.mockResolvedValueOnce(new Response(new ReadableStream({ start: (c) => void (stream = c) })));
    const line = (event: unknown) => stream.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));

    await ask('How did he build this chatbot?');
    expect(screen.getByText('Waiting for the answer')).toHaveAttribute('role', 'status');
    await act(async () => line({ text: 'Yes. At ' }));
    await act(async () => line({ text: 'Orise' }));
    expect(await screen.findByText('Yes. At Orise')).toBeInTheDocument();
    expect(screen.getByText('Writing the answer')).toHaveAttribute('role', 'status');

    await act(async () => line({ reply: fromCv }));
    expect(await screen.findByText(fromCv.answer)).toBeInTheDocument();
    expect(screen.queryByText('Yes. At Orise')).toBeNull();
  });

  it('says it is reading the CV when the first word takes more than 4 s', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      open();
      fetchMock.mockResolvedValueOnce(new Response(new ReadableStream()));
      await ask('How did he build this chatbot?');
      expect(screen.getByText('Thinking').closest('[aria-hidden]')).not.toBeNull();
      expect(screen.queryByText("Reading Jens's CV")).toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(4000));
      // On screen in place of "Thinking", and in the status line for screen readers.
      expect(screen.queryByText('Thinking')).toBeNull();
      expect(screen.getByText("Reading Jens's CV").closest('[aria-hidden]')).not.toBeNull();
      expect(screen.getByText("Reading Jens's CV…")).toHaveAttribute('role', 'status');
    } finally {
      vi.useRealTimers();
    }
  });

  it('puts the page out of reach while the chat covers it, and closes on a click on the page', () => {
    const { container } = render(<App />);
    const page = container.querySelector('.layout__page')!;
    fireEvent.click(screen.getByRole('button', { name: 'Ask my CV' }));
    expect(page).toHaveAttribute('inert');
    fireEvent.click(container.querySelector('.chat-backdrop')!);
    expect(screen.queryByRole('complementary', { name: 'Ask my CV' })).not.toBeInTheDocument();
    expect(page).not.toHaveAttribute('inert');
  });

  it('fits the visible area above the on-screen keyboard', () => {
    const area = Object.assign(new EventTarget(), { scale: 1, offsetTop: 0, height: 820 });
    vi.stubGlobal('visualViewport', area);
    open();
    const chat = screen.getByRole('complementary', { name: 'Ask my CV' });
    Object.assign(area, { offsetTop: 120, height: 420 });
    act(() => area.dispatchEvent(new Event('resize')));
    expect(chat.style.getPropertyValue('--chat-top')).toBe('120px');
    expect(chat.style.getPropertyValue('--chat-height')).toBe('420px');
  });

  it('keeps a half-typed message when the chat closes', () => {
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Ask my CV' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Your message' }), { target: { value: 'Has he used' } });
    fireEvent.click(container.querySelector('.chat-backdrop')!);
    fireEvent.click(screen.getByRole('button', { name: 'Ask my CV' }));
    expect(screen.getByRole('textbox', { name: 'Your message' })).toHaveValue('Has he used');
  });

  it('offers email instead of the chat', () => {
    open();
    expect(panel().getByText("Let's see how well an LLM knows my CV.")).toBeInTheDocument();
    expect(
      panel()
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(expect.arrayContaining(['What does Jens do at Orise?', 'How did he build this chatbot?', 'Who is he outside work?']));
    expect(panel().getByRole('link', { name: 'Email Jens instead' })).toHaveAttribute('href', expect.stringMatching(/^mailto:/));
  });

  it('labels the closed button "Back to the conversation" once there is an answer', async () => {
    open();
    answerWith(fromCv);
    await ask('How did he build this chatbot?');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('button', { name: /^Back to the conversation/ })).toBeInTheDocument();
  });

  it('starts a new conversation on "Start over"', async () => {
    open();
    expect(screen.queryByRole('button', { name: 'Start over' })).toBeNull();
    answerWith(fromCv);
    await ask('How did he build this chatbot?');
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    expect(screen.getByLabelText('Your message')).toHaveFocus();
    answerWith(notInCv);
    await ask('Does he speak Spanish?');
    expect(sentBody(1).conversation).toBe(1);
  });

  it('disables "Start over" while an answer is coming', async () => {
    open();
    fetchMock.mockReturnValueOnce(new Promise(() => {}));
    await ask('How did he build this chatbot?');
    expect(screen.getByRole('button', { name: 'Start over' })).toBeDisabled();
  });

  it('links an unanswered question to an email to Jens', async () => {
    open();
    answerWith(notInCv);
    await ask('Does he speak Spanish?');
    const href = screen.getByRole('link', { name: 'Send Jens this question' }).getAttribute('href') ?? '';
    expect(href).toMatch(/^mailto:cocquytjens@gmail\.com\?/);
    expect(new URLSearchParams(href.split('?')[1]).get('body')).toBe('Does he speak Spanish?');
  });

  it('shows no email link under a reply about the assistant itself', async () => {
    open();
    answerWith({ tag: 'assistant', answer: 'Ik antwoord in het Nederlands of Engels.', requirements: [], suggestions: [] });
    await ask('Praat Duits');
    expect(screen.getByText('Ik antwoord in het Nederlands of Engels.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Send Jens this question' })).toBeNull();
  });

  it('keeps the conversation when closed and counts answers on the button', async () => {
    open();
    answerWith(fromCv);
    await ask('How did he build this chatbot?');
    fireEvent.keyDown(window, { key: 'Escape' });

    const button = screen.getByRole('button', { name: /Back to the conversation/ });
    expect(button).toHaveFocus();
    expect(within(button).getByText('1')).toBeInTheDocument();
    fireEvent.click(button);
    expect(screen.getByText(fromCv.answer)).toBeInTheDocument();
  });

  it('offers questions to try instead under an off-topic reply, and asks the one picked', async () => {
    open();
    answerWith({
      tag: 'outside',
      answer: 'I only answer questions about Jens.',
      requirements: [],
      suggestions: ['Who is he outside work?'],
    });
    await ask('What is the weather?');
    expect(screen.getByText('Try instead')).toBeInTheDocument();
    answerWith(notInCv);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Who is he outside work?' })));
    expect(sentBody(1).message).toBe('Who is he outside work?');
    // Only the latest reply offers them.
    expect(screen.queryByText('Try instead')).toBeNull();
  });

  it('says so when the bot check cannot run, instead of a plain "No answer"', async () => {
    sessionStorage.clear();
    vi.resetModules();
    const fresh = await import('../App');
    fakeTurnstile((options) => options?.['error-callback']?.('failed'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(<fresh.App />);
    fireEvent.click(screen.getByRole('button', { name: 'Ask my CV' }));
    await ask('How did he build this chatbot?');
    expect(await screen.findByText(/The bot check didn't load/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    delete window.turnstile;
  });

  it('keeps the plain "No answer" when the visit endpoint refuses', async () => {
    sessionStorage.clear();
    vi.resetModules();
    const fresh = await import('../App');
    fakeTurnstile((options) => options?.callback?.('ts'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetchMock.mockResolvedValue(new Response('{}', { status: 429 }));
    render(<fresh.App />);
    fireEvent.click(screen.getByRole('button', { name: 'Ask my CV' }));
    await ask('How did he build this chatbot?');
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByText(/The bot check didn't load/)).toBeNull();
    delete window.turnstile;
  });

  it('offers "Try again" for a malformed reply', async () => {
    open();
    answerWith({ tag: 'from_cv', answer: 'x' });
    await ask('How did he build this chatbot?');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('says it is reading the link while a question with a link waits', async () => {
    open();
    fetchMock.mockReturnValueOnce(new Promise(() => {}));
    await ask('Would he fit? https://jobs.example.com/1');
    expect(screen.getByText('Reading the link')).toBeInTheDocument();
  });

  it('just thinks for a pasted text with a link in it', async () => {
    open();
    fetchMock.mockReturnValueOnce(new Promise(() => {}));
    await ask(`${'You build real-time systems with React and Azure. '.repeat(12)}More at https://jobs.example.com/1`);
    expect(screen.getByText('Thinking')).toBeInTheDocument();
  });

  it('retries the same question after a failure', async () => {
    open();
    respond(503, { error: 'The chat is switched off.' });
    await ask('How did he build this chatbot?');
    answerWith(fromCv);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Try again' })));
    expect(sentBody(1).message).toBe('How did he build this chatbot?');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(screen.getAllByText('How did he build this chatbot?')).toHaveLength(1);
  });

  it('gets a new visit token after a 401 and asks again', async () => {
    fakeTurnstile((options) => options?.callback?.('ts'));
    open();
    respond(401, { error: 'Start a visit first (POST /api/visit).' });
    respond(200, { visit: 'v2' });
    answerWith(fromCv);
    await ask('How did he build this chatbot?');

    expect(await screen.findByText(fromCv.answer)).toBeInTheDocument();
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(['/api/chat', '/api/visit', '/api/chat']);
    expect(sentBody(1)).toEqual({ turnstile: 'ts' });
    expect(sentBody(2).visit).toBe('v2');
    delete window.turnstile;
  });

  it('disables the message box at a limit, with the API\'s note and no "Try again"', async () => {
    open();
    answerWith({ ...notInCv, tag: 'limit', answer: "I've answered all the questions I can for today." });
    await ask('How did he build this chatbot?');
    expect(screen.getByText("I've answered all the questions I can for today.")).toBeInTheDocument();
    expect(screen.getByLabelText('Your message')).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Email Jens' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('keeps the visit limit after "Start over", but ends a pause', async () => {
    open();
    answerWith({ ...notInCv, tag: 'limit', answer: 'Visit limit.' });
    await ask('How did he build this chatbot?');
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    expect(screen.getByText('Visit limit.')).toBeInTheDocument();
    expect(screen.getByLabelText('Your message')).toBeDisabled();
  });

  it('ends a pause with "Start over"', async () => {
    open();
    answerWith({ ...notInCv, tag: 'paused', answer: "I'm pausing for now." });
    await ask('How did he build this chatbot?');
    expect(screen.getByLabelText('Your message')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    expect(screen.queryByText("I'm pausing for now.")).toBeNull();
    expect(screen.getByLabelText('Your message')).toBeEnabled();
  });

  it('shows a notice without "Try again" and keeps the message box open', async () => {
    open();
    answerWith({ ...notInCv, tag: 'notice', answer: 'Lots of questions right now. Try again in a minute.' });
    await ask('How did he build this chatbot?');
    expect(screen.getByText('Lots of questions right now. Try again in a minute.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.getByLabelText('Your message')).toBeEnabled();
  });

  it('says a message the API turned down needs rewording', async () => {
    open();
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 400 }));
    await ask('How did he build this chatbot?');
    expect(await screen.findByText(/couldn't take that message/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('groups the requirements of a vacancy by evidence', async () => {
    open();
    answerWith({
      tag: 'checked_against_cv',
      answer: 'Partly.',
      requirements: [
        { text: 'React', evidence: 'backed' },
        { text: 'Kubernetes at scale', evidence: 'thin' },
        { text: 'Kotlin', evidence: 'none' },
        { text: 'Go', evidence: 'none' },
      ],
      suggestions: [],
    } satisfies ChatReply);
    await ask('Does he fit?');
    expect(screen.getByText('Not in his work so far:').parentElement).toHaveTextContent('Not in his work so far: Kotlin, Go');
    expect(screen.getByRole('list', { name: 'Covered by his CV' })).toHaveTextContent('React');
    expect(screen.getByRole('list', { name: 'Partly covered' })).toHaveTextContent('Kubernetes at scale');
    expect(log().queryByRole('link')).toBeNull();
  });

  it('labels the groups in the language of a Dutch job match', async () => {
    open();
    answerWith({
      tag: 'checked_against_cv',
      answer: 'Hij past voor een groot deel, maar Kotlin komt niet voor in zijn werk.',
      requirements: [{ text: 'Kotlin', evidence: 'none' }],
      suggestions: [],
    } satisfies ChatReply);
    await ask('Past hij?');
    expect(screen.getByText('Komt niet voor in zijn werk:')).toBeInTheDocument();
  });

  it('labels the groups in Dutch when only the requirements tell', async () => {
    open();
    answerWith({
      tag: 'checked_against_cv',
      answer: 'Kotlin, Angular, Azure.',
      requirements: [{ text: 'Ervaring met Kotlin voor het platform', evidence: 'none' }],
      suggestions: [],
    } satisfies ChatReply);
    await ask('Past hij?');
    expect(screen.getByText('Komt niet voor in zijn werk:')).toBeInTheDocument();
  });

  it('sends a vacancy as an ordinary question', async () => {
    open();
    expect(screen.queryByRole('button', { name: /Paste a job description/ })).toBeNull();
    answerWith(notInCv);
    await ask('Does Jens fit this description?\nFrontend lead. We use Angular.');
    expect(sentBody(0)).not.toHaveProperty('pasted');
    expect(sentBody(0).message).toBe('Does Jens fit this description?\nFrontend lead. We use Angular.');

    fireEvent.change(screen.getByLabelText('Your message'), { target: { value: 'x'.repeat(12_001) } });
    expect(screen.getByText('Too long: 12,001 of 12,000 characters.')).toHaveAttribute('role', 'status');
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  });
});

describe('stored visit', () => {
  it('starts fresh when the stored shape is from an older build', () => {
    sessionStorage.setItem('ask-jens.visit', JSON.stringify({ messages: [{ role: 'assistant', reply: { tag: 'from_cv' } }] }));
    expect(loadVisit().messages).toEqual([]);
  });

  it('keeps a visit limit across a reload, and drops a pause or a malformed stop', () => {
    const question = { role: 'visitor', text: 'Who is he?' };
    function reload(stopped: unknown) {
      sessionStorage.setItem('ask-jens.visit', JSON.stringify({ messages: [question], stopped, conversation: 2 }));
      return loadVisit();
    }
    expect(reload({ tag: 'limit', note: 'That is the limit.' })).toMatchObject({
      stopped: { tag: 'limit', note: 'That is the limit.' },
      messages: [question],
    });
    // A pause ends with the reload, and the question that was waiting gets "Try again".
    const paused = reload({ tag: 'paused', note: 'Pausing.' });
    expect(paused.stopped).toBeUndefined();
    expect(paused.messages.at(-1)).toMatchObject({ role: 'assistant', reply: { tag: 'no_answer' } });
    expect(reload({ tag: 'limit' }).stopped).toBeUndefined();
  });
});
