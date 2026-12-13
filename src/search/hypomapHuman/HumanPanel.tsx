import { CellAtlasBody } from '../singlecell/CellAtlasBody';
import { CellAtlasPanel } from '../singlecell/CellAtlasPanel';
import type { CellAtlasReady } from '../singlecell/model';
import { loadHumanCells, storedAs } from './atlas';
import { HYPOMAP_HUMAN_CELLS } from './source';

/**
 * The HYPOMAP snRNA-seq panel under the human lane: every C4 cluster ranked by % detected
 * (C3 and C2 one switch away), the cluster × donor dot matrix and the CSV. A donor with
 * fewer than 15 nuclei of a cluster draws a dashed dot.
 */

const COHORT = '433,369 nuclei from 11 donors (8 Tadross et al. 2025, 3 Siletti et al. 2023), pooled over donors.';
/** A donor's dot is flagged below this many nuclei of the cluster. */
const MIN_DONOR_NUCLEI = 15;

function Note({ ready, symbol }: { ready: CellAtlasReady; symbol: string }) {
  const stored = storedAs(ready, symbol);
  return (
    <>
      {stored && <>HYPOMAP stores {symbol} as {stored}, its other name in the HGNC rename table. </>}
      C4 clusters by default (the authors' finest, marker-named level); C3 and C2 are exact roll-ups of the same
      nuclei. A cluster's region is the authors' cluster-level assignment, not a dissection, so spatial questions
      belong to the HYPOMAP Visium tile. Most neuron nuclei come from the 3 Siletti donors, whose nuclei also
      underlie the Human Protein Atlas snRNA-seq clusters tile, so the two tiles are not independent. % detected
      counts any nucleus with a count, ambient RNA included; mean over all nuclei is the steadier signal.
    </>
  );
}

export function HumanPanel({ symbol }: { symbol: string }) {
  return (
    <CellAtlasPanel symbol={symbol} source={HYPOMAP_HUMAN_CELLS} cohort={COHORT} load={loadHumanCells}>
      {ready => <CellAtlasBody ready={ready} symbol={symbol} minUnitCells={MIN_DONOR_NUCLEI} note={<Note ready={ready} symbol={symbol} />} />}
    </CellAtlasPanel>
  );
}
