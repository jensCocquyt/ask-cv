import { describe, expect, it } from 'vitest';
import { readConfig } from './config';

describe('config', () => {
  it('gate cutoffs default to the values set from the live test set, and app settings override them', () => {
    expect(readConfig({}).gate).toMatchObject({ onTopicMin: 0.15, followUpMin: 0.5, mixedMax: 0.5, abuseMax: 0.5, manipulationMax: 0.8 });
    expect(readConfig({ GATE_ON_TOPIC_MIN: '0.3' }).gate.onTopicMin).toBe(0.3);
  });

  it('storage: the account URL (managed identity) wins over a connection string', () => {
    const url = 'https://acct.table.core.windows.net/';
    expect(readConfig({ STORAGE_ACCOUNT_URL: url, STORAGE_CONNECTION_STRING: 'UseDevelopmentStorage=true' }).storage).toBe(url);
    expect(readConfig({ STORAGE_CONNECTION_STRING: 'UseDevelopmentStorage=true' }).storage).toBe('UseDevelopmentStorage=true');
    expect(readConfig({}).storage).toBeUndefined();
  });
});
