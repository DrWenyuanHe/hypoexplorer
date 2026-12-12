// Exact per-file immutable rules for the content-hashed files in dist/assets/.
//
// WHY NOT `/assets/*`
// -------------------
// Cloudflare Workers static assets apply a `_headers` rule to EVERY response on
// a matching path, 404s included, and a rule cannot be conditioned on status or
// on the file existing. A `/assets/*` immutable rule therefore told browsers to
// keep a 404 for a year. That happened on the 2026-12-11 deploy (release
// b511b091): a browser that fetched the new index.html while an edge still ran
// the previous version got a 404 for the new entry chunk, cached it as
// immutable, and showed a blank app in every tab of that profile long after the
// edge served 200.
//
// Listing each emitted file by its exact path keeps the year-long immutable
// policy on the bytes that exist, while any other /assets/ URL (a file from a
// newer or older deploy, a typo, a probe) matches no rule. Cloudflare then sends
// its 404 with no Cache-Control, Expires or Last-Modified, which gives a browser
// nothing to reuse it on, so the URL is requested again on the next load.
//
// The cost is Cloudflare's cap of 100 `_headers` rules. The build fails rather
// than ship a file Cloudflare would reject or truncate. If the chunk count ever
// approaches the cap, the alternative is a Worker script that answers unmatched
// requests with `Cache-Control: no-store` (see docs/agent-context/delivery.md).

import { readdirSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';

/** The line in public/_headers that the build replaces with the per-file rules. */
export const HASHED_ASSETS_MARKER = '# @hashed-assets';
export const HASHED_ASSETS_DIR = 'assets';
export const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';
/** "You may define up to 100 header rules" — Workers static assets, _headers. */
export const MAX_HEADER_RULES = 100;

/** Sidecars that public/.assetsignore keeps out of the upload. */
const NOT_UPLOADED = /\.(?:br|gz)$/;

export interface HeaderRule { path: string; headers: string[] }

/** Parse a `_headers` file: unindented lines open a rule, indented lines are its headers. */
export function parseHeaderRules(text: string): HeaderRule[] {
  const rules: HeaderRule[] = [];
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    if (/^\s/.test(raw)) {
      rules.at(-1)?.headers.push(raw.trim());
    } else {
      rules.push({ path: raw.trim(), headers: [] });
    }
  }
  return rules;
}

/** URL paths (`/assets/...`) of the uploadable files under `<dist>/assets/`. */
export function listHashedAssets(dist: string): string[] {
  const root = join(dist, HASHED_ASSETS_DIR);
  const found: string[] = [];
  const walk = (dir: string, rel: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      const relPath = rel ? `${rel}/${name}` : name;
      if (statSync(full).isDirectory()) walk(full, relPath);
      else if (!NOT_UPLOADED.test(name)) found.push(`/${posix.join(HASHED_ASSETS_DIR, relPath)}`);
    }
  };
  walk(root, '');
  return found.sort();
}

const isAssetSplat = (path: string) => path.startsWith(`/${HASHED_ASSETS_DIR}/`) && /[*:]/.test(path);

/** Replace the marker in a `_headers` template with one immutable rule per asset. */
export function expandHashedAssetRules(template: string, assets: readonly string[]): string {
  const lines = template.split(/\r?\n/);
  const markers = lines.filter((line) => line.trim() === HASHED_ASSETS_MARKER).length;
  if (markers !== 1) {
    throw new Error(`_headers must contain the line "${HASHED_ASSETS_MARKER}" exactly once (found ${markers}).`);
  }
  const block = [...assets].sort().flatMap((asset) => [asset, `  Cache-Control: ${IMMUTABLE_CACHE_CONTROL}`]);
  const expanded = lines.flatMap((line) => (line.trim() === HASHED_ASSETS_MARKER ? block : [line])).join('\n');
  const problems = hashedAssetHeaderProblems(expanded, assets);
  if (problems.length) throw new Error(`Generated _headers is invalid:\n  ${problems.join('\n  ')}`);
  return expanded;
}

/**
 * What is wrong with a built `_headers` for these assets: a wildcard rule that
 * would also match a 404, an asset without its exact immutable rule, or more
 * rules than Cloudflare accepts. Empty when the file is right.
 */
export function hashedAssetHeaderProblems(headers: string, assets: readonly string[]): string[] {
  const rules = parseHeaderRules(headers);
  const problems: string[] = [];
  for (const rule of rules) {
    if (isAssetSplat(rule.path)) {
      problems.push(`${rule.path} is a pattern rule: it would also apply to 404s under /${HASHED_ASSETS_DIR}/`);
    }
    if (rule.path.startsWith(`/${HASHED_ASSETS_DIR}/`) && !assets.includes(rule.path)) {
      problems.push(`${rule.path} has a rule but is not in the build`);
    }
  }
  const byPath = new Map(rules.map((rule) => [rule.path, rule]));
  for (const asset of assets) {
    const rule = byPath.get(asset);
    if (!rule) problems.push(`${asset} has no Cache-Control rule`);
    else if (!rule.headers.includes(`Cache-Control: ${IMMUTABLE_CACHE_CONTROL}`)) {
      problems.push(`${asset} is not immutable (${rule.headers.join('; ') || 'no headers'})`);
    }
  }
  if (rules.length > MAX_HEADER_RULES) {
    problems.push(`${rules.length} rules exceed Cloudflare's limit of ${MAX_HEADER_RULES}`);
  }
  for (const line of headers.split(/\r?\n/)) {
    if (line.length > 2000) problems.push(`a line of ${line.length} characters exceeds Cloudflare's 2,000`);
  }
  return problems;
}
