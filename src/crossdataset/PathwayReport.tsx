// Cross-dataset pathway report: the FGSEA analog of GeneReport. Search a
// pathway, see its enrichment (NES) across every track of every pathway-capable
// dataset on one shared NES axis, grouped by model category.
//
// FGSEA is computed for both macaque (per cell population) and the mouse datasets
// (scripts/run_mouse_fgsea.R), so the report resolves across the whole resource;
// the methods note states how the ranking/coverage work.

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Dispatch, FocusEvent as ReactFocusEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode, SetStateAction } from 'react';
import { queryPathwayAcrossDatasets, loadPathwayIndex } from '../data/crossDataset';
import { datasetCategory, DATASET_CATEGORIES } from '../data/datasets';
import { contrastLabel } from '../data/contrasts';
import { datasetHref, libraryHref } from '../utils/appLinks';
import { CompareSetToggle } from '../compareset/CompareSetToggle';
import { toggleItem, useCompareSet } from '../compareset/compareSetStore';
import { PathwayEffectPreview } from './PathwayEffectPreview';
import './forestReport.css';
import type { DatasetCategory } from '../data/datasets';
import { fmtP, fmtFDR, fmtSigned } from '../utils/format';
import { isImeComposing } from '../utils/imeComposing';
import { FONT_MONO } from '../styles/constants';
import { directionTextColor } from '../statistics/direction';
import { leadingTracks, noneLeads, notLeading } from '../statistics/listingWords';
import {
  FOREST_GRID, axisPct, directionFill, groupForestCategories, useReportQuery,
  ReportLoading, ReportResults,
} from './forestReport';
import { useSearchIndex } from './searchLanding';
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
    <span>TRACK</span>
    <span style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid var(--border-dark)', fontFamily: FONT_MONO, fontSize: 9, fontWeight: 400 }}>
      <span>−{bound.toFixed(1)}</span><span>0</span><span>+{bound.toFixed(1)}</span>
    </span>
    {/* Hover-only here, one header per dataset block; the legend's FDR is the keyboard-reachable copy. */}
    <span style={{ textAlign: 'right' }}>NES</span><span style={{ textAlign: 'right' }}>P</span><span style={{ textAlign: 'right' }}><QTerm focusable={false}>FDR</QTerm></span><span style={{ justifySelf: 'end' }}>CALL</span>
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
        <AxisHeader bound={bound} />
        {shown.map((track) => <ForestRow key={track.trackId} track={track} bound={bound} group={group} pathway={pathway} />)}
        {/* The rest of the list, on request, fades in as one group under the lead. */}
        {showAll && hidden > 0 && <div className="motion-fade">
          {listOrder.slice(shown.length).map((track) => <ForestRow key={track.trackId} track={track} bound={bound} group={group} pathway={pathway} />)}
        </div>}
        {shown.length === 0 && !showAll && <div style={{ padding: '6px 8px', fontSize: 12, color: 'var(--text-muted)' }}>
          {group.error ? <LoadFailed what="this dataset" onRetry={onRetry} />
            : measured === 0 ? 'Pathway not present in any track.'
              : `${noneLeads(mode)}. Show the full list below.`}
        </div>}
        {hidden > 0 && <button type="button" className="report-show-tracks" aria-expanded={showAll} onClick={() => setShowAll((value) => !value)}>
          <span aria-hidden="true" className="motion-chevron motion-chevron--side">▾</span>{' '}
          {/* With nothing leading, folding back hides the list rather than "showing only the 0". */}
          {showAll ? (lead.length > 0 ? `Show only the ${leadingTracks(mode, lead.length)}` : `Hide all ${measured} tracks`) : `Show all ${measured} tracks`}
          {!showAll && <span style={{ color: 'var(--text-muted)' }}> ({hidden} {notLeading(mode)})</span>}
        </button>}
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
    <button type="button" aria-expanded={isOpen} onClick={() => setOpen(!open)}
      style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '12px 16px', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left', flexWrap: 'wrap' }}>
      <span aria-hidden="true" className="motion-chevron motion-chevron--side" style={{ color: 'var(--text-muted)', fontSize: 12, width: 12, textAlign: 'center' }}>▾</span>
      <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)' }}>{category}</span>
      <span style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: FONT_MONO }}>{groups.length} dataset{groups.length === 1 ? '' : 's'} · {significant} significant{nominalOnly > 0 && <> · {nominalOnly} at p &lt; {NOMINAL_P_CUTOFF} only</>}</span>
    </button>
    {isOpen && <div className="report-category-results motion-reveal">
      {groups.map((group) => <DatasetBlock key={group.dataset.id} group={group} bound={bound} pathway={pathway} onRetry={onRetry} />)}
    </div>}
  </section>;
}

/**
 * Rank pathway names for a query: an exact name first, then names that start
 * with it, then names that contain it, each band in index order. Pathway tokens
 * are long, so a substring still matters (INSULIN finds
 * HALLMARK_..._INSULIN_...), but it no longer outranks the name typed in full.
 */
export function rankPathways(index: readonly string[], query: string, limit = 15): string[] {
  const q = query.trim().toUpperCase();
  if (q.length < 2) return [];
  const exact: string[] = [];
  const prefix: string[] = [];
  const inside: string[] = [];
  for (const p of index) {
    const u = p.toUpperCase();
    if (u === q) exact.push(p);
    else if (u.startsWith(q)) prefix.push(p);
    else if (u.includes(q)) inside.push(p);
  }
  return [...exact, ...prefix, ...inside].slice(0, limit);
}

// Pathway search autocomplete over the loaded gs_name index: a combobox whose
// arrow keys move the highlight (instantly; nothing animates under the keys)
// and whose Enter picks the highlighted name, or the best-ranked one.
function PathwaySearch({ index, onPick }: { index: string[]; onPick: (p: string) => void }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const trimmed = query.trim();
  const suggestions = useMemo(() => rankPathways(index, trimmed), [trimmed, index]);
  const pick = (p: string) => { onPick(p); setQuery(''); setOpen(false); setActive(-1); };
  // The list closes when focus leaves the box AND its suggestions; Tab from the
  // box into a suggestion keeps it open, so Tab then Enter picks it.
  const onBlur = (e: ReactFocusEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) { setOpen(false); setActive(-1); }
  };
  // An index still loading has nothing to say "no match" about.
  const showList = open && trimmed.length >= 2 && index.length > 0;
  const hasOptions = showList && suggestions.length > 0;
  const optionId = (i: number) => `${listId}-${i}`;
  // The highlighted option stays in view as the arrows walk a long list.
  useEffect(() => {
    if (active < 0) return;
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [active]);
  const onInputKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (isImeComposing(e)) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!suggestions.length) return;
      e.preventDefault();
      setOpen(true);
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => {
        const next = i + step;
        if (next >= suggestions.length) return -1;
        if (next < -1) return suggestions.length - 1;
        return next;
      });
    } else if (e.key === 'Enter' && suggestions.length) {
      pick(suggestions[active >= 0 && active < suggestions.length ? active : 0]);
    }
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the wrapper only observes focus leaving and Escape inside the box and its list
    <div style={{ position: 'relative', flex: 1, minWidth: 260, maxWidth: 460 }} onBlur={onBlur}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open || isImeComposing(e)) return;
        e.stopPropagation();
        setOpen(false);
        setActive(-1);
      }}>
      <input type="text" value={query} onChange={(e) => { setQuery(e.target.value); setOpen(true); setActive(-1); }}
        onFocus={() => setOpen(true)}
        onKeyDown={onInputKey}
        role="combobox" aria-autocomplete="list" aria-expanded={hasOptions} aria-controls={listId}
        aria-activedescendant={hasOptions && active >= 0 ? optionId(active) : undefined}
        autoComplete="off" spellCheck={false}
        aria-label="Search a pathway" placeholder="Search a pathway, e.g. ADIPOGENESIS"
        style={{ width: '100%', height: 38, padding: '0 12px', fontSize: 13, fontFamily: FONT_MONO, border: '1px solid var(--border-dark)', borderRadius: 'var(--r-lg)', background: 'var(--bg-panel)', color: 'var(--text-primary)' }} />
      {showList && (
        <div ref={listRef} className="report-pathway-suggest">
          {suggestions.length === 0 ? (
            <div role="status" className="report-pathway-none">
              No pathway matches “{trimmed}”
            </div>
          ) : (
            <div id={listId} role="listbox" aria-label="Pathway suggestions">
              {suggestions.map((p, i) => (
                // onMouseDown keeps focus in the box (no blur before the click
                // lands); the pick itself is onClick.
                // biome-ignore lint/a11y/useFocusableInteractive: combobox pattern; focus stays in the field and the arrow keys move aria-activedescendant
                // biome-ignore lint/a11y/useKeyWithClickEvents: the field's onKeyDown picks options (arrows + Enter); the click is the pointer path
                <div key={p} id={optionId(i)} role="option" aria-selected={i === active} data-index={i}
                  className="report-pathway-option" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p)}>
                  {p}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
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
  onSearchPathway: (pathway: string) => void;
}

/** Query the selected pathway-capable studies; an empty selection asks for nothing. */
async function queryPathway({ term, datasets }: StudyQuery, options: { onProgress: (loaded: number, total: number) => void }) {
  if (datasets.length === 0) return { pathway: term, total: 0, loaded: 0, groups: [] };
  return queryPathwayAcrossDatasets(term, { ...options, datasets });
}

export function PathwayReport({
  pathway, selection: value, onSelectionChange, headerRight, onHome, onSearchPathway,
}: PathwayReportProps) {
  const index = useSearchIndex(loadPathwayIndex);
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
            <div style={{ fontFamily: FONT_MONO, fontSize: 20, fontWeight: 700, letterSpacing: '-0.01em', color: 'var(--text-primary)', lineHeight: 1.15, wordBreak: 'break-word' }}>{pathway}</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>FGSEA enrichment across datasets with pathway results</div>
          </div>
          <div style={{ flex: '1 1 300px', maxWidth: 460 }}>
            <PathwaySearch index={index} onPick={onSearchPathway} />
          </div>
        </div>

        <StudySelectionPanel selection={selection} reset={studyReset} />

        {/* A newer query over results already on screen keeps them (dimmed) until it lands. */}
        {(loading || awaitingCounts) && !(stale && !awaitingCounts && summary && summary.nTracks > 0) ? (
          <ReportLoading label={awaitingCounts ? 'Loading sample counts…' : 'Loading pathway across selected datasets…'} progress={progress} bytes={bytes} unit="tracks" />
        ) : error ? (
          <LoadFailed variant="block" what="pathway data" onRetry={retry} />
        ) : result && summary ? (
            summary.nTracks === 0 ? (
              <EmptyState
                title={selectedDatasets.length === 0
                  ? 'No datasets selected.'
                  : `No enrichment found for "${pathway}".`}
                hint={selectedDatasets.length === 0
                  ? 'Change the study selection above, or choose All datasets.'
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
                    Open a study or population for the full pathway explorer. Info opens its study record in the data library.</p>
                </details>
                {visibleCategorized.length === 0 && (
                  <EmptyState title="No categories selected." hint="Change the study selection above, or choose All datasets."
                    action={narrowed ? <button type="button" className="btn" onClick={studyReset.run}>Reset study selection</button> : undefined} />
                )}
              </ReportResults>
            )
        ) : null}
      </div>
    </PageShell>
  );
}
