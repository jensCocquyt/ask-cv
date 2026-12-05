import { describe, expect, it } from 'vitest';
import { readConfig } from './config';

describe('config', () => {
  it('storage: the account URL (managed identity) wins over a connection string', () => {
    const url = 'https://acct.table.core.windows.net/';
    expect(readConfig({ STORAGE_ACCOUNT_URL: url, STORAGE_CONNECTION_STRING: 'UseDevelopmentStorage=true' }).storage).toBe(url);
    expect(readConfig({ STORAGE_CONNECTION_STRING: 'UseDevelopmentStorage=true' }).storage).toBe('UseDevelopmentStorage=true');
    expect(readConfig({}).storage).toBeUndefined();
  });
});
