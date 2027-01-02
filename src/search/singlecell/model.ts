import type { ComponentType } from 'react';
import type { AtlasExportKind, AtlasSource } from '../../utils/exportProvenance';

/**
 * The one metric contract every single-cell atlas on the gene page shares (mouse
 * HypoMap, human HYPOMAP snRNA-seq, macaque nuclei), and the shapes its views read.
 *
 * - detected: a cell (or nucleus) with a stored raw count of at least 1;
 * - per-cell value: ln(1 + 10,000 × count / cell total), where the cell total is the
 *   sum of that cell's stored raw counts (never nCount_RNA);
 * - % detected = 100 · positive / eligible; mean when detected = logSum / positive;
 *   mean over all cells = logSum / eligible;
 * - a feature a unit lacks is null, never 0.
 *
 * Each atlas client turns its own release into a `CellAtlasReady`; the species row
 * (src/search/portalCards.tsx), the words it leads with (where.ts), the shared table and matrix (CellAtlasBody.tsx) and
 * the CSV (atlasTable.ts) read only these shapes.
 */

/** The single-cell atlases the gene page knows, one descriptor each (sources.ts). */
export type CellAtlasId = 'hypomap-mouse' | 'hypomap-human' | 'macaque-atlas';

/** The unit of the stored per-cell log-normalized value the means are taken over. */
export const CELL_EXPRESSION_UNIT = 'ln(1 + counts per 10k)';
/** Groups a tile lists. */
export const TEASER_TOP = 3;
/** Rows the panel's table shows before "Show all". */
export const TABLE_ROWS = 30;

// ── Metrics ────────────────────────────────────────────────────────────────

/** Cells in one scope: eligible, detected (null when the feature is absent), and what derives from them. */
export interface CellMetrics {
  eligible: number;
  positive: number | null;
  logSum: number | null;
  /** 100 · positive / eligible. */
  detection: number | null;
  /** Mean when detected: logSum / positive. */
  mean: number | null;
  /** Mean over all cells: logSum / eligible. */
  meanAll: number | null;
}

export function cellMetrics(eligible: number, positive: number | null, logSum: number | null): CellMetrics {
  return {
    eligible, positive, logSum,
    detection: eligible > 0 && positive !== null ? 100 * positive / eligible : null,
    mean: positive && logSum !== null ? logSum / positive : null,
    meanAll: eligible > 0 && logSum !== null ? logSum / eligible : null,
  };
}

/**
 * Pools cells over the units that measured the feature (positive set, eligible above 0).
 * When no unit measured it at all the pool is null, not 0: an absent feature is never
 * reported as an undetected one.
 */
export function poolCells(rows: readonly CellMetrics[]): CellMetrics {
  if (!rows.some(row => row.positive !== null)) return cellMetrics(0, null, null);
  const supported = rows.filter(row => row.positive !== null && row.eligible > 0);
  return cellMetrics(
    supported.reduce((sum, row) => sum + row.eligible, 0),
    supported.reduce((sum, row) => sum + (row.positive ?? 0), 0),
    supported.reduce((sum, row) => sum + (row.logSum ?? 0), 0),
  );
}

// ── Shapes ─────────────────────────────────────────────────────────────────

/** One contributing unit: a mouse dataset, a human donor, a macaque animal. */
export interface CellUnit {
  id: string;
  label: string;
  /** The display label of the unit's group ('Normal', 'Tadross'), or null; unit-group columns are headed by it. */
  group: string | null;
  color: string;
}

/** One cell type (or population) of the atlas at its level. */
export interface CellGroup {
  key: string;
  /** The atlas's own code ('C25-5', 'C4-373', 'e9'). */
  code: string;
  name: string;
  /** The class the group sits in, or null. */
  parent: string | null;
  /** Shown under the name in the panel and as the tile's sub-line (mouse: its C66 children). */
  detail: string | null;
  /** Shown only in the panel, muted, and as its own CSV column (human: its cluster-assigned region). */
  note: string | null;
  pooled: CellMetrics;
  /** One entry per unit, in `units` order. */
  byUnit: readonly CellMetrics[];
}

/** How the atlas names its parts, in running text. */
export interface CellWords {
  group: string;
  parent: string;
  unit: string;
  /** Column header for the unit's identifier ('Accession', 'Donor ID'). */
  unitId: string;
  cells: 'cells' | 'nuclei';
}

/** Another level of the same atlas (human C3, C2), built on demand. */
export interface CellLevel {
  id: string;
  label: string;
  at: () => CellAtlasReady;
}

export interface CellAtlasReady {
  state: 'ready';
  atlas: CellAtlasId;
  /** `relation`: how the gene relates to the symbol searched, when it was reached by another name of it (GeneLink). */
  gene: { id: string; symbol: string; relation?: string };
  /** The level `groups` are at ('C25', 'C4', 'registered'). */
  level: string;
  words: CellWords;
  units: readonly CellUnit[];
  /** In the atlas's own order. */
  groups: readonly CellGroup[];
  /** The regions the atlas assigns its cells to, pooled over every cell type; absent when it records none. */
  regions?: readonly { name: string; pooled: CellMetrics }[];
  release: { tag: string; manifestSha256: string };
  cohort: string;
  source: AtlasSource;
  exportKind: AtlasExportKind;
  /** Every level the panel offers, this one included; two or more show a Level switch. */
  levels?: readonly CellLevel[];
}

/**
 * A symbol the atlas cannot resolve to one feature. A miss `withoutAliases` comes from a
 * release whose search index holds no aliases, so the gene may be stored under another symbol.
 */
export type CellAtlasMiss = { state: 'missing'; withoutAliases?: true } | { state: 'ambiguous'; candidates: readonly string[] };
export type CellAtlasResult = CellAtlasReady | CellAtlasMiss;
export type RankField = 'detection' | 'meanAll';

// ── Ranking and wording ────────────────────────────────────────────────────

/** Descending by the pooled field; a group without a value sinks to the end; ties keep the atlas's order. */
export function rankCellGroups(groups: readonly CellGroup[], field: RankField = 'detection'): CellGroup[] {
  return groups
    .map((group, order) => ({ group, order }))
    .sort((a, b) => {
      const x = a.group.pooled[field];
      const y = b.group.pooled[field];
      if (x === null || y === null) return x === y ? a.order - b.order : x === null ? 1 : -1;
      return y - x || a.order - b.order;
    })
    .map(({ group }) => group);
}

/** Preserve small nonzero fractions and distinguish them from exact zero or full detection. */
export function formatDetection(value: number | null): string {
  if (value === null) return '—';
  if (value > 0 && value < 0.01) return `${value.toPrecision(2)}%`;
  const gap = 100 - value;
  const digits = gap > 0 ? Math.max(2, 1 - Math.floor(Math.log10(gap))) : 2;
  return `${value.toFixed(digits)}%`;
}

/** Keep two significant digits for means too small for two decimal places. */
export function formatCellMean(value: number | null): string {
  if (value === null) return '—';
  return value > 0 && value < 0.01 ? value.toPrecision(2) : value.toFixed(2);
}

/** Groups with a measured feature and at least one eligible cell or nucleus. */
export function measuredGroups(groups: readonly CellGroup[]): CellGroup[] {
  return groups.filter(g => g.pooled.detection !== null);
}

/** Groups with a count in at least one cell or nucleus. */
export function detectedGroups(groups: readonly CellGroup[]): CellGroup[] {
  return measuredGroups(groups).filter(g => (g.pooled.positive ?? 0) > 0);
}

/**
 * The groups a tile lists: the most detected of detectedGroups. A group with no count is
 * never listed, so a gene detected nowhere lists nothing rather than three groups at 0%.
 */
export function teaserGroups(groups: readonly CellGroup[]): CellGroup[] {
  return rankCellGroups(detectedGroups(groups)).slice(0, TEASER_TOP);
}

/** Pooled metrics per unit group (first-seen order), or [] when no unit carries a group. */
export function unitGroupMetrics(ready: CellAtlasReady, group: CellGroup): { group: string; metrics: CellMetrics }[] {
  const names = [...new Set(ready.units.flatMap(unit => (unit.group === null ? [] : [unit.group])))];
  return names.map(name => ({
    group: name,
    metrics: poolCells(group.byUnit.filter((_, i) => ready.units[i]?.group === name)),
  }));
}

/** Candidates a message names before "and N more". */
const CANDIDATES_SHOWN = 5;

/** 'A, B, C, D, E and 3 more': a candidate list a reader can scan. */
export function candidateList(candidates: readonly string[]): string {
  const shown = candidates.slice(0, CANDIDATES_SHOWN).join(', ');
  const rest = candidates.length - CANDIDATES_SHOWN;
  return rest > 0 ? `${shown} and ${rest} more` : shown;
}

/** The sentence a tile and a panel show for a symbol the atlas cannot resolve. */
export function missText(miss: CellAtlasMiss, symbol: string, atlasName: string): string {
  if (miss.state === 'ambiguous') {
    return `${symbol} matches more than one ${atlasName} gene: ${candidateList(miss.candidates)}. Search one of them.`;
  }
  // A miss is of the symbol, not of the gene: the atlas may hold it under a name no list pairs with this one.
  return `${atlasName} lists no gene named ${symbol}${miss.withoutAliases ? ', and its gene list holds no aliases' : ''}.`;
}

/** A pin whose release has been built and checked: its manifest SHA-256 is set. */
export function isPinnedRelease(pin: { manifestSha256: string }): boolean {
  return /^[a-f0-9]{64}$/.test(pin.manifestSha256);
}

// ── The descriptor each atlas registers (sources.ts) ───────────────────────

export interface CellSource {
  id: CellAtlasId;
  /** The species its tile is headed by; atlases of different species are never pooled. */
  species: 'Mouse' | 'Human' | 'Macaque';
  name: string;
  method: string;
  /** The open panel's heading. */
  drillTitle: string;
  /** The credit line, in the tile's (?) and under the panel. */
  credit: string;
  /** Read at call time: the build flag and a built pin. */
  enabled(): boolean;
  load(symbol: string): Promise<CellAtlasResult>;
  Panel: ComponentType<{ symbol: string }>;
}
