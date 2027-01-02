import { useMemo } from 'react';
import { CellAtlasBody } from '../singlecell/CellAtlasBody';
import { type ReadyAtlas, WHOLE } from './atlas';
import { toCellAtlas } from './cellAtlas';

/**
 * The By cell type view: HypoMap's C25 cell types across the whole hypothalamus, in the
 * shared single-cell body (ranked table, rank switch, type × dataset dot matrix). The view's
 * tab header downloads the table, so the body offers no download of its own.
 */
export function CellTypes({ data }: { data: ReadyAtlas }) {
  const ready = useMemo(() => toCellAtlas(data), [data]);
  return (
    <CellAtlasBody ready={ready} download={false} help={
      <>
        <p>{WHOLE}, cells pooled across the {data.datasets.length} contributing datasets.</p>
        <p>Cell types are HypoMap's C25 clusters, each with its C7 class. Under each name are the finer C66 clusters it holds, largest first.</p>
        <p>For highly expressed transcripts % detected can include ambient RNA, so the mean over all cells is the steadier rank.</p>
      </>
    } />
  );
}
