// The pathway page: the pathway analog of the gene page (GeneReport). Its
// enrichment (FGSEA NES) across the selected pathway-capable studies, in the
// same cross-study table the gene page uses for differential expression
// (./StudyAreaTable): grouped by research area, one row per track, significant
// first, each bar on one shared NES axis and each score opening its enrichment
// preview. Its header holds the same search box as the hub, the results page
// and the gene page.
//
// FGSEA is computed for both macaque (per cell population) and the mouse datasets
// (scripts/run_mouse_fgsea.R), so the page resolves across the whole resource;
// the methods note states how the ranking/coverage work.

import { useMemo } from 'react';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import { queryPathwayAcrossDatasets } from '../data/crossDataset';
import { routeHref } from '../utils/appLinks';
import { openingAnalysis } from '../explorer/explorerSession';
import { useChartScale } from '../common/chartScaleStore';
import { FoldCaret } from '../common/FoldCaret';
import { PathwayEffectPreview } from './PathwayEffectPreview';
import './forestReport.css';
import { fmtP, fmtSigned } from '../utils/format';
import { useReportQuery, ReportLoading, ReportResults } from './forestReport';
import { useStudySelection, type StudyQuery } from './studySelection';
import type { StudySelection } from './studySelectionLink';
import { StudySelectionPanel, useStudyReset } from './StudySelectionPanel';
import { StudyAreaTable } from './StudyAreaTable';
import { LoadFailed } from '../common/LoadFailed';
import { PageShell } from '../common/PageShell';
import { DEFAULT_FDR_CUTOFF, NOMINAL_P_CUTOFF } from '../statistics/policy';
import { PATHWAY_KEYS } from '../statistics/crossStudyListing';
import { EmptyState } from '../common/EmptyState';
import { UnifiedSearchBox } from '../search/UnifiedSearchBox';
import { describePathway } from '../search/searchVocabulary';
import { DbBadge } from '../search/DbBadge';
import type { PathwayDatasetGroup, PathwayTrackRow, ResolvedContrast } from '../types';

// ── Enrichment across studies ──────────────────────────────────────────────
//
// The pathway's tracks in the shared cross-study table. Each row says which way
// the pathway moved in words: "Up in Stat3 KO" reads a positive NES as the
// pathway's genes ranking toward higher expression in the comparison's first
// (case) group, against the second (baseline). The score cell opens the
// track's running enrichment preview on hover, focus or tap.

/** "Up in Stat3 KO": the case group against its baseline, as the ranking is defined. */
function enrichmentPhrase(track: PathwayTrackRow, contrast: ResolvedContrast | null): string {
  if (!track.NES) return 'No change';
  return `${track.NES > 0 ? 'Up' : 'Down'} in ${contrast?.caseGroup.label ?? 'the case group'}`;
}

/** The page's name in its history entry's memory (common/entryMemory.ts). */
const reportPage = (pathway: string) => `pathway:${pathway}`;

function PathwayStudyTable({ pathway, title, groups, narrowed, onRetry }: {
  pathway: string;
  /** The readable title, for the notes. */
  title: string;
  groups: PathwayDatasetGroup[];
  /** Whether the study filters leave studies out, so widening them could find the pathway. */
  narrowed: boolean;
  /** Runs the report's query again, for the studies whose data did not load. */
  onRetry?: () => void;
}) {
  const chartScale = useChartScale();
  return (
    <StudyAreaTable<PathwayTrackRow, PathwayDatasetGroup>
      page={reportPage(pathway)}
      groups={groups}
      keys={PATHWAY_KEYS}
      kind="pathway"
      verdictWord="Enriched"
      directionWords={{ down: 'down', up: 'up' }}
      phrase={enrichmentPhrase}
      effectCell={({ group: { dataset, contrast }, track }, phrase) => (
        <PathwayEffectPreview pathway={pathway} dataset={dataset} track={track} contrast={contrast}>
          {phrase}
          <span className="report-de-fc">
            NES {fmtSigned(track.NES, 2)}
            {track.tier === 'nominal' ? ` · p ${fmtP(track.pval)}` : track.tier === 'none' ? ` · p ${fmtP(track.pval)} · n.s.` : ''}
          </span>
        </PathwayEffectPreview>
      )}
      openLink={({ group: { dataset, contrast }, track }) => (
        // The row's own comparison, with this pathway already searched for.
        <a href={routeHref({
          view: 'explorer', datasetId: dataset.id, trackId: track.trackId, tab: 'pathway',
          analysis: openingAnalysis({ contrastId: contrast?.id ?? null, genes: [], pathway, chartScale }),
        })}
          title={`Open ${dataset.name}, ${track.label || track.trackId}, in the pathway explorer`}>
          Open →
        </a>
      )}
      help={({ significant, up, down, nominal, areasSignificant }) => (
        <>
          <p>
            Each score is the pathway in the <b>first group</b> of the comparison (in bold), relative to the
            second: a positive NES means its genes rank toward higher expression in the first group.
          </p>
          <p>
            {significant > 0 ? (
              <>
                {significant} {significant === 1 ? 'track passes' : 'tracks pass'} FDR &lt; {DEFAULT_FDR_CUTOFF}
                {' '}({up} up, {down} down), in {areasSignificant} research {areasSignificant === 1 ? 'area' : 'areas'}.
              </>
            ) : <>No track passes FDR &lt; {DEFAULT_FDR_CUTOFF}.</>}
            {nominal > 0 && <> {nominal} more {nominal === 1 ? 'track reaches' : 'tracks reach'} p &lt; {NOMINAL_P_CUTOFF} only.</>}
          </p>
        </>
      )}
      notMeasured={(
        <>
          {narrowed
            ? <>No enrichment found for “{title}” in the selected studies. Widen the study filters above; the pathway may also</>
            : <>No enrichment found for “{title}” in any of the {groups.length} studies with pathway results. The pathway may</>}
          {' '}fall outside the gene-set size limits in every track.
        </>
      )}
      failedDetail={<>The pathway may be enriched there.</>}
      missingIn={(where) => <>No enrichment found for “{title}” in {where}.</>}
      axisNote={(bound, cutNote) => (
        <>
          Bars share one ±{bound} NES axis.{cutNote} Select a score to preview its running enrichment. Each score
          belongs to its own study and comparison; the table does not pool them.
        </>
      )}
      onRetry={onRetry}
    />
  );
}

interface PathwayReportProps {
  /** The pathway to report on. */
  pathway: string;
  /**
   * The pathway report's study selection and its setter, held by the router
   * above the report's term-keyed error boundary so searches and retries keep
   * it; the router also writes it into the analysis URL.
   */
  selection: StudySelection;
  onSelectionChange: Dispatch<SetStateAction<StudySelection>>;
  headerRight?: ReactNode;
  onHome: () => void;
  /** Typed text submitted in the header's search box: opens the results page. */
  onSearch: (query: string) => void;
  /** Open a pathway picked in the search box. */
  onSearchPathway: (pathway: string) => void;
  /** Open a gene picked in the search box. */
  onOpenGene?: (symbol: string) => void;
}

/** Query the selected pathway-capable studies; an empty selection asks for nothing. */
async function queryPathway({ term, datasets }: StudyQuery, options: { onProgress: (loaded: number, total: number) => void }) {
  if (datasets.length === 0) return { pathway: term, total: 0, loaded: 0, groups: [] };
  return queryPathwayAcrossDatasets(term, { ...options, datasets });
}

export function PathwayReport({
  pathway, selection: value, onSelectionChange, headerRight, onHome, onSearch, onSearchPathway, onOpenGene,
}: PathwayReportProps) {
  // The readable title and its collection, as the search results name the pathway.
  const described = useMemo(() => describePathway(pathway), [pathway]);
  const title = described.title || pathway;
  const selection = useStudySelection({ kind: 'pathway', term: pathway, value, onChange: onSelectionChange });
  const { selectedDatasets, awaitingCounts, visibleGroups: selectGroups } = selection;
  // The empty state's way back, offered only when it would change something.
  const narrowed = !selection.isDefault;
  const studyReset = useStudyReset(selection);
  const { result, loading, progress, bytes, error, stale, retry } = useReportQuery(
    selection.query, queryPathway, 'Could not load cross-dataset pathway data.',
  );
  const visibleGroups = useMemo(() => (result ? selectGroups(result.groups) : []), [result, selectGroups]);

  return (
    <PageShell
      onHome={onHome}
      headerRight={headerRight}
      fill
      breadcrumbs={[
        { label: 'Pathway page' },
        { label: pathway, current: true, maxWidth: 360 },
      ]}
      mainStyle={{ overflowY: 'auto' }}
    >
      <div className="report-main">
        {/* Pathway header + search, laid out as the gene page's. */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', marginBottom: 20 }}>
          <div style={{ minWidth: 0 }}>
            {/* The readable title leads, with its collection; the stored id sits under it in mono, as on the results page. */}
            <div className="report-pathway-title">
              <h1>{title}</h1>
              {described.dbLabel && <DbBadge db={described.db} label={described.dbLabel} />}
            </div>
            <div className="report-pathway-id">{pathway}</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>How it is enriched across studies with pathway results</div>
          </div>
          {/* The same box as the hub, the results page and the gene page. It
              shows the pathway the page is on and selects it on focus, so typing replaces it. */}
          <div className="report-search">
            <UnifiedSearchBox variant="report" initialQuery={title} onSearch={onSearch} onPickGene={onOpenGene}
              onPickPathway={(id) => { if (id !== pathway) onSearchPathway(id); }} />
          </div>
        </div>

        {/* How it changes. The study filters sit with the table they narrow. */}
        <section className="portal-card report-de-card" data-section="enrichment" aria-labelledby="report-enrichment-title">
          <h2 id="report-enrichment-title" className="portal-card-title">Enrichment across studies</h2>
          <StudySelectionPanel page={reportPage(pathway)} selection={selection} reset={studyReset} />

          {/* A newer query over results already on screen keeps them, dimmed,
              rather than wiping the table to a spinner on every filter tick. */}
          {stale && result && !awaitingCounts && visibleGroups.length > 0 ? (
            <ReportResults stale result={result}>
              <PathwayStudyTable pathway={pathway} title={title} groups={visibleGroups} narrowed={narrowed} onRetry={retry} />
            </ReportResults>
          ) : loading || awaitingCounts ? (
            <ReportLoading
              label={awaitingCounts ? 'Loading sample counts…' : `Loading ${title} across ${progress.total || 'selected'} tracks…`}
              progress={progress}
              bytes={bytes}
              unit="tracks"
              hint="The first search may take longer while studies load."
            />
          ) : error ? (
            <LoadFailed variant="block" what="pathway data" onRetry={retry} />
          ) : result ? (
            visibleGroups.length === 0 ? (
              <EmptyState
                title={selectedDatasets.length === 0 ? 'No studies selected.' : 'No results for this selection.'}
                hint="Change the study filters above, or choose All studies."
                action={narrowed ? <button type="button" className="btn" onClick={studyReset.run}>Reset study selection</button> : undefined}
              />
            ) : (
              <ReportResults stale={false} result={result}>
                <PathwayStudyTable pathway={pathway} title={title} groups={visibleGroups} narrowed={narrowed} onRetry={retry} />
              </ReportResults>
            )
          ) : null}

          <details className="report-methods">
            <summary className="disclosure-summary"><FoldCaret className="report-de-chevron" />About enrichment scores</summary>
            <p>NES is the fgsea normalized enrichment score. Within each track, genes are ranked by
              signed quasi-likelihood F from edgeR or moderated t from limma. Enrichment is computed
              against the MSigDB collections for each track. Each score belongs to its own study and comparison.</p>
            <p>Previews use the available leading-edge genes to approximate the running enrichment score.
              Open a population for the full pathway explorer. Info opens its study record in the dataset library.</p>
          </details>
        </section>
      </div>
    </PageShell>
  );
}
