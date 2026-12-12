import { useEffect, useState } from 'react';
import { atlasTable, findAtlasGene, type Gene, loadAtlasGene, missMessage, type ReadyAtlas, WHOLE } from './atlas';
import {
  CATEGORIES, type Category, categoryLabels, comparisonCsv, type DatasetOutcome, loadComparison, loadRanking, noCellsInRegion, scopeLabel,
  unsupportedReason,
} from './codetection';
import { downloadAtlasTable } from '../singlecell/atlasTable';
import { useLoad } from '../../common/useLoad';
import { LoadFailed } from '../../common/LoadFailed';
import { ExportButton } from '../../common/ExportButton';
import { SwapLabel } from '../../common/SwapLabel';
import { useUndo } from '../../common/UndoNotice';
import { useExportAction } from '../../utils/exportAction';
import './preview.css';
import './coexpression.css';

const format = new Intl.NumberFormat('en-US');
const colors = ['#225d88', '#618bb1', '#bc753d', '#e1e8ef'];
const percent = (n: number | null) => n === null ? '—' : `${n.toFixed(2)}%`;

function UnsupportedList({ rows, query, partner }: { rows: DatasetOutcome[]; query: Gene; partner: Gene }) {
  return (
    <ul className="hm-unsupported">{rows.map(row => row.state === 'unsupported' && (
      <li key={row.dataset}>{row.label} · {unsupportedReason(row, query, partner)}</li>
    ))}</ul>
  );
}

function PairExplorer({ atlas }: { atlas: ReadyAtlas }) {
  const { gene } = atlas;
  const ids = atlas.datasets.map(dataset => dataset.id);
  const [query, setQuery] = useState('');
  const [queryError, setQueryError] = useState('');
  // The typed gene whose lookup did not complete (the request, not the gene, failed).
  const [lookupFailed, setLookupFailed] = useState<string | null>(null);
  const [lookingUp, setLookingUp] = useState(false);
  const [partner, setPartner] = useState<Gene | null>(null);
  const [datasets, setDatasets] = useState(ids);
  const [region, setRegion] = useState(WHOLE);
  const [population, setPopulation] = useState('');
  const [expanded, setExpanded] = useState<Category | null>(null);
  const comparisonExport = useExportAction();
  // Clear throws away the reader's ticks, so it offers them back; a tick after it withdraws the offer.
  const undo = useUndo();
  const { dismiss: dismissUndo } = undo;
  useEffect(() => { if (datasets.length > 0) dismissUndo(); }, [datasets.length, dismissUndo]);
  const clearDatasets = () => {
    const before = datasets;
    setExpanded(null);
    setDatasets([]);
    undo.offer(`Cleared ${before.length} ${before.length === 1 ? 'dataset' : 'datasets'}`, () => setDatasets(before));
  };

  const ranking = useLoad(gene.id, signal => loadRanking(atlas, signal));
  const comparison = useLoad(partner && datasets.length ? `${partner.id}|${region}|${datasets.join(',')}` : null,
    signal => loadComparison(atlas, partner as Gene, datasets, region, signal));

  function selectPartner(next: Gene) {
    setQuery(next.symbol);
    setQueryError('');
    if (next.id === partner?.id) return;
    setPopulation('');
    setExpanded(null);
    setPartner(next);
  }

  // The comparison's way out: its × and a second press on the pressed partner.
  function clearPartner() {
    setPartner(null);
    setQuery('');
    setPopulation('');
    setExpanded(null);
  }

  async function findPartner(input: string) {
    setLookingUp(true);
    setQueryError('');
    setLookupFailed(null);
    try {
      const result = await findAtlasGene(input);
      if (result.state !== 'ready') setQueryError(missMessage(result, input));
      else if (result.gene.id === gene.id) setQueryError('Choose a different gene.');
      else selectPartner(result.gene);
    } catch {
      setLookupFailed(input);
    } finally {
      setLookingUp(false);
    }
  }

  const result = comparison.state === 'loaded' ? comparison.value : null;
  const data = result && (result.state === 'ready' || result.state === 'partial') ? result : null;
  const group = data?.c7.find(row => row.label === population);
  const row = group ?? data?.whole;
  const scope = scopeLabel(region, group?.label ?? null);
  const emptyRegion = data ? data.datasets.filter(entry => noCellsInRegion(data, entry)) : [];
  let end = 0;
  const stops = CATEGORIES.map((key, i) => {
    const start = end;
    end += row?.percentages[key] ?? 0;
    return `${colors[i]} ${start}% ${end}%`;
  });
  const labels = partner ? categoryLabels(gene, partner) : null;
  const rankingValue = ranking.state === 'loaded' ? ranking.value : null;
  const total = atlas.datasets.length;

  return (
    <>
      <form className="hm-coexpression-search" onSubmit={event => {
        event.preventDefault();
        if (query.trim() && !lookingUp) void findPartner(query.trim());
      }}>
        {/* A new keystroke answers the last lookup's message, so it goes. */}
        <label>Compare with a mouse gene <input value={query} onChange={event => {
          setQuery(event.target.value);
          if (queryError) setQueryError('');
          if (lookupFailed !== null) setLookupFailed(null);
        }} placeholder="e.g. Agrp" /></label>
        <button type="submit" className="portal-secondary" disabled={lookingUp || !query.trim()}>
          {/* One cell for both labels, so the button keeps its width while it looks up. */}
          <SwapLabel on={!lookingUp} onLabel="Compare genes" offLabel="Looking up…" />
        </button>
      </form>
      {/* The lookup's answer has a line of its own, so the list below never moves when it speaks. */}
      <div className="hm-lookup-note">
        {lookupFailed !== null
          ? <LoadFailed what="the gene lookup" onRetry={() => { void findPartner(lookupFailed); }} />
          : queryError && <span role="alert" className="motion-fade">{queryError}</span>}
      </div>
      <h4>Top 5 co-detected genes</h4>
      {ranking.state === 'loading' && <p role="status" className="motion-delayed">Loading co-detected genes…</p>}
      {ranking.state === 'failed' && <LoadFailed variant="block" what="the co-detected genes" onRetry={ranking.retry} />}
      {rankingValue?.state === 'rejected' && <p role="alert">{rankingValue.message}</p>}
      {rankingValue?.state === 'ready' && (
        <>
          <p className="portal-note">Ranked by the share of {gene.symbol}-positive cells that also detect the partner across {rankingValue.datasetCount === total
            ? `all ${total}` : `${rankingValue.datasetCount} of ${total}`} HypoMap datasets.</p>
          {rankingValue.partners.length ? <ol className="hm-ranking">{rankingValue.partners.map(candidate => (
            <li key={candidate.gene.id}>
              <button type="button" className="portal-secondary" aria-pressed={partner?.id === candidate.gene.id} disabled={lookingUp}
                title={`${format.format(candidate.both)} of ${format.format(rankingValue.queryPositive)} cells`} onClick={() => (partner?.id === candidate.gene.id ? clearPartner() : selectPartner(candidate.gene))}>
                <span>{candidate.gene.symbol}</span><strong>{percent(candidate.conditionalPercent)}</strong>
              </button>
              <small className="hm-reverse-rank">{gene.symbol} ranks #{format.format(candidate.reverseRank)} for {candidate.gene.symbol}</small>
            </li>
          ))}</ol> : <p>No co-detected partners in the atlas.</p>}
        </>
      )}
      {/* Keyed by partner: a new pair settles in under the list that picked it. */}
      {partner && labels && <section key={partner.id} className="hm-card hm-pair motion-reveal" aria-label={`${gene.symbol} × ${partner.symbol}`}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <h4 style={{ flex: 1 }}>{gene.symbol} × {partner.symbol}</h4>
          <button type="button" className="modal-close icon-x" aria-label="Close comparison" title="Close comparison" onClick={clearPartner}
            style={{ border: 'none', cursor: 'pointer', fontSize: 18, lineHeight: 1, color: 'var(--text-muted)', padding: '0 4px' }}>×</button>
        </div>
        {/* Above every outcome, so a region with nothing to show can be left the way it was entered. */}
        <label className="hm-region">Region <select value={region} onChange={event => {
          setRegion(event.target.value);
          setPopulation('');
          setExpanded(null);
        }}>
          <option>{WHOLE}</option>
          {atlas.namedRegions.map(name => <option key={name}>{name}</option>)}
        </select></label>
        {comparison.state === 'idle' ? (
          // The way out is one press, not a hunt through the list below.
          <p className="hm-empty-datasets">No dataset is selected.{' '}
            <button type="button" className="inline-action" onClick={() => setDatasets(ids)}>Select all datasets</button></p>
        )
          : comparison.state === 'failed' ? <LoadFailed variant="block" what="the comparison" onRetry={comparison.retry} />
          : !result ? <p role="status" className="motion-delayed">Loading measured comparison…</p>
          : result.state === 'rejected' ? <p role="alert">{result.message}</p>
          : result.state === 'unsupported' ? (
            <>
              <p role="status">No selected dataset measures both {gene.symbol} and {partner.symbol}, so there is no co-detection to show.</p>
              <UnsupportedList rows={result.datasets} query={gene} partner={partner} />
            </>
          ) : result.state === 'empty' ? (
            <p role="status">No selected dataset has cells in {result.region}, so there is no co-detection to show there.</p>
          ) : data && row && (
          <>
            {data.state === 'partial' && <div role="status" className="hm-partial">
              <p>{format.format(data.datasets.filter(entry => entry.state === 'unsupported').length)} of {format.format(data.datasets.length)} selected
                datasets do not measure both genes and are left out of the pooled counts:</p>
              <UnsupportedList rows={data.datasets} query={gene} partner={partner} />
            </div>}
            {emptyRegion.length > 0 && <p role="status" className="portal-note">
              {format.format(emptyRegion.length)} of {format.format(data.datasets.length)} selected datasets have no cells in {region}:{' '}
              {emptyRegion.map(entry => entry.label).join(', ')}.</p>}
            <label className="hm-region">Population <select value={group?.label ?? ''} onChange={event => {
              setPopulation(event.target.value);
              setExpanded(null);
            }}>
              <option value="">{scopeLabel(region, null)}</option>
              {data.c7.filter(entry => entry.eligible > 0).map(entry => <option key={entry.label}>{entry.label}</option>)}
            </select></label>
            <p><strong>{percent(row.conditionalPercent)}</strong> of {gene.symbol}-positive cells also detect {partner.symbol} · {format.format(row.counts.both)} of {format.format(row.counts.both + row.counts.queryOnly)} cells</p>
            <p className="portal-note">{format.format(row.eligible)} eligible cells · {scope}</p>
            <div className="hm-pair-chart">
              <div className="hm-donut" aria-hidden="true" style={{ background: row.eligible ? `conic-gradient(${stops.join(',')})` : '#e1e8ef' }}>
                <div><strong>{format.format(row.eligible)}</strong><small>eligible cells</small></div>
              </div>
              <div className="hm-quadrants">{CATEGORIES.map((key, i) => (
              <button key={key} type="button" className="portal-secondary" disabled={!!group}
                aria-expanded={group ? undefined : expanded === key} onClick={() => setExpanded(expanded === key ? null : key)}>
                <span className="hm-swatch" style={{ background: colors[i] }} />{labels[key]} <strong>{percent(row.percentages[key])}</strong>
                <small>{format.format(row.counts[key])} cells</small>
              </button>
              ))}</div>
            </div>
            {/* Keyed by quadrant, so switching quadrants replays the reveal. */}
            {expanded && !group && <section key={expanded} className="motion-reveal" aria-label={`Cell-class composition of ${labels[expanded]}`}>
              <h5>{labels[expanded]} · Cell-class composition (HypoMap C7)</h5>
              <ul>{[...data.c7].sort((a, b) => b.counts[expanded] - a.counts[expanded]).map(entry => (
                <li key={entry.label}>{entry.label} · {format.format(entry.counts[expanded])} cells · {percent(row.counts[expanded] ? 100 * entry.counts[expanded] / row.counts[expanded] : null)}</li>
              ))}</ul>
            </section>}
            <ExportButton className="portal-secondary" busy={comparisonExport.busy} done={comparisonExport.done} busyLabel="Preparing…"
              title={`The measured ${gene.symbol} × ${partner.symbol} comparison for ${scope}`}
              onClick={() => comparisonExport.run(() => downloadAtlasTable(atlasTable(atlas, comparisonCsv(data, gene, partner, group?.label ?? null),
                { partner: { id: partner.id, symbol: partner.symbol }, region: data.region, population: group?.label ?? null, datasets })))}>
              Download CSV
            </ExportButton>
          </>
        )}
        <fieldset className="hm-legend">
          <legend>Comparison datasets</legend>
          {/* Each disabled when it would change nothing. */}
          <span className="hm-legend-actions">
            <button type="button" className="portal-secondary" disabled={datasets.length === ids.length}
              onClick={() => { setExpanded(null); setDatasets(ids); }}>Select all</button>
            <button type="button" className="portal-secondary" disabled={datasets.length === 0}
              onClick={clearDatasets}>Clear</button>
            {undo.notice}
          </span>
          {atlas.datasets.map(({ id, label }) => (
            <label key={id}><input type="checkbox" checked={datasets.includes(id)} onChange={event => {
              setExpanded(null);
              setDatasets(event.target.checked ? ids.filter(dataset => dataset === id || datasets.includes(dataset))
                : datasets.filter(dataset => dataset !== id));
            }} />{label}</label>
          ))}
        </fieldset>
      </section>}
      <details className="hm-coexpression-method">
        <summary className="disclosure-summary">
          <span className="motion-chevron motion-chevron--side" aria-hidden="true">▾</span>
          How co-detection is calculated
        </summary>
        <p>A gene is detected when a cell has at least one stored raw count. The conditional score divides cells detecting both genes by cells detecting {gene.symbol}. Reverse rank is the position of {gene.symbol} among all genes co-detected with the partner. Ties use higher total detection, then atlas index order. Category percentages divide by all eligible cells. Counts are pooled across the selected datasets before percentages are calculated; a selected dataset that does not measure both genes is listed and left out of the pool. A region keeps only the cells HypoMap places in it (its summarized region annotation); the top 5 list always ranks over the whole hypothalamus.</p>
      </details>
    </>
  );
}

export function Coexpression({ symbol }: { symbol: string }) {
  const atlas = useLoad(symbol, () => loadAtlasGene(symbol));
  const value = atlas.state === 'loaded' ? atlas.value : null;
  return (
    <section className="portal-card portal-card--wide hm-coexpression" aria-labelledby="hm-coexpression-title">
      <h2 id="hm-coexpression-title" className="portal-card-title">Co-detection</h2>
      <p className="portal-note">Single-cell co-detection in the mouse HypoMap atlas.</p>
      {atlas.state === 'loading' && <p role="status" className="motion-delayed">Loading HypoMap gene…</p>}
      {atlas.state === 'failed' && <LoadFailed variant="block" what="HypoMap" onRetry={atlas.retry} />}
      {value && (value.state === 'ready' ? <PairExplorer atlas={value} /> : <p>{missMessage(value, symbol)}</p>)}
    </section>
  );
}
