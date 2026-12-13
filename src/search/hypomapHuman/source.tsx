import { lazyView, ViewLoading } from '../../common/lazyView';
import pin from '../../../hypomap-human-release.json';
import { type CellSource, isPinnedRelease } from '../singlecell/model';

/**
 * The human HYPOMAP snRNA-seq atlas (Tadross et al. 2025) in the gene page's human
 * single-cell lane. Off unless the build sets VITE_HYPOMAP_HUMAN_EXPRESSION=1 and
 * hypomap-human-release.json pins a built release. The client (atlas.ts) and the panel
 * load in their own chunks, on first use.
 */
export const HYPOMAP_HUMAN_CELLS: CellSource = {
  id: 'hypomap-human',
  row: 'human',
  name: 'HYPOMAP snRNA-seq',
  method: 'human single-nucleus',
  tileLabel: 'Every cell type and donor',
  drillTitle: 'HYPOMAP human snRNA-seq',
  credit: 'Tadross et al. 2025, Nature · CELLxGENE Discover, CC BY 4.0 · aggregated by HypoExplorer',
  enabled: () => import.meta.env.VITE_HYPOMAP_HUMAN_EXPRESSION === '1' && isPinnedRelease(pin),
  load: symbol => import('./atlas').then(module => module.loadHumanCells(symbol)),
  Panel: lazyView(() => import('./HumanPanel').then(module => module.HumanPanel), <ViewLoading label="Loading HYPOMAP…" />),
};
