import { writeCsv } from '../../utils/csv';
import {
  type AtlasExportKind, type AtlasSubject, atlasExportProvenance, type ExportSettings, exportName,
} from '../../utils/exportProvenance';
import { CELL_EXPRESSION_UNIT, type CellAtlasReady } from './model';
import { storedSymbol } from './releaseReader';

/** A table as a view previews and downloads it. */
export type Csv = { title: string; headers: string[]; rows: (string | number | null)[][] };

/** A table with what the export-provenance seam records for it. */
export type AtlasTable = { kind: AtlasExportKind; csv: Csv; subject: AtlasSubject; settings: ExportSettings };

/**
 * Download one atlas table at once: named and stamped with the atlas release (and its
 * citation and licence) by the export-provenance seam, written by the CSV seam.
 */
export function downloadAtlasTable(table: AtlasTable): void {
  const { csv } = table;
  writeCsv(exportName(table.subject, [csv.title], 'csv'), csv.headers, csv.rows,
    { provenance: atlasExportProvenance(table.kind, table.subject, table.settings) });
}

const cap = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/**
 * Every group at the atlas's level, pooled and per unit: one row for the pooled cells,
 * then one per contributing unit, so the file holds both the ranked table and the dot
 * matrix. Absent values are blank, never 0.
 *
 * `symbol` is the page's symbol. When it reached the gene under another name (a rename
 * retry, an alias), the file names both, like the tile and the panel: the title reads
 * 'IFT54 (stored as TRAF3IP1)' and the settings record `searchedSymbol`.
 */
export function cellGroupTable(ready: CellAtlasReady, settings: ExportSettings = {}, symbol?: string): AtlasTable {
  const { words } = ready;
  const metrics = (m: { eligible: number; positive: number | null; detection: number | null; mean: number | null; meanAll: number | null }) =>
    [m.eligible, m.positive, m.detection, m.mean, m.meanAll];
  const searched = symbol !== undefined && storedSymbol(ready.gene, symbol) ? symbol.trim() : null;
  const gene = searched ? `${searched} (stored as ${ready.gene.symbol})` : ready.gene.symbol;
  return {
    kind: ready.exportKind,
    csv: {
      title: `${gene} · Expression by ${words.group}`,
      headers: [
        cap(words.group), 'Cluster', cap(words.parent), 'Detail', 'Note', cap(words.unit), words.unitId, `${cap(words.unit)} group`,
        `Eligible ${words.cells}`, `Detected ${words.cells}`, '% detected',
        `Mean when detected, ${CELL_EXPRESSION_UNIT}`, `Mean over all ${words.cells}, ${CELL_EXPRESSION_UNIT}`,
      ],
      rows: ready.groups.flatMap(group => {
        const head = [group.name, group.code, group.parent, group.detail, group.note];
        return [
          [...head, `All contributing ${words.unit}s (pooled)`, null, null, ...metrics(group.pooled)],
          ...ready.units.map((unit, i) => [...head, unit.label, unit.id, unit.group, ...metrics(group.byUnit[i])]),
        ];
      }),
    },
    subject: {
      shape: 'atlas', source: ready.source, release: ready.release, cohort: ready.cohort, gene: ready.gene,
      expressionUnit: CELL_EXPRESSION_UNIT,
    },
    settings: { ...settings, level: ready.level, ...(searched ? { searchedSymbol: searched } : {}) },
  };
}
