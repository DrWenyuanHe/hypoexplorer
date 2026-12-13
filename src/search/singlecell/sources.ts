import { HYPOMAP_MOUSE_CELLS } from '../hypomap/source';
import { HYPOMAP_HUMAN_CELLS } from '../hypomapHuman/source';
import { MACAQUE_ATLAS_CELLS } from '../macaqueAtlas/source';
import type { CellAtlasId, CellSource } from './model';

/**
 * The single-cell atlases the gene page can show, in lane order: each row's lane
 * (portalCards.tsx) lists its enabled sources in this order. A descriptor is the only
 * place an atlas joins the page; its client and panel load on first use.
 */
const CELL_SOURCES: readonly CellSource[] = [HYPOMAP_MOUSE_CELLS, MACAQUE_ATLAS_CELLS, HYPOMAP_HUMAN_CELLS];

/** The row's atlases whose build flag is on and whose pin names a built release, read at call time. */
export function enabledCellSources(row: CellSource['row']): CellSource[] {
  return CELL_SOURCES.filter(source => source.row === row && source.enabled());
}

export function isCellSource(id: string): id is CellAtlasId {
  return CELL_SOURCES.some(source => source.id === id);
}

export function cellSource(id: CellAtlasId): CellSource {
  const source = CELL_SOURCES.find(candidate => candidate.id === id);
  if (!source) throw new Error(`Unknown single-cell atlas: ${id}`);
  return source;
}
