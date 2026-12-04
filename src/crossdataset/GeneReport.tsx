import { useState, useId, useMemo, useCallback, useRef } from 'react';
import type { Dispatch, MouseEvent, ReactNode, SetStateAction } from 'react';
import { queryGeneAcrossDatasets } from '../data/crossDataset';
import { datasetCategory, DATASET_CATEGORIES } from '../data/datasets';
import type { DatasetCategory } from '../data/datasets';
import { datasetHref, libraryHref, isPlainLeftClick } from '../utils/appLinks';
import { fmtFDR, fmtP, fmtSigned } from '../utils/format';
import { LOW_POWER_EXPLANATION } from '../utils/qcFlags';
import { FONT_MONO } from '../styles/constants';
import { directionTextColor } from '../statistics/direction';
import { noneLeads, leadingTracks } from '../statistics/listingWords';
import { useReportQuery, ReportLoading, ReportResults } from './forestReport';
import { categoryColor } from '../library/LibraryToolbar';
import { useStudySelection, type StudyQuery } from './studySelection';
import type { StudySelection } from './studySelectionLink';
import { StudySelectionPanel, useStudyReset } from './StudySelectionPanel';
import { LoadFailed } from '../common/LoadFailed';
import { PageShell } from '../common/PageShell';
import { EmptyState } from '../common/EmptyState';
import { DEFAULT_FDR_CUTOFF, NOMINAL_P_CUTOFF } from '../statistics/policy';
import { GENE_KEYS, listCrossStudy, type Listed } from '../statistics/crossStudyListing';
import { TierLabel } from '../statistics/TierLabel';
import { useListingMode, type ListingMode } from '../statistics/listingModeStore';
import { ListingModeToggle, QTerm } from '../statistics/ListingModeToggle';
import { CompareSetToggle } from '../compareset/CompareSetToggle';
import { toggleItem, useCompareSet } from '../compareset/compareSetStore';
import { GeneEffectPreview } from './GeneEffectPreview';
import { renameAuthorityOf } from '../data/symbolRenames';
import { GeneContextCards, GeneExpressionCards } from '../search/portalCards';
import { UnifiedSearchBox } from '../search/UnifiedSearchBox';
import { SwapLabel } from '../common/SwapLabel';
import { scrollToSection } from '../common/scrollToSection';
import type { SurveyScope } from '../expression-survey/expressionSurvey';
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

/** Callback used by every in-app dataset/track link in the report. */
type OpenDataset = (datasetId: string, trackId?: string) => void;

// An in-app hyperlink to a dataset (optionally at one track). A real href, so
// copy-link / middle-click / ⌘-click behave like any other link; a plain click is
// handled in place by the app.
function AppLink({
  datasetId, trackId, onOpen, title, style, children,
}: {
  datasetId: string;
  trackId?: string;
  onOpen: OpenDataset;
  title?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}) {
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (!isPlainLeftClick(e)) return;
    e.preventDefault();
    onOpen(datasetId, trackId);
  };
  return (
    <a href={datasetHref(datasetId, trackId)} onClick={onClick} title={title}
      style={{ color: 'var(--accent)', textDecoration: 'none', cursor: 'pointer', ...style }}>
      {children}
    </a>
  );
}

// ── Differential expression across studies ─────────────────────────────────
//
// The gene's tracks grouped by research area, the areas with the most
// significant tracks first and each with its own tally. Every row says which
// way the gene moved in words: the comparison names its first group in bold,
// and "4.1× lower in Stat3 KO" reads the log2FC as a fold change of that first
// (case) group against the second (baseline), the direction log2FC is defined
// in. A bar on one shared axis shows size and sign; the effect cell opens the
// track's expression preview on hover, focus or tap. Each row carries its
// study's actions: the library record, the explorer at that track, and the
// compare set. The tracks at raw p < 0.05 lead: FDR survivors first, labelled
// FDR < 0.05, then the nominal ones, labelled p < 0.05 only and never counted
// as significant. The rest are one toggle away: the toggle sits at the head of
// the table, beside the listing choice, so pressing it never moves it.

type StudyRow = Listed<DatasetGroup, TrackRow>;

interface AreaGroup {
  category: DatasetCategory;
  /** The rows the table shows for this area, in the listing's order. */
  rows: StudyRow[];
  significant: number;
  /** Tracks at raw p < 0.05 that fail FDR: labelled, never counted as significant. */
  nominal: number;
  up: number;
  down: number;
}

/** "4.1× lower in Stat3 KO": the case group against its baseline, as log2FC is defined. */
function foldPhrase(track: TrackRow, contrast: ResolvedContrast | null): string {
  if (!track.logFC) return 'No change';
  const fold = 2 ** Math.abs(track.logFC);
  const times = fold >= 10 ? fold.toFixed(0) : fold.toFixed(1);
  return `${times}× ${track.logFC > 0 ? 'higher' : 'lower'} in ${contrast?.caseGroup.label ?? 'the case group'}`;
}

/** The comparison, first group in bold: the group the change describes. */
function Comparison({ contrast }: { contrast: ResolvedContrast | null }) {
  if (!contrast) return <>–</>;
  return <><b className="report-de-first">{contrast.caseGroup.label}</b> vs {contrast.baseline.label}</>;
}

/**
 * The research areas, each its own cross-study listing over the area's
 * studies. `showRest`: list every measured track; otherwise only the tracks
 * that lead in the mode, and an area with none is left out.
 */
function areaGroups(groups: DatasetGroup[], mode: ListingMode, showRest: boolean): AreaGroup[] {
  const byArea = new Map<DatasetCategory, DatasetGroup[]>();
  for (const group of groups) {
    const category = datasetCategory(group.dataset.id);
    byArea.set(category, [...(byArea.get(category) ?? []), group]);
  }
  return [...byArea].flatMap(([category, inArea]): AreaGroup[] => {
    const { lead, rest, tracks, nominal } = listCrossStudy(inArea, mode, GENE_KEYS, 'significance');
    const rows = showRest ? [...lead, ...rest] : lead;
    if (rows.length === 0) return [];
    return [{ category, rows, significant: tracks.fdr, nominal: nominal?.tracks ?? 0, up: tracks.up, down: tracks.down }];
    // The areas that lead keep one order whether or not the rest is listed
    // (their row counts differ between the two, and must not reshuffle them);
    // the areas with nothing leading follow, the most measured first.
  }).sort((a, b) => b.significant - a.significant || b.nominal - a.nominal
    || (a.significant + a.nominal === 0 ? b.rows.length - a.rows.length : 0)
    || DATASET_CATEGORIES.indexOf(a.category) - DATASET_CATEGORIES.indexOf(b.category));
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

function GeneStudyTable({ gene, groups, onOpenDataset, onRetry }: {
  gene: string;
  groups: DatasetGroup[];
  onOpenDataset?: OpenDataset;
  /** Runs the report's query again, for the studies whose data did not load. */
  onRetry?: () => void;
}) {
  const mode = useListingMode();
  const nominalMode = mode === 'nominal';
  // What the table leads with: the FDR survivors and, in the p < 0.05 listing,
  // the nominal tracks after them, labelled.
  const { lead, tracks, datasets, nominal: nominalCounts } = useMemo(
    () => listCrossStudy(groups, mode, GENE_KEYS, 'significance'),
    [groups, mode],
  );
  const nominal = nominalCounts?.tracks ?? 0;
  const measured = groups.filter((g) => g.tracks.length > 0);
  // A study whose data did not load says nothing about the gene, so it is
  // named rather than counted as not measuring it.
  const failed = groups.filter((g) => g.error);
  // A study read only in part (some tracks loaded, others not) keeps the rows
  // it has, and names the tracks it could not read: the gene may be there.
  const partial = groups.filter((g) => !g.error && g.failedTracks);
  const unreadTracks = partial.reduce((n, g) => n + (g.failedTracks ?? 0), 0);
  // Try again only where asking again could change something.
  const retryable = (list: DatasetGroup[]) => list.some((g) => g.retryable !== false);
  const failedNote = failed.length > 0 && (
    <p className="portal-note">
      <LoadFailed
        what={<>{failed.length} selected {failed.length === 1 ? 'study' : 'studies'} ({failed.map((g) => g.dataset.name).join(', ')})</>}
        detail={<>{gene} may be measured there.</>}
        onRetry={retryable(failed) ? onRetry : undefined} />
    </p>
  );
  const partialNote = partial.length > 0 && (
    <p className="portal-note">
      <LoadFailed
        what={<>{unreadTracks} {unreadTracks === 1 ? 'track' : 'tracks'} of {partial.length === 1 ? 'a selected study' : `${partial.length} selected studies`} ({partial.map((g) => g.dataset.name).join(', ')})</>}
        detail={<>{gene} may be measured there. The rows below are from the tracks that loaded.</>}
        onRetry={retryable(partial) ? onRetry : undefined} />
    </p>
  );
  const significantCount = tracks.fdr;
  const studiesSignificant = datasets.fdr;
  const { up, down } = tracks;
  const areasSignificant = new Set(lead.filter((r) => r.track.tier === 'fdr').map((r) => datasetCategory(r.group.dataset.id))).size;
  const [showAll, setShowAll] = useState(false);
  // With nothing to lead with, the measured tracks are the table.
  const showRest = showAll || lead.length === 0;
  const areas = useMemo(() => areaGroups(groups, mode, showRest), [groups, mode, showRest]);
  // The rows "Show all" adds, so they can fade in together under the lead.
  const leadKeys = useMemo(() => new Set(lead.map((r) => `${r.group.dataset.id}:${r.track.trackId}`)), [lead]);
  const appended = showAll && lead.length > 0;
  // Areas measured here with nothing to lead with, named in one line instead of drawn empty.
  const quietAreas = useMemo(() => {
    if (showRest) return [];
    const shown = new Set(areas.map((a) => a.category));
    return [...new Set(measured.map((g) => datasetCategory(g.dataset.id)))]
      .filter((c) => !shown.has(c))
      .sort((a, b) => DATASET_CATEGORIES.indexOf(a) - DATASET_CATEGORIES.indexOf(b));
  }, [showRest, areas, measured]);
  // One axis for every bar on the page: |log2FC| rounded up, 1 to 8. Taken over
  // every measured track of the selection, listed or not, so choosing a listing
  // or "Show all" never rescales the bars already on screen.
  const bound = useMemo(() => {
    let largest = 0;
    for (const g of groups) for (const t of g.tracks) largest = Math.max(largest, Math.abs(t.logFC) || 0);
    return Math.min(8, Math.max(1, Math.ceil(largest)));
  }, [groups]);
  const anyLowPower = areas.some((a) => a.rows.some((r) => r.track.lowPower));
  const compareSet = useCompareSet();
  // Each area folds. An area with a track the table leads with starts open; one
  // without (listed by "Show all") starts closed, unless nothing leads at all.
  const [folded, setFolded] = useState<Partial<Record<DatasetCategory, boolean>>>({});
  const isOpen = (area: AreaGroup) => !(folded[area.category] ?? (area.significant + area.nominal === 0 && lead.length > 0));
  const toggleArea = (area: AreaGroup) => setFolded((f) => ({ ...f, [area.category]: isOpen(area) }));
  const areasId = useId();
  const renamed = useMemo(() => renamedStudies(groups), [groups]);

  if (measured.length === 0) {
    if (failed.length === 0 && partial.length === 0) {
      return (
        <p className="portal-note">
          {gene} is not measured in the selected studies. Widen the study filters above, or check the symbol in{' '}
          <a className="text-action" href="#/nomenclature">Gene nomenclature</a>.
        </p>
      );
    }
    return (
      <>
        {failed.length < groups.length && (
          <p className="portal-note">
            {gene} is not measured in {partial.length > 0 ? 'the tracks that loaded' : 'any selected study that loaded'}.
          </p>
        )}
        {failedNote}
        {partialNote}
      </>
    );
  }

  return (
    <>
      {failedNote}
      {partialNote}
      {/* One line: the verdict, the direction key, then "Show all" beside the
          listing switch. The tallies the area headers repeat, how to read a row
          and the symbols other studies store the gene under sit behind the
          switch's (?). */}
      <div className="report-de-head">
        <p className="portal-verdict">
          Significant in <b>{studiesSignificant}</b> of <b>{measured.length}</b> studies
          <span className="portal-cutoff"> (FDR &lt; {DEFAULT_FDR_CUTOFF})</span>
        </p>
        {/* The spaces keep the words apart for a screen reader; the flex gap spaces them on screen. */}
        <span className="report-de-key">
          <span style={{ color: directionTextColor('down', 'fdr') }}>◀ lower</span>{' '}
          <span aria-hidden="true" className="report-de-key-rule" />{' '}
          <span style={{ color: directionTextColor('up', 'fdr') }}>higher ▶</span>{' '}
          <span>in the first group</span>
        </span>
        <div className="report-de-mode">
          {/* At the head of the table, so the rows it adds or removes are all below it and the control stays under the pointer. */}
          {lead.length > 0 && tracks.measured > lead.length && (
            <button type="button" className="search-more" aria-expanded={showAll} onClick={() => setShowAll((s) => !s)}>
              <SwapLabel on={showAll} onLabel={`Show only the ${leadingTracks(mode, lead.length)}`} offLabel={`Show all ${tracks.measured} measured tracks`} />
            </button>
          )}
          <ListingModeToggle kind="gene" helpLabel="About this table" help={(
            <>
              <p>
                Each change is {gene} in the <b>first group</b> of the comparison (in bold), relative to the second.
              </p>
              <p>
                {significantCount > 0 ? (
                  <>
                    {significantCount} {significantCount === 1 ? 'track passes' : 'tracks pass'} FDR &lt; {DEFAULT_FDR_CUTOFF}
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
          )} />
        </div>
      </div>
      {nominal === 0 && significantCount === 0 && (
        nominalMode
          ? <p className="portal-note">No track reaches p &lt; {NOMINAL_P_CUTOFF}. Every measured track is listed, lowest p first.</p>
          : <p className="portal-note">No track reaches FDR &lt; {DEFAULT_FDR_CUTOFF}. Every measured track is listed, lowest FDR first.</p>
      )}

      <div className="report-de-areas">
        {areas.map((area, areaIndex) => {
          const open = isOpen(area);
          const bodyId = `${areasId}-${areaIndex}`;
          const lead = area.rows[0];
          return (
          <div key={area.category} className="report-de-area portal-table-wrap" data-open={open || undefined}>
            <table className="report-de-table" data-area={area.category}>
              <caption>
                <button type="button" className="report-de-caption" aria-expanded={open} aria-controls={bodyId}
                  onClick={() => toggleArea(area)}>
                  <svg className="report-de-chevron motion-chevron motion-chevron--side" aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none"
                    stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
                  <span className="report-de-dot" aria-hidden="true" style={{ background: categoryColor(area.category) }} />
                  <span className="report-de-area-name">{area.category}</span>
                  <span className="report-de-area-count">
                    {area.significant > 0 ? <><b>{area.significant}</b> significant</> : area.nominal > 0 ? 'none significant' : `${area.rows.length} measured, none significant`}
                    {area.nominal > 0 && <> · <b>{area.nominal}</b> at p &lt; {NOMINAL_P_CUTOFF} only</>}
                  </span>
                  {/* Closed, the area still says what leads it. */}
                  {!open && lead && (
                    <span className="report-de-area-lead">
                      Top: <span style={{ color: directionTextColor(lead.track.direction, lead.track.tier) }}>{foldPhrase(lead.track, lead.group.contrast)}</span>
                    </span>
                  )}
                  {area.significant > 0 && (
                    <span className="report-de-area-dirs">
                      <span style={{ color: directionTextColor('up', 'fdr') }}>{area.up} up</span> · <span style={{ color: directionTextColor('down', 'fdr') }}>{area.down} down</span>
                    </span>
                  )}
                </button>
              </caption>
              <colgroup>
                <col className="report-de-col-comparison" />
                <col />
                <col className="report-de-col-bar" />
                <col className="report-de-col-effect" />
                <col className="report-de-col-q" />
                <col className="report-de-col-actions" />
              </colgroup>
              <thead className="portal-sr" hidden={!open}>
                <tr>
                  <th scope="col">Comparison</th>
                  <th scope="col">Population and source</th>
                  <th scope="col">Effect bar</th>
                  <th scope="col">Change</th>
                  <th scope="col">FDR and call</th>
                  <th scope="col">Study actions</th>
                </tr>
              </thead>
              {/* motion-reveal replays each time the body is shown: `hidden` takes
                  it out of rendering, and coming back starts the animation over. */}
              <tbody id={bodyId} hidden={!open} className="motion-reveal">
                {area.rows.map(({ group, track }) => {
                  const { dataset, contrast } = group;
                  const item = { datasetId: dataset.id, trackId: track.trackId };
                  const inSet = compareSet.some((entry) => entry.datasetId === item.datasetId && entry.trackId === item.trackId);
                  const color = directionTextColor(track.direction, track.tier);
                  const half = (Math.min(Math.abs(track.logFC), bound) / bound) * 50;
                  const { tier } = track;
                  return (
                    <tr key={`${dataset.id}:${track.trackId}`} data-significant={track.significant || undefined} data-tier={tier}
                      className={appended && !leadKeys.has(`${dataset.id}:${track.trackId}`) ? 'motion-fade' : undefined}>
                      <td className="report-de-comparison"><Comparison contrast={contrast} /></td>
                      {/* The population, then where it comes from. The study's full name
                          (which mostly restates the comparison) is the cell's title and
                          the Info link's label. */}
                      <td className="report-de-study" title={dataset.name}>
                        <span className="report-de-population">{track.label || track.trackId}</span>
                        {track.lowPower && (
                          <span className="portal-lowpower" title={LOW_POWER_EXPLANATION}>low power</span>
                        )}
                        {track.storedAs && (
                          <span className="report-de-stored" title={storedAsTitle(gene, track.storedAs, renameAuthorityOf(dataset))}>
                            as {track.storedAs}
                          </span>
                        )}
                        <span className="report-de-source">
                          <i>{dataset.organism}</i> · {dataset.preparation}
                          {dataset.geo && <> · <span className="report-de-acc">{dataset.geo}</span></>}
                        </span>
                      </td>
                      <td aria-hidden="true">
                        <span className="report-de-bar">
                          <span className="report-de-bar-zero" />
                          <span className="report-de-bar-fill" style={{ left: `${track.logFC > 0 ? 50 : 50 - half}%`, width: `${half}%`, background: color }} />
                        </span>
                      </td>
                      <td>
                        <GeneEffectPreview gene={gene} dataset={dataset} track={track} contrast={contrast}>
                          <span className="report-de-phrase" style={{ color }}>{foldPhrase(track, contrast)}</span>
                          <span className="report-de-fc">
                            log₂FC {fmtSigned(track.logFC, 2)}
                            {tier === 'nominal' ? ` · p ${fmtP(track.pval)}` : tier === 'none' ? ' · n.s.' : ''}
                          </span>
                        </GeneEffectPreview>
                      </td>
                      <td className="num mono">
                        {/* Named in the cell: the column headers are for screen readers only, and a bare
                            number above "p < 0.05 only" reads as the p-value. */}
                        {/* Hover-only per row: one tab stop per row would bury the actions.
                            The listing choice's (?) is the keyboard-reachable copy. */}
                        <span className="report-de-qlabel"><QTerm focusable={false}>FDR</QTerm></span> {fmtFDR(track.fdr)}
                        {/* The change cell already says "n.s." for the untiered rows. */}
                        {tier !== 'none' && <TierLabel tier={tier} className="report-de-tier" />}
                      </td>
                      <td className="report-de-actions">
                        <a href={libraryHref(dataset.id)} aria-label={`More information about ${dataset.name}`}>Info</a>
                        {onOpenDataset && (
                          <AppLink datasetId={dataset.id} trackId={track.trackId} onOpen={onOpenDataset}
                            title={`Open ${dataset.name}, ${track.label || track.trackId}, in the explorer`}>
                            Open →
                          </AppLink>
                        )}
                        <CompareSetToggle inSet={inSet} name={`${dataset.name}, ${track.label || track.trackId}`} onToggle={() => toggleItem(item)} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          );
        })}
      </div>

      {quietAreas.length > 0 && (
        <div className="report-de-quiet">
          <span className="report-de-quiet-label">{noneLeads(mode)}</span>
          <span>{quietAreas.join(' · ')}</span>
        </div>
      )}
      <p className="portal-note">
        Bars share one ±{bound} log₂FC axis. Fold change = 2<sup>|log₂FC|</sup>. Select a change
        to preview the samples behind it. Each estimate belongs to its own study and comparison;
        the table does not pool them.
      </p>
      {/* Said once in the open, for a reader who cannot hover the mark on a row. */}
      {anyLowPower && (
        <p className="portal-note"><span className="portal-lowpower report-de-lowpower-key">low power</span> {LOW_POWER_EXPLANATION}</p>
      )}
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
  /** Show a pathway's search summary; with onOpenPathway, enables the pathways-in-these-conditions card. */
  onShowPathway?: (pathwayId: string) => void;
  /** Open a pathway's full report. */
  onOpenPathway?: (pathwayId: string) => void;
  /** Open the expression survey page (multi-gene comparison, catalog) from the expression card. */
  onOpenExpression?: () => void;
  /** The survey page's scope when it handed this gene over: the card opens every source in it. */
  expressionScope?: SurveyScope;
  headerRight?: ReactNode;
}

/** Query the selected studies; an empty selection asks for nothing. */
async function queryGene({ term, datasets }: StudyQuery, options: { onProgress: (loaded: number, total: number) => void }) {
  if (datasets.length === 0) return { gene: term, total: 0, loaded: 0, groups: [] };
  return queryGeneAcrossDatasets(term, { ...options, datasets });
}

export function GeneReport({
  gene: named, selection: value, onSelectionChange,
  onHome, onSearch, onSearchGene, onOpenDataset, onShowPathway, onOpenPathway, onOpenExpression, expressionScope, headerRight,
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
            <div style={{ fontFamily: FONT_MONO, fontSize: 28, fontWeight: 700, letterSpacing: '-0.02em', color: 'var(--text-primary)', lineHeight: 1 }}>{gene}</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>{scopeLabel ? `Across the ${scopeLabel} studies` : 'Where it is expressed and how it changes across studies'}</div>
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
          <GeneExpressionCards symbol={gene} surveySymbol={named.trim()} surveyScope={expressionScope} onOpenExpression={onOpenExpression} />
        </div>

        {/* How it changes. The study filters sit with the table they narrow; the
            pathways card below follows the same selection. */}
        <section className="portal-card report-de-card" data-section="differential-expression" aria-labelledby="report-de-title">
          <h2 id="report-de-title" ref={deHeading} tabIndex={-1} className="portal-card-title">Differential expression across studies</h2>
          <StudySelectionPanel selection={selection} reset={studyReset} />

          {/* A newer query over results already on screen keeps them, dimmed,
              rather than wiping the table to a spinner on every filter tick. */}
          {stale && result && !awaitingCounts && visibleGroups.length > 0 ? (
            <ReportResults stale result={result}>
              <GeneStudyTable gene={gene} groups={visibleGroups} onOpenDataset={onOpenDataset} onRetry={retry} />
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
                <GeneStudyTable gene={gene} groups={visibleGroups} onOpenDataset={onOpenDataset} onRetry={retry} />
              </ReportResults>
            )
          ) : null}
        </section>

        {/* What changes with it, in the conditions where it changes. */}
        {onShowPathway && onOpenPathway && (
          <div className="report-gene-cards report-gene-cards--after">
            <GeneContextCards symbol={gene} studies={contextStudies} onShowPathway={onShowPathway} onOpenPathway={onOpenPathway} />
          </div>
        )}
      </div>
    </PageShell>
  );
}
