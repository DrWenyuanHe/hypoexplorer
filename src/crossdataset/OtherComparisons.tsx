// The gene page's other comparisons: for each selected study that declares
// more than one, the gene under every comparison beyond the default one the
// table above reads. One fold per study; its summary says how many comparisons
// it holds and, once their rows are in, how many tracks pass FDR.
//
// The rows come from the query index when it carries them (read once for the
// page), else from the study's own bundles when the reader opens its fold
// (see data/geneContrasts). They are listed, never counted in the table's
// verdict: a study's headline comparison is the one it is counted by.

import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { geneContrastsFromBundles, geneContrastsViaIndex, otherContrasts, type ContrastRows } from '../data/geneContrasts';
import { directionTextColor } from '../statistics/direction';
import { TierLabel } from '../statistics/TierLabel';
import { QTerm } from '../statistics/ListingModeToggle';
import { LOW_POWER_EXPLANATION } from '../utils/qcFlags';
import { fmtFDR, fmtSigned } from '../utils/format';
import { LoadFailed } from '../common/LoadFailed';
import type { Dataset, DatasetGroup, ResolvedContrast, TrackRow } from '../types';

type StudyRows =
  | { state: 'loading' }
  | { state: 'failed' }
  | { state: 'ready'; rows: ContrastRows[] };

export interface OtherComparisonsProps {
  gene: string;
  groups: readonly DatasetGroup[];
  /** The change in words, as the table above says it. */
  phrase: (track: TrackRow, contrast: ResolvedContrast | null) => string;
  /** A row's "Open →" into the explorer, at its comparison with the gene selected. */
  openLink?: (dataset: Dataset, contrast: ResolvedContrast, track: TrackRow) => ReactNode;
}

/** The comparison, first group in bold, as the table above writes it. */
function Comparison({ contrast }: { contrast: ResolvedContrast }) {
  return <><b className="report-de-first">{contrast.caseGroup.label}</b> vs {contrast.baseline.label}</>;
}

export function OtherComparisons({ gene, groups, phrase, openLink }: OtherComparisonsProps) {
  const studies = useMemo(
    () => groups.filter((g) => !g.error && g.tracks.length > 0 && otherContrasts(g.dataset).length > 0),
    [groups],
  );
  // The index's answer for every study it covers: undefined while it is being
  // read, null when it has none (every study then loads on request).
  const [indexed, setIndexed] = useState<Map<string, ContrastRows[]> | null | undefined>(undefined);
  const [loaded, setLoaded] = useState<Record<string, StudyRows>>({});
  useEffect(() => {
    let live = true;
    setIndexed(undefined);
    setLoaded({});
    if (studies.length === 0) return undefined;
    geneContrastsViaIndex(gene, studies)
      .catch(() => null)
      .then((answer) => { if (live) setIndexed(answer); });
    return () => { live = false; };
  }, [gene, studies]);

  if (studies.length === 0) return null;

  const rowsOf = (id: string): StudyRows | undefined => {
    const fromIndex = indexed?.get(id);
    return fromIndex ? { state: 'ready', rows: fromIndex } : loaded[id];
  };
  const load = (group: DatasetGroup) => {
    const id = group.dataset.id;
    if (indexed === undefined || rowsOf(id)?.state === 'ready' || rowsOf(id)?.state === 'loading') return;
    setLoaded((s) => ({ ...s, [id]: { state: 'loading' } }));
    geneContrastsFromBundles(gene, group)
      .then((rows) => setLoaded((s) => ({ ...s, [id]: { state: 'ready', rows } })))
      .catch(() => setLoaded((s) => ({ ...s, [id]: { state: 'failed' } })));
  };

  return (
    <div className="report-contrasts">
      <h3 className="report-contrasts-title">Other comparisons in these studies</h3>
      <p className="portal-note">
        {studies.length === 1 ? 'One selected study makes' : `${studies.length} selected studies make`} more than one
        comparison. The table above reads each study&apos;s default comparison; these are the rest, listed here and
        not counted above.
      </p>
      {studies.map((group) => {
        const { dataset } = group;
        const count = otherContrasts(dataset).length;
        const rows = rowsOf(dataset.id);
        const ready = rows?.state === 'ready' ? rows.rows : null;
        const significant = ready?.reduce((n, c) => n + c.tracks.filter((t) => t.significant).length, 0);
        return (
          <details key={dataset.id} className="report-contrasts-study"
            onToggle={(e) => { if ((e.currentTarget as HTMLDetailsElement).open) load(group); }}>
            <summary>
              {/* The caret the area headers above draw, turning the same way. */}
              <svg className="report-de-chevron motion-chevron motion-chevron--side" aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
              <span className="report-contrasts-head">
                <span className="report-contrasts-name">{dataset.name}</span>
                <span className="report-contrasts-count">
                  {count} more {count === 1 ? 'comparison' : 'comparisons'}
                  {significant !== undefined && <> · {significant > 0 ? <><b>{significant}</b> significant</> : 'none significant'}</>}
                </span>
                <span className="report-de-source">
                  <i>{dataset.organism}</i> · {dataset.preparation}
                  {dataset.geo && <> · <span className="report-de-acc">{dataset.geo}</span></>}
                </span>
              </span>
            </summary>
            {indexed === undefined || rows?.state === 'loading' ? (
              <p className="portal-note">Loading {gene} under {dataset.name}&apos;s other comparisons…</p>
            ) : rows?.state === 'failed' ? (
              <p className="portal-note">
                <LoadFailed what={<>{dataset.name}&apos;s other comparisons</>} onRetry={() => {
                  setLoaded((s) => { const next = { ...s }; delete next[dataset.id]; return next; });
                  load(group);
                }} />
              </p>
            ) : ready ? (
              <ContrastTable gene={gene} dataset={dataset} rows={ready} phrase={phrase} openLink={openLink} />
            ) : null}
          </details>
        );
      })}
    </div>
  );
}

function ContrastTable({ gene, dataset, rows, phrase, openLink }: {
  gene: string;
  dataset: Dataset;
  rows: ContrastRows[];
  phrase: OtherComparisonsProps['phrase'];
  openLink: OtherComparisonsProps['openLink'];
}) {
  const listed = rows.flatMap(({ contrast, tracks }) => tracks.map((track) => ({ contrast, track })));
  if (listed.length === 0) {
    return <p className="portal-note">{gene} is not measured under {dataset.name}&apos;s other comparisons.</p>;
  }
  const missing = rows.filter((r) => r.tracks.length === 0);
  return (
    <div className="portal-table-wrap">
      <table className="report-de-table report-contrasts-table">
        <colgroup>
          <col className="report-de-col-comparison" />
          <col />
          <col className="report-de-col-effect" />
          <col className="report-de-col-q" />
          <col className="report-contrasts-col-open" />
        </colgroup>
        <thead className="portal-sr">
          <tr>
            <th scope="col">Comparison</th>
            <th scope="col">Population</th>
            <th scope="col">Change</th>
            <th scope="col">FDR and call</th>
            <th scope="col">Open in the explorer</th>
          </tr>
        </thead>
        <tbody>
          {listed.map(({ contrast, track }) => {
            const color = directionTextColor(track.direction, track.tier);
            return (
              <tr key={`${contrast.id}:${track.trackId}`} data-significant={track.significant || undefined} data-tier={track.tier}>
                <td className="report-de-comparison"><Comparison contrast={contrast} /></td>
                <td className="report-de-study">
                  <span className="report-de-population">{track.label || track.trackId}</span>
                  {track.lowPower && <span className="portal-lowpower" title={LOW_POWER_EXPLANATION}>low power</span>}
                  {track.storedAs && <span className="report-de-stored">as {track.storedAs}</span>}
                </td>
                <td className="report-de-effect">
                  <span className="report-de-phrase" style={{ color }}>{phrase(track, contrast)}</span>
                  <span className="report-de-fc"> log₂FC {fmtSigned(track.logFC, 2)}</span>
                </td>
                <td className="report-de-q num mono">
                  <span className="report-de-qlabel"><QTerm focusable={false}>FDR</QTerm></span> {fmtFDR(track.fdr)}
                  {track.tier !== 'none' && <TierLabel tier={track.tier} className="report-de-tier" />}
                </td>
                <td className="report-de-actions">{openLink?.(dataset, contrast, track)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {missing.length > 0 && (
        <p className="portal-note">
          Not measured under {missing.map((r) => r.contrast.label).join(', ')}.
        </p>
      )}
    </div>
  );
}
