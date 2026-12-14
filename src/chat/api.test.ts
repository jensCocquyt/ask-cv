import { beforeEach, describe, expect, it, vi } from 'vitest';
import { postChat } from './api';

vi.mock('./visit', () => ({ visitToken: vi.fn(async ({ renew = false } = {}) => (renew ? 'new' : 'old')) }));

const fetchMock = vi.fn();
const visitOf = (call: number) => JSON.parse(fetchMock.mock.calls[call][1].body).visit;

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

const reply = { tag: 'not_in_cv', answer: "The CV doesn't say.", requirements: [], suggestions: [] };

function streamed(chunks: string[]) {
  const bytes = chunks.map((c) => new TextEncoder().encode(c));
  return new Response(new ReadableStream({ pull: (c) => (bytes.length ? c.enqueue(bytes.shift()!) : c.close()) }));
}

describe('postChat', () => {
  it('passes the answer on as it arrives and returns the reply at the end', async () => {
    // Events don't have to line up with the chunks.
    fetchMock.mockResolvedValueOnce(
      streamed(['data: {"text":"The CV "}\n\ndata: {"te', 'xt":"doesn\'t say."}\n\n', `data: ${JSON.stringify({ reply })}\n\n`]),
    );
    const pieces: string[] = [];
    expect(await postChat({ message: 'Q?' }, (text) => pieces.push(text))).toEqual(reply);
    expect(pieces).toEqual(['The CV ', "doesn't say."]);
    // No headers: a plain-text POST, which the browser sends cross-origin without a preflight.
    expect(fetchMock.mock.calls[0][1].headers).toBeUndefined();
  });

  it('reads the stream one byte at a time, and nothing after the reply', async () => {
    const answer = `data: {"text":"The CV "}\n\ndata: {"text":"doesn't say. é\\n"}\n\ndata: ${JSON.stringify({ reply })}\n\ndata: {"text":"late"}\n\n`;
    const bytes = [...new TextEncoder().encode(answer)];
    fetchMock.mockResolvedValueOnce(
      new Response(new ReadableStream({ pull: (c) => (bytes.length ? c.enqueue(new Uint8Array([bytes.shift()!])) : c.close()) })),
    );
    const pieces: string[] = [];
    expect(await postChat({ message: 'Q?' }, (text) => pieces.push(text))).toEqual(reply);
    expect(pieces).toEqual(['The CV ', "doesn't say. é\n"]);
  });

  it('takes a last reply that came without its blank line', async () => {
    fetchMock.mockResolvedValueOnce(streamed(['data: {"text":"The CV "}\n\n', `data: ${JSON.stringify({ reply })}`]));
    expect(await postChat({ message: 'Q?' })).toEqual(reply);
  });

  it("skips a line it can't read and still takes the reply after it", async () => {
    fetchMock.mockResolvedValueOnce(streamed(['data: <html>\n\ndata: null\n\n: keep-alive\n\n', `data: ${JSON.stringify({ reply })}\n\n`]));
    expect(await postChat({ message: 'Q?' })).toEqual(reply);
  });

  it('gives "No answer" when the stream ends without a reply or can\'t be read', async () => {
    fetchMock.mockResolvedValueOnce(streamed(['data: {"text":"The CV "}\n\n']));
    expect((await postChat({ message: 'Q?' })).tag).toBe('no_answer');
    fetchMock.mockResolvedValueOnce(streamed(['data: <html>Bad gateway</html>\n\n']));
    expect((await postChat({ message: 'Q?' })).tag).toBe('no_answer');
  });

  it('asks once more when the API fails before it answers', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('network')).mockResolvedValueOnce(streamed([`data: ${JSON.stringify({ reply })}\n\n`]));
    expect(await postChat({ message: 'Q?' })).toEqual(reply);
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 502 })).mockResolvedValueOnce(new Response(null, { status: 502 }));
    expect((await postChat({ message: 'Q?' })).tag).toBe('no_answer');
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(streamed([`data: ${JSON.stringify({ reply })}\n\n`]));
    expect(await postChat({ message: 'Q?' })).toEqual(reply);
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it('does not ask again after a slow failure', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValueOnce(0).mockReturnValue(45_000);
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 504 }));
    expect((await postChat({ message: 'Q?' })).tag).toBe('no_answer');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    now.mockRestore();
  });

  it('does not ask again when the chat is switched off or the answer broke off', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
    await postChat({ message: 'Q?' });
    fetchMock.mockResolvedValueOnce(streamed(['data: {"text":"The CV "}\n\n']));
    await postChat({ message: 'Q?' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('renews the visit once on 401 and asks again', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 401 })).mockResolvedValueOnce(new Response(null, { status: 400 }));
    await postChat({ message: 'Q?' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect([visitOf(0), visitOf(1)]).toEqual(['old', 'new']);
  });
});
