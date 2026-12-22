// The gene page's other comparisons: for each selected study that declares
// more than one, the gene under every comparison beyond the default one the
// table above reads. One fold per study; its summary says how many comparisons
// it holds and, once their rows are in, how many tracks pass FDR.
//
// The rows come from the query index when it carries them (read once for the
// page), else from the study's own bundles when the reader opens its fold
// (see data/geneContrasts), or once the index turns out not to answer for a
// fold that is open already. They are listed, never counted in the table's
// verdict: a study's headline comparison is the one it is counted by.

import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { geneContrastsFromBundles, geneContrastsViaIndex, otherContrasts, type ContrastRows } from '../data/geneContrasts';
import { directionTextColor } from '../statistics/direction';
import { TierLabel } from '../statistics/TierLabel';
import { QTerm } from '../statistics/ListingModeToggle';
import { LOW_POWER_EXPLANATION } from '../utils/qcFlags';
import { fmtFDR, fmtSigned } from '../utils/format';
import { useEntryMemory } from '../common/entryMemory';
import { LoadFailed } from '../common/LoadFailed';
import { FoldCaret } from '../common/FoldCaret';
import type { Dataset, DatasetGroup, ResolvedContrast, TrackRow } from '../types';

type StudyRows =
  | { state: 'loading' }
  | { state: 'failed' }
  | { state: 'ready'; rows: ContrastRows[] };

export interface OtherComparisonsProps {
  /** The page the list is on ("gene:POMC"): the history entry remembers its open folds. */
  page: string;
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

/** A study's fold in the entry's memory. */
const studyKey = (id: string) => `study:${id}`;

export function OtherComparisons({ page, gene, groups, phrase, openLink }: OtherComparisonsProps) {
  const studies = useMemo(
    () => groups.filter((g) => !g.error && g.tracks.length > 0 && otherContrasts(g.dataset).length > 0),
    [groups],
  );
  // The index's answer for every study it covers: undefined while it is being
  // read, null when it has none (every study then loads on request).
  const [indexed, setIndexed] = useState<Map<string, ContrastRows[]> | null | undefined>(undefined);
  const [loaded, setLoaded] = useState<Record<string, StudyRows>>({});
  const [opened, setOpened] = useEntryMemory(page);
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

  const rowsOf = (id: string): StudyRows | undefined => {
    const fromIndex = indexed?.get(id);
    return fromIndex ? { state: 'ready', rows: fromIndex } : loaded[id];
  };
  // An open study the index does not answer for loads its rows from its own
  // files, whether it was opened before the index settled, after it, or was
  // found open on Back. A closed one downloads nothing.
  useEffect(() => {
    if (indexed === undefined) return;
    for (const group of studies) {
      const { id } = group.dataset;
      if (!opened[studyKey(id)] || indexed?.has(id) || loaded[id]) continue;
      setLoaded((s) => ({ ...s, [id]: { state: 'loading' } }));
      geneContrastsFromBundles(gene, group)
        .then((rows) => setLoaded((s) => ({ ...s, [id]: { state: 'ready', rows } })))
        .catch(() => setLoaded((s) => ({ ...s, [id]: { state: 'failed' } })));
    }
  }, [gene, studies, indexed, opened, loaded]);
  /** Forgets a failed load, so the study, being open, loads again. */
  const retry = (id: string) => setLoaded(({ [id]: _failed, ...rest }) => rest);

  if (studies.length === 0) return null;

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
          <details key={dataset.id} className="report-contrasts-study" open={opened[studyKey(dataset.id)] ?? false}
            onToggle={(e) => {
              const { open } = e.currentTarget;
              setOpened(studyKey(dataset.id), open);
              if (open && rows?.state === 'failed') retry(dataset.id);
            }}>
            <summary>
              <FoldCaret className="report-de-chevron" />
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
            {/* Without rows yet, an open study is waiting for the index or for its own files. */}
            {!rows || rows.state === 'loading' ? (
              <p className="portal-note">Loading {gene} under {dataset.name}&apos;s other comparisons…</p>
            ) : rows.state === 'failed' ? (
              <p className="portal-note">
                <LoadFailed what={<>{dataset.name}&apos;s other comparisons</>} onRetry={() => retry(dataset.id)} />
              </p>
            ) : (
              <ContrastTable gene={gene} dataset={dataset} rows={rows.rows} phrase={phrase} openLink={openLink} />
            )}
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
