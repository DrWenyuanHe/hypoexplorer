import { beforeEach, describe, expect, it, vi } from 'vitest';
import children from '../search/hypomap/c25Children.json';
import { cellMetrics } from '../search/singlecell/model';
import { atlasFiles, fixtureDatasets, memoryTransport } from './hypomapFixture';

// The mouse HypoMap atlas in the shared cell-atlas shape the species row reads:
// its C25 cell types pooled over the contributing datasets, each dataset a unit. The
// export is not checked in; an 18-dataset fixture, three of them holding the cell types,
// is served through the atlas client's in-memory transport.

const pin = vi.hoisted(() => ({ tag: 'hypomap-atlas-test', archive: '', archiveSha256: '', manifestSha256: '' }));
// The rename table is a script the browser loads; here it is empty.
vi.mock('../data/symbolRenames', async (original) => ({
  ...(await original() as Record<string, unknown>),
  loadSymbolRenames: async () => ({ byMember: new Map() }),
}));
vi.mock('../../hypomap-release.json', () => ({ default: pin }));

const { _resetAtlasCache, _setAtlasTransport, COHORT, HYPOMAP_SOURCE, loadAtlasGene } = await import('../search/hypomap/atlas');
const { c25Detail, HYPOMAP_DATASET_COLORS, loadMouseCells, toCellAtlas } = await import('../search/hypomap/cellAtlas');

const { files, manifestSha256 } = atlasFiles({
  contexts: ['Whole hypothalamus', 'Arcuate hypothalamic nucleus'],
  datasets: fixtureDatasets(18, () => [100, 40])
    .map((ds, i) => ({ ...ds, typeEligible: [[60, 40, 0, 0], [30, 0, 0, 0], [10, 20, 0, 0]][i] ?? [0, 0, 0, 0] })),
  cellTypes: [
    { label: 'C25-2: GLU-2', parent: 'C7-1: GLU' },
    { label: 'C25-9: GABA-1', parent: 'C7-2: GABA' },
    { label: 'C25-11: Empty', parent: 'C7-2: GABA' },
  ],
  genes: [['ENSMUSG1', 'Pomc', 'pro-opiomelanocortin'], ['ENSMUSG2', 'Agrp', 'agouti related neuropeptide'], ['ENSMUSG3', 'Trp53', 'transformation related protein 53'],
    ['ENSMUSG4', 'Agtr1a', ''], ['ENSMUSG5', 'Agtr1b', '']],
  records: { 0: [[[20, 10], [40, 20]], [[5, 4], [10, 8]], ...Array(16).fill(null)] },
  // Dataset 3 lacks Pomc; GLU-2 is detected in 6 of 60 and 0 of 30, GABA-1 in 14 of 40.
  typeRecords: { 0: [[[6, 14, 0, 0], [6, 28, 0, 0]], [[0, 0, 0, 0], [0, 0, 0, 0]], ...Array(16).fill(null)] },
});

beforeEach(() => {
  pin.manifestSha256 = manifestSha256;
  _resetAtlasCache();
  _setAtlasTransport(memoryTransport(files).transport);
});

describe('loadMouseCells', () => {
  it('turns the loaded gene into C25 cell types pooled over the datasets that measured it', async () => {
    const result = await loadMouseCells('pomc');
    if (result.state !== 'ready') throw new Error('Pomc did not load');
    expect(result).toMatchObject({
      atlas: 'hypomap-mouse', gene: { id: 'ENSMUSG1', symbol: 'Pomc' }, level: 'C25', cohort: 'fixture cohort',
      words: { group: 'cell type', parent: 'class', unit: 'dataset', unitId: 'Accession', cells: 'cells' },
      release: { tag: 'hypomap-atlas-test', manifestSha256 }, source: HYPOMAP_SOURCE, exportKind: 'hypomap_cell_types',
    });
    expect(result.levels).toBeUndefined();
    expect(result.units).toHaveLength(18);
    expect(result.units.slice(0, 2)).toEqual([
      { id: 'D01', label: 'Study 1', group: null, color: HYPOMAP_DATASET_COLORS[0] },
      { id: 'D02', label: 'Study 2', group: null, color: HYPOMAP_DATASET_COLORS[1] },
    ]);
    expect(result.units.map(unit => unit.color)).toEqual(HYPOMAP_DATASET_COLORS);
    // A type no dataset holds (Empty, and the unassigned cells) is left out. GLU-2 is a real
    // HypoMap label, so its detail lists its C66 children; the fixture's C25-9 GABA-1 is not.
    expect(result.groups.map(group => [group.key, group.code, group.name, group.parent, group.detail, group.note])).toEqual([
      ['C25-2: GLU-2', 'C25-2', 'GLU-2', 'GLU', c25Detail('C25-2: GLU-2'), null],
      ['C25-9: GABA-1', 'C25-9', 'GABA-1', 'GABA', null, null],
    ]);
    const [glu, gaba] = result.groups;
    expect(glu.byUnit.slice(0, 4)).toEqual([cellMetrics(60, 6, 6), cellMetrics(30, 0, 0), cellMetrics(10, null, null), cellMetrics(0, null, null)]);
    // Study 3 lacks the gene: its 10 cells are not in the pool.
    expect(glu.pooled).toEqual(cellMetrics(90, 6, 6));
    expect(gaba.pooled).toEqual(cellMetrics(40, 14, 28));
    expect(gaba.pooled).toMatchObject({ detection: 35, mean: 2, meanAll: 0.7 });
  });

  it('pools as the HypoMap cell-type view does', async () => {
    const atlas = await loadAtlasGene('Pomc');
    if (atlas.state !== 'ready') throw new Error('Pomc did not load');
    const cells = toCellAtlas(atlas);
    for (const [i, type] of atlas.cellTypes.entries()) {
      const { pooled } = cells.groups[i];
      expect(pooled).toEqual(type.pooled);
    }
    // Every region HypoMap names, with its pooled cells; the unassigned cells are no region.
    expect(cells.regions).toEqual(atlas.namedRegions.map(name => ({ name, pooled: atlas.pooled[name] })));
    expect(cells.regions?.length).toBeGreaterThan(0);
  });

  it('reads a human symbol as its mouse counterpart, and names them where there are several', async () => {
    expect(await loadMouseCells('TP53')).toMatchObject({ state: 'ready', gene: { id: 'ENSMUSG3', symbol: 'Trp53', relation: 'the mouse counterpart of TP53' } });
    expect(await loadMouseCells('AGTR1')).toEqual({ state: 'ambiguous', candidates: ['Agtr1a', 'Agtr1b'] });
  });

  it('passes a miss through', async () => {
    expect(await loadMouseCells('Tac3')).toEqual({ state: 'missing' });
    // Agrp is in the gene list with no record of any cell: every unit is null and the pool has no value.
    const agrp = await loadMouseCells('Agrp');
    if (agrp.state !== 'ready') throw new Error('Agrp did not load');
    expect(agrp.groups.every(group => group.pooled.positive === null)).toBe(true);
  });
});

describe('C25 children', () => {
  it("names each type's C66 clusters by name, largest first, without their codes", () => {
    expect(c25Detail('C25-5: GLU-5')).toBe('Pomc.GLU-5 · Tac2.GLU-5 · Bace2.GLU-5');
    expect(children.c25['C25-5: GLU-5']).toEqual([['C66-19: Pomc.GLU-5', 4655], ['C66-20: Tac2.GLU-5', 2284], ['C66-21: Bace2.GLU-5', 1661]]);
    expect(c25Detail('C25-99: Nothing')).toBeNull();
    expect(c25Detail('constructor')).toBeNull();
  });

  // The H5AD pin in data/hypomap/provenance.json (an analysis file, which explorer tests do not import);
  // c25_children.py refuses any other file.
  it('records the pinned atlas it was counted from, its licence and attribution, and covers every cell once', () => {
    expect(children.source).toEqual({
      datasetVersion: '2408fb24-d43f-42a2-8962-72ad13b899e8', sha256: '1771194977ddfb0f856b6cd0aa1c177a4605e70e64b05798f0396ab9ace00ce0',
    });
    expect(children.licence).toBe('CC BY 4.0');
    expect(children.attribution).toMatch(/Steuernagel .*doi:10\.1038\/s42255-022-00657-y/);
    const pairs = Object.values(children.c25).flat() as [string, number][];
    expect(pairs.reduce((sum, [, cells]) => sum + cells, 0)).toBe(COHORT.cells);
    // Every C66 cluster sits under exactly one C25 type.
    const labels = pairs.map(([label]) => label);
    expect(new Set(labels).size).toBe(labels.length);
    expect(Object.keys(children.c25)).toHaveLength(25);
  });
});
