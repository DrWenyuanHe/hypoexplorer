import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import release from '../../hypomap-release.json';
import { _resetAtlasCache, _setAtlasTransport, loadAtlasGene, type ReadyAtlas, WHOLE } from '../search/hypomap/atlas';
import children from '../search/hypomap/c25Children.json';
import { loadMouseCells, toCellAtlas } from '../search/hypomap/cellAtlas';
import { type CellGroup, measuredGroups, rankCellGroups, teaserGroups } from '../search/singlecell/model';
import { cellTypeAnswer, regionAnswer } from '../search/singlecell/where';

// The rename table is a script the browser loads; here it is empty.
vi.mock('../data/symbolRenames', async (original) => ({
  ...(await original() as Record<string, unknown>),
  loadSymbolRenames: async () => ({ byMember: new Map() }),
}));

// The real pinned mouse release, when `pnpm run fetch:hypomap <archive>` has installed it under
// public/hypomap/<tag>/ (gitignored). The client reads it through its transport seam with node's
// file system, verifying every file against the pinned manifest exactly as in the browser.
// Without the release (CI, a fresh checkout) the suite is skipped.

const dir = fileURLToPath(new URL(`../../public/hypomap/${release.tag}/`, import.meta.url));
const installed = existsSync(path.join(dir, 'manifest.json'));
const ARC = 'Arcuate hypothalamic nucleus';
/** Loading the 51,216-gene search index and a shard takes a moment. */
const SLOW = 60_000;

async function ready(symbol: string): Promise<ReadyAtlas> {
  const result = await loadAtlasGene(symbol);
  if (result.state !== 'ready') throw new Error(`${symbol} did not resolve: ${JSON.stringify(result)}`);
  return result;
}

/** A gene's measured C25 types, most detected first. */
async function ranked(symbol: string): Promise<CellGroup[]> {
  return rankCellGroups(measuredGroups(toCellAtlas(await ready(symbol)).groups));
}

describe.skipIf(!installed)(`the installed HypoMap release ${release.tag}`, () => {
  beforeAll(() => {
    _resetAtlasCache();
    _setAtlasTransport(async file => new Uint8Array(await readFile(path.join(dir, file))));
  });
  afterAll(() => {
    _setAtlasTransport(null);
    _resetAtlasCache();
  });

  it('resolves POMC and Pomc to the one Pomc feature', async () => {
    const [upper, lower] = await Promise.all([ready('POMC'), ready('Pomc')]);
    expect(upper).toBe(lower);
    expect({ id: lower.gene.id, symbol: lower.gene.symbol }).toEqual({ id: 'ENSMUSG00000020660', symbol: 'Pomc' });
  }, SLOW);

  it('pools Pomc over the whole hypothalamus and the arcuate nucleus', async () => {
    const { pooled } = await ready('Pomc');
    expect([pooled[WHOLE].positive, pooled[WHOLE].eligible]).toEqual([58_317, 384_925]);
    expect(pooled[WHOLE].detection).toBeCloseTo(15.15, 2);
    expect([pooled[ARC].positive, pooled[ARC].eligible]).toEqual([11_098, 37_667]);
    expect(pooled[ARC].detection).toBeCloseTo(29.46, 2);
  }, SLOW);

  it("lists GLU-5, GABA-7 and GABA-6 in Pomc's tile, GLU-5 with its C66 children and both means", async () => {
    const cells = await loadMouseCells('Pomc');
    if (cells.state !== 'ready') throw new Error('Pomc did not load');
    expect(regionAnswer(cells)).toEqual({ lead: ARC, rest: '11,098/37,667 cells (29.46%)' });
    const teaser = teaserGroups(cells.groups);
    expect(teaser.map(group => [group.code, group.name, group.parent, group.pooled.positive, group.pooled.eligible])).toEqual([
      ['C25-5', 'GLU-5', 'GLU', 4_791, 8_600],
      ['C25-16', 'GABA-7', 'GABA', 58, 227],
      ['C25-15', 'GABA-6', 'GABA', 943, 4_105],
    ]);
    const [glu5, gaba7, gaba6] = teaser;
    expect(glu5.pooled.detection).toBeCloseTo(55.71, 2);
    expect(Math.abs((glu5.pooled.mean ?? 0) - 3.538)).toBeLessThanOrEqual(0.001);
    expect(Math.abs((glu5.pooled.meanAll ?? 0) - 1.971)).toBeLessThanOrEqual(0.001);
    expect(glu5.detail).toBe('Pomc.GLU-5 · Tac2.GLU-5 · Bace2.GLU-5');
    expect(glu5.note).toBeNull();
    expect(gaba7.pooled.detection).toBeCloseTo(25.55, 2);
    expect(gaba7.pooled.mean).toBeCloseTo(0.879, 3);
    expect(gaba6.pooled.detection).toBeCloseTo(22.97, 2);
    expect(gaba6.pooled.mean).toBeCloseTo(1.079, 3);
    // Every other type's mean over all cells is far below GLU-5's: % detected there includes ambient RNA.
    const others = cells.groups.filter(group => group.code !== 'C25-5').map(group => group.pooled.meanAll ?? 0);
    expect(Math.max(...others)).toBeLessThanOrEqual(0.273);
  }, SLOW);

  it('includes the 61-cell GLU-9 type in the ASIC3 summary', async () => {
    const atlas = toCellAtlas(await ready('ASIC3'));
    expect(teaserGroups(atlas.groups)[0].name).toBe('GLU-9');
    expect(cellTypeAnswer(atlas, 'ASIC3').rest).toContain('2/61 cells (3.28%)');
  }, SLOW);

  it('ranks GABA-4 and GLU-6 next by Pomc detection', async () => {
    const next = (await ranked('Pomc')).slice(3, 5);
    expect(next.map(group => [group.code, group.name, group.pooled.positive, group.pooled.eligible])).toEqual([
      ['C25-13', 'GABA-4', 2_393, 10_658],
      ['C25-6', 'GLU-6', 539, 2_411],
    ]);
    expect(next.map(group => Number(group.pooled.detection?.toFixed(2)))).toEqual([22.45, 22.36]);
  }, SLOW);

  it('includes the 61 cells of GLU-9 in the Asic3 ranking', async () => {
    const [first] = teaserGroups(toCellAtlas(await ready('Asic3')).groups);
    expect([first.name, first.pooled.positive, first.pooled.eligible]).toEqual(['GLU-9', 2, 61]);
  }, SLOW);

  it('tops Agrp in GABA-4 and Avp and Oxt in GLU-6', async () => {
    const top = async (symbol: string) => {
      const [first] = await ranked(symbol);
      return [first.code, Number(first.pooled.detection?.toFixed(2))];
    };
    expect(await top('Agrp')).toEqual(['C25-13', 55.63]);
    expect(await top('Avp')).toEqual(['C25-6', 82.37]);
    expect(await top('Oxt')).toEqual(['C25-6', 68.93]);
  }, SLOW);

  it('reads a human gene by its mouse name, never by the name of another gene', async () => {
    expect((await ready('TAC3')).gene.symbol).toBe('Tac2');
    // MGI lists TP63 as an alias of Tcp1, and ICAM3, which mice do not have, as one of Icam5.
    expect((await ready('TP63')).gene.symbol).toBe('Trp63');
    expect(await loadMouseCells('ICAM3')).toEqual({ state: 'missing' });
    expect(await loadMouseCells('AGTR1')).toEqual({ state: 'ambiguous', candidates: ['Agtr1a', 'Agtr1b'] });
  }, SLOW);

  it("counts every C25 type's C66 children to the type's cells in the release", async () => {
    const { metadata } = await ready('Pomc');
    const c25 = children.c25 as unknown as Record<string, [string, number][]>;
    for (const [t, label] of metadata.c25_labels.entries()) {
      const released = metadata.datasets.reduce((sum, id) => sum + metadata.c25_eligible_cells[id][t], 0);
      const counted = (c25[label] ?? []).reduce((sum, [, cells]) => sum + cells, 0);
      expect([label, counted]).toEqual([label, released]);
    }
    expect(Object.keys(c25).sort()).toEqual(metadata.c25_labels.filter(label => c25[label]).sort());
  }, SLOW);
});
