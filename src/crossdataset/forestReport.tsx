// Shared primitives for the cross-dataset report pages (the gene page and the
// pathway page): the filter chip, a fold's caret and the report-query
// lifecycle. Their shared cross-study table is ./StudyAreaTable. Which studies
// a report covers is study selection's (studySelection.ts), not this file's.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { restartAnimation } from '../common/motion';
import { ProgressBar } from '../common/ProgressBar';
import { Spinner } from '../common/Spinner';
import { useBundleBytes } from '../data/useBundleProgress';
import { FONT_MONO } from '../styles/constants';
import { fmtBytes } from '../utils/format';

// A pill that toggles whether one category is shown in a cross-dataset view.
// `count` is optional because the Gene Explorer's physiological-signal presets
// wear the same pill without one — a preset is a saved query, not a bucket, so
// there is no honest number to put after its name.
export function FilterChip({ label, count, active, onClick, title }: { label: string; count?: number; active: boolean; onClick: () => void; title?: string }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active} title={title} style={{
      display: 'inline-flex', alignItems: 'center', gap: 6, padding: '5px 11px', borderRadius: 999,
      fontSize: 12, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer',
      border: `1px solid ${active ? 'var(--accent)' : 'var(--border-dark)'}`,
      background: active ? 'color-mix(in srgb, var(--accent) 12%, transparent)' : 'var(--bg-panel)',
      color: active ? 'var(--accent)' : 'var(--text-muted)',
    }}>
      {label}
      {count != null && <span style={{ fontFamily: FONT_MONO, fontSize: 10, opacity: 0.8 }}>{count}</span>}
    </button>
  );
}

export interface ReportQueryState<TResult> {
  result: TResult | null;
  loading: boolean;
  progress: { loaded: number; total: number };
  /**
   * Bytes downloaded since this query started.
   *
   * The unit the FILE count cannot express: a query that resolves from the
   * index moves 2 files and a few hundred KB, while the full-download fallback
   * moves a hundred bundles and a few hundred MB, and "3 / 100 tracks" reads
   * identically in both. Reset per query — see useBundleBytes.
   */
  bytes: number;
  error: string | null;
  /**
   * True while a new query runs over the previous one's result, which stays in
   * `result` so the report can keep it on screen (dimmed) instead of collapsing
   * to a spinner on every study-filter tick.
   */
  stale: boolean;
  /** Run the same query again (after a failed load). */
  retry: () => void;
}

// The report-query lifecycle both reports share: reset when the request
// changes, track per-track progress, and suppress every state update after
// cleanup so a superseded query can't clobber the current one. The request is a
// typed value whose IDENTITY is the query (study selection keeps it stable while
// the term and selected studies are unchanged); null is idle.
export function useReportQuery<TRequest, TResult>(
  request: TRequest | null,
  load: (request: TRequest, options: { onProgress: (loaded: number, total: number) => void }) => Promise<TResult>,
  errorMessage: string,
): ReportQueryState<TResult> {
  const [result, setResult] = useState<TResult | null>(null);
  // A null request is IDLE, not loading. A report still waiting on its study
  // selection (sample counts not yet loaded) mounts with one, and starting at
  // `true` would show a spinner for a query that has not been issued.
  const [loading, setLoading] = useState(request !== null);
  const [progress, setProgress] = useState({ loaded: 0, total: 0 });
  const [error, setError] = useState<string | null>(null);
  const bytes = useBundleBytes(loading);
  // Bumped by `retry`: the same request, issued again.
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `load` and `errorMessage` are stable per call site; the query re-runs on `request` (or a retry's `attempt`) alone.
  useEffect(() => {
    // Clearing the request has to clear the RESULT too. Bailing out early while
    // leaving the previous query's result in place would render the old gene's
    // forest under an empty heading — invisible while every report was remounted
    // per query, and a real bug the moment one can be cleared in place.
    if (request === null) {
      setResult(null); setError(null); setProgress({ loaded: 0, total: 0 }); setLoading(false);
      return;
    }
    let cancelled = false;
    // The previous result stays until this one lands: the reports keep it on
    // screen, dimmed, so a study-filter tick never wipes the page to a spinner.
    // Each report is remounted per term, so it is always the same gene's or
    // pathway's result, and the report filters it to the new selection at once.
    setLoading(true); setError(null); setProgress({ loaded: 0, total: 0 });
    load(request, {
      onProgress: (loaded, total) => { if (!cancelled) setProgress({ loaded, total }); },
    })
      .then((r) => { if (!cancelled) { setResult(r); setLoading(false); } })
      .catch(() => { if (!cancelled) { setResult(null); setError(errorMessage); setLoading(false); } });
    return () => { cancelled = true; };
  }, [request, attempt]);

  return { result, loading, progress, bytes, error, stale: loading && result !== null, retry };
}

/**
 * The results a report shows while a newer query runs: still readable, dimmed
 * after the first beat (so a fast or cached query never flickers), and faded in
 * again when the new result replaces them. The fade replays on the wrapper
 * instead of remounting it, so folded areas and "Show all" keep their state.
 */
export function ReportResults({ stale, result, children }: { stale: boolean; result: unknown; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: replays on a new result only
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    restartAnimation(ref.current, 'motion-fade');
  }, [result]);
  return (
    // The dim (outer) and the fade (inner) sit on different boxes, so the
    // opacity transition and the fade animation never fight over one element.
    <div className="report-results" data-stale={stale || undefined} aria-busy={stale || undefined}>
      {stale && <span className="visually-hidden" role="status">Updating the results for the new selection…</span>}
      <div ref={ref} className="motion-fade">{children}</div>
    </div>
  );
}

/**
 * The wait a cross-dataset report shows while it queries. One component for all
 * three reports, which previously spelled the same spinner + "N / M" line three
 * times — and would now have to spell the bar and the byte readout three times
 * too.
 *
 * The bar is determinate on FILES, not bytes: the total byte size of a query is
 * unknowable up front (the index path fetches one shard; the fallback fetches
 * every track bundle of every dataset), whereas the file count is planned before
 * the first request. Bytes ride alongside as the magnitude the file count hides.
 */
export function ReportLoading(
  { label, progress, bytes, unit, hint }: {
    label: string;
    progress: { loaded: number; total: number };
    bytes: number;
    /** What the counted items are — 'tracks' or 'datasets'. */
    unit: string;
    hint?: string;
  },
) {
  const { loaded, total } = progress;
  return (
    // Held back for the first beat, so a cached or index-fast query never flashes it.
    <div className="motion-delayed" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, padding: '64px 0', color: 'var(--text-muted)' }}>
      <Spinner size={22} label={label} />
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, width: 260 }}>
        <ProgressBar label={label} value={total > 0 ? loaded / total : null} />
        <div style={{ fontFamily: FONT_MONO, fontSize: 12 }}>
          {total > 0 ? `${loaded} / ${total} ${unit}` : `Planning ${unit}…`}
          {bytes > 0 && ` · ${fmtBytes(bytes)}`}
        </div>
      </div>
      {hint && <div style={{ fontSize: 11, maxWidth: 420, textAlign: 'center' }}>{hint}</div>}
    </div>
  );
}
