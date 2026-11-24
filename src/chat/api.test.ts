import { beforeEach, describe, expect, it, vi } from 'vitest';
import { postChat } from './api';

vi.mock('./visit', () => ({ visitToken: vi.fn(async ({ renew = false } = {}) => (renew ? 'new' : 'old')) }));

const fetchMock = vi.fn();
const visitOf = (call: number) => JSON.parse(fetchMock.mock.calls[call][1].body).visit;

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

describe('postChat', () => {
  it('renews the visit once on 401 and asks again', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 401 })).mockResolvedValueOnce(new Response(null, { status: 500 }));
    await postChat({ message: 'Q?', history: [] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect([visitOf(0), visitOf(1)]).toEqual(['old', 'new']);
  });
});
