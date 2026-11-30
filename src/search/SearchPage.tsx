// The unified search results page (#/search/<query>[/genes|/pathways]).
//
// One query, looked up as a gene and as a pathway at once. The breakdown tabs
// (All / Genes / Pathways) narrow the lists; 'All' is the default. When the
// query decisively names one gene (searchAll's `best`), that gene leads the
// page, then the other genes the query matched. Every gene row summarizes how
// the gene changes across the studies and opens its gene page, which holds
// the full results. When the query names one pathway, the page opens on a
// portal for it: its enrichment across the studies, with the full report one
// click away.
//
// The search box stays mounted from one query to the next (only the results
// are keyed by the query), so a reader who searches again keeps the field and
// its focus. A term that matches nothing is not a dead end: the page offers
// the nearest gene symbols and, when the text names a study, that study's record.
//
// Everything this page reads is cheap: the query index, one small shard per
// gene row and two small requests per pathway. The gene and pathway pages
// hold everything else. See ./searchSummaries.

import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { PageShell } from '../common/PageShell';
import { listDatasets } from '../data/datasets';
import { contrastLabel } from '../data/contrasts';
import { DEFAULT_FDR_CUTOFF, NOMINAL_P_CUTOFF, type SignificanceTier } from '../statistics/policy';
import { GENE_KEYS, PATHWAY_KEYS, listCrossStudy, type Listed } from '../statistics/crossStudyListing';
import { useListingMode } from '../statistics/listingModeStore';
import { ListingModeToggle, QTerm } from '../statistics/ListingModeToggle';
import { directionTextColor } from '../statistics/direction';
import { leadingTracks } from '../statistics/listingWords';
import type { ListingMode } from '../statistics/listingModeStore';
import { fmtFDR, fmtP, fmtSigned, plural } from '../utils/format';
import { tabKeyTarget } from '../utils/tabKeys';
import { libraryHref } from '../utils/appLinks';
import { LOW_POWER_EXPLANATION } from '../utils/qcFlags';
import { DbBadge } from './DbBadge';
import { searchAll, describePathway } from './searchVocabulary';
import { useSearchVocabulary } from './useSearchVocabulary';
import { UnifiedSearchBox } from './UnifiedSearchBox';
import { useLoad } from '../common/useLoad';
import { LoadFailed } from '../common/LoadFailed';
import { Effect } from './portalCards';
import { TierLabel } from '../statistics/TierLabel';
import { SUMMARY_TOP, loadGeneSummary, loadPathwaySummary, type GeneSummary } from './searchSummaries';
import type { GeneEntry, GeneHit, PathwayHit, SearchFilter, SearchResults } from './searchTypes';
import type { Dataset, PathwayTrackRow, ResolvedContrast } from '../types';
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

/** Matches ranked per group; a full group reads "100+" rather than claiming an exact count. */
const RESULT_LIMIT = 100;

function fmtCount(n: number): string {
  return n >= RESULT_LIMIT ? `${RESULT_LIMIT}+` : String(n);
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
 * genome), among the genes some study measures, nearest first. A term with a
 * space is a name or a phrase, not a mistyped symbol, and gets none.
 */
export function nearestSymbols(genes: readonly GeneEntry[], query: string, max = 6): string[] {
  const term = query.trim().toUpperCase();
  if (term.length < 3 || /\s/.test(term)) return [];
  const limit = term.length <= 4 ? 1 : 2;
  const near: Array<{ symbol: string; distance: number; datasets: number }> = [];
  for (const gene of genes) {
    if (gene.datasets <= 0) continue;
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

function Results({ results, genes: vocabularyGenes, query, filter, onSearch, onFilterChange, onOpenGene, onOpenPathway }: {
  results: SearchResults;
  /** Every gene of the vocabulary, for the nearest symbols when nothing matches. */
  genes: readonly GeneEntry[];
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
  const countLabel: Record<SearchFilter, string> = {
    all: genes.length >= RESULT_LIMIT || pathways.length >= RESULT_LIMIT ? `${counts.all}+` : String(counts.all),
    gene: fmtCount(genes.length),
    pathway: fmtCount(pathways.length),
  };

  // One character is below the search's minimum: it was never searched, so
  // "no match" (and "a shorter term finds more") would be untrue.
  if (counts.all === 0 && query.trim().length < 2) {
    return (
      <section className="search-none" aria-labelledby="search-none-title">
        <h1 id="search-none-title" className="search-title">Enter at least 2 characters to search</h1>
        <p className="search-lede">
          Type a gene symbol (POMC), a gene name (oxytocin) or a pathway term (insulin secretion).
        </p>
        <Examples onSearch={onSearch} />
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

  // A direct gene match leads; the genes the query also matched (POMCA and
  // POMCB for POMC) follow it.
  const match = best?.kind === 'gene' && filter !== 'pathway' ? best.hit : null;
  const others = match ? genes.filter((g) => g.entry.symbol !== match.entry.symbol) : genes;
  const showPathwayPortal = best?.kind === 'pathway' && filter !== 'gene';
  const currentPathway = best?.kind === 'pathway' ? best.hit.id : null;
  const activeTab = `${tabsId}-${filter}`;
  // The listing choice changes the gene rows' summaries and the pathway
  // portal. The Pathways tab without a portal shows neither, so the control
  // says so instead of answering with nothing.
  const listingUnused = filter === 'pathway' && !showPathwayPortal
    ? 'The listing applies to the gene summaries and to a pathway\'s own summary. This tab lists pathway names only.'
    : undefined;

  return (
    <>
      <div className="search-results-head">
        <h1 className="search-title search-title--results">Results for “{query}”</h1>
        <ListingModeToggle disabledReason={listingUnused} />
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

      {/* Keyed by tab, so a swap fades the new lists in. A group's "Show all" opens in place. */}
      <div key={filter} id={`${tabsId}-panel`} role="tabpanel" aria-labelledby={activeTab} className="search-panel motion-fade">
        {match && (
          <GeneList title="Gene" className="search-list--match" featured genes={[match]} total={1} onOpenGene={onOpenGene} />
        )}
        {showPathwayPortal && best?.kind === 'pathway' && (
          <PathwayPortal hit={best.hit} onOpenPathway={onOpenPathway} />
        )}
        {!best && (
          <p className="search-hint">Pick a gene or pathway below for its result in each study.</p>
        )}

        {filter !== 'pathway' && (!match || others.length > 0) && (
          <GeneList
            title={match ? 'Also matching' : 'Genes'}
            genes={others}
            preview={filter === 'all' ? ALL_PREVIEW : undefined}
            // A capped result list leaves more genes beyond these, so the count
            // must read "100+" here as on the Genes tab, not the visible remainder.
            total={genes.length >= RESULT_LIMIT ? RESULT_LIMIT : others.length}
            onOpenGene={onOpenGene}
            showAllCount={genes.length}
          />
        )}
        {filter !== 'gene' && (
          <PathwayList
            pathways={pathways}
            preview={filter === 'all' ? ALL_PREVIEW : undefined}
            total={pathways.length}
            current={currentPathway}
            onPick={onSearch}
          />
        )}
      </div>
    </>
  );
}

// ── Lists ──────────────────────────────────────────────────────────────────

/**
 * A group's "Show all": the rows past the preview open in place, under the ones
 * already read, and focus moves to the first of them. Switching to the group's
 * tab instead kept the scroll offset of a page that had just changed under it.
 */
function useShowAll(count: number, preview?: number) {
  const [all, setAll] = useState(false);
  const more = useRef<HTMLDivElement>(null);
  const limit = preview === undefined || all ? count : Math.min(preview, count);
  const opened = all && preview !== undefined && count > preview;
  // The button that was pressed is gone: the first row it revealed takes the focus.
  useLayoutEffect(() => {
    if (opened) more.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
  }, [opened]);
  return { limit, opened, more, canShowAll: preview !== undefined && !all && count > preview, showAll: () => setAll(true) };
}

function GeneList({ title, className, featured = false, genes, preview, total, onOpenGene, showAllCount = total }: {
  title: string;
  className?: string;
  /** The direct match: one larger row, no count. */
  featured?: boolean;
  genes: GeneHit[];
  /** Rows shown before "Show all"; omitted, every row. */
  preview?: number;
  total: number;
  onOpenGene: (symbol: string) => void;
  /** The Genes breakdown's count, when this list shows only part of it. */
  showAllCount?: number;
}) {
  const titleId = useId();
  const { limit, opened, more, canShowAll, showAll } = useShowAll(genes.length, preview);
  const head = opened && preview !== undefined ? preview : limit;
  return (
    <section className={className ? `search-list ${className}` : 'search-list'} aria-labelledby={titleId}>
      <h2 id={titleId} className="search-list-title">
        {title}{!featured && <> <span className="search-list-count">{fmtCount(total)}</span></>}
      </h2>
      {total === 0 ? (
        <p className="search-list-empty">No gene matches this search.</p>
      ) : (
        <ul>
          {genes.slice(0, head).map((hit, i) => (
            <GeneRow key={hit.entry.symbol} hit={hit} featured={featured} eager={i < ALL_PREVIEW} onOpenGene={onOpenGene} />
          ))}
        </ul>
      )}
      {/* The rows "Show all" adds, as one group that fades in under the first ones. */}
      {opened && (
        <div ref={more} className="search-list-more motion-fade">
          <ul>
            {genes.slice(head).map((hit) => (
              <GeneRow key={hit.entry.symbol} hit={hit} featured={featured} eager={false} onOpenGene={onOpenGene} />
            ))}
          </ul>
        </div>
      )}
      {canShowAll && (
        <button type="button" className="search-more" onClick={showAll}>Show all {fmtCount(showAllCount)} genes</button>
      )}
    </section>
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
 * One matching gene and, once the row is near the viewport, how it changes
 * across the studies: one index shard per gene, the same rows the gene page
 * reads. The first rows load at once; the rest of a long Genes breakdown waits
 * until scrolled to. The row opens the gene page.
 */
function GeneRow({ hit, featured, eager, onOpenGene }: {
  hit: GeneHit;
  featured: boolean;
  eager: boolean;
  onOpenGene: (symbol: string) => void;
}) {
  const { symbol, name, datasets } = hit.entry;
  const [ref, seen] = useSeen<HTMLLIElement>(eager);
  const wanted = datasets > 0;
  const load = useLoad(wanted && seen ? symbol : null, () => requireSummary(loadGeneSummary(symbol)));
  // Off screen the load is idle; the row is still waiting, not unavailable.
  const pending = wanted && (!seen || load.state === 'loading');
  const summary = load.state === 'loaded' ? load.value : null;
  const phase = !wanted ? 'none' : pending ? 'loading' : summary ? 'done' : 'failed';
  return (
    <li ref={ref} className={load.state === 'failed' ? 'search-row-wrap search-row-wrap--failed' : undefined}>
      <button type="button" className={featured ? 'search-row search-row--featured' : 'search-row'} onClick={() => onOpenGene(symbol)}>
        <span className="search-row-sym">{symbol}</span>
        <span className="search-row-main">
          {name && <span className="search-row-name">{name}</span>}
        </span>
        <span className="search-row-meta">
          {featured ? <span className="search-row-open">Open gene page →</span> : !summary && datasets > 0 ? plural(datasets, 'study', 'studies') : ''}
        </span>
        {/* The summary's box is there from the first frame at its settled
            height (search.css), so the rows below do not move when the verdict
            lands; the verdict fades in where the waiting line was (the line
            itself waits a beat, so a cached shard never flashes it). */}
        <span className="search-row-summary" data-phase={phase} data-summary={summary ? 'done' : pending ? 'loading' : 'none'}>
          {!wanted ? (
            <span className="search-row-note">Not measured in any study.</span>
          ) : pending ? (
            <span className="search-row-note motion-delayed">Loading results across studies…</span>
          ) : !summary ? (
            <span className="search-row-note motion-fade">Could not load the cross-study summary.</span>
          ) : (
            <span className="search-row-settled motion-fade"><GeneRowSummary summary={summary} /></span>
          )}
        </span>
      </button>
      {/* A sibling, not inside the row: the row is itself a button. */}
      {load.state === 'failed' && (
        <button type="button" className="inline-action search-row-retry" onClick={load.retry}
          aria-label={`Try again to load the ${symbol} summary`}>
          Try again
        </button>
      )}
    </li>
  );
}

function GeneRowSummary({ summary }: { summary: GeneSummary }) {
  const mode = useListingMode();
  const nominalMode = mode === 'nominal';
  const { lead, rest, tracks, datasets, nominal } = useMemo(
    () => listCrossStudy(summary.groups, mode, GENE_KEYS, 'significance'),
    [summary.groups, mode],
  );
  const { measured: studiesMeasured, fdr: studiesSignificant } = datasets;
  const { fdr: tracksSignificant, up, down } = tracks;
  // FDR-only mode lists no nominal tier, so it counts none either.
  const tracksNominal = nominal?.tracks ?? 0;
  if (studiesMeasured === 0) return <span className="search-row-note">Not measured in any study.</span>;
  const inAll = studiesMeasured === 1 ? 'its 1 study' : `any of ${studiesMeasured} studies`;
  if (lead.length === 0) {
    // Nothing leads, so the rest is in the mode's order: lowest p first in the
    // p < 0.05 listing, lowest FDR first in the FDR listing. A missing key sorts
    // last, so when the first row lacks it every row does: there is no lowest.
    const lowest = rest[0]?.track;
    const key = lowest && (nominalMode ? lowest.pval : lowest.fdr);
    return (
      <span className="search-row-verdict">
        Not significant in {inAll}
        {lowest && key != null && Number.isFinite(key) && (
          <span className="portal-cutoff">
            {' '}(lowest {nominalMode && <>p {fmtP(lowest.pval)}, </>}<QTerm focusable={false}>FDR</QTerm> {fmtFDR(lowest.fdr)})
          </span>
        )}
      </span>
    );
  }
  // The FDR survivors lead, then, in the p < 0.05 listing, the nominal tracks.
  const strongest = lead[0];
  const passes = strongest.track.tier === 'fdr';
  const studiesNominal = nominal?.datasets ?? 0;
  const nominalUp = nominal?.up ?? 0;
  const nominalDown = nominal?.down ?? 0;
  return (
    <>
      {tracksSignificant > 0 ? (
        <span className="search-row-verdict">
          Significant in <b>{studiesSignificant}</b> of <b>{studiesMeasured}</b> studies
          {' · '}<span style={{ color: directionTextColor('up', 'fdr') }}><b>{up}</b> {up === 1 ? 'track' : 'tracks'} up</span>
          {' · '}<span style={{ color: directionTextColor('down', 'fdr') }}><b>{down}</b> down</span>
          {tracksNominal > 0 && (
            <span className="portal-cutoff"> · {plural(tracksNominal, 'more track')} at p &lt; {NOMINAL_P_CUTOFF} only</span>
          )}
        </span>
      ) : (
        <span className="search-row-verdict">
          Not significant after FDR in {inAll}
          {' · '}<span className="search-row-nominal">
            p &lt; {NOMINAL_P_CUTOFF} in <b>{tracksNominal}</b> {tracksNominal === 1 ? 'track' : 'tracks'}
            {' '}of <b>{studiesNominal}</b> {studiesNominal === 1 ? 'study' : 'studies'} ({nominalUp} up · {nominalDown} down, uncorrected)
          </span>
        </span>
      )}
      <span className="search-row-strongest">
        <span className="search-row-strongest-label">{passes ? 'Strongest' : 'Closest'}</span>
        {strongest.group.dataset.name} · {strongest.track.label || strongest.track.trackId}
        {/* The sign carries the direction, so the colour is not its only cue. */}
        {' '}<span className="mono" style={{ color: directionTextColor(strongest.track.direction, strongest.track.tier) }}>log₂FC {fmtSigned(strongest.track.logFC, 2)}</span>
        {!passes && <>{' '}<span className="mono">p {fmtP(strongest.track.pval)}</span></>}
        {' '}<span className="mono"><QTerm focusable={false}>FDR</QTerm> {fmtFDR(strongest.track.fdr)}</span>
      </span>
    </>
  );
}

function PathwayList({ pathways, preview, total, current, onPick }: {
  pathways: PathwayHit[];
  /** Rows shown before "Show all"; omitted, every row. */
  preview?: number;
  total: number;
  current: string | null;
  onPick: (id: string) => void;
}) {
  const { limit, opened, more, canShowAll, showAll } = useShowAll(pathways.length, preview);
  const head = opened && preview !== undefined ? preview : limit;
  const row = (hit: PathwayHit) => {
    const isCurrent = hit.id === current;
    return (
      <li key={hit.id}>
        <button type="button" className="search-row search-row--pathway" aria-current={isCurrent || undefined} onClick={() => onPick(hit.id)}>
          <span className="search-row-main">
            <span className="search-row-title">{hit.title}</span>
            <span className="search-row-id">{hit.id}</span>
          </span>
          <span className="search-row-meta">
            {isCurrent ? 'Shown above' : <DbBadge db={hit.db} label={hit.dbLabel} />}
          </span>
        </button>
      </li>
    );
  };
  return (
    <section className="search-list" aria-labelledby="search-pathways-title">
      <h2 id="search-pathways-title" className="search-list-title">Pathways <span className="search-list-count">{fmtCount(total)}</span></h2>
      {total === 0 ? (
        <p className="search-list-empty">No pathway matches this search.</p>
      ) : (
        <ul>{pathways.slice(0, head).map(row)}</ul>
      )}
      {opened && (
        <div ref={more} className="search-list-more motion-fade">
          <ul>{pathways.slice(head).map(row)}</ul>
        </div>
      )}
      {canShowAll && (
        <button type="button" className="search-more" onClick={showAll}>Show all {fmtCount(total)} pathways</button>
      )}
    </section>
  );
}

// ── Portals ────────────────────────────────────────────────────────────────

function PathwayPortal({ hit, onOpenPathway }: { hit: PathwayHit; onOpenPathway: (id: string) => void }) {
  const described = describePathway(hit.id);
  const title = hit.title || described.title;
  return (
    <article className="portal portal--pathway" data-portal="pathway" aria-labelledby="portal-pathway-title">
      {/* The way to the full report sits in the head, which never changes
          height: under the summary it moved by the summary's height when that landed. */}
      <header className="portal-head">
        <div className="portal-head-text">
          <span className="portal-kind">Pathway <DbBadge db={hit.db} label={hit.dbLabel || described.dbLabel} /></span>
          <h2 id="portal-pathway-title" className="portal-title">{title}</h2>
          <p className="portal-id">{hit.id}</p>
        </div>
        <div className="portal-actions">
          <button type="button" className="portal-primary" onClick={() => onOpenPathway(hit.id)}>Open full pathway report →</button>
        </div>
      </header>
      <div className="portal-grid">
        <PathwaySection pathwayId={hit.id} />
      </div>
    </article>
  );
}

// ── Cross-study sections ───────────────────────────────────────────────────

function SummaryTable<Row extends { trackId: string; label: string; lowPower?: boolean; tier: SignificanceTier }>({ rows, effectHeader, effect, p, q, qHeader }: {
  rows: Listed<{ dataset: Dataset; contrast: ResolvedContrast | null }, Row>[];
  effectHeader: string;
  effect: (row: Row) => ReactNode;
  p: (row: Row) => number | null;
  q: (row: Row) => number | null;
  qHeader: string;
}) {
  return (
    <div className="portal-table-wrap">
      <table className="portal-table">
        <thead>
          <tr>
            <th scope="col">Study</th>
            <th scope="col">Population / track</th>
            <th scope="col">Comparison</th>
            <th scope="col" className="num">{effectHeader}</th>
            <th scope="col" className="num">p</th>
            <th scope="col" className="num"><QTerm>{qHeader}</QTerm></th>
            <th scope="col">Call</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ group: { dataset, contrast }, track }) => (
            <tr key={`${dataset.id}:${track.trackId}`} data-tier={track.tier}>
              <td>
                <span className="portal-study">{dataset.name}</span>
                {dataset.geo && <span className="portal-acc">{dataset.geo}</span>}
              </td>
              <td>
                {track.label || track.trackId}
                {track.lowPower && (
                  <span className="portal-lowpower" title={LOW_POWER_EXPLANATION}>low power</span>
                )}
              </td>
              <td className="portal-contrast">{contrastLabel(contrast) || '–'}</td>
              {/* Each figure names itself when the row stacks on a phone, where the header row is hidden (search.css). */}
              <td className="num" data-label={effectHeader}>{effect(track)}</td>
              <td className="num mono" data-label="p">{fmtP(p(track))}</td>
              <td className="num mono" data-label={qHeader}>{fmtFDR(q(track))}</td>
              <td><TierLabel tier={track.tier} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      {/* Said once in the open, for a reader who cannot hover the mark on a row. */}
      {rows.some(({ track }) => track.lowPower) && (
        <p className="portal-note"><span className="portal-lowpower portal-lowpower--key">low power</span> {LOW_POWER_EXPLANATION}</p>
      )}
    </div>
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

function IndexUnavailable({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <p className="portal-note">
      <LoadFailed what={`the cross-study ${what} summary`} detail="The full report can still read every study." onRetry={onRetry} />
    </p>
  );
}

/** How many leading rows the table leaves to the full report, in the mode's words. */
function moreNote(hidden: number, mode: ListingMode): string | null {
  if (hidden <= 0) return null;
  return `${leadingTracks(mode, hidden, { more: true })} in the full report.`;
}

function PathwaySection({ pathwayId }: { pathwayId: string }) {
  const load = useLoad(pathwayId, () => requireSummary(loadPathwaySummary(pathwayId)));
  const mode = useListingMode();
  const summary = load.state === 'loaded' ? load.value : null;
  const listing = useMemo(
    () => (summary ? listCrossStudy(summary.groups, mode, PATHWAY_KEYS, 'significance') : null),
    [summary, mode],
  );
  // What leads, or, when nothing does, where the pathway came closest.
  const rows = listing ? (listing.lead.length > 0 ? listing.lead : listing.rest).slice(0, SUMMARY_TOP) : [];
  const more = listing && listing.lead.length > 0 ? moreNote(listing.lead.length - rows.length, mode) : null;
  return (
    <section className="portal-card portal-card--wide" data-section="enrichment" aria-labelledby="portal-enrichment-title">
      <h3 id="portal-enrichment-title" className="portal-card-title">Enrichment across studies</h3>
      {load.state === 'loading' ? (
        <p className="portal-note motion-delayed" role="status">Loading results across studies…</p>
      ) : load.state === 'failed' ? (
        <IndexUnavailable what="enrichment" onRetry={load.retry} />
      ) : !listing ? null : listing.tracks.measured === 0 ? (
        <p className="portal-note motion-fade">This pathway has no enrichment result in any study.</p>
      ) : (
        <div className="motion-fade">
          <p className="portal-verdict">
            Enriched (FDR &lt; {DEFAULT_FDR_CUTOFF}) in <b>{listing.tracks.fdr}</b> of <b>{listing.tracks.measured}</b> tracks
            across <b>{listing.datasets.fdr}</b> {listing.datasets.fdr === 1 ? 'study' : 'studies'}
            {listing.tracks.fdr > 0 && (
              <>
                {' · '}<span style={{ color: directionTextColor('up', 'fdr') }}><b>{listing.tracks.up}</b> up</span>
                {' · '}<span style={{ color: directionTextColor('down', 'fdr') }}><b>{listing.tracks.down}</b> down</span>
              </>
            )}
          </p>
          {!listing.nominal ? (
            listing.tracks.fdr === 0 && (
              <p className="portal-note">No track reaches FDR &lt; {DEFAULT_FDR_CUTOFF}. The lowest FDR values are listed.</p>
            )
          ) : listing.nominal.tracks > 0 ? (
            <p className="portal-note">
              {listing.tracks.fdr > 0 ? 'A further ' : 'No track passes FDR; '}<b>{listing.nominal.tracks}</b>
              {' '}{listing.nominal.tracks === 1 ? 'track reaches' : 'tracks reach'} p &lt; {NOMINAL_P_CUTOFF}
              {listing.tracks.fdr > 0 ? ' without passing FDR' : ''} ({listing.nominal.up} up · {listing.nominal.down} down).
            </p>
          ) : listing.tracks.fdr === 0 && (
            <p className="portal-note">No track reaches p &lt; {NOMINAL_P_CUTOFF}. The lowest p-values are listed.</p>
          )}
          <SummaryTable<PathwayTrackRow>
            rows={rows}
            effectHeader="NES"
            effect={(t) => <Effect value={t.NES} direction={t.direction} tier={t.tier} />}
            p={(t) => t.pval}
            q={(t) => t.padj}
            qHeader="FDR"
          />
          {more && <p className="portal-note">{more}</p>}
        </div>
      )}
    </section>
  );
}
