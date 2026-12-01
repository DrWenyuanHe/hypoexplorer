// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveConfig } from 'vite';
import { buildDataOrigin } from '../../scripts/lib/buildOrigin.mjs';
import { bundleBaseFrom } from '../data/bundleBase';

// verify:deploy and prepare:deploy must expect the data origin `vite build`
// actually compiles in. These write real env files and hold buildDataOrigin to
// Vite's own resolved config, the value vite.config.ts stamps into version.json.

const R2 = 'https://data.example';
let root: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'build-origin-'));
  vi.stubEnv('VITE_BUNDLE_BASE_URL', undefined as unknown as string);
  delete process.env.VITE_BUNDLE_BASE_URL;
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

function envFiles(files: Record<string, string>): void {
  for (const [name, value] of Object.entries(files)) writeFileSync(path.join(root, name), `VITE_BUNDLE_BASE_URL=${value}\n`);
}

/**
 * What `vite build` resolves, normalised as the app normalises it. The defaults
 * are build()'s own (mode and NODE_ENV production), not resolveConfig's.
 */
async function viteBuildOrigin(): Promise<string> {
  const config = await resolveConfig({ root, configFile: false, logLevel: 'silent' }, 'build', 'production', 'production');
  return bundleBaseFrom(config.env.VITE_BUNDLE_BASE_URL as string | undefined);
}

describe('buildDataOrigin', () => {
  it('reads .env.production over an empty .env.local, as the build does (.env.example\'s own setup)', async () => {
    envFiles({ '.env.local': '', '.env.production': R2 });
    expect(buildDataOrigin(root)).toBe(R2);
    expect(await viteBuildOrigin()).toBe(R2);
  });

  it('lets .env.production.local and then the environment override, as the build does', async () => {
    envFiles({ '.env.production': R2, '.env.production.local': 'https://override.example/' });
    expect(buildDataOrigin(root)).toBe('https://override.example');
    expect(await viteBuildOrigin()).toBe('https://override.example');
    vi.stubEnv('VITE_BUNDLE_BASE_URL', '');
    expect(buildDataOrigin(root)).toBe('');
    expect(await viteBuildOrigin()).toBe('');
  });

  it('parses the files as Vite does: quotes, comments and a trailing slash', async () => {
    writeFileSync(path.join(root, '.env.production'), `# data origin\nVITE_BUNDLE_BASE_URL="${R2}/" # R2\n`);
    expect(buildDataOrigin(root)).toBe(R2);
    expect(await viteBuildOrigin()).toBe(R2);
  });

  it('is same-origin when nothing sets it', async () => {
    expect(buildDataOrigin(root)).toBe('');
    expect(await viteBuildOrigin()).toBe('');
  });

  it('follows the whole precedence ladder, each level over the next, as the build does', async () => {
    const ladder = ['.env', '.env.local', '.env.production', '.env.production.local'];
    for (let top = 0; top < ladder.length; top++) {
      rmSync(root, { recursive: true, force: true });
      root = mkdtempSync(path.join(tmpdir(), 'build-origin-'));
      envFiles(Object.fromEntries(ladder.slice(0, top + 1).map((f) => [f, `https://${f.slice(1)}.example`])));
      const expected = `https://${ladder[top].slice(1)}.example`;
      expect(buildDataOrigin(root)).toBe(expected);
      expect(await viteBuildOrigin()).toBe(expected);
    }
    vi.stubEnv('VITE_BUNDLE_BASE_URL', 'https://shell.example/');
    expect(buildDataOrigin(root)).toBe('https://shell.example');
    expect(await viteBuildOrigin()).toBe('https://shell.example');
  });

  // biome-ignore lint/suspicious/noTemplateCurlyInString: dotenv expansion syntax, not a template
  it('expands ${NODE_ENV} as the build does, which sets it to production first', async () => {
    vi.stubEnv('NODE_ENV', undefined as unknown as string);
    delete process.env.NODE_ENV;
    // biome-ignore lint/suspicious/noTemplateCurlyInString: dotenv expansion syntax, not a template
    writeFileSync(path.join(root, '.env.production'), 'VITE_BUNDLE_BASE_URL=https://${NODE_ENV}.example/\n');
    expect(buildDataOrigin(root)).toBe('https://production.example');
    expect(process.env.NODE_ENV).toBeUndefined();   // left as it was found
    expect(await viteBuildOrigin()).toBe('https://production.example');
  });

  // biome-ignore lint/suspicious/noTemplateCurlyInString: dotenv expansion syntax, not a template
  it('expands ${NODE_ENV} as production when it is set but empty, as the build does', async () => {
    vi.stubEnv('NODE_ENV', '');
    // biome-ignore lint/suspicious/noTemplateCurlyInString: dotenv expansion syntax, not a template
    writeFileSync(path.join(root, '.env.production'), 'VITE_BUNDLE_BASE_URL=https://data-${NODE_ENV}.example/\n');
    expect(buildDataOrigin(root)).toBe('https://data-production.example');
    expect(process.env.NODE_ENV).toBe('');   // left as it was found
    expect(await viteBuildOrigin()).toBe('https://data-production.example');
  });
});

describe('bundleBaseFrom', () => {
  it('strips every trailing slash and reads nothing as same-origin', () => {
    expect(bundleBaseFrom('https://host///')).toBe('https://host');
    expect(bundleBaseFrom(undefined)).toBe('');
    expect(bundleBaseFrom(null)).toBe('');
    expect(bundleBaseFrom('')).toBe('');
  });
});
