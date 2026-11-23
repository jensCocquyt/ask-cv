import { describe, expect, it } from 'vitest';
import { health } from './health';

describe('health', () => {
  it('answers ok', () => {
    const res = health();
    expect(res.status).toBe(200);
    expect(res.jsonBody).toEqual({ status: 'ok' });
  });
});
