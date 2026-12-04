// A gene survey: a gene across the survey's sources, each source in its own
// unit and cohorts. The gene page shows it for its gene ("Where <gene> is
// expressed" → every source and sample). The workspace still takes a list of
// genes and draws a gene matrix for several; the page that compared several
// genes (#/expression) was retired, so today the list holds one gene.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { ExportButton } from '../common/ExportButton';
import { LoadFailed } from '../common/LoadFailed';
import { useSelectionIndicator } from '../common/selectionIndicator';
import { Spinner } from '../common/Spinner';
import { useUndo } from '../common/UndoNotice';
import { FONT_MONO, FONT_SANS } from '../styles/constants';
import { useExportAction } from '../utils/exportAction';
import { EXISTING_EXPRESSION_SOURCES } from './existingCatalog';
import { loadExpressionSources, loadExternalManifest, loadExternalSourceErrors } from './expressionData';
import { loadNeuroseqManifest } from './neuroseqExpression';
import { loadReferenceManifest } from './referenceExpression';
import type { ExpressionGeneResult, ExpressionSource } from './expressionTypes';
import {
  barGeometry,
  DEFAULT_SURVEY_SCOPE,
  exportManifestNeeds,
  formatValue,
  groupValue,
  isSummary,
  missingLabel,
  selectSources,
  sourceCollection,
  surveyCoverage,
  surveyExport,
  surveyPanel,
} from './expressionSurvey';
import type { Collection, ExportFormat, ExportManifests, SurveyMode, SurveyScope, TissueKind } from './expressionSurvey';
import { ProviderCredit, SourceDetail, saveText } from './SourceDetail';
import { failureKind, failureReason, useKeyedLoad, useSurveyLoad } from './useSurveyLoad';
import type { FailureKind } from './useSurveyLoad';
import './expressionSurvey.css';

function ExportControls({
  sources,
  results,
  genes,
  referenceOnly,
  disabled = false,
  disabledReason,
}: {
  sources: ExpressionSource[];
  results: ExpressionGeneResult[];
  genes: string[];
  referenceOnly: boolean;
  disabled?: boolean;
  disabledReason?: string;
}) {
  const { busy, done, run } = useExportAction();
  const [format, setFormat] = useState<ExportFormat>('samples');
  const [error, setError] = useState('');
  // Pooled regions and published summaries are exported as stated, so that file holds values, not only means.
  const statedValues = sources.some((source) => isSummary(source) || source.conditions.some((condition) => condition.poolWeights));
  const cohortFile = statedValues ? 'Cohort values' : 'Cohort means';
  const fileTitle: Record<ExportFormat, string> = {
    samples: 'Every sample value of the selected sources, as CSV',
    summary: `${cohortFile} of the selected sources, as CSV`,
    metadata: 'Values with source and sample metadata, as JSON',
  };
  const exportData = async () => {
    const exportedAt = new Date().toISOString();
    let manifests: ExportManifests | undefined;
    if (format === 'metadata') {
      const needs = exportManifestNeeds(sources);
      const [neuroseq, reference, external] = await Promise.all([
        needs.neuroseq ? loadNeuroseqManifest() : null,
        needs.reference ? loadReferenceManifest() : null,
        Promise.all(needs.providers.map((provider) => loadExternalManifest(provider))),
      ]);
      manifests = { neuroseq, reference, external };
    }
    const file = surveyExport(format, { sources, results, genes, referenceOnly, exportedAt, manifests });
    saveText(file.filename, file.content, file.type);
  };
  return (
    <div className="ex-export-controls">
      <label className="ex-sr-only" htmlFor="expression-export-format">
        Download format
      </label>
      <select
        id="expression-export-format"
        value={format}
        onChange={(e) => setFormat(e.target.value as ExportFormat)}
      >
        <option value="samples">Sample values · CSV</option>
        <option value="summary">{cohortFile} · CSV</option>
        <option value="metadata">Values + metadata · JSON</option>
      </select>
      <ExportButton
        onClick={() =>
          run(async () => {
            setError('');
            try {
              await exportData();
              return true;
            } catch {
              // The thrown text is the loader's own; the reader is told what to do.
              setError('Could not create the file. Try again.');
              return false;
            }
          })
        }
        busy={busy}
        done={done}
        busyLabel="Preparing…"
        disabled={disabled || !results.length}
        title={disabledReason ?? fileTitle[format]}
      >
        {format === 'metadata' ? 'Download JSON' : 'Download CSV'}
      </ExportButton>
      {disabledReason && <span className="ex-note">{disabledReason}</span>}
      {error && (
        <span role="alert" className="ex-error">
          {error}
        </span>
      )}
    </div>
  );
}

function ResultPanel({
  sources,
  results,
  genes,
  referenceOnly,
  matrix,
  onDetail,
}: {
  sources: ExpressionSource[];
  results: ExpressionGeneResult[];
  genes: string[];
  referenceOnly: boolean;
  matrix: boolean;
  onDetail: (source: ExpressionSource) => void;
}) {
  const [first] = sources;
  const primary = genes[0];
  const summary = isSummary(first);
  // A regional source (HYPOMAP Visium) ranks each region's pooled value, not a mean of its donors.
  const pooled = first?.conditions.some((condition) => condition.poolWeights) ?? false;
  const panel = surveyPanel(sources, results, genes, { referenceOnly, matrix });
  const { rows, axis } = panel;
  const populationLabel = (id: string) => sources.find((source) => source.id === id)?.populationLabel;
  return (
    <section className="ex-result-panel">
      <header className="ex-panel-head">
        <div>
          <div className="ex-eyebrow">
            {first.collection === 'neuroseq'
              ? 'NeuroSeq · manually isolated neurons'
              : `${first.populationLabel} · ${first.region}`}
          </div>
          <h3>{first.collection === 'neuroseq' ? 'Hypothalamic populations' : first.label}</h3>
          <p className="ex-note">
            {first.collection === 'neuroseq'
              ? first.unit
              : `${first.assay} · ${first.rnaFraction} · ${first.species}`}
          </p>
        </div>
        <a href={first.sourceUrl} target="_blank" rel="noreferrer">
          Source ↗
        </a>
      </header>
      {panel.matched && (
        <p className="ex-note">
          Matched {panel.matched} in {first.species}.
        </p>
      )}
      <div className="ex-axis-note">
        <span>
          {summary ? 'Published value' : pooled ? 'Pooled value' : 'Mean stored value'} · <strong>{first.unit}</strong>
        </span>
        <span>
          {matrix
            ? 'Values retain source units'
            // No bar, no axis to state.
            : rows.length > 0 && `Axis ${formatValue(axis.minimum)}–${formatValue(axis.maximum)}`}
        </span>
      </div>
      {matrix ? (
        <div className="ex-table-scroll">
          <table className="ex-matrix">
            <thead>
              <tr>
                <th>Population / cohort</th>
                {genes.map((gene) => (
                  <th className="ex-number" key={gene}>
                    {gene}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {panel.matrix.map(({ source, group, cells }) => (
                <tr key={`${source.id}:${group.key}`}>
                  <td>
                    <button
                      type="button"
                      className="ex-text-button"
                      onClick={() => onDetail(source)}
                    >
                      {source.populationLabel}
                    </button>
                    <span className="ex-subline">{group.label}</span>
                  </td>
                  {cells.map((cell) => (
                    <td className="ex-number" key={cell.gene} title={cell.title}>
                      {cell.text}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        rows.length > 0 && (
          <div className="ex-table-scroll">
            <table className="ex-rank-table">
              <thead>
                <tr>
                  <th>Population / cohort</th>
                  <th className="ex-number">n</th>
                  <th>
                    {primary} · {summary ? 'published value' : pooled ? 'pooled value' : 'mean'}
                  </th>
                  <th className="ex-number">{first.unit}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ source, group, result }) => {
                  const bar = barGeometry(groupValue(group), axis);
                  return (
                  <tr key={`${source.id}:${result.probe ?? ''}:${group.key}`}>
                    <td>
                      <button
                        type="button"
                        className="ex-text-button"
                        onClick={() => onDetail(source)}
                      >
                        {source.populationLabel}
                      </button>
                      <span className="ex-subline">
                        {group.label}
                        {result.probe ? ` · probe ${result.probe}` : ''}
                      </span>
                    </td>
                    {group.summary !== undefined ? (
                      <td className="ex-number" title="Published summary; no sample values">
                        —
                      </td>
                    ) : (
                      <td
                        className="ex-number"
                        title={`${group.n} measured / ${group.totalSamples} selected samples`}
                      >
                        {group.n}
                        {group.n !== group.totalSamples ? `/${group.totalSamples}` : ''}
                      </td>
                    )}
                    <td>
                      <div
                        className="ex-bar-track"
                        aria-label={`${formatValue(groupValue(group))} ${first.unit}`}
                        role="img"
                      >
                        <span className="ex-zero" style={{ left: `${bar.zero}%` }} />
                        <span className="ex-bar" style={{ left: `${bar.left}%`, width: `${bar.width}%` }} />
                      </div>
                    </td>
                    <td className="ex-number">{formatValue(groupValue(group))}</td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      )}
      {panel.empty && <p className="ex-empty">{panel.empty}</p>}
      {panel.unavailable.length > 0 && (
        <details className="ex-unavailable">
          <summary className="disclosure-summary">
            <span className="motion-chevron motion-chevron--side" aria-hidden="true">▾</span>
            {panel.unavailable.length} gene / source {panel.unavailable.length === 1 ? 'lookup' : 'lookups'}{' '}
            unavailable
          </summary>
          {panel.unavailable.map((result) => (
            <p key={`${result.sourceId}:${result.query}`}>
              <span className="ex-mono">{result.query}</span> ·{' '}
              {populationLabel(result.sourceId)}: {missingLabel(result, sources.find((source) => source.id === result.sourceId))}.
            </p>
          ))}
        </details>
      )}
      <p className="ex-caption">
        {summary
          ? `${first.summaryStatistic ?? 'Published summary'} as stated by the provider; no mean is computed.`
          : pooled
            ? "Each region's pooled value counts every spot across donors and sections; no mean of donors is computed."
            : 'Arithmetic mean of available profile values within each source cohort.'}{' '}
        {/\.\s*$/.test(first.normalization) ? first.normalization : `${first.normalization}.`}{' '}
        {first.collection !== 'neuroseq'
          ? `Replicate unit: ${first.replicateUnit}.`
          : 'Original source groups remain separate.'}
      </p>
      <ProviderCredit source={first} />
      {sources.some((source) => source.sharedSampleNote) && (
        <p className="ex-caption">
          <strong>Shared sample provenance:</strong>{' '}
          {sources.find((source) => source.sharedSampleNote)?.sharedSampleNote}
        </p>
      )}
    </section>
  );
}

// ── Source catalog ─────────────────────────────────────────────────────────

/** The dataset-library sources ship with the app, so the survey works before (or without) the catalog. */
const BUNDLED_SOURCES: ExpressionSource[] = [...EXISTING_EXPRESSION_SOURCES];

export interface SurveyCatalog {
  /** Every survey source; the bundled dataset-library sources until the catalog loads. */
  sources: ExpressionSource[];
  loading: boolean;
  error: string;
  /** The kind of the catalog's failure, for the sentence the reader is given. */
  failure: FailureKind | null;
  /** Reference-atlas providers whose products could not be read, with the reason. */
  externalErrors: Partial<Record<string, string>>;
  /** Re-requests the catalog and the atlas status, and nothing else. */
  retry: () => void;
}

/** The survey's source catalog and the reference-atlas status, each with its own retry. */
export function useSurveyCatalog(): SurveyCatalog {
  // The failure texts are kept for tests and debugging; the notices word the failure for the reader.
  const catalog = useKeyedLoad('catalog', loadExpressionSources, 'Source catalog could not be loaded.');
  const atlasErrors = useKeyedLoad('atlas-errors', loadExternalSourceErrors, 'Reference atlas status could not be loaded.');
  const { retry: retryCatalog } = catalog;
  const { retry: retryAtlases } = atlasErrors;
  const retry = useCallback(() => {
    retryCatalog();
    retryAtlases();
  }, [retryCatalog, retryAtlases]);
  return {
    sources: catalog.value ?? BUNDLED_SOURCES,
    loading: catalog.loading,
    error: catalog.error,
    failure: catalog.failure,
    externalErrors: atlasErrors.value ?? {},
    retry,
  };
}

/** Catalog and atlas failures, each with a retry; the dataset library stays usable without the catalog. */
export function CatalogNotices({ catalog, onUseLibrary }: { catalog: SurveyCatalog; onUseLibrary?: () => void }) {
  const atlasFailures = Object.entries(catalog.externalErrors);
  // One sentence per kind of failure; the loaders' own text stays out of the page.
  const atlasReasons = [...new Set(atlasFailures.map(([, error]) => failureReason(failureKind(error), 'these atlases')))];
  return (
    <>
      {catalog.error && (
        <div className="ex-notice" role="alert">
          <strong>Could not load the NeuroSeq catalog.</strong> {failureReason(catalog.failure ?? 'data', 'the catalog')}{' '}
          Existing study sources remain available.{' '}
          <span className="ex-notice-actions">
            <button type="button" className="inline-action" onClick={catalog.retry}>
              Try again
            </button>
            {onUseLibrary && (
              <button type="button" className="inline-action" onClick={onUseLibrary}>
                Use dataset library
              </button>
            )}
          </span>
        </div>
      )}
      {atlasFailures.length > 0 && (
        <div className="ex-notice" role="alert">
          <strong>
            Could not load the reference atlas data ({atlasFailures.map(([provider]) => provider.toUpperCase()).join(', ')}).
          </strong>{' '}
          {atlasReasons.join(' ')} Other sources remain available.{' '}
          <span className="ex-notice-actions">
            <button type="button" className="inline-action" onClick={catalog.retry}>
              Try again
            </button>
          </span>
        </div>
      )}
    </>
  );
}

// ── Gene survey workspace ──────────────────────────────────────────────────

const MODES: { id: SurveyMode; label: string }[] = [
  { id: 'populations', label: 'Populations' },
  { id: 'tissue', label: 'Tissue & bulk' },
];
const TISSUE_CHOICES: { id: TissueKind; label: string; note: string }[] = [
  { id: 'whole', label: 'Whole hypothalamus', note: 'Bulk tissue' },
  { id: 'arc', label: 'Arcuate nucleus', note: 'Regional dissection' },
  {
    id: 'isolated',
    label: 'Broad neuronal isolation',
    note: 'Sorted neurons / nuclei',
  },
  {
    id: 'external',
    label: 'Reference atlases',
    note: 'GTEx, HPA, Allen · human, mouse, pig',
  },
  {
    id: 'all',
    label: 'All tissue sources',
    note: 'Includes other hypothalamic regions',
  },
];
export const SURVEY_STYLE = { '--ex-font-mono': FONT_MONO, fontFamily: FONT_SANS } as CSSProperties;

/**
 * A survey held to one source or family, as the gene page's tiles open it: the
 * scope's mode and collection are fixed, and `include` narrows its sources.
 * Region, populations and the fed / reference filter still apply.
 */
export interface SurveyFocus {
  include?: (source: ExpressionSource) => boolean;
}

/** A collection change starts its population choice and region afresh. */
export function withCollection(scope: SurveyScope, collection: Collection): SurveyScope {
  return { ...scope, collection, region: 'all', selectedIds: null };
}

/**
 * A gene survey: its source scope (populations or tissue, collection, region,
 * populations, fed / reference cohorts), then every selected source's values
 * for `genes`, ranked or as a gene matrix, with exports and source records.
 * The host owns the genes and the scope; `form` is the host's gene input, shown
 * above the scope. Values load as soon as there is a gene and a source.
 */
export function GeneSurvey({
  genes,
  catalog,
  scope,
  onScopeChange,
  form,
  empty,
  showGenes = true,
  focus,
  onResults,
}: {
  genes: string[];
  catalog: SurveyCatalog;
  scope: SurveyScope;
  onScopeChange: (next: SurveyScope) => void;
  form?: ReactNode;
  /** What the results say before any gene is given. */
  empty?: string;
  /** Name the genes above the results; a host that already names them turns this off. */
  showGenes?: boolean;
  /** Hold the survey to one source or family; omitted, every scope control shows. */
  focus?: SurveyFocus;
  /** Told the loaded results whenever a load settles, so a host can show them elsewhere (the catalog's source details). */
  onResults?: (results: ExpressionGeneResult[]) => void;
}) {
  const genesKey = genes.join('\u0000');
  // Several genes open as a matrix, one as ranked bars; the reader's pick holds until the genes change.
  const [display, setDisplay] = useState({ key: genesKey, matrix: genes.length > 1 });
  const matrix = display.key === genesKey ? display.matrix : genes.length > 1;
  const setMatrix = (next: boolean) => setDisplay({ key: genesKey, matrix: next });
  const [detail, setDetail] = useState<ExpressionSource | null>(null);
  const { mode, collection, region, includeSfo, selectedIds, tissueKind, referenceOnly } = scope;
  const update = (patch: Partial<SurveyScope>) => onScopeChange({ ...scope, ...patch });

  const include = focus?.include;
  const { regions, choices, selected: selectedSources } = useMemo(() => {
    const selection = selectSources(catalog.sources, { mode, collection, region, includeSfo, selectedIds, tissueKind });
    return include
      ? { ...selection, choices: selection.choices.filter(include), selected: selection.selected.filter(include) }
      : selection;
  }, [catalog.sources, mode, collection, region, includeSfo, selectedIds, tissueKind, include]);
  const focused = Boolean(focus);
  const modeIndicator = useSelectionIndicator<HTMLFieldSetElement>();
  const displayIndicator = useSelectionIndicator<HTMLFieldSetElement>();
  const currentLoad = useSurveyLoad({ enabled: true, sources: selectedSources, genes });
  useEffect(() => {
    if (!currentLoad.loading) onResults?.(currentLoad.results);
  }, [currentLoad.loading, currentLoad.results, onResults]);
  // The sources whose values are in: each holds the gene (a panel) or does not
  // (one line in the closing list). A failed source is neither; it has a notice.
  const coverage = useMemo(
    () => surveyCoverage(
      selectedSources.filter((source) => currentLoad.settled.has(source.id) && !(source.id in currentLoad.errors)),
      currentLoad.results,
      genes,
    ),
    [selectedSources, currentLoad.settled, currentLoad.errors, currentLoad.results, genes],
  );
  // Waiting on values, or on the catalog that names the NeuroSeq populations.
  const waiting = genes.length > 0
    && (currentLoad.loading || (catalog.loading && collection === 'neuroseq' && mode === 'populations'));
  const noneMeasured = !waiting && coverage.measured.length === 0
    && coverage.unmeasuredCount > 0 && coverage.unmeasuredCount === selectedSources.length;

  // "Clear selection" acts at once and offers the ticks back; a later change
  // to the ticks withdraws the offer (its snapshot is then stale). The undo
  // restores onto the scope as it is THEN, so a region changed meanwhile stays.
  const undo = useUndo();
  const latestScope = useRef(scope);
  latestScope.current = scope;
  const { dismiss: dismissUndo, active: undoActive } = undo;
  const ticksSig = selectedIds == null ? '*' : selectedIds.join('|');
  const clearedAt = useRef<string | null>(null);
  useEffect(() => {
    if (!undoActive) { clearedAt.current = null; return; }
    if (clearedAt.current === null) { clearedAt.current = ticksSig; return; }
    if (clearedAt.current !== ticksSig) dismissUndo();
  }, [ticksSig, undoActive, dismissUndo]);
  const clearPopulations = () => {
    const prev = selectedIds == null ? null : [...selectedIds];
    const n = selectedSources.length;
    clearedAt.current = null;
    update({ selectedIds: [] });
    undo.offer(`Cleared ${n} ${n === 1 ? 'population' : 'populations'}`, () => onScopeChange({ ...latestScope.current, selectedIds: prev }));
  };

  function toggleSource(id: string) {
    const picked = new Set(selectedIds ?? choices.map((source) => source.id));
    if (picked.has(id)) picked.delete(id);
    else picked.add(id);
    update({ selectedIds: [...picked] });
  }

  return (
    <div className="ex-survey-layout">
      <div className={`ex-query-panel${focused && mode === 'tissue' ? ' ex-query-panel--slim' : ''}`}>
        {form}
        {!focused && (
        <fieldset className="ex-segment ex-mode motion-indicator motion-indicator--fill" ref={modeIndicator} aria-label="Sources to survey">
          {MODES.map((item) => (
            <button
              type="button"
              key={item.id}
              aria-pressed={mode === item.id}
              onClick={() => update({ mode: item.id })}
            >
              <span className="bold-stable" data-text={item.label}>{item.label}</span>
            </button>
          ))}
        </fieldset>
        )}
        {!(focused && mode === 'tissue') && (
        <aside className="ex-sidebar" aria-label="Survey filters">
          {mode === 'populations' ? (
            <>
              {!focused && (
              <label className="ex-field">
                <span>Source collection</span>
                <select
                  value={collection}
                  onChange={(event) => onScopeChange(withCollection(scope, event.target.value as Collection))}
                >
                  <option value="neuroseq">NeuroSeq</option>
                  <option value="reference">OXT cell reference</option>
                  <option value="existing">Existing dataset library</option>
                  <option value="external">Reference atlases (HPA)</option>
                  <option value="agrp">AgRP across studies</option>
                  <option value="all">All population sources</option>
                </select>
              </label>
              )}
              {/* One region (or none) is no choice; kept while a region is set,
                  so a narrowed scope can always be widened again. */}
              {(regions.length > 1 || region !== 'all') && (
              <label className="ex-field">
                <span>Anatomical region</span>
                <select value={region} onChange={(event) => update({ region: event.target.value })}>
                  <option value="all">All regions</option>
                  {regions.map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
              )}
              {(!focused || collection === 'neuroseq') && (
              <label className="ex-checkbox">
                <input
                  type="checkbox"
                  checked={includeSfo}
                  onChange={(event) => update({ includeSfo: event.target.checked })}
                />
                <span>Include subfornical organ (SFO) boundary records</span>
              </label>
              )}
              <details className="ex-population-picker">
                <summary className="disclosure-summary">
                  <span className="motion-chevron motion-chevron--side" aria-hidden="true">▾</span>
                  Populations{' '}
                  <span className="ex-mono">
                    {selectedSources.length}/{choices.length}
                  </span>
                </summary>
                <div className="ex-picker-actions">
                  <button type="button" className="ex-text-button" onClick={() => update({ selectedIds: null })}
                    disabled={selectedIds == null} title={selectedIds == null ? 'Every population is already selected.' : undefined}>
                    Select all
                  </button>
                  <button type="button" className="ex-text-button" onClick={clearPopulations}
                    disabled={selectedSources.length === 0} title={selectedSources.length === 0 ? 'No population is selected.' : undefined}>
                    Clear selection
                  </button>
                  {undo.notice}
                </div>
                <div className="ex-population-options">
                  {choices.map((source) => (
                    <label className="ex-population-option" key={source.id}>
                      <input
                        type="checkbox"
                        checked={selectedIds == null || selectedIds.includes(source.id)}
                        onChange={() => toggleSource(source.id)}
                      />
                      <span>
                        <strong>{source.populationLabel}</strong>
                        <small>
                          {source.region} · {sourceCollection(source)}
                        </small>
                      </span>
                    </label>
                  ))}
                </div>
              </details>
            </>
          ) : (
            <>
              <div className="ex-eyebrow">Tissue preparation</div>
              <div className="ex-tissue-choices">
                {TISSUE_CHOICES.map((item) => (
                  <button
                    type="button"
                    key={item.id}
                    aria-pressed={tissueKind === item.id}
                    onClick={() => update({ tissueKind: item.id })}
                  >
                    <strong>{item.label}</strong>
                    <span>{item.note}</span>
                  </button>
                ))}
              </div>
              <p className="ex-sidebar-note">
                Bulk values include the sampled cell mixture. A broad neuronal isolation is
                distinct from a genetically defined population.
              </p>
            </>
          )}
        </aside>
        )}
        <div className="ex-scope-footer">
          <label className="ex-checkbox">
            <input
              type="checkbox"
              checked={referenceOnly}
              onChange={(event) => update({ referenceOnly: event.target.checked })}
            />
            <span>Fed / reference cohorts only</span>
          </label>
          <span className="ex-note" role="status">
            {selectedSources.length} source records selected
          </span>
        </div>
      </div>
      <div className="ex-results">
        {genes.length > 0 && (
          <>
            <div className="ex-results-heading">
              <div>
                <div className="ex-eyebrow">
                  {mode === 'tissue' ? 'Tissue & broadly isolated neurons' : 'Population expression'}
                </div>
                {showGenes && <h2 className="ex-mono">{genes.join(' · ')}</h2>}
                <p className="ex-note">
                  {selectedSources.length} selected source records ·{' '}
                  {referenceOnly ? 'Explicitly eligible reference cohorts' : 'All reported states'}
                </p>
              </div>
              <ExportControls
                sources={selectedSources}
                results={currentLoad.results}
                genes={genes}
                referenceOnly={referenceOnly}
                disabled={currentLoad.loading || Object.keys(currentLoad.errors).length > 0}
                disabledReason={
                  Object.keys(currentLoad.errors).length > 0
                    ? (mode === 'tissue'
                      // Tissue mode has no per-source selection to remove them from.
                      ? 'Download is available once the failed sources load. Use Try again on each.'
                      : 'Download is available once the failed sources load or are removed from the selection.')
                    : undefined
                }
              />
            </div>
            <div className="ex-controls">
              <fieldset className="ex-segment motion-indicator motion-indicator--fill" ref={displayIndicator} aria-label="Result display">
                <button type="button" aria-pressed={!matrix} onClick={() => setMatrix(false)}>
                  <span className="bold-stable" data-text="Ranked bars">Ranked bars</span>
                </button>
                <button type="button" aria-pressed={matrix} onClick={() => setMatrix(true)}>
                  <span className="bold-stable" data-text="Gene matrix">Gene matrix</span>
                </button>
              </fieldset>
            </div>
          </>
        )}
        {!matrix && genes.length > 1 && (
          <p className="ex-note">
            Bars display {genes[0]}. Open the gene matrix to view all {genes.length} genes.
          </p>
        )}
        {Object.keys(currentLoad.errors).map((id) => {
          const label = selectedSources.find((source) => source.id === id)?.label;
          return (
            <LoadFailed
              key={id}
              variant="block"
              className="ex-source-failed"
              what={label ?? 'this source'}
              detail={failureReason(currentLoad.failures[id] ?? 'data')}
              onRetry={() => currentLoad.retry(id)}
              retrying={currentLoad.retrying.has(id)}
              retryLabel={`Try loading ${label ?? 'this source'} again`}
            />
          );
        })}
        {genes.length > 0 && (
          // What has loaded stays while a wider selection loads beneath it. Keyed
          // by the display, so Ranked bars and Gene matrix cross-fade instead of cutting.
          <div key={matrix ? 'matrix' : 'bars'} className="motion-fade" aria-busy={waiting || undefined}>
            {coverage.measured.map(([id, panelSources]) => (
              <ResultPanel
                key={id}
                sources={panelSources}
                results={currentLoad.results}
                genes={genes}
                referenceOnly={referenceOnly}
                matrix={matrix}
                onDetail={setDetail}
              />
            ))}
            {noneMeasured && (
              <p className="ex-empty">
                {selectedSources.length === 1
                  ? `The selected source holds no value for ${genes.join(', ')}.`
                  : `None of the ${selectedSources.length} selected sources holds a value for ${genes.join(', ')}.`}
              </p>
            )}
            {coverage.unmeasured.length > 0 && (
              <section className="ex-unmeasured" aria-label="Sources without a value">
                {!noneMeasured && (
                  <h3>
                    Not measured in {coverage.unmeasuredCount} of {selectedSources.length} selected sources
                  </h3>
                )}
                <ul>
                  {coverage.unmeasured.map((item) => (
                    <li key={item.key}>
                      {item.source ? (
                        <button type="button" className="ex-text-button" onClick={() => setDetail(item.source)}>
                          {item.label}
                        </button>
                      ) : (
                        <span>{item.label}</span>
                      )}
                      <span className="ex-unmeasured-reason">{item.reason}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
        <div aria-live="polite" aria-atomic="true">
          {genes.length === 0 ? (
            <p className="ex-empty">{empty ?? 'Enter a gene to load expression values.'}</p>
          ) : waiting ? (
            <div className="ex-loading motion-delayed">
              <Spinner size={18} /> Loading source expression…
            </div>
          ) : selectedSources.length === 0 ? (
            <p className="ex-empty">
              <span>Select a population or another source collection to begin.</span>
              {mode !== 'tissue' && selectedIds != null && (
                <>
                  {' '}
                  <button type="button" className="ex-text-button" onClick={() => update({ selectedIds: null })}>Select all populations</button>
                </>
              )}
            </p>
          ) : (
            <span className="ex-sr-only">Expression survey loaded for {genes.join(', ')}.</span>
          )}
        </div>
        <details className="ex-interpretation">
          <summary className="disclosure-summary">
            <span className="motion-chevron motion-chevron--side" aria-hidden="true">▾</span>
            How to read expression values
          </summary>
          <p className="ex-reading-note">
            {referenceOnly
              ? 'NeuroSeq excludes libraries with unreported feeding state. Existing studies use their curated control cohorts; reference eligibility does not imply a shared physiological state.'
              : 'Fed, fasted and other reported conditions stay separate. A source control is not a universal physiological baseline.'}
          </p>
          <p className="ex-caption">
            Each study retains its own units and scale. Transformed values are averaged on
            their stored scale. Missing or filtered genes are never replaced with zero.
            Library counts do not imply independent animals.
          </p>
          <p className="ex-caption">
            Reference atlases (GTEx, HPA, Allen) are human, mouse or pig tissue references, not
            controls for any study here. A rodent symbol can match its human counterpart; the
            matched gene and species are named on each panel, and rows are never merged.
            Published summaries are shown as stated, with no computed mean. Allen microarray
            values are log2 intensities, one row per probe.
          </p>
        </details>
      </div>
      {detail && (
        <SourceDetail
          source={detail}
          results={currentLoad.results}
          referenceOnly={referenceOnly}
          onClose={() => setDetail(null)}
        />
      )}
    </div>
  );
}

/**
 * One gene's survey on its gene page: every cohort and sample of the source a
 * tile opened (`focus`), in that tile's `initialScope`.
 */
export function GenePageSurvey({ symbol, initialScope, focus, onUseLibrary }: {
  symbol: string;
  initialScope?: SurveyScope;
  /** Hold the survey to the source a tile opened; omitted, every scope control shows. */
  focus?: SurveyFocus;
  /**
   * The host's half of "Use dataset library" while a tile holds the survey to
   * its source: the library has none of that source's populations, so the host
   * releases the tile (and its heading) and reopens on this scope.
   */
  onUseLibrary?: (scope: SurveyScope) => void;
}) {
  const catalog = useSurveyCatalog();
  const [scope, setScope] = useState<SurveyScope>(initialScope ?? DEFAULT_SURVEY_SCOPE);
  // Released here when no host takes the fallback, so the library is never
  // filtered through another source's predicate.
  const [released, setReleased] = useState(false);
  const genes = useMemo(() => [symbol], [symbol]);
  const chooseLibrary = () => {
    const library = withCollection({ ...scope, mode: 'populations' }, 'existing');
    if (focus && !released && onUseLibrary) return onUseLibrary(library);
    setReleased(true);
    setScope(library);
  };
  return (
    <div className="expression-survey expression-survey--embedded" style={SURVEY_STYLE}>
      <CatalogNotices catalog={catalog} onUseLibrary={chooseLibrary} />
      <GeneSurvey genes={genes} catalog={catalog} scope={scope} onScopeChange={setScope} showGenes={false} focus={released ? undefined : focus} />
    </div>
  );
}
