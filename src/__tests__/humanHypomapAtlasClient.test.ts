import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildSymbolRenames } from '../data/symbolRenames';
import { cellGroupTable } from '../search/singlecell/atlasTable';
import { type CellAtlasReady, type CellAtlasResult, missText } from '../search/singlecell/model';
import { type CellAtlasSpec, cellAtlasFiles, cellMemoryTransport } from './cellAtlasFixture';

// The human HYPOMAP snRNA-seq client read through its in-memory transport: a schema-3
// release with the published cohort's 11 donors and 433,369 nuclei, five C4 clusters
// under four C3 and three C2 clusters, a symbol two features share, and a rename.

const pin = vi.hoisted(() => ({ tag: 'hypomap-human-test', archive: '', archiveSha256: '', manifestSha256: '' }));
vi.mock('../../hypomap-human-release.json', () => ({ default: pin }));
const renames = vi.hoisted(() => ({ table: null as unknown }));
vi.mock('../data/symbolRenames', async importOriginal => {
  const actual = await importOriginal<typeof import('../data/symbolRenames')>();
  return { ...actual, loadSymbolRenames: vi.fn(async () => renames.table as ReturnType<typeof actual.buildSymbolRenames>) };
});

const { HUMAN_COHORT, HUMAN_SOURCE, humanCells, humanReader, loadHumanCells, storedAs } = await import('../search/hypomapHuman/atlas');
const { loadSymbolRenames } = await import('../data/symbolRenames');
const { HYPOMAP_HUMAN_CELLS } = await import('../search/hypomapHuman/source');

const DONORS = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'S1', 'S2', 'S3'];
const NEURON = { C1: 'C1-9 Neuron', C0: 'C0-3 Neuron' };
const MID = { C2: 'C2-44 Mid-2 GABA-GLU-3', ...NEURON };
const GROUPS = [
  { key: 'C4-2 Astrocytes GFAP', code: 'C4-2', name: 'Astrocytes GFAP', parent: 'AstroEpendymal', region: null,
    parents: { C3: 'C3-3 Astrocytes', C2: 'C2-1 Astrocytes', C1: 'C1-1 Astrocytes', C0: 'C0-1 AstroEpendymal' } },
  { key: 'C4-373 Mid-2 GABA-GLU-3 POMC PRDM12', code: 'C4-373', name: 'Mid-2 GABA-GLU-3 POMC PRDM12', parent: 'Neuron', region: 'ARC',
    parents: { C3: 'C3-129 Mid-2 GABA-GLU-3 POMC', ...MID } },
  { key: 'C4-374 Mid-2 GABA-GLU-3 POMC CALCR', code: 'C4-374', name: 'Mid-2 GABA-GLU-3 POMC CALCR', parent: 'Neuron', region: 'ARC',
    parents: { C3: 'C3-129 Mid-2 GABA-GLU-3 POMC', ...MID } },
  // An unsplit C3 cluster keeps its C3 label at C4.
  { key: 'C3-130 Mid-2 GABA-GLU-3 Other', code: 'C3-130', name: 'Mid-2 GABA-GLU-3 Other', parent: 'Neuron', region: 'VMH',
    parents: { C3: 'C3-130 Mid-2 GABA-GLU-3 Other', ...MID } },
  { key: 'C4-400 Lateral GLU', code: 'C4-400', name: 'Lateral GLU', parent: 'Neuron', region: null,
    parents: { C3: 'C3-140 Lateral GLU', C2: 'C2-50 Lateral', ...NEURON } },
];
// [donor][cluster]; T1's astrocytes make the total the published 433,369 nuclei.
const ELIGIBLE = [
  [0, 5, 0, 2, 10], [100, 0, 0, 0, 20], [100, 11, 3, 0, 0], [100, 0, 0, 0, 0], [100, 0, 0, 0, 0], [100, 0, 0, 0, 0],
  [100, 0, 0, 0, 0], [100, 0, 0, 0, 0], [100, 198, 50, 30, 40], [100, 175, 60, 0, 0], [100, 724, 200, 10, 5],
];
ELIGIBLE[0][0] = HUMAN_COHORT.nuclei - ELIGIBLE.flat().reduce((sum, n) => sum + n, 0);
type Pair = [number[], number[]];
const zeros = (): Pair => [[0, 0, 0, 0, 0], [0, 0, 0, 0, 0]];
const POMC: Pair[] = [
  [[0, 2, 0, 1, 0], [0, 4, 0, 1, 0]], zeros(), [[0, 3, 1, 0, 0], [0, 6, 2, 0, 0]], zeros(), zeros(), zeros(), zeros(), zeros(),
  [[0, 160, 20, 3, 0], [0, 400, 30, 3, 0]], [[0, 122, 30, 0, 0], [0, 250, 45, 0, 0]], [[0, 397, 100, 5, 1], [0, 900, 150, 6, 0.5]],
];

function spec(change: Partial<CellAtlasSpec> = {}): CellAtlasSpec {
  return {
    atlas: 'hypomap-human',
    units: DONORS.map(id => ({ id, label: id, group: id.startsWith('T') ? 'Tadross' : 'Siletti', sex: 'female', nuclei: 0 })),
    groups: GROUPS,
    eligible: ELIGIBLE,
    genes: [
      ['ENSG00000115138', 'POMC', ''], ['ENSG00000200001', 'Y_RNA', ''], ['ENSG00000200002', 'Y_RNA', ''],
      ['ENSG00000159723', 'AGRP', ''], ['ENSG00000300001', 'OLDSYM', ''],
    ],
    records: { 0: POMC, 4: POMC },
    cohort: 'Published human HYPOMAP snRNA-seq atlas (Tadross et al. 2025)',
    cellNoun: 'nuclei',
    atlasCells: HUMAN_COHORT.nuclei,
    level: 'C4',
    extra: { region_names: { ARC: 'Arcuate nucleus', VMH: 'Ventromedial hypothalamus' } },
    ...change,
  };
}

function serve(change: Partial<CellAtlasSpec> = {}) {
  const { files, manifestSha256 } = cellAtlasFiles(spec(change));
  pin.manifestSha256 = manifestSha256;
  const served = cellMemoryTransport(files);
  humanReader.setTransport(served.transport);
  return { ...served, files };
}

async function ready(symbol = 'POMC'): Promise<CellAtlasReady> {
  const result = await loadHumanCells(symbol);
  if (result.state !== 'ready') throw new Error(`${symbol} did not resolve: ${result.state}`);
  return result;
}

const pooled = (r: CellAtlasReady, code: string) => {
  const group = r.groups.find(g => g.code === code);
  if (!group) throw new Error(`no ${code}`);
  return group;
};

beforeEach(() => {
  humanReader.reset();
  renames.table = null;
  vi.mocked(loadSymbolRenames).mockClear();
});

describe('loadHumanCells', () => {
  it('reads the gene at C4 with donors as units, coloured by Dataset, and the region as a muted note', async () => {
    serve();
    const atlas = await ready();
    expect(atlas.level).toBe('C4');
    expect(atlas.words).toEqual({ group: 'cell type', parent: 'class', unit: 'donor', unitId: 'Donor ID', cells: 'nuclei' });
    expect(atlas.units.map(unit => unit.id)).toEqual(DONORS);
    expect(atlas.units.map(unit => unit.group)).toEqual([...Array(8).fill('Tadross'), ...Array(3).fill('Siletti')]);
    expect(new Set(atlas.units.map(unit => unit.color)).size).toBe(11);
    expect(atlas.groups.map(group => group.code)).toEqual(['C4-2', 'C4-373', 'C4-374', 'C3-130', 'C4-400']);
    const pomc = pooled(atlas, 'C4-373');
    expect(pomc).toMatchObject({ name: 'Mid-2 GABA-GLU-3 POMC PRDM12', parent: 'Neuron', detail: null, note: 'Region (cluster-assigned): Arcuate nucleus' });
    expect(pomc.pooled).toMatchObject({ eligible: 1113, positive: 684, logSum: 1560 });
    expect(pomc.pooled.detection).toBeCloseTo(100 * 684 / 1113, 10);
    expect(pomc.pooled.mean).toBeCloseTo(1560 / 684, 10);
    expect(pomc.pooled.meanAll).toBeCloseTo(1560 / 1113, 10);
    expect(pooled(atlas, 'C4-2').note).toBeNull();
    expect(atlas).toMatchObject({
      atlas: 'hypomap-human', gene: { id: 'ENSG00000115138', symbol: 'POMC' }, exportKind: 'hypomap_human_cell_types',
      release: { tag: 'hypomap-human-test', manifestSha256: pin.manifestSha256 }, source: HUMAN_SOURCE,
      cohort: 'Published human HYPOMAP snRNA-seq atlas (Tadross et al. 2025)',
    });
    expect(atlas.levels?.map(level => level.label)).toEqual(['C4 (5 clusters)', 'C3 (4 clusters)', 'C2 (3 clusters)']);
  });

  it('leaves a donor with no nuclei of a cluster blank, never 0%', async () => {
    serve();
    const atlas = await ready();
    const pomc = pooled(atlas, 'C4-373');
    expect(pomc.byUnit[1]).toMatchObject({ eligible: 0, positive: 0, detection: null, mean: null, meanAll: null });
    expect(pomc.byUnit[0].detection).toBeCloseTo(40, 10);
    const rows = cellGroupTable(atlas).csv.rows.filter(row => row[1] === 'C4-373');
    const t2 = rows.find(row => row[6] === 'T2');
    expect(t2?.slice(8)).toEqual([0, 0, null, null, null]);
    expect(rows[0].slice(3, 8)).toEqual([null, 'Region (cluster-assigned): Arcuate nucleus', 'All contributing donors (pooled)', null, null]);
  });

  it('rolls C4 up to C3 and C2 exactly, in numeric order, with a shared region only', async () => {
    serve();
    const atlas = await ready();
    const [, c3Level, c2Level] = atlas.levels ?? [];
    const c3 = c3Level.at();
    expect(c3Level.at()).toBe(c3);
    expect(c3.level).toBe('C3');
    expect(c3.groups.map(group => group.code)).toEqual(['C3-3', 'C3-129', 'C3-130', 'C3-140']);
    const pomc = pooled(c3, 'C3-129');
    expect(pomc).toMatchObject({ key: 'C3-129 Mid-2 GABA-GLU-3 POMC', name: 'Mid-2 GABA-GLU-3 POMC', parent: 'Neuron', note: 'Region (cluster-assigned): Arcuate nucleus' });
    // Each donor sums its two C4 clusters: C4-373 + C4-374.
    const c4 = pooled(atlas, 'C4-373').byUnit;
    const c4b = pooled(atlas, 'C4-374').byUnit;
    pomc.byUnit.forEach((row, u) => {
      expect(row.eligible).toBe(c4[u].eligible + c4b[u].eligible);
      expect(row.positive).toBe((c4[u].positive ?? 0) + (c4b[u].positive ?? 0));
      expect(row.logSum).toBe((c4[u].logSum ?? 0) + (c4b[u].logSum ?? 0));
    });
    expect(pomc.pooled).toMatchObject({ eligible: 1426, positive: 835, logSum: 1787 });
    expect(pomc.byUnit.map(row => row.eligible).slice(8)).toEqual([248, 235, 924]);
    const c2 = c2Level.at();
    expect(c2.groups.map(group => group.code)).toEqual(['C2-1', 'C2-44', 'C2-50']);
    // C2-44 spans an ARC and a VMH cluster, so it names no region.
    expect(pooled(c2, 'C2-44')).toMatchObject({ name: 'Mid-2 GABA-GLU-3', note: null });
    expect(pooled(c2, 'C2-44').pooled).toMatchObject({ eligible: 1468, positive: 844, logSum: 1797 });
    expect(c2.levels).toBe(atlas.levels);
    expect(humanCells(await loadWireFor('POMC'), 'C2').groups.map(group => group.code)).toEqual(['C2-1', 'C2-44', 'C2-50']);
  });

  it('resolves Pomc and an Ensembl ID to POMC, and names the shared Y_RNA features by ID', async () => {
    serve();
    expect((await ready('Pomc')).gene.symbol).toBe('POMC');
    expect((await ready('ensg00000115138')).gene.symbol).toBe('POMC');
    expect(await loadHumanCells('Y_RNA')).toEqual({ state: 'ambiguous', candidates: ['Y_RNA (ENSG00000200001)', 'Y_RNA (ENSG00000200002)'] });
    expect((await ready('ENSG00000200002')).gene).toEqual({ id: 'ENSG00000200002', symbol: 'Y_RNA' });
    expect(loadSymbolRenames).not.toHaveBeenCalled();
  });

  it('reports a missing symbol after one try through the rename groups, as not found under it', async () => {
    serve();
    // The release's search index holds no aliases, so the miss says only that no feature has this symbol.
    const miss = await loadHumanCells('TAC2');
    expect(miss).toEqual({ state: 'missing', withoutAliases: true });
    expect(loadSymbolRenames).toHaveBeenCalledTimes(1);
    if (miss.state === 'ready') return;
    expect(missText(miss, 'TAC2', 'HYPOMAP snRNA-seq'))
      .toBe('TAC2 is not found under this symbol in HYPOMAP snRNA-seq, whose gene list holds no aliases.');
  });

  it('reads a renamed symbol under the member the export stores and names it', async () => {
    serve();
    renames.table = buildSymbolRenames({ v: 1, authorities: ['HGNC'], groups: [[0, 'NEWSYM', 'OLDSYM'], [0, 'OTHER', 'GONE']] });
    const atlas = await ready('newsym');
    expect(atlas.gene).toEqual({ id: 'ENSG00000300001', symbol: 'OLDSYM' });
    expect(storedAs(atlas, 'newsym')).toBe('OLDSYM');
    expect(storedAs(atlas, 'oldsym')).toBeNull();
    expect(storedAs(atlas, 'ENSG00000300001')).toBeNull();
    expect(await loadHumanCells('OTHER')).toEqual({ state: 'missing', withoutAliases: true });
  });

  it('never reads a human feature through a mouse or rat rename group', async () => {
    serve();
    renames.table = buildSymbolRenames({
      v: 1, authorities: ['HGNC', 'MGI', 'RGD'],
      groups: [[1, 'Mousesym', 'Oldsym'], [2, 'Ratsym', 'Agrp'], [0, 'BOTHSYM', 'OLDSYM'], [1, 'Bothsym', 'Agrp']],
    });
    // A mouse-only or rat-only symbol misses, though its partner names a stored feature.
    expect(await loadHumanCells('Mousesym')).toEqual({ state: 'missing', withoutAliases: true });
    expect(await loadHumanCells('Ratsym')).toEqual({ state: 'missing', withoutAliases: true });
    // A symbol in an HGNC and an MGI group answers through the HGNC partner alone.
    const atlas = await ready('BOTHSYM');
    expect(atlas.gene).toEqual({ id: 'ENSG00000300001', symbol: 'OLDSYM' });
    expect(storedAs(atlas, 'BOTHSYM')).toBe('OLDSYM');
  });

  it('refuses a manifest or a file that does not match its checksum', async () => {
    serve();
    pin.manifestSha256 = 'ab'.repeat(32);
    await expect(loadHumanCells('POMC')).rejects.toThrow('Atlas file checksum mismatch');
    humanReader.reset();
    // A shard served under another shard's name is valid gzip with the wrong checksum.
    const { files } = serve();
    files['genes-0000.json.gz'] = files['genes-0001.json.gz'];
    await expect(loadHumanCells('POMC')).rejects.toThrow('Atlas file checksum mismatch');
  });

  it('refuses a release with another cohort or another atlas', async () => {
    serve({ atlasCells: 400_000 });
    await expect(loadHumanCells('POMC')).rejects.toThrow('Expected the published 11-donor HYPOMAP snRNA-seq export');
    humanReader.reset();
    serve({ units: spec().units.slice(0, 10), eligible: ELIGIBLE.slice(0, 10), records: {} });
    await expect(loadHumanCells('POMC')).rejects.toThrow('Expected the published 11-donor HYPOMAP snRNA-seq export');
    humanReader.reset();
    serve({ groups: GROUPS.map(({ parents: _parents, ...group }) => group) });
    await expect(loadHumanCells('POMC')).rejects.toThrow('Expected the published 11-donor HYPOMAP snRNA-seq export');
    humanReader.reset();
    serve({ manifestAtlas: 'macaque-atlas' });
    await expect(loadHumanCells('POMC')).rejects.toThrow('Expected a schema-3 hypomap-human export');
  });
});

describe('HYPOMAP_HUMAN_CELLS', () => {
  it('is on with its flag once the pin names a built release, and loads through the client', async () => {
    serve();
    vi.stubEnv('VITE_HYPOMAP_HUMAN_EXPRESSION', '');
    expect(HYPOMAP_HUMAN_CELLS.enabled()).toBe(false);
    vi.stubEnv('VITE_HYPOMAP_HUMAN_EXPRESSION', '1');
    expect(HYPOMAP_HUMAN_CELLS.enabled()).toBe(true);
    pin.manifestSha256 = '';
    expect(HYPOMAP_HUMAN_CELLS.enabled()).toBe(false);
    vi.unstubAllEnvs();
    serve();
    const result: CellAtlasResult = await HYPOMAP_HUMAN_CELLS.load('Pomc');
    expect(result.state === 'ready' && result.groups[1].code).toBe('C4-373');
    expect([HYPOMAP_HUMAN_CELLS.id, HYPOMAP_HUMAN_CELLS.species, HYPOMAP_HUMAN_CELLS.name])
      .toEqual(['hypomap-human', 'Human', 'HYPOMAP snRNA-seq']);
  });
});

/** The wire the client read for `symbol`, to call humanCells at a level directly. */
async function loadWireFor(symbol: string) {
  const { cellWireLoader } = await import('../search/singlecell/cellWire');
  const wire = await cellWireLoader(humanReader, 'hypomap-human')(symbol);
  if ('state' in wire) throw new Error(`${symbol} did not resolve`);
  return wire;
}
