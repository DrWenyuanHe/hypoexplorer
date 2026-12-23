// Download the GTEx, HPA and Allen Human Brain reference atlases the Expression
// survey shows beside the study data.
//
// They are generated in hypoexplorer-analysis (build:expression-external) from
// source downloads this repository does not carry (GTEx and Allen are large and carry their own terms),
// and the app loads them same-origin from /expression/<provider>/. This mirrors
// the deployed copies from the app host: about 8,200 small JSON files, 230 MB in
// total. Without them the survey reports those three collections as unavailable
// and everything else works.
//
// The HYPOMAP Visium atlas is not fetched by default: its retained source is
// tracked, so `pnpm run build:expression-visium` builds it (prepare:deploy does
// that when it is missing). Name it to mirror the deployed copy instead.
//
//   pnpm run fetch:expression
//   pnpm run fetch:expression gtex          # only the named atlases
//   HYPOEXPLORER_APP_ORIGIN=https://... pnpm run fetch:expression
//   pnpm run fetch:expression --identity    # print what the host publishes, fetch nothing else
//
// `pnpm run deploy:cf` runs this (through prepare:deploy) for any atlas that is
// missing or incomplete, because a deploy without them removes them from the site.

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ATLAS_DIRS, FETCHED_ATLAS_DIRS, atlasFiles } from '../lib/deployInputs.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const app = (process.env.HYPOEXPLORER_APP_ORIGIN || 'https://hypoexplorer.com').replace(/\/+$/, '');
const args = process.argv.slice(2).filter((arg) => arg !== '--');
const identityOnly = args.includes('--identity');
const requested = args.filter((arg) => arg !== '--identity');
const unknown = requested.filter((dir) => !ATLAS_DIRS.includes(dir));
if (unknown.length) throw new Error(`Unknown atlas ${unknown.join(', ')}; choose from ${ATLAS_DIRS.join(', ')}`);
const PROVIDERS = requested.length ? requested : [...FETCHED_ATLAS_DIRS];
const CONCURRENCY = 16;
const ATTEMPTS = 3;

class HttpError extends Error {
  constructor(url: string, readonly status: number) {
    super(`${url}: HTTP ${status}`);
  }
}

// One dropped connection (ECONNRESET, a socket closed mid-body) or a 429/5xx
// must not fail a whole CI run over 8,200 files, so those are retried with
// backoff. Other 4xx responses are real errors and fail at once.
async function fetchBytes(relative: string): Promise<Buffer> {
  const url = `${app}/expression/${relative}`;
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url);
      if (!response.ok) throw new HttpError(url, response.status);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      const retryable = !(error instanceof HttpError) || error.status === 429 || error.status >= 500;
      if (!retryable || attempt === ATTEMPTS) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** (attempt - 1)));
    }
  }
}

function save(relative: string, bytes: Buffer): void {
  const target = path.join(ROOT, 'public/expression', relative);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, bytes);
}

// CI caches the atlases under this digest of each atlas's manifest and validation
// record. Those name the source release, the shard counts and the hashes of the
// source downloads, so a republished atlas changes it. An atlas rebuilt from the
// same sources with nothing else in those two files changed would not.
if (identityOnly) {
  const identity = createHash('sha256');
  for (const provider of PROVIDERS) {
    const manifestBytes = await fetchBytes(`${provider}/manifest.json`);
    const validation = JSON.parse(manifestBytes.toString('utf8')).validationPath || 'validation.json';
    identity.update(`${provider}\n`).update(manifestBytes).update(await fetchBytes(`${provider}/${validation}`));
  }
  console.log(identity.digest('hex'));
  process.exit(0);
}

for (const provider of PROVIDERS) {
  const manifestBytes = await fetchBytes(`${provider}/manifest.json`);
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  const files = atlasFiles(manifest).map((file) => `${provider}/${file}`);
  let next = 0;
  let bytes = manifestBytes.length;
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (next < files.length) {
      const file = files[next++];
      const body = await fetchBytes(file);
      bytes += body.length;
      save(file, body);
    }
  }));
  // The manifest goes last, so an interrupted run never looks complete.
  save(`${provider}/manifest.json`, manifestBytes);
  console.log(`public/expression/${provider}: ${files.length + 1} files, ${(bytes / 1e6).toFixed(1)} MB`);
}
