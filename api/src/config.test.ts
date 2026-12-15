import { afterEach, describe, expect, it, vi } from 'vitest';
import { readConfig, requiredConfig } from './config';

describe('config', () => {
  it('storage: the account URL (managed identity) wins over a connection string', () => {
    const url = 'https://acct.table.core.windows.net/';
    expect(
      readConfig({
        STORAGE_ACCOUNT_URL: url,
        STORAGE_CONNECTION_STRING: 'UseDevelopmentStorage=true',
      }).storage,
    ).toBe(url);
    expect(readConfig({ STORAGE_CONNECTION_STRING: 'UseDevelopmentStorage=true' }).storage).toBe(
      'UseDevelopmentStorage=true',
    );
    expect(readConfig({}).storage).toBeUndefined();
  });

  it('effort: low for answers and medium for the job-match step unless set', () => {
    expect(readConfig({}).answer).toMatchObject({ effort: 'low', jobFitEffort: 'medium' });
    expect(
      readConfig({ ANSWER_EFFORT: 'low', ANSWER_EFFORT_JOB_FIT: 'high' }).answer,
    ).toMatchObject({
      effort: 'low',
      jobFitEffort: 'high',
    });
    expect(() => readConfig({ ANSWER_EFFORT_JOB_FIT: 'max' })).toThrow('ANSWER_EFFORT_JOB_FIT');
  });
});

describe('httpConfig', () => {
  it('reads the switch, origins and IP hop', () => {
    const http = readConfig({
      CHAT_ENABLED: 'true',
      ALLOWED_ORIGINS: ' https://a.dev, ,https://b-*.net ',
      CLIENT_IP_HOP: '2',
    }).http;
    expect(http).toEqual({
      enabled: true,
      origins: ['https://a.dev', 'https://b-*.net'],
      clientIpHop: 2,
      logForwardedFor: false,
    });
  });

  it('is off, with no origins and hop 1, by default', () => {
    expect(readConfig({}).http).toEqual({
      enabled: false,
      origins: [],
      clientIpHop: 1,
      logForwardedFor: false,
    });
  });

  it('counts an IP hop that is not a whole number of 1 or more as 1', () => {
    for (const value of ['0', '-1', '1.5', 'two'])
      expect(readConfig({ CLIENT_IP_HOP: value }).http.clientIpHop).toBe(1);
  });
});

describe('requiredConfig', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('names each missing setting, and returns the config when all are set', () => {
    vi.stubEnv('CHAT_SECRET', '');
    vi.stubEnv('TURNSTILE_SECRET_KEY', '');
    expect(() => requiredConfig('secret', 'turnstileSecret')).toThrow(
      'Set CHAT_SECRET and TURNSTILE_SECRET_KEY.',
    );
    vi.stubEnv('CHAT_SECRET', 's3cret');
    expect(() => requiredConfig('secret', 'turnstileSecret')).toThrow('Set TURNSTILE_SECRET_KEY.');
    vi.stubEnv('TURNSTILE_SECRET_KEY', 't');
    expect(requiredConfig('secret', 'turnstileSecret')).toMatchObject({
      secret: 's3cret',
      turnstileSecret: 't',
    });
  });
});
