// The expression survey's load lifecycle. `useSurveyLoad` owns the value
// requests for a survey: the shared concurrency queue, per-source errors and a
// per-source retry. `useSourceLists` loads the lists those sources come from.
// `useKeyedLoad` is the one cancelled-flag lifecycle for the survey's other
// requests (validation reports, sample metadata), each with its own retry, so
// retrying one request never re-fetches another.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadExpressionGenes, loadExternalValidation, loadFamilySources } from './expressionData';
import { EXTERNAL_PROVIDERS } from './externalReferenceFormat';
import type { ExternalProvider, ExternalValidation } from './externalReferenceFormat';
import type { ExpressionGeneResult, ExpressionSource } from './expressionTypes';
import { SOURCE_FAMILIES } from './sourceJson';
import type { SourceFamily } from './sourceJson';

function message(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

/**
 * A concurrency-limited queue. Work whose `cancelled()` is true when its turn
 * comes resolves null without running; work already running finishes, so shared
 * in-flight loads still warm the loaders' caches for later queries.
 */
export function createSourceQueue(limit: number) {
  const waiting: Array<() => Promise<void>> = [];
  let active = 0;
  function drain() {
    while (active < limit && waiting.length) {
      const task = waiting.shift()!;
      active++;
      void task().finally(() => { active--; drain(); });
    }
  }
  return <T,>(work: () => Promise<T>, cancelled: () => boolean): Promise<T | null> =>
    new Promise((resolve, reject) => {
      waiting.push(async () => {
        if (cancelled()) { resolve(null); return; }
        try { resolve(await work()); } catch (error) { reject(error); }
      });
      drain();
    });
}

export interface KeyedLoad<T> {
  /** The last loaded value; kept while a later key or retry loads, and after a failure. */
  value: T | undefined;
  error: string;
  loading: boolean;
  retry: () => void;
}

/**
 * Loads when `key` changes to anything but the last successfully loaded key, and
 * when `retry` is called. A null key loads nothing and keeps the last value, so
 * a view can name its key only while it needs the data: returning to the loaded
 * key does not reload it, while a key that failed loads again when it returns.
 * A late result of a superseded key is dropped.
 */
export function useKeyedLoad<T>(key: string | null, load: () => Promise<T>, failure: string): KeyedLoad<T> {
  const [state, setState] = useState<{ value: T | undefined; error: string; loading: boolean }>({
    value: undefined,
    error: '',
    loading: key !== null,
  });
  const [attempt, setAttempt] = useState(0);
  const latest = useRef({ load, failure });
  latest.current = { load, failure };
  const loaded = useRef<{ key: string; attempt: number } | null>(null);
  useEffect(() => {
    if (key === null || (loaded.current?.key === key && loaded.current.attempt === attempt)) return;
    let cancelled = false;
    setState((current) => ({ ...current, error: '', loading: true }));
    latest.current.load().then(
      (value) => {
        if (cancelled) return;
        loaded.current = { key, attempt };
        setState({ value, error: '', loading: false });
      },
      (error: unknown) => {
        if (!cancelled) setState((current) => ({ ...current, error: message(error, latest.current.failure), loading: false }));
      },
    );
    return () => { cancelled = true; };
  }, [key, attempt]);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return { ...state, retry };
}

type ExternalReports = Partial<Record<ExternalProvider, ExternalValidation | string>>;

/**
 * Each reference atlas's validation report (or its error text), requested while
 * `active`. Reports arrive per provider; a loaded report is not requested again,
 * a failed one is re-requested when `active` returns or on `retry`.
 */
export function useExternalValidation(active: boolean): { reports: ExternalReports; retry: () => void } {
  const [reports, setReports] = useState<ExternalReports>({});
  const [attempt, setAttempt] = useState(0);
  const current = useRef(reports);
  current.current = reports;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` is the retry token; loaded reports are read through a ref.
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    for (const provider of EXTERNAL_PROVIDERS) {
      if (typeof current.current[provider] === 'object') continue;
      loadExternalValidation(provider).then(
        (report) => { if (!cancelled) setReports((previous) => ({ ...previous, [provider]: report })); },
        (error: unknown) => {
          if (!cancelled)
            setReports((previous) => ({ ...previous, [provider]: message(error, 'Validation report could not be loaded.') }));
        },
      );
    }
    return () => { cancelled = true; };
  }, [active, attempt]);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return { reports, retry };
}

export interface SourceLists {
  /** The source records of each family whose list is in. */
  lists: Partial<Record<SourceFamily, ExpressionSource[]>>;
  /** Each family whose list could not be read, with the kind of failure. */
  failures: Partial<Record<SourceFamily, FailureKind>>;
  /** The families still being asked. */
  pending: ReadonlySet<SourceFamily>;
  /** Re-requests the lists that failed; the others keep theirs. */
  retry: () => void;
}

/** Every family's source list, each requested, reported and retried on its own. */
export function useSourceLists(): SourceLists {
  const [answers, setAnswers] = useState<Partial<Record<SourceFamily, ExpressionSource[] | FailureKind>>>({});
  const [attempt, setAttempt] = useState(0);
  const current = useRef(answers);
  current.current = answers;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` is the retry token; the lists in hand are read through a ref.
  useEffect(() => {
    let cancelled = false;
    for (const family of SOURCE_FAMILIES) {
      if (Array.isArray(current.current[family])) continue;
      const answer = (value: ExpressionSource[] | FailureKind) => {
        if (!cancelled) setAnswers((previous) => ({ ...previous, [family]: value }));
      };
      loadFamilySources(family).then(answer, (error: unknown) => answer(failureKind(error)));
    }
    return () => { cancelled = true; };
  }, [attempt]);
  const retry = useCallback(() => {
    // A list asked for again is pending, not failed.
    setAnswers((previous) => Object.fromEntries(Object.entries(previous).filter(([, value]) => Array.isArray(value))));
    setAttempt((value) => value + 1);
  }, []);
  return useMemo(() => {
    const lists: SourceLists['lists'] = {};
    const failures: SourceLists['failures'] = {};
    for (const family of SOURCE_FAMILIES) {
      const value = answers[family];
      if (Array.isArray(value)) lists[family] = value;
      else if (value) failures[family] = value;
    }
    return { lists, failures, pending: new Set(SOURCE_FAMILIES.filter((family) => !answers[family])), retry };
  }, [answers, retry]);
}

/** Why a load failed, as far as the reader needs to know: the file never came, or what came was not usable. */
export type FailureKind = 'network' | 'data';

/**
 * A failed request's kind. A `fetch` that never completes rejects with a
 * TypeError, the loaders name an HTTP status in their message, and a data
 * bundle whose file did not come says "Failed to load …" (loadRequiredBundle in
 * src/data/bundleSource.ts); anything else is the app refusing what arrived (a
 * hash, a count or a schema check).
 */
export function failureKind(error: unknown): FailureKind {
  if (error instanceof TypeError) return 'network';
  const text = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return /\(\d{3}\)|\bHTTP \d{3}\b|\bstatus \d{3}\b|failed to (?:fetch|load)|network/i.test(text) ? 'network' : 'data';
}

/** The one sentence a reader is given for a failed load; the thrown text stays out of the page. */
export function failureReason(kind: FailureKind, subject = 'this source'): string {
  return kind === 'network'
    ? 'The file did not arrive.'
    : `The stored values for ${subject} did not pass the app's consistency check.`;
}

type SourceEntry = { results: ExpressionGeneResult[]; error: string | null; failure: FailureKind | null };
type Run = {
  /** The genes this run loads; a selection change keeps the run. */
  key: string;
  cancelled: boolean;
  /** Sources asked for and not yet answered. */
  inflight: Set<string>;
  /** Sources that have an entry. */
  settled: Set<string>;
  /** Sources whose entry is a failure. */
  failed: Set<string>;
};

export interface SurveyLoad {
  /** True until every selected source has settled. */
  loading: boolean;
  /**
   * Results in selection order. While loading, only what the reader already
   * had for these genes: the sources that had settled before the selection
   * grew. Nothing arrives piecemeal, and removing a source loads nothing.
   */
  results: ExpressionGeneResult[];
  /** Error text by source id, for the sources `results` covers. */
  errors: Record<string, string>;
  /** Each failed source's kind of failure, by source id. */
  failures: Record<string, FailureKind>;
  /** The sources `results` and `errors` cover: every selected source once loaded, fewer while loading. */
  settled: ReadonlySet<string>;
  /** Re-requests one failed source's values; other sources keep theirs. */
  retry: (sourceId: string) => void;
  /**
   * Failed sources being re-requested. Their error stays listed meanwhile and
   * the survey stays loaded: a retry never takes the other panels away.
   */
  retrying: ReadonlySet<string>;
}

const NONE: ReadonlySet<string> = new Set();

const QUEUE_LIMIT = 4;

async function loadSource(source: ExpressionSource, genes: string[]): Promise<SourceEntry> {
  try {
    return { results: await loadExpressionGenes(source, genes), error: null, failure: null };
  } catch (error: unknown) {
    return { results: [], error: message(error, 'Expression values could not be loaded.'), failure: failureKind(error) };
  }
}

interface LoadState {
  /** The genes the entries belong to. */
  key: string;
  entries: Record<string, SourceEntry>;
  /** The sources whose entries were on show when the selection last settled. */
  shown: ReadonlySet<string>;
}

/**
 * Expression values for the selected sources and genes. Requests start when
 * `enabled` and at least one gene is given. New genes start afresh; a changed
 * selection of the same genes keeps every source it still holds and requests
 * only the ones it gained. Work queued for a superseded survey, or for a
 * source no longer selected, is skipped.
 */
export function useSurveyLoad({ enabled, sources, genes }: {
  enabled: boolean;
  sources: readonly ExpressionSource[];
  genes: readonly string[];
}): SurveyLoad {
  const genesKey = JSON.stringify(genes);
  const sourcesKey = JSON.stringify(sources.map((source) => source.id));
  const [queue] = useState(() => createSourceQueue(QUEUE_LIMIT));
  const [state, setState] = useState<LoadState>({ key: '', entries: {}, shown: NONE });
  const latest = useRef({ sources, genes });
  latest.current = { sources, genes };
  const run = useRef<Run | null>(null);
  const [retrying, setRetrying] = useState<ReadonlySet<string>>(NONE);
  const settled = useCallback((sourceId: string) => setRetrying((previous) => {
    if (!previous.has(sourceId)) return previous;
    const next = new Set(previous);
    next.delete(sourceId);
    return next;
  }), []);

  const request = useCallback((current: Run, source: ExpressionSource, genes: string[]) => {
    current.inflight.add(source.id);
    const selected = () => latest.current.sources.some((candidate) => candidate.id === source.id);
    // Skipped work gives the source up in the same step as the decision. Were
    // it given up only when the empty answer is read, a selection taking the
    // source back in between would find it still asked for and never ask again.
    const skipped = () => {
      if (!current.cancelled && selected()) return false;
      current.inflight.delete(source.id);
      return true;
    };
    void queue(() => loadSource(source, genes), skipped).then((entry) => {
      if (entry) current.inflight.delete(source.id);
      if (current.cancelled) return;
      settled(source.id);
      // A failure for a source that has left the selection is not kept: the
      // eviction at deselection ran before it existed, and keeping it would
      // stop the source being asked again when it returns.
      if (!entry || (entry.error && !selected())) return;
      current.settled.add(source.id);
      if (entry.error) current.failed.add(source.id);
      else current.failed.delete(source.id);
      setState((previous) => {
        if (previous.key !== current.key) return previous;
        const entries = { ...previous.entries, [source.id]: entry };
        // The selection has settled: everything it holds is now on show.
        const complete = latest.current.sources.every((candidate) => entries[candidate.id]);
        return { key: previous.key, entries, shown: complete ? new Set(Object.keys(entries)) : previous.shown };
      });
    });
  }, [queue, settled]);

  // One run per set of genes; only its cleanup cancels it.
  useEffect(() => {
    if (!enabled || latest.current.genes.length === 0) return;
    const current: Run = { key: genesKey, cancelled: false, inflight: new Set(), settled: new Set(), failed: new Set() };
    run.current = current;
    setState({ key: genesKey, entries: {}, shown: NONE });
    setRetrying(NONE);
    return () => { current.cancelled = true; };
  }, [genesKey, enabled]);

  // The selection within a run: ask for what it gained, keep what it still holds.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `sourcesKey` stands for the selection, which is read through `latest`.
  useEffect(() => {
    const current = run.current;
    if (!enabled || !current || current.cancelled || current.key !== genesKey) return;
    const selection = latest.current.sources;
    const ids = new Set(selection.map((source) => source.id));
    // A failed source that left the selection is asked again if it returns.
    const dropped = [...current.failed].filter((id) => !ids.has(id));
    for (const id of dropped) { current.failed.delete(id); current.settled.delete(id); }
    setState((previous) => {
      if (previous.key !== current.key) return previous;
      const entries = dropped.length
        ? Object.fromEntries(Object.entries(previous.entries).filter(([id]) => !dropped.includes(id)))
        : previous.entries;
      const complete = selection.every((source) => entries[source.id]);
      if (!dropped.length && !complete) return previous;
      return { key: previous.key, entries, shown: complete ? new Set(Object.keys(entries)) : previous.shown };
    });
    const genes = [...latest.current.genes];
    for (const source of selection) {
      if (current.settled.has(source.id) || current.inflight.has(source.id)) continue;
      request(current, source, genes);
    }
  }, [sourcesKey, genesKey, enabled, request]);

  const retry = useCallback((sourceId: string) => {
    const current = run.current;
    const source = latest.current.sources.find((candidate) => candidate.id === sourceId);
    if (!current || current.cancelled || !source || current.inflight.has(sourceId)) return;
    // The failed entry stays until the new answer replaces it, so the survey
    // is not "loading" again and every settled panel stays on screen.
    setRetrying((previous) => (previous.has(sourceId) ? previous : new Set(previous).add(sourceId)));
    request(current, source, [...latest.current.genes]);
  }, [request]);

  return useMemo(() => {
    const entries = state.key === genesKey ? state.entries : {};
    const loading = genes.length > 0 && sources.some((source) => !entries[source.id]);
    // While loading, only the sources already on show; once settled, all of them.
    const held = sources.filter((source) => entries[source.id] && (!loading || state.shown.has(source.id)));
    return {
      loading,
      results: held.flatMap((source) => entries[source.id].results),
      errors: Object.fromEntries(held.flatMap((source) => {
        const error = entries[source.id].error;
        return error ? [[source.id, error]] : [];
      })),
      failures: Object.fromEntries(held.flatMap((source) => {
        const failure = entries[source.id].failure;
        return failure ? [[source.id, failure]] : [];
      })),
      settled: new Set(held.map((source) => source.id)),
      retry,
      retrying,
    };
  }, [state, genesKey, genes, sources, retry, retrying]);
}
