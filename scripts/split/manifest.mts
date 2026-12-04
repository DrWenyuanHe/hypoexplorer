// Parse the repository split manifest (scripts/split/manifest.txt) and resolve each file's owner.
// The rules are described at the top of the manifest; check_manifest.mts applies them to the checkout.

export const OWNERS = ['explorer', 'analysis', 'data', 'contract'] as const;
export type Owner = (typeof OWNERS)[number];

export interface Entry {
  line: number;
  owner: Owner;
  pattern: string;
  /** Exact paths rank above every pattern; patterns rank by the length of their fixed prefix. */
  rank: number;
  match: (file: string) => boolean;
}

export interface ManifestError {
  line: number;
  detail: string;
}

const WILDCARD = /[*?]/;

export function globToRegExp(pattern: string): RegExp {
  let out = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '*' && pattern[i + 1] === '*') {
      const slash = pattern[i + 2] === '/';
      out += slash ? '(?:.*/)?' : '.*';
      i += slash ? 2 : 1;
    } else if (c === '*') out += '[^/]*';
    else if (c === '?') out += '[^/]';
    else out += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${out}$`);
}

export function parseManifest(text: string): { entries: Entry[]; errors: ManifestError[] } {
  const entries: Entry[] = [];
  const errors: ManifestError[] = [];
  const seen = new Map<string, number>();
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = index + 1;
    const body = raw.replace(/#.*/, '').trim();
    if (!body) return;
    const parts = body.split(/\s+/);
    if (parts.length !== 2) {
      errors.push({ line, detail: `expected "<owner> <pattern>", got "${body}"` });
      return;
    }
    const [owner, pattern] = parts;
    if (!(OWNERS as readonly string[]).includes(owner)) {
      errors.push({ line, detail: `unknown owner "${owner}"; use one of ${OWNERS.join(', ')}` });
      return;
    }
    if (pattern.startsWith('/') || pattern.startsWith('./') || pattern.split('/').includes('..') || pattern.includes('\\')) {
      errors.push({ line, detail: `pattern "${pattern}" must be a forward-slash path relative to the repository root` });
      return;
    }
    const previous = seen.get(pattern);
    if (previous !== undefined) {
      errors.push({ line, detail: `pattern "${pattern}" is already listed on line ${previous}` });
      return;
    }
    seen.set(pattern, line);
    const exact = !WILDCARD.test(pattern);
    const regex = exact ? null : globToRegExp(pattern);
    entries.push({
      line,
      owner: owner as Owner,
      pattern,
      rank: exact ? Number.POSITIVE_INFINITY : pattern.search(WILDCARD),
      match: exact ? (file) => file === pattern : (file) => (regex as RegExp).test(file),
    });
  });
  return { entries, errors };
}

export type Resolution =
  | { file: string; kind: 'owned'; owner: Owner; entry: Entry }
  | { file: string; kind: 'unowned' }
  | { file: string; kind: 'conflict'; entries: Entry[] };

export function resolveOwner(file: string, entries: readonly Entry[]): Resolution {
  let best: Entry[] = [];
  for (const entry of entries) {
    if (!entry.match(file)) continue;
    if (!best.length || entry.rank > best[0].rank) best = [entry];
    else if (entry.rank === best[0].rank) best.push(entry);
  }
  if (!best.length) return { file, kind: 'unowned' };
  if (new Set(best.map((e) => e.owner)).size > 1) return { file, kind: 'conflict', entries: best };
  return { file, kind: 'owned', owner: best[0].owner, entry: best[0] };
}

export interface SplitReport {
  owners: Record<Owner, string[]>;
  unowned: string[];
  conflicts: { file: string; entries: Entry[] }[];
  unused: Entry[];
}

export function checkFiles(files: readonly string[], entries: readonly Entry[]): SplitReport {
  const owners = Object.fromEntries(OWNERS.map((o) => [o, [] as string[]])) as Record<Owner, string[]>;
  const unowned: string[] = [];
  const conflicts: SplitReport['conflicts'] = [];
  const used = new Set<Entry>();
  for (const file of files) {
    const r = resolveOwner(file, entries);
    if (r.kind === 'owned') {
      owners[r.owner].push(file);
      used.add(r.entry);
    } else if (r.kind === 'unowned') unowned.push(file);
    else {
      conflicts.push({ file, entries: r.entries });
      for (const e of r.entries) used.add(e);
    }
  }
  return { owners, unowned, conflicts, unused: entries.filter((e) => !used.has(e)) };
}
