import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './tracker.css';
import { useTrackerData } from './useTrackerData';
import { DEFAULT_TRACKER_FILTERS, STATUS_KEYS, filterAndSort, statusOf, storedStatus } from './trackerLogic';
import type { TrackerFilterState, TrackerSort } from './trackerLogic';
import type { TrackerRow } from '../types';
import { TrackerSummary } from './TrackerSummary';
import { NEUTRAL_TRACKER_FILTERS, TrackerActiveFilters, TrackerFilters } from './TrackerFilters';
import { TrackerTable } from './TrackerTable';
import { TrackerBoard } from './TrackerBoard';
import { TrackerDetail } from './TrackerDetail';
import { AuthorValidationBadge } from '../common/AuthorValidation';
import { requireAuthorValidation } from '../data/authorValidation';
import { useUndo } from '../common/UndoNotice';
import { LoadFailed } from '../common/LoadFailed';
import '../common/siteChrome.css';
import { BrandLink } from '../common/BrandLink';

interface DatasetTrackerViewProps {
  onHome: () => void;
  onOpenInExplorer: (id: string) => void;
  initialSelectedAcc?: string | null;
  /**
   * Which candidate's dossier is open, reported back as it changes, so the
   * address names it: a copied link opens the same dossier, and Back closes
   * it. The same arrangement as the library's open record.
   */
  onSelectedAccChange?: (acc: string | null) => void;
}

// ── Remembered for the tab ───────────────────────────────────────────────────
// Opening a candidate in the explorer unmounts the tracker; coming back finds
// the filters, sort and layout as they were left. The open candidate is not
// kept: the URL names it.

const TRACKER_STATE_KEY = 'hx-tracker-state';

interface SavedTrackerState { f: TrackerFilterState; sort: TrackerSort; view: string }

function readTrackerState(): Partial<SavedTrackerState> {
  try {
    const raw = window.sessionStorage.getItem(TRACKER_STATE_KEY);
    if (!raw) return {};
    const saved = JSON.parse(raw) as Record<string, unknown> | null;
    if (!saved || typeof saved !== 'object') return {};
    const out: Partial<SavedTrackerState> = {};
    const f = saved.f as Record<string, unknown> | undefined;
    if (f && typeof f === 'object') {
      const next: TrackerFilterState = { ...DEFAULT_TRACKER_FILTERS };
      for (const key of Object.keys(DEFAULT_TRACKER_FILTERS) as Array<keyof TrackerFilterState>) {
        if (typeof f[key] === 'string') next[key] = f[key] as string;
      }
      out.f = next;
    }
    const sort = saved.sort as Record<string, unknown> | undefined;
    if (sort && typeof sort.key === 'string' && (sort.dir === 1 || sort.dir === -1)) out.sort = { key: sort.key, dir: sort.dir };
    if (saved.view === 'table' || saved.view === 'board') out.view = saved.view;
    return out;
  } catch {
    return {};
  }
}

function writeTrackerState(state: SavedTrackerState): void {
  try {
    window.sessionStorage.setItem(TRACKER_STATE_KEY, JSON.stringify(state));
  } catch {
    // Storage full or blocked: the tracker still works, it just forgets.
  }
}

// The layout alone outlives the tab (Table or Board is how a reader likes to
// read the list); the filters stay per tab.
const TRACKER_LAYOUT_KEY = 'hx-tracker-layout';

function readLayout(): string | null {
  try {
    const raw = window.localStorage.getItem(TRACKER_LAYOUT_KEY);
    return raw === 'table' || raw === 'board' ? raw : null;
  } catch {
    return null;
  }
}

function writeLayout(view: string): void {
  try {
    window.localStorage.setItem(TRACKER_LAYOUT_KEY, view);
  } catch {
    // Storage blocked: the layout is remembered for the tab only.
  }
}

// Full-screen, cross-dataset Dataset Tracker view (a sibling of the explorer and
// the gene report). Read-only on the published site; review state is editable only
// under the dev server (canEdit).
export function DatasetTrackerView({ onHome, onOpenInExplorer, initialSelectedAcc = null, onSelectedAccChange }: DatasetTrackerViewProps) {
  const { catalog, reviews, loading, error, save, canEdit, setStatus, setNote, retry } = useTrackerData();
  const [saved] = useState(readTrackerState);
  const [f, setF] = useState<TrackerFilterState>(saved.f ?? DEFAULT_TRACKER_FILTERS);
  const [sort, setSort] = useState<TrackerSort>(saved.sort ?? { key: 'feas', dir: 1 });
  const [view, setViewState] = useState<string>(() => saved.view ?? readLayout() ?? 'table');
  // The reader's own pick is remembered beyond the tab.
  const setView = useCallback<typeof setViewState>((next) => {
    setViewState((was) => {
      const value = typeof next === 'function' ? next(was) : next;
      writeLayout(value);
      return value;
    });
  }, []);
  const [selectedAcc, setSelectedAccState] = useState<string | null>(initialSelectedAcc);
  // Every open and close goes through here, so the address cannot miss one.
  const setSelectedAcc = useCallback((acc: string | null) => {
    setSelectedAccState(acc);
    onSelectedAccChange?.(acc);
  }, [onSelectedAccChange]);
  const [explorerRefOpen, setExplorerRefOpen] = useState(false);
  useEffect(() => { writeTrackerState({ f, sort, view }); }, [f, sort, view]);

  // "Clear filters" acts at once and offers Undo; the next filter change
  // withdraws the offer, since its snapshot would then overwrite that change.
  const undo = useUndo();
  const { offer: offerUndo, dismiss: dismissUndo, active: undoActive } = undo;
  const clearedTo = useRef<TrackerFilterState | null>(null);
  const clearFilters = useCallback(() => {
    const before = f;
    clearedTo.current = NEUTRAL_TRACKER_FILTERS;
    setF(NEUTRAL_TRACKER_FILTERS);
    offerUndo('Cleared filters', () => setF(before));
  }, [f, offerUndo]);
  useEffect(() => {
    if (undoActive && clearedTo.current && f !== clearedTo.current) {
      clearedTo.current = null;
      dismissUndo();
    }
  }, [f, undoActive, dismissUndo]);

  // The address changing (Back, Forward, a pasted link) opens or closes the
  // dossier. Not reported back: it came from there.
  useEffect(() => {
    setSelectedAccState(initialSelectedAcc);
  }, [initialSelectedAcc]);

  const rows = catalog?.rows || [];
  const explorer = catalog?.explorer || [];
  const shownStatus = (r: TrackerRow) => statusOf(reviews, r);

  const tags = useMemo(
    () => Array.from(new Set(rows.map((r) => r.searchTag || `pass${r.pass}`))).sort(),
    [rows],
  );

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: 0, inExplorer: 0, related: 0 };
    for (const k of STATUS_KEYS) c[k] = 0;
    for (const r of rows) {
      c.all++;
      c[statusOf(reviews, r)]++;
      if (r.integrated) c.inExplorer++;
      if (r.related) c.related++;
    }
    return c;
  }, [rows, reviews]);

  const drift = useMemo(
    () =>
      rows
        .filter((r) => storedStatus(reviews, r.acc) === 'added' && !r.integrated)
        .map((r) => r.acc),
    [rows, reviews],
  );

  const filtered = useMemo(() => filterAndSort(rows, reviews, f, sort), [rows, reviews, f, sort]);

  const selectedRow = selectedAcc ? rows.find((r) => r.acc === selectedAcc) : null;

  return (
    <div className="tracker-root">
      <header className="site-header">
        <div className="tk-top site-header-row">
          <BrandLink onHome={onHome} />
          <nav className="tk-crumb" aria-label="Breadcrumb">
            <button type="button" className="tk-crumb-home" onClick={onHome}>Home</button>
            <span>/</span>
            {/* The current page closes the trail, and is the view's heading: no
                larger title repeats it below. How many candidates there are is
                on the All chip and in the "shown" count, not a page. */}
            <h1>Dataset tracker</h1>
          </nav>
          {/* Only the dev server's editable mode is worth a badge: on the
              published site every page is read-only, so saying so tells nothing. */}
          {canEdit && <span className="tk-mode edit">dev · editable</span>}
        </div>
      </header>

      {/* The pane the list scrolls in on a desktop: named to the app's scroll
          memory, so Back returns to the row the reader left (common/viewScroll.ts). */}
      <main className="tk-body" data-view-scroller="">
        <div className="tk-wrap">
          {error ? (
            <div className="loading">
              <LoadFailed what="the candidate list" detail={error} onRetry={retry} variant="block" />
            </div>
          ) : loading ? (
            // Held back a beat, so a cached catalog never flashes the line.
            <div className="loading"><span className="motion-delayed">Loading candidates…</span></div>
          ) : (
            <>
              <TrackerSummary
                counts={counts}
                f={f}
                setF={setF}
                explorerTotal={explorer.length}
                explorerRefOpen={explorerRefOpen}
                setExplorerRefOpen={setExplorerRefOpen}
              />
              <p className="sub2 tk-intro">
                Tracker status records integration progress. The three verification icons on each row are
                Pipeline QC, Experimental design and Author concordance; hover or select one for its checks.
                Source checks alone do not verify author results.
                {' '}<a href="#/verification">Read the verification process and badge definitions</a>.
              </p>

              {explorerRefOpen && (
                <div className="explorer-ref motion-reveal">
                  <div className="erhead">
                    Datasets in HypoExplorer
                  </div>
                  <div className="ergrid">
                    {explorer.map((d) => (
                      <div className="ercard" key={d.id}>
                        <div className="erid">
                          {d.id}
                          {d.geo ? <span className="eracc">{d.geo}</span> : null}
                        </div>
                        <div className="ername">{d.name}</div>
                        <div className="ermeta">
                          {d.organism} · {d.modality}
                        </div>
                        <div className="erkeys">
                          {(d.accessions?.length ? d.accessions : [d.doi].filter(Boolean)).join(
                            ' · ',
                          ) || '–'}
                        </div>
                        <AuthorValidationBadge record={requireAuthorValidation(d.id)} compact />
                        <button
                          type="button"
                          className="er-open"
                          onClick={() => onOpenInExplorer(d.id)}
                        >
                          Open in explorer →
                        </button>
                      </div>
                    ))}
                  </div>
                  <div className="sub2" style={{ marginTop: 8 }}>
                    {counts.inExplorer === 0
                      ? `None of the ${rows.length} candidates below matches an explorer dataset by accession or BioProject.`
                      : `${counts.inExplorer} candidates below are already in the explorer. Use the "In explorer" filter to see them.`}
                    {counts.related > 0
                      ? ` ${counts.related} share a publication with an explorer dataset. The "same paper" label marks these as likely different series.`
                      : ''}
                  </div>
                </div>
              )}

              <TrackerFilters
                f={f}
                setF={setF}
                tags={tags}
                view={view}
                setView={setView}
                canEdit={canEdit}
                save={save}
              />

              {canEdit && drift.length > 0 && (
                <button
                  type="button"
                  className="driftbar"
                  onClick={() => setF({ ...f, status: 'added', integ: 'no' })}
                  title="Show datasets marked Added that are missing from the explorer"
                >
                  {drift.length} datasets marked &quot;Added&quot; are missing from HypoExplorer.
                  Finish integrating them or update their status.
                </button>
              )}

              <TrackerActiveFilters f={f} setF={setF} tags={tags} shown={filtered.length} total={rows.length}
                onClearFilters={clearFilters} undoNotice={undo.notice} />

              {view === 'table' ? (
                <TrackerTable
                  rows={filtered}
                  statusOf={shownStatus}
                  storedStatusOf={(r) => storedStatus(reviews, r.acc)}
                  sort={sort}
                  setSort={setSort}
                  selectedAcc={selectedAcc}
                  onSelect={setSelectedAcc}
                  canEdit={canEdit}
                  onSetStatus={setStatus}
                  onClearFilters={clearFilters}
                />
              ) : (
                <TrackerBoard
                  rows={filtered}
                  statusOf={shownStatus}
                  onSelect={setSelectedAcc}
                  canEdit={canEdit}
                  onSetStatus={setStatus}
                />
              )}
            </>
          )}
        </div>
      </main>

      {selectedRow && (
        <TrackerDetail
          row={selectedRow}
          entry={reviews[selectedRow.acc] || {}}
          status={shownStatus(selectedRow)}
          canEdit={canEdit}
          onSetStatus={setStatus}
          onSetNote={setNote}
          onOpenInExplorer={onOpenInExplorer}
          onClose={() => setSelectedAcc(null)}
        />
      )}
    </div>
  );
}
