import { describe, expect, it } from 'vitest';
import type { CellAtlasReady, CellGroup, CellMetrics } from '../search/singlecell/model';
import { cellMetrics } from '../search/singlecell/model';
import {
  cellTypeAnswer, cellTypeWhere, classLabel, classWords, humanRegionAnswer, humanRegionWhere, humanRegionWords, namedForGene, regionAnswer, whereOf,
} from '../search/singlecell/where';
import { HYPOMAP_SOURCE } from '../search/hypomap/atlas';

// The words the species tiles and the search lines lead with: which cell type or region a
// source finds a gene in, and the states that must not be mistaken for one another.

const group = (name: string, pooled: CellMetrics, parent: string | null = 'C7-1: GLU', detail: string | null = null): CellGroup =>
  ({ key: name, code: name, name, parent, detail, note: null, pooled, byUnit: [pooled] });
/** 1,000 cells, `percent` of them detecting the gene, with this mean over all cells. */
const cells = (percent: number, mean = percent / 50) => cellMetrics(1000, percent * 10, mean * 1000);

function atlas(groups: CellGroup[], regions?: [string, CellMetrics][]): CellAtlasReady {
  return {
    state: 'ready', atlas: 'hypomap-mouse', gene: { id: 'ENSMUSG1', symbol: 'Trh' }, level: 'C25',
    words: { group: 'cell type', parent: 'class', unit: 'dataset', unitId: 'Accession', cells: 'cells' }, units: [], groups,
    regions: regions?.map(([name, pooled]) => ({ name, pooled })),
    release: { tag: 'fixture', manifestSha256: 'ab'.repeat(32) }, cohort: 'fixture', source: HYPOMAP_SOURCE, exportKind: 'hypomap_cell_types',
  };
}
const places = (...values: number[]) => values.map((value, i) => ({ key: `r${i}`, value }));

describe('whereOf', () => {
  it('ranks values in source order for ties and keeps measured zeros separate from missing values', () => {
    expect(whereOf(places(0.8, 0.9, 0.9, 0))).toMatchObject({
      state: 'highest', ranked: [{ key: 'r1' }, { key: 'r2' }, { key: 'r0' }, { key: 'r3' }],
    });
    expect(whereOf(places(0, 0, 0)).state).toBe('none');
    expect(whereOf([])).toEqual({ state: 'unmeasured', ranked: [] });
  });
});

describe('cell types', () => {
  it('names the class and finer cluster alongside the measured counts for the whole type', () => {
    const ready = atlas([group('GABA-3', cells(18), 'C7-2: GABA'), group('GLU-2', cells(26), 'C7-1: GLU', 'Sim1.GLU-2 · Trh.GLU-2')]);
    expect(cellTypeAnswer(ready, 'TRH')).toEqual({ lead: 'Glutamatergic neurons', rest: 'GLU-2 (includes Trh.GLU-2) · 260/1,000 cells (26.00%)' });
    expect(namedForGene(group('GLU-2', cells(1), null, 'Trhr.GLU-2'), 'TRH')).toBeNull();
  });

  it('reports the top measured percentage regardless of sample size or the means in other groups', () => {
    const ready = atlas([group('A', cells(96, 3.4)), group('B', cells(80, 2)), group('Rare', cellMetrics(1, 1, 1))]);
    expect(cellTypeWhere(ready).ranked.map(g => g.key)).toEqual(['Rare', 'A', 'B']);
    expect(cellTypeAnswer(ready, 'ACTB').rest).toBe('Rare · 1/1 cells (100.00%)');
  });

  it('keeps low detection, measured zeros and a missing feature apart', () => {
    const two = (a: CellMetrics, b: CellMetrics) => cellTypeAnswer(atlas([group('A', a), group('B', b)]), 'HOTAIR');
    expect(two(cells(0.2), cells(0.1)).rest).toBe('A · 2/1,000 cells (0.20%)');
    expect(two(cells(0), cells(0))).toEqual({ lead: '0/2,000 cells (0.00%)', rest: 'across 2 cell types' });
    expect(two(cells(0), cellMetrics(1000, null, null))).toEqual({ lead: '0/1,000 cells (0.00%)', rest: 'across 1 cell type' });
    expect(two(cellMetrics(1000, null, null), cellMetrics(0, 0, 0))).toEqual({ lead: 'No cell type has a value', rest: null });
  });

  it('shows a class it has no words for as the atlas writes it, and a type without a class by its name', () => {
    expect([classWords('C7-4: Oligo+Precursor'), classWords('Immune/Vascular'), classWords('C7-9: New'), classWords(null)])
      .toEqual(['oligodendrocytes and precursors', 'immune and vascular cells', 'New', null]);
    expect(cellTypeAnswer(atlas([group('GLU-2', cells(26), null)]), 'TRH')).toEqual({ lead: 'GLU-2', rest: '260/1,000 cells (26.00%)' });
  });

  it('gives a type its class in words only where the name does not say it already', () => {
    const label = (name: string, parent: string | null) => classLabel(group(name, cells(1), parent));
    expect(label('GLU-5', 'C7-1: GLU')).toBe('glutamatergic neurons');
    expect(label('Oligodendrocytes', 'C7-4: Oligo+Precursor')).toBeNull();
    expect([label('Immune', 'C7-5: Immune'), label('Immune-Trbc1', 'C7-5: Immune')]).toEqual([null, null]);
    expect(label('GLU-5', null)).toBeNull();
  });
});

describe('regions in words', () => {
  const found = [group('GLU-2', cells(26)), group('GABA-3', cells(5)), group('Astro', cells(2))];

  it('ranks all measured regions independently and distinguishes no data from measured zeros', () => {
    const regions: [string, CellMetrics][] = [['Zona incerta', cells(12)], ['Arcuate hypothalamic nucleus', cells(33.1)], ['Tuberal nucleus', cellMetrics(99, 99, 99)]];
    expect(regionAnswer(atlas(found, regions))).toEqual({ lead: 'Tuberal nucleus', rest: '99/99 cells (100.00%)' });
    expect(regionAnswer(atlas(found))).toBeNull();
    expect(regionAnswer(atlas(found, [['A', cellMetrics(0, 0, 0)]]))).toEqual({ lead: 'No region has a value', rest: null });
    expect(regionAnswer(atlas(found, [['A', cells(0)]]))).toEqual({ lead: '0/1,000 cells (0.00%)', rest: 'across 1 region' });
    expect(regionAnswer(atlas([group('A', cells(0.2))], [['Zona incerta', cells(0.3)]])))
      .toEqual({ lead: 'Zona incerta', rest: '3/1,000 cells (0.30%)' });
  });

  it('names a human Visium region in words with its key, unassigned spots aside', () => {
    const region = (key: string, value: number) => ({ key, value, unassigned: key === 'Unassigned' });
    const answer = (...regions: [string, number][]) => humanRegionAnswer(humanRegionWhere(regions.map(([key, value]) => region(key, value))));
    expect(answer(['Unassigned', 9000], ['LH 2', 1310.4], ['PVN', 70], ['VMH', 1])).toEqual({ lead: 'Lateral hypothalamus (LH 2)', rest: '1,310\u00a0CPM' });
    expect(answer(['Vascular', 135.5], ['PVN', 9], ['VMH', 1])).toEqual({ lead: 'Vascular cluster', rest: '136\u00a0CPM' });
    expect(answer(['OT', 90], ['PVN', 80], ['VMH', 70])).toEqual({ lead: 'Optic tract (OT)', rest: '90.0\u00a0CPM' });
    expect(answer(['PVN', 0.4], ['VMH', 0.1])).toEqual({ lead: 'Paraventricular nucleus (PVN)', rest: '0.40\u00a0CPM' });
    expect(answer(['PVN', 0], ['VMH', 0])).toEqual({ lead: '0 CPM', rest: 'across 2 regions' });
    expect(answer(['Unassigned', 5])).toEqual({ lead: 'No region has a value', rest: null });
    expect(humanRegionWords('Thalamus 1')).toBe('Thalamus 1 cluster');
  });
});
