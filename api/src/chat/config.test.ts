import { afterEach, describe, expect, it, vi } from 'vitest';
import { readConfig, requiredConfig } from './config';

describe('config', () => {
  it('storage: the account URL (managed identity) wins over a connection string', () => {
    const url = 'https://acct.table.core.windows.net/';
    expect(readConfig({ STORAGE_ACCOUNT_URL: url, STORAGE_CONNECTION_STRING: 'UseDevelopmentStorage=true' }).storage).toBe(url);
    expect(readConfig({ STORAGE_CONNECTION_STRING: 'UseDevelopmentStorage=true' }).storage).toBe('UseDevelopmentStorage=true');
    expect(readConfig({}).storage).toBeUndefined();
  });

  it('effort: low for answers and medium for the job-match step unless set', () => {
    expect(readConfig({}).answer).toMatchObject({ effort: 'low', jobFitEffort: 'medium' });
    expect(readConfig({ ANSWER_EFFORT: 'low', ANSWER_EFFORT_JOB_FIT: 'high' }).answer).toMatchObject({ effort: 'low', jobFitEffort: 'high' });
    expect(() => readConfig({ ANSWER_EFFORT_JOB_FIT: 'max' })).toThrow('ANSWER_EFFORT_JOB_FIT');
  });
});

describe('requiredConfig', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('names each missing setting, and returns the config when all are set', () => {
    vi.stubEnv('CHAT_SECRET', '');
    vi.stubEnv('TURNSTILE_SECRET_KEY', '');
    expect(() => requiredConfig('secret', 'turnstileSecret')).toThrow('Set CHAT_SECRET and TURNSTILE_SECRET_KEY.');
    vi.stubEnv('CHAT_SECRET', 's3cret');
    expect(() => requiredConfig('secret', 'turnstileSecret')).toThrow('Set TURNSTILE_SECRET_KEY.');
    vi.stubEnv('TURNSTILE_SECRET_KEY', 't');
    expect(requiredConfig('secret', 'turnstileSecret')).toMatchObject({ secret: 's3cret', turnstileSecret: 't' });
  });
});
