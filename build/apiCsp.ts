import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';

/** Adds the API's origin to connect-src in the built staticwebapp.config.json, so the browser may call it. */
// Throws rather than build a site whose chat calls the CSP would block.
export function withApiOrigin(config: string, apiUrl: string | undefined): string {
  if (!apiUrl) return config;
  let origin: string;
  try {
    origin = new URL(apiUrl).origin;
  } catch {
    throw new Error(`VITE_API_URL is not a URL: ${apiUrl}`);
  }
  const directive = "connect-src 'self'";
  if (!config.includes(directive)) throw new Error(`staticwebapp.config.json has no "${directive}" to add the API origin to`);
  return config.replace(directive, `${directive} ${origin}`);
}

/** Runs after the build, on the copy of public/staticwebapp.config.json in the output folder. */
export function apiCspPlugin(apiUrl: string | undefined): Plugin {
  let outDir = 'dist';
  return {
    name: 'api-csp',
    // Not the prerender build, which has no staticwebapp.config.json.
    apply: (_config, env) => env.command === 'build' && !env.isSsrBuild,
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const file = resolve(outDir, 'staticwebapp.config.json');
      writeFileSync(file, withApiOrigin(readFileSync(file, 'utf8'), apiUrl));
    },
  };
}
