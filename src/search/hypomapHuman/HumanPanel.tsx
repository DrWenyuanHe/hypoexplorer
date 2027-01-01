import { CellAtlasBody } from '../singlecell/CellAtlasBody';
import { CellAtlasPanel } from '../singlecell/CellAtlasPanel';
import type { CellAtlasReady } from '../singlecell/model';
import { loadHumanCells, storedAs } from './atlas';
import { HYPOMAP_HUMAN_CELLS } from './source';

/**
 * The HYPOMAP snRNA-seq viewer under the species row: every C4 cluster ranked by % detected
 * (C3 and C2 one switch away), the cluster × donor dot matrix and the CSV.
 */

const COHORT = '433,369 nuclei from 11 donors (8 Tadross et al. 2025, 3 Siletti et al. 2023), pooled over donors.';

const HELP = (
  <>
    <p>C4 is the authors' finest level, named by markers. C3 and C2 add up the same nuclei.</p>
    <p>
      A cluster's region is the authors' assignment for the whole cluster, not a dissection. For where in the tissue, see
      the HYPOMAP Visium tile.
    </p>
    <p>
      Most neuron nuclei come from the 3 Siletti donors. The Human Protein Atlas snRNA-seq clusters tile uses the same
      study (Siletti et al.), so the two tiles are not independent.
    </p>
    <p>% detected counts any nucleus with a count, ambient RNA included. The mean over all nuclei is steadier.</p>
  </>
);

function stored(ready: CellAtlasReady, symbol: string) {
  const name = storedAs(ready, symbol);
  return name && `HYPOMAP stores ${symbol} as ${name}, its other name in the HGNC rename table.`;
}

export function HumanPanel({ symbol }: { symbol: string }) {
  return (
    <CellAtlasPanel symbol={symbol} source={HYPOMAP_HUMAN_CELLS} cohort={COHORT} load={loadHumanCells}>
      {ready => <CellAtlasBody ready={ready} symbol={symbol} stored={stored(ready, symbol)} help={HELP} />}
    </CellAtlasPanel>
  );
}
