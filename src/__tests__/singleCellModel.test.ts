import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HYPOMAP_SOURCE } from '../search/hypomap/atlas';
import { cellGroupTable, downloadAtlasTable } from '../search/singlecell/atlasTable';
import { type CellWireGene, cellWireLoader, wireGroups, wireUnitMetrics } from '../search/singlecell/cellWire';
import {
  type CellAtlasReady, type CellGroup, type CellMetrics, candidateList, cellMetrics, detectedGroups,
  formatCellMean, formatDetection, isPinnedRelease, measuredGroups, missText,
  poolCells, rankCellGroups, teaserGroups, unitGroupMetrics,
} from '../search/singlecell/model';
import type { GeneLink } from '../data/genePairs';
import { createReleaseReader, resolveSymbol, type SearchIndex, storedSymbol, symbolKey } from '../search/singlecell/releaseReader';
import { type CellAtlasSpec, cellAtlasFiles, cellMemoryTransport } from './cellAtlasFixture';
import { csvDownloadTable } from './csvDownload';

// The shared single-cell modules on their own: the metric contract, the verified release
// reader, the schema-3 wire and the CSV. Each atlas client is tested with its own export.

const downloadFile = vi.hoisted(() => vi.fn());
// The rename table is a script the browser loads; here it is empty.
vi.mock('../data/symbolRenames', async (original) => ({
  ...(await original() as Record<string, unknown>),
  loadSymbolRenames: async () => ({ byMember: new Map() }),
}));
vi.mock('../utils/exportAction', async (importOriginal) => ({
  ...(await importOriginal() as Record<string, unknown>),
  downloadFile,
}));

const metrics = (eligible: number, positive: number | null, logSum: number | null = positive === null ? null : 2 * positive) =>
  cellMetrics(eligible, positive, logSum);

function group(key: string, pooled: CellMetrics, byUnit: CellMetrics[] = [pooled]): CellGroup {
  return { key, code: key.toUpperCase(), name: `Group ${key}`, parent: 'Neuron', detail: null, note: null, pooled, byUnit };
}

describe('the metric contract', () => {
  it('derives % detected, mean when detected and mean over all cells, null where undefined', () => {
    expect(cellMetrics(10, 4, 8)).toEqual({ eligible: 10, positive: 4, logSum: 8, detection: 40, mean: 2, meanAll: 0.8 });
    expect(cellMetrics(10, 0, 0)).toEqual({ eligible: 10, positive: 0, logSum: 0, detection: 0, mean: null, meanAll: 0 });
    expect(cellMetrics(0, 0, 0)).toMatchObject({ detection: null, mean: null, meanAll: null });
    expect(cellMetrics(10, null, null)).toMatchObject({ detection: null, mean: null, meanAll: null });
  });

  it('pools over the units that measured the feature, and an absent feature is null, not 0', () => {
    expect(poolCells([metrics(10, 4), metrics(30, null), metrics(0, 0), metrics(20, 6)]))
      .toEqual(cellMetrics(30, 10, 20));
    expect(poolCells([metrics(10, null), metrics(20, null)])).toEqual(cellMetrics(0, null, null));
    expect(poolCells([])).toEqual(cellMetrics(0, null, null));
    // Measured but no cells anywhere is zero cells, not an absent feature.
    expect(poolCells([metrics(0, 0)])).toMatchObject({ eligible: 0, positive: 0, detection: null });
  });

  it('ranks by the pooled field, keeps ties in atlas order and sinks groups without a value', () => {
    const groups = [group('a', metrics(10, 1)), group('b', metrics(0, null)), group('c', metrics(10, 5, 2)), group('d', metrics(10, 5, 40))];
    expect(rankCellGroups(groups).map(g => g.key)).toEqual(['c', 'd', 'a', 'b']);
    expect(rankCellGroups(groups, 'meanAll').map(g => g.key)).toEqual(['d', 'a', 'c', 'b']);
  });

  it('keeps near-zero, near-complete, exact and missing values distinct', () => {
    expect([null, 0, 0.00025, 10.25, 99.99975, 100].map(formatDetection))
      .toEqual(['—', '0.00%', '0.00025%', '10.25%', '99.99975%', '100.00%']);
    expect(formatDetection(1e-101)).toBe('1.0e-101%');
    expect([null, 0, 0.000025, 0.9].map(formatCellMean)).toEqual(['—', '0.00', '0.000025', '0.90']);
  });

  it('ranks all measured groups for the tile, even one eligible cell', () => {
    const groups = [
      group('few', metrics(99, 90)), group('a', metrics(100, 10)), group('b', metrics(200, 60)),
      group('absent', metrics(500, null)), group('c', metrics(1000, 200)), group('d', metrics(400, 20)),
      group('empty', metrics(0, 0)), group('one', metrics(1, 1)),
    ];
    expect(teaserGroups(groups).map(g => g.key)).toEqual(['one', 'few', 'b']);
    expect(measuredGroups(groups).map(g => g.key)).toEqual(['few', 'a', 'b', 'c', 'd', 'one']);
  });

  it('never lists a group with no count, so a gene detected nowhere lists nothing', () => {
    const none = [group('a', metrics(8097, 0)), group('b', metrics(21951, 0)), group('c', metrics(50, 0))];
    expect(teaserGroups(none)).toEqual([]);
    expect(measuredGroups(none)).toHaveLength(3);
    expect(detectedGroups(none)).toEqual([]);
    // A sparse gene lists only the groups that detect it, and the tile's count is theirs.
    const sparse = [group('a', metrics(8097, 0)), group('b', metrics(131, 2)), group('c', metrics(1841, 0))];
    expect(teaserGroups(sparse).map(g => g.key)).toEqual(['b']);
    expect(detectedGroups(sparse).map(g => g.key)).toEqual(['b']);
  });

  it('pools each unit group in first-seen order, and none when no unit has a group', () => {
    const units = [
      { id: 'u1', label: 'U1', group: 'Obese', color: '#000' }, { id: 'u2', label: 'U2', group: 'Normal', color: '#000' },
      { id: 'u3', label: 'U3', group: 'Obese', color: '#000' },
    ];
    const ready = { units } as unknown as CellAtlasReady;
    const g = group('a', metrics(60, 12), [metrics(10, 5), metrics(20, 2), metrics(30, null)]);
    expect(unitGroupMetrics(ready, g)).toEqual([
      { group: 'Obese', metrics: cellMetrics(10, 5, 10) },
      { group: 'Normal', metrics: cellMetrics(20, 2, 4) },
    ]);
    expect(unitGroupMetrics({ units: units.map(unit => ({ ...unit, group: null })) } as unknown as CellAtlasReady, g)).toEqual([]);
  });

  it('words a miss, capping a long candidate list', () => {
    expect(missText({ state: 'missing' }, 'TAC3', 'HypoMap')).toBe('HypoMap lists no gene named TAC3.');
    // A release without aliases looked under this one name only.
    expect(missText({ state: 'missing', withoutAliases: true }, 'IFT54', 'HYPOMAP snRNA-seq'))
      .toBe('HYPOMAP snRNA-seq lists no gene named IFT54, and its gene list holds no aliases.');
    expect(missText({ state: 'ambiguous', candidates: ['Agrp', 'Agrp2'] }, 'agrp', 'HypoMap'))
      .toBe('agrp matches more than one HypoMap gene: Agrp, Agrp2. Search one of them.');
    expect(candidateList(['a', 'b', 'c', 'd', 'e'])).toBe('a, b, c, d, e');
    expect(candidateList(['a', 'b', 'c', 'd', 'e', 'f', 'g'])).toBe('a, b, c, d, e and 2 more');
  });

  it('treats only a 64-hex manifest checksum as a built release', () => {
    expect(isPinnedRelease({ manifestSha256: 'ab'.repeat(32) })).toBe(true);
    expect(isPinnedRelease({ manifestSha256: '' })).toBe(false);
    expect(isPinnedRelease({ manifestSha256: 'AB'.repeat(32) })).toBe(false);
  });
});

// ── The release reader and the schema-3 wire ───────────────────────────────

const pin = { tag: 'hypomap-human-test', manifestSha256: '' };
const reader = createReleaseReader({ tree: 'hypomap', pin });
const load = cellWireLoader(reader, 'hypomap-human');

const SPEC: CellAtlasSpec = {
  atlas: 'hypomap-human',
  units: [{ id: 'donorA', label: 'Donor A', group: 'Tadross' }, { id: 'donorB', label: 'Donor B', group: 'Siletti' }],
  groups: [
    { key: 'C4-1 A', code: 'C4-1', name: 'A', parent: 'Neuron' },
    { key: 'C4-2 B', code: 'C4-2', name: 'B', parent: 'Neuron' },
    { key: 'C4-3 C', code: 'C4-3', name: 'C', parent: null },
  ],
  eligible: [[100, 50, 0], [200, 0, 0]],
  genes: [
    ['ENSG01', 'POMC', 'proopiomelanocortin'], ['ENSG02', 'Y_RNA', ''], ['ENSG03', 'Y_RNA', ''], ['ENSG04', 'AGRP', 'agouti related neuropeptide'],
  ],
  aliases: { pomc1: [0], shared: [0, 3] },
  records: {
    0: [[[40, 10, 0], [80, 15, 0]], [[50, 0, 0], [75, 0, 0]]],
    3: [null, [[20, 0, 0], [10, 0, 0]]],
  },
};

function serve(spec: CellAtlasSpec = SPEC, fail?: Set<string>) {
  const { files, manifestSha256 } = cellAtlasFiles(spec);
  pin.manifestSha256 = manifestSha256;
  const served = cellMemoryTransport(files, fail);
  reader.setTransport(served.transport);
  return { ...served, files };
}

async function gene(symbol = 'POMC'): Promise<CellWireGene> {
  const result = await load(symbol);
  if (!('gene' in result)) throw new Error(`${symbol} did not resolve`);
  return result;
}

beforeEach(() => { reader.reset(); });

describe('createReleaseReader', () => {
  it('reads nothing while the pin names no built release', async () => {
    const { requests } = serve();
    pin.manifestSha256 = '';
    await expect(load('POMC')).rejects.toThrow('No atlas release is pinned');
    expect(requests).toEqual([]);
  });

  it('refuses a manifest that does not match the pin', async () => {
    serve();
    pin.manifestSha256 = 'ab'.repeat(32);
    await expect(load('POMC')).rejects.toThrow('Atlas file checksum mismatch');
  });

  it('refuses a gzip shard whose checksum differs from the manifest', async () => {
    const { files } = serve();
    files['genes-0000.json.gz'] = cellAtlasFiles({ ...SPEC, records: {} }).files['genes-0000.json.gz'];
    await expect(load('POMC')).rejects.toThrow('Atlas file checksum mismatch');
  });

  it('reads files a host served decoded, verifying the manifest still', async () => {
    serve({ ...SPEC, encoding: 'identity' });
    expect((await gene()).record[1][0]).toEqual([[40, 10, 0], [80, 15, 0]]);
  });

  it('checks that the record found is the gene asked for', async () => {
    const { files } = serve();
    // A shard served decoded has no gzip checksum to compare, so only the position check stands.
    files['genes-0000.json.gz'] = new Uint8Array(Buffer.from(JSON.stringify([[1, []], [0, []]])));
    await expect(load('POMC')).rejects.toThrow('Atlas gene identity mismatch');
  });

  it('forgets a failed read, so trying again fetches the file again', async () => {
    const { requests } = serve(SPEC, new Set(['genes-0000.json.gz']));
    await expect(load('POMC')).rejects.toThrow('Transport failed');
    expect((await gene()).gene.symbol).toBe('POMC');
    expect(requests.filter(file => file === 'genes-0000.json.gz')).toHaveLength(2);
    // Each file is read once per release, and each symbol loads once.
    await gene(' pomc ');
    expect(requests.filter(file => file === 'manifest.json')).toHaveLength(1);
  });
});

describe('resolveSymbol', () => {
  const index: SearchIndex<[string, string, string]> = {
    genes: [['ENSG01', 'POMC', ''], ['ENSG02', 'Y_RNA', ''], ['ENSG03', 'Y_RNA', ''], ['ENSG04', 'AGRP', '']],
    current_symbols: { pomc: [0], ensg01: [0], y_rna: [1, 2], agrp: [3] },
    aliases: { pomc1: [0], shared: [0, 3] },
    outside_export_candidates: { agrp: [{ canonical_symbol: 'AGRP2' }], pomc1: [{ canonical_symbol: 'POMC1' }] },
  };

  it('ignores case and surrounding space and looks up aliases after symbols', () => {
    expect(symbolKey('  Pomc ')).toBe('pomc');
    expect(resolveSymbol(index, ' Pomc ')).toEqual({ state: 'found', position: 0 });
    expect(resolveSymbol(index, 'ensg01')).toEqual({ state: 'found', position: 0 });
    // A current symbol wins over a feature outside the export of the same name.
    expect(resolveSymbol(index, 'AGRP')).toEqual({ state: 'found', position: 3 });
  });

  it('calls a symbol several features share ambiguous, naming each by its identifier', () => {
    expect(resolveSymbol(index, 'y_rna')).toEqual({ state: 'ambiguous', candidates: ['Y_RNA (ENSG02)', 'Y_RNA (ENSG03)'] });
    expect(resolveSymbol(index, 'shared')).toEqual({ state: 'ambiguous', candidates: ['POMC', 'AGRP'] });
    expect(resolveSymbol(index, 'pomc1')).toEqual({ state: 'ambiguous', candidates: ['POMC', 'POMC1'] });
  });

  const link = (counterpart: boolean, ...names: string[]): GeneLink => ({ names, counterpart, relation: 'of it' });
  const found = (symbol: string, links: GeneLink[] | null) => {
    const result = resolveSymbol(index, symbol, links);
    return result.state === 'found' ? [result.position, result.link?.names[0] ?? null] : result;
  };

  it("looks up the gene's other names after its symbol and before the aliases", () => {
    expect(found('pomc', [link(true, 'AGRP')])).toEqual([0, null]);
    // An alias of POMC, and the counterpart of AGRP: the counterpart answers.
    expect(found('pomc1', [link(true, 'AGRP')])).toEqual([3, 'AGRP']);
    expect(found('new', [link(false, 'GONE', 'AGRP')])).toEqual([3, 'GONE']);
    expect(found('new', [link(false, 'AGRP', 'POMC')])).toEqual([3, 'AGRP']);
    expect(found('new', [link(true, 'POMC'), link(true, 'AGRP')])).toEqual({ state: 'ambiguous', candidates: ['POMC', 'AGRP'] });
  });

  it("lets the release's alias say which of two features of one name an older name meant", () => {
    const twins = { ...index, aliases: { oldrna: [2] } };
    expect(resolveSymbol(twins, 'oldrna', [link(false, 'Y_RNA')])).toMatchObject({ state: 'found', position: 2 });
    // The same for a counterpart, unless the symbol has counterparts of two genes.
    expect(resolveSymbol(twins, 'oldrna', [link(true, 'Y_RNA')])).toMatchObject({ state: 'found', position: 2 });
    expect(resolveSymbol(twins, 'oldrna', [link(true, 'Y_RNA'), link(true, 'AGRP')])).toMatchObject({ state: 'ambiguous' });
  });

  it('follows an alias only for a gene of the species itself, or one no list has', () => {
    expect(found('shared', null)).toEqual({ state: 'ambiguous', candidates: ['POMC', 'AGRP'] });
    expect(found('shared', [link(false, 'GONE')])).toEqual({ state: 'ambiguous', candidates: ['POMC', 'AGRP'] });
    // No counterpart, or one the atlas lacks: an alias then leads to another gene.
    expect(found('shared', [])).toEqual({ state: 'missing' });
    expect(found('shared', [link(true, 'GONE')])).toEqual({ state: 'missing' });
  });

  it("follows an alias of the gene's other names last, and not where the symbol names a feature outside the export", () => {
    const byNew = { ...index, aliases: { newname: [3] }, outside_export_candidates: { outside: [{ canonical_symbol: 'Outside' }] } };
    expect(resolveSymbol(byNew, 'oldname', [link(false, 'NEWNAME', 'OLDNAME')])).toEqual({ state: 'found', position: 3 });
    expect(resolveSymbol(byNew, 'oldname', [link(true, 'NEWNAME')])).toEqual({ state: 'missing' });
    expect(resolveSymbol(byNew, 'outside', [link(false, 'NEWNAME', 'OUTSIDE')])).toEqual({ state: 'missing' });
  });

  it('never reads the prototype', () => {
    expect(found('new', [link(true, 'constructor')])).toEqual({ state: 'missing' });
    expect(resolveSymbol(index, 'constructor')).toEqual({ state: 'missing' });
    expect(resolveSymbol(index, '__proto__')).toEqual({ state: 'missing' });
  });
});

describe('storedSymbol', () => {
  it('names the stored symbol only when the page reached the gene under another name', () => {
    const gene = { id: 'ENSG00000204104', symbol: 'TRAF3IP1' };
    expect(storedSymbol(gene, 'IFT54')).toBe('TRAF3IP1');
    expect(storedSymbol(gene, ' traf3ip1 ')).toBeNull();
    expect(storedSymbol(gene, 'ensg00000204104')).toBeNull();
  });
});

describe('cellWireLoader', () => {
  it('loads a gene with its metadata and record', async () => {
    serve();
    const wire = await gene('pomc');
    expect(wire.gene).toEqual({ id: 'ENSG01', symbol: 'POMC', name: 'proopiomelanocortin' });
    expect(wire.metadata.units.map(unit => unit.id)).toEqual(['donorA', 'donorB']);
    expect(await load('NOPE')).toEqual({ state: 'missing' });
    reader.reset();
    // A release whose search index holds no aliases says only that no feature has the symbol.
    serve({ ...SPEC, aliases: {} });
    expect(await load('NOPE')).toEqual({ state: 'missing', withoutAliases: true });
    expect(await load('Y_RNA')).toEqual({ state: 'ambiguous', candidates: ['Y_RNA (ENSG02)', 'Y_RNA (ENSG03)'] });
    reader.reset();
    serve();
    expect(await load('Y_RNA')).toEqual({ state: 'ambiguous', candidates: ['Y_RNA (ENSG02)', 'Y_RNA (ENSG03)'] });
    expect((await gene('ENSG04')).gene.symbol).toBe('AGRP');
  });

  it('refuses a release of another schema or atlas, or whose shapes disagree', async () => {
    const broken: [string, CellAtlasSpec][] = [
      ['schema', { ...SPEC, schemaVersion: 2 }],
      ['manifest atlas', { ...SPEC, manifestAtlas: 'macaque-atlas' }],
      ['metadata atlas', { ...SPEC, atlas: 'macaque-atlas', manifestAtlas: 'hypomap-human' }],
      ['eligible units', { ...SPEC, eligible: [[100, 50, 0]] }],
      ['eligible groups', { ...SPEC, eligible: [[100, 50], [200, 0]] }],
      ['record units', { ...SPEC, records: { 0: [null] } }],
      ['record groups', { ...SPEC, records: { 0: [[[1, 2], [1, 2]], null] } }],
    ];
    for (const [label, spec] of broken) {
      reader.reset();
      serve(spec);
      await expect(load('POMC'), label).rejects.toThrow('Expected a schema-3 hypomap-human export');
    }
  });

  it('turns a record into per-unit metrics and pooled groups, leaving out a group no unit holds', async () => {
    serve();
    const wire = await gene();
    expect(wireUnitMetrics(wire)[0]).toEqual([cellMetrics(100, 40, 80), cellMetrics(200, 50, 75)]);
    const groups = wireGroups(wire);
    expect(groups.map(g => g.code)).toEqual(['C4-1', 'C4-2']);
    expect(groups[0]).toMatchObject({ key: 'C4-1 A', name: 'A', parent: 'Neuron', detail: null, note: null, pooled: cellMetrics(300, 90, 155) });
    // Donor B holds no B cells: 0 eligible, so it is left out of the pool.
    expect(groups[1].byUnit[1]).toEqual(cellMetrics(0, 0, 0));
    expect(groups[1].pooled).toEqual(cellMetrics(50, 10, 15));
    // AGRP: donor A lacks the feature (null), donor B measured it.
    const agrp = wireGroups(await gene('AGRP'));
    expect(agrp[0].byUnit[0]).toEqual(cellMetrics(100, null, null));
    expect(agrp[0].pooled).toEqual(cellMetrics(200, 20, 10));
  });
});

// ── The table and its download ─────────────────────────────────────────────

async function ready(): Promise<CellAtlasReady> {
  serve();
  const wire = await gene();
  return {
    state: 'ready', atlas: 'hypomap-human', gene: { id: wire.gene.id, symbol: wire.gene.symbol }, level: 'C4',
    words: { group: 'cell type', parent: 'class', unit: 'donor', unitId: 'Donor ID', cells: 'nuclei' },
    units: wire.metadata.units.map(unit => ({ id: unit.id, label: unit.label, group: unit.group, color: '#123456' })),
    groups: wireGroups(wire).map((g, i) => (i === 0 ? { ...g, detail: 'Pomc.GLU-5', note: 'Region (cluster-assigned): Arcuate' } : g)),
    release: { tag: pin.tag, manifestSha256: pin.manifestSha256 }, cohort: 'fixture cohort', source: HYPOMAP_SOURCE,
    exportKind: 'hypomap_human_cell_types',
  };
}

describe('cellGroupTable', () => {
  it('writes a pooled row, then one per unit, in the atlas words', async () => {
    const atlas = await ready();
    const table = cellGroupTable(atlas, { region: 'Whole hypothalamus' });
    expect(table.kind).toBe('hypomap_human_cell_types');
    expect(table.settings).toEqual({ region: 'Whole hypothalamus', level: 'C4' });
    expect(table.subject).toEqual({
      shape: 'atlas', source: HYPOMAP_SOURCE, release: atlas.release, cohort: 'fixture cohort', gene: { id: 'ENSG01', symbol: 'POMC' },
      expressionUnit: 'ln(1 + counts per 10k)',
    });
    expect(table.csv.title).toBe('POMC · Expression by cell type');
    expect(table.csv.headers).toEqual([
      'Cell type', 'Cluster', 'Class', 'Detail', 'Note', 'Donor', 'Donor ID', 'Donor group', 'Eligible nuclei', 'Detected nuclei', '% detected',
      'Mean when detected, ln(1 + counts per 10k)', 'Mean over all nuclei, ln(1 + counts per 10k)',
    ]);
    expect(table.csv.rows).toHaveLength(2 * 3);
    expect(table.csv.rows.slice(0, 3)).toEqual([
      ['A', 'C4-1', 'Neuron', 'Pomc.GLU-5', 'Region (cluster-assigned): Arcuate', 'All contributing donors (pooled)', null, null, 300, 90, 30, 155 / 90, 155 / 300],
      ['A', 'C4-1', 'Neuron', 'Pomc.GLU-5', 'Region (cluster-assigned): Arcuate', 'Donor A', 'donorA', 'Tadross', 100, 40, 40, 2, 0.8],
      ['A', 'C4-1', 'Neuron', 'Pomc.GLU-5', 'Region (cluster-assigned): Arcuate', 'Donor B', 'donorB', 'Siletti', 200, 50, 25, 1.5, 0.375],
    ]);
    expect(table.csv.rows[5]).toEqual(['B', 'C4-2', 'Neuron', null, null, 'Donor B', 'donorB', 'Siletti', 0, 0, null, null, null]);
  });

  it('names the searched symbol beside the stored gene when a rename or alias answered', async () => {
    const atlas = await ready();
    const table = cellGroupTable(atlas, {}, 'POMC1');
    expect(table.csv.title).toBe('POMC1 (stored as POMC) · Expression by cell type');
    expect(table.settings).toEqual({ level: 'C4', searchedSymbol: 'POMC1' });
    expect(table.subject.gene).toEqual({ id: 'ENSG01', symbol: 'POMC' });
    // The gene's own symbol in another case, or its feature id, is not another name.
    for (const same of ['pomc', 'ENSG01']) {
      expect(cellGroupTable(atlas, {}, same).csv.title).toBe('POMC · Expression by cell type');
      expect(cellGroupTable(atlas, {}, same).settings).toEqual({ level: 'C4' });
    }
  });

  it('downloads under the atlas release with its citation and licence', async () => {
    downloadFile.mockClear();
    const atlas = await ready();
    downloadAtlasTable(cellGroupTable(atlas));
    const [name, href] = downloadFile.mock.calls[0] as [string, string];
    expect(name).toBe('hypomap-human-test_POMC · Expression by cell type.csv');
    const [header, first] = csvDownloadTable(href);
    expect(header.slice(-4)).toEqual(['AtlasRelease', 'AtlasManifestSHA256', 'ExpressionUnit', 'ExportMetadataJSON']);
    const metadata = JSON.parse(first[first.length - 1]);
    expect(metadata).toMatchObject({
      exportKind: 'hypomap_human_cell_types',
      atlas: {
        name: 'HypoMap', releaseTag: 'hypomap-human-test', manifestSha256: pin.manifestSha256, cohort: 'fixture cohort',
        citation: HYPOMAP_SOURCE.citation, doi: '10.1038/s42255-022-00657-y', license: 'CC BY 4.0',
        licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
      },
      dataset: HYPOMAP_SOURCE.dataset,
      evidence: HYPOMAP_SOURCE.evidence,
      settings: { level: 'C4' },
      sourceUrl: null,
      sourceUrlScope: 'Not applicable: the HypoMap cards have no link of their own; the gene and the settings are recorded here.',
    });
  });
});
