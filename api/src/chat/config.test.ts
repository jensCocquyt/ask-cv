import { describe, expect, it } from 'vitest';
import { MAX_MESSAGE_CHARS } from '../../../src/chat/copy';
import { readConfig } from './config';

describe('config', () => {
  it('message limit matches the panel', () => {
    expect(readConfig({}).limits.messageChars).toBe(MAX_MESSAGE_CHARS);
  });

  it('gate cutoffs default to the values set from the live test set, and app settings override them', () => {
    expect(readConfig({}).gate).toMatchObject({ onTopicMin: 0.15, followUpMin: 0.5, mixedMax: 0.5, abuseMax: 0.5, manipulationMax: 0.8 });
    expect(readConfig({ GATE_ON_TOPIC_MIN: '0.3' }).gate.onTopicMin).toBe(0.3);
  });
});
