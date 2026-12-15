import { describe, expect, it, vi } from 'vitest';
import { once } from './services';

describe('once', () => {
  it('keeps a good build and retries a failed one', async () => {
    const build = vi.fn().mockRejectedValueOnce(new Error('no')).mockResolvedValue(1);
    const ready = once(build);
    await expect(ready()).rejects.toThrow('no');
    expect(await ready()).toBe(1);
    expect(await ready()).toBe(1);
    expect(build).toHaveBeenCalledTimes(2);
  });
});
