import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expressionManifestKey, isBuildId, POINTERS } from '../../src/data/dataOriginLayout';
import { type BundleRevisions, storedUrl } from '../../src/data/bundleRevisions';
import { queryRoot } from './queryRoot.mjs';
import { sha256 } from './releaseBuild.mjs';

export interface ServedDataCheck { ok: boolean; name: string; detail: string }
export type FetchBytes = (url: string) => Promise<{ status: number; body: Buffer }>;

// Deliberate samples: an animal-pseudobulk track and a factorial deposited-value
// track. These checks establish exact bytes for these objects, not the corpus.
export const REPRESENTATIVE_TRACKS = [
  '/datasets/macaque_snrna/track_Ast1.js',
  '/datasets/mouse_pomc_maternal_hfd_gse135639/track_pomc.js',
] as const;

export async function verifyServedReleaseData(
  root: string,
  options: { dataOrigin: string; localBundleBase: string; bundleVersion: string; querySha256: string | null; expressionBuildId: string | null; revisions: BundleRevisions },
  fetchBytes: FetchBytes,
): Promise<ServedDataCheck[]> {
  const results: ServedDataCheck[] = [];
  const publicDir = resolve(root, 'public');
  const catalogDir = queryRoot(root, options.localBundleBase);
  let qcInputs: Record<string, unknown> | undefined;
  const version = `?v=${encodeURIComponent(options.bundleVersion)}`;
  const expressionBuildId = isBuildId('expression', options.expressionBuildId) ? options.expressionBuildId : null;
  const targets = [
    { path: `/${POINTERS.tracks.key}`, suffix: version, name: 'deployed query pointer matches release SHA-256', pinnedHash: options.querySha256 },
    { path: `/${POINTERS.expression.key}`, suffix: version, name: 'deployed expression pointer matches local bytes' },
    ...(expressionBuildId ? [{
      path: `/${expressionManifestKey(expressionBuildId)}`, suffix: '',
      name: 'deployed pinned expression manifest matches local bytes',
    }] : []),
    ...REPRESENTATIVE_TRACKS.map((path) => ({ path, suffix: version, name: `sampled track matches expected SHA-256: ${path}` })),
  ];
  if (!expressionBuildId) {
    results.push({ ok: false, name: 'deployed pinned expression manifest matches local bytes', detail: 'No valid local expression build identity' });
  }
  for (const target of targets) {
    try {
      const query = target.path.startsWith('/query/');
      const file = join(query ? catalogDir : publicDir, target.path);
      // A hosted build can coexist with reduced offline tracks or no local tracks.
      // The committed QC inputs record the full track digests independently of the host.
      const useLedger = !query && options.localBundleBase && (catalogDir !== publicDir || !existsSync(file));
      let expected: string;
      if (useLedger) {
        qcInputs ??= JSON.parse(readFileSync(resolve(root, 'data/internal-qc/assessments.generated.json'), 'utf8')).inputs;
        const digest = qcInputs?.[`public${target.path}`];
        if (typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) {
          throw new Error(`Missing or invalid QC input SHA-256 for public${target.path}`);
        }
        expected = digest;
      } else {
        expected = sha256(readFileSync(file));
      }
      if ('pinnedHash' in target && (!target.pinnedHash || target.pinnedHash !== expected)) {
        throw new Error('Local query pointer does not match the release identity');
      }
      const url = storedUrl(`${options.dataOrigin.replace(/\/+$/, '')}${target.path}${target.suffix}`, options.revisions);
      const remote = await fetchBytes(url);
      const actual = sha256(remote.body);
      const ok = remote.status === 200 && actual === expected;
      results.push({ ok, name: target.name, detail: ok
        ? `${url}: ${remote.body.length} bytes, SHA-256 ${expected}${useLedger ? ' (QC ledger)' : ''}`
        : `${url}: HTTP ${remote.status}, SHA-256 ${actual}; expected ${expected}` });
    } catch (error) {
      results.push({ ok: false, name: target.name, detail: String(error) });
    }
  }
  return results;
}
