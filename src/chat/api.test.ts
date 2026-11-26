import { beforeEach, describe, expect, it, vi } from 'vitest';
import { postChat } from './api';

vi.mock('./visit', () => ({ visitToken: vi.fn(async ({ renew = false } = {}) => (renew ? 'new' : 'old')) }));

const fetchMock = vi.fn();
const visitOf = (call: number) => JSON.parse(fetchMock.mock.calls[call][1].body).visit;

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

const reply = { tag: 'not_in_cv', answer: "The CV doesn't say.", citations: [], requirements: [], suggestions: [] };

/** A response that arrives in these chunks. */
function streamed(chunks: string[]) {
  const bytes = chunks.map((c) => new TextEncoder().encode(c));
  return new Response(new ReadableStream({ pull: (c) => (bytes.length ? c.enqueue(bytes.shift()!) : c.close()) }));
}

describe('postChat', () => {
  it('passes the answer on as it arrives and returns the reply at the end', async () => {
    // Events don't have to line up with the chunks.
    fetchMock.mockResolvedValueOnce(streamed(['data: {"text":"The CV "}\n\ndata: {"te', 'xt":"doesn\'t say."}\n\n', `data: ${JSON.stringify({ reply })}\n\n`]));
    const pieces: string[] = [];
    expect(await postChat({ message: 'Q?', history: [] }, (text) => pieces.push(text))).toEqual(reply);
    expect(pieces).toEqual(['The CV ', "doesn't say."]);
  });

  it('skips a line it can\'t read and still takes the reply after it', async () => {
    fetchMock.mockResolvedValueOnce(streamed(['data: <html>\n\ndata: null\n\n: keep-alive\n\n', `data: ${JSON.stringify({ reply })}\n\n`]));
    expect(await postChat({ message: 'Q?', history: [] })).toEqual(reply);
  });

  it('gives "No answer" when the stream ends without a reply or can\'t be read', async () => {
    fetchMock.mockResolvedValueOnce(streamed(['data: {"text":"The CV "}\n\n']));
    expect((await postChat({ message: 'Q?', history: [] })).tag).toBe('no_answer');
    fetchMock.mockResolvedValueOnce(streamed(['data: <html>Bad gateway</html>\n\n']));
    expect((await postChat({ message: 'Q?', history: [] })).tag).toBe('no_answer');
  });

  it('renews the visit once on 401 and asks again', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 401 })).mockResolvedValueOnce(new Response(null, { status: 500 }));
    await postChat({ message: 'Q?', history: [] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect([visitOf(0), visitOf(1)]).toEqual(['old', 'new']);
  });
});
