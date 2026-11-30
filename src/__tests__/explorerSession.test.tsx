import { describe, it, expect } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import {
  RESET_MATRIX,
  METRIC_DEFAULT_SIG_THRESH,
  PATHWAY_FDR_DEFAULT,
  resetClears,
  useExplorerSession,
  useGeneSelection,
  useVolcanoView,
  usePathwayView,
  type AnalysisContext,
} from '../explorer/explorerSession';
import { DB_NAMES } from '../data/constants';
import { parseExplorerAnalysis } from '../utils/analysisState';

// Before this module the reset policy was spelled out four times inside App's
// navigation callbacks, and could only be observed by mounting the whole app and
// clicking through it. It is now data plus one loop, so the matrix itself is the
// test surface.

describe('RESET_MATRIX — what each navigation clears', () => {
  it('a TRACK switch drops the pathway selection but keeps the genes and how the instrument is set up', () => {
    // Following a few genes from population to population is the commonest
    // walk through a study; the names hold across one dataset's tracks.
    expect(resetClears('track', 'genes')).toBe(false);
    expect(resetClears('track', 'pathwaySelection')).toBe(true);
    // The search is a question, not a row: it holds for the next track and
    // through a trip into Compare and back (both are 'track' moves).
    expect(resetClears('track', 'pathwaySearch')).toBe(false);
    // The sidebar filter describes the track LIST, not the selection: clearing
    // it collapsed a filtered sidebar back to full on every click, which broke
    // opening several matches of one query in a row.
    expect(resetClears('track', 'cellSearch')).toBe(false);
  });

  it('a CONTRAST switch keeps the genes — gene names are contrast-independent', () => {
    expect(resetClears('contrast', 'genes')).toBe(false);
    expect(resetClears('contrast', 'cellSearch')).toBe(false);
    // …but drops the pathway selection, whose row carries THIS contrast's stats.
    expect(resetClears('contrast', 'pathwaySelection')).toBe(true);
    // …and keeps the search with it: a contrast switch clears no more than a
    // track switch does (the hierarchy below).
    expect(resetClears('contrast', 'pathwaySearch')).toBe(false);
  });

  it('a DATASET switch also clears the sidebar filter', () => {
    expect(resetClears('dataset', 'genes')).toBe(true);
    expect(resetClears('dataset', 'pathwaySelection')).toBe(true);
    expect(resetClears('dataset', 'pathwaySearch')).toBe(true);
    expect(resetClears('dataset', 'cellSearch')).toBe(true);
  });

  it('never clears a threshold, the metric, the DB filter or the sort', () => {
    // The cross-track / cross-dataset cutoff sweep is a real workflow: the way
    // the user has configured the instrument survives every navigation. This is
    // asserted over the whole matrix so a new scope cannot quietly opt in.
    const configurable = ['logFCThresh', 'sigThresh', 'metric', 'dbFilter', 'sortKey', 'fdrThresh', 'pageSize'];
    for (const fields of Object.values(RESET_MATRIX)) {
      for (const f of configurable) expect(fields).not.toContain(f);
    }
  });

  it('a contrast switch clears strictly less than a track switch, which clears strictly less than a dataset switch', () => {
    const t = new Set(RESET_MATRIX.track);
    const c = new Set(RESET_MATRIX.contrast);
    const d = new Set(RESET_MATRIX.dataset);
    for (const f of c) expect(t.has(f)).toBe(true);
    for (const f of t) expect(d.has(f)).toBe(true);
  });
});

describe('useGeneSelection', () => {
  it('appends, ignores a duplicate, and preserves order', () => {
    const { result } = renderHook(() => useGeneSelection());
    act(() => { result.current.add('POMC'); });
    act(() => { result.current.add('AGRP'); });
    act(() => { result.current.add('POMC'); });
    expect(result.current.genes).toEqual(['POMC', 'AGRP']);
  });

  it('addMany de-duplicates against what is already selected AND within the batch', () => {
    const { result } = renderHook(() => useGeneSelection());
    act(() => { result.current.add('POMC'); });
    act(() => { result.current.addMany(['AGRP', 'POMC', 'LEPR', 'AGRP']); });
    expect(result.current.genes).toEqual(['POMC', 'AGRP', 'LEPR']);
  });

  it('addMany on an empty list is a no-op', () => {
    const { result } = renderHook(() => useGeneSelection());
    const before = result.current.genes;
    act(() => { result.current.addMany([]); });
    expect(result.current.genes).toBe(before);
  });

  it('replaces the whole list in one update, de-duplicated and in order', () => {
    const { result } = renderHook(() => useGeneSelection());
    act(() => { result.current.addMany(['POMC', 'AGRP']); });
    act(() => { result.current.replace(['LEPR', 'NPY', 'LEPR']); });
    expect(result.current.genes).toEqual(['LEPR', 'NPY']);
    act(() => { result.current.replace([]); });
    expect(result.current.genes).toEqual([]);
  });

  it('removes and clears', () => {
    const { result } = renderHook(() => useGeneSelection());
    act(() => { result.current.addMany(['POMC', 'AGRP']); });
    act(() => { result.current.remove('POMC'); });
    expect(result.current.genes).toEqual(['AGRP']);
    act(() => { result.current.clear(); });
    expect(result.current.genes).toEqual([]);
  });
});

describe('useVolcanoView', () => {
  it('selecting a metric also moves the threshold onto that metric\'s scale', () => {
    // The pairing used to live in a JSX onClick inside VolcanoPlot, so nothing
    // outside that one button could apply it. A -log10 p of 2 is not a -log10
    // FDR of 2; changing one without the other leaves the cutoff line adrift.
    const { result } = renderHook(() => useVolcanoView());
    expect(result.current.metric).toBe('pval');
    expect(result.current.sigThresh).toBe(METRIC_DEFAULT_SIG_THRESH.pval);

    act(() => { result.current.selectMetric('fdr'); });
    expect(result.current.metric).toBe('fdr');
    expect(result.current.sigThresh).toBe(METRIC_DEFAULT_SIG_THRESH.fdr);

    act(() => { result.current.selectMetric('pval'); });
    expect(result.current.sigThresh).toBe(METRIC_DEFAULT_SIG_THRESH.pval);
  });

  it('keeps a hand-set threshold until the metric changes', () => {
    const { result } = renderHook(() => useVolcanoView());
    act(() => { result.current.setSigThresh(3.5); });
    expect(result.current.sigThresh).toBe(3.5);
    act(() => { result.current.setLogFCThresh(1); });
    expect(result.current.logFCThresh).toBe(1);
    expect(result.current.sigThresh).toBe(3.5);
  });

  it('pressing the metric already selected changes nothing', () => {
    // The segmented control's selected option is still a button: a press on
    // it used to snap a hand-set cutoff back to the default.
    const { result } = renderHook(() => useVolcanoView());
    act(() => { result.current.setSigThresh(3.5); });
    act(() => { result.current.selectMetric('pval'); });
    expect(result.current.metric).toBe('pval');
    expect(result.current.sigThresh).toBe(3.5);
  });

  it('remembers each metric\'s own cutoff across a look at the other', () => {
    const { result } = renderHook(() => useVolcanoView());
    act(() => { result.current.setSigThresh(3.5); });
    // A first visit to FDR opens at its default…
    act(() => { result.current.selectMetric('fdr'); });
    expect(result.current.sigThresh).toBe(METRIC_DEFAULT_SIG_THRESH.fdr);
    act(() => { result.current.setSigThresh(1.3); });
    // …and each side comes back as it was left.
    act(() => { result.current.selectMetric('pval'); });
    expect(result.current.sigThresh).toBe(3.5);
    act(() => { result.current.selectMetric('fdr'); });
    expect(result.current.sigThresh).toBe(1.3);
  });

  it('composes two selections made in one batch', () => {
    const { result } = renderHook(() => useVolcanoView());
    act(() => { result.current.selectMetric('fdr'); result.current.selectMetric('pval'); });
    expect(result.current.metric).toBe('pval');
    expect(result.current.sigThresh).toBe(METRIC_DEFAULT_SIG_THRESH.pval);
  });
});

describe('usePathwayView', () => {
  it('toggles ONE database without disturbing the others', () => {
    const { result } = renderHook(() => usePathwayView<{ id: string }>());
    const before = { ...result.current.dbFilter };
    const [first] = Object.keys(before);
    act(() => { result.current.setDatabaseEnabled(first, false); });
    expect(result.current.dbFilter[first]).toBe(false);
    for (const k of Object.keys(before)) {
      if (k !== first) expect(result.current.dbFilter[k]).toBe(before[k]);
    }
  });

  it('resetFilters restores search, DB filter and FDR — but keeps the sort', () => {
    const { result } = renderHook(() => usePathwayView<{ id: string }>());
    const [first] = Object.keys(result.current.dbFilter);
    act(() => {
      result.current.setSearch('glycolysis');
      result.current.setDatabaseEnabled(first, false);
      result.current.setFdrThresh(0.05);
      result.current.setSortKey('pval');
    });
    act(() => { result.current.resetFilters(); });
    expect(result.current.search).toBe('');
    expect(result.current.dbFilter[first]).toBe(true);
    expect(result.current.fdrThresh).toBe(PATHWAY_FDR_DEFAULT);
    expect(result.current.sortKey).toBe('pval');
  });

  it('select / deselect', () => {
    const { result } = renderHook(() => usePathwayView<{ id: string }>());
    act(() => { result.current.select({ id: 'GO:1' }); });
    expect(result.current.selected).toEqual({ id: 'GO:1' });
    act(() => { result.current.deselect(); });
    expect(result.current.selected).toBeNull();
  });
});

describe('useExplorerSession — resetFor applies the matrix', () => {
  function seed(result: { current: ReturnType<typeof useExplorerSession<{ id: string }>> }) {
    act(() => {
      result.current.genes.addMany(['POMC', 'AGRP']);
      result.current.pathway.select({ id: 'GO:1' });
      result.current.pathway.setSearch('glycolysis');
      result.current.setCellSearch('e9');
      result.current.volcano.setLogFCThresh(1.5);
    });
  }

  it('keeps the volcano panel layout (table view, open pass list) through every navigation', () => {
    const { result } = renderHook(() => useExplorerSession<{ id: string }>());
    act(() => {
      result.current.volcanoDisplay.setMode('table');
      result.current.volcanoDisplay.setPassListOpen(true);
    });
    for (const scope of ['track', 'contrast', 'dataset'] as const) {
      act(() => { result.current.resetFor(scope); });
      expect(result.current.volcanoDisplay.mode).toBe('table');
      expect(result.current.volcanoDisplay.passListOpen).toBe(true);
    }
  });

  it('track: clears the pathway selection, keeps the genes, the pathway search, the sidebar filter and the thresholds', () => {
    const { result } = renderHook(() => useExplorerSession<{ id: string }>());
    seed(result);
    act(() => { result.current.resetFor('track'); });
    expect(result.current.genes.genes).toEqual(['POMC', 'AGRP']);
    expect(result.current.pathway.selected).toBeNull();
    expect(result.current.pathway.search).toBe('glycolysis');
    expect(result.current.cellSearch).toBe('e9');
    expect(result.current.volcano.logFCThresh).toBe(1.5);
  });

  it('contrast: keeps the genes, the pathway search and the sidebar filter', () => {
    const { result } = renderHook(() => useExplorerSession<{ id: string }>());
    seed(result);
    act(() => { result.current.resetFor('contrast'); });
    expect(result.current.genes.genes).toEqual(['POMC', 'AGRP']);
    expect(result.current.pathway.selected).toBeNull();
    expect(result.current.pathway.search).toBe('glycolysis');
    expect(result.current.cellSearch).toBe('e9');
    expect(result.current.volcano.logFCThresh).toBe(1.5);
  });

  it('keeps the pathway page size through every navigation and through "Clear filters"', () => {
    const { result } = renderHook(() => useExplorerSession<{ id: string }>());
    act(() => { result.current.pathway.setPageSize(250); });
    for (const scope of ['track', 'contrast', 'dataset'] as const) {
      act(() => { result.current.resetFor(scope); });
      expect(result.current.pathway.pageSize).toBe(250);
    }
    act(() => { result.current.pathway.resetFilters(); });
    expect(result.current.pathway.pageSize).toBe(250);
  });

  it('dataset: clears everything selection-shaped, including the sidebar filter', () => {
    const { result } = renderHook(() => useExplorerSession<{ id: string }>());
    seed(result);
    act(() => { result.current.resetFor('dataset'); });
    expect(result.current.genes.genes).toEqual([]);
    expect(result.current.pathway.selected).toBeNull();
    expect(result.current.pathway.search).toBe('');
    expect(result.current.cellSearch).toBe('');
    // Still preserved: the cutoff sweep survives a dataset switch.
    expect(result.current.volcano.logFCThresh).toBe(1.5);
  });
});

describe('useExplorerSession — snapshot and restoreAnalysis are inverses', () => {
  type Session = ReturnType<typeof useExplorerSession<{ id: string }>>;
  const AT_DEFAULTS: AnalysisContext = { contrastId: 'default', defaultContrastId: 'default', chartScale: 'native' };

  function mount() {
    return renderHook(() => useExplorerSession<{ id: string }>());
  }

  it('is undefined when the session, contrast and chart scale are all at their defaults', () => {
    const { result } = mount();
    expect(result.current.snapshot(AT_DEFAULTS)).toBeUndefined();
    // A dataset with no resolvable contrast is at its default too.
    expect(result.current.snapshot({ ...AT_DEFAULTS, contrastId: null, defaultContrastId: null })).toBeUndefined();
  });

  it('a session-wide reset leaves nothing to snapshot', () => {
    const { result } = mount();
    act(() => {
      result.current.genes.add('POMC');
      result.current.pathway.setSearch('glycolysis');
    });
    act(() => { result.current.resetFor('dataset'); });
    expect(result.current.snapshot(AT_DEFAULTS)).toBeUndefined();
  });

  // Each field on its own is enough to make the analysis worth a link.
  const FLIPS: Array<[string, (s: Session) => void, Partial<AnalysisContext>?]> = [
    ['a selected gene', (s) => s.genes.add('POMC')],
    ['the volcano metric', (s) => { s.volcano.selectMetric('fdr'); s.volcano.setSigThresh(METRIC_DEFAULT_SIG_THRESH.pval); }],
    ['the fold-change cutoff', (s) => s.volcano.setLogFCThresh(1)],
    ['the significance cutoff', (s) => s.volcano.setSigThresh(3)],
    ['the pathway search', (s) => s.pathway.setSearch('glycolysis')],
    ['the pathway FDR cutoff', (s) => s.pathway.setFdrThresh(0.05)],
    ['the pathway sort', (s) => s.pathway.setSortKey('pval')],
    ...DB_NAMES.map((db): [string, (s: Session) => void] => [`disabling ${db}`, (s) => s.pathway.setDatabaseEnabled(db, false)]),
    ['a non-default contrast', () => {}, { contrastId: 'other' }],
    ['a non-default chart scale', () => {}, { chartScale: 'log2' }],
  ];

  it.each(FLIPS)('%s alone makes it defined', (_label, flip, context) => {
    const { result } = mount();
    act(() => { flip(result.current); });
    expect(result.current.snapshot({ ...AT_DEFAULTS, ...context })).toBeDefined();
  });

  it('restoring a snapshot into a fresh session reproduces it', () => {
    const source = mount();
    act(() => {
      source.result.current.genes.addMany(['POMC', 'AGRP']);
      source.result.current.volcano.selectMetric('fdr');
      source.result.current.volcano.setLogFCThresh(1.5);
      source.result.current.pathway.setSearch('glycolysis');
      source.result.current.pathway.setDatabaseEnabled('KEGG', false);
      source.result.current.pathway.setFdrThresh(0.1);
      source.result.current.pathway.setSortKey('rawpval');
      // A pathway SELECTION is not part of the analysis: it is re-found in the
      // data the link loads, so it must not leak into the snapshot.
      source.result.current.pathway.select({ id: 'GO:1' });
    });
    const context: AnalysisContext = { contrastId: 'other', defaultContrastId: 'default', chartScale: 'log2' };
    const saved = source.result.current.snapshot(context);
    expect(saved).toBeDefined();
    if (!saved) return;

    const target = mount();
    act(() => { target.result.current.pathway.select({ id: 'GO:2' }); });
    act(() => { target.result.current.restoreAnalysis(saved); });
    expect(target.result.current.snapshot(context)).toEqual(saved);
    expect(target.result.current.pathway.selected).toBeNull();
    // And it survives the trip through the URL's validating parser.
    expect(parseExplorerAnalysis(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
  });

  it('keeps the serialized shape existing links were written in', () => {
    const { result } = mount();
    act(() => { result.current.genes.add('POMC'); });
    // `analysis=` is this object serialized; field names AND order are the
    // public link format (version 1), so this string must not change.
    expect(JSON.stringify(result.current.snapshot({ ...AT_DEFAULTS, contrastId: null }))).toBe(
      '{"version":1,"contrastId":null,"genes":["POMC"],"chartScale":"native",'
      + '"volcano":{"metric":"pval","logFCThresh":0,"sigThresh":2},'
      + '"pathway":{"search":"","dbFilter":{"GO_BP":true,"HALLMARK":true,"KEGG":true,"REACTOME":true},'
      + '"fdrThresh":1,"sortKey":"nes"}}',
    );
  });

  it('does not mint a new snapshot function when only the pathway selection changes', () => {
    const { result } = mount();
    const before = result.current.snapshot;
    act(() => { result.current.pathway.select({ id: 'GO:1' }); });
    expect(result.current.snapshot).toBe(before);
  });
});
