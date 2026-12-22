// Find the repository files each source file imports, and the imports that cross a split boundary.
//
// Each side can import only what it has: its own files and the contract, here also the data files,
// which stay tracked in this repository, and on the analysis side also the explorer files the
// manifest seeds into it.
// The scan is textual: static and side-effect imports, re-exports, dynamic import() and require()
// with a relative specifier. It does not see files read through fs, which the split moves by owner.

import type { Owner } from './manifest.mjs';

/** The owners each owner may import from. */
export const MAY_IMPORT: Record<Owner, readonly Owner[]> = {
  explorer: ['explorer', 'contract', 'data'],
  analysis: ['analysis', 'contract'],
  contract: ['contract'],
  data: ['data'],
};

export const SOURCE = /\.(?:[cm]?[jt]s|tsx|jsx)$/;

const SPECIFIER =
  /(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)|\brequire\(\s*['"]([^'"]+)['"]\s*\)|^\s*import\s+['"]([^'"]+)['"]/gm;

const posix = (p: string) => {
  const out: string[] = [];
  for (const part of p.split('/')) {
    if (part === '..') out.pop();
    else if (part && part !== '.') out.push(part);
  }
  return out.join('/');
};

/** The repository file a relative specifier names, trying the extensions TypeScript and tsx resolve. */
export function resolveSpecifier(from: string, specifier: string, files: ReadonlySet<string>): string | null {
  if (!specifier.startsWith('.')) return null;
  const dir = from.includes('/') ? from.slice(0, from.lastIndexOf('/')) : '';
  const base = posix(`${dir}/${specifier.split('?')[0]}`);
  const candidates = [
    base,
    base.replace(/\.mjs$/, '.mts'),
    base.replace(/\.cjs$/, '.cts'),
    base.replace(/\.js$/, '.ts'),
    base.replace(/\.js$/, '.tsx'),
    ...['.ts', '.tsx', '.mts', '.mjs', '.js', '/index.ts', '/index.tsx'].map((ext) => base + ext),
  ];
  return candidates.find((c) => files.has(c)) ?? null;
}

export function importsOf(file: string, text: string, files: ReadonlySet<string>): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(SPECIFIER)) {
    const target = resolveSpecifier(file, m[1] ?? m[2] ?? m[3] ?? m[4], files);
    if (target && target !== file) out.add(target);
  }
  return [...out];
}

export interface Crossing {
  from: string;
  /** `seed` is the analysis repository's copy of a seeded explorer file. */
  fromOwner: Owner | 'seed';
  to: string;
  toOwner: Owner;
}

/**
 * Imports whose target the importing side will not have. A seeded file (manifest `seed` lines) is an
 * explorer file the analysis repository also gets a copy of, so analysis may import it, and its own
 * imports must resolve on the analysis side too: to analysis, contract or other seeded files.
 */
export function crossings(
  edges: Iterable<[string, string[]]>,
  ownerOf: (file: string) => Owner | null,
  seeded: ReadonlySet<string> = new Set(),
): Crossing[] {
  const found: Crossing[] = [];
  for (const [from, targets] of edges) {
    const fromOwner = ownerOf(from);
    if (!fromOwner) continue;
    for (const to of targets) {
      const toOwner = ownerOf(to);
      if (!toOwner) continue;
      const analysisHasIt = seeded.has(to) || MAY_IMPORT.analysis.includes(toOwner);
      if (!MAY_IMPORT[fromOwner].includes(toOwner) && !(fromOwner === 'analysis' && analysisHasIt)) {
        found.push({ from, fromOwner, to, toOwner });
      }
      if (seeded.has(from) && !analysisHasIt) found.push({ from, fromOwner: 'seed', to, toOwner });
    }
  }
  return found;
}
