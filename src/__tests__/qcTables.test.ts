import { describe, expect, it } from 'vitest';
import { NSIG_FDR_THRESHOLD } from '../../scripts/lib/bundleWriter.mjs';
import {
  compositionTables, deTable, fgseaTable, qcKpis, qcVocabulary, reportTable, runDetail, runTable, sizeTable,
  visibleQcSections,
} from '../qc/qcTables';
import type {
  QcComposition, QcDeSummaryRecord, QcRunStatusRecord, QcSection, QcTableSpec, QcVocabulary,
} from '../qc/qcTables';
import { getActiveContrast, trackArmCounts } from '../data/contrasts';
import type { Dataset, DatasetMeta, QcGlobal, RawTrack, ResolvedContrast } from '../types';

function makeMeta(overrides: Partial<DatasetMeta> = {}): DatasetMeta {
  return {
    populations: [],
    labels: {},
    types: {},
    nGenes: {},
    colors: {},
    qcFlags: {},
    ...overrides,
  };
}

function columnLabels<Row>(spec: QcTableSpec<Row>): string[] {
  return spec.columns.map((column) => column.label);
}

const legacyVocabulary: QcVocabulary = qcVocabulary(null, null);

describe('qcVocabulary', () => {
  it('uses resolved contrast arms verbatim', () => {
    const contrast: ResolvedContrast = {
      id: 'hfd-vs-chow',
      baseline: { key: 'chow', label: 'Chow', color: '#123456' },
      caseGroup: { key: 'hfd', label: 'HFD', color: '#654321' },
      supportsPathways: true,
      label: 'HFD vs Chow',
    };
    const v = qcVocabulary(null, contrast);
    expect(v.baseLabel).toBe('Chow');
    expect(v.caseLabel).toBe('HFD');
    // Case first, the order of the contrast's own title.
    expect(v.sampleGroups[0]).toBe(contrast.caseGroup);
    expect(v.sampleGroups[1]).toBe(contrast.baseline);
  });

  it('keeps the legacy arm keys/colors but neutral fallback labels', () => {
    expect(legacyVocabulary).toMatchObject({
      baseLabel: 'Baseline',
      caseLabel: 'Case',
      trackNoun: 'track',
      trackNounPlural: 'tracks',
      trackNounCap: 'Track',
      supportsPathways: true,
      hasDataset: false,
      sampleGroups: [
        { key: 'obese', label: 'Case', color: '#B64342' },
        { key: 'normal', label: 'Baseline', color: '#3775BA' },
      ],
    });
  });

  it('reads noun and pathway support from a dataset', () => {
    const dataset = { trackNoun: 'track', supportsPathways: false } as Dataset;
    expect(qcVocabulary(dataset, null)).toMatchObject({
      trackNoun: 'track',
      trackNounPlural: 'tracks',
      trackNounCap: 'Track',
      supportsPathways: false,
      hasDataset: true,
    });
  });
});

describe('runTable', () => {
  it('maps rows with the original label/message fallbacks', () => {
    const runStatus: QcRunStatusRecord[] = [
      { cluster: 'a', status: 'ok', elapsed_sec: null, message: null },
      { cluster: 'b', status: null, elapsed_sec: 0, message: '' },
    ];
    const spec = runTable(
      { runStatus },
      makeMeta({ labels: { a: '', b: 'Beta' } }),
      legacyVocabulary,
    );
    expect(spec.rows).toEqual([
      { _key: 'a', cluster: 'a', label: 'a', status: 'ok', elapsed: null, message: '' },
      { _key: 'b', cluster: 'b', label: 'Beta', status: null, elapsed: 0, message: '' },
    ]);
  });

  it('shows elapsed/message only when any source row records them', () => {
    const empty = runTable(
      { runStatus: [{ cluster: 'a', elapsed_sec: null, message: null }] },
      makeMeta(),
      legacyVocabulary,
    );
    expect(columnLabels(empty)).toEqual(['Track', 'Label', 'Status']);

    const populated = runTable(
      { runStatus: [{ cluster: 'a', elapsed_sec: 12, message: 'low cells' }] },
      makeMeta(),
      legacyVocabulary,
    );
    expect(columnLabels(populated)).toEqual(['Track', 'Label', 'Status', 'Elapsed (s)', 'Message']);
    expect(populated.columns.find((column) => column.key === 'message')?.sortable).toBe(false);
  });
});

describe('sizeTable', () => {
  it('maps populations and preserves column sort contracts', () => {
    const spec = sizeTable(makeMeta({
      populations: ['full', 'low', 'unknown'],
      labels: { full: '', low: 'Low' },
      qcFlags: {
        full: { nNormal: 3, nObese: 3, is3v3: true, minCells: 0 },
        low: { nNormal: 2, nObese: 3, is3v3: false },
      },
    }), legacyVocabulary);
    expect(spec.rows).toEqual([
      { _key: 'full', cluster: 'full', label: 'full', nNormal: 3, nObese: 3, minCells: 0 },
      { _key: 'low', cluster: 'low', label: 'Low', nNormal: 2, nObese: 3, minCells: null },
      { _key: 'unknown', cluster: 'unknown', label: 'unknown', nNormal: null, nObese: null, minCells: null },
    ]);
    expect(columnLabels(spec)).toEqual([
      'Track', 'Label', 'n Case', 'n Baseline', 'Design', 'Replicate samples',
    ]);

    // By the smaller arm, which is what the printed "3 vs 2" is read for; unknown sizes last.
    const design = spec.columns.find((column) => column.key === 'design');
    expect(spec.rows.map((row) => design?.sortValue?.(row))).toEqual([3, 2, null]);
    expect(design?.sortable).toBeUndefined();
    expect(design?.render).toBeUndefined();
    const samples = spec.columns.find((column) => column.key === 'samples');
    expect(samples?.sortable).toBe(false);
    expect(samples?.render).toBeUndefined();
  });

  // The bundle writer stores 0 for tissue, so a bulk study read "Min cells 0".
  it('has a Min cells column only in a study whose samples are made of cells', () => {
    const spec = (minCells: number) => sizeTable(makeMeta({
      populations: ['a', 'b'],
      qcFlags: { a: { nNormal: 4, nObese: 4, minCells }, b: { nNormal: 4, nObese: 4, minCells: 0 } },
    }), legacyVocabulary);
    expect(columnLabels(spec(0))).not.toContain('Min cells');
    const column = spec(4141).columns.find((c) => c.key === 'minCells');
    expect(spec(4141).rows.map((row) => column?.render?.(row))).toEqual(['4,141', '0']);
  });

  // GSE135639 read "5 and 3" in the header and "8 and 9" in this table: the
  // table quoted each track's pooled pair under every comparison's group names.
  it('gives the sizes of the selected comparison, not the pooled pair', () => {
    const group = (key: string) => ({ key, label: key, color: '#111111' });
    const dataset = {
      defaultTrack: 'whole',
      groups: ['chow_p0', 'chow_p21', 'hfd_p0', 'hfd_p21'].map(group),
      contrasts: [
        { id: 'p21', baseline: 'chow_p21', case: 'hfd_p21', isDefault: true },
        { id: 'chow_age', baseline: 'chow_p0', case: 'chow_p21' },
      ],
    } as unknown as Dataset;
    const meta = makeMeta({
      populations: ['whole'],
      qcFlags: { whole: { nNormal: 8, nObese: 9, is3v3: false, minCells: 0 } },
      groupN: { chow_p0: 3, chow_p21: 5, hfd_p0: 4, hfd_p21: 5 },
    });
    const sizes = (id?: string) => {
      const contrast = getActiveContrast(dataset, id);
      const [row] = sizeTable(meta, qcVocabulary(dataset, contrast), { dataset, contrast }).rows;
      return [row.nObese, row.nNormal];
    };
    expect(sizes()).toEqual([5, 5]);
    expect(sizes('chow_age')).toEqual([5, 3]);
  });
});

// `groupN` counts the default track only, and a track's own pair is two pooled
// arms. Neither may be passed off as another track's size in a comparison.
describe('trackArmCounts', () => {
  const group = (key: string) => ({ key, label: key, color: '#111111' });
  const dataset = {
    defaultTrack: 'arc',
    groups: ['veh', 'drug', 'sham'].map(group),
    contrasts: [
      { id: 'drug', baseline: 'veh', case: 'drug', isDefault: true },
      { id: 'sham', baseline: 'sham', case: 'drug' },
    ],
  } as unknown as Dataset;
  const meta = {
    groupN: { veh: 4, drug: 5, sham: 6 },
    qcFlags: { arc: { nNormal: 4, nObese: 5 }, opc: { nNormal: 3, nObese: 4 } },
  } as unknown as DatasetMeta;
  const byDrug = getActiveContrast(dataset, 'drug');
  const bySham = getActiveContrast(dataset, 'sham');

  it("reads groupN for the default track and the track's own pair for the others", () => {
    expect(trackArmCounts(dataset, byDrug, meta, 'arc')).toEqual({ nBaseline: 4, nCase: 5 });
    expect(trackArmCounts(dataset, byDrug, meta, 'opc')).toEqual({ nBaseline: 3, nCase: 4 });
  });

  it('leaves an arm nothing counts for this track unknown', () => {
    expect(trackArmCounts(dataset, bySham, meta, 'arc')).toEqual({ nBaseline: 6, nCase: 5 });
    expect(trackArmCounts(dataset, bySham, meta, 'opc')).toEqual({ nBaseline: null, nCase: 4 });
  });

  it('trusts no pair in a study whose default track shows the pair is pooled', () => {
    const pooled = { ...meta, qcFlags: { ...meta.qcFlags, arc: { nNormal: 8, nObese: 9 } } } as DatasetMeta;
    expect(trackArmCounts(dataset, byDrug, pooled, 'opc')).toEqual({ nBaseline: null, nCase: null });
  });

  it('counts a loaded track from its own kept samples', () => {
    const track = {
      meta: { groupSamples: { sham: ['s1', 's2'], drug: ['d1', 'd2', 'd3'] } },
      qc: { samplesKept: ['s1', 's2', 'd1', 'd3'] },
    } as unknown as RawTrack;
    expect(trackArmCounts(dataset, bySham, meta, 'opc', track)).toEqual({ nBaseline: 2, nCase: 2 });
  });

  it('is the pooled pair for a study that carries nothing else', () => {
    expect(trackArmCounts(dataset, byDrug, { qcFlags: meta.qcFlags }, 'opc')).toEqual({ nBaseline: 3, nCase: 4 });
  });
});

describe('deTable', () => {
  it('uses presence gates and appends the Lei column only under showAll', () => {
    const deSummary: QcDeSummaryRecord[] = [
      { cluster: 'geo', cluster_label: 'GEO', nGenes: 100, nSig: 3 },
      { cluster: 'rich', clusterLabel: 'Rich row', n_DEG_FDR05_LeiThresh: 7, top5_up: 'A' },
    ];
    const hidden = deTable({ deSummary }, makeMeta(), legacyVocabulary, { query: 'geo', showAll: false });
    expect(hidden.rows.map((row) => row.cluster)).toEqual(['geo']);
    expect(hidden.hasExtraColumns).toBe(true);
    expect(columnLabels(hidden)).not.toContain('DEG (Lei thresh)');

    const shown = deTable({ deSummary }, makeMeta(), legacyVocabulary, { query: 'geo', showAll: true });
    expect(shown.rows.map((row) => row.cluster)).toEqual(['geo']);
    expect(columnLabels(shown)).toContain('DEG (Lei thresh)');
    expect(columnLabels(shown)).toContain('Top 5 ↑');
  });

  it('keeps a GEO-shaped summary to Genes/Sig and filters cluster or label case-insensitively', () => {
    const qc = {
      deSummary: [
        { cluster: 'alpha', cluster_label: 'First track', nGenes: 10, nSig: 2 },
        { cluster: 'BETA', cluster_label: 'Second track', nGenes: 20, nSig: 4 },
      ],
    };
    const all = deTable(qc, makeMeta(), legacyVocabulary, { query: '', showAll: true });
    expect(columnLabels(all)).toEqual(['Track', 'Label', 'Genes tested', 'Sig. (FDR < 0.05)']);
    // The heading states the one rule the bundle writer counts deSummary.nSig with.
    expect(columnLabels(all)).toContain(`Sig. (FDR < ${NSIG_FDR_THRESHOLD})`);
    expect(deTable(qc, makeMeta(), legacyVocabulary, { query: 'ALP', showAll: false }).rows[0].cluster).toBe('alpha');
    expect(deTable(qc, makeMeta(), legacyVocabulary, { query: 'second', showAll: false }).rows[0].cluster).toBe('BETA');
  });

  it('writes its counts as the page header does, and still sorts them as numbers', () => {
    const spec = deTable({
      deSummary: [{ cluster: 'a', nGenes: 22463, nSig: 1069, n_DEG_FDR05_lfc025: 0, n_DEG_fragile_LOO: null }],
    }, makeMeta(), legacyVocabulary, { query: '', showAll: true });
    const cell = (key: string) => spec.columns.find((c) => c.key === key)?.render?.(spec.rows[0]);
    expect(['nGenes', 'nSig', 'nDEG_lfc025'].map(cell)).toEqual(['22,463', '1,069', '0']);
    expect(spec.rows[0].nGenes).toBe(22463);
  });

  it('preserves the DE nullish label chain, including an empty-string label', () => {
    const spec = deTable({
      deSummary: [
        { cluster: 'a', cluster_label: '', clusterLabel: 'ignored' },
        { cluster: 'b', clusterLabel: 'Legacy label' },
        { cluster: 'c' },
      ],
    }, makeMeta({ labels: { c: 'Meta label' } }), legacyVocabulary, { query: '', showAll: false });
    expect(spec.rows.map((row) => row.label)).toEqual(['', 'Legacy label', 'Meta label']);
  });

  it('shows the reviewed track label of its own dataset only', () => {
    const qc = { deSummary: [{ cluster: 'arcuate', clusterLabel: 'Arcuate nucleus (ARC)' }] };
    const label = (datasetId: string) => deTable(qc, makeMeta(), legacyVocabulary, { query: '', showAll: false, datasetId }).rows[0].label;
    expect(label('mouse_arc_kcnb1_gse246918')).toBe('Whole hypothalamus');
    expect(label('mouse_arc_pyy_glp1_gse160802')).toBe('Arcuate nucleus (ARC)');
  });
});

describe('fgseaTable', () => {
  it('filters aggregated rows and appends four 0.25 columns under showAll', () => {
    const qc = {
      fgseaSummary: [
        { cluster: 'a', cluster_label: 'Alpha', collection: 'hallmark', padj: 0.01 },
        { cluster: 'b', cluster_label: 'Beta', collection: 'kegg', padj: 0.2 },
      ],
    };
    const base = fgseaTable(qc, makeMeta(), legacyVocabulary, { query: 'ALPHA', showAll: false });
    expect(base.rows.map((row) => row.cluster)).toEqual(['a']);
    expect(base.columns).toHaveLength(6);
    const all = fgseaTable(qc, makeMeta(), legacyVocabulary, { query: '', showAll: true });
    expect(all.columns).toHaveLength(10);
    expect(columnLabels(all).slice(-4)).toEqual([
      'Hallmark (0.25)', 'KEGG (0.25)', 'GO:BP (0.25)', 'Reactome (0.25)',
    ]);
  });

  it('has data by what the study carries, not by what the search leaves', () => {
    const fgseaSummary = [{ cluster: 'a', collection: 'hallmark', padj: 0.01 }];
    const table = (qc: QcGlobal) => fgseaTable(qc, makeMeta(), legacyVocabulary, { query: 'zzz', showAll: false });
    expect(table({ fgseaSummary })).toMatchObject({ rows: [], hasData: true });
    expect(table({ fgseaSummary: [] }).hasData).toBe(false);
  });
});

describe('compositionTables', () => {
  it('strips a shared sample prefix and formats counts/proportions as strings', () => {
    const composition: QcComposition = {
      countsWide: [{ cluster: 'a', DONOR_R1: 1.6, DONOR_R2: 'missing' }],
      propsWide: [{ cluster: 'a', DONOR_R1: 0.126 }],
    };
    const qc: QcGlobal = { composition };
    const counts = compositionTables(qc, makeMeta(), 'counts');
    expect(columnLabels(counts.wide)).toEqual(['cluster', 'R1', 'R2']);
    expect(counts.wide.columns[1].render?.(counts.wide.rows[0])).toBe('2');
    expect(counts.wide.columns[2].render?.(counts.wide.rows[0])).toBe('missing');

    const props = compositionTables(qc, makeMeta(), 'props');
    expect(props.wide.columns[1].render?.(props.wide.rows[0])).toBe('0.13');
  });

  it('formats daQuasi labels and small/ordinary numbers with the legacy policy', () => {
    const result = compositionTables({
      composition: { daQuasiAll: [{ cluster: 'a', p_value: 0.00012, effect_size: 1.23456 }] },
    }, makeMeta(), 'counts');
    expect(columnLabels(result.daQuasi)).toEqual(['cluster', 'p value', 'effect size']);
    expect(result.daQuasi.columns[1].render?.(result.daQuasi.rows[0])).toBe('1.20e-4');
    expect(result.daQuasi.columns[2].render?.(result.daQuasi.rows[0])).toBe('1.2346');
  });

  it('prints cell and sample counts whole, and nothing else', () => {
    const qc = { composition: {
      countsWide: [{ cluster: 'a', s1: 8117 }],
      daQuasiAll: [{ cluster: 'a', n_samples: 6, p_value: 1 }],
    } };
    const { wide, daQuasi } = compositionTables(qc, makeMeta(), 'counts');
    expect(wide.columns[1].render?.(wide.rows[0])).toBe('8,117');
    expect(daQuasi.columns.slice(1).map((c) => c.render?.(daQuasi.rows[0]))).toEqual(['6', '1.0000']);
  });

  it('keeps hasData mode-dependent while daQuasi data applies to either mode', () => {
    const countsOnly = { composition: { countsWide: [{ cluster: 'a', s1: 1 }] } };
    expect(compositionTables(countsOnly, makeMeta(), 'counts').hasData).toBe(true);
    expect(compositionTables(countsOnly, makeMeta(), 'props').hasData).toBe(false);
    expect(compositionTables({ composition: {} }, makeMeta(), 'counts').hasData).toBe(false);
    expect(compositionTables(
      { composition: { daQuasiAll: [{ cluster: 'a', p: 1 }] } },
      makeMeta(),
      'props',
    ).hasData).toBe(true);
  });
});

describe('reportTable', () => {
  it('includes every population and preserves || fallbacks for labels/filenames', () => {
    const spec = reportTable(makeMeta({
      populations: ['a', 'b'],
      labels: { a: '', b: 'Beta' },
      qaReportFilenames: { a: '', b: 'beta.pdf' },
    }), legacyVocabulary);
    expect(spec.rows).toEqual([
      { _key: 'a', cluster: 'a', label: 'a', filename: null },
      { _key: 'b', cluster: 'b', label: 'Beta', filename: 'beta.pdf' },
    ]);
    expect(spec.columns.find((column) => column.key === 'filename')?.sortable).toBe(false);
  });
});

describe('qcKpis', () => {
  it('counts statuses, and every population without a QA filename', () => {
    expect(qcKpis({
      runStatus: [
        { cluster: 'a', status: 'ok' },
        { cluster: 'b', status: 'error' },
        { cluster: 'c', status: '' },
        { cluster: 'd' },
      ],
    }, makeMeta({
      populations: ['a', 'b'],
      qaReportFilenames: { a: '', b: 'b.pdf' },
    }), [])).toMatchObject({ pops: 2, runs: 4, statusOk: 1, statusFail: 1, failedLeftOut: 0, noQa: 1 });
  });

  // Most bundles leave the filename map empty: the card said 0 above a table
  // whose every row said "No QA report".
  it('counts the same missing reports the reports table lists', () => {
    const meta = makeMeta({ populations: ['a', 'b', 'c'], qaReportFilenames: {} });
    const listed = reportTable(meta, legacyVocabulary).rows.filter((r) => !r.filename).length;
    expect(listed).toBe(3);
    expect(qcKpis({}, meta, []).noQa).toBe(listed);
  });

  // The atlas ran 63 clusters and kept 60: "60 ran OK, 3 failed" of 60 did not add up.
  it('says when the failed runs are not among the tracks shown', () => {
    const v = qcVocabulary({ trackNoun: 'population', supportsPathways: true } as Dataset, null);
    const meta = makeMeta({ populations: ['a', 'b'] });
    const detail = (runStatus: QcRunStatusRecord[]) => runDetail(qcKpis({ runStatus }, meta, []), v);
    const ok = [{ cluster: 'a', status: 'ok' }, { cluster: 'b', status: 'ok' }];
    expect(detail(ok)).toBe('0 failed (no DE/FGSEA)');
    expect(detail([...ok, { cluster: 'x', status: 'error' }])).toBe('Of 3 populations run; 1 failed and is not in this study');
    expect(detail([...ok, { cluster: 'x', status: 'error' }, { cluster: 'y', status: 'error' }]))
      .toBe('Of 4 populations run; 2 failed and are not in this study');
    expect(detail([ok[0], { cluster: 'b', status: 'error' }])).toBe('Of 2 populations run; 1 failed (no DE/FGSEA)');
    expect(detail([])).toBe('No run status recorded');
  });

  it('uses the shared low-power rule', () => {
    const meta = makeMeta({
      populations: ['dropped', 'balanced', 'unknown'],
      qcFlags: {
        dropped: { is3v3: false, nNormal: 2, nObese: 3 },
        balanced: { is3v3: false, nNormal: 7, nObese: 8 },
      },
    });
    expect(qcKpis({}, meta, sizeTable(meta, legacyVocabulary).rows)).toMatchObject({ lowPower: 1, sizesUnknown: 1 });
  });
});

describe('visibleQcSections', () => {
  it('returns four sections for bulk, six for legacy, and composition when dataset data exists', () => {
    const bulk = qcVocabulary({ trackNoun: 'track', supportsPathways: false } as Dataset, null);
    const none = { fgsea: false, composition: false };
    const bulkSections: QcSection[] = visibleQcSections(bulk, none);
    expect(bulkSections.map((section) => section.id)).toEqual(['runs', 'sizes', 'de', 'reports']);
    expect(visibleQcSections(legacyVocabulary, none)).toHaveLength(6);
    expect(visibleQcSections(bulk, { ...none, composition: true }).map((section) => section.id)).toEqual([
      'runs', 'sizes', 'de', 'composition', 'reports',
    ]);
    // Pathway support alone is not a summary: 161 of 162 studies store none.
    const pathways = qcVocabulary({ trackNoun: 'track', supportsPathways: true } as Dataset, null);
    expect(visibleQcSections(pathways, none).map((section) => section.id)).toEqual(['runs', 'sizes', 'de', 'reports']);
    expect(visibleQcSections(pathways, { ...none, fgsea: true }).map((section) => section.id)).toContain('fgsea');
  });
});
