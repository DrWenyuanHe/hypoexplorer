import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildSymbolRenames, type SymbolRenames } from '../data/symbolRenames';
import { cellMetrics, rankCellGroups, teaserGroups, unitGroupMetrics } from '../search/singlecell/model';
import { type CellAtlasSpec, cellAtlasFiles, cellMemoryTransport } from './cellAtlasFixture';

// The macaque atlas client over a schema-3 fixture with the real cohort's shape: six
// animals (three Normal, three Obese), 60 registered populations holding 343,111 of the
// 346,100 nuclei (the rest are e27, e47 and h46). Four populations carry the real nuclei
// counts and POMC detections; e36 has an animal under the DE's 15-nucleus floor. TRAF3IP1
// is stored under its previous HGNC symbol, with MIPT3 as its alias. The HGNC rename
// table is mocked.

const pin = vi.hoisted(() => ({ tag: 'macaque-atlas-test', archive: '', archiveSha256: '', manifestSha256: '' }));
vi.mock('../../macaque-atlas-release.json', () => ({ default: pin }));
const renames = vi.hoisted(() => ({ table: { byMember: new Map() } as SymbolRenames | null }));
vi.mock('../data/symbolRenames', async (importOriginal) => ({
  ...(await importOriginal() as Record<string, unknown>),
  loadSymbolRenames: async () => renames.table,
}));

const {
  _resetMacaqueAtlas, _setMacaqueTransport, loadMacaqueCells, MACAQUE_COHORT, MACAQUE_MIN_CELLS, MACAQUE_SOURCE,
} = await import('../search/macaqueAtlas/atlas');

const ANIMALS = ['S001', 'S002', 'S003', 'S004', 'S005', 'S006'];
const NAMED = [
  // key, name, class, nuclei per animal (as provenance.json publishes them), synthetic POMC detected
  // per animal (the real per-animal counts are not committed), mean when detected
  ['e9', 'POMC/TBX3', 'Glutamatergic', [2638, 2238, 1425, 840, 811, 1903], [1500, 1600, 1000, 600, 500, 1200], 3],
  ['i23', 'AGRP/MCTP2', 'GABAergic', [1433, 1043, 1092, 594, 467, 764], [200, 200, 100, 300, 100, 100], 1.5],
  ['TanyB', 'Tanycyte B', 'Non-neuronal', [2527, 557, 1684, 3322, 2123, 769], [400, 100, 200, 1700, 200, 100], 2],
  ['e36', 'CARTPT/GHR', 'Glutamatergic', [13, 421, 749, 216, 466, 366], [2, 50, 30, 10, 20, 10], 1.5],
] as const;
// Per animal: nuclei in the registered populations (the last fixture population takes the
// remainder), and in the three labels the registry leaves out.
const REGISTERED = [60436, 59539, 51246, 42739, 52788, 76363];
const UNREGISTERED = { e27: [2616, 223, 9, 2, 2, 12], e47: [2, 8, 4, 3, 3, 3], h46: [33, 17, 17, 12, 11, 12] };
const sum = (values: readonly number[]) => values.reduce((total, n) => total + n, 0);

function macaqueSpec(change: Partial<CellAtlasSpec> = {}): CellAtlasSpec {
  const groups = [
    ...NAMED.map(([key, name, parent]) => ({ key, code: key, name, parent })),
    ...Array.from({ length: 56 }, (_, i) => ({ key: `p${i}`, code: `p${i}`, name: `Population ${i}`, parent: 'Non-neuronal' })),
  ];
  const eligible = ANIMALS.map((_, u) => {
    const row = groups.map((_, g) => (g < NAMED.length ? NAMED[g][3][u] : 50));
    row[row.length - 1] += REGISTERED[u] - sum(row);
    return row;
  });
  const pomc = ANIMALS.map((_, u): [number[], number[]] => [
    groups.map((_, g) => (g < NAMED.length ? NAMED[g][4][u] : 0)),
    groups.map((_, g) => (g < NAMED.length ? NAMED[g][4][u] * NAMED[g][5] : 0)),
  ]);
  return {
    atlas: 'macaque-atlas',
    units: ANIMALS.map((id, u) => ({ id: `HCA_Macaque001_${id}`, label: `${id} (${u < 3 ? 'Normal' : 'Obese'})`, group: u < 3 ? 'Normal' : 'Obese' })),
    groups,
    eligible,
    genes: [['POMC', 'POMC', ''], ['AGRP', 'AGRP', ''], ['ar', 'ar', ''], ['IL-5R alpha', 'IL-5R alpha', ''], ['OLDSYM', 'OLDSYM', ''],
      ['TRAF3IP1', 'TRAF3IP1', '']],
    aliases: { mipt3: [5] },
    // S003 has no AGRP feature: null, never 0.
    records: { 0: pomc, 1: ANIMALS.map((_, u): [number[], number[]] | null => (u === 2 ? null : [groups.map(() => 0), groups.map(() => 0)])) },
    atlasCells: 346_100,
    cellNoun: 'nuclei',
    level: 'registered',
    cohort: 'Lei et al. 2024 macaque hypothalamus snRNA-seq (CNP0003785)',
    extra: { min_cells: 15, unregistered: UNREGISTERED },
    ...change,
  };
}

function serve(spec = macaqueSpec(), fail?: Set<string>) {
  const { files, manifestSha256 } = cellAtlasFiles(spec);
  pin.manifestSha256 = manifestSha256;
  const served = cellMemoryTransport(files, fail);
  _setMacaqueTransport(served.transport);
  return { ...served, files };
}

async function ready(symbol = 'Pomc') {
  const result = await loadMacaqueCells(symbol);
  if (result.state !== 'ready') throw new Error(`${symbol} did not load: ${result.state}`);
  return result;
}

beforeEach(() => {
  _resetMacaqueAtlas();
  renames.table = { byMember: new Map() };
});

describe('loadMacaqueCells', () => {
  it('reads Pomc as the stored POMC, with the six animals coloured by the registry groups', async () => {
    serve();
    const atlas = await ready('Pomc');
    expect(atlas).toMatchObject({
      atlas: 'macaque-atlas', gene: { id: 'POMC', symbol: 'POMC' }, level: 'registered',
      words: { group: 'population', parent: 'class', unit: 'animal', unitId: 'Animal ID', cells: 'nuclei' },
      release: { tag: 'macaque-atlas-test', manifestSha256: pin.manifestSha256 }, source: MACAQUE_SOURCE,
      exportKind: 'macaque_atlas_cell_types', cohort: 'Lei et al. 2024 macaque hypothalamus snRNA-seq (CNP0003785)',
    });
    expect(atlas.units).toEqual([
      { id: 'HCA_Macaque001_S001', label: 'S001 (Normal)', group: 'Normal', color: '#3775BA' },
      { id: 'HCA_Macaque001_S002', label: 'S002 (Normal)', group: 'Normal', color: '#3775BA' },
      { id: 'HCA_Macaque001_S003', label: 'S003 (Normal)', group: 'Normal', color: '#3775BA' },
      { id: 'HCA_Macaque001_S004', label: 'S004 (Obese)', group: 'Obese', color: '#B64342' },
      { id: 'HCA_Macaque001_S005', label: 'S005 (Obese)', group: 'Obese', color: '#B64342' },
      { id: 'HCA_Macaque001_S006', label: 'S006 (Obese)', group: 'Obese', color: '#B64342' },
    ]);
    expect(atlas.groups).toHaveLength(MACAQUE_COHORT.populations);
    expect(atlas.groups.slice(0, 2).map(g => [g.key, g.code, g.name, g.parent, g.detail, g.note]))
      .toEqual([['e9', 'e9', 'POMC/TBX3', 'Glutamatergic', null, null], ['i23', 'i23', 'AGRP/MCTP2', 'GABAergic', null, null]]);
    expect(MACAQUE_SOURCE).toMatchObject({ name: 'Macaque atlas', doi: '10.1016/j.cmet.2024.01.003', license: 'Not recorded: CNGB CNP0003785 terms' });
  });

  it('pools e9 over all six animals and splits % detected by Normal and Obese, with no test', async () => {
    serve();
    const atlas = await ready();
    const e9 = atlas.groups[0];
    expect(e9.pooled).toEqual(cellMetrics(9855, 6400, 6400 * 3));
    expect(e9.pooled.detection).toBeCloseTo(64.942, 3);
    expect(e9.pooled.meanAll).toBeCloseTo(1.948, 3);
    expect(e9.byUnit[3]).toEqual(cellMetrics(840, 600, 600 * 3));
    const [normal, obese] = unitGroupMetrics(atlas, e9);
    expect(normal).toEqual({ group: 'Normal', metrics: cellMetrics(6301, 4100, 4100 * 3) });
    expect(obese).toEqual({ group: 'Obese', metrics: cellMetrics(3554, 2300, 2300 * 3) });
    expect(normal.metrics.detection).toBeCloseTo(65.07, 2);
    expect(obese.metrics.detection).toBeCloseTo(64.72, 2);
  });

  it('ranks e9 first and lists the top three populations in the tile', async () => {
    serve();
    const atlas = await ready();
    expect(rankCellGroups(atlas.groups).slice(0, 4).map(g => g.key)).toEqual(['e9', 'TanyB', 'i23', 'e36']);
    expect(teaserGroups(atlas.groups).map(g => g.key)).toEqual(['e9', 'TanyB', 'i23']);
    expect(atlas.groups.every(g => g.pooled.eligible > 0)).toBe(true);
  });

  it('keeps the animal under the 15-nucleus floor, for the panel to flag', async () => {
    serve();
    const e36 = (await ready()).groups.find(g => g.key === 'e36');
    expect(MACAQUE_MIN_CELLS).toBe(15);
    expect(e36?.byUnit.map(cell => cell.eligible < MACAQUE_MIN_CELLS)).toEqual([true, false, false, false, false, false]);
    expect(e36?.byUnit[0]).toEqual(cellMetrics(13, 2, 3));
  });

  it('reports an animal without the feature as unavailable, not undetected', async () => {
    serve();
    const agrp = (await ready('AGRP')).groups[0];
    expect(agrp.byUnit[2]).toEqual(cellMetrics(1425, null, null));
    expect(agrp.pooled).toEqual(cellMetrics(9855 - 1425, 0, 0));
  });

  it('finds the stored lower-case ar for AR, and a symbol with an inner space', async () => {
    serve();
    expect((await ready('AR')).gene).toEqual({ id: 'ar', symbol: 'ar' });
    expect((await ready(' il-5r alpha ')).gene).toEqual({ id: 'IL-5R alpha', symbol: 'IL-5R alpha' });
  });

  it('finds a gene stored under a previous HGNC symbol through the release\'s aliases', async () => {
    serve();
    expect((await ready('MIPT3')).gene).toEqual({ id: 'TRAF3IP1', symbol: 'TRAF3IP1' });
    expect((await ready('traf3ip1')).gene).toEqual({ id: 'TRAF3IP1', symbol: 'TRAF3IP1' });
  });

  it('reports a missing symbol, and finds one stored under its HGNC rename partner', async () => {
    serve();
    expect(await loadMacaqueCells('TAC3')).toEqual({ state: 'missing' });
    renames.table = buildSymbolRenames({ v: 1, authorities: ['HGNC', 'MGI'], groups: [[0, 'NEWSYM', 'OLDSYM'], [1, 'Mgisym', 'TAC3']] });
    _resetMacaqueAtlas();
    serve();
    const renamed = await ready('newsym');
    expect(renamed.gene).toEqual({ id: 'OLDSYM', symbol: 'OLDSYM', relation: 'another name of NEWSYM' });
    // A mouse (MGI) group says nothing about macaque symbols.
    expect(await loadMacaqueCells('Mgisym')).toEqual({ state: 'missing' });
  });

  it('refuses a shard whose checksum does not match the manifest', async () => {
    const { files } = serve();
    files['genes-0000.json.gz'][20] ^= 0xff;
    await expect(loadMacaqueCells('POMC')).rejects.toThrow('Atlas file checksum mismatch');
  });

  it('holds the registered and unregistered nuclei the cohort line states', () => {
    expect(sum(REGISTERED)).toBe(MACAQUE_COHORT.registeredNuclei);
    expect(sum(REGISTERED) + sum(Object.values(UNREGISTERED).flat())).toBe(MACAQUE_COHORT.nuclei);
    expect(MACAQUE_COHORT.unregistered).toEqual(Object.keys(UNREGISTERED));
  });

  it('refuses a release whose cohort is not the registered one', async () => {
    serve(macaqueSpec({ atlasCells: 346_000 }));
    await expect(loadMacaqueCells('POMC')).rejects.toThrow('Expected the macaque atlas cohort');
    // The registered populations must hold 343,111 nuclei, the unregistered labels the rest.
    for (const change of [
      { eligible: macaqueSpec().eligible.map((row, u) => (u === 0 ? row.map((n, g) => (g === 59 ? n - 1 : n)) : row)) },
      { extra: { unregistered: { e27: UNREGISTERED.e27, h46: UNREGISTERED.h46 } } },
      { extra: { unregistered: { ...UNREGISTERED, e27: [2616, 223, 9, 2, 2, 13] } } },
      { extra: {} },
    ] satisfies Partial<CellAtlasSpec>[]) {
      _resetMacaqueAtlas();
      serve(macaqueSpec(change));
      await expect(loadMacaqueCells('POMC')).rejects.toThrow('60 populations holding 343,111 of 346,100 nuclei');
    }
    _resetMacaqueAtlas();
    const spec = macaqueSpec();
    serve({ ...spec, units: spec.units.map(unit => ({ ...unit, group: unit.group === 'Obese' ? 'obese' : unit.group })) });
    await expect(loadMacaqueCells('POMC')).rejects.toThrow('Expected the macaque atlas cohort');
    _resetMacaqueAtlas();
    serve(macaqueSpec({ atlas: 'hypomap-human' }));
    await expect(loadMacaqueCells('POMC')).rejects.toThrow('Expected a schema-3 macaque-atlas export');
  });
});
