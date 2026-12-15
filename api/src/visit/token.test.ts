import { afterEach, describe, expect, it, vi } from 'vitest';
import { issueVisit, readVisit } from './token';

describe('visit token', () => {
  const now = Date.parse('2026-11-23T19:00:00Z');
  afterEach(() => vi.useRealTimers());

  it('reads back its own token until it expires', async () => {
    vi.useFakeTimers({ now });
    const token = await issueVisit('s3cret', 12);
    vi.setSystemTime(now + 3600_000);
    expect(await readVisit(token, 's3cret')).toMatch(/^[0-9a-f-]{36}$/);
    vi.setSystemTime(now + 13 * 3600_000);
    expect(await readVisit(token, 's3cret')).toBeNull();
  });

  it('rejects forged tokens', async () => {
    const [header, payload] = (await issueVisit('s3cret', 12)).split('.');
    expect(await readVisit(`${header}.${payload}.forged`, 's3cret')).toBeNull();
    expect(await readVisit(await issueVisit('other', 12), 's3cret')).toBeNull();
    expect(await readVisit(undefined, 's3cret')).toBeNull();
    expect(await readVisit('a.b', 's3cret')).toBeNull();
  });
});
