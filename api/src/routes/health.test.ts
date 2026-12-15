import { describe, expect, it } from 'vitest';
import { health } from './health';

describe('health', () => {
  it('answers ok', async () => {
    const res = health();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });
});
