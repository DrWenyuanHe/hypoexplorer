// Single source of truth for FGSEA database list + filter defaults.
// Preprocess emits pathways keyed under these DB names.
import type { DbName } from '../types';

export const DB_NAMES: DbName[] = ['GO_BP', 'HALLMARK', 'KEGG', 'REACTOME'];
/**
 * How each database is written on screen, in every view. The name above stays
 * the data key: bundles, exports and shared links carry it.
 */
export const DB_LABELS: Record<DbName, string> = {
  GO_BP: 'GO:BP', HALLMARK: 'Hallmark', KEGG: 'KEGG', REACTOME: 'Reactome',
};
/** The display name for a database key; a key nobody has named reads as it is. */
export const dbLabel = (db: string): string => DB_LABELS[db as DbName] ?? db;
export const DB_DEFAULT_FILTER: Record<DbName, boolean> = Object.fromEntries(
  DB_NAMES.map((db) => [db, true]),
) as Record<DbName, boolean>;
