import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sendQuestion } from './api';

vi.mock('./visit', () => ({ visitToken: vi.fn(async ({ renew = false } = {}) => (renew ? 'new' : 'old')) }));

const fetchMock = vi.fn();
const visitOf = (call: number) => JSON.parse(fetchMock.mock.calls[call][1].body).visit;

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

describe('sendQuestion', () => {
  it.each([
    [200, 'sent'],
    [429, 'limit'],
    [400, 'failed'],
    [403, 'failed'],
    [500, 'failed'],
  ])('maps %i to %s', async (status, result) => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status }));
    expect(await sendQuestion('Q?', 'a@b.be')).toBe(result);
  });

  it('fails when fetch throws', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    expect(await sendQuestion('Q?', 'a@b.be')).toBe('failed');
  });

  it('renews the visit once on 401 and sends again', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 401 })).mockResolvedValueOnce(new Response(null, { status: 200 }));
    expect(await sendQuestion('Q?', 'a@b.be')).toBe('sent');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect([visitOf(0), visitOf(1)]).toEqual(['old', 'new']);
  });
});
