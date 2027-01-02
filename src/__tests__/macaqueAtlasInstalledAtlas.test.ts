import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import pin from '../../macaque-atlas-release.json';
import { _resetMacaqueAtlas, _setMacaqueTransport, loadMacaqueCells, MACAQUE_COHORT } from '../search/macaqueAtlas/atlas';
import { type CellAtlasReady, type CellGroup, unitGroupMetrics } from '../search/singlecell/model';

// The pinned macaque release as `pnpm run fetch:macaque-atlas` installs it, read from disk
// through the real client: pooled and Normal/Obese POMC, AGRP and ambient-RNA probes against
// the numbers the aggregation runbook records (data/macaque-atlas/README.md). Skipped when
// the release is not installed.
//
// Per-animal detected nuclei and log sums are not tracked while their publication is an
// open decision: the maintainer keeps them in the ignored
// data/macaque-atlas/build/<tag>/expected-per-animal.json, checked here when present.

vi.mock('../data/symbolRenames', async importOriginal => ({
  ...(await importOriginal() as Record<string, unknown>),
  loadSymbolRenames: async () => ({ byMember: new Map() }),
}));

const root = join(process.cwd(), 'public', 'macaque-atlas', pin.tag);
const installed = existsSync(join(root, 'manifest.json'));

/** One animal's cells of one population, as the local expectations record them. */
interface AnimalProbe {
  gene: string;
  population: string;
  /** The unit label's prefix ('S004'). */
  animal: string;
  positive: number;
  eligible: number;
  detection?: number;
  mean?: number;
  logSum?: number;
}
const LOCAL_EXPECTATIONS = join(process.cwd(), 'data', 'macaque-atlas', 'build', pin.tag, 'expected-per-animal.json');
const animalProbes: AnimalProbe[] | null = existsSync(LOCAL_EXPECTATIONS)
  ? (JSON.parse(readFileSync(LOCAL_EXPECTATIONS, 'utf8')) as { probes: AnimalProbe[] }).probes
  : null;

function readFromInstalledRelease() {
  beforeAll(() => {
    _resetMacaqueAtlas();
    _setMacaqueTransport(async file => new Uint8Array(readFileSync(join(root, file))));
  });
}

async function gene(symbol: string): Promise<CellAtlasReady> {
  const result = await loadMacaqueCells(symbol);
  if (result.state !== 'ready') throw new Error(`${symbol}: ${result.state}`);
  return result;
}

function population(atlas: CellAtlasReady, key: string): CellGroup {
  const found = atlas.groups.find(group => group.key === key);
  if (!found) throw new Error(`no ${key}`);
  return found;
}

describe.skipIf(!installed)('the installed macaque atlas release', () => {
  readFromInstalledRelease();

  it('holds the registered cohort and the e9 POMC readout, pooled and per group', async () => {
    const pomc = await gene('Pomc');
    expect(pomc.gene).toEqual({ id: 'POMC', symbol: 'POMC' });
    expect(pomc.units.map(unit => unit.label)).toEqual([
      'S001 (Normal)', 'S002 (Normal)', 'S003 (Normal)', 'S004 (Obese)', 'S005 (Obese)', 'S006 (Obese)',
    ]);
    expect(pomc.groups).toHaveLength(MACAQUE_COHORT.populations);
    const e9 = population(pomc, 'e9');
    expect([e9.code, e9.name, e9.parent]).toEqual(['e9', 'POMC/TBX3', 'Glutamatergic']);
    expect([e9.pooled.positive, e9.pooled.eligible]).toEqual([6781, 9855]);
    expect(e9.pooled.detection).toBeCloseTo(68.81, 2);
    expect(e9.pooled.mean).toBeCloseTo(3.0489, 3);
    expect(e9.pooled.meanAll).toBeCloseTo(2.098, 3);
    const [normal, obese] = unitGroupMetrics(pomc, e9);
    expect([normal.group, normal.metrics.positive, normal.metrics.eligible]).toEqual(['Normal', 4395, 6301]);
    expect(normal.metrics.detection).toBeCloseTo(69.75, 2);
    expect(normal.metrics.mean).toBeCloseTo(3.1868, 3);
    expect([obese.group, obese.metrics.positive, obese.metrics.eligible]).toEqual(['Obese', 2386, 3554]);
    expect(obese.metrics.detection).toBeCloseTo(67.14, 2);
    expect(obese.metrics.mean).toBeCloseTo(2.795, 3);
  });

  it('shows the ambient POMC outside the POMC neurons, at a lower mean', async () => {
    const pomc = await gene('POMC');
    const pooled = (key: string) => population(pomc, key).pooled;
    expect(pooled('i23')).toMatchObject({ positive: 1044, eligible: 5393 });
    expect(pooled('i23').detection).toBeCloseTo(19.36, 2);
    expect(pooled('i23').mean).toBeCloseTo(1.5819, 3);
    expect(pooled('i23').meanAll).toBeCloseTo(0.3062, 3);
    expect(pooled('TanyB')).toMatchObject({ positive: 2748, eligible: 10982 });
    expect(pooled('TanyB').detection).toBeCloseTo(25.02, 2);
    expect(pooled('TanyB').mean).toBeCloseTo(2.0993, 3);
    expect(pooled('TanyB').meanAll).toBeCloseTo(0.5253, 3);
    const e33 = pooled('e33');
    expect([e33.positive, e33.eligible]).toEqual([787, 3473]);
    expect(e33.detection).toBeCloseTo(22.66, 2);
    expect(e33.mean).toBeCloseTo(1.9621, 3);
  });

  it('reads AGRP in the AGRP neurons, hardly in the POMC neurons', async () => {
    const agrp = await gene('agrp');
    expect(population(agrp, 'i23').pooled).toMatchObject({ positive: 2582, eligible: 5393 });
    expect(population(agrp, 'i23').pooled.detection).toBeCloseTo(47.88, 2);
    expect(population(agrp, 'e9').pooled).toMatchObject({ positive: 211, eligible: 9855 });
    expect(population(agrp, 'e9').pooled.detection).toBeCloseTo(2.14, 2);
  });

  it('finds the features stored outside HGNC case', async () => {
    expect((await gene('AR')).gene).toEqual({ id: 'ar', symbol: 'ar' });
    expect((await gene('IL-5R ALPHA')).gene).toEqual({ id: 'IL-5R alpha', symbol: 'IL-5R alpha' });
  });

  it('finds a feature stored under a previous HGNC symbol or an alias by its current symbol', async () => {
    for (const [name, stored] of [['IFT54', 'TRAF3IP1'], ['Lmtk1', 'AATK'], ['MT-ND4', 'ND4'], ['IL36R', 'IL1RL2'], ['ZBTB35', 'ZNF131']]) {
      expect((await gene(name)).gene).toMatchObject({ id: stored, symbol: stored });
    }
    // An older name of KRABD5, which the atlas stores under a third name and lists as its alias.
    expect((await gene('KRBOX5')).gene).toMatchObject({ symbol: 'ZNF720' });
    // An alias of two current genes (COX2: MT-CO2 and PTGS2) adds neither; PTGS2 is stored in its own right.
    expect((await gene('COX2')).gene).toEqual({ id: 'COX2', symbol: 'COX2' });
    expect((await gene('PTGS2')).gene).toEqual({ id: 'PTGS2', symbol: 'PTGS2' });
    expect(await loadMacaqueCells('MT-CO2')).toEqual({ state: 'missing' });
  });

  it('holds the registered populations\' 343,111 nuclei, per animal as pinned', async () => {
    const pomc = await gene('POMC');
    const nuclei = pomc.groups.reduce((sum, group) => sum + group.byUnit.reduce((n, cell) => n + cell.eligible, 0), 0);
    expect(nuclei).toBe(MACAQUE_COHORT.registeredNuclei);
    expect(pomc.units.map((_, u) => pomc.groups.reduce((sum, group) => sum + group.byUnit[u].eligible, 0)))
      .toEqual([60436, 59539, 51246, 42739, 52788, 76363]);
  });
});

describe.skipIf(!installed || !animalProbes)('the installed macaque atlas, per animal, against the local expectations', () => {
  readFromInstalledRelease();

  it('matches every per-animal probe the maintainer keeps outside the repository', async () => {
    for (const probe of animalProbes ?? []) {
      const atlas = await gene(probe.gene);
      const unit = atlas.units.findIndex(entry => entry.label.startsWith(`${probe.animal} `));
      expect(unit, `${probe.animal} is a unit`).toBeGreaterThanOrEqual(0);
      const cell = population(atlas, probe.population).byUnit[unit];
      const at = `${probe.gene} ${probe.population} ${probe.animal}`;
      expect([cell.positive, cell.eligible], at).toEqual([probe.positive, probe.eligible]);
      if (probe.detection !== undefined) expect(cell.detection, at).toBeCloseTo(probe.detection, 3);
      if (probe.mean !== undefined) expect(cell.mean, at).toBeCloseTo(probe.mean, 6);
      if (probe.logSum !== undefined) expect(cell.logSum, at).toBeCloseTo(probe.logSum, 5);
    }
  });
});
