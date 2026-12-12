import { lazyView, ViewLoading } from '../../common/lazyView';
import pin from '../../../macaque-atlas-release.json';
import { type CellSource, isPinnedRelease } from '../singlecell/model';

/**
 * Per-nucleus expression in the macaque hypothalamus (Lei et al. 2024, the registered
 * macaque_snrna dataset) in the gene page's animal single-cell lane. Off unless the
 * build sets VITE_MACAQUE_ATLAS_EXPRESSION=1 and macaque-atlas-release.json pins a
 * built release. The client (./atlas) and the panel (./MacaquePanel) load in their own
 * chunks, on first use.
 */
export const MACAQUE_ATLAS_CELLS: CellSource = {
  id: 'macaque-atlas',
  row: 'animal',
  name: 'Macaque atlas',
  method: 'macaque single-nucleus · Lei et al. 2024',
  tileLabel: 'Every population and animal',
  drillTitle: 'Macaque hypothalamus nuclei (Lei et al. 2024)',
  credit: 'Lei et al. 2024, Cell Metab (CNP0003785) · aggregated per population by HypoExplorer',
  enabled: () => import.meta.env.VITE_MACAQUE_ATLAS_EXPRESSION === '1' && isPinnedRelease(pin),
  load: symbol => import('./atlas').then(module => module.loadMacaqueCells(symbol)),
  Panel: lazyView(() => import('./MacaquePanel').then(module => module.MacaquePanel), <ViewLoading label="Loading the macaque atlas…" />),
};
