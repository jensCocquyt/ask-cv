import { describe, expect, it } from 'vitest';
import { MAX_MESSAGE_CHARS } from '../../../src/chat/copy';
import { readConfig } from './config';

describe('config', () => {
  it('message limit matches the panel', () => {
    expect(readConfig({}).limits.messageChars).toBe(MAX_MESSAGE_CHARS);
  });
});
