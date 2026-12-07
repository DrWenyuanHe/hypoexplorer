// Find the repository files each source file imports, and the imports that cross a split boundary.
//
// After the split each side can import only what it will still have: its own files and the contract.
// The scan is textual: static and side-effect imports, re-exports, dynamic import() and require()
// with a relative specifier. It does not see files read through fs, which the split moves by owner.

import type { Owner } from './manifest.mjs';

/** The owners each owner may import from. */
export const MAY_IMPORT: Record<Owner, readonly Owner[]> = {
  explorer: ['explorer', 'contract'],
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
  fromOwner: Owner;
  to: string;
  toOwner: Owner;
}

export function crossings(edges: Iterable<[string, string[]]>, ownerOf: (file: string) => Owner | null): Crossing[] {
  const found: Crossing[] = [];
  for (const [from, targets] of edges) {
    const fromOwner = ownerOf(from);
    if (!fromOwner) continue;
    for (const to of targets) {
      const toOwner = ownerOf(to);
      if (toOwner && !MAY_IMPORT[fromOwner].includes(toOwner)) found.push({ from, fromOwner, to, toOwner });
    }
  }
  return found;
}
