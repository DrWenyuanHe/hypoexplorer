import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import pin from '../../hypomap-human-release.json';
import { type CellAtlasReady, type CellGroup, missText, rankCellGroups, teaserGroups, unitGroupMetrics } from '../search/singlecell/model';

// The pinned HYPOMAP snRNA-seq release as installed by `pnpm run fetch:hypomap-human
// <archive>` (public/hypomap/<tag>/, gitignored), read by the real client through a
// file transport. The expected values come from an independent full raw/X stream that
// agreed with the derived cluster tables' detected counts. Skipped where the release
// is not installed.

vi.mock('../data/symbolRenames', async importOriginal => ({
  ...(await importOriginal() as Record<string, unknown>),
  loadSymbolRenames: async () => ({ byMember: new Map() }),
}));

const RELEASE = join(process.cwd(), 'public', 'hypomap', pin.tag);
const installed = existsSync(join(RELEASE, 'manifest.json'));

const { humanReader, loadHumanCells } = await import('../search/hypomapHuman/atlas');

async function ready(symbol: string): Promise<CellAtlasReady> {
  const result = await loadHumanCells(symbol);
  if (result.state !== 'ready') throw new Error(`${symbol} did not resolve: ${result.state}`);
  return result;
}

const counts = (group: CellGroup) => [group.code, group.pooled.positive, group.pooled.eligible];
const level = (atlas: CellAtlasReady, id: string) => {
  const found = atlas.levels?.find(entry => entry.id === id);
  if (!found) throw new Error(`no level ${id}`);
  return found.at();
};
const byCode = (atlas: CellAtlasReady, code: string) => {
  const group = atlas.groups.find(entry => entry.code === code);
  if (!group) throw new Error(`no ${code}`);
  return group;
};

describe.skipIf(!installed)(`installed HYPOMAP snRNA-seq release ${pin.tag}`, () => {
  beforeAll(() => {
    humanReader.reset();
    humanReader.setTransport(async file => new Uint8Array(await readFile(join(RELEASE, file))));
  });
  afterAll(() => { humanReader.setTransport(null); humanReader.reset(); });

  it('leads the POMC tile with C4-373 POMC PRDM12, then C4-374 and C4-375', async () => {
    const pomc = await ready('POMC');
    expect(pomc.gene).toEqual({ id: 'ENSG00000115138', symbol: 'POMC' });
    expect(pomc.levels?.map(entry => entry.label)).toEqual(['C4 (452 clusters)', 'C3 (156 clusters)', 'C2 (52 clusters)']);
    expect(pomc.groups).toHaveLength(452);
    expect(pomc.units.map(unit => unit.id)).toEqual([
      '1C41i', '3u5kk', 'buFpQ', 'eXCJJ', 'f5sVM', 'TweV8', 'tzan2', 'znZv1',
      'siletti_H18.30.002', 'siletti_H19.30.001', 'siletti_H19.30.002',
    ]);
    const top = teaserGroups(pomc.groups);
    expect(top.map(counts)).toEqual([['C4-373', 340, 417], ['C4-374', 204, 371], ['C4-375', 147, 357]]);
    expect(top[0].name).toBe('Mid-2 GABA-GLU-3 POMC PRDM12');
    expect(top.map(group => group.pooled.detection?.toFixed(2))).toEqual(['81.53', '54.99', '41.18']);
    expect(top[0].pooled.mean).toBeCloseTo(2.5822, 4);
    expect(top[1].pooled.mean).toBeCloseTo(2.3953, 4);
    expect(top[2].pooled.mean).toBeCloseTo(1.4351, 4);
    expect(top[0].note).toBe('Region (cluster-assigned): Arcuate nucleus');
    expect(pomc.groups.reduce((sum, group) => sum + (group.pooled.positive ?? 0), 0)).toBe(13_652);
    expect(pomc.groups.reduce((sum, group) => sum + group.pooled.eligible, 0)).toBe(433_369);
    expect((await ready('Pomc')).gene.symbol).toBe('POMC');
    expect((await ready('ENSG00000115138')).gene.symbol).toBe('POMC');
  });

  it('rolls POMC up to C3-129 and C2-44, per donor and per Dataset', async () => {
    const pomc = await ready('POMC');
    const c3 = level(pomc, 'C3');
    expect(c3.groups).toHaveLength(156);
    expect(rankCellGroups(c3.groups).slice(0, 4).map(counts))
      .toEqual([['C3-129', 691, 1145], ['C3-65', 217, 1134], ['C3-55', 163, 861], ['C3-132', 382, 2048]]);
    expect(rankCellGroups(c3.groups).slice(0, 4).map(group => group.pooled.detection?.toFixed(2))).toEqual(['60.35', '19.14', '18.93', '18.65']);
    const c3129 = byCode(c3, 'C3-129');
    expect(c3129.name).toBe('Mid-2 GABA-GLU-3 POMC');
    expect(c3129.pooled.detection?.toFixed(2)).toBe('60.35');
    expect(Math.abs((c3129.pooled.mean ?? 0) - 2.2830)).toBeLessThan(1e-4);
    const donors = Object.fromEntries(c3.units.map((unit, u) => [unit.id, [c3129.byUnit[u].positive, c3129.byUnit[u].eligible]]));
    expect(donors).toEqual({
      '1C41i': [0, 0], '3u5kk': [2, 5], buFpQ: [0, 0], eXCJJ: [0, 0], f5sVM: [0, 0], TweV8: [0, 0], tzan2: [3, 11], znZv1: [7, 32],
      'siletti_H18.30.002': [160, 198], 'siletti_H19.30.001': [122, 175], 'siletti_H19.30.002': [397, 724],
    });
    // Donors without nuclei of the cluster are blank, never 0%.
    expect(c3129.byUnit.filter(row => row.eligible === 0).every(row => row.detection === null)).toBe(true);
    const datasets = unitGroupMetrics(c3, c3129).map(entry => [entry.group, entry.metrics.positive, entry.metrics.eligible, entry.metrics.detection?.toFixed(2)]);
    expect(datasets).toEqual([['Tadross', 12, 48, '25.00'], ['Siletti', 679, 1097, '61.90']]);
    const c2 = level(pomc, 'C2');
    expect(c2.groups).toHaveLength(52);
    expect(counts(rankCellGroups(c2.groups)[0])).toEqual(['C2-44', 1418, 5608]);
    expect(byCode(c2, 'C2-44').pooled.detection?.toFixed(2)).toBe('25.29');
  });

  it('reads AGRP, OXT and NPY as the stream did', async () => {
    const agrp = await ready('AGRP');
    const top = teaserGroups(agrp.groups);
    // The stream ranks C4-135 (72/418) third and C4-293 (28/209) fifth.
    expect(top.map(counts)).toEqual([['C4-355', 122, 373], ['C4-161', 43, 187], ['C4-135', 72, 418]]);
    expect(top.map(group => group.pooled.detection?.toFixed(2))).toEqual(['32.71', '22.99', '17.22']);
    expect(top[0].pooled.mean).toBeCloseTo(1.0197, 4);
    const c4293 = byCode(agrp, 'C4-293');
    expect([...counts(c4293), c4293.pooled.detection?.toFixed(2)]).toEqual(['C4-293', 28, 209, '13.40']);
    expect(rankCellGroups(agrp.groups).findIndex(group => group.code === 'C4-293')).toBe(4);
    expect(counts(rankCellGroups(level(agrp, 'C3').groups)[0])).toEqual(['C3-58', 125, 739]);
    expect(agrp.groups.reduce((sum, group) => sum + (group.pooled.positive ?? 0), 0)).toBe(1_514);
    const oxt = byCode(await ready('OXT'), 'C4-313');
    expect(counts(oxt)).toEqual(['C4-313', 303, 309]);
    expect(oxt.pooled.detection?.toFixed(2)).toBe('98.06');
    expect(oxt.pooled.mean).toBeCloseTo(4.4164, 4);
    expect(counts(byCode(await ready('NPY'), 'C4-184'))).toEqual(['C4-184', 198, 227]);
  });

  it('names the 134 Y_RNA features by ID and reports a missing symbol', async () => {
    const yrna = await loadHumanCells('Y_RNA');
    expect(yrna.state).toBe('ambiguous');
    if (yrna.state !== 'ambiguous') return;
    expect(yrna.candidates).toHaveLength(134);
    expect(yrna.candidates.every(candidate => /^Y_RNA \(ENSG\d{11}\)$/.test(candidate))).toBe(true);
    expect(missText(yrna, 'Y_RNA', 'HYPOMAP snRNA-seq')).toMatch(/: Y_RNA \(ENSG\d{11}\), .* and 129 more\. Search one of them\.$/);
    expect(await loadHumanCells('Tac2-not-a-gene')).toEqual({ state: 'missing', withoutAliases: true });
  });

  it('lists no cell type for a gene no nucleus detects, and only the detecting ones for a sparse gene', async () => {
    // FGFBP1: held, measured in every donor, no count anywhere; a tile must not list three types at 0%.
    const fgfbp1 = await ready('FGFBP1');
    expect(fgfbp1.groups.every(group => group.pooled.positive === 0)).toBe(true);
    expect(teaserGroups(fgfbp1.groups)).toEqual([]);
    // OLIG3: one C4 cluster has any count.
    const olig3 = teaserGroups((await ready('OLIG3')).groups);
    expect(olig3.map(counts)).toEqual([['C4-140', 2, 131]]);
  });

  it('says a name no list connects with the symbol it stores is not found under that name', async () => {
    // BRIX1's older name, which no study stores. The release's search index has no aliases, so the tile cannot claim the gene is absent.
    const miss = await loadHumanCells('BXDC2');
    expect(miss).toEqual({ state: 'missing', withoutAliases: true });
    if (miss.state === 'ready') return;
    expect(missText(miss, 'BXDC2', 'HYPOMAP snRNA-seq')).toBe('HYPOMAP snRNA-seq lists no gene named BXDC2, and its gene list holds no aliases.');
  });

  it('finds a gene under its mouse name and under a newer human one', async () => {
    expect((await ready('Trp53')).gene).toMatchObject({ symbol: 'TP53', relation: 'the human counterpart of Trp53' });
    expect((await ready('TP53')).gene).toMatchObject({ symbol: 'TP53', relation: undefined });
    for (const [name, stored] of [['IFT54', 'TRAF3IP1'], ['IL36R', 'IL1RL2'], ['ZBTB35', 'ZNF131']]) {
      expect((await ready(name)).gene).toMatchObject({ symbol: stored, relation: `another name of ${name}` });
    }
  });
});
