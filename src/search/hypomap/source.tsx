import { lazyView, ViewLoading } from '../../common/lazyView';
import pin from '../../../hypomap-release.json';
import { type CellSource, isPinnedRelease } from '../singlecell/model';

/**
 * The mouse HypoMap atlas in the gene page's animal single-cell lane. Off unless the
 * build sets VITE_HYPOMAP_EXPRESSION=1 and hypomap-release.json pins a built release.
 * The client and the panel load in their own chunks, on first use.
 */
export const HYPOMAP_MOUSE_CELLS: CellSource = {
  id: 'hypomap-mouse',
  row: 'animal',
  name: 'HypoMap',
  method: 'mouse single-cell',
  tileLabel: 'Every cell type and study',
  drillTitle: 'HypoMap mouse single-cell atlas',
  credit: 'Steuernagel et al. 2022, Nat Metab · CELLxGENE Discover, CC BY 4.0 · aggregated by HypoExplorer',
  enabled: () => import.meta.env.VITE_HYPOMAP_EXPRESSION === '1' && isPinnedRelease(pin),
  load: symbol => import('./cellAtlas').then(module => module.loadMouseCells(symbol)),
  Panel: lazyView(() => import('./HypoMapPreview').then(module => module.HypoMapPreview), <ViewLoading label="Loading HypoMap…" />),
};
