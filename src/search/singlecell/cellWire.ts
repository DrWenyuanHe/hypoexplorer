import { counterparts } from '../../data/genePairs';
import { type CellAtlasId, type CellAtlasMiss, type CellGroup, type CellMetrics, cellMetrics, poolCells } from './model';
import { type ReleaseManifest, type ReleaseReader, remember, resolveSymbol, type SearchIndex, symbolKey } from './releaseReader';

/**
 * Schema 3: the single-cell release the human and macaque atlases publish, written by
 * scripts/hypomap/cell_atlas_wire.py. One feature axis; per unit (donor, animal) and
 * per group (cell type, population) the eligible cells, detected cells and the sum of
 * ln(1 + 10,000 × count / cell total) over the detected cells.
 *
 *   manifest.json         {atlas, schema_version: 3, gene_count, shard_size, files, …}
 *   metadata.json.gz      CellWireMetadata
 *   search-index.json.gz  {genes: [id, symbol, name][], current_symbols, aliases, outside_export_candidates}
 *   genes-NNNN.json.gz    CellWireRecord[]
 */

export const CELL_WIRE_SCHEMA = 3;

export interface CellWireUnit { id: string; label: string; group: string | null; [field: string]: unknown }
export interface CellWireGroup { key: string; code: string; name: string; parent: string | null; [field: string]: unknown }
export interface CellWireMetadata {
  atlas: CellAtlasId;
  cohort: string;
  cell_noun: 'cells' | 'nuclei';
  atlas_cells: number;
  level: string;
  units: CellWireUnit[];
  groups: CellWireGroup[];
  /** [unit][group]: cells of that group the unit holds. */
  eligible: number[][];
  extra: Record<string, unknown>;
}
export type CellWireGeneRow = [id: string, symbol: string, name: string];
/** [position, per unit: [detected cells per group, log sums per group], or null when the unit lacks the feature]. */
export type CellWireRecord = [position: number, units: ([positive: number[], logSum: number[]] | null)[]];
export interface CellWireGene {
  gene: { id: string; symbol: string; name: string };
  metadata: CellWireMetadata;
  record: CellWireRecord;
}

const isCounts = (values: unknown, length: number) => Array.isArray(values) && values.length === length;

/**
 * Loads one gene of a schema-3 release through `reader`, refusing any release that is not
 * `atlas`'s or whose shapes disagree with its metadata. One load per symbol (case and
 * surrounding space ignored); `reader.reset()` forgets them with the files.
 */
export function cellWireLoader(reader: ReleaseReader, atlas: CellAtlasId): (symbol: string) => Promise<CellWireGene | CellAtlasMiss> {
  const genes = reader.cache<CellWireGene | CellAtlasMiss>();
  const refuse = () => new Error(`Expected a schema-3 ${atlas} export`);

  async function release() {
    const [manifest, metadata, index] = await Promise.all([
      reader.read<ReleaseManifest>('manifest.json'),
      reader.read<CellWireMetadata>('metadata.json.gz'),
      reader.read<SearchIndex<CellWireGeneRow>>('search-index.json.gz'),
    ]);
    if (manifest.schema_version !== CELL_WIRE_SCHEMA || manifest.atlas !== atlas || metadata.atlas !== atlas
      || !Array.isArray(metadata.units) || !Array.isArray(metadata.groups) || !isCounts(metadata.eligible, metadata.units.length)
      || !metadata.eligible.every(row => isCounts(row, metadata.groups.length))) {
      throw refuse();
    }
    return { metadata, index };
  }

  async function load(symbol: string): Promise<CellWireGene | CellAtlasMiss> {
    const { metadata, index } = await release();
    // Both primate atlases name their features by human symbols.
    const found = resolveSymbol(index, symbol, counterparts('human', symbol));
    // A release without aliases (the human 2026-12-11 tag) cannot say a gene is absent, only that no feature has this symbol.
    if (found.state === 'missing' && !Object.keys(index.aliases).length) return { state: 'missing', withoutAliases: true };
    if (found.state !== 'found') return found;
    const record = await reader.record<CellWireRecord>(found.position);
    const units = record[1];
    if (!isCounts(units, metadata.units.length)
      || !units.every(entry => entry === null || (isCounts(entry, 2) && isCounts(entry[0], metadata.groups.length) && isCounts(entry[1], metadata.groups.length)))) {
      throw refuse();
    }
    const [id, geneSymbol, name] = index.genes[found.position];
    return { gene: { id, symbol: geneSymbol, name }, metadata, record };
  }

  return symbol => remember(genes, symbolKey(symbol), () => load(symbol));
}

/** [group][unit] metrics of one gene; a unit that lacks the feature is null, never 0. */
export function wireUnitMetrics(wire: CellWireGene): CellMetrics[][] {
  const { metadata, record } = wire;
  return metadata.groups.map((_, g) => metadata.units.map((__, u) => {
    const entry = record[1][u];
    return cellMetrics(metadata.eligible[u][g], entry?.[0][g] ?? null, entry?.[1][g] ?? null);
  }));
}

/** The groups in wire order, each pooled over its units; a group no unit holds is left out. */
export function wireGroups(wire: CellWireGene): CellGroup[] {
  const metrics = wireUnitMetrics(wire);
  return wire.metadata.groups.flatMap((group, g): CellGroup[] => {
    const byUnit = metrics[g];
    if (!byUnit.some(row => row.eligible > 0)) return [];
    return [{
      key: group.key, code: group.code, name: group.name, parent: group.parent,
      detail: null, note: null, pooled: poolCells(byUnit), byUnit,
    }];
  });
}
