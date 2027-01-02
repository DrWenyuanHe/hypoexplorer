import pin from '../../../hypomap-human-release.json';
import type { NomenclatureAuthority } from '../../data/nomenclatureWire';
import { loadSymbolRenames, renameGroupsFor } from '../../data/symbolRenames';
import type { AtlasSource } from '../../utils/exportProvenance';
import { type CellWireGene, type CellWireGroup, cellWireLoader, wireUnitMetrics } from '../singlecell/cellWire';
import {
  type CellAtlasMiss, type CellAtlasReady, type CellAtlasResult, type CellGroup, type CellLevel, type CellMetrics,
  type CellUnit, type CellWords, cellMetrics, poolCells,
} from '../singlecell/model';
import { createReleaseReader, storedSymbol, symbolKey } from '../singlecell/releaseReader';

/**
 * The human HYPOMAP snRNA-seq atlas (Tadross et al. 2025, CELLxGENE Discover dataset
 * version af06d70d-…) as the gene page's species row reads it: the schema-3
 * release scripts/hypomap/export_human_atlas.py writes, pinned by hypomap-human-release.json.
 *
 * The release holds detected nuclei and log sums per donor (the replicate unit) and per
 * C4 cluster, the finest of the authors' five nested levels. C3 and C2 are exact
 * roll-ups of those C4 counts, built on demand from the same gene. A cluster's region
 * is the authors' cluster-level assignment, not a dissection: it is shown as a muted note.
 */

/** The published export every view assumes: a release with another cohort is refused. */
export const HUMAN_COHORT = { nuclei: 433_369, donors: 11 } as const;

export const HUMAN_SOURCE: AtlasSource = {
  name: 'HYPOMAP snRNA-seq',
  dataset: 'Not applicable: HYPOMAP snRNA-seq is an external single-nucleus atlas (Tadross et al. 2025; CELLxGENE Discover dataset version af06d70d-a2bc-43c1-8378-bc545bc8ee2c), not a registered HypoExplorer dataset. Each row names a donor.',
  evidence: 'Not recorded: HypoExplorer retains no QC or replication evidence for the HYPOMAP snRNA-seq atlas. The release tag and manifest SHA-256 identify the exact export that was read.',
  citation: 'Tadross JA, Steuernagel L, Dowsett GKC, et al. A comprehensive spatio-cellular map of the human hypothalamus. Nature. 2025;639(8055):708–716. snRNA-seq atlas from CELLxGENE Discover, with 121,405 nuclei from Siletti et al. 2023 (Science 382:eadd7046), which the Allen Institute also shares, under CC BY-NC 4.0.',
  doi: '10.1038/s41586-024-08504-8',
  license: 'CC BY 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
};

/** The reader of the pinned release under `hypomap/<tag>/`; tests install an in-memory transport. */
export const humanReader = createReleaseReader({ tree: 'hypomap', pin });
const loadWire = cellWireLoader(humanReader, 'hypomap-human');

type HumanLevel = 'C4' | 'C3' | 'C2';
const LEVELS: readonly HumanLevel[] = ['C4', 'C3', 'C2'];

const HUMAN_WORDS: CellWords = { group: 'cell type', parent: 'class', unit: 'donor', unitId: 'Donor ID', cells: 'nuclei' };

/** Donor colours in two hue families, so a column's study reads at a glance: blues and greens for Tadross, warm for Siletti. */
const DATASET_COLORS: Record<string, readonly string[]> = {
  Tadross: ['#2f5f8a', '#3f7fb5', '#5b9bc9', '#7fb3d5', '#23756d', '#2f948a', '#57ae9f', '#86c3b5'],
  Siletti: ['#a8502a', '#cf7a2e', '#d9a441'],
};
const OTHER_COLOR = '#7d7a74';

/** What export_human_atlas.py adds to each C4 group: its full parent labels and its deposited region ('NA' is null). */
interface HumanWireGroup extends CellWireGroup {
  parents: { C3: string; C2: string; C1: string; C0: string };
  region: string | null;
}

const COHORT_ERROR = 'Expected the published 11-donor HYPOMAP snRNA-seq export';
const LABEL = /^(C\d-(\d+)) (.+)$/;

function isHumanGroup(group: CellWireGroup): group is HumanWireGroup {
  const parents = group.parents as Record<string, unknown> | undefined;
  return !!parents && ['C3', 'C2', 'C1', 'C0'].every(level => typeof parents[level] === 'string')
    && (group.region === null || typeof group.region === 'string');
}

/** Refuses a release that is not the published 433,369-nucleus, 11-donor export at C4. */
function checkCohort(wire: CellWireGene): HumanWireGroup[] {
  const { metadata } = wire;
  const eligible = metadata.eligible.reduce((sum, row) => sum + row.reduce((a, n) => a + n, 0), 0);
  if (metadata.atlas_cells !== HUMAN_COHORT.nuclei || eligible !== HUMAN_COHORT.nuclei
    || metadata.units.length !== HUMAN_COHORT.donors || metadata.cell_noun !== 'nuclei' || metadata.level !== 'C4'
    || !metadata.groups.every(isHumanGroup)) {
    throw new Error(COHORT_ERROR);
  }
  return metadata.groups as HumanWireGroup[];
}

/** 'C3-129 Mid-2 GABA-GLU-3 POMC' -> its code, number and name. */
function splitLabel(label: string): { code: string; number: number; name: string } {
  const match = LABEL.exec(label);
  return match ? { code: match[1], number: Number(match[2]), name: match[3] } : { code: label, number: Number.MAX_SAFE_INTEGER, name: label };
}

/** The muted note naming a cluster's region; the authors assigned it per cluster, it is not a dissection. */
function regionNote(region: string | null, names: Record<string, string>): string | null {
  return region === null ? null : `Region (cluster-assigned): ${names[region] ?? region}`;
}

/** Adds one donor's metrics over child clusters; a donor without the feature stays null, never 0. */
function sumMetrics(rows: readonly CellMetrics[]): CellMetrics {
  const measured = rows.filter(row => row.positive !== null);
  return cellMetrics(
    rows.reduce((sum, row) => sum + row.eligible, 0),
    measured.length ? measured.reduce((sum, row) => sum + (row.positive ?? 0), 0) : null,
    measured.length ? measured.reduce((sum, row) => sum + (row.logSum ?? 0), 0) : null,
  );
}

function donorUnits(wire: CellWireGene): CellUnit[] {
  const seen = new Map<string, number>();
  return wire.metadata.units.map(unit => {
    const group = unit.group ?? '';
    const index = seen.get(group) ?? 0;
    seen.set(group, index + 1);
    const palette = DATASET_COLORS[group];
    return { id: unit.id, label: unit.label, group: unit.group, color: palette?.[index % palette.length] ?? OTHER_COLOR };
  });
}

/** The gene's cell types at one level: C4 as released, C3 and C2 as exact sums over their C4 clusters. */
function groupsAt(wire: CellWireGene, groups: readonly HumanWireGroup[], level: HumanLevel): CellGroup[] {
  const metrics = wireUnitMetrics(wire);
  const names = (wire.metadata.extra.region_names ?? {}) as Record<string, string>;
  const held = (byUnit: readonly CellMetrics[]) => byUnit.some(row => row.eligible > 0);
  if (level === 'C4') {
    return groups.flatMap((group, g): CellGroup[] => (held(metrics[g]) ? [{
      key: group.key, code: group.code, name: group.name, parent: group.parent, detail: null,
      note: regionNote(group.region, names), pooled: poolCells(metrics[g]), byUnit: metrics[g],
    }] : []));
  }
  const children = new Map<string, number[]>();
  groups.forEach((group, g) => {
    const label = group.parents[level];
    children.set(label, [...(children.get(label) ?? []), g]);
  });
  return [...children.entries()]
    .map(([label, members]) => ({ label, members, ...splitLabel(label) }))
    .sort((a, b) => a.number - b.number || (a.label < b.label ? -1 : 1))
    .flatMap(({ label, members, code, name }): CellGroup[] => {
      const byUnit = wire.metadata.units.map((_, u) => sumMetrics(members.map(g => metrics[g][u])));
      if (!held(byUnit)) return [];
      const parents = new Set(members.map(g => groups[g].parent));
      const regions = new Set(members.map(g => groups[g].region));
      const [region] = regions;
      return [{
        key: label, code, name, parent: parents.size === 1 ? [...parents][0] : null, detail: null,
        note: regions.size === 1 ? regionNote(region ?? null, names) : null, pooled: poolCells(byUnit), byUnit,
      }];
    });
}

/** The gene at `level`, with the C4/C3/C2 switch; each other level is built once, on first use. */
export function humanCells(wire: CellWireGene, level: HumanLevel = 'C4'): CellAtlasReady {
  const groups = checkCohort(wire);
  const units = donorUnits(wire);
  const built = new Map<HumanLevel, CellAtlasReady>();
  const clusters = (id: HumanLevel) => (id === 'C4' ? groups.length : new Set(groups.map(group => group.parents[id])).size);
  const levels: CellLevel[] = LEVELS.map(id => ({ id, label: `${id} (${clusters(id)} clusters)`, at: () => at(id) }));
  function at(id: HumanLevel): CellAtlasReady {
    const cached = built.get(id);
    if (cached) return cached;
    const ready: CellAtlasReady = {
      state: 'ready',
      atlas: 'hypomap-human',
      gene: { id: wire.gene.id, symbol: wire.gene.symbol },
      level: id,
      words: HUMAN_WORDS,
      units,
      groups: groupsAt(wire, groups, id),
      release: { tag: pin.tag, manifestSha256: pin.manifestSha256 },
      cohort: wire.metadata.cohort,
      source: HUMAN_SOURCE,
      exportKind: 'hypomap_human_cell_types',
      levels,
    };
    built.set(id, ready);
    return ready;
  }
  return at(level);
}

const isMiss = (result: CellWireGene | CellAtlasMiss): result is CellAtlasMiss => 'state' in result;

/** The only rename authority for HYPOMAP's human feature names. */
const HUMAN_AUTHORITY: NomenclatureAuthority = 'HGNC';

/**
 * A symbol the export does not hold, read once more under the other members of its
 * HGNC rename group (src/data/symbolRenames.ts): one member found answers; several answer
 * only through the group's current symbol; otherwise null. The ready gene then names the
 * stored symbol. MGI and RGD groups are never read: they rename mouse and rat genes, and
 * reading a human feature through one would be an unannounced ortholog mapping.
 */
async function loadRenamed(symbol: string): Promise<CellWireGene | null> {
  const groups = renameGroupsFor(await loadSymbolRenames(), symbol).filter(group => group.authority === HUMAN_AUTHORITY);
  const own = symbolKey(symbol);
  const partners = new Map<string, string>();
  for (const member of groups.flatMap(group => group.members)) {
    if (symbolKey(member) !== own && !partners.has(symbolKey(member))) partners.set(symbolKey(member), member);
  }
  const found: CellWireGene[] = [];
  for (const partner of partners.values()) {
    const result = await loadWire(partner);
    if (!isMiss(result) && !found.some(gene => gene.record[0] === result.record[0])) found.push(result);
  }
  if (found.length === 1) return found[0];
  const current = new Set(groups.map(group => symbolKey(group.current)));
  const named = found.filter(gene => current.has(symbolKey(gene.gene.symbol)));
  return named.length === 1 ? named[0] : null;
}

/**
 * The gene's C4 cell types (C3 and C2 one switch away), or the miss the export reports. A
 * miss the rename retry does not answer keeps the export's own wording: the 2026-12-11
 * search index holds no aliases, so the tile says the symbol was not found rather than
 * that the gene is absent.
 */
export async function loadHumanCells(symbol: string): Promise<CellAtlasResult> {
  const direct = await loadWire(symbol);
  const result = isMiss(direct) && direct.state === 'missing' ? (await loadRenamed(symbol)) ?? direct : direct;
  return isMiss(result) ? result : humanCells(result);
}

/** The symbol the export stores the gene under, when the search reached it under another name. */
export function storedAs(ready: Pick<CellAtlasReady, 'gene'>, symbol: string): string | null {
  return storedSymbol(ready.gene, symbol);
}
