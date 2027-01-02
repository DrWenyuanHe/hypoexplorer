import release from '../../../hypomap-release.json';
import { type AtlasTable, cellGroupTable } from '../singlecell/atlasTable';
import { type CellAtlasReady, type CellAtlasResult, type CellWords, cellMetrics, poolCells } from '../singlecell/model';
import { HYPOMAP_SOURCE, loadAtlasGene, type ReadyAtlas, WHOLE } from './atlas';
import children from './c25Children.json';

/**
 * The HypoMap atlas as the gene page's species row reads it: its C25 cell types
 * across the whole hypothalamus, each pooled over the contributing datasets, in the
 * shared cell-atlas shape (src/search/singlecell/model.ts).
 */

/** One colour per contributing dataset, in export order (By dataset and the dot matrix). */
export const HYPOMAP_DATASET_COLORS = ['#376592', '#a6632c', '#338071', '#96577f', '#577a32', '#785ca5', '#a94953', '#24758b', '#7d663a', '#58768c', '#5c6fc6', '#aa5835', '#3c8262', '#8e5272', '#777442', '#315f83', '#6578a2', '#a35c53'];

const MOUSE_WORDS: CellWords = { group: 'cell type', parent: 'class', unit: 'dataset', unitId: 'Accession', cells: 'cells' };

/**
 * The C66 clusters inside each C25 type, most cells first, counted from the pinned atlas's
 * obs by scripts/hypomap/c25_children.py (no expression values). The release names a type
 * only "GLU-5"; its children ("Pomc.GLU-5 · Tac2.GLU-5 · Bace2.GLU-5") say what it holds.
 * A JSON import types each [label, cells] pair as (string | number)[]; the script writes pairs.
 */
const C25_CHILDREN = children.c25 as unknown as Readonly<Record<string, readonly (readonly [label: string, cells: number])[]>>;

/** "C66-19: Pomc.GLU-5" → "Pomc.GLU-5". */
const withoutCode = (label: string) => label.replace(/^C\d+-\d+:\s*/, '');

/** A C25 label's C66 children by name, joined ' · ', or null when the atlas records none. */
export function c25Detail(label: string): string | null {
  // biome-ignore lint/suspicious/noPrototypeBuiltins: Object.hasOwn requires ES2022; the app targets ES2020.
  const entries = Object.prototype.hasOwnProperty.call(C25_CHILDREN, label) ? C25_CHILDREN[label] : undefined;
  return entries?.length ? entries.map(([child]) => withoutCode(child)).join(' · ') : null;
}

/** The C25 cell types of one loaded gene, with each dataset as a unit. */
export function toCellAtlas(atlas: ReadyAtlas): CellAtlasReady {
  return {
    state: 'ready',
    atlas: 'hypomap-mouse',
    gene: { id: atlas.gene.id, symbol: atlas.gene.symbol, relation: atlas.relation },
    level: 'C25',
    words: MOUSE_WORDS,
    units: atlas.datasets.map((dataset, i) => ({
      id: dataset.id, label: dataset.label, group: null, color: HYPOMAP_DATASET_COLORS[i % HYPOMAP_DATASET_COLORS.length],
    })),
    groups: atlas.cellTypes.map(type => {
      const byUnit = type.byDataset.map(row => cellMetrics(row.eligible, row.positive, row.logSum));
      return {
        key: type.label, code: type.cluster, name: type.name, parent: type.cellClass, detail: c25Detail(type.label), note: null,
        pooled: poolCells(byUnit), byUnit,
      };
    }),
    regions: atlas.namedRegions.map(name => ({ name, pooled: atlas.pooled[name] })),
    release: { tag: release.tag, manifestSha256: release.manifestSha256 },
    cohort: atlas.metadata.cohort,
    source: HYPOMAP_SOURCE,
    exportKind: 'hypomap_cell_types',
  };
}

/**
 * Every cell type, pooled and per dataset (the By cell type download): one row for the pooled
 * cells, then one per contributing dataset, with its C66 children, % detected and both means.
 */
export function cellTypeTable(atlas: ReadyAtlas): AtlasTable {
  return cellGroupTable(toCellAtlas(atlas), { region: WHOLE }, atlas.searched);
}

/** The gene's C25 cell types, or the miss (missing, ambiguous) the atlas reports. */
export function loadMouseCells(symbol: string): Promise<CellAtlasResult> {
  return loadAtlasGene(symbol).then(result => (result.state === 'ready' ? toCellAtlas(result) : result));
}
