// The pathway matrix of a side-by-side comparison: which columns it may hold,
// the (db, pathway) rows across them, and what its tables and downloads say.
//
// The gene side has compareCell for the claim a column makes about a gene. The
// pathway side's version of that claim is simpler, but just as easy to get
// wrong: a column whose enrichment table nobody has read must never sit in the
// matrix, because there an absent pathway prints as "not detected" and "–" in
// every row. A column that failed, names a track the dataset lacks, or has no
// enrichment results is held out and named beside the matrix. One still on its
// way (loading, or a track bundle ready while its pathway sibling is in flight:
// an EMPTY pathway list, not a read one) is held out too, but as a wait: it is
// counted as progress (`pending`), never listed among the columns left out.
//
// Both compare surfaces build their matrix here, from the track-column states
// they already hold. The Compare tab used to pass every ready population, so a
// population whose sibling had not landed read "not detected" down the whole
// matrix; the compare set had its own copy of this rule. Now there is one.
//
// Pathway identity is (db, pathway), as in the pathway-table seam: GO and
// Reactome can both publish "Glycolysis", and those are two rows.

import { rawValueRows } from '../utils/excelExport';
import type { PopData } from '../types';
import type { TrackColumnStatus } from '../data/trackColumns';
import type { ColumnNoun, CompareColumn } from './compareColumns';
import { cellDE, compareCell } from './compareCell';

/**
 * What the matrix needs to know about where a column's data stands. A track
 * column (trackColumns.ts) and a compare-set column state both have this shape.
 */
export interface PathwaySource {
  status: TrackColumnStatus;
  /** The pathway sibling has landed, or definitively has not. */
  pathwaysSettled: boolean;
  /**
   * The sibling settled without a table being read (absent or failed), so the
   * column's enrichment is unknown rather than empty.
   */
  pathwaysUnreadable?: boolean;
  /** Whether asking again could read an unread table (false for a cached miss). */
  pathwaysRetryable?: boolean;
  /** Load the column again; for an unread pathway table this re-asks for the sibling. */
  retry?: (() => void) | null;
  /** Null when the dataset is not in this build's registry. */
  dataset: { supportsPathways: boolean } | null;
  popData: PopData | null;
}

export interface PathwayColumnInput {
  column: CompareColumn;
  source: PathwaySource;
}

export type PathwayAbsence =
  | 'loading'
  | 'failed to load'
  | 'track not in this dataset'
  | 'no enrichment results'
  | 'enrichment table not read'
  | 'no enrichment table for this comparison'
  | 'loading pathways…';

/**
 * Why a column cannot be in the pathway matrix, or null when it can: its
 * enrichment table was read and has rows.
 */
export function pathwayAbsence(source: PathwaySource): PathwayAbsence | null {
  if (source.status === 'loading') return 'loading';
  if (source.status === 'failed') return 'failed to load';
  if (source.status === 'unknown-track') return 'track not in this dataset';
  if (!source.dataset?.supportsPathways) return 'no enrichment results';
  if (!source.pathwaysSettled) return 'loading pathways…';
  const rows = source.popData?.allPathways.length ?? 0;
  // A sibling that could not be read says nothing about the enrichment: it is
  // not "no results", which would claim a table somebody read was empty.
  if (rows === 0 && source.pathwaysUnreadable) return 'enrichment table not read';
  // Read, but holding no block for the active contrast (a legacy default-only
  // sibling under a non-default comparison): absent, not empty.
  if (rows === 0 && source.popData && !source.popData.hasPathwayTable) return 'no enrichment table for this comparison';
  if (!source.popData || rows === 0) return 'no enrichment results';
  return null;
}

/** The reasons a later render could still clear. */
const PENDING: ReadonlySet<PathwayAbsence> = new Set(['loading', 'loading pathways…']);

/**
 * Whether a column's place in the matrix is still undecided: the column, or
 * its enrichment table, is on its way. A wait, not an absence, so a view
 * reports it as progress and never names it among the columns left out.
 */
export function pathwayPending(source: PathwaySource): boolean {
  const reason = pathwayAbsence(source);
  return reason !== null && PENDING.has(reason);
}

export interface PathwayEntry {
  NES: number;
  padj: number;
  pval: number;
  leadingEdge?: string[];
}

export interface UnifiedPathway {
  pathway: string;
  db: string;
  size: number;
  /**
   * Keyed by column key; only the matrix's columns. A key with no entry is a
   * column that WAS read and has no row for this pathway.
   */
  pops: Record<string, PathwayEntry>;
  /**
   * The strongest |NES| this pathway reaches in ANY column — the cross-column
   * analogue of the single-track |NES| ranking.
   *
   * Precomputed while the row is built, not derived in the sort comparator: a
   * comparator that re-spread `Object.values(pops)` would turn an O(n log n)
   * sort into O(n log n × columns) on every keystroke.
   */
  maxAbsNES: number;
}

export interface ComparePathwayMatrix {
  /** The columns whose enrichment table was read, in input order. */
  columns: CompareColumn[];
  /** The matrix's columns' data, keyed by column key. */
  popDataMap: Record<string, PopData>;
  /**
   * The columns held out for good, in input order, and why: failed, an
   * unknown track, or no enrichment results. A column still on its way is
   * not here; it is counted in `pending`.
   */
  absent: Array<{
    column: CompareColumn;
    reason: PathwayAbsence;
    /**
     * Ask again, for a column whose enrichment table was not read: its track
     * is ready, so no failed-load alert offers a retry for it.
     */
    retry?: () => void;
  }>;
  /** Columns held out that may still arrive (loading, or their pathways are). */
  pending: number;
  /** Every (db, pathway) any of the columns reports, unordered. */
  rows: UnifiedPathway[];
}

export function comparePathwayMatrix(inputs: readonly PathwayColumnInput[]): ComparePathwayMatrix {
  const columns: CompareColumn[] = [];
  const popDataMap: Record<string, PopData> = {};
  const absent: ComparePathwayMatrix['absent'] = [];
  let pending = 0;
  const byKey = new Map<string, UnifiedPathway>();
  for (const { column, source } of inputs) {
    const reason = pathwayAbsence(source);
    // pathwayAbsence returns null only with popData present.
    const pd = source.popData;
    if (reason !== null && PENDING.has(reason)) {
      pending++;
      continue;
    }
    if (reason !== null || !pd) {
      // Only where another read is possible: a cached miss would answer the
      // same way without a request, and a button that changes nothing misleads.
      const retry = reason === 'enrichment table not read' && source.pathwaysRetryable !== false ? source.retry ?? undefined : undefined;
      absent.push({ column, reason: reason ?? 'no enrichment results', ...(retry ? { retry } : {}) });
      continue;
    }
    columns.push(column);
    popDataMap[column.key] = pd;
    for (const p of pd.allPathways) {
      const key = `${p.db}\u0000${p.pathway}`;
      let row = byKey.get(key);
      if (!row) {
        row = { pathway: p.pathway, db: p.db, size: p.size, pops: {}, maxAbsNES: 0 };
        byKey.set(key, row);
      }
      row.pops[column.key] = { NES: p.NES, padj: p.padj, pval: p.pval, leadingEdge: p.leadingEdge };
      const abs = Math.abs(p.NES);
      if (abs > row.maxAbsNES) row.maxAbsNES = abs;
    }
  }
  return {
    columns,
    popDataMap,
    absent,
    pending,
    rows: [...byKey.values()],
  };
}

/** Rank by the strongest |NES| in any column. */
export function byMaxAbsNES(a: UnifiedPathway, b: UnifiedPathway): number {
  return b.maxAbsNES - a.maxAbsNES;
}

/** How many of the matrix's columns report the pathway. */
export function reportingColumns(matrix: ComparePathwayMatrix, row: UnifiedPathway): number {
  return matrix.columns.filter((col) => row.pops[col.key]).length;
}

export interface LeadingEdgeGene {
  /** The first spelling seen; columns of different species may differ by case. */
  gene: string;
  count: number;
  /** Column keys whose leading edge carries the gene. */
  pops: string[];
}

/**
 * The pathway's leading-edge genes across the matrix's columns, most shared
 * first. Keyed case-insensitively, so a gene that one species writes Pomc and
 * another POMC counts as one gene.
 */
export function leadingEdgeOverlap(matrix: ComparePathwayMatrix, row: UnifiedPathway): LeadingEdgeGene[] {
  const entries = new Map<string, LeadingEdgeGene>();
  for (const col of matrix.columns) {
    const edge = row.pops[col.key]?.leadingEdge;
    if (!edge) continue;
    for (const gene of edge) {
      const key = gene.toUpperCase();
      let entry = entries.get(key);
      if (!entry) {
        entry = { gene, count: 0, pops: [] };
        entries.set(key, entry);
      }
      entry.count += 1;
      entry.pops.push(col.key);
    }
  }
  return [...entries.values()].sort((a, b) => b.count - a.count || a.gene.localeCompare(b.gene));
}

/** A column's own spelling of a gene (Pomc for POMC), or the gene as given. */
export function ownSpelling(matrix: ComparePathwayMatrix, column: CompareColumn, gene: string): string {
  const cell = compareCell(column, matrix.popDataMap, gene);
  return cell.kind === 'measured' ? cell.gene : gene;
}

type SheetRow = Record<string, string | number>;

/** The pathway table's download: one row per pathway, NES and padj per column. */
export function pathwayMatrixRows(matrix: ComparePathwayMatrix, rows: readonly UnifiedPathway[]): SheetRow[] {
  return rows.map((p) => {
    const row: SheetRow = { Pathway: p.pathway, DB: p.db, Size: p.size };
    for (const col of matrix.columns) {
      const d = p.pops[col.key];
      row[`${col.key}_NES`] = d ? d.NES : '';
      row[`${col.key}_padj`] = d ? d.padj : '';
    }
    return row;
  });
}

/**
 * The leading-edge download's two sheets: each gene's statistics in every
 * column, and the per-sample values in each column's own spelling.
 */
export function leadingEdgeSheets(
  matrix: ComparePathwayMatrix,
  row: UnifiedPathway,
  overlap: readonly LeadingEdgeGene[],
  noun: ColumnNoun,
): { genes: SheetRow[]; rawValues: SheetRow[] } {
  const nPops = reportingColumns(matrix, row);
  const genes = overlap.map(({ gene, count, pops: inPops }) => {
    const out: SheetRow = { Gene: gene, [noun.short]: `${count}/${nPops}` };
    for (const col of matrix.columns) {
      const de = cellDE(compareCell(col, matrix.popDataMap, gene));
      out[`${col.key}_logFC`] = de?.logFC ?? '';
      out[`${col.key}_PValue`] = de?.PValue ?? '';
      out[`${col.key}_FDR`] = de?.FDR ?? '';
      out[`${col.key}_InLeadingEdge`] = inPops.includes(col.key) ? 'Yes' : 'No';
    }
    return out;
  });
  const symbols = overlap.map(({ gene }) => gene);
  const rawValues: SheetRow[] = [];
  for (const col of matrix.columns) {
    const own = symbols.map((g) => ownSpelling(matrix, col, g));
    // The column key first; the shared builder's order (Pop, Gene, Sample,
    // Condition, <value>) is kept by the spread.
    for (const r of rawValueRows(matrix.popDataMap[col.key], own)) rawValues.push({ [noun.exportHeader]: col.key, ...r });
  }
  return { genes, rawValues };
}
