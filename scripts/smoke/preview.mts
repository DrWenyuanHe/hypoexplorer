import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { preview } from 'vite';
import { publishedAtlasProxy } from '../lib/atlasProxy.mjs';

// Serves SMOKE_DIST_DIR (default dist) for the smoke run.
// A programmatic option avoids shell interpolation for paths with spaces.
const outDir = resolve(process.env.SMOKE_DIST_DIR || 'dist');
const { bundleBase } = JSON.parse(readFileSync(resolve(outDir, 'version.json'), 'utf8')) as { bundleBase: string };
await preview({
  // Smoke the existing artifact without rerunning source fingerprinting or build plugins.
  configFile: false,
  build: { outDir },
  preview: { host: '127.0.0.1', port: 4179, strictPort: true, proxy: publishedAtlasProxy(bundleBase) },
});
