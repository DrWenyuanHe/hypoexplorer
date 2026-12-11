// Vitest configuration for the analysis tests: the evidence, ledger and registry checks that move to
// hypoexplorer-analysis in the repository split (scripts/split/manifest.txt). They all run in Node.
//
//   pnpm run test:analysis
//
// The explorer keeps vite.config.ts, whose test block also runs these files today. This file carries
// the settings the analysis tests depend on, so the analysis repository can run them without it:
// the Node environment, the retained-cache gate and a registry that never reads the machine's
// deploy configuration.
//
// Before the split the explorer's tests share src/__tests__, so in hypoexplorer the file list comes
// from check:split. In the analysis repository every test under src/ is an analysis test.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const SPLIT_CHECK = 'scripts/split/check_manifest.mts';

function analysisTests(): string[] {
  if (!existsSync(resolve(ROOT, SPLIT_CHECK))) return ['src/**/*.test.ts'];
  const listed = execFileSync(process.execPath, [resolve(ROOT, 'node_modules/tsx/dist/cli.mjs'), SPLIT_CHECK, '--list', 'analysis'], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    // A checkout with the retained evidence laid over it lists every untracked file too; past 1 MB.
    maxBuffer: 256 * 1024 * 1024,
    windowsHide: true,
  });
  return listed.split(/\r?\n/).filter((file) => /^src\/.*\.test\.ts$/.test(file));
}

// Tests that read retained evidence or pre-publication git history. The public explorer never runs
// them (vite.config.ts excludes them); here they run unless the environment declares the retained
// cache absent, as CI does (src/__tests__/retainedAuditCache.ts).
const RETAINED_EVIDENCE_TESTS = [
  'src/__tests__/analysisCorpusIntegrity.test.ts',
  'src/__tests__/concordanceReviewEvidence.test.ts',
  'src/__tests__/countConservationEvidence.test.ts',
  'src/__tests__/dedicatedReplicationEvidence.test.ts',
  'src/__tests__/keyedSourceRelationship.test.ts',
  'src/__tests__/matrixShape.test.ts',
  'src/__tests__/qualityConsistency.test.ts',
  'src/__tests__/replicationEvidence.test.ts',
  'src/__tests__/reviewedFgseaSpecies.test.ts',
  'src/__tests__/reviewedReplicationMapping.test.ts',
  'src/__tests__/reviewedTextEvidence.test.ts',
  'src/__tests__/sealedEvidenceProjection.test.ts',
  'src/__tests__/verificationAdvancement.test.ts',
];
const cacheAbsent = process.env.HYPOEXPLORER_RETAINED_CACHE === 'absent';

export default defineConfig({
  cacheDir: '.tmp/vite-analysis',
  // The registry derives bundle URLs from VITE_BUNDLE_BASE_URL. As in vite.config.ts, keep .env files
  // out of env loading and replace the expression at transform time, so every machine resolves the
  // same registry (the datasetsRegistry golden depends on it).
  envDir: resolve(ROOT, 'src/__tests__'),
  define: { 'import.meta.env.VITE_BUNDLE_BASE_URL': '""' },
  test: {
    name: 'analysis',
    environment: 'node',
    globals: true,
    include: analysisTests(),
    // countConservationEvidence and reviewedFgseaSpecies also run inside sealedEvidenceProjection,
    // under the R 4.6.0 supersession projection; vite.config.ts never runs them directly.
    exclude: [
      '**/node_modules/**',
      'src/__tests__/countConservationEvidence.test.ts',
      'src/__tests__/reviewedFgseaSpecies.test.ts',
      ...(cacheAbsent ? RETAINED_EVIDENCE_TESTS : []),
    ],
    setupFiles: ['./src/__tests__/retainedCacheSetup.ts'],
    // The same budget as vite.config.ts: evidence tests read large ledgers.
    testTimeout: 15000,
    hookTimeout: 15000,
  },
});
