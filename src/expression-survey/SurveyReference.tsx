// The expression survey's reference material, shown on Methods & statistics:
// the population catalog (what each source record defines) and the sources
// with their validation (where the values come from and how they were checked).
// A gene's values are surveyed on its gene page; nothing here loads expression
// values, so a source record opened from these tables shows its definition and
// sample metadata only. Each part loads the survey catalog itself; the JSON
// reads are shared per session (sourceJson.ts), so the two parts cost one read.
import { useState } from 'react';
import { ExportButton } from '../common/ExportButton';
import { LoadFailed } from '../common/LoadFailed';
import { Spinner } from '../common/Spinner';
import { useExportAction } from '../utils/exportAction';
import { loadExpressionValidation } from './expressionData';
import { providerOf } from './externalReference';
import { EXTERNAL_PROVIDERS, EXTERNAL_REFERENCE_ROOTS } from './externalReferenceFormat';
import type { ExpressionSource } from './expressionTypes';
import {
  catalogEntries as filterCatalog,
  catalogRegions,
  formatValue,
  isBoundary,
  isSummary,
  sampleCount,
  sourceCollection,
} from './expressionSurvey';
import { CatalogNotices, SURVEY_STYLE, useSurveyCatalog } from './GeneSurvey';
import { SourceDetail, saveText } from './SourceDetail';
import { useExternalValidation, useKeyedLoad } from './useSurveyLoad';
import './expressionSurvey.css';

/** The catalog's collections, as its note names them. */
const CATALOG_COLLECTION_NAMES: Record<string, string> = {
  reference: 'The OXT cell reference',
  existing: 'The existing dataset library',
  external: 'The reference atlases',
  all: 'The catalog',
};

function SourceRecord({ source, onClose }: { source: ExpressionSource | null; onClose: () => void }) {
  return source ? <SourceDetail source={source} results={[]} referenceOnly={false} onClose={onClose} /> : null;
}

/** Every population record the survey draws on, searchable, with its definition and a JSON download. */
export function PopulationCatalog() {
  const catalog = useSurveyCatalog();
  const { sources } = catalog;
  const [query, setQuery] = useState('');
  const [collection, setCollection] = useState('neuroseq');
  const [region, setRegion] = useState('all');
  const [detail, setDetail] = useState<ExpressionSource | null>(null);
  const catalogExport = useExportAction();

  const entries = filterCatalog(sources, { collection, region, query });
  // The region menu offers the chosen collection's regions only: one from
  // another collection would always come back empty.
  const collectionRecords = filterCatalog(sources, { collection, region: 'all', query: '' });
  const collectionRegions = catalogRegions(collectionRecords);
  // Still arriving: no table and no "no match" line yet, only the status.
  const pending = catalog.loading && entries.length === 0;

  return (
    <div className="expression-survey expression-survey--embedded" style={SURVEY_STYLE}>
      <CatalogNotices catalog={catalog} />
      <div className="ex-catalog-filters">
        <label className="ex-field">
          <span>Search catalog</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Population, reporter, region or accession"
          />
        </label>
        <label className="ex-field">
          <span>Source collection</span>
          <select
            value={collection}
            onChange={(event) => {
              setCollection(event.target.value);
              setRegion('all');
            }}
          >
            <option value="neuroseq">NeuroSeq</option>
            <option value="reference">OXT cell reference</option>
            <option value="existing">Existing dataset library</option>
            <option value="external">Reference atlases (HPA)</option>
            <option value="all">All sources</option>
          </select>
        </label>
        <label className="ex-field">
          <span>Region</span>
          <select value={region} onChange={(event) => setRegion(event.target.value)}>
            <option value="all">All regions</option>
            {collectionRegions.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="ex-reading-note">
        <span className="ex-mono">{entries.length} visible records</span>
        {/* Totals of the chosen collection only; the NeuroSeq sentence is NeuroSeq's. */}
        <span>
          {collection === 'neuroseq'
            ? 'NeuroSeq retains all 15 HY display labels, 17 source groups and 54 libraries, including 2 subfornical organ (SFO) boundary records.'
            : `${CATALOG_COLLECTION_NAMES[collection] ?? 'This collection'} holds ${collectionRecords.length} population ${collectionRecords.length === 1 ? 'record' : 'records'}${collectionRegions.length > 1 ? ` across ${collectionRegions.length} regions` : ''}.`}
        </span>
        <ExportButton
          busy={catalogExport.busy}
          done={catalogExport.done}
          disabled={entries.length === 0}
          title={entries.length === 0 ? 'No records to download' : 'Download the visible catalog records as JSON'}
          busyLabel="Preparing…"
          onClick={() =>
            catalogExport.run(() =>
              saveText('expression-population-catalog.json', JSON.stringify(entries, null, 2), 'application/json'),
            )
          }
        >
          Download JSON
        </ExportButton>
      </div>
      {/* Only while there is nothing to show: records already listed just update, with no line coming and going above them. */}
      {pending && <p role="status" className="ex-loading motion-delayed">Loading source catalog…</p>}
      {!pending && (
        <div className="ex-table-scroll">
          <table className="ex-catalog-table">
            <thead>
              <tr>
                <th>Population</th>
                <th>Region</th>
                <th>Source / definition</th>
                <th>Libraries / samples</th>
                <th>Context</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((source) => (
                <tr key={source.id}>
                  <td>
                    <button type="button" className="ex-text-button" onClick={() => setDetail(source)}>
                      {source.populationLabel}
                    </button>
                    <span className="ex-subline">{source.species}</span>
                  </td>
                  <td className="ex-mono" data-label="Region">{source.region}</td>
                  <td data-label="Source / definition">
                    <span className="ex-source-id">{source.id}</span>
                    <span className="ex-subline">{source.assay}</span>
                  </td>
                  <td className="ex-mono" data-label="Libraries / samples">{sampleCount(source)}</td>
                  <td>
                    <span className="ex-tag">
                      {isBoundary(source)
                        ? 'SFO boundary'
                        : source.collection === 'neuroseq'
                          ? 'Source-defined'
                          : isSummary(source)
                            ? 'Published summary'
                            : 'Cohorts retained'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!pending && !entries.length && (
        <p className="ex-empty">
          No matching population records. Try a reporter such as AVP or an arcuate region label such
          as ARH / ARC.
        </p>
      )}
      <p className="ex-caption">
        Catalog records describe the sources the expression survey draws on. They are not an
        exhaustive taxonomy of every hypothalamic neuron. NeuroSeq uses ARH for the arcuate nucleus;
        other studies may use ARC.
      </p>
      <SourceRecord source={detail} onClose={() => setDetail(null)} />
    </div>
  );
}

/** Where the survey's values come from, and the numerical checks behind them. */
export function SurveySourcesValidation() {
  const catalog = useSurveyCatalog();
  const { sources } = catalog;
  const [detail, setDetail] = useState<ExpressionSource | null>(null);
  const validationReport = useKeyedLoad('validation', loadExpressionValidation, 'Validation report could not be loaded.');
  const validation = validationReport.value ?? null;
  const validationError = validationReport.error;
  const externalValidation = useExternalValidation(true);
  const retryReports = () => {
    validationReport.retry();
    externalValidation.retry();
  };

  return (
    <div className="expression-survey expression-survey--embedded" style={SURVEY_STYLE}>
      <CatalogNotices catalog={catalog} />
      <div className="ex-validation-layout">
        <section>
          <h3>NeuroSeq reference comparison</h3>
          <div className="ex-check">
            <span>01</span>
            <div>
              <h4>Population coverage</h4>
              <p>
                15 HY display populations map to 17 original source groups and 54 libraries.
                Subfornical organ (SFO) records remain in the catalog; the population survey excludes
                them by default.
              </p>
            </div>
          </div>
          <div className="ex-check">
            <span>02</span>
            <div>
              <h4>Measurement provenance</h4>
              <p>
                Gene-level TPM from the{' '}
                <a href="https://neuroseq.janelia.org/heatmap/d/gene_tpm" target="_blank" rel="noreferrer">
                  NeuroSeq portal ↗
                </a>{' '}
                retains source gene identifiers and individual library values. Original source groups
                and feeding-state eligibility are preserved.
              </p>
            </div>
          </div>
          <div className="ex-check">
            <span>03</span>
            <div>
              <h4>Numerical agreement</h4>
              <p>
                {validation
                  ? `${validation.comparedValues.toLocaleString()} imported values compared with the retained source. Maximum absolute difference: ${formatValue(validation.maxAbsoluteDifference)} TPM.`
                  : validationError
                    ? 'Could not load the comparison report.'
                    : 'Comparing imported values with the retained source…'}
              </p>
            </div>
          </div>
          <div className="ex-check">
            <span>04</span>
            <div>
              <h4>Shared biological samples</h4>
              <p>
                Ten Henry / NeuroSeq fed libraries have metadata-supported overlap. Raw-library
                fingerprint confirmation remains pending. These records are not counted as
                independent replication.
              </p>
            </div>
          </div>
        </section>
        <section className="ex-validation-report">
          <div className="ex-panel-head">
            <h3>Agreement report</h3>
            {/* A report that arrives at once never shows "Loading": the tag waits (.motion-delayed). */}
            {validation || validationError ? (
              <span key="settled" className="ex-tag">{validation ? 'Report available' : 'Unavailable'}</span>
            ) : (
              <span key="loading" className="ex-tag motion-delayed">Loading</span>
            )}
          </div>
          {validationError ? (
            <LoadFailed variant="block" what="the validation report" onRetry={retryReports} />
          ) : !validation ? (
            <p className="ex-loading motion-delayed">
              <Spinner size={16} /> Loading retained validation…
            </p>
          ) : (
            <>
              <dl className="ex-facts">
                <div>
                  <dt>Genes</dt>
                  <dd className="ex-mono">{validation.geneCount.toLocaleString()}</dd>
                </div>
                <div>
                  <dt>Libraries</dt>
                  <dd className="ex-mono">{validation.sampleCount}</dd>
                </div>
                <div>
                  <dt>Exact matches</dt>
                  <dd className="ex-mono">{validation.exactMatches.toLocaleString()}</dd>
                </div>
                <div>
                  <dt>Source precision</dt>
                  <dd>{validation.precision}</dd>
                </div>
              </dl>
              <h4>Browser display checkpoints</h4>
              <div className="ex-table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Gene / library</th>
                      <th className="ex-number">Portal</th>
                      <th className="ex-number">Imported</th>
                      <th>Result</th>
                    </tr>
                  </thead>
                  <tbody>
                    {validation.checkpoints.map((check) => (
                      <tr key={`${check.gene}:${check.sampleId}`}>
                        <td className="ex-mono">
                          {check.gene}
                          <span className="ex-subline">{check.sampleId}</span>
                        </td>
                        <td className="ex-number">{formatValue(check.expected)}</td>
                        <td className="ex-number">{formatValue(check.actual)}</td>
                        <td>{check.passed ? 'Matches display' : 'Difference'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {validation.notes.map((note) => (
                <p className="ex-note" key={note}>
                  {note}
                </p>
              ))}
              <a href="/expression/neuroseq/validation.json" target="_blank" rel="noreferrer">
                Retained comparison evidence ↗
              </a>
            </>
          )}
        </section>
      </div>
      <div className="ex-source-list-heading">
        <h3>Reference atlases</h3>
        <p className="ex-note">
          Public atlases imported from retained, hash-pinned releases. Every stored value is read
          back and compared with its source at build time; the reports below record that comparison
          and an independent check: against each provider's API, or for HYPOMAP Visium, every CPM
          recomputed from the retained donor × region counts.
        </p>
      </div>
      <div className="ex-table-scroll">
        <table className="ex-source-table">
          <thead>
            <tr>
              <th>Provider / release</th>
              <th>Sources</th>
              <th>Values compared</th>
              <th>Independent checks</th>
            </tr>
          </thead>
          <tbody>
            {EXTERNAL_PROVIDERS.map((provider) => {
              const report = externalValidation.reports[provider];
              const providerSources = sources.filter(
                (source) => source.collection === 'external' && providerOf(source) === provider,
              );
              const credit = providerSources[0]?.provider;
              return (
                <tr key={provider}>
                  <td>
                    <strong>{credit?.name ?? provider.toUpperCase()}</strong>
                    <span className="ex-subline">{credit?.release}</span>
                    {credit && (
                      <a className="ex-subline" href={credit.licenseUrl} target="_blank" rel="noreferrer">
                        {credit.license} ↗
                      </a>
                    )}
                  </td>
                  <td data-label="Sources">
                    {providerSources.map((source) => (
                      <button
                        type="button"
                        key={source.id}
                        className="ex-text-button ex-subline"
                        onClick={() => setDetail(source)}
                      >
                        {source.label}
                      </button>
                    ))}
                  </td>
                  <td data-label="Values compared">
                    {typeof report === 'object' ? (
                      <>
                        {report.exactMatches.toLocaleString()} exact of {report.comparedValues.toLocaleString()}
                        <a
                          className="ex-subline"
                          href={`${EXTERNAL_REFERENCE_ROOTS[provider]}/validation.json`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Agreement report ↗
                        </a>
                      </>
                    ) : (
                      // The provider's own failure text is not the reader's; the sentence and its retry are.
                      report
                        ? <LoadFailed what="this agreement report" onRetry={externalValidation.retry} />
                        : <span role="status" className="motion-delayed">Loading…</span>
                    )}
                  </td>
                  <td data-label="Independent checks">
                    {typeof report === 'object'
                      ? report.notes.slice(0, 4).map((note) => (
                          <span className="ex-subline" key={note}>
                            {note}
                          </span>
                        ))
                      : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="ex-source-list-heading">
        <h3>Existing study sources</h3>
        <p className="ex-note">
          Per-sample values from the studies already in HypoExplorer. A missing gene can reflect the
          retained analysis universe. This panel does not claim that every study has been
          independently revalidated.
        </p>
      </div>
      <div className="ex-table-scroll">
        <table className="ex-source-table">
          <thead>
            <tr>
              <th>Source / population</th>
              <th>Preparation</th>
              <th>Expression unit</th>
              <th>Reported cohorts</th>
            </tr>
          </thead>
          <tbody>
            {sources
              .filter((source) => source.collection === 'existing')
              .map((source) => (
                <tr key={source.id}>
                  <td>
                    <button type="button" className="ex-text-button" onClick={() => setDetail(source)}>
                      {source.populationLabel}
                    </button>
                    <a className="ex-subline" href={source.sourceUrl} target="_blank" rel="noreferrer">
                      {sourceCollection(source)} ↗
                    </a>
                  </td>
                  <td data-label="Preparation">
                    {source.assay}
                    <span className="ex-subline">
                      {source.rnaFraction} · {source.region}
                    </span>
                  </td>
                  <td data-label="Expression unit">{source.unit}</td>
                  <td data-label="Reported cohorts">{source.conditions.map((condition) => condition.label).join(' · ')}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      <p className="ex-caption">
        Further population taxonomies:{' '}
        <a href="https://www.nature.com/articles/s42255-022-00657-y" target="_blank" rel="noreferrer">
          HypoMap
        </a>{' '}
        and the{' '}
        <a href="https://www.nature.com/articles/s41586-023-06812-z" target="_blank" rel="noreferrer">
          Allen whole-brain cell atlas
        </a>
        . These references provide additional nomenclature; their full expression matrices are not
        included in the survey.
      </p>
      <SourceRecord source={detail} onClose={() => setDetail(null)} />
    </div>
  );
}
