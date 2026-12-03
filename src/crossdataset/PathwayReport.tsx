// Cross-dataset pathway report: the FGSEA analog of GeneReport. Search a
// pathway, see its enrichment (NES) across every track of every pathway-capable
// dataset on one shared NES axis, grouped by model category. Its header holds
// the same search box as the hub, the results page and the gene page.
//
// FGSEA is computed for both macaque (per cell population) and the mouse datasets
// (scripts/run_mouse_fgsea.R), so the report resolves across the whole resource;
// the methods note states how the ranking/coverage work.

import { useMemo, useState } from 'react';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import { queryPathwayAcrossDatasets } from '../data/crossDataset';
import { datasetCategory, DATASET_CATEGORIES } from '../data/datasets';
import { contrastLabel } from '../data/contrasts';
import { datasetHref, libraryHref } from '../utils/appLinks';
import { CompareSetToggle } from '../compareset/CompareSetToggle';
import { toggleItem, useCompareSet } from '../compareset/compareSetStore';
import { PathwayEffectPreview } from './PathwayEffectPreview';
import './forestReport.css';
import type { DatasetCategory } from '../data/datasets';
import { fmtP, fmtFDR, fmtSigned } from '../utils/format';
import { FONT_MONO } from '../styles/constants';
import { directionTextColor } from '../statistics/direction';
import { leadingTracks, noneLeads, notLeading } from '../statistics/listingWords';
import {
  FOREST_GRID, axisPct, directionFill, groupForestCategories, useReportQuery,
  ReportLoading, ReportResults,
} from './forestReport';
import { useStudySelection, type StudyQuery } from './studySelection';
import type { StudySelection } from './studySelectionLink';
import { StudySelectionPanel, useStudyReset } from './StudySelectionPanel';
import { LoadFailed } from '../common/LoadFailed';
import { PageShell } from '../common/PageShell';
import { DEFAULT_FDR_CUTOFF, NOMINAL_P_CUTOFF } from '../statistics/policy';
import { PATHWAY_KEYS, listCrossStudy } from '../statistics/crossStudyListing';
import { TierLabel } from '../statistics/TierLabel';
import { useListingMode } from '../statistics/listingModeStore';
import { ListingModeToggle, QTerm } from '../statistics/ListingModeToggle';
import { EmptyState } from '../common/EmptyState';
import { SwapLabel } from '../common/SwapLabel';
import { UnifiedSearchBox } from '../search/UnifiedSearchBox';
import { describePathway } from '../search/searchVocabulary';
import { DbBadge } from '../search/DbBadge';
import type { PathwayDatasetGroup, PathwayTrackRow } from '../types';

function fmtNes(nes: number): string {
  return fmtSigned(nes, 2);
}

// One NES forest row on a shared zero-centered axis. Point-only by design (no
// CI whisker): fgsea reports no SE for NES, so the dot
// stands alone rather than implying an interval we don't have.
function ForestRow({ track, bound, group, pathway }: { track: PathwayTrackRow; bound: number; group: PathwayDatasetGroup; pathway: string }) {
  const pct = axisPct(track.NES, bound);
  // The dot is a mark and keeps the chart fill; the NES figure is text.
  const fill = directionFill(track.direction, track.significant);
  const textColor = directionTextColor(track.direction, track.tier);
  return (
    <div className="report-forest-row" data-tier={track.tier} style={{ display: 'grid', gridTemplateColumns: FOREST_GRID, alignItems: 'center', gap: 12, padding: '5px 8px', borderBottom: '1px solid var(--border)', fontSize: 12 }}>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
        <a href={datasetHref(group.dataset.id, track.trackId, 'pathway')} title={`Open ${track.trackId} in the pathway explorer`}
          style={{ fontFamily: FONT_MONO, color: 'var(--accent)', minWidth: 34, textDecoration: 'underline dotted', textUnderlineOffset: 2 }}>{track.trackId}</a>
        <span style={{ color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {track.label.replace(/^[a-z]\d+\s*/i, '')}
        </span>
      </span>
      <PathwayEffectPreview pathway={pathway} dataset={group.dataset} track={track} contrast={group.contrast}>
      <div style={{ position: 'relative', height: 18 }}>
        <div style={{ position: 'absolute', left: '50%', top: 0, bottom: 0, width: 1, background: 'var(--border-dark)' }} />
        <span style={{ position: 'absolute', top: '50%', left: `${pct}%`, transform: 'translate(-50%, -50%)', width: 11, height: 11, borderRadius: '50%', background: track.significant ? fill : 'var(--bg-panel)', border: `2px solid ${fill}` }} />
      </div>
      <span style={{ fontFamily: FONT_MONO, textAlign: 'right', color: textColor }}>{fmtNes(track.NES)}</span>
      </PathwayEffectPreview>
      <span style={{ fontFamily: FONT_MONO, textAlign: 'right', color: 'var(--text-muted)' }}>{fmtP(track.pval)}</span>
      <span style={{ fontFamily: FONT_MONO, textAlign: 'right', color: 'var(--text-mono)' }}>{fmtFDR(track.padj)}</span>
      {/* The call, in the words the search portal and the gene report use. The
          direction is the NES sign beside it and the dot's side of zero. */}
      <span style={{ justifySelf: 'end' }}><TierLabel tier={track.tier} /></span>
    </div>
  );
}

function categorize(groups: PathwayDatasetGroup[]) {
  return groupForestCategories(groups, {
    order: DATASET_CATEGORIES,
    categoryOf: (g) => datasetCategory(g.dataset.id),
  });
}

function AxisHeader({ bound }: { bound: number }) {
  return <div className="report-forest-axis" style={{ display: 'grid', gridTemplateColumns: FOREST_GRID, gap: 12, padding: '2px 8px 4px', fontSize: 10, fontWeight: 700, color: 'var(--text-muted)' }}>
    <span>Track</span>
    <span style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid var(--border-dark)', fontFamily: FONT_MONO, fontSize: 9, fontWeight: 400 }}>
      <span>−{bound.toFixed(1)}</span><span>0</span><span>+{bound.toFixed(1)}</span>
    </span>
    {/* Hover-only here, one header per dataset block; the legend's FDR is the keyboard-reachable copy. */}
    <span style={{ textAlign: 'right' }}>NES</span><span style={{ textAlign: 'right' }}>p</span><span style={{ textAlign: 'right' }}><QTerm focusable={false}>FDR</QTerm></span><span style={{ justifySelf: 'end' }}>Call</span>
  </div>;
}

function DatasetBlock({ group, bound, pathway, onRetry }: { group: PathwayDatasetGroup; bound: number; pathway: string; onRetry: () => void }) {
  const mode = useListingMode();
  // The forest's order, by |NES| within each tier band. What the block leads
  // with: the FDR survivors and, in the p < 0.05 listing, the nominal tracks
  // after them, labelled.
  const listing = useMemo(() => listCrossStudy([group], mode, PATHWAY_KEYS, 'effect'), [group, mode]);
  const lead = useMemo(() => listing.lead.map((row) => row.track), [listing]);
  const listOrder = useMemo(() => [...lead, ...listing.rest.map((row) => row.track)], [lead, listing]);
  const { measured, fdr: significant } = listing.tracks;
  const nominal = listing.nominal?.tracks ?? 0;
  // A short block shows every track; a longer one leads and folds the rest.
  const shown = listOrder.length <= 3 ? listOrder : lead;
  const hidden = listOrder.length - shown.length;
  // The folded header names a discovery, so it stays on the FDR call in both
  // modes: the largest |NES| among the survivors (they list first), or among
  // every track when none survives.
  const strongest = (listOrder[0]?.tier === 'fdr' ? listOrder[0] : undefined)
    ?? group.tracks.reduce<PathwayTrackRow | undefined>((best, t) => (!best || Math.abs(t.NES) > Math.abs(best.NES) ? t : best), undefined);
  // Null until the reader folds or opens it, so a mode switch re-derives the default.
  const [openPick, setOpen] = useState<boolean | null>(null);
  const open = openPick ?? (lead.length > 0 || measured <= 3);
  const [showAll, setShowAll] = useState(false);
  const compareSet = useCompareSet();
  const item = { datasetId: group.dataset.id, trackId: group.dataset.defaultTrack };
  const inSet = compareSet.some((entry) => entry.datasetId === item.datasetId && entry.trackId === item.trackId);

  return <div className="report-dataset">
    <div className="report-dataset-header">
      <button type="button" className="report-dataset-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span aria-hidden="true" className="motion-chevron motion-chevron--side" style={{ color: 'var(--text-muted)', fontSize: 10, width: 10, textAlign: 'center' }}>▾</span>
        <span className="report-dataset-identity">
          <span className="report-dataset-name">{group.dataset.name}</span>
          <span className="report-dataset-comparison">{contrastLabel(group.contrast)}</span>
          <span className="report-dataset-summary">
            {measured} track{measured === 1 ? '' : 's'} · {significant} significant
            {nominal > 0 && <> · {nominal} at p &lt; {NOMINAL_P_CUTOFF} only</>}
            {/* A partial study: its other tracks were not read, so its counts are not the study's. */}
            {!group.error && group.failedTracks ? <> · {group.failedTracks} not read</> : null}
            {!open && strongest && <span style={{ color: directionTextColor(strongest.direction, strongest.tier) }}> · strongest {fmtNes(strongest.NES)}</span>}
          </span>
        </span>
      </button>
      <div className="report-dataset-actions">
        <a href={libraryHref(group.dataset.id)} aria-label={`More information about ${group.dataset.name}`}>Info</a>
        <a href={datasetHref(group.dataset.id, group.dataset.defaultTrack, 'pathway')} title={`Browse ${group.dataset.name} in the pathway explorer`} style={{ fontWeight: 600 }}>Open →</a>
        <CompareSetToggle inSet={inSet} name={group.dataset.name} onToggle={() => toggleItem(item)} />
      </div>
    </div>
    {open && <div className="report-dataset-results motion-reveal">
      <div className="report-forest-table">
        {!group.error && group.failedTracks ? (
          <div style={{ padding: '4px 8px', fontSize: 12 }}>
            <LoadFailed what={`${group.failedTracks} ${group.failedTracks === 1 ? 'track' : 'tracks'} of this study`}
              detail="The tracks below are the ones that could be read."
              onRetry={group.retryable === false ? undefined : onRetry} />
          </div>
        ) : null}
        <AxisHeader bound={bound} />
        {shown.map((track) => <ForestRow key={track.trackId} track={track} bound={bound} group={group} pathway={pathway} />)}
        {shown.length === 0 && !showAll && <div style={{ padding: '6px 8px', fontSize: 12, color: 'var(--text-muted)' }}>
          {group.error ? <LoadFailed what="this study" onRetry={group.retryable === false ? undefined : onRetry} />
            : measured === 0 ? (group.failedTracks ? 'Pathway not present in the tracks that could be read.' : 'Pathway not present in any track.')
              : `${noneLeads(mode)}. Show the full list below.`}
        </div>}
        {/* Between the tracks that lead and the rest: the rows it adds or
            removes are all below it, so pressing it never moves it. */}
        {hidden > 0 && <button type="button" className="report-show-tracks" aria-expanded={showAll} onClick={() => setShowAll((value) => !value)}>
          <span aria-hidden="true" className="motion-chevron motion-chevron--side">▾</span>{' '}
          <SwapLabel on={showAll}
            // With nothing leading, folding back hides the list rather than "showing only the 0".
            onLabel={lead.length > 0 ? `Show only the ${leadingTracks(mode, lead.length)}` : `Hide all ${measured} tracks`}
            offLabel={<>Show all {measured} tracks<span style={{ color: 'var(--text-muted)' }}> ({hidden} {notLeading(mode)})</span></>} />
        </button>}
        {/* The rest of the list, on request, fades in as one group under the lead. */}
        {showAll && hidden > 0 && <div className="motion-fade">
          {listOrder.slice(shown.length).map((track) => <ForestRow key={track.trackId} track={track} bound={bound} group={group} pathway={pathway} />)}
        </div>}
      </div>
    </div>}
  </div>;
}

function CategorySection({ category, groups, bound, pathway, forceOpen, onRetry }: { category: DatasetCategory; groups: PathwayDatasetGroup[]; bound: number; pathway: string; forceOpen: boolean; onRetry: () => void }) {
  const mode = useListingMode();
  // Datasets with a significant track, and (p < 0.05 listing only) datasets
  // whose best track is nominal. The header's denominator stays every selected
  // dataset in the category, measured or not.
  const { datasets, nominal } = useMemo(() => listCrossStudy(groups, mode, PATHWAY_KEYS, 'effect'), [groups, mode]);
  const significant = datasets.fdr;
  const nominalOnly = nominal?.datasets ?? 0;
  // Null until the reader folds or opens it, so a mode switch re-derives the default.
  const [openPick, setOpen] = useState<boolean | null>(null);
  // A lone category opens by default but still folds: forceOpen seeds the
  // default, it does not pin the section open (its header stays a toggle).
  const open = openPick ?? (forceOpen || significant + nominalOnly > 0);
  const isOpen = open;
  return <section className="card" style={{ padding: 0, marginBottom: 14, overflow: 'hidden' }}>
    {/* The gene page's fold header (forestReport.css .report-de-caption): the same hover, press and 44px target. */}
    <button type="button" className="report-de-caption report-category-caption" aria-expanded={isOpen} onClick={() => setOpen(!open)}>
      <span aria-hidden="true" className="motion-chevron motion-chevron--side" style={{ color: 'var(--text-muted)', fontSize: 12, width: 12, textAlign: 'center' }}>▾</span>
      <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)' }}>{category}</span>
      <span style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: FONT_MONO }}>{groups.length} {groups.length === 1 ? 'study' : 'studies'} · {significant} significant{nominalOnly > 0 && <> · {nominalOnly} at p &lt; {NOMINAL_P_CUTOFF} only</>}</span>
    </button>
    {isOpen && <div className="report-category-results motion-reveal">
      {groups.map((group) => <DatasetBlock key={group.dataset.id} group={group} bound={bound} pathway={pathway} onRetry={onRetry} />)}
    </div>}
  </section>;
}

interface PathwayReportProps {
  /** The pathway to report on. */
  pathway: string;
  /**
   * The pathway report's study selection and its setter, held by the router
   * above the report's term-keyed error boundary so searches and retries keep
   * it; the router also writes it into the analysis URL.
   */
  selection: StudySelection;
  onSelectionChange: Dispatch<SetStateAction<StudySelection>>;
  headerRight?: ReactNode;
  onHome: () => void;
  /** Typed text submitted in the header's search box: opens the results page. */
  onSearch: (query: string) => void;
  /** Open a pathway picked in the search box. */
  onSearchPathway: (pathway: string) => void;
  /** Open a gene picked in the search box. */
  onOpenGene?: (symbol: string) => void;
}

/** Query the selected pathway-capable studies; an empty selection asks for nothing. */
async function queryPathway({ term, datasets }: StudyQuery, options: { onProgress: (loaded: number, total: number) => void }) {
  if (datasets.length === 0) return { pathway: term, total: 0, loaded: 0, groups: [] };
  return queryPathwayAcrossDatasets(term, { ...options, datasets });
}

export function PathwayReport({
  pathway, selection: value, onSelectionChange, headerRight, onHome, onSearch, onSearchPathway, onOpenGene,
}: PathwayReportProps) {
  // The readable title and its collection, as the search results name the pathway.
  const described = useMemo(() => describePathway(pathway), [pathway]);
  const selection = useStudySelection({ kind: 'pathway', term: pathway, value, onChange: onSelectionChange });
  const { selectedDatasets, awaitingCounts, visibleGroups: selectGroups } = selection;
  // The empty states' way back, offered only when it would change something.
  const narrowed = !selection.isDefault;
  const studyReset = useStudyReset(selection);
  const { result, loading, progress, bytes, error, stale, retry } = useReportQuery(
    selection.query, queryPathway, 'Could not load cross-dataset pathway data.',
  );

  const bound = useMemo(() => {
    if (!result) return 2;
    let max = 0;
    for (const g of result.groups) for (const t of g.tracks) max = Math.max(max, Math.abs(t.NES));
    return Math.max(1, Math.ceil(max));
  }, [result]);

  // The selection's groups, then categorized — the same order the Gene
  // Explorer uses, so an emptied category disappears rather than rendering as a
  // headed, empty section.
  const visibleCategorized = useMemo(() => categorize(result ? selectGroups(result.groups) : []), [result, selectGroups]);
  const visibleGroups = useMemo(() => visibleCategorized.flatMap((c) => c.groups), [visibleCategorized]);

  // Counted over the VISIBLE groups, not over every group in the result. A
  // headline that tallies datasets the scope controls just hid is a claim about
  // a survey the reader is not looking at.
  const listingMode = useListingMode();
  // Studies whose tracks could not be read (a failed load, or a pathway table
  // the app refuses): their silence is not an absence.
  // Studies not read in full: unreadable ones, and partial ones (some tracks
  // read, some not). Either way their silence is not an absence.
  const unreadableStudies = useMemo(() => visibleGroups.filter((group) => group.error || group.failedTracks).length, [visibleGroups]);
  const partialStudies = useMemo(() => visibleGroups.some((group) => !group.error && group.failedTracks), [visibleGroups]);
  // Try again only where asking again could change something: a refused or
  // cached-unusable table reads the same on every retry.
  const retryableStudies = useMemo(() => visibleGroups.some((group) => (group.error || group.failedTracks) && group.retryable !== false), [visibleGroups]);
  const summary = useMemo(() => {
    if (!result) return null;
    const { tracks, nominal } = listCrossStudy(visibleGroups, listingMode, PATHWAY_KEYS, 'effect');
    return { sigTracks: tracks.fdr, up: tracks.up, down: tracks.down, nTracks: tracks.measured, nominalTracks: nominal?.tracks ?? 0 };
  }, [result, visibleGroups, listingMode]);

  return (
    <PageShell
      onHome={onHome}
      headerRight={headerRight}
      fill
      breadcrumbs={[
        { label: 'Pathway report' },
        { label: pathway, current: true, maxWidth: 360 },
      ]}
      mainStyle={{ overflowY: 'auto' }}
    >
      <div className="report-main">
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', marginBottom: 16 }}>
          <div style={{ minWidth: 0 }}>
            {/* The readable title leads, with its collection; the stored id sits under it in mono, as on the results page. */}
            <div className="report-pathway-title">
              {described.title || pathway}
              {described.dbLabel && <DbBadge db={described.db} label={described.dbLabel} />}
            </div>
            <div className="report-pathway-id">{pathway}</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>FGSEA enrichment across studies with pathway results</div>
          </div>
          <div className="report-search">
            <UnifiedSearchBox variant="report" onSearch={onSearch} onPickGene={onOpenGene}
              onPickPathway={(id) => { if (id !== pathway) onSearchPathway(id); }} />
          </div>
        </div>

        <StudySelectionPanel selection={selection} reset={studyReset} />

        {/* A newer query over results already on screen keeps them (dimmed) until it lands. */}
        {(loading || awaitingCounts) && !(stale && !awaitingCounts && summary && summary.nTracks > 0) ? (
          <ReportLoading label={awaitingCounts ? 'Loading sample counts…' : 'Loading pathway across selected studies…'} progress={progress} bytes={bytes} unit="tracks" />
        ) : error ? (
          <LoadFailed variant="block" what="pathway data" onRetry={retry} />
        ) : result && summary ? (
            summary.nTracks === 0 && unreadableStudies > 0 ? (
              // Some studies could not be read: no track is not evidence that
              // the pathway is absent from them.
              <EmptyState
                title={unreadableStudies === visibleGroups.length && !partialStudies
                  ? `Could not read the pathway data for ${unreadableStudies === 1 ? 'the selected study' : `any of the ${unreadableStudies} selected studies`}.`
                  : partialStudies ? `No enrichment found for “${pathway}” in the tracks that could be read.`
                  : `No enrichment found for “${pathway}” in the studies that could be read.`}
                hint={`${unreadableStudies} ${unreadableStudies === 1 ? 'study' : 'studies'} could not be read${partialStudies ? ' in full' : ''}, so this is not a confirmed absence.`}
                action={retryableStudies ? <button type="button" className="btn" onClick={retry}>Try again</button> : undefined}
              />
            ) : summary.nTracks === 0 ? (
              <EmptyState
                title={selectedDatasets.length === 0
                  ? 'No studies selected.'
                  : `No enrichment found for “${pathway}”.`}
                hint={selectedDatasets.length === 0
                  ? 'Change the study filters above, or choose All studies.'
                  : 'Check the MSigDB name in the search box. The pathway may also fall outside the gene-set size limits in every track.'}
                action={narrowed ? <button type="button" className="btn" onClick={studyReset.run}>Reset study selection</button> : undefined}
              />
            ) : (
              <ReportResults stale={stale} result={result}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: '6px 16px', marginBottom: 6 }}>
                  <div style={{ fontSize: 15, lineHeight: 1.6, color: 'var(--text-primary)', maxWidth: '72ch' }}>
                    Enriched (FDR &lt; {DEFAULT_FDR_CUTOFF}) in <span style={{ fontWeight: 700 }}>{summary.sigTracks}</span> of {summary.nTracks} tracks
                    {summary.sigTracks > 0 ? (
                      <>. <span style={{ color: directionTextColor('up', 'fdr'), fontWeight: 600 }}>{summary.up} up</span> · <span style={{ color: directionTextColor('down', 'fdr'), fontWeight: 600 }}>{summary.down} down</span>.</>
                    ) : '.'}
                    {summary.nominalTracks > 0 && (
                      <span className="portal-cutoff"> {summary.nominalTracks} more {summary.nominalTracks === 1 ? 'track reaches' : 'tracks reach'} p &lt; {NOMINAL_P_CUTOFF} only.</span>
                    )}
                  </div>
                  <ListingModeToggle kind="pathway" />
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: FONT_MONO, marginBottom: 14 }}>
                  Select a score to preview its enrichment · red = up in case, blue = down
                </div>

                {visibleCategorized.map(({ category, groups }) => (
                  <CategorySection key={category} category={category} groups={groups} bound={bound} pathway={pathway} forceOpen={visibleCategorized.length === 1} onRetry={retry} />
                ))}
                <details className="report-methods">
                  <summary>About enrichment scores</summary>
                  <p>NES is the fgsea normalized enrichment score. Within each track, genes are ranked by
                    signed quasi-likelihood F from edgeR or moderated t from limma. Enrichment is computed
                    against the MSigDB collections for each track. Each score belongs to its own study and comparison.</p>
                  <p>Previews use the available leading-edge genes to approximate the running enrichment score.
                    Open a study or population for the full pathway explorer. Info opens its study record in the dataset library.</p>
                </details>
                {visibleCategorized.length === 0 && (
                  <EmptyState title="No categories selected." hint="Change the study filters above, or choose All studies."
                    action={narrowed ? <button type="button" className="btn" onClick={studyReset.run}>Reset study selection</button> : undefined} />
                )}
              </ReportResults>
            )
        ) : null}
      </div>
    </PageShell>
  );
}
