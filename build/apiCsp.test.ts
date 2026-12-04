import { describe, expect, it } from 'vitest';
import { withApiOrigin } from './apiCsp';

const config = `{"Content-Security-Policy": "default-src 'self'; connect-src 'self'; object-src 'none'"}`;

describe('withApiOrigin', () => {
  it("adds the API's origin to connect-src", () => {
    expect(withApiOrigin(config, 'https://ask-cv-api.example.swedencentral.azurecontainerapps.io/')).toContain(
      "connect-src 'self' https://ask-cv-api.example.swedencentral.azurecontainerapps.io;",
    );
  });

  it('leaves the policy alone without an API URL', () => {
    expect(withApiOrigin(config, undefined)).toBe(config);
    expect(withApiOrigin(config, '')).toBe(config);
  });

  it('throws when the policy has no connect-src to extend', () => {
    expect(() => withApiOrigin(`{"Content-Security-Policy": "default-src 'self'"}`, 'https://api.example.com')).toThrow(/connect-src/);
  });

  it('names VITE_API_URL when it is not a URL', () => {
    expect(() => withApiOrigin(config, 'not a url')).toThrow(/VITE_API_URL/);
  });
});
