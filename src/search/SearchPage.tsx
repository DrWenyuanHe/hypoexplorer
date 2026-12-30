// The unified search results page (#/search/<query>[/genes|/pathways]).
//
// One query, looked up as a gene and as a pathway at once. The breakdown tabs
// (All / Genes / Pathways) narrow the lists; 'All' is the default. Genes and
// pathways read the same way: when the query decisively names one gene or one
// pathway (searchAll's `best`), it leads the page as a featured row, then the
// others the query matched. Every row summarizes how its gene changes, or its
// pathway is enriched, across the studies, and opens its gene or pathway page,
// which holds the full results.
//
// The search box stays mounted from one query to the next (only the results
// are keyed by the query), so a reader who searches again keeps the field and
// its focus. A term that matches nothing is not a dead end: the page offers
// the nearest gene symbols and, when the text names a study, that study's record.
// A term the page could not look up, because a list of names did not load, is
// not "no match": the page says what it could not load and offers Try again.
//
// Everything a list row reads is cheap: the query index and one small shard. A
// gene match also says where the gene is expressed in each species (./speciesWhere),
// from the same atlas files its gene page opens with. See ./searchSummaries.

import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { useEntryMemory } from '../common/entryMemory';
import { HandoffButton } from '../common/focusHandoff';
import { LoadFailed } from '../common/LoadFailed';
import { PageShell } from '../common/PageShell';
import { contrastLabel } from '../data/contrasts';
import { listDatasets } from '../data/datasets';
import { NOMINAL_P_CUTOFF, type SignificanceTier } from '../statistics/policy';
import { GENE_KEYS, PATHWAY_KEYS, listCrossStudy, type ListingKeys } from '../statistics/crossStudyListing';
import { useListingMode } from '../statistics/listingModeStore';
import { ListingModeToggle, QTerm } from '../statistics/ListingModeToggle';
import { directionTextColor } from '../statistics/direction';
import { fmtFDR, fmtP, fmtSigned, plural } from '../utils/format';
import { tabKeyTarget } from '../utils/tabKeys';
import { libraryHref } from '../utils/appLinks';
import { DbBadge } from './DbBadge';
import { loadSearchVocabulary, searchAll } from './searchVocabulary';
import { useSearchVocabulary } from './useSearchVocabulary';
import { UnifiedSearchBox } from './UnifiedSearchBox';
import { useLoad } from '../common/useLoad';
import { loadGeneSummary, loadPathwaySummary, type GeneSummary, type PathwaySummary } from './searchSummaries';
import { MIN_QUERY_LENGTH } from './searchTypes';
import type { GeneEntry, GeneHit, PathwayHit, SearchFilter, SearchResults, VocabularySource } from './searchTypes';
import type { Dataset, Direction, PathwayTrackRow, ResolvedContrast, TrackRow } from '../types';
import './search.css';
import { useSelectionIndicator } from '../common/selectionIndicator';

export interface SearchPageProps {
  /** The submitted query; '' shows the empty state. */
  query: string;
  filter: SearchFilter;
  /** Run a new search (also used to snap the page to one pathway). */
  onSearch: (query: string, filter?: SearchFilter) => void;
  onFilterChange: (filter: SearchFilter) => void;
  onHome: () => void;
  /** Open the gene page (the cross-dataset gene report) for an UPPERCASE symbol. */
  onOpenGene: (symbol: string) => void;
  /** Open the full cross-dataset pathway report for a stored pathway id. */
  onOpenPathway: (pathwayId: string) => void;
  headerRight?: ReactNode;
}

/** Example searches for the empty and no-result states. */
const EXAMPLES = ['insulin', 'oxytocin', 'POMC', 'leptin signaling'] as const;

/** Rows per group in the 'All' breakdown before "Show all"; also the gene rows summarized at once. */
const ALL_PREVIEW = 8;

/** Matches ranked per group; a full group reads "100+" rather than claiming an exact count, and says where its list stops. */
const RESULT_LIMIT = 100;

function fmtCount(n: number): string {
  return n >= RESULT_LIMIT ? `${RESULT_LIMIT}+` : String(n);
}

const SOURCE_NAME: Record<VocabularySource, string> = {
  names: 'the gene names', genes: 'the gene list', pathways: 'the pathway list',
};

/** "the gene names, the gene list and the pathway list". */
function sourceNames(sources: readonly VocabularySource[]): string {
  const names = sources.map((source) => SOURCE_NAME[source]);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
}

/** "Could not load the pathway list. [Try again]", reloading the vocabulary's missing sources. */
function SourcesFailed({ sources, variant }: { sources: readonly VocabularySource[]; variant?: 'inline' | 'block' }) {
  const [retrying, setRetrying] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const retry = () => {
    setRetrying(true);
    void loadSearchVocabulary().then(() => { if (alive.current) setRetrying(false); });
  };
  return <LoadFailed variant={variant} what={sourceNames(sources)} onRetry={retry} retrying={retrying} />;
}

// ── Page ───────────────────────────────────────────────────────────────────

export function SearchPage({
  query, filter, onSearch, onFilterChange, onHome, onOpenGene, onOpenPathway, headerRight,
}: SearchPageProps) {
  const q = query.trim();
  const vocab = useSearchVocabulary(true);
  const results = useMemo(() => (vocab && q ? searchAll(vocab, q, { geneLimit: RESULT_LIMIT, pathwayLimit: RESULT_LIMIT }) : null), [vocab, q]);
  const nStudies = listDatasets().length;
  const search = (term: string) => onSearch(term, filter);
  const missing = vocab?.missing;
  // A new search asks again for the names that did not load for the last one.
  const incomplete = useRef(false);
  incomplete.current = Boolean(missing?.length);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs for each new query; whether names are missing is only read
  useEffect(() => { if (incomplete.current) void loadSearchVocabulary(); }, [q]);

  return (
    <PageShell
      onHome={onHome}
      breadcrumbs={q ? [{ label: 'Search' }, { label: q, current: true, maxWidth: 280 }] : [{ label: 'Search', current: true }]}
      mainClassName="search-main"
      headerRight={headerRight}
    >
      <div className="search-top">
        <UnifiedSearchBox variant="page" initialQuery={q} onSearch={search} onPickGene={onOpenGene} onPickPathway={onOpenPathway} />
      </div>

      {!q ? (
        <section className="search-intro" aria-labelledby="search-intro-title">
          <h1 id="search-intro-title" className="search-title">Search genes and pathways</h1>
          <p className="search-lede">
            One search covers {nStudies} studies. Type a gene symbol (POMC), a gene name (oxytocin) or a
            pathway term (insulin secretion), and the results break down into genes and pathways.
          </p>
          <Examples onSearch={search} />
        </section>
      ) : !results ? (
        // Held back a beat: a cached vocabulary answers before this would show.
        <p className="search-loading motion-delayed" role="status">Loading gene and pathway names…</p>
      ) : (
        // Keyed by the query: a new search starts its results fresh (tabs,
        // "Show all"), while the page and the box above stay as they are.
        <Results
          key={q}
          results={results}
          genes={vocab?.genes ?? []}
          missing={missing ?? []}
          query={q}
          filter={filter}
          onSearch={search}
          onFilterChange={onFilterChange}
          onOpenGene={onOpenGene}
          onOpenPathway={onOpenPathway}
        />
      )}
    </PageShell>
  );
}

function Examples({ onSearch, label = 'Try' }: { onSearch: (term: string) => void; label?: string }) {
  return (
    <div className="search-examples">
      <span className="search-examples-label">{label}</span>
      {EXAMPLES.map((term) => (
        <button key={term} type="button" className="search-chip" onClick={() => onSearch(term)}>{term}</button>
      ))}
    </div>
  );
}

const TABS: ReadonlyArray<{ filter: SearchFilter; label: string }> = [
  { filter: 'all', label: 'All' },
  { filter: 'gene', label: 'Genes' },
  { filter: 'pathway', label: 'Pathways' },
];

/** Levenshtein distance between two strings, or `limit + 1` as soon as it must exceed `limit`. */
function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const value = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      row.push(value);
      if (value < best) best = value;
    }
    if (best > limit) return limit + 1;
    previous = row;
  }
  return previous[b.length];
}

/**
 * The stored symbols nearest a term that matched nothing: within two edits (one
 * for a term of four characters or fewer, where two edits reach half the
 * genome), among the genes known to be measured, nearest first. The index's bare
 * symbols (Gm…, LOC…) are not offered: how many studies measure one is unknown,
 * and they sit within an edit of each other. A term with a space is a name or a
 * phrase, not a mistyped symbol, and gets none.
 */
export function nearestSymbols(genes: readonly GeneEntry[], query: string, max = 6): string[] {
  const term = query.trim().toUpperCase();
  if (term.length < 3 || /\s/.test(term)) return [];
  const limit = term.length <= 4 ? 1 : 2;
  const near: Array<{ symbol: string; distance: number; datasets: number }> = [];
  for (const gene of genes) {
    if (!gene.datasets) continue;
    const distance = editDistance(term, gene.symbol, limit);
    if (distance <= limit) near.push({ symbol: gene.symbol, distance, datasets: gene.datasets });
  }
  return near
    .sort((a, b) => a.distance - b.distance || b.datasets - a.datasets || a.symbol.localeCompare(b.symbol))
    .slice(0, max)
    .map((entry) => entry.symbol);
}

/** The registered studies a term names: by accession or id exactly, or by the start of the study's name. */
export function matchingStudies(datasets: readonly Dataset[], query: string, max = 3): Dataset[] {
  const term = query.trim().toLowerCase();
  if (term.length < 3) return [];
  return datasets.filter((d) => d.geo?.toLowerCase() === term || d.id.toLowerCase() === term
    || (term.length >= 4 && d.name.toLowerCase().startsWith(term))).slice(0, max);
}

/**
 * Nothing matched. The page still offers a next step and never takes one by
 * itself: the nearest symbols, the study the text names, or the way to the
 * dataset library.
 */
function NoResults({ query, genes, onSearch, onOpenGene }: {
  query: string;
  genes: readonly GeneEntry[];
  onSearch: (term: string) => void;
  onOpenGene: (symbol: string) => void;
}) {
  const nearest = useMemo(() => nearestSymbols(genes, query), [genes, query]);
  const studies = useMemo(() => matchingStudies(listDatasets(), query), [query]);
  return (
    <section className="search-none" aria-labelledby="search-none-title">
      <h1 id="search-none-title" className="search-title">No genes or pathways match “{query}”</h1>
      <p className="search-lede">
        Try a gene symbol (POMC), a gene name (oxytocin) or a pathway term (insulin secretion).
        Names are matched from the start of a word, so a shorter term finds more.
      </p>
      {nearest.length > 0 && (
        <div className="search-examples" data-suggest="symbols">
          <span className="search-examples-label">Did you mean</span>
          {nearest.map((symbol) => (
            <button key={symbol} type="button" className="search-chip" onClick={() => onOpenGene(symbol)}>{symbol}</button>
          ))}
        </div>
      )}
      {studies.length > 0 ? (
        <p className="search-hint" data-suggest="studies">
          {studies.length === 1 ? 'This text names a study: ' : 'This text names studies: '}
          {studies.map((d, i) => (
            <Fragment key={d.id}>
              {i > 0 && ' · '}
              <a className="text-action" href={libraryHref(d.id)}>{d.name}{d.geo ? ` (${d.geo})` : ''}</a>
            </Fragment>
          ))}
        </p>
      ) : (
        <p className="search-hint" data-suggest="library">
          Looking for a study? Browse the <a className="text-action" href={libraryHref()}>Dataset library</a>.
        </p>
      )}
      <Examples onSearch={onSearch} />
    </section>
  );
}

function Results({ results, genes: vocabularyGenes, missing, query, filter, onSearch, onFilterChange, onOpenGene, onOpenPathway }: {
  results: SearchResults;
  /** Every gene of the vocabulary, for the nearest symbols when nothing matches. */
  genes: readonly GeneEntry[];
  /** The vocabulary sources that did not load, so what they would add is unknown. */
  missing: readonly VocabularySource[];
  query: string;
  filter: SearchFilter;
  onSearch: (term: string) => void;
  onFilterChange: (filter: SearchFilter) => void;
  onOpenGene: (symbol: string) => void;
  onOpenPathway: (pathwayId: string) => void;
}) {
  const tabIndicator = useSelectionIndicator<HTMLDivElement>();
  const tabsId = useId();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const { genes, pathways, best } = results;
  const counts: Record<SearchFilter, number> = { all: genes.length + pathways.length, gene: genes.length, pathway: pathways.length };
  const pathwaysFailed = missing.includes('pathways');
  const genesFailed = missing.filter((source) => source !== 'pathways');
  // A list that did not load is counted by nothing: no number stands for it.
  const countLabel: Record<SearchFilter, string> = {
    all: genes.length >= RESULT_LIMIT || pathways.length >= RESULT_LIMIT || missing.length > 0 ? `${counts.all}+` : String(counts.all),
    gene: genesFailed.length > 0 && genes.length === 0 ? '' : fmtCount(genes.length),
    pathway: pathwaysFailed ? '' : fmtCount(pathways.length),
  };

  // One character is below the search's minimum: it was never searched, so
  // "no match" (and "a shorter term finds more") would be untrue.
  if (counts.all === 0 && query.trim().length < MIN_QUERY_LENGTH) {
    return (
      <section className="search-none" aria-labelledby="search-none-title">
        <h1 id="search-none-title" className="search-title">Enter at least {MIN_QUERY_LENGTH} characters to search</h1>
        <p className="search-lede">
          Type a gene symbol (POMC), a gene name (oxytocin) or a pathway term (insulin secretion).
        </p>
        <Examples onSearch={onSearch} />
      </section>
    );
  }

  // Not every name was searched, so "no match" is not known to be true.
  if (counts.all === 0 && missing.length > 0) {
    return (
      <section className="search-none" aria-labelledby="search-none-title">
        <h1 id="search-none-title" className="search-title">Could not search for “{query}”</h1>
        <SourcesFailed sources={missing} variant="block" />
      </section>
    );
  }

  if (counts.all === 0) return <NoResults query={query} genes={vocabularyGenes} onSearch={onSearch} onOpenGene={onOpenGene} />;

  const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = tabKeyTarget(event.key, TABS.findIndex((t) => t.filter === filter), TABS.length);
    if (next === null) return;
    event.preventDefault();
    onFilterChange(TABS[next].filter);
    tabRefs.current[next]?.focus();
  };

  // A direct match leads, gene or pathway alike; the others the query also
  // matched follow it (POMCA and POMCB for POMC, the regulation of insulin
  // secretion for insulin secretion).
  const geneMatch = best?.kind === 'gene' && filter !== 'pathway' ? best.hit : null;
  const pathwayMatch = best?.kind === 'pathway' && filter !== 'gene' ? best.hit : null;
  const otherGenes = geneMatch ? genes.filter((g) => g.entry.symbol !== geneMatch.entry.symbol) : genes;
  const otherPathways = pathwayMatch ? pathways.filter((p) => p.id !== pathwayMatch.id) : pathways;
  const activeTab = `${tabsId}-${filter}`;

  const geneList = filter !== 'pathway' && (!geneMatch || otherGenes.length > 0) && (
    <GeneList
      query={query}
      title={geneMatch ? 'Also matching' : 'Genes'}
      genes={otherGenes}
      preview={filter === 'all' ? ALL_PREVIEW : undefined}
      // A capped result list leaves more genes beyond these, so the count
      // must read "100+" here as on the Genes tab, not the visible remainder.
      total={genes.length >= RESULT_LIMIT ? RESULT_LIMIT : otherGenes.length}
      onOpenGene={onOpenGene}
      showAllCount={genes.length}
      failed={genesFailed.length > 0 ? <SourcesFailed sources={genesFailed} /> : undefined}
    />
  );
  const pathwayList = filter !== 'gene' && (!pathwayMatch || otherPathways.length > 0) && (
    <PathwayList
      query={query}
      title={pathwayMatch ? 'Also matching' : 'Pathways'}
      pathways={otherPathways}
      preview={filter === 'all' ? ALL_PREVIEW : undefined}
      total={pathways.length >= RESULT_LIMIT ? RESULT_LIMIT : otherPathways.length}
      onOpenPathway={onOpenPathway}
      showAllCount={pathways.length}
      failed={pathwaysFailed ? <SourcesFailed sources={['pathways']} /> : undefined}
    />
  );

  return (
    <>
      <div className="search-results-head">
        <h1 className="search-title search-title--results">Results for “{query}”</h1>
        <ListingModeToggle />
      </div>
      <div role="tablist" aria-label="Result types" className="search-tabs motion-indicator" ref={tabIndicator} onKeyDown={onTabKey}>
        {TABS.map((tab, i) => (
          <button
            key={tab.filter}
            ref={(el) => { tabRefs.current[i] = el; }}
            id={`${tabsId}-${tab.filter}`}
            type="button"
            role="tab"
            aria-selected={filter === tab.filter}
            aria-controls={`${tabsId}-panel`}
            tabIndex={filter === tab.filter ? 0 : -1}
            onClick={() => onFilterChange(tab.filter)}
          >
            {/* bold-stable: the selected tab's heavier weight does not widen it and nudge its neighbours. */}
            <span className="bold-stable" data-text={tab.label}>{tab.label}</span> <span className="search-tab-count">{countLabel[tab.filter]}</span>
          </button>
        ))}
      </div>

      {/* Keyed by tab, so a swap fades the new lists in, and by whether every name loaded, so
          rows whose summaries failed with them load again. A group's "Show all" opens in place. */}
      <div key={missing.length > 0 ? `${filter} incomplete` : filter} id={`${tabsId}-panel`} role="tabpanel" aria-labelledby={activeTab} className="search-panel motion-fade">
        {geneMatch && (
          <GeneList query={query} title="Gene" className="search-list--match" featured genes={[geneMatch]} total={1} onOpenGene={onOpenGene} />
        )}
        {geneMatch && <GeneWhere key={geneMatch.entry.symbol} symbol={geneMatch.entry.symbol} onOpenGene={onOpenGene} />}
        {pathwayMatch && (
          <PathwayList query={query} title="Pathway" className="search-list--match" featured pathways={[pathwayMatch]} total={1} onOpenPathway={onOpenPathway} />
        )}
        {!best && (
          <p className="search-hint">Pick a gene or pathway below for its result in each study.</p>
        )}

        {/* The matched kind's other matches follow its lead row. */}
        {pathwayMatch ? <>{pathwayList}{geneList}</> : <>{geneList}{pathwayList}</>}
      </div>
    </>
  );
}

/**
 * Whether the build has an atlas, so the species lines will come and their place is held. The flags of
 * ./singlecell/sources, read here because importing that list splits the build into more files than the
 * host's header rules allow; searchPage.test.tsx holds the two together.
 */
const hasAtlas = () => import.meta.env.VITE_HYPOMAP_EXPRESSION === '1'
  || import.meta.env.VITE_HYPOMAP_HUMAN_EXPRESSION === '1'
  || import.meta.env.VITE_MACAQUE_ATLAS_EXPRESSION === '1';

/**
 * Where the matched gene is expressed, by species (./speciesWhere). Its code comes in the gene
 * page's own file, which this page warms anyway (App.tsx), so it adds none: the host caps how
 * many files a build may serve (docs/agent-context/delivery.md). Without that file the match
 * keeps its row, and the row still opens the gene page.
 */
function GeneWhere({ symbol, onOpenGene }: { symbol: string; onOpenGene: (symbol: string) => void }) {
  const load = useLoad('species-lines', () => import('../crossdataset/GeneReport').then((module) => module.GeneWhereLines));
  if (load.state === 'failed') return null;
  if (load.state !== 'loaded') return hasAtlas() ? <div className="search-where" /> : null;
  const Lines = load.value;
  return <Lines symbol={symbol} onOpenGene={onOpenGene} />;
}

// ── Lists ──────────────────────────────────────────────────────────────────

/**
 * A group's "Show all": the rows past the preview open in place, under the ones
 * already read, and focus moves to the first of them. Switching to the group's
 * tab instead kept the scroll offset of a page that had just changed under it.
 * The history entry remembers it (common/entryMemory.ts): a reader who opens a
 * gene from row 40 and comes Back finds the 40 rows there.
 */
function useShowAll(query: string, list: string, count: number, preview?: number) {
  const [lists, setOpen] = useEntryMemory(`search:${query}`);
  const all = lists[list] ?? false;
  const pressed = useRef(false);
  const more = useRef<HTMLDivElement>(null);
  const limit = preview === undefined || all ? count : Math.min(preview, count);
  const opened = all && preview !== undefined && count > preview;
  // The button that was pressed is gone: the first row it revealed takes the
  // focus. A list found open again on Back was not pressed, and takes none.
  useLayoutEffect(() => {
    if (opened && pressed.current) more.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
  }, [opened]);
  const showAll = () => { pressed.current = true; setOpen(list, true); };
  return { limit, opened, more, canShowAll: preview !== undefined && !all && count > preview, showAll };
}

/**
 * One group of result rows: its heading and count, the first rows, and the
 * rest behind "Show all". The gene and pathway lists differ only in their rows.
 */
function ResultList<T>({ query, title, className, featured, items, preview, total, noun, showAllCount = total, empty, failed, row }: {
  query: string;
  title: string;
  className?: string;
  /** The direct match: one larger row, no count. */
  featured: boolean;
  items: T[];
  /** Rows shown before "Show all"; omitted, every row. */
  preview?: number;
  total: number;
  /** Plural noun for "Show all": "genes", "pathways". */
  noun: string;
  /** The breakdown's count, when this list shows only part of it. */
  showAllCount?: number;
  /** What a list says when nothing matched. */
  empty: string;
  /** What an empty list says instead when its names could not be loaded. */
  failed?: ReactNode;
  row: (item: T, eager: boolean) => ReactNode;
}) {
  const titleId = useId();
  const { limit, opened, more, canShowAll, showAll } = useShowAll(query, noun, items.length, preview);
  const head = opened && preview !== undefined ? preview : limit;
  const capped = total >= RESULT_LIMIT;
  // Nothing was counted in a list that did not load: no number stands for it, as on its tab.
  const uncounted = total === 0 && failed !== undefined;
  return (
    <section className={className ? `search-list ${className}` : 'search-list'} aria-labelledby={titleId}>
      <h2 id={titleId} className="search-list-title">
        {title}{!featured && !uncounted && <> <span className="search-list-count">{fmtCount(total)}</span></>}
      </h2>
      {total === 0 ? (
        <p className="search-list-empty">{failed ?? empty}</p>
      ) : (
        <ul>{items.slice(0, head).map((item, i) => row(item, i < ALL_PREVIEW))}</ul>
      )}
      {/* The rows "Show all" adds, as one group that fades in under the first ones. */}
      {opened && (
        <div ref={more} className="search-list-more motion-fade">
          <ul>{items.slice(head).map((item) => row(item, false))}</ul>
        </div>
      )}
      {canShowAll && (
        <button type="button" className="search-more" onClick={showAll}>
          {capped ? `Show the top ${RESULT_LIMIT} ${noun}` : `Show all ${showAllCount} ${noun}`}
        </button>
      )}
      {/* Where a capped list ends, it says that the matches do not. */}
      {capped && !canShowAll && (
        <p className="search-list-end">
          Only the top {RESULT_LIMIT} {noun} are listed. A longer search term narrows them.
        </p>
      )}
    </section>
  );
}

function GeneList({ query, title, className, featured = false, genes, preview, total, onOpenGene, showAllCount, failed }: {
  query: string;
  title: string;
  className?: string;
  featured?: boolean;
  genes: GeneHit[];
  preview?: number;
  total: number;
  onOpenGene: (symbol: string) => void;
  showAllCount?: number;
  failed?: ReactNode;
}) {
  return (
    <ResultList query={query} title={title} className={className} featured={featured} items={genes} preview={preview} total={total}
      noun="genes" showAllCount={showAllCount} empty="No gene matches this search." failed={failed}
      row={(hit, eager) => <GeneRow key={hit.entry.symbol} hit={hit} featured={featured} eager={eager} onOpenGene={onOpenGene} />} />
  );
}

function PathwayList({ query, title, className, featured = false, pathways, preview, total, onOpenPathway, showAllCount, failed }: {
  query: string;
  title: string;
  className?: string;
  featured?: boolean;
  pathways: PathwayHit[];
  preview?: number;
  total: number;
  onOpenPathway: (pathwayId: string) => void;
  showAllCount?: number;
  failed?: ReactNode;
}) {
  return (
    <ResultList query={query} title={title} className={className} featured={featured} items={pathways} preview={preview} total={total}
      noun="pathways" showAllCount={showAllCount} empty="No pathway matches this search." failed={failed}
      row={(hit, eager) => <PathwayRow key={hit.id} hit={hit} featured={featured} eager={eager} onOpenPathway={onOpenPathway} />} />
  );
}

/**
 * True once the element has come near the viewport; immediately when `eager`
 * or where IntersectionObserver is missing.
 */
function useSeen<T extends Element>(eager: boolean) {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(() => eager || typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const el = ref.current;
    if (seen || !el) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setSeen(true);
    }, { rootMargin: '200px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  return [ref, seen] as const;
}

/**
 * Rows whose summary has been shown. Back to a list renders these again at once,
 * from memory: a long summary makes its row taller, so one left waiting above the
 * reader would bring them back to another place.
 */
const summarized = new Set<string>();

/**
 * One matching gene or pathway and, once the row is near the viewport, how it
 * changes across the studies: one index shard per row, the same rows its page
 * reads. The first rows load at once; the rest of a long breakdown waits until
 * scrolled to. The row opens the gene or pathway page.
 */
function SummaryRow<S>({ name, eager, featured, rowClass, load, onOpen, label, meta, openLabel, summary: render }: {
  /** The gene symbol or pathway id: the load's key and the retry's name. */
  name: string;
  eager: boolean;
  featured: boolean;
  rowClass?: string;
  load: () => Promise<S | null>;
  onOpen: () => void;
  /** The row's identity cells: the symbol and name, or the title and id. */
  label: ReactNode;
  /** The meta cell: a pathway's collection badge. */
  meta?: ReactNode;
  openLabel: string;
  summary: (value: S) => ReactNode;
}) {
  const [ref, seen] = useSeen<HTMLLIElement>(eager || summarized.has(name));
  const loaded = useLoad(seen ? name : null, () => requireSummary(load()));
  // Off screen the load is idle; the row is still waiting, not unavailable.
  const pending = !seen || loaded.state === 'loading';
  const value = loaded.state === 'loaded' ? loaded.value : null;
  const phase = pending ? 'loading' : value ? 'done' : 'failed';
  const settled = value !== null;
  useEffect(() => { if (settled) summarized.add(name); }, [settled, name]);
  // Back online, a row that failed loads again by itself.
  const retry = loaded.state === 'failed' ? loaded.retry : null;
  useEffect(() => {
    if (!retry) return;
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [retry]);
  const classes = ['search-row', rowClass, featured && 'search-row--featured'].filter(Boolean).join(' ');
  return (
    <li ref={ref} className={loaded.state === 'failed' ? 'search-row-wrap search-row-wrap--failed' : undefined}>
      <button type="button" className={classes} onClick={onOpen}>
        {label}
        <span className="search-row-meta">
          {featured ? <span className="search-row-open">{openLabel}</span> : meta}
        </span>
        {/* The summary's box is there from the first frame at its settled
            height (search.css), so the rows below do not move when the verdict
            lands; the verdict fades in where the waiting line was (the line
            itself waits a beat, so a cached shard never flashes it). */}
        <span className="search-row-summary" data-phase={phase} data-summary={value ? 'done' : pending ? 'loading' : 'none'}>
          {pending ? (
            <span className="search-row-note motion-delayed">Loading results across studies…</span>
          ) : !value ? (
            <span className="search-row-note motion-fade">Could not load the cross-study summary.</span>
          ) : (
            <span className="search-row-settled motion-fade">{render(value)}</span>
          )}
        </span>
      </button>
      {/* A sibling, not inside the row: the row is itself a button. */}
      {loaded.state === 'failed' && (
        <HandoffButton className="inline-action search-row-retry" onClick={loaded.retry}
          aria-label={`Try again to load the ${name} summary`}>
          Try again
        </HandoffButton>
      )}
    </li>
  );
}

function GeneRow({ hit, featured, eager, onOpenGene }: {
  hit: GeneHit;
  featured: boolean;
  eager: boolean;
  onOpenGene: (symbol: string) => void;
}) {
  const { symbol, name } = hit.entry;
  return (
    <SummaryRow<GeneSummary>
      name={symbol}
      eager={eager}
      featured={featured}
      load={() => loadGeneSummary(symbol)}
      onOpen={() => onOpenGene(symbol)}
      label={(
        <>
          <span className="search-row-sym">{symbol}</span>
          <span className="search-row-main">
            {name && <span className="search-row-name">{name}</span>}
          </span>
        </>
      )}
      openLabel="Open gene page →"
      summary={(summary) => <RowSummary groups={summary.groups} spec={GENE_SUMMARY} />}
    />
  );
}

function PathwayRow({ hit, featured, eager, onOpenPathway }: {
  hit: PathwayHit;
  featured: boolean;
  eager: boolean;
  onOpenPathway: (pathwayId: string) => void;
}) {
  return (
    <SummaryRow<PathwaySummary>
      name={hit.id}
      eager={eager}
      featured={featured}
      rowClass="search-row--pathway"
      load={() => loadPathwaySummary(hit.id)}
      onOpen={() => onOpenPathway(hit.id)}
      label={(
        <span className="search-row-main">
          <span className="search-row-title">{hit.title}</span>
          {featured && <DbBadge db={hit.db} label={hit.dbLabel} />}
          <span className="search-row-id">{hit.id}</span>
        </span>
      )}
      meta={<DbBadge db={hit.db} label={hit.dbLabel} />}
      openLabel="Open pathway page →"
      summary={(summary) => <RowSummary groups={summary.groups} spec={PATHWAY_SUMMARY} />}
    />
  );
}

// ── Row summaries ──────────────────────────────────────────────────────────

/** What a row's summary says of a gene or a pathway: its listing keys and words. */
interface SummarySpec<R> {
  keys: ListingKeys<R>;
  /** The verdict's verb: "Significant", "Enriched". */
  verdictWord: string;
  /** The effect's name in the strongest track: "log₂FC", "NES". */
  effectLabel: string;
}

const GENE_SUMMARY: SummarySpec<TrackRow> = { keys: GENE_KEYS, verdictWord: 'Significant', effectLabel: 'log₂FC' };
const PATHWAY_SUMMARY: SummarySpec<PathwayTrackRow> = { keys: PATHWAY_KEYS, verdictWord: 'Enriched', effectLabel: 'NES' };

interface SummaryTrack {
  trackId: string;
  label: string;
  pval: number;
  direction: Direction;
  tier: SignificanceTier;
}

interface SummaryGroup<R> {
  dataset: Dataset;
  /** The comparison the tracks were read under. */
  contrast: ResolvedContrast | null;
  tracks: R[];
}

function RowSummary<R extends SummaryTrack>({ groups, spec }: {
  groups: ReadonlyArray<SummaryGroup<R>>;
  spec: SummarySpec<R>;
}) {
  const mode = useListingMode();
  const nominalMode = mode === 'nominal';
  const { keys, verdictWord, effectLabel } = spec;
  const { lead, rest, tracks, datasets, nominal } = useMemo(
    () => listCrossStudy<SummaryGroup<R>, R>(groups, mode, keys, 'significance'),
    [groups, mode, keys],
  );
  const { measured: studiesMeasured, fdr: studiesSignificant } = datasets;
  const { fdr: tracksSignificant, up, down } = tracks;
  // FDR-only mode lists no nominal tier, so it counts none either.
  const tracksNominal = nominal?.tracks ?? 0;
  const negative = `Not ${verdictWord.toLowerCase()}`;
  if (studiesMeasured === 0) return <span className="search-row-note">Not measured in any study.</span>;
  const inAll = studiesMeasured === 1 ? 'its 1 study' : `any of ${studiesMeasured} studies`;
  if (lead.length === 0) {
    // Nothing leads, so the rest is in the mode's order: lowest p first in the
    // p < 0.05 listing, lowest FDR first in the FDR listing. A missing key sorts
    // last, so when the first row lacks it every row does: there is no lowest.
    const lowest = rest[0]?.track;
    const q = lowest ? keys.q(lowest) : null;
    const key = lowest && (nominalMode ? lowest.pval : q);
    return (
      <span className="search-row-verdict">
        {negative} in {inAll}
        {lowest && key != null && Number.isFinite(key) && (
          <span className="portal-cutoff">
            {' '}(lowest {nominalMode && <>p {fmtP(lowest.pval)}, </>}<QTerm focusable={false}>FDR</QTerm> {fmtFDR(q)})
          </span>
        )}
      </span>
    );
  }
  // The FDR survivors lead, then, in the p < 0.05 listing, the nominal tracks.
  const strongest = lead[0];
  // The comparison says which group the sign belongs to: the study's name may
  // give the two groups the other way round ("fed vs fasting").
  const comparison = contrastLabel(strongest.group.contrast);
  const passes = strongest.track.tier === 'fdr';
  const studiesNominal = nominal?.datasets ?? 0;
  const nominalUp = nominal?.up ?? 0;
  const nominalDown = nominal?.down ?? 0;
  return (
    <>
      {tracksSignificant > 0 ? (
        <span className="search-row-verdict">
          {verdictWord} in <b>{studiesSignificant}</b> of <b>{studiesMeasured}</b> studies
          {' · '}<span style={{ color: directionTextColor('up', 'fdr') }}><b>{up}</b> {up === 1 ? 'track' : 'tracks'} up</span>
          {' · '}<span style={{ color: directionTextColor('down', 'fdr') }}><b>{down}</b> down</span>
          {tracksNominal > 0 && (
            <span className="portal-cutoff"> · {plural(tracksNominal, 'more track')} at p &lt; {NOMINAL_P_CUTOFF} only</span>
          )}
        </span>
      ) : (
        <span className="search-row-verdict">
          {negative} after FDR in {inAll}
          {' · '}<span className="search-row-nominal">
            p &lt; {NOMINAL_P_CUTOFF} in <b>{tracksNominal}</b> {tracksNominal === 1 ? 'track' : 'tracks'}
            {' '}of <b>{studiesNominal}</b> {studiesNominal === 1 ? 'study' : 'studies'} ({nominalUp} up · {nominalDown} down, uncorrected)
          </span>
        </span>
      )}
      <span className="search-row-strongest">
        <span className="search-row-strongest-label">{passes ? 'Strongest' : 'Closest'}</span>
        {strongest.group.dataset.name} · {strongest.track.label || strongest.track.trackId}{comparison && ` · ${comparison}`}
        {/* The sign carries the direction, so the colour is not its only cue. */}
        {' '}<span className="mono" style={{ color: directionTextColor(strongest.track.direction, strongest.track.tier) }}>{effectLabel} {fmtSigned(keys.effect(strongest.track), 2)}</span>
        {!passes && <>{' '}<span className="mono">p {fmtP(strongest.track.pval)}</span></>}
        {' '}<span className="mono"><QTerm focusable={false}>FDR</QTerm> {fmtFDR(keys.q(strongest.track))}</span>
      </span>
    </>
  );
}

/**
 * The summaries resolve null when the query index cannot answer (a failed
 * request among them, which they do not cache). Here that is a failed load, so
 * useLoad offers Try again rather than settling on the null.
 */
async function requireSummary<T>(load: Promise<T | null>): Promise<T> {
  const value = await load;
  if (value === null) throw new Error('The cross-study index is unavailable');
  return value;
}
