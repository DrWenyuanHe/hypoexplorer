// The URL codec: every place the app can be, written as a hash route and read
// back again.
//
// This started as href builders for two links. The hash was READ on mount and on
// `hashchange` but never written, so the address bar said `hypoexplorer.com` no
// matter which of the eight views — or which of the ~30 datasets — you were
// looking at. Nothing on screen was addressable: no copying the URL for a
// colleague, no bookmark, no Back button, and a reload dropped you on the hub.
//
// So the codec is now total: `routeHref` and `parseRoute` cover every view, and
// `useAppRouter` runs them in both directions. Two rules keep that honest:
//
//   * PURE CODEC, NO REGISTRY VALIDATION. A hash is untrusted input — hand-typed, stale,
//     or from an older deploy — but this module does not know what a real
//     dataset, track or tab is. It reports what the URL SAYS; the router decides
//     what to do about a route naming something that no longer exists. Versioned
//     analysis payloads are structurally validated here before reaching state.
//   * ROUND-TRIPS. `parseRoute(routeHref(r))` must return `r`, because the router
//     writes with one and reads with the other; if they disagree it rewrites the
//     URL it just wrote, forever. The encoding rules below are what make that
//     true for real inputs — pathway names carry spaces and slashes, and one
//     category name ('Leptin, insulin & energy signaling') contains the very
//     comma that separates a multi-category scope.
//
// WHY HASH ROUTES AND NOT CLEAN PATHS. `/dataset/macaque_snrna` would be
// prettier, but it only works if the origin rewrites unknown paths to
// index.html. The Hostinger origin's .htaccess has no such fallback (it is a
// compression + cache policy), and every deep link the app already emits is a
// `#/...` href. A hash route needs no server cooperation at all: the same static
// index.html answers every URL, and the Cloudflare edge in front never even sees
// the fragment. Moving to clean paths later is an .htaccess rewrite plus a change
// to this file, and nothing else.
//
// Plain left-clicks on these hrefs are intercepted and handled in place (no
// reload); modified clicks fall through to the browser, so "open in new tab"
// works on them exactly as on any other link.

import type { MouseEvent } from 'react';
import { DATASET_CATEGORIES, type DatasetCategory } from '../data/datasetCategories';
import {
  parseCompareList, parseExplorerAnalysis, parseStudyAnalysis,
  type CompareViewState, type ExplorerAnalysisState, type StudyAnalysisState,
} from './analysisState';
import type { SearchFilter } from '../search/searchTypes';

export interface DatasetRoute {
  datasetId: string;
  /** Track to select within the dataset; absent → the dataset's default track. */
  trackId?: string;
  /** Track-level tab ('gene', 'pathway', …); absent → the Gene Explorer. */
  tab?: string;
}

/**
 * The deep link for a dataset, optionally at one of its tracks and tabs.
 *
 * The segments are POSITIONAL, so a tab is only expressible behind a track —
 * `#/dataset/<id>/<track>/<tab>`. A caller wanting a specific tab on the default
 * track therefore has to name that track; the router does exactly that when it
 * serializes the explorer's position.
 */
export function datasetHref(datasetId: string, trackId?: string, tab?: string): string {
  const base = `#/dataset/${encodeURIComponent(datasetId)}`;
  if (!trackId) return base;
  const withTrack = `${base}/${encodeURIComponent(trackId)}`;
  return tab ? `${withTrack}/${encodeURIComponent(tab)}` : withTrack;
}

function safeDecode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    // A malformed escape (e.g. a hand-typed "%zz") decodes to nothing useful —
    // fall back to the raw segment rather than throwing on a bad URL.
    return part;
  }
}

/**
 * Parse a location hash into a dataset route, or null when it isn't one (the
 * empty hash, an in-page anchor, an unknown route). Accepts the hash with or
 * without its leading '#' and tolerates a trailing slash.
 */
export function parseDatasetHash(hash: string | undefined | null): DatasetRoute | null {
  if (!hash) return null;
  const m = /^#?\/dataset\/([^/?#]+)(?:\/([^/?#]+))?(?:\/([^/?#]+))?\/?$/.exec(hash.trim());
  if (!m) return null;
  const datasetId = safeDecode(m[1]);
  if (!datasetId) return null;
  const trackId = m[2] ? safeDecode(m[2]) : undefined;
  const tab = m[3] ? safeDecode(m[3]) : undefined;
  if (!trackId) return { datasetId };
  return tab ? { datasetId, trackId, tab } : { datasetId, trackId };
}

// ── Compare set ─────────────────────────────────────────────────────────────

/** One column of a compare-set link: a dataset, at one of its tracks. */
export interface CompareSetRouteItem {
  datasetId: string;
  /** Absent → the dataset's default track. The router fills it in; the codec
   *  only carries what the URL says. */
  trackId?: string;
}

/**
 * The deep link for a compare set: `#/compare-set/<ds>[:<track>],<ds>[:<track>]`.
 * The genes being compared, when there are any, follow as `?genes=` (routeHref).
 *
 * Every id is percent-encoded BEFORE the separators go in. encodeURIComponent
 * escapes both ':' and ',' (to %3A and %2C), so neither separator can appear
 * inside an id on the way back — the same trick the category scope plays with
 * its comma, and what makes the split below unambiguous.
 */
export function compareSetHref(items: readonly CompareSetRouteItem[]): string {
  const segments = items.map((item) => (
    item.trackId
      ? `${encodeURIComponent(item.datasetId)}:${encodeURIComponent(item.trackId)}`
      : encodeURIComponent(item.datasetId)
  ));
  return `#/compare-set/${segments.join(',')}`;
}

/**
 * Parse a compare-set hash, or null when the hash is not one — including the
 * bare `#/compare-set`, since a comparison of nothing is not a view.
 *
 * Returns items WITHOUT a `trackId` key when the URL named none, so a parsed
 * route equals the route that produced it (the round-trip test compares with
 * toEqual, which treats an explicit `undefined` as a difference).
 */
export function parseCompareSetHash(hash: string | undefined | null): CompareSetRouteItem[] | null {
  if (!hash) return null;
  const m = /^#?\/compare-set\/([^/?#]+)\/?$/.exec(hash.trim());
  if (!m) return null;
  const items: CompareSetRouteItem[] = [];
  for (const segment of m[1].split(',')) {
    const [rawDataset, rawTrack] = segment.split(':');
    const datasetId = safeDecode(rawDataset ?? '');
    if (!datasetId) continue;
    const trackId = rawTrack ? safeDecode(rawTrack) : '';
    items.push(trackId ? { datasetId, trackId } : { datasetId });
  }
  return items.length ? items : null;
}

/**
 * The deep link for the dataset library — optionally scoped to a set of
 * categories, and optionally with one study's record open.
 *
 * The scope sits behind an `in` segment (`#/library/in/<cat>,<cat>`) so it can
 * never be read as the dataset id that may follow it. Only the CATEGORY facet is
 * in the URL, because category is the axis the app navigates BY — the hub links
 * to it and the reports section on it. Region,
 * perturbation, preparation, the search box and the N floor are refinements a
 * user makes once they have arrived; naming them here would turn every checkbox
 * into a history entry.
 */
export function libraryHref(
  datasetId?: string | null,
  categories?: readonly DatasetCategory[] | null,
): string {
  const scope = categories?.length ? `/in/${categories.map(encodeURIComponent).join(',')}` : '';
  const record = datasetId ? `/${encodeURIComponent(datasetId)}` : '';
  return `#/library${scope}${record}`;
}

/**
 * Parse a location hash into a library route.
 *
 * Returns `{ datasetId: null }` for the bare `#/library` — distinct from `null`,
 * which means "this hash is not a library route at all". Collapsing the two
 * would make `#/library` unroutable.
 */
export function parseLibraryHash(
  hash: string | undefined | null,
): { datasetId: string | null; categories: DatasetCategory[] | null } | null {
  if (!hash) return null;
  const m = /^#?\/library(?:\/in\/([^/?#]+))?(?:\/([^/?#]+))?\/?$/.exec(hash.trim());
  if (!m) return null;
  return {
    // Same drop-the-unknown rule a report's scope uses: a category name from an
    // older deploy would narrow the rail to nothing, which reads as an empty
    // corpus rather than as a stale link.
    categories: parseScope(m[1]),
    datasetId: m[2] ? safeDecode(m[2]) || null : null,
  };
}

// ── Unified search ──────────────────────────────────────────────────────────

// The filter as a URL segment. 'all' is the default and has no segment, so the
// plain `#/search/<q>` link is the one people share.
const SEARCH_FILTER_SEGMENT: Record<Exclude<SearchFilter, 'all'>, string> = { gene: 'genes', pathway: 'pathways' };

/**
 * The deep link for the unified search results page:
 * `#/search`, `#/search/<q>`, or `#/search/<q>/genes|pathways`.
 *
 * The query is ONE percent-encoded segment, so spaces, slashes, '%', '?' and '#'
 * all survive (encodeURIComponent escapes every one of them). It is trimmed, and
 * case is kept as typed: matching is the results page's business, not the URL's.
 * An empty query has nothing to filter, so it is always the bare `#/search` —
 * a filter segment needs a query segment to sit behind.
 */
export function searchHref(query: string, filter: SearchFilter = 'all'): string {
  const q = query.trim();
  if (!q) return '#/search';
  const base = `#/search/${encodeURIComponent(q)}`;
  return filter === 'all' ? base : `${base}/${SEARCH_FILTER_SEGMENT[filter]}`;
}

/**
 * Parse a search hash, or null when the hash is not one — including a malformed
 * escape in the query (a hand-typed "%zz") and an unknown filter segment. Both
 * are junk, and junk is "leave the user where they are", as for every route.
 */
export function parseSearchHash(hash: string | undefined | null): { query: string; filter: SearchFilter } | null {
  if (!hash) return null;
  const m = /^#?\/search(?:\/([^/?#]+)(?:\/([^/?#]+))?)?\/?$/.exec(hash.trim());
  if (!m) return null;
  let query = '';
  if (m[1]) {
    try {
      query = decodeURIComponent(m[1]).trim();
    } catch {
      return null;
    }
  }
  let filter: SearchFilter = 'all';
  if (m[2]) {
    const named = (Object.keys(SEARCH_FILTER_SEGMENT) as Array<keyof typeof SEARCH_FILTER_SEGMENT>)
      .find((key) => SEARCH_FILTER_SEGMENT[key] === m[2]);
    if (!named) return null;
    filter = named;
  }
  // Same rule as the writer: no query, nothing to filter.
  return { query, filter: query ? filter : 'all' };
}

// ── The full route union ────────────────────────────────────────────────────

/**
 * Everywhere the app can be, as data.
 *
 * The `view` strings match `AppView` in appRouter structurally rather than by
 * import: the router imports this module, so importing its type back would be a
 * cycle. `setView(route.view)` is where the two meet, and drift between them is
 * a type error there.
 */
export type AppRoute =
  | { view: 'hub' }
  | { view: 'library'; datasetId: string | null; categories: DatasetCategory[] | null }
  // `compare` rides only on a Compare route (trackId 'compare'): which tracks,
  // genes and sub-tab it shows. Its sub-tab is the path's tab segment
  // (`/compare/pathways`); its lists are query fields beside `analysis`.
  | { view: 'explorer'; datasetId: string; trackId?: string; tab?: string; analysis?: ExplorerAnalysisState; compare?: CompareViewState }
  // A report always names its term. The term-less landings that opened the old
  // gene and pathway search dialog are retired; see `isRetiredSearchLanding`.
  | { view: 'report'; gene: string; scope: DatasetCategory[] | null; analysis?: StudyAnalysisState }
  | { view: 'pathway-report'; pathway: string; analysis?: StudyAnalysisState }
  // The compare set names its columns, never nothing: an empty list is not a
  // route, so `parseCompareSetHash` returns null for it. `genes` are the ones
  // being compared, left out when there are none.
  | { view: 'compare-set'; items: CompareSetRouteItem[]; genes?: string[] }
  | { view: 'tracker'; acc: string | null }
  | { view: 'methodology' }
  | { view: 'verification' }
  | { view: 'nomenclature' }
  // The unified gene + pathway results page. '' is its empty state, not null:
  // unlike the report landings, an empty query has exactly one address
  // (`#/search`), which `searchHref` always emits for it, so there is no
  // `#/search/` for a forgetful call site to produce.
  | { view: 'search'; query: string; filter: SearchFilter };

// A report's category scope is a LIST inside one URL segment. Each name is
// percent-encoded before joining, which is what makes ',' safe as the separator:
// encodeURIComponent escapes a comma to %2C, so the one category name that
// contains one cannot split itself in half on the way back.
function scopeSegment(scope: DatasetCategory[] | null | undefined): string {
  if (!scope?.length) return '';
  return `/${scope.map(encodeURIComponent).join(',')}`;
}

/**
 * A gene as a URL segment, kept clear of the `in` marker.
 *
 * `#/gene/in/<cats>` is a retired scoped landing that opens search, so a gene
 * symbol of exactly "in" would round-trip into the search page. No real
 * symbol is named that — but the search box will hand over whatever was typed,
 * and the round-trip invariant at the top of this file is stated for every route
 * the router can hold, not merely for the plausible ones. Percent-escaping the
 * first character makes the marker unmatchable; `safeDecode` undoes it on the
 * way back in, so the gene survives intact.
 */
function geneSegment(gene: string): string {
  const encoded = encodeURIComponent(gene);
  if (encoded !== 'in') return encoded;
  return `%${gene.charCodeAt(0).toString(16)}${encoded.slice(1)}`;
}

// Unknown category names are dropped rather than carried through: scope selects
// the report's sections, so a stale name from an older deploy would silently
// narrow the report to nothing. An all-unknown scope
// degrades to null — "all categories" — which is what an unscoped link means.
function parseScope(segment: string | undefined): DatasetCategory[] | null {
  if (!segment) return null;
  const known = segment
    .split(',')
    .map(safeDecode)
    .filter((name): name is DatasetCategory => (DATASET_CATEGORIES as readonly string[]).includes(name));
  return known.length ? known : null;
}

// ── Lists in a comparison's query ───────────────────────────────────────────
// Shared by the explorer's Compare (`pops`, `genes`) and the compare set (`genes`).

/** The explorer's Compare track id, as it appears in a dataset path. Spelled
 *  here rather than imported from explorerPosition, which imports this module. */
const COMPARE_SEGMENT = 'compare';

// Each id is percent-encoded BEFORE the commas go in, so a comma inside an id
// (%2C) can never split it on the way back — the compare-set link's trick.
function compareList(ids: readonly string[]): string {
  return ids.map(encodeURIComponent).join(',');
}

// Limits match the explorer analysis's gene list; a track list is far smaller.
const COMPARE_POPS_LIMIT = 1000;
const COMPARE_GENES_LIMIT = 100000;

/** One list field: undefined when the query lacks it, null when it is malformed. */
function queryList(query: string, params: URLSearchParams, key: string, limit: number): string[] | null | undefined {
  // Read from the raw query so an id's own %2C stays inside it.
  const value = query.split('&').find((part) => part.startsWith(`${key}=`))?.slice(key.length + 1);
  // Present but not spelled plainly (an encoded key): reject, never drop it.
  if (value === undefined) return params.has(key) ? null : undefined;
  return parseCompareList(value.split(',').map(safeDecode), limit);
}

/** Whether the query holds only `allowed` keys, at least one, and none twice. */
function onlyQueryKeys(params: URLSearchParams, allowed: readonly string[]): boolean {
  const keys = [...params.keys()];
  return keys.length > 0 && keys.every((key) => allowed.includes(key)) && new Set(keys).size === keys.length;
}

/** A compare set's query is its genes and nothing else. It fails closed, like Compare's below. */
function parseCompareSetQuery(
  route: Extract<AppRoute, { view: 'compare-set' }>, query: string, params: URLSearchParams,
): AppRoute | null {
  if (!onlyQueryKeys(params, ['genes'])) return null;
  const genes = queryList(query, params, 'genes', COMPARE_GENES_LIMIT);
  return genes ? { ...route, genes } : null;
}

/**
 * A Compare route's query: `pops`, `genes` and the usual `analysis`, each at
 * most once and nothing else. Fails closed like every saved state: a malformed
 * field rejects the link rather than becoming a different comparison.
 */
function parseCompareQuery(
  route: Extract<AppRoute, { view: 'explorer' }>, query: string, params: URLSearchParams,
): AppRoute | null {
  if (!onlyQueryKeys(params, ['pops', 'genes', 'analysis'])) return null;
  const pops = queryList(query, params, 'pops', COMPARE_POPS_LIMIT);
  const genes = queryList(query, params, 'genes', COMPARE_GENES_LIMIT);
  if (pops === null || genes === null) return null;
  let analysis: ExplorerAnalysisState | undefined;
  if (params.has('analysis')) {
    try {
      const parsed = parseExplorerAnalysis(JSON.parse(params.get('analysis') as string));
      if (!parsed) return null;
      analysis = parsed;
    } catch { return null; }
  }
  const compare: CompareViewState = { ...route.compare, ...(pops ? { pops } : {}), ...(genes ? { genes } : {}) };
  return {
    ...route,
    ...(Object.keys(compare).length ? { compare } : {}),
    ...(analysis ? { analysis } : {}),
  };
}

/** The hash for a route. The inverse of `parseRoute`. */
export function routeHref(route: AppRoute): string {
  if (route.view === 'explorer' && (route.compare || route.analysis)) {
    const { analysis, compare, ...position } = route;
    const path = routeHref(compare?.mode === 'pathways' ? { ...position, tab: 'pathways' } : position);
    // Field order is part of the link: pops, genes, then analysis — so a link
    // with only an analysis is byte-identical to what it always was.
    const query = [
      ...(compare?.pops?.length ? [`pops=${compareList(compare.pops)}`] : []),
      ...(compare?.genes?.length ? [`genes=${compareList(compare.genes)}`] : []),
      ...(analysis ? [`analysis=${encodeURIComponent(JSON.stringify(analysis))}`] : []),
    ];
    return query.length ? `${path}?${query.join('&')}` : path;
  }
  if ('analysis' in route && route.analysis) {
    const { analysis, ...position } = route;
    return `${routeHref(position)}?analysis=${encodeURIComponent(JSON.stringify(analysis))}`;
  }
  switch (route.view) {
    case 'hub':
      return '#/';
    case 'library':
      return libraryHref(route.datasetId, route.categories);
    case 'explorer':
      return datasetHref(route.datasetId, route.trackId, route.tab);
    case 'report':
      return `#/gene/${geneSegment(route.gene)}${scopeSegment(route.scope)}`;
    case 'compare-set':
      return `${compareSetHref(route.items)}${route.genes?.length ? `?genes=${compareList(route.genes)}` : ''}`;
    case 'pathway-report':
      // Study scope lives in the versioned analysis payload when present.
      return `#/pathway/${encodeURIComponent(route.pathway)}`;
    case 'tracker':
      return route.acc ? `#/tracker/${encodeURIComponent(route.acc)}` : '#/tracker';
    case 'methodology':
      return '#/methodology';
    case 'verification':
      return '#/verification';
    case 'nomenclature':
      return '#/nomenclature';
    case 'search':
      return searchHref(route.query, route.filter);
  }
}

/**
 * True for the retired term-less report landings: `#/gene`, `#/gene/in/<cats>`
 * and `#/pathway`, with or without a saved `?analysis=`. They opened the old
 * gene and pathway search dialog; links shared while it existed now open the
 * unified search page. A saved study selection on one has no search-page
 * equivalent and is dropped. `#/gene/in` alone is still a gene named "in".
 */
export function isRetiredSearchLanding(hash: string | undefined | null): boolean {
  const path = (hash ?? '').trim().split('?')[0];
  return /^#?\/(?:gene(?:\/in\/[^/?#]+)?|pathway)\/?$/.test(path);
}

/**
 * Parse a location hash into a route, or null when the hash names no route the
 * app knows.
 *
 * `null` means "leave the user where they are" — an in-page anchor, a hash from
 * a future deploy, junk someone typed. Deliberately NOT the hub: yanking someone
 * home because a link had a typo is worse than ignoring the typo.
 *
 * The empty hash IS the hub, though. It is the bare site root, and it is what
 * Back out of the first deep link lands on.
 */
export function parseRoute(hash: string | undefined | null): AppRoute | null {
  const h = (hash ?? '').trim();
  if (isRetiredSearchLanding(h)) return { view: 'search', query: '', filter: 'all' };
  const queryAt = h.indexOf('?');
  if (queryAt >= 0) {
    if (h.length > 2000000) return null;
    const route = parseRoute(h.slice(0, queryAt));
    const query = h.slice(queryAt + 1);
    const params = new URLSearchParams(query);
    if (route?.view === 'explorer' && route.trackId === COMPARE_SEGMENT) return parseCompareQuery(route, query, params);
    if (route?.view === 'compare-set') return parseCompareSetQuery(route, query, params);
    // Not params.size: Safari/iOS before 17 lacks it, which would reject every link.
    if (!route || [...params.keys()].length !== 1 || !params.has('analysis')) return null;
    try {
      const value: unknown = JSON.parse(params.get('analysis') as string);
      if (route.view === 'explorer') {
        const analysis = parseExplorerAnalysis(value);
        return analysis ? { ...route, analysis } : null;
      }
      if (route.view === 'report' || route.view === 'pathway-report') {
        const analysis = parseStudyAnalysis(value);
        return analysis ? { ...route, analysis } : null;
      }
    } catch { /* Invalid saved state is not a request for a wider analysis. */ }
    return null;
  }
  if (h === '' || h === '#' || h === '#/' || h === '/') return { view: 'hub' };

  const library = parseLibraryHash(h);
  if (library) return { view: 'library', ...library };

  const dataset = parseDatasetHash(h);
  // Methodology was an explorer tab until it became its own page; links shared
  // while it was one still open it.
  if (dataset?.tab === 'methodology') return { view: 'methodology' };
  // Data Sources was a tab until it was retired: it listed every study, which
  // the library does. Links shared while it existed open this study's record.
  if (dataset?.tab === 'datasources') return { view: 'library', datasetId: dataset.datasetId, categories: null };
  if (dataset?.trackId === COMPARE_SEGMENT && (dataset.tab === 'pathways' || dataset.tab === 'genes')) {
    // Compare's sub-tab: `/compare/pathways`. `/compare/genes` is the default,
    // accepted so a hand-typed link works, and written back without it.
    const { tab, ...position } = dataset;
    return { view: 'explorer', ...position, ...(tab === 'pathways' ? { compare: { mode: 'pathways' } } : {}) };
  }
  if (dataset) return { view: 'explorer', ...dataset };

  // Term-less forms (`#/gene`, `#/gene/in/<cats>`) were claimed above as
  // retired landings, which is also what keeps the `in` marker from reading as
  // a gene named "in" here.
  const gene = /^#?\/gene\/([^/?#]+)(?:\/([^/?#]+))?\/?$/.exec(h);
  if (gene) return { view: 'report', gene: safeDecode(gene[1]), scope: parseScope(gene[2]) };

  // Tried before the one-gene compare below. That pattern cannot actually claim
  // this one — it requires a '/' straight after "compare", and here the next
  // character is '-' — but reading the more specific route first keeps the two
  // from ever depending on that detail.
  const compareSet = parseCompareSetHash(h);
  if (compareSet) return { view: 'compare-set', items: compareSet };

  // `#/compare/<gene>` was the side-by-side bar view of one gene across studies.
  // It was retired: the gene page lists the same per-study results and previews
  // each study's bars. Links shared while it existed open that gene's page.
  const compare = /^#?\/compare\/([^/?#]+)(?:\/([^/?#]+))?\/?$/.exec(h);
  if (compare) return { view: 'report', gene: safeDecode(compare[1]), scope: parseScope(compare[2]) };

  const pathway = /^#?\/pathway\/([^/?#]+)\/?$/.exec(h);
  if (pathway) return { view: 'pathway-report', pathway: safeDecode(pathway[1]) };

  const tracker = /^#?\/tracker(?:\/([^/?#]+))?\/?$/.exec(h);
  if (tracker) return { view: 'tracker', acc: tracker[1] ? safeDecode(tracker[1]) || null : null };

  // Statistics was its own page until it merged into Methods & statistics;
  // links shared while it was one still open the merged page.
  if (/^#?\/statistics\/?$/.test(h)) return { view: 'methodology' };
  if (/^#?\/methodology\/?$/.test(h)) return { view: 'methodology' };
  if (/^#?\/verification\/?$/.test(h)) return { view: 'verification' };

  if (/^#?\/nomenclature\/?$/.test(h)) return { view: 'nomenclature' };
  // The expression survey page was retired when the survey moved onto the
  // gene page; its catalog and sources are sections of Methods & statistics.
  if (/^#?\/expression\/?$/.test(h)) return { view: 'methodology' };

  const search = parseSearchHash(h);
  if (search) return { view: 'search', ...search };

  return null;
}

/**
 * True when a click on an in-app link should be handled by the app rather than
 * the browser: primary button, no modifier keys, not already handled. Modified
 * clicks (⌘/Ctrl/Shift/Alt, middle button) keep their native behavior so
 * "open in new tab" works on these links exactly as it does on any other.
 */
export function isPlainLeftClick(e: MouseEvent): boolean {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.defaultPrevented;
}
