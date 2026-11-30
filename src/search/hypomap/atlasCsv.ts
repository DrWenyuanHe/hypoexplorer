import { writeCsv } from '../../utils/csv';
import { atlasExportProvenance, exportName } from '../../utils/exportProvenance';
import type { AtlasTable } from './atlas';

export type Csv = { title: string; headers: string[]; rows: (string | number | null)[][] };

/**
 * Download one HypoMap table. The file is named and stamped with the atlas
 * release by the export-provenance seam and written by the CSV seam.
 *
 * The HypoMap views used to open a preview dialog first and download from
 * there, a detour no other download in the app takes; the values the table
 * holds are the ones already drawn on screen, so the buttons now download at
 * once, like every other "Download CSV".
 */
export function downloadAtlasTable(table: AtlasTable): void {
  const { csv } = table;
  writeCsv(exportName(table.subject, [csv.title], 'csv'), csv.headers, csv.rows,
    { provenance: atlasExportProvenance(table.kind, table.subject, table.settings) });
}
