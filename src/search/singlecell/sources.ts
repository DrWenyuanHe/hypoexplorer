import { HYPOMAP_MOUSE_CELLS } from '../hypomap/source';
import { HYPOMAP_HUMAN_CELLS } from '../hypomapHuman/source';
import { MACAQUE_ATLAS_CELLS } from '../macaqueAtlas/source';
import type { CellAtlasId, CellSource } from './model';

/**
 * The single-cell atlases the app can show, one per species, in the order the gene page's
 * species row (portalCards.tsx) and the search page (speciesWhere.tsx) list them. A
 * descriptor is the only place an atlas joins; its client and panel load on first use.
 */
const CELL_SOURCES: readonly CellSource[] = [HYPOMAP_MOUSE_CELLS, HYPOMAP_HUMAN_CELLS, MACAQUE_ATLAS_CELLS];

/** The atlases whose build flag is on and whose pin names a built release, read at call time. */
export function enabledCellSources(): CellSource[] {
  return CELL_SOURCES.filter(source => source.enabled());
}

/** The atlases this build leaves out. */
export function disabledCellSources(): CellSource[] {
  return CELL_SOURCES.filter(source => !source.enabled());
}

export function isCellSource(id: string): id is CellAtlasId {
  return CELL_SOURCES.some(source => source.id === id);
}

export function cellSource(id: CellAtlasId): CellSource {
  const source = CELL_SOURCES.find(candidate => candidate.id === id);
  if (!source) throw new Error(`Unknown single-cell atlas: ${id}`);
  return source;
}
