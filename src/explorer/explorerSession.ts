// The explorer's SESSION state: what the user has selected and configured
// inside a dataset, and what a navigation does to it.
//
// This state is held by the explorer (useExplorer.ts, called once in App above
// the view switch) rather than by the tabs because the tabs are conditionally
// rendered (the shell unmounts the Gene Explorer when you switch to the Pathway
// Explorer), so state owned by a tab would not survive a tab switch. That is a
// LIFETIME requirement, not a reason to publish ten raw
// `Dispatch<SetStateAction<…>>` props: nothing above the tabs reads any of
// these values, it only carries them. So the state lives here, with the
// operations that give it meaning, and ExplorerShell hands each tab one
// cohesive slice.
//
// Three slices, not one object, because they have different consumers:
//   - useGeneSelection  — the gene list. The Compare tab holds its OWN instance
//                         (an independent selection), which is what makes this a
//                         real seam rather than a speculative one. Each view
//                         binds its instance to what it has loaded through
//                         useBoundGeneSelection (geneVocabulary.ts), which owns
//                         the case policy and the chips' nomenclature notes;
//                         the state and its reset stay here.
//   - useVolcanoView    — the volcano's metric and thresholds. Only the Gene
//                         Explorer needs these; bundling them into the gene
//                         selection would hand Compare three fields it has no
//                         use for.
//   - usePathwayView    — the pathway selection, search, DB filter and sort.
//                         Generic over the row type, because the single-track
//                         Pathway Explorer pages over PathwayRecordWithDb while
//                         the Compare view pages over its own unified shape.
//
// NAVIGATION RESETS are deliberately NOT slice methods. "What survives a track
// switch" is one policy over all of the state at once; expressed as
// `genes.resetForTrack(); pathway.resetForTrack();` at the call site it would be
// distributed again, and a fourth navigation path could quietly skip a slice —
// which is exactly how App came to have four different spellings of it. The
// matrix below is the single statement of that policy, and it is plain data so
// it can be read (and tested) without mounting anything.
//
// THE ANALYSIS SNAPSHOT has both of its sides here too. `snapshot` writes the
// session into the shareable `analysis=` value and `restoreAnalysis` reads one
// back, and both lean on the defaults declared in this file. "Is anything set?"
// used to be a row of hand-typed literals in App, a copy that could drift from
// the defaults the slices actually open at.

import { useCallback, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { DB_DEFAULT_FILTER } from '../data/constants';
import type { PathwayPageSize } from '../pathway-explorer/pathwayTable';
import type { ExplorerAnalysisState } from '../utils/analysisState';
import type { ChartScale } from '../utils/chartScale';

// ── Volcano metric ──────────────────────────────────────────────────────────

/**
 * Which statistic the volcano's y-axis plots.
 *
 * A union, not `string`. As a bare string this silently accepted `"pvalue"` —
 * VolcanoPlot compares against `'pval'`, so a typo fell through to the FDR
 * branch and plotted the wrong axis with no error anywhere. One test harness
 * was passing exactly that.
 */
export type VolcanoMetric = 'pval' | 'fdr';

/**
 * The significance threshold each metric opens at.
 *
 * Metric and threshold are ONE choice, not two: the two live on different
 * scales (a -log10 p of 2 is not a -log10 FDR of 2), so selecting a metric
 * without moving the threshold leaves the cutoff line in a meaningless place.
 * The pairing used to live in a JSX `onClick` inside VolcanoPlot, where nothing
 * outside that button could apply it.
 */
export const METRIC_DEFAULT_SIG_THRESH: Record<VolcanoMetric, number> = {
  pval: 2,
  fdr: 0.5,
};

/** Where the volcano opens: the p-value axis at its own threshold, no fold-change cutoff. */
const VOLCANO_DEFAULT: ExplorerAnalysisState['volcano'] = {
  metric: 'pval',
  logFCThresh: 0,
  sigThresh: METRIC_DEFAULT_SIG_THRESH.pval,
};

// ── The reset matrix ────────────────────────────────────────────────────────

/** The three navigations that can invalidate session state. */
export type NavigationScope = 'track' | 'contrast' | 'dataset';

/** A field a navigation can clear. */
export type ResettableField =
  | 'genes'
  | 'pathwaySelection'
  | 'pathwaySearch'
  | 'cellSearch';

/**
 * What each navigation CLEARS. Everything not listed deliberately survives.
 *
 * - Thresholds, the volcano metric, the DB filter, the sort order and the
 *   pathway page size survive every navigation: they are how the user has set
 *   the instrument up, and a cross-track or cross-dataset cutoff sweep is a
 *   real workflow.
 * - A CONTRAST switch keeps the gene selection — gene names are
 *   contrast-independent — but drops the pathway selection, because the
 *   selected row carries that contrast's statistics and would show stale
 *   numbers under the new arm labels even when the same (db, pathway) exists.
 * - The pathway SEARCH is a question ("insulin"), not a row: it holds for the
 *   next track and the next comparison of the same study, and through a trip
 *   into Compare and back. Only a new dataset clears it.
 * - A DATASET switch additionally clears the sidebar's track filter: its
 *   vocabulary is the OUTGOING dataset's track list, so a query that matched
 *   there usually matches nothing here.
 * - A TRACK switch keeps the sidebar filter, because that filter describes the
 *   track LIST, not the selection; clearing it collapsed a filtered sidebar
 *   back to full on every click. It keeps the gene selection too: following a
 *   few genes from population to population (and into Compare and back) is
 *   the commonest walk through a study, and the names hold across one
 *   dataset's tracks. A gene a track does not measure stays selected and is
 *   reported as absent there (useBoundGeneSelection).
 */
export const RESET_MATRIX: Record<NavigationScope, readonly ResettableField[]> = {
  track: ['pathwaySelection'],
  contrast: ['pathwaySelection'],
  dataset: ['genes', 'pathwaySelection', 'pathwaySearch', 'cellSearch'],
};

/** Whether `scope` clears `field`. The one reader of RESET_MATRIX. */
export function resetClears(scope: NavigationScope, field: ResettableField): boolean {
  return RESET_MATRIX[scope].includes(field);
}

// ── Gene selection ──────────────────────────────────────────────────────────

export interface GeneSelection {
  readonly genes: string[];
  /** Append one gene, ignoring a duplicate. */
  add: (gene: string) => void;
  /** Append many, preserving order and dropping duplicates. */
  addMany: (genes: string[]) => void;
  remove: (gene: string) => void;
  clear: () => void;
  /** Replace the whole list in one update, deduplicated, order preserved. */
  replace: (genes: string[]) => void;
}

/**
 * A list of selected genes, with the operations that mutate it.
 *
 * The append-unique and append-many-unique rules used to be written out at
 * three call sites (App's "send genes to the Gene Explorer" handler, the Gene
 * Explorer itself, and the Compare tab) — and a fourth, inline copy of `remove`
 * sat in the Gene Explorer's own JSX beside the callback it should have used.
 */
/** `initial` seeds a restored selection (a Compare link's genes) on the first render. */
export function useGeneSelection(initial?: readonly string[]): GeneSelection {
  const [genes, setGenes] = useState<string[]>(() => (initial ? [...initial] : []));
  return useGeneSelectionOver(genes, setGenes);
}

/** The same operations over a list kept elsewhere: the compare set's genes are part of its address, so the router holds them. */
export function useGeneSelectionOver(genes: string[], setGenes: Dispatch<SetStateAction<string[]>>): GeneSelection {
  const add = useCallback((gene: string) => {
    setGenes((prev) => (prev.includes(gene) ? prev : [...prev, gene]));
  }, [setGenes]);

  const addMany = useCallback((incoming: string[]) => {
    if (!incoming?.length) return;
    setGenes((prev) => {
      const seen = new Set(prev);
      const out = prev.slice();
      for (const g of incoming) if (!seen.has(g)) { seen.add(g); out.push(g); }
      return out;
    });
  }, [setGenes]);

  const remove = useCallback((gene: string) => {
    setGenes((prev) => prev.filter((g) => g !== gene));
  }, [setGenes]);

  const clear = useCallback(() => setGenes([]), [setGenes]);

  // "Replace the selection" from a loaded list, and a restored analysis. It
  // used to be `clear(); addMany(list)` at three call sites — correct only
  // because the two queued updaters happened to apply in order — so it is one
  // updater now, and one name.
  const replace = useCallback((incoming: string[]) => {
    setGenes([...new Set(incoming ?? [])]);
  }, [setGenes]);

  return useMemo(
    () => ({ genes, add, addMany, remove, clear, replace }),
    [genes, add, addMany, remove, clear, replace],
  );
}

// ── Volcano view ────────────────────────────────────────────────────────────

export interface VolcanoView {
  readonly metric: VolcanoMetric;
  /**
   * Select the metric AND move the threshold to that metric's scale: the cutoff
   * the reader last set on it, or its default on a first visit. Selecting the
   * metric already shown changes nothing.
   */
  selectMetric: (metric: VolcanoMetric) => void;
  readonly logFCThresh: number;
  setLogFCThresh: (value: number) => void;
  readonly sigThresh: number;
  setSigThresh: (value: number) => void;
}

/**
 * `initial` lets a view open somewhere other than the explorer's default. The
 * library's study record uses it to open on FDR at the app's cutoff, so the
 * points it colours agree with the significant-gene count printed above them.
 */
export function useVolcanoView(initial?: { metric: VolcanoMetric; sigThresh: number }): VolcanoView {
  const [metric, setMetric] = useState<VolcanoMetric>(initial?.metric ?? VOLCANO_DEFAULT.metric);
  const [logFCThresh, setLogFCThresh] = useState(VOLCANO_DEFAULT.logFCThresh);
  const [sigThresh, setSigThresh] = useState(initial?.sigThresh ?? VOLCANO_DEFAULT.sigThresh);

  // Each metric keeps the cutoff the reader left it at, so a look at the other
  // statistic and back does not throw a hand-set threshold away. `now` mirrors
  // the state for the callback (which keeps one identity) and is advanced
  // inside it, so two selections in one batch compose.
  const now = useRef({ metric, sigThresh });
  now.current = { metric, sigThresh };
  const leftAt = useRef<Partial<Record<VolcanoMetric, number>>>({});
  const selectMetric = useCallback((next: VolcanoMetric) => {
    const from = now.current;
    if (next === from.metric) return;
    leftAt.current[from.metric] = from.sigThresh;
    const restored = leftAt.current[next] ?? METRIC_DEFAULT_SIG_THRESH[next];
    now.current = { metric: next, sigThresh: restored };
    setMetric(next);
    setSigThresh(restored);
  }, []);

  return useMemo(
    () => ({ metric, selectMetric, logFCThresh, setLogFCThresh, sigThresh, setSigThresh }),
    [metric, selectMetric, logFCThresh, sigThresh],
  );
}

// ── Volcano display ─────────────────────────────────────────────────────────

/** Whether the volcano panel draws the plot or lists the genes as a table. */
export type VolcanoDisplayMode = 'plot' | 'table';

/**
 * How the volcano panel is laid out: plot or table, and whether the
 * threshold-passing list is open under the toolbar. Separate from VolcanoView
 * because nothing here changes what the plot MEANS (no snapshot, no export
 * records it); it is how the reader has arranged the panel, so it survives a
 * track switch the way the thresholds do instead of snapping back to the plot.
 */
export interface VolcanoDisplay {
  readonly mode: VolcanoDisplayMode;
  setMode: (mode: VolcanoDisplayMode) => void;
  readonly passListOpen: boolean;
  setPassListOpen: (open: boolean) => void;
}

export function useVolcanoDisplay(): VolcanoDisplay {
  const [mode, setMode] = useState<VolcanoDisplayMode>('plot');
  const [passListOpen, setPassListOpen] = useState(false);
  return useMemo(() => ({ mode, setMode, passListOpen, setPassListOpen }), [mode, passListOpen]);
}

// ── Pathway view ────────────────────────────────────────────────────────────

export interface PathwayView<TRow> {
  readonly selected: TRow | null;
  select: (row: TRow | null) => void;
  deselect: () => void;
  readonly search: string;
  setSearch: (value: string) => void;
  readonly dbFilter: Record<string, boolean>;
  /** Enable or disable ONE database, by name. */
  setDatabaseEnabled: (db: string, enabled: boolean) => void;
  readonly fdrThresh: number;
  setFdrThresh: (value: number) => void;
  readonly sortKey: string;
  setSortKey: (value: string) => void;
  /** Rows per page. How the table is set up, like the sort: no navigation resets it. */
  readonly pageSize: PathwayPageSize;
  setPageSize: (value: PathwayPageSize) => void;
  /** Search + DB filter + FDR cutoff back to their defaults. Keeps the sort and the page size. */
  resetFilters: () => void;
}

/** The Pathway Explorer's default FDR cutoff: 1.0 shows everything. */
export const PATHWAY_FDR_DEFAULT = 1.0;
/** The default pathway ordering: by effect size. */
export const PATHWAY_SORT_DEFAULT = 'nes';
/** The default pathway search: none. */
const PATHWAY_SEARCH_DEFAULT = '';
/** Where a link from outside the explorer points inside a study: a comparison, genes to select there, a pathway to find. */
export interface ExplorerFocus {
  contrastId: string | null;
  genes: readonly string[];
  /** A pathway's stored id, typed into the pathway table's search (which reads `_` as a space). */
  pathway?: string;
  /**
   * The reader's chart scale, passed on so opening a study does not change it:
   * an analysis that names none is a link from before the scale existed, and
   * is shown on the deposited one.
   */
  chartScale?: ChartScale;
}

/**
 * The analysis a link opens when it names only a comparison and genes or a
 * pathway (a gene or pathway page's "Open →"): those, and every other setting
 * at its default, the way a fresh visit to the study would show it.
 */
export function openingAnalysis({ contrastId, genes, pathway = PATHWAY_SEARCH_DEFAULT, chartScale }: ExplorerFocus): ExplorerAnalysisState {
  return {
    version: 1,
    contrastId,
    genes: [...new Set(genes)],
    ...(chartScale ? { chartScale } : {}),
    volcano: { ...VOLCANO_DEFAULT },
    pathway: { search: pathway, dbFilter: { ...DB_DEFAULT_FILTER }, fdrThresh: PATHWAY_FDR_DEFAULT, sortKey: PATHWAY_SORT_DEFAULT },
  };
}

/** The pathway table's rows per page before the reader changes it. */
export const PATHWAY_PAGE_SIZE_DEFAULT: PathwayPageSize = 100;

export function usePathwayView<TRow>(): PathwayView<TRow> {
  const [selected, setSelected] = useState<TRow | null>(null);
  const [search, setSearch] = useState(PATHWAY_SEARCH_DEFAULT);
  const [dbFilter, setDbFilter] = useState<Record<string, boolean>>(() => ({ ...DB_DEFAULT_FILTER }));
  const [fdrThresh, setFdrThresh] = useState(PATHWAY_FDR_DEFAULT);
  const [sortKey, setSortKey] = useState(PATHWAY_SORT_DEFAULT);
  const [pageSize, setPageSize] = useState<PathwayPageSize>(PATHWAY_PAGE_SIZE_DEFAULT);

  const select = useCallback((row: TRow | null) => setSelected(row), []);
  const deselect = useCallback(() => setSelected(null), []);

  // The "spread the previous map, flip one key" updater, written once. Both
  // views used to hand their raw dispatch to the shared toolbar so the toolbar
  // could do this itself; the toolbar now asks for the change it wants.
  const setDatabaseEnabled = useCallback((db: string, enabled: boolean) => {
    setDbFilter((prev) => ({ ...prev, [db]: enabled }));
  }, []);

  const resetFilters = useCallback(() => {
    setSearch(PATHWAY_SEARCH_DEFAULT);
    setDbFilter({ ...DB_DEFAULT_FILTER });
    setFdrThresh(PATHWAY_FDR_DEFAULT);
  }, []);

  return useMemo(
    () => ({
      selected, select, deselect,
      search, setSearch,
      dbFilter, setDatabaseEnabled,
      fdrThresh, setFdrThresh,
      sortKey, setSortKey,
      pageSize, setPageSize,
      resetFilters,
    }),
    [selected, select, deselect, search, dbFilter, setDatabaseEnabled, fdrThresh, sortKey, pageSize, resetFilters],
  );
}

// ── The analysis snapshot ───────────────────────────────────────────────────

/**
 * What a snapshot needs that the session does not hold. The contrast belongs to
 * the explorer position and the chart scale to the global chart-scale store.
 * The caller says which contrast is the dataset's default, because a link that
 * names the default contrast says nothing a plain link does not.
 */
export interface AnalysisContext {
  contrastId: string | null;
  defaultContrastId: string | null;
  chartScale: ChartScale;
}

/** The chart-scale store's opening pick ('native': every dataset as deposited). */
const CHART_SCALE_DEFAULT: ChartScale = 'native';

/**
 * The session's part of a snapshot. Pathway SELECTION is deliberately absent:
 * a selected row carries one contrast's statistics and must be re-found in
 * whatever data the link loads.
 */
interface SessionAnalysis {
  genes: string[];
  volcano: ExplorerAnalysisState['volcano'];
  pathway: ExplorerAnalysisState['pathway'];
}

function snapshotAnalysis(state: SessionAnalysis, context: AnalysisContext): ExplorerAnalysisState | undefined {
  const { genes, volcano, pathway } = state;
  const nonDefault = context.chartScale !== CHART_SCALE_DEFAULT
    || context.contrastId !== context.defaultContrastId
    || genes.length > 0
    || volcano.metric !== VOLCANO_DEFAULT.metric
    || volcano.logFCThresh !== VOLCANO_DEFAULT.logFCThresh
    || volcano.sigThresh !== VOLCANO_DEFAULT.sigThresh
    || pathway.search !== PATHWAY_SEARCH_DEFAULT
    || pathway.fdrThresh !== PATHWAY_FDR_DEFAULT
    || pathway.sortKey !== PATHWAY_SORT_DEFAULT
    || Object.entries(DB_DEFAULT_FILTER).some(([db, enabled]) => pathway.dbFilter[db] !== enabled);
  if (!nonDefault) return undefined;
  // Field ORDER is part of the public link: `analysis=` is this object
  // serialized, so reordering it would change every copied URL.
  return {
    version: 1,
    contrastId: context.contrastId,
    genes,
    chartScale: context.chartScale,
    volcano: { metric: volcano.metric, logFCThresh: volcano.logFCThresh, sigThresh: volcano.sigThresh },
    pathway: { search: pathway.search, dbFilter: pathway.dbFilter, fdrThresh: pathway.fdrThresh, sortKey: pathway.sortKey },
  };
}

// ── The session ─────────────────────────────────────────────────────────────

export interface ExplorerSession<TPathwayRow> {
  genes: GeneSelection;
  volcano: VolcanoView;
  /** Plot or table, and the pass list: kept across tracks, never reset. */
  volcanoDisplay: VolcanoDisplay;
  pathway: PathwayView<TPathwayRow>;
  /** The sidebar's track-list filter. */
  readonly cellSearch: string;
  setCellSearch: (value: string) => void;
  /** Apply the reset matrix for one navigation. The only reset entry point. */
  resetFor: (scope: NavigationScope) => void;
  /**
   * The session as a shareable analysis, or undefined when everything (the
   * session, the contrast and the chart scale) is at its default, so a plain
   * link stays plain. `restoreAnalysis` is its inverse for the session's fields.
   */
  snapshot: (context: AnalysisContext) => ExplorerAnalysisState | undefined;
  restoreAnalysis: (analysis: ExplorerAnalysisState) => void;
}

export function useExplorerSession<TPathwayRow>(): ExplorerSession<TPathwayRow> {
  const genes = useGeneSelection();
  const volcano = useVolcanoView();
  const volcanoDisplay = useVolcanoDisplay();
  const pathway = usePathwayView<TPathwayRow>();
  const [cellSearch, setCellSearch] = useState('');

  const { clear: clearGenes, replace: replaceGenes } = genes;
  const { deselect: deselectPathway, setSearch: setPathwaySearch } = pathway;
  const { selectMetric, setLogFCThresh, setSigThresh } = volcano;
  const { setDatabaseEnabled, setFdrThresh, setSortKey } = pathway;

  // Called after route navigation resets, in the same batch. Restore selected
  // identities/settings only; pathway result rows must come from the new data.
  const restoreAnalysis = useCallback((analysis: ExplorerAnalysisState) => {
    replaceGenes(analysis.genes);
    selectMetric(analysis.volcano.metric);
    setLogFCThresh(analysis.volcano.logFCThresh);
    setSigThresh(analysis.volcano.sigThresh);
    deselectPathway();
    setPathwaySearch(analysis.pathway.search);
    for (const [db, enabled] of Object.entries(analysis.pathway.dbFilter)) setDatabaseEnabled(db, enabled);
    setFdrThresh(analysis.pathway.fdrThresh);
    setSortKey(analysis.pathway.sortKey);
  }, [replaceGenes, selectMetric, setLogFCThresh, setSigThresh, deselectPathway, setPathwaySearch, setDatabaseEnabled, setFdrThresh, setSortKey]);

  // Bound to the snapshot's fields one by one rather than to the slice objects,
  // so selecting a pathway row (not part of a snapshot) does not mint a new one.
  const { metric, logFCThresh, sigThresh } = volcano;
  const { search, dbFilter, fdrThresh, sortKey } = pathway;
  const selectedGenes = genes.genes;
  const snapshot = useCallback((context: AnalysisContext) => snapshotAnalysis({
    genes: selectedGenes,
    volcano: { metric, logFCThresh, sigThresh },
    pathway: { search, dbFilter, fdrThresh, sortKey },
  }, context), [selectedGenes, metric, logFCThresh, sigThresh, search, dbFilter, fdrThresh, sortKey]);

  const resetFor = useCallback((scope: NavigationScope) => {
    if (resetClears(scope, 'genes')) clearGenes();
    if (resetClears(scope, 'pathwaySelection')) deselectPathway();
    if (resetClears(scope, 'pathwaySearch')) setPathwaySearch(PATHWAY_SEARCH_DEFAULT);
    if (resetClears(scope, 'cellSearch')) setCellSearch('');
  }, [clearGenes, deselectPathway, setPathwaySearch]);

  return useMemo(
    () => ({ genes, volcano, volcanoDisplay, pathway, cellSearch, setCellSearch, resetFor, snapshot, restoreAnalysis }),
    [genes, volcano, volcanoDisplay, pathway, cellSearch, resetFor, snapshot, restoreAnalysis],
  );
}
