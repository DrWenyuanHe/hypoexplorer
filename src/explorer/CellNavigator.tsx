import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { LoadFailed } from '../common/LoadFailed';
import { ResponsiveSidebar } from '../common/ResponsiveSidebar';
import { useCompactLayout } from '../common/useCompactLayout';
import { trackColor } from '../data/datasetMeta';
import { getCellSubname } from '../utils/format';
import { isLowPower, LOW_POWER_EXPLANATION } from '../utils/qcFlags';
import { groupByType } from '../utils/popGroups';
import { FONT_MONO } from '../styles/constants';
import type { Dataset, DatasetMeta } from '../types';

// The explorer's left sidebar: the track navigator. Owns how a dataset's tracks
// are grouped into categories, how the search query narrows them, and how one is
// selected — the whole "which track am I looking at" surface.
//
// Extracted from App, where the grouping/filter/count derivations sat ~230 lines
// away from the markup that consumed them, and the only way to test that a
// search matched on marker gene (not just track id) was to mount the entire
// application and type into the sidebar.

/**
 * Does a track match the sidebar's search query?
 *
 * Search deliberately spans three fields — the track id, its marker-gene label
 * and its category — because users arrive with any of the three ("e9", "POMC",
 * "GABAergic"). Exported for its own tests.
 */
export function matchesCellQuery(
  meta: DatasetMeta | null | undefined,
  id: string,
  query: string,
): boolean {
  if (!query) return true;
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const label = (meta?.labels?.[id] || '').toLowerCase();
  const type = (meta?.types?.[id] || '').toLowerCase();
  return id.toLowerCase().includes(q) || label.includes(q) || type.includes(q);
}

/**
 * Bring the active row into the list's view. Only the list scrolls, never the
 * page around it; in a window too short for that the dialog holding the list
 * scrolls instead (common/modal.css). `center` puts the row mid-list (a list
 * that has just opened); otherwise the list moves just far enough to show it.
 */
function revealActiveRow(list: HTMLElement, center = false): void {
  const row = list.querySelector<HTMLElement>('[aria-current="page"]');
  if (!row) return;
  const box = list.scrollHeight > list.clientHeight ? list : list.closest('dialog') ?? list;
  const r = row.getBoundingClientRect();
  const c = box.getBoundingClientRect();
  if (c.height === 0) return;
  if (center) {
    if (r.top < c.top || r.bottom > c.bottom) box.scrollTop += (r.top + r.height / 2) - (c.top + c.height / 2);
  } else if (r.top < c.top) box.scrollTop -= c.top - r.top;
  else if (r.bottom > c.bottom) box.scrollTop += r.bottom - c.bottom;
}

/**
 * The row an arrow key, Home or End moves to from row `at` of `count`,
 * wrapping at the ends as the app's tab bars and menus do. Null for any other key.
 */
export function nextRow(key: string, at: number, count: number): number | null {
  switch (key) {
    case 'ArrowDown': return (at + 1) % count;
    case 'ArrowUp': return (at - 1 + count) % count;
    case 'Home': return 0;
    case 'End': return count - 1;
    default: return null;
  }
}

/** Track counts the loaded metadata reported this session, by dataset id. */
const seenTrackCounts = new Map<string, number>();

/**
 * Whether a study is expected to have several tracks, asked before its
 * metadata has loaded. A count seen earlier in the session answers exactly.
 * Otherwise the registry does: the standard bulk shape (`defineBulkStudy`)
 * has one track and calls it a "track", while an atlas or a sorted-population
 * study names its tracks otherwise or declares a pair to compare. Only the
 * layout held while the metadata loads depends on this; the loaded list
 * always decides what is drawn.
 */
export function expectsSeveralTracks(
  dataset: Pick<Dataset, 'id' | 'trackNoun' | 'defaultCompareTracks'>,
): boolean {
  const seen = seenTrackCounts.get(dataset.id);
  if (seen != null) return seen > 1;
  return (dataset.defaultCompareTracks?.length ?? 0) >= 2 || (dataset.trackNoun ?? 'track') !== 'track';
}

/**
 * The dataset's track noun in the forms the navigator needs: "population" /
 * "populations" / "Populations". A dataset that declares none says "track".
 */
export function trackNouns(dataset: Pick<Dataset, 'trackNoun'>): { singular: string; plural: string; heading: string } {
  const singular = dataset.trackNoun || 'track';
  const plural = `${singular}s`;
  return { singular, plural, heading: plural.charAt(0).toUpperCase() + plural.slice(1) };
}

interface CellNavigatorProps {
  /** The active dataset — supplies the sidebar's category order + default track. */
  dataset: Dataset;
  /** The active dataset's metadata (labels, types, colors, qcFlags). */
  meta: DatasetMeta | null;
  /** The metadata did not arrive: the list says so and offers `onRetry`, instead of waiting. */
  failed?: boolean;
  onRetry?: () => void;
  /** Track ids to list, in the dataset's own order. */
  populations: string[];
  /** The selected track id, or 'compare' in Compare mode. */
  activeTrackId: string;
  /** Whether the Compare pseudo-track is selected. */
  isCompare: boolean;
  /** In Compare: the tracks being compared, which the list marks. */
  comparedTracks?: readonly string[];
  /** The current search query (owned by the shell, so it survives a re-render). */
  search: string;
  onSearchChange: (next: string) => void;
  /** Select a track — or 'compare' to enter Compare mode. */
  onSelectTrack: (trackId: string) => void;
  /** Leave Compare for the track and tab it was entered from. */
  onLeaveCompare: () => void;
}

export function CellNavigator({
  dataset, meta, failed = false, onRetry, populations, activeTrackId, isCompare, comparedTracks, search, onSearchChange, onSelectTrack, onLeaveCompare,
}: CellNavigatorProps) {
  const compared = useMemo(() => new Set(isCompare ? comparedTracks ?? [] : []), [isCompare, comparedTracks]);
  const compact = useCompactLayout();
  // Group tracks by category. Headers are skipped when every track shares a
  // single category (e.g. a whole-tissue bulk dataset).
  const popGroups = useMemo(
    () => groupByType(populations, {
      types: meta?.types,
      categoryOrder: dataset.trackCategoryOrder,
    }),
    [populations, meta, dataset],
  );
  const singleCategory = Object.keys(popGroups).length <= 1;

  // Filtered groups, preserving the category order.
  const filteredGroups = useMemo(() => {
    const q = search.trim();
    const out: Record<string, string[]> = {};
    for (const [type, ids] of Object.entries(popGroups)) {
      out[type] = q ? ids.filter((id) => matchesCellQuery(meta, id, q)) : ids;
    }
    return out;
  }, [popGroups, search, meta]);

  const totalMatches = useMemo(
    () => Object.values(filteredGroups).reduce((n, arr) => n + arr.length, 0),
    [filteredGroups],
  );

  // The navigator speaks the dataset's own noun: a bulk study's tracks are
  // tissues, not cells.
  const { singular, plural, heading } = trackNouns(dataset);

  // Clearing the search removes its × from under the focus: focus goes back
  // to the field it cleared, not to the page.
  const searchRef = useRef<HTMLInputElement>(null);
  const clearSearch = () => { onSearchChange(''); searchRef.current?.focus(); };

  // The active track is kept in view in the list (a link can land on the
  // 55th of 60). Only the list scrolls, never the page around it.
  const listRef = useRef<HTMLDivElement | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new active track, or the list arriving, is the trigger
  useEffect(() => {
    if (listRef.current) revealActiveRow(listRef.current);
  }, [activeTrackId, meta]);
  // On a phone the list lives in a sheet that mounts each time it opens, long
  // after the effect above last ran: the list finds its active row as it
  // mounts. A frame later, because the sheet's dialog is not shown (and has no
  // size to measure) until its own mount has finished.
  const frame = useRef(0);
  const setList = useCallback((el: HTMLDivElement | null) => {
    listRef.current = el;
    cancelAnimationFrame(frame.current);
    if (el) frame.current = requestAnimationFrame(() => { if (el.isConnected) revealActiveRow(el, true); });
  }, []);

  // One Tab stop for the whole list (a roving tabindex, as in common/tabList.ts):
  // the current track, or the first row where a filter hides it or Compare has
  // none. The arrow keys, Home and End move between rows; Enter or Space opens
  // one. While focus is in the list the stop follows it, so Tab and Shift+Tab
  // both leave from there; it goes back to the current track once focus is out.
  const rows = useMemo(() => Object.values(filteredGroups).flat(), [filteredGroups]);
  const [focusedRow, setFocusedRow] = useState<string | null>(null);
  const tabStop = [focusedRow, isCompare ? null : activeTrackId].find((id) => id != null && rows.includes(id)) ?? rows[0];
  const onRowKeyDown = (e: KeyboardEvent<HTMLButtonElement>, id: string) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const next = nextRow(e.key, rows.indexOf(id), rows.length);
    if (next == null) return;
    e.preventDefault();
    listRef.current?.querySelectorAll<HTMLElement>('.cell-nav-row')[next]?.focus();
  };

  // Remember what the loaded list said, so a return to this study is exact.
  const loadedCount = meta ? populations.length : null;
  useEffect(() => {
    if (loadedCount != null) seenTrackCounts.set(dataset.id, loadedCount);
  }, [dataset.id, loadedCount]);

  // A dataset with one track has nothing to navigate, filter or compare: no
  // rail, no phone selector, and the main column takes the width. The loaded
  // track list decides. Until it loads, the registry's expectation holds the
  // layout: all but a handful of studies have one track, and drawing a rail
  // for each of them only to take it away moved the whole page sideways.
  const oneTrack = meta ? populations.length === 1 : !expectsSeveralTracks(dataset);
  if (oneTrack && !isCompare) return null;

  // Whether Compare can be offered: the loaded track list says so, or, before
  // it has loaded, the registry already names a pair to compare.
  const canCompare = populations.length >= 2 || (!meta && (dataset.defaultCompareTracks?.length ?? 0) >= 2);
  const awaitingTracks = !meta;

  return (
    // In Compare on a phone the Compare tab has its own "Populations" picker
    // (which ones are compared), so this sheet's trigger is named for what it
    // does there: change the view.
    <ResponsiveSidebar label={compact && isCompare ? 'View' : heading} summary={isCompare ? `Compare ${plural}` : activeTrackId}>
      {(close) => {
        const select = (id: string) => { onSelectTrack(id); close(); };
        return <>
      {/* Compare toggle at top — primary sidebar action. The slot is there
          from the first frame (the action waits, disabled, for the track list),
          so the list under it never moves down when the metadata lands. */}
      <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--border)', background: 'var(--bg-panel)' }}>
        {isCompare ? (
          <button type="button" className="cell-nav-action cell-nav-action--quiet" onClick={() => { onLeaveCompare(); close(); }}
            style={{
              width: '100%', padding: '8px 12px',
              color: 'var(--text-primary)', border: '1px solid var(--border-dark)',
              borderRadius: 7, fontSize: 12, fontWeight: 600, cursor: 'pointer',
              fontFamily: 'inherit',
            }}>
            ← Back to single {singular}
          </button>
        ) : canCompare || awaitingTracks ? (
          // Compare only makes sense across ≥2 tracks; single-track datasets
          // (bulk whole-tissue) don't offer it. Until the track list says
          // which this is, the action holds its place unseen, so the list
          // below does not move when it is drawn.
          <button type="button" className="cell-nav-action cell-nav-action--primary" onClick={() => select('compare')}
            disabled={!canCompare} aria-hidden={!canCompare || undefined}
            style={{
              width: '100%', padding: '8px 12px',
              color: '#fff', border: 'none', borderRadius: 7,
              fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
              boxShadow: '0 2px 6px rgba(242, 142, 43, 0.3)',
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8,
              visibility: canCompare ? undefined : 'hidden',
            }}>
            <svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
              <path d="M8 3v18M16 3v18M3 8h5M3 16h5M16 8h5M16 16h5"/>
            </svg>
            Compare {plural}
          </button>
        ) : null}
      </div>

      <div style={{ padding: '10px 12px 8px', borderBottom: '1px solid var(--border)' }}>
        <div style={{
          display: 'flex', alignItems: 'baseline', justifyContent: 'space-between',
          fontSize: 10, fontWeight: 700, letterSpacing: '0.12em', textTransform: 'uppercase',
          color: 'var(--text-muted)', marginBottom: 6, padding: '0 2px',
        }}>
          <span>{heading}</span>
          <span style={{ fontFamily: FONT_MONO, fontWeight: 500, letterSpacing: 0 }}>
            {/* "–" while the list is unknown: a 0 would claim an empty study. */}
            {!meta ? '–' : search ? `${totalMatches}/${populations.length}` : populations.length}
          </span>
        </div>
        <div style={{ position: 'relative' }}>
          {/* The placeholder says what the box does in the study's own noun;
              the three fields it matches are its accessible name and its hint. */}
          <input
            ref={searchRef}
            type="text"
            className="input"
            aria-label={`Filter ${plural} by id, marker gene, or type`}
            title="Matches the id, the marker gene or the type"
            placeholder={`Filter ${plural}…`}
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            style={{ padding: '6px 26px 6px 10px', fontSize: 12, borderRadius: 6 }}
          />
          {search && (
            <button type="button" className="icon-x" onClick={clearSearch} title="Clear search" aria-label={`Clear ${singular} search`}
              style={{
                position: 'absolute', right: 4, top: '50%', translate: '0 -50%',
                width: 20, height: 20, fontSize: 14,
              }}>
              ×
            </button>
          )}
        </div>
      </div>

      {/* biome-ignore lint/a11y/noStaticElementInteractions: a toolbar whenever it holds rows; it only observes focus leaving them */}
      <div ref={setList}
        {...(totalMatches > 0 ? { role: 'toolbar', 'aria-orientation': 'vertical' as const, 'aria-label': heading } : {})}
        onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setFocusedRow(null); }}
        // A row reached with the arrow keys keeps its neighbour (or its group's name) in view.
        style={{ flex: 1, overflowY: 'auto', minHeight: 0, scrollPaddingBlock: 32 }}>
        {!meta && failed ? (
          <div style={{ padding: '4px 14px' }}><LoadFailed variant="block" what={`the ${plural}`} onRetry={onRetry} /></div>
        ) : !meta && populations.length === 0 ? (
          // Still on its way: said after the usual beat, never as "no match".
          <div role="status" className="motion-delayed" style={{ padding: '16px 14px', fontSize: 12, color: 'var(--text-muted)' }}>
            Loading {plural}…
          </div>
        ) : totalMatches === 0 ? (
          search ? (
            <div style={{ padding: '16px 14px', fontSize: 12, color: 'var(--text-muted)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              <span>No {plural} match &ldquo;{search}&rdquo;.</span>
              <button type="button" className="inline-action" onClick={clearSearch}>Clear search</button>
            </div>
          ) : null
        ) : (
          Object.entries(filteredGroups).map(([type, ids]) => {
            if (!ids.length) return null;
            const totalInGroup = popGroups[type].length;
            return (
              <div key={type} style={{ padding: '8px 0 4px' }}>
                {!singleCategory && (
                  <div style={{
                    padding: '4px 14px',
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    fontSize: 10, fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase',
                    color: 'var(--text-muted)',
                  }}>
                    <span>{type}</span>
                    <span style={{ fontFamily: FONT_MONO, fontWeight: 500, letterSpacing: 0 }}>
                      {search && ids.length !== totalInGroup ? `${ids.length}/${totalInGroup}` : totalInGroup}
                    </span>
                  </div>
                )}
                {ids.map((id) => {
                  const active = !isCompare && activeTrackId === id;
                  // Warn only on genuinely under-powered tracks (a group with
                  // n<3) — single-sourced via isLowPower, matching the QC KPI
                  // and PopWarningBadge. Balanced bulk designs (7v8, 3v4) are normal.
                  const is2v3 = isLowPower(meta?.qcFlags?.[id]);
                  const subname = getCellSubname(id, meta?.labels);
                  const inComparison = compared.has(id);
                  return (
                    <button key={id} type="button" onClick={() => select(id)}
                      tabIndex={id === tabStop ? 0 : -1}
                      onFocus={() => setFocusedRow(id)}
                      onKeyDown={(e) => onRowKeyDown(e, id)}
                      title={(meta?.labels?.[id] || id)
                        + (inComparison ? ' · in the comparison' : '')
                        + (is2v3 ? ` · ${LOW_POWER_EXPLANATION}` : '')}
                      aria-current={active ? 'page' : undefined}
                      className={active ? 'cell-nav-row' : 'cell-nav-row hover-row'}
                      style={{
                        display: 'flex', alignItems: 'center', gap: 8,
                        // Every row carries the 3px left edge (transparent
                        // unless active), so one padding keeps the dot and id
                        // in the same column whether the row is active or not.
                        width: '100%', padding: '5px 14px 5px 11px',
                        background: active ? 'var(--row-selected)' : undefined,
                        border: 'none', borderLeft: active ? '3px solid var(--color-selected)' : '3px solid transparent',
                        cursor: 'pointer', textAlign: 'left',
                        color: active ? 'var(--text-primary)' : 'var(--text-mono)',
                        fontWeight: active ? 500 : 400,
                        fontFamily: 'inherit', fontSize: 12,
                      }}>
                      <span style={{ width: 8, height: 8, borderRadius: '50%', background: trackColor(meta, id), flexShrink: 0 }} />
                      <span style={{ fontFamily: FONT_MONO, minWidth: 34 }}>{id}</span>
                      <span style={{
                        color: active ? 'var(--text-mono)' : 'var(--text-muted)',
                        fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                        flex: 1, minWidth: 0,
                      }}>
                        {subname}
                      </span>
                      {/* In Compare a press on a row leaves for that track, so
                          the rows only SAY which ones are being compared: a
                          quiet check, and the words for a screen reader. */}
                      {inComparison && (
                        <>
                          <span className="cell-nav-compared" aria-hidden="true">✓</span>
                          <span className="visually-hidden">, in the comparison</span>
                        </>
                      )}
                      {is2v3 && (
                        <svg width={11} height={11} viewBox="0 0 24 24" fill="none" stroke="#D97706"
                          strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"
                          style={{ flexShrink: 0 }}>
                          <title>{LOW_POWER_EXPLANATION}</title>
                          <path d="M12 3 L22 20 L2 20 Z" />
                          <line x1="12" y1="10" x2="12" y2="14" />
                          <circle cx="12" cy="17" r="0.6" fill="#D97706" stroke="none" />
                        </svg>
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })
        )}
      </div>

      </>; }}
    </ResponsiveSidebar>
  );
}
