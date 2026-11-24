import { describe, expect, it } from 'vitest';
import { MAX_QUESTION_CHARS } from '../../../src/chat/copy';
import { readConfig } from './config';

describe('config', () => {
  it('message limit matches the panel', () => {
    expect(readConfig({}).limits.messageChars).toBe(MAX_QUESTION_CHARS);
  });
});
