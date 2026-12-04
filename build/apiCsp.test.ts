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
});
