// Route landing: what the app should do with a route it read.
//
// The app router used to answer that question twice. A synchronous `bootState`
// read the URL the app was opened at, and `applyRoute` read every later one
// (Back/Forward, an edited address bar, a pasted link). The two switched over
// the same views and disagreed in the places that matter: a refused boot link
// still saved its chart scale, a Compare link whose bad `analysis` was not the
// first query key was refused at neither, and the same `#/dataset/<id>` link
// landed on a different track depending on where the user already was.
//
// This module is the one reader. It is pure: no React, no `window`, no network.
// The router (appRouter.ts) is its driver. It holds the state, loads a
// dataset's metadata when a track has to be checked, and writes history.
//
// Contract:
//   landHash(hash)   -> Landing   the URL as typed (adds the refusal a parse failure implies)
//   landRoute(route) -> Landing   the registry's vote on one parsed route
//   settleExplorer(route, dataset, populations | null) -> Settled
//                                  the explorer decision once the dataset's populations are known
//   followed(settled, scale) -> Settled
//                                  the same, for an address the reader followed into an open app
//   applyPage(state, page) -> PageState
//                                  the one transition for a page landing, at boot and after
//   routeOf(state, ...) -> hash, pageName(state, ...) -> the page's name
//                                  the way out: the address and the tab title of where the app is
//
// Rules:
//   * A URL IS UNTRUSTED INPUT. The codec (utils/appLinks.ts) says what a URL
//     names; this module checks it against the registry.
//   * A REFUSAL APPLIES NOTHING: no view, no explorer intent, no chart scale.
//   * A LINK THAT LEADS NOWHERE SAYS SO. A study the registry lacks (an explorer
//     link, a library record, every column of a compare set), or a `#/…` address
//     no view answers, lands on the home page at boot and leaves the current
//     view alone after, and its landing names what was not found (`missing`) for
//     the page to say (common/MissingLinkNotice.tsx). A compare set that lost
//     only some of its columns opens with the rest and names the others the same
//     way. The router holds it until the next navigation attempt. An in-page
//     anchor (`#some-anchor`) names no page, so nothing was missed.
//   * A URL DESTINATION IS ABSOLUTE. An explorer route that names no track, or
//     names one the dataset lacks, lands on the dataset's default track, and one
//     with no saved analysis on the study's own defaults (`followed`), so the
//     same link lands in the same place whatever was open. "Keep the current
//     track", and a session carried from study to study, belong to the in-app
//     verbs, which never read a URL.
//   * NOTHING OPENS UNDER A NAME THAT WAS NOT CHECKED. When a dataset's metadata
//     does not load, only its default track, which the registry vouches for,
//     opens; a link to any other population is refused and keeps its address.
//   * THE CHART SCALE TRAVELS ONLY WITH A PAGE LANDING. An explorer analysis's
//     scale is applied by the shell along with the rest of its analysis.

import type { AppView } from './appRouter';
import { getDataset, type DatasetCategory } from './data/datasets';
import type { Dataset } from './types';
import { listContrasts } from './data/contrasts';
import { COMPARE_TRACK, type NavigationIntent } from './explorer/explorerPosition';
import { openingAnalysis } from './explorer/explorerSession';
import { type AppRoute, type CompareSetRouteItem, parseRoute, routeHref } from './utils/appLinks';
import { DEFAULT_EXPLORER_TAB, EXPLORER_TABS } from './explorer/explorerTabs';
import type { ExplorerAt } from './explorer/useExplorer';
import { COMPARE_SET_MAX, compareSetKey, type CompareSetItem } from './compareset/compareSetStore';
import { landCompareLink } from './compare/compareView';
import type { ChartScale } from './utils/chartScale';
import { DEFAULT_STUDY_SELECTION, selectionFromLink, selectionLink, type StudySelection } from './crossdataset/studySelectionLink';
import type { SearchFilter } from './search/searchTypes';
import { describePathway } from './search/searchVocabulary';

/** Why a route was refused. Each one shows the error page and applies nothing. */
export type RouteRefusal =
  | 'invalid-analysis'
  | 'dataset-unavailable'
  | 'contrast-unavailable'
  | 'population-unavailable'
  | 'compare-unavailable'
  | 'population-unverifiable';

export const REFUSAL_MESSAGE: Readonly<Record<RouteRefusal, string>> = {
  'invalid-analysis': 'This saved analysis is invalid or uses an unsupported version. Its settings have not been applied.',
  'dataset-unavailable': 'The saved dataset is not available in this release. Its settings have not been applied.',
  'contrast-unavailable': 'The saved comparison is not available in this dataset. Its settings have not been applied.',
  'population-unavailable': 'The saved population is not available in this dataset. Its settings have not been applied.',
  'compare-unavailable': 'Compare is not available for this dataset. Its settings have not been applied.',
  // Said for a plain link too, which saved no settings: it names what was not
  // done. The one refusal another try can lift, so its page offers one.
  'population-unverifiable': 'The population in this link could not be checked, because the study information did not load. The link has not been applied.',
};

/** Everything the router holds about which page is showing, as one value. */
export interface PageState {
  view: AppView;
  reportGene: string | null;
  reportPathway: string | null;
  geneStudySelection: StudySelection;
  pathwayStudySelection: StudySelection;
  trackerSelectedAcc: string | null;
  libraryDatasetId: string | null;
  libraryCategories: DatasetCategory[] | null;
  compareSetItems: CompareSetItem[];
  /** The genes the compare set shows, upper-cased as its selection keys them. */
  compareSetGenes: string[];
  searchQuery: string;
  searchFilter: SearchFilter;
}

/** A full-page destination, already checked against the registry. */
export type PageLanding =
  | { view: 'hub' | 'methodology' | 'verification' | 'nomenclature' }
  | { view: 'tracker'; acc: string | null }
  | { view: 'search'; query: string; filter: SearchFilter }
  | { view: 'library'; datasetId: string | null; categories: DatasetCategory[] | null }
  | { view: 'report'; gene: string; selection: StudySelection }
  | { view: 'pathway-report'; pathway: string; selection: StudySelection }
  | { view: 'compare-set'; items: CompareSetItem[]; genes?: string[] };

/** What a link asked for that this release does not have. The ids are untrusted text from the URL. */
export type MissingLink =
  | { kind: 'study'; id: string }
  | { kind: 'page' }
  /** A compare set that opened without these studies. */
  | { kind: 'columns'; ids: readonly string[] };

type ExplorerRoute = Extract<AppRoute, { view: 'explorer' }>;
type OpenIntent = Extract<NavigationIntent, { type: 'open' }>;

export type Landing =
  /** Not a route (an in-page anchor): leave the view, and the address, alone. */
  | { kind: 'ignore' }
  /** Names nothing this release has, and carries no analysis: stay, restore the address bar, and say what was missing. */
  | { kind: 'stay'; missing: MissingLink }
  | { kind: 'refuse'; refusal: RouteRefusal }
  /** `missing` when the page opened without something its link named. */
  | { kind: 'page'; page: PageLanding; chartScale?: ChartScale; missing?: MissingLink }
  /** Always names a track or Compare: a URL destination is absolute. */
  | { kind: 'explorer'; intent: OpenIntent }
  /** A named track or Compare needs the dataset's populations; the driver loads them and calls `settleExplorer`. */
  | { kind: 'verify'; route: ExplorerRoute; dataset: Dataset };

export type Settled = Exclude<Landing, { kind: 'verify' }>;

/** The page state before any route has landed. A report cannot open without its term, so it starts on the hub. */
export function initialPage(initialView: AppView): PageState {
  return {
    view: initialView === 'report' || initialView === 'pathway-report' ? 'hub' : initialView,
    reportGene: null,
    reportPathway: null,
    geneStudySelection: DEFAULT_STUDY_SELECTION,
    pathwayStudySelection: DEFAULT_STUDY_SELECTION,
    trackerSelectedAcc: null,
    libraryDatasetId: null,
    libraryCategories: null,
    compareSetItems: [],
    compareSetGenes: [],
    searchQuery: '',
    searchFilter: 'all',
  };
}

/**
 * One page landing applied to the page state. It sets what the landing names
 * and leaves the rest alone, so the other report kind's study selection
 * survives a visit to this one.
 */
export function applyPage(state: PageState, page: PageLanding): PageState {
  switch (page.view) {
    case 'hub':
    case 'methodology':
    case 'verification':
    case 'nomenclature':
      return { ...state, view: page.view };
    case 'tracker':
      return { ...state, view: 'tracker', trackerSelectedAcc: page.acc };
    case 'search':
      return { ...state, view: 'search', searchQuery: page.query, searchFilter: page.filter };
    case 'library':
      return { ...state, view: 'library', libraryDatasetId: page.datasetId, libraryCategories: page.categories };
    case 'report':
      return { ...state, view: 'report', reportGene: page.gene, geneStudySelection: page.selection };
    case 'pathway-report':
      return { ...state, view: 'pathway-report', reportPathway: page.pathway, pathwayStudySelection: page.selection };
    case 'compare-set':
      return { ...state, view: 'compare-set', compareSetItems: page.items, compareSetGenes: page.genes ?? [] };
  }
}

/**
 * The hash that names where the app is: the write side of this module, the
 * inverse of `landHash`. Null when it cannot be named yet (the explorer
 * before it has reported a position, a report without its term). The hub is
 * the empty string, not '#/': it is the bare site root, and landing there
 * should leave `hypoexplorer.com` looking like `hypoexplorer.com`. Each
 * link is the shortest that still lands back where the app is;
 * routeRoundTrip.test.ts holds every view to that.
 */
export function routeOf(page: PageState, chartScale: ChartScale, explorerAt?: ExplorerAt): string | null {
  switch (page.view) {
    case 'hub':
      return '';
    case 'methodology':
      return routeHref({ view: 'methodology' });
    case 'verification':
      return routeHref({ view: 'verification' });
    case 'nomenclature':
      return routeHref({ view: 'nomenclature' });
    case 'tracker':
      return routeHref({ view: 'tracker', acc: page.trackerSelectedAcc });
    case 'search':
      return routeHref({ view: 'search', query: page.searchQuery, filter: page.searchFilter });
    case 'library':
      return routeHref({ view: 'library', datasetId: page.libraryDatasetId, categories: page.libraryCategories });
    // A report always names its term; the guards narrow the shared state to
    // `string`. A term-less report is never entered, so it never writes.
    case 'report':
      // The selection's link form supplies the path scope and the snapshot.
      return page.reportGene ? routeHref({ view: 'report', gene: page.reportGene, scope: null,
        ...selectionLink('gene', page.geneStudySelection, chartScale) }) : null;
    case 'pathway-report':
      return page.reportPathway ? routeHref({ view: 'pathway-report', pathway: page.reportPathway,
        ...selectionLink('pathway', page.pathwayStudySelection, chartScale) }) : null;
    case 'compare-set':
      // Shortest URL that round-trips, as the explorer arm does: a dataset's
      // default track is implied by the dataset, so it stays out of the link.
      return page.compareSetItems.length
        ? routeHref({
            view: 'compare-set',
            items: page.compareSetItems.map((item) => {
              const ds = getDataset(item.datasetId);
              return ds && item.trackId === ds.defaultTrack
                ? { datasetId: item.datasetId }
                : { datasetId: item.datasetId, trackId: item.trackId };
            }),
            genes: page.compareSetGenes,
          })
        // The view stays up, empty, while it offers the last column back
        // (Undo); its URL is the library's, since a comparison of nothing is
        // not a view a reload or a copied link should open.
        : routeHref({ view: 'library', datasetId: null, categories: null });
    case 'explorer': {
      if (!explorerAt) return null;
      // Compare is its own segment and carries no tab, so it always names itself.
      if (explorerAt.trackId === COMPARE_TRACK) {
        return routeHref({ view: 'explorer', datasetId: explorerAt.datasetId, trackId: COMPARE_TRACK,
          ...(explorerAt.compare ? { compare: explorerAt.compare } : {}),
          ...(explorerAt.analysis ? { analysis: explorerAt.analysis } : {}) });
      }
      const ds = getDataset(explorerAt.datasetId);
      const tab = explorerAt.tab !== DEFAULT_EXPLORER_TAB ? explorerAt.tab : undefined;
      // Shortest URL that still round-trips. The default track is implied by
      // the dataset, so it is left out — which keeps the address bar agreeing
      // with the `#/dataset/<id>` links the report already emits. A non-default
      // tab has to sit behind a track segment, so naming one forces the track
      // back in even when it is the default.
      const trackId = !tab && ds && explorerAt.trackId === ds.defaultTrack ? undefined : explorerAt.trackId;
      return routeHref({ view: 'explorer', datasetId: explorerAt.datasetId, trackId, tab,
        ...(explorerAt.analysis ? { analysis: explorerAt.analysis } : {}) });
    }
  }
}

/**
 * What the page on screen is called, its most telling part first; empty for
 * home, which goes by the site's own name. App makes the tab's title of it
 * (and so the entry in the browser's history and bookmarks), and a screen
 * reader hears it on arriving. The order is the public pages'
 * (scripts/lib/seoPages.mts): the subject, then what kind of page it is.
 */
export function pageName(page: PageState, explorerAt?: ExplorerAt): string[] {
  switch (page.view) {
    case 'hub':
      return [];
    case 'methodology':
      return ['Methods & statistics'];
    case 'verification':
      return ['Data verification'];
    case 'nomenclature':
      return ['Gene nomenclature'];
    case 'tracker':
      return named(page.trackerSelectedAcc, 'Dataset tracker');
    case 'search':
      return named(page.searchQuery, 'Search');
    case 'library':
      return named(getDataset(page.libraryDatasetId ?? '')?.name, 'Dataset library');
    // A report without its term is shown as the home page.
    case 'report':
      return page.reportGene ? [page.reportGene, 'Gene page'] : [];
    case 'pathway-report': {
      if (!page.reportPathway) return [];
      const { title, dbLabel } = describePathway(page.reportPathway);
      return [`${title} (${dbLabel})`, 'Pathway report'];
    }
    case 'compare-set': {
      const n = new Set(page.compareSetItems.map((item) => item.datasetId)).size;
      return [n ? `Compare set, ${n} ${n === 1 ? 'study' : 'studies'}` : 'Compare set'];
    }
    case 'explorer': {
      const dataset = explorerAt && getDataset(explorerAt.datasetId);
      if (!dataset) return ['Explorer'];
      if (explorerAt.trackId === COMPARE_TRACK) return [`Compare ${dataset.trackNoun ?? 'track'}s`, dataset.name];
      // The default track and tab go without saying, as in the address.
      const tab = explorerAt.tab === DEFAULT_EXPLORER_TAB ? undefined : EXPLORER_TABS.find(([id]) => id === explorerAt.tab)?.[1];
      return [...(explorerAt.trackId === dataset.defaultTrack ? [] : [explorerAt.trackId]), ...(tab ? [tab] : []), dataset.name];
    }
  }
}

/** A page about one thing leads with that thing. */
function named(subject: string | null | undefined, page: string): string[] {
  return subject ? [subject, page] : [page];
}

/** The library opened fresh: no record, no scope. */
const PLAIN_LIBRARY: PageLanding = { view: 'library', datasetId: null, categories: null };

/**
 * Route columns → the columns the view can actually show: unknown datasets
 * dropped, a missing track filled with the dataset's default, duplicates
 * collapsed, the cap applied. The codec carries what a URL SAYS; this is where
 * the registry gets its vote.
 */
function resolveCompareSetItems(items: readonly CompareSetRouteItem[]): CompareSetItem[] {
  const seen = new Set<string>();
  const out: CompareSetItem[] = [];
  for (const item of items) {
    const ds = getDataset(item.datasetId);
    if (!ds) continue;
    const resolved = { datasetId: ds.id, trackId: item.trackId ?? ds.defaultTrack };
    const key = compareSetKey(resolved);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(resolved);
    if (out.length >= COMPARE_SET_MAX) break;
  }
  return out;
}

/** The compare-set page for these columns, or the library when none is usable: the in-app verb's landing. */
export function compareSetPage(items: readonly CompareSetRouteItem[]): PageLanding {
  const resolved = resolveCompareSetItems(items);
  return resolved.length ? { view: 'compare-set', items: resolved } : PLAIN_LIBRARY;
}

/**
 * A compare-set LINK. A comparison that lost a column is not the one that was
 * shared, so the studies this release lacks are named rather than skipped in
 * silence; a link with none left leads nowhere. Its genes are keyed upper-cased
 * (a set can span species that spell one gene POMC and Pomc).
 */
function landCompareSet({ items, genes }: Extract<AppRoute, { view: 'compare-set' }>): Landing {
  const gone = [...new Set(items.map((item) => item.datasetId).filter((id) => !getDataset(id)))];
  const resolved = resolveCompareSetItems(items);
  if (!resolved.length) return { kind: 'stay', missing: { kind: 'study', id: gone[0] } };
  return {
    kind: 'page',
    page: {
      view: 'compare-set', items: resolved,
      ...(genes?.length ? { genes: [...new Set(genes.map((gene) => gene.toUpperCase()))] } : {}),
    },
    ...(gone.length ? { missing: { kind: 'columns', ids: gone } } : {}),
  };
}

/**
 * True when the hash's query carries an `analysis` key in any position. Read
 * from the parsed keys, not a substring, so `?genes=X&analysis=…` counts.
 */
function carriesAnalysis(hash: string): boolean {
  const queryAt = hash.indexOf('?');
  return queryAt >= 0 && new URLSearchParams(hash.slice(queryAt + 1)).has('analysis');
}

/**
 * Land a hash as the browser hands it over. A hash the codec cannot parse is
 * refused when it carries a saved analysis, wherever its `analysis` key sits.
 * Written as a route (`#/…`), it is a link to a page this release does not
 * have; anything else is an in-page anchor and is left alone.
 */
export function landHash(hash: string): Landing {
  const route = parseRoute(hash);
  if (route) return landRoute(route);
  if (carriesAnalysis(hash)) return { kind: 'refuse', refusal: 'invalid-analysis' };
  return /^#?\//.test(hash.trim()) ? { kind: 'stay', missing: { kind: 'page' } } : { kind: 'ignore' };
}

/** The registry's vote on one parsed route. */
export function landRoute(route: AppRoute): Landing {
  switch (route.view) {
    case 'hub':
    case 'methodology':
    case 'verification':
    case 'nomenclature':
      return { kind: 'page', page: { view: route.view } };
    case 'tracker':
      return { kind: 'page', page: { view: 'tracker', acc: route.acc } };
    case 'search':
      return { kind: 'page', page: { view: 'search', query: route.query.trim(), filter: route.filter } };
    case 'library':
      // Browsing, so nothing is validated against the bundles: the library
      // renders from the registry. A record it lacks was the whole point of
      // the link, so the link leads nowhere, like one into the explorer.
      if (route.datasetId && !getDataset(route.datasetId)) return { kind: 'stay', missing: { kind: 'study', id: route.datasetId } };
      return {
        kind: 'page',
        page: {
          view: 'library',
          datasetId: route.datasetId,
          categories: route.categories?.length ? route.categories : null,
        },
      };
    case 'report':
      return {
        kind: 'page',
        page: { view: 'report', gene: route.gene, selection: selectionFromLink(route) },
        ...(route.analysis ? { chartScale: route.analysis.chartScale ?? 'native' } : {}),
      };
    case 'pathway-report':
      return {
        kind: 'page',
        page: { view: 'pathway-report', pathway: route.pathway, selection: selectionFromLink(route) },
        ...(route.analysis ? { chartScale: route.analysis.chartScale ?? 'native' } : {}),
      };
    case 'compare-set':
      return landCompareSet(route);
    case 'explorer': {
      const dataset = getDataset(route.datasetId);
      if (!dataset) {
        return route.analysis
          ? { kind: 'refuse', refusal: 'dataset-unavailable' }
          : { kind: 'stay', missing: { kind: 'study', id: route.datasetId } };
      }
      // An unknown saved contrast cannot silently become the default result.
      const contrastId = route.analysis?.contrastId;
      if (contrastId && !listContrasts(dataset).some((contrast) => contrast.id === contrastId)) {
        return { kind: 'refuse', refusal: 'contrast-unavailable' };
      }
      if (!route.trackId) return { kind: 'explorer', intent: openTrack(route, dataset, dataset.defaultTrack) };
      return { kind: 'verify', route, dataset };
    }
  }
}

/**
 * The explorer decision once the dataset's populations are known; `null`
 * means its metadata could not be loaded. A saved analysis refuses rather than
 * landing somewhere it did not name; a plain link to a population the dataset
 * lacks degrades to the default track. Unloaded metadata says nothing about
 * the population, so then only the default track opens: another one shown in
 * its place, and written over the link, would pass for the one asked for.
 */
export function settleExplorer(route: ExplorerRoute, dataset: Dataset, populations: readonly string[] | null): Settled {
  const wantsCompare = route.trackId === COMPARE_TRACK;
  if (populations === null) {
    return route.trackId === dataset.defaultTrack
      ? { kind: 'explorer', intent: openTrack(route, dataset, dataset.defaultTrack) }
      : { kind: 'refuse', refusal: 'population-unverifiable' };
  }
  // Compare needs two populations to compare; anything else must be one of them.
  const known = wantsCompare ? populations.length >= 2 : populations.includes(route.trackId as string);
  if (!known) {
    if (route.analysis) return { kind: 'refuse', refusal: wantsCompare ? 'compare-unavailable' : 'population-unavailable' };
    return { kind: 'explorer', intent: openTrack(route, dataset, dataset.defaultTrack) };
  }
  if (wantsCompare) {
    // Compare has no tab; a /compare/<tab> link names nothing.
    return {
      kind: 'explorer',
      intent: {
        type: 'open', datasetId: dataset.id, compare: true,
        compareView: landCompareLink(route.compare, populations), analysis: route.analysis,
      },
    };
  }
  return { kind: 'explorer', intent: openTrack(route, dataset, route.trackId as string) };
}

/**
 * A settled landing for an address followed into an open app: Back, Forward, a
 * pasted link, an ordinary link on a page. An address without an analysis is
 * what a page left at its defaults writes, so it opens on them (the default
 * comparison, no genes, the opening statistic and cutoffs) and not on whatever
 * was picked since. Filled in after the decision, so a plain link never gains
 * the refusals kept for saved analyses. The chart scale stays the reader's: it
 * is a saved preference for every chart, and a report link leaves it alone too.
 */
export function followed(landing: Settled, chartScale: ChartScale): Settled {
  if (landing.kind !== 'explorer' || landing.intent.analysis) return landing;
  return { ...landing, intent: { ...landing.intent, analysis: openingAnalysis({ contrastId: null, genes: [], chartScale }) } };
}

/**
 * One atomic intent: the explorer position applies the tab (degrading one the
 * track does not offer) and the saved contrast together, so no intermediate
 * position ever renders.
 */
function openTrack(route: ExplorerRoute, dataset: Dataset, trackId: string): OpenIntent {
  return { type: 'open', datasetId: dataset.id, compare: false, trackId, tab: route.tab, analysis: route.analysis };
}
