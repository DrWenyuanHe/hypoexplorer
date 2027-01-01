import { useChartScale } from '../../common/chartScaleStore';
import { openingAnalysis, type ExplorerFocus } from '../../explorer/explorerSession';
import { routeHref } from '../../utils/appLinks';
import { CellAtlasBody } from '../singlecell/CellAtlasBody';
import { CellAtlasPanel } from '../singlecell/CellAtlasPanel';
import type { CellAtlasReady, CellGroup } from '../singlecell/model';
import { symbolKey } from '../singlecell/releaseReader';
import { loadMacaqueCells, MACAQUE_COHORT, MACAQUE_CONTRAST_ID, MACAQUE_DATASET_ID, MACAQUE_MIN_CELLS } from './atlas';
import { MACAQUE_ATLAS_CELLS } from './source';

/**
 * The macaque atlas viewer under the species row: the shared table and dot matrix over the
 * registered populations, with the animals' Normal and Obese % detected as columns, a
 * dashed dot for an animal under the DE's 15-nucleus floor, and a link from each
 * population to its obese-vs-normal analysis in the explorer, the gene selected.
 */

const count = new Intl.NumberFormat('en-US');
const listed = (items: readonly string[]) => `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

/**
 * The cohort line, shown before the gene loads. Its counts are MACAQUE_COHORT's, which the
 * client checks against every release's metadata (Σ eligible, extra.unregistered) on load.
 */
const COHORT = `${count.format(MACAQUE_COHORT.nuclei)} nuclei from ${MACAQUE_COHORT.animals} animals (3 Normal, 3 Obese); `
  + `the ${count.format(MACAQUE_COHORT.registeredNuclei)} in the ${MACAQUE_COHORT.populations} populations registered for the `
  + `${MACAQUE_DATASET_ID} dataset are shown, pooled over animals (${listed(MACAQUE_COHORT.unregistered)} are not registered).`;

/** The population's obese-vs-normal analysis in the explorer, with the gene selected, on the reader's chart scale. */
export function explorerHref(group: CellGroup, symbol: string, chartScale?: ExplorerFocus['chartScale']): string {
  return routeHref({
    view: 'explorer', datasetId: MACAQUE_DATASET_ID, trackId: group.key,
    analysis: openingAnalysis({ contrastId: MACAQUE_CONTRAST_ID, genes: [symbol], chartScale }),
  });
}

const HELP = (
  <>
    <p>
      % detected counts nuclei with at least one count, so it can include ambient RNA: abundant transcripts such as POMC
      are detected in nuclei of other populations, at a lower mean. Compare the mean over all nuclei too.
    </p>
    <p>The Normal and Obese columns pool each group's three animals and are descriptive, with no test.</p>
    <p>
      A dashed dot is an animal with fewer than {MACAQUE_MIN_CELLS} nuclei of the population, which the registered analysis
      leaves out of its DE.
    </p>
    <p>
      This is the gene page's only macaque expression readout: the obese-vs-normal DE and the pseudobulk CPM (TMM) are in
      the explorer.
    </p>
  </>
);

function stored(ready: CellAtlasReady, symbol: string) {
  const name = ready.gene.symbol;
  return symbolKey(name) !== symbolKey(symbol) && `This atlas stores ${symbol} as ${name}; HGNC lists both symbols for the same gene.`;
}

export function MacaquePanel({ symbol }: { symbol: string }) {
  const chartScale = useChartScale();
  return (
    <CellAtlasPanel symbol={symbol} source={MACAQUE_ATLAS_CELLS} cohort={COHORT} load={loadMacaqueCells}>
      {ready => (
        <CellAtlasBody ready={ready} symbol={symbol} minUnitCells={MACAQUE_MIN_CELLS} stored={stored(ready, symbol)} help={HELP}
          action={group => (
            <a className="portal-link portal-link--quiet" href={explorerHref(group, ready.gene.symbol, chartScale)}>
              Open {group.code} in the explorer
            </a>
          )} />
      )}
    </CellAtlasPanel>
  );
}
