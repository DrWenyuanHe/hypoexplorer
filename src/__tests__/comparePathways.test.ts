import { describe, it, expect } from 'vitest';
import { buildPopData } from '../data/buildPopData';
import {
  comparePathwayMatrix, leadingEdgeOverlap, leadingEdgeSheets, pathwayAbsence, pathwayMatrixRows,
  type PathwayColumnInput, type PathwaySource,
} from '../compare/comparePathways';
import { POPULATION_NOUN, type CompareColumn } from '../compare/compareColumns';
import { getActiveContrast } from '../data/contrasts';
import {
  MACAQUE_CONTRAST, MACAQUE_DATASET, MULTICONTRAST_DATASET_FIXTURE, MULTICONTRAST_TRACK_FIXTURE, POP_E9_FIXTURE,
} from './fixtures';
import type { PopData, RawTrack } from '../types';

// The pathway matrix's one rule: a column whose enrichment table was not read
// is never in it, because there an absent pathway reads "not detected".

const withPathways = buildPopData(POP_E9_FIXTURE, MACAQUE_DATASET, MACAQUE_CONTRAST) as PopData;
// The same track before its pathway sibling has landed: the bundle is ready,
// its pathway list is empty.
const { pathways: _dropped, ...bare } = POP_E9_FIXTURE;
const withoutPathways = buildPopData(bare as RawTrack, MACAQUE_DATASET, MACAQUE_CONTRAST) as PopData;
// A table that was read and has no rows: every database present, none listing a pathway.
const emptyTable = buildPopData(
  { ...bare, pathways: { GO_BP: [], HALLMARK: [], KEGG: [], REACTOME: [] } } as RawTrack,
  MACAQUE_DATASET, MACAQUE_CONTRAST,
) as PopData;
// A legacy default-only sibling on a multi-contrast study, read under a
// NON-default comparison: the default block is not this comparison's table.
const { pathwaysByContrast: _perContrast, ...legacy } = MULTICONTRAST_TRACK_FIXTURE;
const noTableForComparison = buildPopData(
  legacy as RawTrack, MULTICONTRAST_DATASET_FIXTURE, getActiveContrast(MULTICONTRAST_DATASET_FIXTURE, 'refed_vs_fed'),
) as PopData;

const column = (key: string): CompareColumn => ({ key, label: key, color: '#000', qc: null });

const ready = (popData: PopData | null, over: Partial<PathwaySource> = {}): PathwaySource => ({
  status: 'ready', pathwaysSettled: true, dataset: { supportsPathways: true }, popData, ...over,
});

const input = (key: string, source: PathwaySource): PathwayColumnInput => ({ column: column(key), source });

describe('pathwayAbsence', () => {
  it.each<[string, PathwaySource, ReturnType<typeof pathwayAbsence>]>([
    ['read, with pathways', ready(withPathways), null],
    ['still loading', ready(null, { status: 'loading', pathwaysSettled: false }), 'loading'],
    ['failed', ready(null, { status: 'failed' }), 'failed to load'],
    ['naming a track the dataset lacks', ready(null, { status: 'unknown-track' }), 'track not in this dataset'],
    ['a dataset with no enrichment', ready(withoutPathways, { dataset: { supportsPathways: false } }), 'no enrichment results'],
    ['a dataset this build does not know', ready(null, { status: 'failed', dataset: null }), 'failed to load'],
    // The case the Compare tab used to miss: ready, but the sibling is in flight.
    ['ready while its pathways are in flight', ready(withoutPathways, { pathwaysSettled: false }), 'loading pathways…'],
    ['settled with an empty enrichment table', ready(emptyTable), 'no enrichment results'],
    // No block at all is absent, not empty.
    ['settled holding no enrichment table', ready(withoutPathways), 'no enrichment table for this comparison'],
    ['a legacy default-only table under another comparison', ready(noTableForComparison), 'no enrichment table for this comparison'],
  ])('%s', (_name, source, expected) => {
    expect(pathwayAbsence(source)).toBe(expected);
  });
});

describe('comparePathwayMatrix', () => {
  it('holds a column whose pathways are in flight out of the matrix, as a wait rather than an absence', () => {
    const matrix = comparePathwayMatrix([
      input('e9', ready(withPathways)),
      input('i23', ready(withoutPathways, { pathwaysSettled: false })),
    ]);
    expect(matrix.columns.map((c) => c.key)).toEqual(['e9']);
    expect(matrix.absent).toEqual([]);
    expect(matrix.pending).toBe(1);
    // No row carries an entry for, or a blank cell for, the held-out column.
    for (const row of matrix.rows) expect(Object.keys(row.pops)).toEqual(['e9']);
    expect(Object.keys(pathwayMatrixRows(matrix, matrix.rows)[0])).not.toContain('i23_NES');
  });

  it('lists settled columns as left out, and counts none as pending', () => {
    const matrix = comparePathwayMatrix([
      input('e9', ready(null, { status: 'failed' })),
      input('i23', ready(emptyTable)),
    ]);
    expect(matrix.columns).toEqual([]);
    expect(matrix.absent.map((a) => a.reason)).toEqual(['failed to load', 'no enrichment results']);
    expect(matrix.pending).toBe(0);
  });

  it('keeps same-named pathways from different databases apart', () => {
    const track: RawTrack = {
      ...POP_E9_FIXTURE,
      pathways: {
        GO_BP: [{ pathway: 'Glycolysis', pval: 0.01, padj: 0.05, NES: 1.5, size: 10, leadingEdge: ['POMC'] }],
        HALLMARK: [{ pathway: 'Glycolysis', pval: 0.02, padj: 0.06, NES: -2, size: 10, leadingEdge: ['POMC'] }],
        KEGG: [], REACTOME: [],
      },
    };
    const pd = buildPopData(track, MACAQUE_DATASET, MACAQUE_CONTRAST) as PopData;
    const matrix = comparePathwayMatrix([input('e9', ready(pd))]);
    expect(matrix.rows.map((r) => [r.db, r.pathway, r.maxAbsNES])).toEqual(
      expect.arrayContaining([['GO_BP', 'Glycolysis', 1.5], ['HALLMARK', 'Glycolysis', 2]]),
    );
    expect(matrix.rows).toHaveLength(2);
  });

  it('writes a blank only for a column that was read and has no row for the pathway', () => {
    const track: RawTrack = {
      ...POP_E9_FIXTURE,
      pathways: { GO_BP: [{ pathway: 'ONLY_HERE', pval: 0.01, padj: 0.02, NES: 1, size: 5, leadingEdge: [] }], HALLMARK: [], KEGG: [], REACTOME: [] },
    };
    const other = buildPopData(track, MACAQUE_DATASET, MACAQUE_CONTRAST) as PopData;
    const matrix = comparePathwayMatrix([input('e9', ready(withPathways)), input('i23', ready(other))]);
    const row = matrix.rows.find((r) => r.pathway === 'GOBP_NEURON_DIFFERENTIATION');
    expect(row && pathwayMatrixRows(matrix, [row])[0]).toEqual({
      Pathway: 'GOBP_NEURON_DIFFERENTIATION', DB: 'GO_BP', Size: 20,
      e9_NES: 1.8, e9_padj: 0.05, i23_NES: '', i23_padj: '',
    });
  });
});

describe('leadingEdgeOverlap', () => {
  it('counts a gene across columns case-insensitively, most shared first', () => {
    const mouse: RawTrack = {
      ...POP_E9_FIXTURE,
      pathways: {
        GO_BP: [{ pathway: 'GOBP_NEURON_DIFFERENTIATION', pval: 0.2, padj: 0.3, NES: -1.2, size: 20, leadingEdge: ['Pomc'] }],
        HALLMARK: [], KEGG: [], REACTOME: [],
      },
    };
    const pd = buildPopData(mouse, MACAQUE_DATASET, MACAQUE_CONTRAST) as PopData;
    const matrix = comparePathwayMatrix([input('e9', ready(withPathways)), input('mouse', ready(pd))]);
    const row = matrix.rows.find((r) => r.pathway === 'GOBP_NEURON_DIFFERENTIATION');
    if (!row) throw new Error('row missing');
    const overlap = leadingEdgeOverlap(matrix, row);
    expect(overlap).toEqual([
      { gene: 'POMC', count: 2, pops: ['e9', 'mouse'] },
      { gene: 'TBX3', count: 1, pops: ['e9'] },
    ]);

    const { genes } = leadingEdgeSheets(matrix, row, overlap, POPULATION_NOUN);
    expect(genes[0]).toMatchObject({ Gene: 'POMC', Pops: '2/2', e9_logFC: 1.2, e9_InLeadingEdge: 'Yes', mouse_InLeadingEdge: 'Yes' });
    expect(genes[1]).toMatchObject({ Gene: 'TBX3', Pops: '1/2', mouse_InLeadingEdge: 'No' });
  });
});
