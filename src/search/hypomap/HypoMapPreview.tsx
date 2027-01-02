import { useEffect, useState } from 'react';
import { AtlasMap, regions } from './AtlasMap';
import {
  type AtlasDataset, COHORT, type DatasetMetrics, datasetSummary, datasetTable, EXPRESSION_UNIT, HYPOMAP_SOURCE, loadAtlasGene,
  type MetricField, type Metrics, missMessage, type ReadyAtlas, spatialTable, WHOLE,
} from './atlas';
import { CellTypes } from './CellTypes';
import { cellTypeTable, HYPOMAP_DATASET_COLORS as colors } from './cellAtlas';
import { HYPOMAP_MOUSE_CELLS } from './source';
import { AtlasFailed } from '../singlecell/AtlasFailed';
import { type AtlasTable, downloadAtlasTable } from '../singlecell/atlasTable';
import { formatCellMean, formatDetection } from '../singlecell/model';
import { storedNote } from '../singlecell/where';
import { useLoad } from '../../common/useLoad';
import { ExportButton } from '../../common/ExportButton';
import { useSelectionIndicator } from '../../common/selectionIndicator';
import { useUndo } from '../../common/UndoNotice';
import { useExportAction } from '../../utils/exportAction';
import { tabKeyTarget } from '../../utils/tabKeys';
import './preview.css';

const count = new Intl.NumberFormat('en-US');
/** By cell type first: the gene page's Mouse tile ranks cell types, and its button opens this view. */
const views = [
  { id: 'cellTypes', label: 'By cell type', hint: 'Rank populations' },
  { id: 'spatial', label: 'Spatial', hint: 'Explore regions' },
  { id: 'datasets', label: 'By dataset', hint: 'Compare studies' },
] as const;

/** The whole-view download each tab offers beside the tabs; By dataset downloads per chart instead. */
const viewExports: Partial<Record<(typeof views)[number]['id'], { title: string; table: (data: ReadyAtlas) => AtlasTable }>> = {
  spatial: { title: 'Spatial expression: cells, % detected and both means for every region', table: spatialTable },
  cellTypes: { title: 'Expression by cell type: pooled and per-dataset cells, % detected and both means', table: cellTypeTable },
};

function Summary({ row }: { row: Metrics }) {
  return (
    <div className="hm-summary">
      <div className="hm-donut" style={{ background: `conic-gradient(#266997 ${row.detection ?? 0}%, #e1e8ed 0)` }}>
        <div>{row.positive === null || !row.eligible ? <strong>—</strong> : (
          <><strong>{count.format(row.positive)}</strong><small>of {count.format(row.eligible)} cells</small></>
        )}</div>
      </div>
      <div>
        <strong>{formatDetection(row.detection)}</strong> detected
        <details className="hm-formula">
          <summary className="disclosure-summary"><span className="motion-chevron motion-chevron--side" aria-hidden="true">▾</span>Detection formula</summary>
          <div className="hm-equation" role="math" aria-label="Detected cells divided by eligible cells, times 100 percent">
            <span className="hm-fraction"><span>Cells with ≥1 stored count</span><span>Eligible cells</span></span>
            <span>× 100%</span>
          </div>
        </details>
      </div>
      <div>
        <strong>{formatCellMean(row.mean)}</strong> mean when detected
        <small>{EXPRESSION_UNIT}</small>
        <details className="hm-formula">
          <summary className="disclosure-summary"><span className="motion-chevron motion-chevron--side" aria-hidden="true">▾</span>Expression formula</summary>
          <div className="hm-equation" role="math" aria-label="Natural logarithm of one plus 10,000 times gene count divided by total stored counts per cell">
            <span>ln</span><span className="hm-math-paren">(</span><span>1 + 10,000 ×</span>
            <span className="hm-fraction"><span>Gene count</span><span>Cell total</span></span>
            <span className="hm-math-paren">)</span>
          </div>
          <p className="hm-formula-note">Cell total = total stored counts per cell.<br />Averaged over detected cells only.</p>
        </details>
      </div>
      <div>
        <strong>{formatCellMean(row.meanAll)}</strong> mean over all cells
        <small>{EXPRESSION_UNIT}; undetected cells count as 0</small>
      </div>
    </div>
  );
}

/** The contributing study as its curated card describes it; blank card fields are left out. */
function StudyDetails({ study }: { study: AtlasDataset }) {
  const technology = study.technology && study.cellsOrNuclei ? `${study.technology} (${study.cellsOrNuclei})` : study.technology ?? study.cellsOrNuclei;
  const facts = ([
    ['Technology', technology],
    ['Region sampled', study.sampledRegion],
    ['Sex', study.sex],
    ['Age', study.ageStage],
    ['Condition', study.condition],
    ['Cells in HypoMap', study.cellsInHypoMap === null ? null : count.format(study.cellsInHypoMap)],
  ] satisfies [string, string | null][]).filter((fact): fact is [string, string] => fact[1] !== null);
  return (
    <div className="hm-study">
      {study.publication && (
        <p className="hm-study-publication">
          {study.publicationUrl
            ? <a href={study.publicationUrl} target="_blank" rel="noopener noreferrer">{study.publication}<span className="hm-sr-only"> (opens in a new tab)</span></a>
            : study.publication}
        </p>
      )}
      {facts.length
        ? <dl>{facts.map(([term, detail]) => <div key={term}><dt>{term}</dt><dd>{detail}</dd></div>)}</dl>
        : !study.publication && <p className="hm-study-empty">No study details recorded.</p>}
    </div>
  );
}

/** One metric across the datasets: a row each, in the order (and colours) of the list below, so no dot hides another. */
function Chart({ rows, field, checked, onExport }: {
  rows: DatasetMetrics[];
  field: MetricField;
  checked: string[];
  /** Download this metric for `ids`: the ticked datasets, or every one with a value. */
  onExport: (ids: string[]) => void;
}) {
  const exportAction = useExportAction();
  // Nothing ticked is not nothing to download: the CSV then holds every dataset
  // the chart draws a value for, so the button works in one press.
  const withValues = rows.filter((row) => row[field] !== null).map((row) => row.id);
  const ids = checked.length ? checked : withValues;
  const metric = field === 'detection' ? '% detected' : 'Mean when detected';
  const exportTitle = checked.length
    ? `${metric} for the ${checked.length} ticked ${checked.length === 1 ? 'dataset' : 'datasets'}`
    : `${metric} for every dataset with a value (${withValues.length}); tick datasets to download only those`;
  const title = field === 'detection' ? '% detected' : 'Mean expression when detected';
  const format = field === 'detection' ? formatDetection : formatCellMean;
  const { values, mean, sem } = datasetSummary(rows, field);
  const max = field === 'detection' ? 100 : Math.max(1, Math.ceil(Math.max(...values, (mean ?? 0) + (sem ?? 0))));
  const at = (n: number) => `${100 * Math.min(1, Math.max(0, n / max))}%`;
  return (
    <section className="hm-card">
      <h5>{title}</h5>
      <small>{field === 'mean' ? EXPRESSION_UNIT : 'Percent of eligible cells'}</small>
      <div className="hm-chart">
        <ul aria-label={title}>
          {rows.map((row, i) => {
            const n = row[field];
            return (
              <li key={row.id} data-checked={checked.includes(row.id) || undefined}>
                <span className="hm-chart-name">{row.label}</span>
                <span className="hm-chart-track" aria-hidden="true">
                  {mean !== null && sem !== null && <span className="hm-chart-sem" style={{ left: at(mean - sem), right: `calc(100% - ${at(mean + sem)})` }} />}
                  {mean !== null && <span className="hm-chart-mean" style={{ left: at(mean) }} />}
                  {n !== null && <span className="hm-chart-dot" style={{ left: at(n), background: colors[i] }} />}
                </span>
                <span className="hm-chart-value">
                  {n === null ? <><span aria-hidden="true">—</span><span className="hm-sr-only">no value</span></> : format(n)}
                  {field === 'detection' && n !== null && row.positive !== null && (
                    <small> {count.format(row.positive)} of {count.format(row.eligible)}</small>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
        <div className="hm-chart-axis" aria-hidden="true">
          {[0, .25, .5, .75, 1].map(tick => <span key={tick} style={{ left: `${100 * tick}%` }}>{Number((tick * max).toFixed(2))}</span>)}
        </div>
      </div>
      <p>Dataset mean {format(mean)}{sem !== null && ` ± ${format(sem)} SEM`} (the line{sem !== null && ' and its band'}) · {values.length} with values</p>
      <ExportButton className="portal-secondary" busy={exportAction.busy} done={exportAction.done} busyLabel="Preparing…"
        disabled={!ids.length} onClick={() => exportAction.run(() => onExport(ids))} title={exportTitle}>
        Download CSV
      </ExportButton>
    </section>
  );
}


function AtlasViews({ data }: { data: ReadyAtlas }) {
  const [view, setView] = useState<(typeof views)[number]['id']>('cellTypes');
  const [region, setRegion] = useState(WHOLE);
  const [checked, setChecked] = useState<string[]>([]);
  const rows = data.byDataset(region);
  const summaries = data.pooled;
  const offPlane = data.namedRegions.filter(context => !Object.values<string>(regions).includes(context));
  const exportChart = (field: MetricField, ids: string[]) => downloadAtlasTable(datasetTable(data, region, field, ids));
  const viewExport = useExportAction();
  const download = viewExports[view];
  const tabIndicator = useSelectionIndicator<HTMLDivElement>();
  // Clear throws away the reader's ticks (and their detail cards), so it offers them back.
  const undo = useUndo();
  // A tick after Clear makes the snapshot stale (Undo would drop it).
  const { dismiss } = undo;
  useEffect(() => { if (checked.length > 0) dismiss(); }, [checked.length, dismiss]);
  const clearChecked = () => {
    const prev = checked;
    setChecked([]);
    undo.offer(`Cleared ${prev.length} ${prev.length === 1 ? 'dataset' : 'datasets'}`, () => setChecked(prev));
  };

  return (
    <>
      <div className="hm-view-header">
        <div className="hm-tabs motion-indicator" role="tablist" aria-label="HypoMap view" ref={tabIndicator}>
          {views.map((tab, i) => (
            <button key={tab.id} id={`hm-tab-${tab.id}`} type="button" role="tab"
              aria-selected={view === tab.id} aria-controls="hm-view-panel" tabIndex={view === tab.id ? 0 : -1}
              // Focus the tab explicitly: Safari does not focus a clicked button, which would leave the arrow keys inert.
              onClick={event => { event.currentTarget.focus(); setView(tab.id); }}
              onKeyDown={event => {
                const next = tabKeyTarget(event.key, i, views.length);
                if (next === null) return;
                event.preventDefault();
                setView(views[next].id);
                document.getElementById(`hm-tab-${views[next].id}`)?.focus();
              }}>
              <span>{tab.label}</span>
              <small>{tab.hint}</small>
            </button>
          ))}
        </div>
        {download && (
          <ExportButton className="hm-view-export" busy={viewExport.busy} done={viewExport.done} busyLabel="Preparing…"
            title={download.title} onClick={() => viewExport.run(() => downloadAtlasTable(download.table(data)))}>
            Download CSV
          </ExportButton>
        )}
      </div>
      {/* Keyed by view, so switching tabs fades the new view in. */}
      <div key={view} id="hm-view-panel" role="tabpanel" aria-labelledby={`hm-tab-${view}`} className="motion-fade">
      {view === 'cellTypes' ? <CellTypes data={data} /> : view === 'spatial' ? (
        <div className="hm-grid">
          <section className="hm-card">
            <h5>Coronal hypothalamus schematic</h5>
            <AtlasMap summaries={summaries} region={region} onSelect={name => setRegion(region === name ? WHOLE : name)} />
            {!!offPlane.length && <details className="hm-other-regions"><summary><span aria-hidden="true" className="hm-other-regions-chevron motion-chevron motion-chevron--side">▾</span><span>Regions off this plane</span><span className="hm-region-count">{offPlane.length}</span></summary>
              <div className="hm-controls">{offPlane.map(name => (
                <button key={name} type="button" className="portal-secondary" aria-pressed={region === name} onClick={() => setRegion(region === name ? WHOLE : name)}>
                  {name} · {formatDetection(summaries[name].detection)}
                </button>
              ))}</div>
            </details>}
          </section>
          <section className="hm-card">
            <header className="hm-summary-header">
              <h5>{region}</h5>
              {region !== WHOLE && <button className="hm-scope-reset" type="button" onClick={() => setRegion(WHOLE)} aria-label="Reset to whole hypothalamus">← {WHOLE}</button>}
            </header>
            <Summary row={summaries[region]} />
          </section>
        </div>
      ) : (
        <>
          <label className="hm-region">Region <select value={region} onChange={event => setRegion(event.target.value)}>
            {[WHOLE, ...data.namedRegions].map(name => <option key={name}>{name}</option>)}
          </select></label>
          <div className="hm-grid">
            <Chart rows={rows} field="detection" checked={checked} onExport={(ids) => exportChart('detection', ids)} />
            <Chart rows={rows} field="mean" checked={checked} onExport={(ids) => exportChart('mean', ids)} />
          </div>
          <fieldset className="hm-legend">
            <legend>Datasets for detail cards and CSV</legend>
            {/* Each disabled when it would change nothing. */}
            <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginBottom: 4 }}>
              <button type="button" className="portal-secondary" disabled={checked.length === rows.length}
                onClick={() => setChecked(rows.map((row) => row.id))}>Select all</button>
              <button type="button" className="portal-secondary" disabled={checked.length === 0}
                onClick={clearChecked}>Clear</button>
              {undo.notice}
            </span>
            {rows.map((row, i) => (
              <label key={row.id}>
                <input type="checkbox" checked={checked.includes(row.id)} onChange={event => {
                  const selected = event.target.checked;
                  setChecked(ids => selected ? [...ids, row.id] : ids.filter(id => id !== row.id));
                }} />
                <span className="hm-swatch" style={{ background: colors[i] }} />{row.label}
              </label>
            ))}
          </fieldset>
          <div className="hm-grid">{checked.map(id => {
            const i = rows.findIndex(item => item.id === id);
            return i >= 0 && (
              // A ticked dataset's card settles in under the list that opened it.
              <section className="hm-card motion-reveal" key={id} aria-labelledby={`hm-study-${i}`}>
                <h5 id={`hm-study-${i}`}>{rows[i].label}</h5><small>{id}</small>
                <StudyDetails study={data.datasets[i]} />
                <Summary row={rows[i]} />
              </section>
            );
          })}</div>
        </>
      )}
      </div>
      <p className="portal-note">Zero detection means no counts were stored for this scope. Per-study feature coverage is unavailable in the atlas export.</p>
    </>
  );
}

export function HypoMapPreview({ symbol }: { symbol: string }) {
  const load = useLoad(symbol, () => loadAtlasGene(symbol));
  const result = load.state === 'loaded' ? load.value : null;
  const stored = result?.state === 'ready' ? storedNote(HYPOMAP_MOUSE_CELLS, symbol, { ...result.gene, relation: result.relation }) : null;

  // The drill that opens this panel titles it, so the panel names itself only for assistive technology.
  return (
    <section className="hm-preview" id="hypomap-preview" aria-label="Mouse single-cell expression in HypoMap">
      {stored && <p className="portal-note">{stored}</p>}
      <p className="portal-note">Among cells included in HypoMap · {count.format(COHORT.cells)} cells from {COHORT.datasets} contributing datasets.</p>
      {load.state === 'loading' && <p role="status" className="motion-delayed">Loading HypoMap expression…</p>}
      {load.state === 'failed' && <AtlasFailed variant="block" what="the HypoMap expression" load={load} />}
      {result && (result.state === 'ready' ? <AtlasViews data={result} /> : <p>{missMessage(result, symbol)}</p>)}
      <p className="portal-note portal-credit">
        Steuernagel et al. 2022, Nat Metab (<a className="site-reference-link" href={`https://doi.org/${HYPOMAP_SOURCE.doi}`} target="_blank" rel="noreferrer">doi:{HYPOMAP_SOURCE.doi}</a>).
        Atlas from CELLxGENE Discover (dataset dbb4e1ed-d820-4e83-981f-88ef7eb55a35, version 2408fb24-d43f-42a2-8962-72ad13b899e8),{' '}
        <a className="site-reference-link" href={HYPOMAP_SOURCE.licenseUrl} target="_blank" rel="noreferrer">{HYPOMAP_SOURCE.license}</a>,
        aggregated per gene, region and cell type by HypoExplorer.
      </p>
    </section>
  );
}
