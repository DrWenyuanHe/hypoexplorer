// The dataset library: the corpus as a place you can browse.
//
// Replaces the explorer topbar's 42-option <select>, which asked the user to
// pick a study from a list of names with no replicate counts, no design, no
// region, and no way to narrow. Every card here leads with the thing that
// decides whether a study is worth opening — its arms and their N — and the
// facets are the biology (region, what was perturbed, how the library was
// prepared) rather than the file layout.
//
// SELECTION IS NOT COMMITMENT
// ---------------------------
// Clicking a study opens its record page (StudyRecord) and touches nothing else.
// Only "Open in explorer" navigates, because entering a dataset eagerly loads a
// track bundle and resets the explorer's per-track state — that is a real cost
// and it must be the user's explicit act, not a side effect of looking.
//
// CONTROLS ANSWER FIRST, THE LIST FOLLOWS
// ---------------------------------------
// The list is every study in the corpus, and drawing it is the slow part of
// any change here. So the controls keep their own state (the text in the
// search field, the pressed layout, a ticked filter) and the list is drawn
// from a DEFERRED copy of it (useDeferredValue): a keystroke paints at once
// and the rows catch up, instead of each key waiting on 162 rows. Rows and
// cards are memoised, so adding one study to the compare set redraws one row.

import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { PageShell } from '../common/PageShell';
import { AuthorValidationBadge, AuthorEvidenceLabel, authorEvidenceText } from '../common/AuthorValidation';
import { ArmLine, ArmPills } from '../common/StudyMetadata';
import { armSizesText, sampleOrigin } from '../common/studyWording';
import { ResultBars, ResultBarsPending, ResultScaleLegend, discoveryScaleMax } from './ResultBars';
import { loadDatasetCatalog, registryCards, type CatalogState, type DatasetCard } from '../data/datasetCatalog';
import { peekGlobalBundle } from '../data/bundleSource';
import { MANIFEST_GLOBAL } from '../data/queryWire';
import type { DatasetCategory } from '../data/datasetCategories';
import { COLOR_WARNING_TEXT, FONT_MONO } from '../styles/constants';
import { DEFAULT_FDR_CUTOFF } from '../statistics/policy';
import { CompareSetButton } from '../compareset/CompareSetButton';
import { CompareSetToggle } from '../compareset/CompareSetToggle';
import {
  COMPARE_SET_MAX, compareSetKey, toggleItem, useCompareSet, type CompareSetAddResult, type CompareSetItem,
} from '../compareset/compareSetStore';
import type { Dataset } from '../types';
import {
  EMPTY_FILTERS, SORT_LABELS, filterCards, groupByCategory, needsMeasuredCounts, sortCards,
  type FacetKey, type LibraryFilters, type LibrarySort,
} from './libraryFilters';
import { LibraryToolbar, viewNamesCategories } from './LibraryToolbar';
import { exportLibraryCsv } from './libraryExport';
import { useExportAction } from '../utils/exportAction';
import { useUndo } from '../common/UndoNotice';
import { LoadFailed } from '../common/LoadFailed';
import { StudyRecord, type StudyRecordTab } from './StudyRecord';

/** Phone width, the `src/styles/responsive.css` touch-layout breakpoint. */
const PHONE_QUERY = '(max-width: 600px)';

type LibraryView = 'cards' | 'table';

// ── Remembered for the tab ───────────────────────────────────────────────────
//
// Opening a study in the explorer unmounts the library; coming back must find
// the search, facets, sort and layout as they were left, and a record on the
// tab it was on with its volcano as it was. Kept for the browser tab
// (sessionStorage), not forever: a new visit starts from the whole corpus.
// The category facet and the open record are NOT kept here — the URL names
// them, and a second source of truth for the same state would disagree with it.

const LIBRARY_STATE_KEY = 'hx-library-state';

interface SavedLibraryState {
  filters: Omit<LibraryFilters, 'category'>;
  sort: LibrarySort;
  view: LibraryView;
  /** The reader asked to see a record's volcano. */
  volcano: boolean;
  /** The record last shown and the tab it was on: a return to THAT record
   *  (Back from the explorer) finds its tab; any other record starts on its overview. */
  record: { id: string; tab: StudyRecordTab } | null;
}

const strings = (v: unknown): string[] | undefined =>
  (Array.isArray(v) && v.every((x) => typeof x === 'string') ? v : undefined);

/** The saved state, each field checked; anything malformed is dropped, not trusted. */
function readLibraryState(): Partial<SavedLibraryState> {
  try {
    const raw = window.sessionStorage.getItem(LIBRARY_STATE_KEY);
    if (!raw) return {};
    const saved = JSON.parse(raw) as Record<string, unknown> | null;
    if (!saved || typeof saved !== 'object') return {};
    const out: Partial<SavedLibraryState> = {};
    const f = saved.filters as Record<string, unknown> | undefined;
    if (f && typeof f === 'object') {
      const filters: Omit<LibraryFilters, 'category'> = { ...EMPTY_FILTERS };
      delete (filters as Partial<LibraryFilters>).category;
      if (typeof f.q === 'string') filters.q = f.q;
      if (typeof f.minN === 'number' && Number.isFinite(f.minN)) filters.minN = f.minN;
      for (const key of ['validation', 'pipelineQc', 'experimentalDesign', 'authorConcordance', 'availability', 'region', 'perturbation', 'preparation'] as const) {
        const list = strings(f[key]);
        if (list) filters[key] = list;
      }
      out.filters = filters;
    }
    if (typeof saved.sort === 'string' && Object.keys(SORT_LABELS).includes(saved.sort)) out.sort = saved.sort as LibrarySort;
    if (saved.view === 'cards' || saved.view === 'table') out.view = saved.view;
    if (typeof saved.volcano === 'boolean') out.volcano = saved.volcano;
    const record = saved.record as Record<string, unknown> | null | undefined;
    if (record && typeof record.id === 'string' && (record.tab === 'overview' || record.tab === 'verification')) {
      out.record = { id: record.id, tab: record.tab };
    }
    return out;
  } catch {
    return {};
  }
}

function writeLibraryState(state: SavedLibraryState): void {
  try {
    window.sessionStorage.setItem(LIBRARY_STATE_KEY, JSON.stringify(state));
  } catch {
    // Storage full or blocked: the library still works, it just forgets.
  }
}

// The layout alone outlives the tab: Table or Cards is how a reader likes to
// read a list, not something about one visit. The filters stay per tab.
const LIBRARY_LAYOUT_KEY = 'hx-library-layout';

function readLayout(): LibraryView | null {
  try {
    const raw = window.localStorage.getItem(LIBRARY_LAYOUT_KEY);
    return raw === 'cards' || raw === 'table' ? raw : null;
  } catch {
    return null;
  }
}

function writeLayout(view: LibraryView): void {
  try {
    window.localStorage.setItem(LIBRARY_LAYOUT_KEY, view);
  } catch {
    // Storage blocked: the layout is remembered for the tab only.
  }
}

/**
 * A category list flattened to one string, for comparing lists by value.
 *
 * NOT joined with a comma. 'Leptin, insulin & energy signaling' contains one,
 * so a comma-joined key cannot be split back into the list it came from — it
 * yields 'Leptin' and ' insulin & energy signaling' as separate categories,
 * neither of which matches anything. (appLinks hits the same name and escapes
 * its way around it; here there is no encoding step, so the separator itself has
 * to be one no category name can contain.)
 */
const scopeKey = (categories: readonly string[] | null | undefined) => (categories ?? []).join('\u0000');
const fromScopeKey = (key: string) => (key ? key.split('\u0000') : []);


/** What "add this study" means here: the study at its default track. */
const defaultItem = (d: Dataset): CompareSetItem => ({ datasetId: d.id, trackId: d.defaultTrack });

const eyebrow = {
  fontSize: 10, fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase' as const,
  color: 'var(--text-muted)',
};


interface DatasetLibraryProps {
  onHome: () => void;
  /** Commit: open this dataset in the explorer at its default track. */
  onOpenInExplorer: (datasetId: string) => void;
  onOpenTracker?: (acc: string) => void;
  /**
   * The header indicator's "Compare N →": open the compare-set view on the
   * set's columns. Adding TO the set is the library's own affair — it is as
   * cheap as selecting, and touches nothing (see the header comment).
   */
  onCompareSet: (items: readonly CompareSetItem[]) => void;
  /** Open with one study's record already showing (a `#/library/<id>` link). */
  initialSelectedId?: string | null;
  /**
   * Which record is showing, reported back as it changes.
   *
   * The selection stays local state — it is the library's own affair — but the
   * URL names it, so it has to be observable. Without this, arriving on
   * `#/library/<id>` and then clicking a different study would leave the address
   * bar pointing at the study you are no longer looking at: a link that is
   * wrong is worse than a link that is vague.
   */
  onSelectedIdChange?: (datasetId: string | null) => void;
  /** Open with the rail already narrowed (a `#/library/in/<cats>` link). */
  initialCategories?: readonly DatasetCategory[] | null;
  /**
   * Which categories are ticked, reported back as they change.
   *
   * Only this facet is reported, because only this one is in the URL — see
   * libraryHref. Arriving scoped and then unticking has to shorten the address
   * bar, or the link would keep claiming a narrowing that is no longer on
   * screen; the same reason `onSelectedIdChange` exists.
   */
  onCategoriesChange?: (categories: DatasetCategory[]) => void;
}

export function DatasetLibrary({
  onHome, onOpenInExplorer, onOpenTracker, onCompareSet, initialSelectedId = null, onSelectedIdChange,
  initialCategories = null, onCategoriesChange,
}: DatasetLibraryProps) {
  // Seeded from the registry so the library is usable on the first frame; the
  // catalog then upgrades the cards in place with the measured numbers.
  const [cards, setCards] = useState<DatasetCard[]>(registryCards);
  const [state, setState] = useState<CatalogState>('loading');
  // The measured numbers have not arrived: their cells hold their place, and
  // nothing that depends on them (a count, an empty list) is claimed yet.
  const pending = state === 'loading';
  // `registry-only` has two causes, and they call for different words: the
  // counts file never arrived (a dropped connection, which Try again can mend),
  // or it arrived and belongs to another data version (which it cannot).
  const [countsFailed, setCountsFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retryCounts = useCallback(() => { setRetrying(true); setAttempt((n) => n + 1); }, []);
  // Read once, on mount; see "Remembered for the tab" above.
  const [saved] = useState(readLibraryState);
  const [filters, setFilters] = useState<LibraryFilters>(() => {
    const base = saved.filters ? { ...EMPTY_FILTERS, ...saved.filters } : EMPTY_FILTERS;
    return initialCategories?.length ? { ...base, category: [...initialCategories] } : base;
  });
  const [sort, setSort] = useState<LibrarySort>(saved.sort ?? 'category');
  // Table first, as in a record view: 161 rows scan faster down a column than
  // across a grid of cards. Cards stay one click away for the result bars.
  // A phone starts on cards: its viewport shows only the table's truncated
  // study column, while a card keeps the full name, design and findings.
  const [view, setView] = useState<LibraryView>(
    () => saved.view ?? readLayout() ?? (window.matchMedia?.(PHONE_QUERY).matches ? 'cards' : 'table'),
  );
  // The reader's own pick is remembered beyond the tab; a default is not.
  const pickView = useCallback((next: LibraryView) => { setView(next); writeLayout(next); }, []);

  // The list is drawn from these, a beat behind the controls (see the header).
  const listFilters = useDeferredValue(filters);
  const listSort = useDeferredValue(sort);
  const listView = useDeferredValue(view);
  const listBehind = listFilters !== filters || listSort !== sort || listView !== view;

  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId);
  // Whether the reader has asked to see a record's volcano. Off until they do,
  // so opening a record downloads nothing; once on, records they step to draw
  // theirs too, and it is still on when they come back to the library.
  const [volcanoWanted, setVolcanoWanted] = useState(saved.volcano ?? false);
  const wantVolcano = useCallback(() => setVolcanoWanted(true), []);
  // ...and the press that takes it back: hidden again, nothing more downloads.
  const unwantVolcano = useCallback(() => setVolcanoWanted(false), []);
  // The open record's tab. Kept while stepping Previous / Next and across a
  // trip to the explorer and Back; a record opened from the list starts on
  // its overview.
  const [recordTab, setRecordTab] = useState<StudyRecordTab>(
    () => (saved.record && saved.record.id === initialSelectedId ? saved.record.tab : 'overview'),
  );
  // The record the saved tab belongs to: the one showing, else the last one shown.
  const tabOwner = useRef<string | null>(saved.record?.id ?? null);
  if (selectedId) tabOwner.current = selectedId;

  useEffect(() => {
    const { category: _urlOwned, ...rest } = filters;
    const owner = selectedId ?? tabOwner.current;
    writeLibraryState({
      filters: rest, sort, view, volcano: volcanoWanted,
      record: owner ? { id: owner, tab: recordTab } : null,
    });
  }, [filters, sort, view, volcanoWanted, recordTab, selectedId]);

  // The compare set, subscribed ONCE for the whole grid. The library renders
  // every card (the mount is already O(corpus) — see TODOS), so each card is
  // handed a boolean rather than a subscription of its own. A study joins the
  // set at its default track; the explorer topbar is where a specific
  // population is picked.
  const compareSet = useCompareSet();
  const inCompareSet = useMemo(() => new Set(compareSet.map(compareSetKey)), [compareSet]);
  const isInSet = useCallback((d: Dataset) => inCompareSet.has(compareSetKey(defaultItem(d))), [inCompareSet]);
  const toggleCompare = useCallback((d: Dataset) => toggleItem(defaultItem(d)), []);
  const setFull = compareSet.length >= COMPARE_SET_MAX;

  // Every selection goes through here so the URL cannot miss one — the three
  // call sites (table row, card, record back and step) are easy to grow a fourth of.
  const resultsRef = useRef<HTMLDivElement>(null);
  // Both offsets: the pane scrolls the table, and on a narrow window the page
  // around it scrolls too (and is all that scrolls the cards there).
  const savedScroll = useRef({ pane: 0, page: 0 });
  const selectStudy = useCallback((id: string | null) => {
    // Read the list's offset while it is still laid out; once the record shows,
    // the list is display:none and reports 0.
    if (id && resultsRef.current && resultsRef.current.offsetParent !== null) {
      savedScroll.current = { pane: resultsRef.current.scrollTop, page: window.scrollY };
    }
    setSelectedId(id);
    onSelectedIdChange?.(id);
  }, [onSelectedIdChange]);
  /** A study opened from the list: its record starts on the overview. */
  const openStudy = useCallback((id: string) => {
    setRecordTab('overview');
    selectStudy(id);
  }, [selectStudy]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt is the trigger; a retry reads the counts file again (a failed load is never cached)
  useEffect(() => {
    let alive = true;
    let settle: ReturnType<typeof setTimeout> | undefined;
    loadDatasetCatalog().then((catalog) => {
      if (!alive) return;
      // The numbers fade into the places held for them (responsive.css
      // .library-results[data-arriving]). Marked on the element, not in
      // state: a second render of every row only to end a fade would cost more
      // than the fade explains.
      const results = resultsRef.current;
      if (results) {
        results.setAttribute('data-arriving', '');
        settle = setTimeout(() => results.removeAttribute('data-arriving'), 600);
      }
      setCards(catalog.cards);
      setState(catalog.state);
      // A file that arrived has set its global, whatever was then wrong with it.
      setCountsFailed(catalog.state === 'registry-only' && peekGlobalBundle(MANIFEST_GLOBAL) === undefined);
      setRetrying(false);
    });
    return () => { alive = false; if (settle) clearTimeout(settle); };
  }, [attempt]);

  useEffect(() => { setSelectedId(initialSelectedId); }, [initialSelectedId]);

  // ── Keeping the rail and the URL in step ──────────────────────────────────
  //
  // The category facet is the one piece of rail state the URL names, so it moves
  // in both directions. Both are keyed on the joined names rather than on the
  // array, because a re-render that rebuilds an equal array is not a change.

  /** The scope last agreed on with the router, in either direction. */
  const agreedScope = useRef(scopeKey(initialCategories));

  // IN: Back/Forward, or a freshly pasted link. Touches ONLY the category facet
  // — the rest of the rail is not in the URL, so a route change says nothing
  // about it and must not clear it.
  const incomingScope = scopeKey(initialCategories);
  useEffect(() => {
    agreedScope.current = incomingScope;
    setFilters((f) => ({ ...f, category: fromScopeKey(incomingScope) }));
  }, [incomingScope]);

  // OUT: the user working the rail. From an effect rather than from the toggle
  // handlers, because those compute the next value inside a setState updater,
  // and an updater that calls the parent's setState is a side effect in code
  // React is free to run twice.
  useEffect(() => {
    const key = scopeKey(filters.category);
    if (agreedScope.current === key) return;
    agreedScope.current = key;
    onCategoriesChange?.(filters.category as DatasetCategory[]);
  }, [filters.category, onCategoriesChange]);

  const all = cards;
  const missingCount = useMemo(() => all.filter((c) => c.trackCount == null).length, [all]);
  const visible = useMemo(() => sortCards(filterCards(all, listFilters), listSort), [all, listFilters, listSort]);
  // While the counts are still loading, a list that depends on them (a
  // replicate floor, an order by results) is not known, and neither is an
  // empty one: the search also reads each study's track label, which the
  // catalog carries. Such a list is held back rather than shown as "0 studies".
  const listUnknown = pending && (needsMeasuredCounts(listFilters, listSort) || visible.length === 0);
  // Over the WHOLE corpus, not `visible`: a bar that grew when you ticked a
  // facet would be comparing each study against whatever else is on screen.
  const scaleMax = useMemo(() => discoveryScaleMax(all), [all]);
  const selected = useMemo(
    () => (selectedId ? all.find((c) => c.dataset.id === selectedId) ?? null : null),
    [all, selectedId],
  );
  // -1 when the record is not in the current results (a pasted link to a study
  // the filters exclude): the record still opens, it just has no neighbours.
  const selectedIndex = selected ? visible.indexOf(selected) : -1;

  // ── Leaving the list for a record and coming back ─────────────────────────
  //
  // The list stays mounted (hidden) while a record shows, so its filters and
  // layout survive. Its scroll offset does not survive display:none, so it is
  // kept here, and focus goes back to the study the reader left from — or, after
  // stepping through records, to the one they ended on. Back and Forward also
  // restore the offset through the app's own scroll memory (the results pane
  // is its `data-view-scroller`); both write the same offset.
  const lastRecord = useRef<string | null>(null);
  useEffect(() => {
    if (selectedId) {
      lastRecord.current = selectedId;
      return;
    }
    const returning = lastRecord.current;
    lastRecord.current = null;
    if (!returning || !resultsRef.current) return;
    const { pane, page } = savedScroll.current;
    if (window.scrollY !== page) window.scrollTo({ top: page, behavior: 'instant' });
    resultsRef.current.scrollTop = pane;
    resultsRef.current.querySelector<HTMLElement>(`[data-study-id="${CSS.escape(returning)}"]`)?.focus();
  }, [selectedId]);

  const toggleFacet = useCallback((key: FacetKey, value: string) => {
    setFilters((f) => {
      const current = f[key] ?? [];
      const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
      return { ...f, [key]: next };
    });
  }, []);

  /** Tick or untick a whole theme — every category under it, in one act. */
  const toggleTheme = useCallback((categories: readonly DatasetCategory[]) => {
    setFilters((f) => {
      const all = categories.every((c) => f.category.includes(c));
      return {
        ...f,
        category: all
          ? f.category.filter((c) => !categories.includes(c as DatasetCategory))
          : [...f.category, ...categories.filter((c) => !f.category.includes(c))],
      };
    });
  }, []);

  // "Clear filters" acts at once and offers the way back, rather than asking
  // first: one click can throw away a carefully built set of facets. The offer
  // is withdrawn by the next change to the filters, whose snapshot it would
  // otherwise restore over. Compared by value, because the URL echoing the
  // cleared category facet back rebuilds an equal object.
  const undo = useUndo();
  const { offer: offerUndo, dismiss: dismissUndo, active: undoActive } = undo;
  const leftAs = useRef<string | null>(null);
  const changeWithUndo = useCallback((next: LibraryFilters, said: string) => {
    const before = filters;
    leftAs.current = JSON.stringify(next);
    setFilters(next);
    offerUndo(said, () => setFilters(before));
  }, [filters, offerUndo]);
  // A view the button names (All studies, a theme, one category) is where the
  // reader chose to stand, not a filter on top of it: clearing leaves it.
  const clearFilters = useCallback(() => {
    const category = viewNamesCategories(filters.category) ? filters.category : [];
    changeWithUndo({ ...EMPTY_FILTERS, category }, 'Cleared filters');
  }, [filters.category, changeWithUndo]);
  // A chip's ×. One value is one press to put back; several were built up one
  // by one, so dropping them all at once offers the way back.
  const removeFacet = useCallback((key: FacetKey | 'minN', title: string) => {
    if (key === 'minN') { setFilters((f) => ({ ...f, minN: 0 })); return; }
    if ((filters[key] ?? []).length > 1) changeWithUndo({ ...filters, [key]: [] }, `Removed ${title} filter`);
    else setFilters((f) => ({ ...f, [key]: [] }));
  }, [filters, changeWithUndo]);
  useEffect(() => {
    if (undoActive && leftAs.current !== null && JSON.stringify(filters) !== leftAs.current) {
      leftAs.current = null;
      dismissUndo();
    }
  }, [filters, undoActive, dismissUndo]);

  // The CSV of the list is instant; the button still confirms it in place, and
  // the export action ignores a second click while the first is settling.
  const { run: runExport, busy: exportBusy, done: exportDone } = useExportAction();
  // The file is the list the CONTROLS describe at the press, not the one on
  // screen. The list is drawn a beat behind them (see the header), and a press
  // inside that beat would otherwise write the previous filter's studies, or
  // the previous order, under the new selection. These are the two functions
  // the list itself is made by, over the same corpus, so once the list has
  // caught up it and the file are the same rows. Nothing is written for a list
  // the button would not offer either: an empty one, or one that needs counts
  // that have not arrived.
  const exportView = useCallback(() => {
    const rows = sortCards(filterCards(all, filters), sort);
    if (rows.length === 0 || (pending && needsMeasuredCounts(filters, sort))) return;
    runExport(() => exportLibraryCsv(rows));
  }, [runExport, all, filters, sort, pending]);

  // A new layout or order is a new list: start it from the top rather than at
  // an offset that pointed into the old one. Not on mount, which restores.
  const listShape = useRef({ view: listView, sort: listSort });
  useEffect(() => {
    if (listShape.current.view === listView && listShape.current.sort === listSort) return;
    listShape.current = { view: listView, sort: listSort };
    if (resultsRef.current) resultsRef.current.scrollTop = 0;
  }, [listView, listSort]);

  // Why numbers are missing, said once: above the list, or in the open record
  // when it is that study's numbers that are. A dash is ambiguous on its own: it
  // could mean "this study has no replicates", which is never true.
  const lacksCounts = state === 'registry-only' || (state === 'partial' && (!selected || selected.trackCount == null));
  const countsNotice = lacksCounts ? (
    <div className="library-notice motion-fade">
      {state === 'partial'
        ? selected
          ? 'This study has no counts because the counts file is older than this version of the site.'
          : `${missingCount} of ${all.length} studies have no counts because the counts file is older than this version of the site. You can still open those studies.`
        : countsFailed
          ? <LoadFailed what="the study counts" onRetry={retryCounts} retrying={retrying}
              detail={`Replicates and results are missing until they load.${selected ? '' : ' You can still open each study.'}`} />
          : `Replicate and feature counts are unavailable: the counts file belongs to a different data version.${selected ? '' : ' You can still open each study.'}`}
    </div>
  ) : null;

  return (
    <PageShell
      onHome={onHome}
      breadcrumbs={selected
        ? [
            {
              label: (
                <button type="button" onClick={() => selectStudy(null)} className="crumb-link">
                  Dataset library
                </button>
              ),
            },
            // A slot of one width whatever the name: the header row wraps (or
            // does not) the same for every study, so stepping Previous / Next
            // never pushes the record down a line.
            {
              label: <span className="library-crumb-study" title={selected.dataset.name}>{selected.dataset.name}</span>,
              current: true,
            },
          ]
        : [{ label: 'Dataset library', current: true }]}
      // The toolbar and the results share one column; the results scroll inside
      // it, which only works if <main> has a real height — see PageShell#fill.
      fill
      mainClassName="library-main"
      mainStyle={{ display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden' }}
      headerRight={<CompareSetButton onCompare={onCompareSet} />}
    >
      {/* The view's one h1, for a reader who moves by headings: the page names
          itself in the breadcrumb, and an open record's name is the h2 under it. */}
      <h1 className="visually-hidden" style={{ margin: 0 }}>Dataset library</h1>
      <div hidden={selected != null} style={{ flex: 1, display: selected ? 'none' : 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0 }}>
       {/* The fade sits one level in: an animation restarts when its subtree
           comes back from display:none, so returning from a record fades the
           list in without touching the hidden element itself. */}
       <div className="motion-fade" style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0 }}>
        <LibraryToolbar
          all={all} visibleCount={listUnknown ? null : visible.length} pending={pending}
          filters={filters} setFilters={setFilters}
          onToggleFacet={toggleFacet} onToggleTheme={toggleTheme} onClearFilters={clearFilters}
          onRemoveFacet={removeFacet}
          undoNotice={undo.notice}
          sort={sort} onSort={setSort} view={view} onView={pickView}
          onExport={exportView} exportBusy={exportBusy} exportDone={exportDone}
        />

        {!selected && countsNotice}

        {/* The pane the list scrolls in: named to the app's scroll memory, so
            Back returns to the row the reader left (src/common/viewScroll.ts).
            While the list is catching up with a control it stays on screen,
            dimmed only if the wait outlasts the first beat (.stale-dim).
            The layout is named for responsive.css: the table's pane keeps its
            own scroll on a narrow window, so its headers stay in view. */}
        <div ref={resultsRef} className="library-results stale-dim" data-view-scroller="" data-layout={listView}
          data-stale={listBehind || undefined} aria-busy={pending || undefined}
          style={{ flex: 1, overflowY: 'auto', minHeight: 0, background: 'var(--bg-app)' }}>
          <LibraryResults cards={visible} unknown={listUnknown} pending={pending} countsFailed={countsFailed} view={listView} sort={listSort}
            scaleMax={scaleMax} selectedId={selectedId} inCompareSet={inCompareSet} setFull={setFull}
            onSelect={openStudy} onToggleCompare={toggleCompare} onClearFilters={clearFilters} />
        </div>
       </div>
      </div>

      {selected && (
        <StudyRecord
          card={selected}
          notice={countsNotice}
          position={selectedIndex >= 0 ? { index: selectedIndex, total: visible.length } : null}
          onStep={(delta) => {
            const next = visible[selectedIndex + delta];
            if (next) selectStudy(next.dataset.id);
          }}
          onBack={() => selectStudy(null)}
          onOpen={() => onOpenInExplorer(selected.dataset.id)}
          onOpenTracker={onOpenTracker}
          inSet={isInSet(selected.dataset)}
          setFull={setFull}
          onToggleCompare={() => toggleCompare(selected.dataset)}
          volcanoWanted={volcanoWanted}
          onWantVolcano={wantVolcano}
          onUnwantVolcano={unwantVolcano}
          tab={recordTab}
          onTabChange={setRecordTab}
        />
      )}
    </PageShell>
  );
}

// ── The list ──────────────────────────────────────────────────────────────

interface LibraryResultsProps {
  cards: DatasetCard[];
  /** The list cannot be known until the counts arrive: hold its place. */
  unknown: boolean;
  /** The counts are still loading: cells hold their place for them. */
  pending: boolean;
  /** The counts did not load (rather than not carrying a study). */
  countsFailed: boolean;
  view: LibraryView;
  sort: LibrarySort;
  scaleMax: number;
  selectedId: string | null;
  inCompareSet: ReadonlySet<string>;
  setFull: boolean;
  onSelect: (id: string) => void;
  onToggleCompare: (d: Dataset) => CompareSetAddResult;
  onClearFilters: () => void;
}

/**
 * Everything under the toolbar. Memoised, and handed only what the list is
 * made of: a keystroke in the search field re-renders the toolbar at once and
 * this not at all, until the deferred filters it is drawn from catch up.
 */
const LibraryResults = memo(function LibraryResults({
  cards, unknown, pending, countsFailed, view, sort, scaleMax, selectedId, inCompareSet, setFull, onSelect, onToggleCompare, onClearFilters,
}: LibraryResultsProps) {
  const inSet = (d: Dataset) => inCompareSet.has(compareSetKey(defaultItem(d)));
  if (unknown) return <ListPending />;
  if (cards.length === 0) {
    return (
      <div className="motion-fade" style={{ padding: '48px 20px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
        No studies match these filters.{' '}
        <button type="button" className="inline-action" onClick={onClearFilters}>
          Clear filters
        </button>
      </div>
    );
  }
  // In category order each category is a group under its own name. In any other
  // order the categories are mixed, so each study names its own.
  const groups = sort === 'category' ? groupByCategory(cards) : [{ category: '', cards }];
  if (view === 'table') {
    return (
      <LibraryTable groups={groups} total={cards.length} pending={pending} countsFailed={countsFailed} selectedId={selectedId}
        inSet={inSet} setFull={setFull} onSelect={onSelect} onToggleCompare={onToggleCompare} />
    );
  }
  return (
    // Fades in on a switch from the table (the table does the same).
    <div className="library-cards motion-fade" style={{ padding: '14px 20px 28px' }}>
      {groups
        .map((group) => (
          <section key={group.category || 'all'} style={{ marginBottom: 20 }}>
            {group.category && (
              <div style={{
                display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 9px',
                ...eyebrow,
              }}>
                <span>{group.category}</span>
                <span style={{ fontFamily: FONT_MONO, fontWeight: 500, letterSpacing: 0 }}>{group.cards.length}</span>
              </div>
            )}
            <div className="library-grid">
              {group.cards.map((card) => (
                <StudyCard key={card.dataset.id} card={card} scaleMax={scaleMax} pending={pending} showCategory={!group.category}
                  selected={card.dataset.id === selectedId}
                  inSet={inSet(card.dataset)} setFull={setFull}
                  onSelect={onSelect} onToggleCompare={onToggleCompare} />
              ))}
            </div>
          </section>
        ))}
      {cards.some((c) => c.discoveries) && <ResultScaleLegend scaleMax={scaleMax} />}
    </div>
  );
});

/**
 * The list while it cannot be known: rows of the table's own height, quiet
 * and unnumbered, shown only if the wait outlasts the first beat. Not an empty
 * state ("No studies match") and not a count of zero: neither is true yet.
 */
function ListPending() {
  return (
    <div className="library-list-pending motion-delayed" role="status">
      <span className="visually-hidden">Loading study counts…</span>
      {Array.from({ length: 10 }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: ten identical placeholders, never reordered
        <span key={i} aria-hidden="true"><span className="library-pending" style={{ width: `${46 - (i % 3) * 9}%` }} /></span>
      ))}
    </div>
  );
}

/** A number the counts catalog has not delivered yet: a quiet block the size
 *  of the settled value, shown only if the wait outlasts the first beat. Never
 *  a dash (which says "not available") and never a zero (which is a finding). */
function PendingValue({ width }: { width: number | string }) {
  return (
    <span className="motion-delayed" aria-hidden="true" style={{ display: 'inline-block' }}>
      <span className="library-pending" style={{ width }} />
    </span>
  );
}

/** A value this version of the data does not carry. */
function Missing() {
  return <><span aria-hidden="true">–</span><span className="visually-hidden">not available</span></>;
}

/** The asterisk beside an N that is not the same on every track, said in words too. */
function VariesMark({ noun }: { noun: string }) {
  const said = `Counts vary across this study's ${noun}s`;
  return (
    <span title={said} style={{ color: COLOR_WARNING_TEXT }}>
      <span aria-hidden="true">*</span>
      <span className="visually-hidden"> ({said.toLowerCase()})</span>
    </span>
  );
}

// ── Card ──────────────────────────────────────────────────────────

/**
 * The design's N, demoted: one quiet line under the study's own.
 *
 * It used to be the card's emphasised row. Counted across the corpus it earns
 * a line and not much more: the two largest studies here (23 vs 22, 18 vs
 * 18) return one and two significant genes while a 3 vs 4 translatome returns
 * 491, so N is context for the result bars rather than a stand-in for them.
 *
 * It then sat in the corner as "6 vs 7" between two dots, and the study's name
 * beside it did the labelling: wrongly for the many studies named baseline first
 * ("chow vs HFD"). The groups are named with their counts, case first, as every
 * comparison is titled.
 */
function ArmCounts({ card, pending }: { card: DatasetCard; pending: boolean }) {
  const { baselineGroup, caseGroup, nBaseline, nCase } = card;
  if (!baselineGroup || !caseGroup) return null;
  return (
    <ArmLine baseline={baselineGroup} caseGroup={caseGroup} nBaseline={nBaseline} nCase={nCase}
      placeholder={pending ? <PendingValue width="1ch" /> : undefined}
      after={card.nVaries && <VariesMark noun={card.dataset.trackNoun || 'track'} />} />
  );
}

/**
 * Preparation, then what there is to browse. One quiet mono line.
 *
 * A MULTI-TRACK study trades the preparation for how many of its tracks found
 * anything, because the bars above can only speak for the default one. The
 * macaque card reads 0 genes because POMC finds none, while 20 of its 60
 * populations do; without this the card understates the dataset by a factor of
 * twenty and looks like a dead end.
 */
function footMeta(card: DatasetCard): string {
  const d = card.dataset;
  const noun = d.trackNoun || 'track';
  const many = card.trackCount != null && card.trackCount > 1;
  if (many && card.discoveries) {
    return `${card.trackCount} ${noun}s · ${card.discoveries.tracksWithGenes} with sig. genes`;
  }
  const tail = d.timeSeries
    ? 'time course'
    : card.trackCount == null
      ? null
      : card.trackCount === 1 ? `1 ${noun}` : `${card.trackCount} ${noun}s`;
  return tail ? `${d.preparation} · ${tail}` : d.preparation;
}

interface StudyCardProps {
  card: DatasetCard;
  selected: boolean;
  inSet: boolean;
  setFull: boolean;
  /** The counts are still loading: the bars' place is held for them. */
  pending: boolean;
  /** The list is not grouped by category, so the card names its own. */
  showCategory: boolean;
  scaleMax: number;
  onSelect: (id: string) => void;
  onToggleCompare: (d: Dataset) => CompareSetAddResult;
}

// A container holding THREE kinds of control, not one big button: the card's
// face opens the record, the compare toggle in its footer adds the study to the
// compare set, and each result bar opens its own detail panel. A button cannot
// contain a button, so none of them sit inside the face — which is also what
// freed the title from the padding-right that used to dodge a floating compare
// button.
//
// Memoised on what one card shows, so a change to another card (its study
// joining the compare set) does not redraw this one.
const StudyCard = memo(function StudyCard({ card, selected, inSet, setFull, pending, showCategory, scaleMax, onSelect, onToggleCompare }: StudyCardProps) {
  const d = card.dataset;
  return (
    // Edge, hover and selection live in responsive.css (.library-card).
    <div className="library-card" data-selected={selected || undefined} style={{
      position: 'relative', display: 'flex', flexDirection: 'column', width: '100%',
      background: 'var(--bg-panel)', borderRadius: 6,
    }}>
      <button
        type="button"
        className="library-card-face"
        onClick={() => onSelect(d.id)}
        aria-pressed={selected}
        data-study-id={d.id}
        style={{
          appearance: 'none', textAlign: 'left', width: '100%', fontFamily: 'inherit',
          cursor: 'pointer', background: 'transparent', border: 0, borderRadius: '6px 6px 0 0',
          display: 'flex', flexDirection: 'column', gap: 8, padding: '12px 14px 0',
        }}
      >
        <span style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
          {/* Two lines whatever the title, so a row of the grid lines up. */}
          <span style={{
            fontSize: 13, fontWeight: 600, color: 'var(--text-primary)', lineHeight: 1.32,
            display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical',
            overflow: 'hidden', minHeight: 34,
          }}>
            {d.name}
          </span>
          {d.geo && (
            <span style={{
              flex: '0 0 auto', paddingTop: 2, fontFamily: FONT_MONO, fontVariantNumeric: 'tabular-nums', fontSize: 10.5,
              color: 'var(--text-muted)', whiteSpace: 'nowrap',
            }}>{d.geo}</span>
          )}
        </span>

        <span style={{
          display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0,
          fontSize: 11, color: 'var(--text-muted)', whiteSpace: 'nowrap',
        }}>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
            <span style={{ fontStyle: 'italic' }}>{d.organism}</span>
            <span style={{ padding: '0 5px', opacity: 0.55 }} aria-hidden="true">·</span>
            {sampleOrigin(d, card.trackLabel).place}
            {showCategory && <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis' }}>{d.category}</span>}
          </span>
          {/* Without counts the arms are named below, where the bars would be. */}
          {(card.discoveries || pending) && (
            <span style={{ fontSize: 10.5, color: 'var(--text-mono)', minWidth: 0 }}>
              <ArmCounts card={card} pending={pending} />
            </span>
          )}
        </span>
      </button>

      {/* Outside the face button, because each bar is itself a control. */}
      <div style={{ padding: '8px 14px 12px' }}>
        {card.discoveries
          ? <ResultBars dataset={d} discoveries={card.discoveries} scaleMax={scaleMax}
              trackNoun={d.trackNoun || 'track'} />
          : pending
            // Not known yet: the two bars' place is held at their settled
            // height, so the card does not grow when the counts land.
            ? <ResultBarsPending />
            : (
              // No counts for this study in this data version. Fall back to the
              // design rather than to empty bars: a card with nothing on it would
              // read as a study with nothing in it.
              <ArmPills
                baseline={card.baselineGroup} caseGroup={card.caseGroup}
                nBaseline={card.nBaseline} nCase={card.nCase}
                nVaries={card.nVaries} trackNoun={d.trackNoun || 'track'} size="sm"
              />
            )}
      </div>

      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
        padding: '6px 8px 6px 14px', borderTop: '1px solid var(--border)', minHeight: 32,
      }}>
        <span style={{
          fontFamily: FONT_MONO, fontSize: 10, color: 'var(--text-muted)',
          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0,
        }}>
          {footMeta(card)}
        </span>
        <CompareSetToggle size="sm" inSet={inSet} full={setFull} name={d.name} onToggle={() => onToggleCompare(d)} />
      </div>
    </div>
  );
});

// ── Table ───────────────────────────────────────────────────────────────────
//
// A record grid, after Attio's: hairline rules on every cell, a sticky header
// and a sticky Study column, and a footer bar that spans the table. Styling that
// the inline style props cannot express (sticky offsets, row hover, the column
// rules, the column widths) lives in responsive.css under .library-table.
//
// FIXED LAYOUT, so the table fits a laptop. Every column but Study has a set
// width sized to its content (the `col` class below); Study takes what is left
// and truncates first, its full name one hover away. Left to the auto layout,
// the longest study name and evidence label set their columns and pushed the
// verification badges — the trust signal — off the right edge at 1440px. The
// Compare set column is pinned to the right edge as Study is to the left, so
// on a narrower window the toggle is still there after a sideways scroll.

interface ColumnSpec {
  label: string;
  /** Width class in responsive.css; Study has none and takes the remainder. */
  col: string;
  align?: 'right';
  title?: string;
}

const COLUMNS: ColumnSpec[] = [
  { label: 'Study', col: 'library-col-study' },
  { label: 'Region', col: 'library-col-region' },
  { label: 'Comparison', col: 'library-col-contrast' },
  { label: 'N', col: 'library-col-n', align: 'right', title: 'Replicates, case vs baseline, on the default track' },
  // The same two numbers the cards lead with. Without them the layout toggle
  // swaps not just the layout but the subject: cards about what a study found,
  // table about how big it was.
  // Counts of SIGNIFICANT results, not of genes measured; the header says so
  // because a bare "Genes" read as the size of the gene list.
  { label: 'Sig. genes', col: 'library-col-genes', align: 'right',
    title: `Genes with FDR < ${DEFAULT_FDR_CUTOFF} in each study's default comparison, on its default track. Hover a count for how many were tested.` },
  { label: 'Sig. pathways', col: 'library-col-paths', align: 'right',
    title: `Pathway terms with fgsea FDR < ${DEFAULT_FDR_CUTOFF} in each study's default comparison, on its default track, summed across its gene-set collections.` },
  { label: 'Tracks', col: 'library-col-tracks', align: 'right' },
  { label: 'Accession', col: 'library-col-accession' },
  { label: 'Verification', col: 'library-col-validation' },
  { label: 'Compare set', col: 'library-col-compare' },
];

/**
 * One result count in the table.
 *
 * Three states, and the table has to keep them apart exactly as the card does:
 * a number, a measured zero (printed 0 in the warning ink, because it is a
 * finding), and a dash for a count this data version does not carry. While the
 * counts are still loading it is none of the three: the cell holds its place.
 */
function DiscoveryCell({ card, kind, pending, countsFailed }: {
  card: DatasetCard; kind: 'genes' | 'paths'; pending: boolean; countsFailed: boolean;
}) {
  const d = card.discoveries;
  const n = !d ? null : kind === 'genes' ? d.genes : d.paths;
  const tested = !d ? null : kind === 'genes' ? d.genesTested : d.pathsTested;
  if (n == null && pending) return <td className="num"><PendingValue width={kind === 'genes' ? 30 : 24} /></td>;
  const title = n == null
    ? (countsFailed ? 'The study counts did not load' : 'Counts are not available for this study in this data version')
    : kind === 'genes'
      ? `${n.toLocaleString()} of ${(tested ?? 0).toLocaleString()} tested genes with FDR < ${DEFAULT_FDR_CUTOFF}`
      : `${n.toLocaleString()} of ${(tested ?? 0).toLocaleString()} tested pathway terms with FDR < ${DEFAULT_FDR_CUTOFF}`;
  return (
    <td title={title} className="num" style={{
      color: n == null ? 'var(--text-muted)' : n === 0 ? COLOR_WARNING_TEXT : 'var(--text-mono)',
    }}>
      {n == null ? <Missing /> : <span className="library-num">{n.toLocaleString()}</span>}
    </td>
  );
}

interface LibraryRowProps {
  card: DatasetCard;
  selected: boolean;
  inSet: boolean;
  setFull: boolean;
  pending: boolean;
  countsFailed: boolean;
  /** The table is not grouped by category, so the row names its own. */
  showCategory: boolean;
  onSelect: (id: string) => void;
  onToggleCompare: (d: Dataset) => CompareSetAddResult;
}

/** One study's row. Memoised on what the row shows, so a study joining the
 *  compare set redraws its own row and no other. */
const LibraryRow = memo(function LibraryRow({ card, selected: on, inSet, setFull, pending, countsFailed, showCategory, onSelect, onToggleCompare }: LibraryRowProps) {
  const d = card.dataset;
  const noun = d.trackNoun || 'track';
  const measured = card.nBaseline != null && card.nCase != null;
  const { place } = sampleOrigin(d, card.trackLabel);
  return (
    <tr onClick={() => onSelect(d.id)} aria-selected={on} className={on ? 'is-selected' : undefined}>
      {/* The row's onClick is a mouse convenience; the real control is
          this button. A row with only an onClick is unreachable by
          keyboard, which would make the whole table view inoperable
          without a pointer. */}
      <td className="library-study-cell">
        <button type="button" aria-pressed={on} data-study-id={d.id} title={d.name}
          onClick={(e) => { e.stopPropagation(); onSelect(d.id); }}>
          <span className="clip-3">{d.name}</span>
        </button>
        {showCategory && <span className="library-study-category clip">{d.category}</span>}
      </td>
      <td style={{ color: 'var(--text-muted)' }}><span className="clip-2" title={place}>{place}</span></td>
      {/* Case first, here and in the N column beside it, as comparisons are
          titled everywhere. The two must turn together: "HFD vs Chow" against
          an N of "7 vs 8" (baseline first) claimed HFD=7, and on the symmetric
          3 vs 3 designs that make up most of the corpus it was invisible. */}
      <td className="mono">
        {card.baselineGroup && card.caseGroup
          ? <span className="clip-2" title={`${card.caseGroup.label} vs ${card.baselineGroup.label}`}>
              {`${card.caseGroup.label} vs ${card.baselineGroup.label}`}
            </span>
          : <Missing />}
      </td>
      <td className="num"
        title={card.baselineGroup && card.caseGroup && measured
          ? armSizesText(card.caseGroup, card.nCase, card.baselineGroup, card.nBaseline)
          : undefined}>
        {measured
          ? <span className="library-num">{`${card.nCase} vs ${card.nBaseline}`}</span>
          : pending ? <PendingValue width={44} /> : <Missing />}
        {card.nVaries && <VariesMark noun={noun} />}
      </td>
      <DiscoveryCell card={card} kind="genes" pending={pending} countsFailed={countsFailed} />
      <DiscoveryCell card={card} kind="paths" pending={pending} countsFailed={countsFailed} />
      <td className="num" style={{ color: 'var(--text-muted)' }}>
        {card.trackCount != null
          ? <span className="library-num">{card.trackCount}</span>
          : pending ? <PendingValue width={14} /> : <Missing />}
      </td>
      <td className="mono" style={{ color: 'var(--accent)' }}>
        <span className="clip" title={d.geo || d.doi || undefined}>{d.geo || (d.doi ? 'DOI' : <Missing />)}</span>
      </td>
      <td>
        <span className="library-validation">
          <AuthorValidationBadge record={card.validation} compact />
          {/* Two lines at most; the whole label stays on hover. */}
          <span className="library-evidence" title={authorEvidenceText(card.validation)}>
            <AuthorEvidenceLabel record={card.validation} />
          </span>
        </span>
      </td>
      {/* The toggle stops its click, so the row does not open the record. */}
      <td className="library-compare-cell">
        <CompareSetToggle size="sm" inSet={inSet} full={setFull} name={d.name} onToggle={() => onToggleCompare(d)} />
      </td>
    </tr>
  );
});

function LibraryTable({ groups, total, pending, countsFailed, selectedId, inSet, setFull, onSelect, onToggleCompare }: {
  /** One group per category in category order, else one group with no name. */
  groups: Array<{ category: string; cards: DatasetCard[] }>;
  total: number; pending: boolean; countsFailed: boolean; selectedId: string | null;
  inSet: (d: Dataset) => boolean; setFull: boolean;
  onSelect: (id: string) => void; onToggleCompare: (d: Dataset) => CompareSetAddResult;
}) {
  return (
    <table className="library-table motion-fade">
      <colgroup>
        {COLUMNS.map((col) => <col key={col.label} className={col.col} />)}
      </colgroup>
      <thead>
        <tr>
          {COLUMNS.map((col) => (
            <th key={col.label} scope="col" title={col.title} className={col.align === 'right' ? 'is-right' : undefined}>
              {col.label}
            </th>
          ))}
        </tr>
      </thead>
      {groups.map((group) => (
        <tbody key={group.category || 'all'}>
          {/* Pinned under the column headers, so the category being read is
              named however far down the list it runs (responsive.css). */}
          {group.category && (
            <tr className="library-category-row">
              <th scope="rowgroup" colSpan={COLUMNS.length}>
                <span className="library-category-name">
                  {group.category}{' '}<span className="library-count-cell">{group.cards.length}</span>
                </span>
              </th>
            </tr>
          )}
          {group.cards.map((card) => (
            <LibraryRow key={card.dataset.id} card={card} selected={card.dataset.id === selectedId}
              inSet={inSet(card.dataset)} setFull={setFull} pending={pending} countsFailed={countsFailed}
              showCategory={!group.category} onSelect={onSelect} onToggleCompare={onToggleCompare} />
          ))}
        </tbody>
      ))}
      {/* One bar across the whole table. The Sig. definition is visible here, not
          only in the header tooltips, which touch screens never show; its content
          is sticky on the left so a sideways scroll cannot hide it. */}
      <tfoot>
        <tr>
          <td colSpan={COLUMNS.length}>
            <span className="library-foot">
              <span><span className="library-count-cell">{total}</span> {total === 1 ? 'study' : 'studies'}</span>
              <span aria-hidden="true" className="library-foot-sep">·</span>
              <span>Sig. = FDR &lt; {DEFAULT_FDR_CUTOFF}, on each study's default track and comparison</span>
            </span>
          </td>
        </tr>
      </tfoot>
    </table>
  );
}
