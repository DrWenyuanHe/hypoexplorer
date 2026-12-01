// The data origin a production build compiles in, as the deploy scripts need to know it.
//
// `vite build` bakes VITE_BUNDLE_BASE_URL into the app (src/data/bundleBase.ts)
// and records it in version.json (vite.config.ts, emit-version-manifest).
// prepare:deploy checks the query generation on that origin, and verify:deploy
// compares the deployed stamp with it, so both must resolve the value exactly
// as the build does. They ask Vite: `loadEnv` applies Vite's own precedence
// (the process environment, then .env.production.local, .env.production,
// .env.local, .env) and its own dotenv parsing and expansion. verify:deploy
// used to read the files itself in another order, with .env.local above
// .env.production, so the setup .env.example describes (an empty value in
// .env.local beside the tracked .env.production) made it expect same-origin
// while the build compiled in the R2 origin, and the end of deploy:cf failed
// on a mismatch that was not there.

import { loadEnv } from 'vite';
import { bundleBaseFrom } from '../../src/data/bundleBase';

/**
 * The data origin `vite build` (production mode, this repository's deploy
 * build) compiles in for the checkout at `root`: VITE_BUNDLE_BASE_URL resolved
 * by Vite, normalised as the app normalises it (no trailing slash; '' means
 * same-origin). Production only: vite.config.ts pins test builds to
 * same-origin, which no env file can change.
 */
export function buildDataOrigin(root: string): string {
  // `vite build` sets NODE_ENV to production before it expands the env files
  // when it is unset OR empty (resolveConfig tests `!!process.env.NODE_ENV`),
  // so a value that references ${NODE_ENV} expands the way the build sees it.
  // The caller's value, empty or absent, is put back afterwards.
  const original = process.env.NODE_ENV;
  if (!original) process.env.NODE_ENV = 'production';
  try {
    return bundleBaseFrom(loadEnv('production', root, 'VITE_').VITE_BUNDLE_BASE_URL);
  } finally {
    if (original === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = original;
  }
}
