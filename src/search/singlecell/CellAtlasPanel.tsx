import type { ReactNode } from 'react';
import { LoadFailed } from '../../common/LoadFailed';
import { useLoad } from '../../common/useLoad';
import { CellAtlasBody } from './CellAtlasBody';
import { type CellAtlasReady, type CellAtlasResult, type CellSource, missText } from './model';
import { symbolKey } from './releaseReader';
import './cells.css';

/**
 * The frame of an atlas's panel under its lane: the cohort line, the gene's load with
 * its loading, failed (Try again) and miss states, the body (CellAtlasBody unless the
 * atlas renders its own around it) and the credit line.
 */
export function CellAtlasPanel({ symbol, source, cohort, load, children }: {
  symbol: string;
  source: Pick<CellSource, 'name' | 'credit'>;
  cohort: ReactNode;
  load: (symbol: string) => Promise<CellAtlasResult>;
  children?: (ready: CellAtlasReady) => ReactNode;
}) {
  const result = useLoad(symbolKey(symbol), () => load(symbol));
  const value = result.state === 'loaded' ? result.value : null;
  return (
    <div className="sc-panel">
      <p className="portal-note">{cohort}</p>
      {result.state === 'loading' && <p role="status" className="motion-delayed">Loading {source.name} cell types…</p>}
      {result.state === 'failed' && <LoadFailed variant="block" what={`the ${source.name} cell types`} onRetry={result.retry} />}
      {value && (value.state === 'ready'
        ? <div className="motion-fade">{children ? children(value) : <CellAtlasBody ready={value} symbol={symbol} />}</div>
        : <p className="motion-fade">{missText(value, symbol, source.name)}</p>)}
      <p className="portal-note portal-credit">{source.credit}</p>
    </div>
  );
}
