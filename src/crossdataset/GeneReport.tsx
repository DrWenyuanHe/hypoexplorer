import { useMemo, useCallback, useRef } from 'react';
import type { Dispatch, MouseEvent, ReactNode, SetStateAction } from 'react';
import { queryGeneAcrossDatasets } from '../data/crossDataset';
import type { DatasetCategory } from '../data/datasets';
import { datasetHref, isPlainLeftClick, routeHref } from '../utils/appLinks';
import { useChartScale } from '../common/chartScaleStore';
import { openingAnalysis, type ExplorerFocus } from '../explorer/explorerSession';
import { fmtP, fmtSigned } from '../utils/format';
import { FONT_MONO } from '../styles/constants';
import { useReportQuery, ReportLoading, ReportResults } from './forestReport';
import { useStudySelection, type StudyQuery } from './studySelection';
import type { StudySelection } from './studySelectionLink';
import { StudySelectionPanel, useStudyReset } from './StudySelectionPanel';
import { StudyAreaTable } from './StudyAreaTable';
import { OtherComparisons } from './OtherComparisons';
import { LoadFailed } from '../common/LoadFailed';
import { PageShell } from '../common/PageShell';
import { EmptyState } from '../common/EmptyState';
import { DEFAULT_FDR_CUTOFF, NOMINAL_P_CUTOFF } from '../statistics/policy';
import { GENE_KEYS } from '../statistics/crossStudyListing';
import { GeneEffectPreview } from './GeneEffectPreview';
import { renameAuthorityOf } from '../data/symbolRenames';
import { GeneContextCards, GeneExpressionCards } from '../search/portalCards';
import { UnifiedSearchBox } from '../search/UnifiedSearchBox';
import { scrollToSection } from '../common/scrollToSection';
import './forestReport.css';
import type {
  DatasetGroup,
  ResolvedContrast,
  TrackRow,
} from '../types';


// The gene page: where a gene is expressed (baseline expression, single-cell
// slots), how it changes across the selected studies (grouped by research area, one table row per
// track, significant first, each log2FC opening its expression preview), and
// what changes with it (the pathways of the conditions where it changes).
// Dataset details live in the library record; tracks can be saved to the
// shared compare set. Expression previews load their track only when requested.
//
// Its header holds the same search box as the hub and the results page; a gene
// picked there opens under the study categories the reader is reading under.
//
// Not to be confused with the explorer's per-dataset "Gene Explorer" tab, which
// draws one study's volcano. This one spans the corpus; that one goes deep on a
// single dataset, and the dataset library is the way in to it.

// The search page's species lines travel in this page's file (SearchPage.tsx, GeneWhere).
export { GeneWhereLines } from '../search/speciesWhere';

/** Callback used by every in-app dataset/track link in the report; `focus` opens a comparison with genes selected. */
type OpenDataset = (datasetId: string, trackId?: string, focus?: ExplorerFocus) => void;

// An in-app hyperlink to a dataset (optionally at one track). A real href, so
// copy-link / middle-click / ⌘-click behave like any other link; a plain click is
// handled in place by the app.
function AppLink({
  datasetId, trackId, focus, onOpen, title, style, children,
}: {
  datasetId: string;
  trackId?: string;
  /** The comparison to open and the genes to select there. */
  focus?: ExplorerFocus;
  onOpen: OpenDataset;
  title?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}) {
  const chartScale = useChartScale();
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (!isPlainLeftClick(e)) return;
    e.preventDefault();
    onOpen(datasetId, trackId, focus);
  };
  // The href says the same as the click, so a link opened in a new tab or
  // copied lands on the same comparison with the same genes selected, and
  // leaves the reader's chart scale alone.
  const href = trackId && focus
    ? routeHref({ view: 'explorer', datasetId, trackId, analysis: openingAnalysis({ chartScale, ...focus }) })
    : datasetHref(datasetId, trackId);
  return (
    <a href={href} onClick={onClick} title={title}
      style={{ color: 'var(--accent)', textDecoration: 'none', cursor: 'pointer', ...style }}>
      {children}
    </a>
  );
}

// ── Differential expression across studies ─────────────────────────────────
//
// The gene's tracks in the shared cross-study table (./StudyAreaTable), whose
// rows say which way the gene moved in words: "4.1× lower in Stat3 KO" reads
// the log2FC as a fold change of the comparison's first (case) group against
// the second (baseline), the direction log2FC is defined in. The effect cell
// opens the track's expression preview on hover, focus or tap.

/** "4.1× lower in Stat3 KO": the case group against its baseline, as log2FC is defined. */
function foldPhrase(track: TrackRow, contrast: ResolvedContrast | null): string {
  if (!track.logFC) return 'No change';
  const fold = 2 ** Math.abs(track.logFC);
  const times = fold >= 10 ? Math.round(fold).toLocaleString('en-US') : fold.toFixed(1);
  return `${times}× ${track.logFC > 0 ? 'higher' : 'lower'} in ${contrast?.caseGroup.label ?? 'the case group'}`;
}

/**
 * The studies that store the gene under another member of its rename group
 * (see data/symbolRenames), one entry per stored symbol. Their rows are the
 * same gene read under the symbol the study stores, so the page says so once
 * here and marks each row.
 */
export function renamedStudies(groups: readonly DatasetGroup[]): Array<{ symbol: string; authority: string; studies: number }> {
  const by = new Map<string, { symbol: string; authority: string; ids: Set<string> }>();
  for (const g of groups) {
    for (const t of g.tracks) {
      if (!t.storedAs) continue;
      const authority = renameAuthorityOf(g.dataset) ?? '';
      const key = `${authority}\u0000${t.storedAs}`;
      const at = by.get(key) ?? { symbol: t.storedAs, authority, ids: new Set<string>() };
      at.ids.add(g.dataset.id);
      by.set(key, at);
    }
  }
  return [...by.values()]
    .map(({ symbol, authority, ids }) => ({ symbol, authority, studies: ids.size }))
    .sort((a, b) => b.studies - a.studies || a.symbol.localeCompare(b.symbol));
}

/** The row's "as Dipk2a" mark, explained on hover: the symbol the study stores and who says it is this gene. */
function storedAsTitle(gene: string, storedAs: string, authority: string | null | undefined): string {
  return authority
    ? `This study stores the gene as ${storedAs}, which ${authority} records as the same gene as ${gene}.`
    : `This study stores the gene as ${storedAs}, the same gene under another symbol.`;
}

function GeneStudyTable({ page, gene, groups, narrowed, onOpenDataset, onRetry }: {
  page: string;
  gene: string;
  groups: DatasetGroup[];
  /** Whether the study filters leave studies out, so widening them could find the gene. */
  narrowed: boolean;
  onOpenDataset?: OpenDataset;
  /** Runs the report's query again, for the studies whose data did not load. */
  onRetry?: () => void;
}) {
  const renamed = useMemo(() => renamedStudies(groups), [groups]);
  return (
    <StudyAreaTable<TrackRow, DatasetGroup>
      page={page}
      groups={groups}
      keys={GENE_KEYS}
      kind="gene"
      verdictWord="Significant"
      directionWords={{ down: 'lower', up: 'higher' }}
      phrase={foldPhrase}
      effectCell={({ group: { dataset, contrast }, track }, phrase) => (
        <GeneEffectPreview gene={gene} dataset={dataset} track={track} contrast={contrast}>
          {phrase}
          <span className="report-de-fc">
            log₂FC {fmtSigned(track.logFC, 2)}
            {track.tier === 'nominal' ? ` · p ${fmtP(track.pval)}` : track.tier === 'none' ? ` · p ${fmtP(track.pval)} · n.s.` : ''}
          </span>
        </GeneEffectPreview>
      )}
      populationMarks={({ group: { dataset }, track }) => track.storedAs && (
        <span className="report-de-stored" title={storedAsTitle(gene, track.storedAs, renameAuthorityOf(dataset))}>
          as {track.storedAs}
        </span>
      )}
      openLink={({ group: { dataset, contrast }, track }) => onOpenDataset && (
        // Opens the row's own comparison with the gene selected, under the
        // symbol the study stores it as.
        <AppLink datasetId={dataset.id} trackId={track.trackId} onOpen={onOpenDataset}
          focus={{ contrastId: contrast?.id ?? null, genes: [track.storedAs ?? gene] }}
          title={`Open ${dataset.name}, ${track.label || track.trackId}, in the explorer with ${track.storedAs ?? gene} selected`}>
          Open →
        </AppLink>
      )}
      help={({ significant, up, down, nominal, areasSignificant }) => (
        <>
          <p>
            Each change is {gene} in the <b>first group</b> of the comparison (in bold), relative to the second.
          </p>
          <p>
            {significant > 0 ? (
              <>
                {significant} {significant === 1 ? 'track passes' : 'tracks pass'} FDR &lt; {DEFAULT_FDR_CUTOFF}
                {' '}({up} up, {down} down), in {areasSignificant} research {areasSignificant === 1 ? 'area' : 'areas'}.
              </>
            ) : <>No track passes FDR &lt; {DEFAULT_FDR_CUTOFF}.</>}
            {nominal > 0 && <> {nominal} more {nominal === 1 ? 'track reaches' : 'tracks reach'} p &lt; {NOMINAL_P_CUTOFF} only.</>}
          </p>
          {renamed.map((r) => (
            <p key={`${r.authority}:${r.symbol}`} className="report-de-renamed">
              {r.studies} {r.studies === 1 ? 'study stores' : 'studies store'} this gene as{' '}
              <span className="report-de-acc">{r.symbol}</span>, which {r.authority} records as the same gene
              as {gene}. Their rows are marked <i>as {r.symbol}</i>.
            </p>
          ))}
        </>
      )}
      notMeasured={(
        <>
          {narrowed
            ? <>{gene} is not measured in the selected studies. Widen the study filters above, or check the symbol in{' '}</>
            : <>{gene} is not measured in any of the {groups.length} studies. Check the symbol in{' '}</>}
          <a className="text-action" href="#/nomenclature">Gene nomenclature</a>.
        </>
      )}
      failedDetail={<>{gene} may be measured there.</>}
      missingIn={(where) => <>{gene} is not measured in {where}.</>}
      axisNote={(bound) => (
        <>
          Bars share one ±{bound} log₂FC axis. Fold change = 2<sup>|log₂FC|</sup>. Select a change
          to preview the samples behind it. Each estimate belongs to its own study and comparison;
          the table does not pool them.
        </>
      )}
      onRetry={onRetry}
    />
  );
}

/** The page's name in its history entry's memory (common/entryMemory.ts). */
const reportPage = (gene: string) => `gene:${gene}`;

/** The table, then each multi-comparison study's other comparisons. */
function GeneStudyResults({ gene, groups, narrowed, onOpenDataset, onRetry }: {
  gene: string;
  groups: DatasetGroup[];
  narrowed: boolean;
  onOpenDataset?: OpenDataset;
  onRetry?: () => void;
}) {
  const page = reportPage(gene);
  return (
    <>
      <GeneStudyTable page={page} gene={gene} groups={groups} narrowed={narrowed} onOpenDataset={onOpenDataset} onRetry={onRetry} />
      <OtherComparisons page={page} gene={gene} groups={groups} phrase={foldPhrase}
        openLink={onOpenDataset && ((dataset, contrast, track) => (
          <AppLink datasetId={dataset.id} trackId={track.trackId} onOpen={onOpenDataset}
            focus={{ contrastId: contrast.id, genes: [track.storedAs ?? gene] }}
            title={`Open ${dataset.name}, ${track.label || track.trackId}, ${contrast.label}, in the explorer with ${track.storedAs ?? gene} selected`}>
            Open →
          </AppLink>
        ))} />
    </>
  );
}

interface GeneReportProps {
  /** The gene to report on. */
  gene: string;
  /**
   * The gene report's study selection (categories, individual studies,
   * filters) and its setter. Owned by the router rather than by this component
   * because searching another gene remounts the report (the ErrorBoundary is
   * keyed by gene), and the selection has to survive that; the router also
   * writes it into the URL.
   */
  selection: StudySelection;
  onSelectionChange: Dispatch<SetStateAction<StudySelection>>;
  onHome: () => void;
  /** Typed text submitted in the header's search box: opens the results page. */
  onSearch: (query: string) => void;
  /** Open a gene picked in the search box, carrying the scope it was searched under. */
  onSearchGene: (gene: string, scope?: DatasetCategory[] | null) => void;
  /** Open a dataset (optionally at one track) in the explorer — the report's in-app links. */
  onOpenDataset?: OpenDataset;
  /** Open a pathway's page; enables the pathways-in-these-conditions card. */
  onOpenPathway?: (pathwayId: string) => void;
  headerRight?: ReactNode;
}

/** Query the selected studies; an empty selection asks for nothing. */
async function queryGene({ term, datasets }: StudyQuery, options: { onProgress: (loaded: number, total: number) => void }) {
  if (datasets.length === 0) return { gene: term, total: 0, loaded: 0, groups: [] };
  return queryGeneAcrossDatasets(term, { ...options, datasets });
}

export function GeneReport({
  gene: named, selection: value, onSelectionChange,
  onHome, onSearch, onSearchGene, onOpenDataset, onOpenPathway, headerRight,
}: GeneReportProps) {
  // The page is about the stored symbol, which is upper case, however the
  // address spelled it: #/gene/pomc titles itself POMC and queries POMC (the
  // query matches symbols without regard to case). The expression survey a
  // tile opens keeps the address's spelling, because it writes its query into
  // the names and cells of its downloads.
  const gene = named.trim().toUpperCase();
  const selection = useStudySelection({ kind: 'gene', term: gene, value, onChange: onSelectionChange });
  const { activeCategories, selectedDatasets, awaitingCounts, visibleGroups: selectGroups } = selection;
  // The empty state's way back, offered only when it would change something.
  const narrowed = !selection.isDefault;
  const studyReset = useStudyReset(selection);
  const { result, loading, progress, bytes, error, stale, retry } = useReportQuery(
    selection.query, queryGene, 'Could not load cross-dataset data.',
  );

  // A gene picked in the header's box keeps the categories the user is
  // currently reading under. Dropping them here (as an unscoped search would)
  // silently widens the report back to the whole corpus on every gene change.
  const categories = value.categories;
  const pickGene = useCallback((symbol: string) => {
    if (symbol !== gene) onSearchGene(symbol, categories);
  }, [gene, onSearchGene, categories]);

  // The cross-study table sits under a screen or two of expression tiles (more
  // on a phone); the header offers the way straight to it.
  const deHeading = useRef<HTMLHeadingElement>(null);
  const jumpToTable = useCallback(() => {
    deHeading.current?.focus({ preventScroll: true });
    scrollToSection(deHeading.current?.closest('section') ?? null);
  }, []);

  const visibleGroups = useMemo(() => (result ? selectGroups(result.groups) : []), [result, selectGroups]);
  const scopeLabel = activeCategories ? [...activeCategories].join(' + ') : null;
  // The studies the pathways card follows: the selection the table shows.
  // null until sample counts settle it.
  const contextStudies = awaitingCounts ? null : selectedDatasets;

  return (
    <PageShell
      onHome={onHome}
      headerRight={headerRight}
      fill
      breadcrumbs={[
        { label: 'Gene page' },
        { label: gene, current: true },
      ]}
      mainStyle={{ overflowY: 'auto' }}
    >
      <div className="report-main">
        {/* Gene header + search */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', marginBottom: 20 }}>
          <div>
            <h1 style={{ margin: 0, fontFamily: FONT_MONO, fontSize: 28, fontWeight: 700, letterSpacing: '-0.02em', color: 'var(--text-primary)', lineHeight: 1 }}>{gene}</h1>
            {/* The page's sections name themselves; only a scope set from the hub is said here. */}
            {scopeLabel && <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>Across the {scopeLabel} studies</div>}
            <button type="button" className="text-action report-jump" onClick={jumpToTable}>Jump to differential expression <span aria-hidden="true">↓</span></button>
          </div>
          {/* The same box as the hub and the results page. It shows the gene the
              page is on and selects it on focus, so typing replaces it. */}
          <div className="report-search">
            <UnifiedSearchBox variant="report" initialQuery={gene} onSearch={onSearch} onPickGene={pickGene} onPickPathway={onOpenPathway} />
          </div>
        </div>

        {/* Where the gene is expressed, before how it changes. */}
        <div className="report-gene-cards">
          <GeneExpressionCards symbol={gene} surveySymbol={named.trim()} />
        </div>

        {/* How it changes. The study filters sit with the table they narrow; the
            pathways card below follows the same selection. */}
        <section className="portal-card report-de-card" data-section="differential-expression" aria-labelledby="report-de-title">
          <h2 id="report-de-title" ref={deHeading} tabIndex={-1} className="portal-card-title">Differential expression across studies</h2>
          <StudySelectionPanel page={reportPage(gene)} selection={selection} reset={studyReset} />

          {/* A newer query over results already on screen keeps them, dimmed,
              rather than wiping the table to a spinner on every filter tick. */}
          {stale && result && !awaitingCounts && visibleGroups.length > 0 ? (
            <ReportResults stale result={result}>
              <GeneStudyResults gene={gene} groups={visibleGroups} narrowed={narrowed} onOpenDataset={onOpenDataset} onRetry={retry} />
            </ReportResults>
          ) : loading || awaitingCounts ? (
            <ReportLoading
              label={awaitingCounts ? 'Loading sample counts…' : `Loading ${gene} across ${progress.total || 'selected'} tracks…`}
              progress={progress}
              bytes={bytes}
              unit="tracks"
              hint="The first search may take longer while studies load."
            />
          ) : error ? (
            <LoadFailed variant="block" what="cross-dataset data" onRetry={retry} />
          ) : result ? (
            visibleGroups.length === 0 ? (
              <EmptyState
                title={selectedDatasets.length === 0 ? 'No studies selected.' : 'No results for this selection.'}
                hint="Change the study filters above, or choose All studies."
                action={narrowed ? <button type="button" className="btn" onClick={studyReset.run}>Reset study selection</button> : undefined}
              />
            ) : (
              <ReportResults stale={false} result={result}>
                <GeneStudyResults gene={gene} groups={visibleGroups} narrowed={narrowed} onOpenDataset={onOpenDataset} onRetry={retry} />
              </ReportResults>
            )
          ) : null}
        </section>

        {/* What changes with it, in the conditions where it changes. */}
        {onOpenPathway && (
          <div className="report-gene-cards report-gene-cards--after">
            <GeneContextCards symbol={gene} studies={contextStudies} onOpenPathway={onOpenPathway} />
          </div>
        )}
      </div>
    </PageShell>
  );
}
