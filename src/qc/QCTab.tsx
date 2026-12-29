import { useState, useMemo, useRef, useEffect, useLayoutEffect, useCallback } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { Modal } from '../common/Modal';
import { Spinner } from '../common/Spinner';
import { SwapLabel } from '../common/SwapLabel';
import { LoadFailed } from '../common/LoadFailed';
import { scrollToSection } from '../common/scrollToSection';
import { isLowPower, LOW_POWER_EXPLANATION } from '../utils/qcFlags';
import type { MetaStatus, QcStatus } from '../data/explorerStore';
import { useSelectionIndicator } from '../common/selectionIndicator';
import '../gene-explorer/volcanoToolbar.css';
import { DatasetQualityBadges } from '../common/QualityBadges';
import { getAuthorValidation } from '../data/authorValidation';
import { getActiveContrast } from '../data/contrasts';
import { PopWarningBadge } from '../common/PopWarningBadge';
import { SortableTable } from '../common/SortableTable';
import type { SortableColumn } from '../common/SortableTable';
import { BUNDLE_BASE } from '../data/bundleBase';
import { storedUrl } from '../data/bundleRevisions';
import {
  commonSamplePrefix, stripSamplePrefix, trackGroupSamples, trackSamplesKept, partitionGroupSamples,
} from '../utils/sampleIds';
import { FONT_MONO, FONT_SANS, btnStyle } from '../styles/constants';
import type { Dataset, DatasetMeta, QcGlobal, RawTrack, ResolvedContrast } from '../types';
import {
  compositionTables, deTable, fgseaTable, qcKpis, qcVocabulary, reportTable, runDetail, runTable, sizeTable,
  visibleQcSections,
} from './qcTables';
import { QC_VIEW_DEFAULT, qcViewStore } from './qcViewStore';
import './qcTab.css';
import type {
  QcCompositionRow, QcReportRow, QcRunRow, QcSizeRow,
} from './qcTables';

const SCROLL_SPY_SECTION_IDS = ['runs', 'sizes', 'de', 'fgsea', 'composition', 'reports'] as const;
/** Room a section keeps above it when scrolled to: the sticky section rail's height. */
const SECTION_SCROLL_MARGIN = 58;
const SECTION_STYLE: CSSProperties = { padding: '18px 24px', scrollMarginTop: SECTION_SCROLL_MARGIN };
/**
 * What scrolls the tab, and where its view begins in the window: the tab's own
 * pane on a wide screen, the page itself on a narrow one (qcTab.css).
 */
function scrollView(tab: HTMLElement): { scroller: Element; top: number } {
  return getComputedStyle(tab).overflowY === 'visible'
    ? { scroller: document.scrollingElement ?? document.documentElement, top: 0 }
    : { scroller: tab, top: tab.getBoundingClientRect().top };
}

/** The low-power sentence without its own label: the card is already titled "Low power". */
const LOW_POWER_DETAIL = LOW_POWER_EXPLANATION.replace(/^Low power: (.)/, (_, first: string) => first.toUpperCase());


function withRenderers<Row>(
  columns: SortableColumn<Row>[],
  renderers: Partial<Record<string, (row: Row) => ReactNode>>,
): SortableColumn<Row>[] {
  return columns.map((column) => {
    const render = renderers[column.key];
    return render ? { ...column, render } : column;
  });
}

function KPICard({ number, label, detail }: { number: ReactNode; label: ReactNode; detail: ReactNode }) {
  return (
    <dl style={{ background: 'var(--bg-panel)', border: '1px solid var(--border)', borderRadius: 4, padding: 14, margin: 0 }}>
      <dt style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.14em', color: 'var(--text-muted)', fontWeight: 600 }}>
        {label}
      </dt>
      <dd style={{ margin: 0, fontFamily: FONT_MONO, fontSize: 28, fontWeight: 700, color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums' }}>
        {number}
      </dd>
      <div style={{ height: 1, background: 'var(--border)', margin: '8px 0' }} />
      <dd style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)' }}>
        {detail}
      </dd>
    </dl>
  );
}

// One Sizes-row cell listing the track's replicate sample ids per arm. The ids
// live in the track bundle (groupSamples + samplesKept), which loads lazily — so
// a track the user hasn't opened renders an em-dash rather than forcing a fetch.
// A loaded track shows a kept-count toggle; expanding reveals the per-arm ids,
// with any QC-dropped ids struck through.
function SamplesCell({ track, groups, expanded, onToggle }: {
  track: RawTrack | undefined;
  groups: Array<{ key: string; label: string; color: string }>;
  expanded: boolean;
  onToggle: () => void;
}) {
  // The en dash of every other empty cell; the reason is in the words a screen
  // reader gets, and in the line above the table ("IDs are available for …
  // you have opened") for everyone else.
  if (!track) {
    return (
      <span style={{ color: 'var(--text-muted)' }}>
        <span aria-hidden="true">–</span><span className="visually-hidden">not loaded</span>
      </span>
    );
  }
  const groupSamples = trackGroupSamples(track);
  const samplesKept = trackSamplesKept(track);
  const parts = groups.map((g) => ({ ...g, ...partitionGroupSamples(groupSamples, samplesKept, g.key) }));
  const allIds = parts.flatMap((p) => [...p.kept, ...p.dropped]);
  if (allIds.length === 0) {
    return (
      <span style={{ color: 'var(--text-muted)' }}>
        <span aria-hidden="true">–</span><span className="visually-hidden">not available</span>
      </span>
    );
  }
  const prefix = commonSamplePrefix(allIds);
  const totalKept = parts.reduce((n, p) => n + p.kept.length, 0);
  const totalDropped = parts.reduce((n, p) => n + p.dropped.length, 0);
  const fmt = (ids: string[]) => ids.map((id) => stripSamplePrefix(id, prefix)).join(', ');

  return (
    <div>
      <button type="button" className="text-action"
        onClick={(e) => { e.stopPropagation(); onToggle(); }}
        // Only swallow the keys the button itself acts on (Enter/Space), so the
        // toggle doesn't also trigger the row's jump-to-population handler; other
        // keys still bubble for any row-level navigation.
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); }}
        aria-expanded={expanded}
        style={{
          display: 'inline-flex', alignItems: 'center', gap: 5,
          fontSize: 11, fontFamily: FONT_MONO,
          color: 'var(--text-primary)',
        }}>
        <span aria-hidden="true" className="motion-chevron motion-chevron--side" style={{ color: 'var(--text-muted)' }}>▾</span>
        {totalDropped > 0 ? `${totalKept}/${totalKept + totalDropped} kept` : `${totalKept} sample${totalKept === 1 ? '' : 's'}`}
      </button>
      {expanded && (
        <div className="motion-reveal" style={{ marginTop: 5, display: 'flex', flexDirection: 'column', gap: 3 }}>
          {parts.map((p) => (
            <div key={p.key} style={{ display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}>
              <span style={{ width: 7, height: 7, borderRadius: '50%', background: p.color, flexShrink: 0, alignSelf: 'center' }} />
              <span style={{ color: 'var(--text-muted)', minWidth: 46 }}>{p.label}</span>
              <span>
                {p.kept.length > 0 ? fmt(p.kept) : <span style={{ color: 'var(--text-muted)' }}>none</span>}
                {p.dropped.length > 0 && (
                  <span title="Dropped by QC"
                    style={{ color: 'var(--text-muted)', textDecoration: 'line-through', marginLeft: p.kept.length > 0 ? 6 : 0 }}>
                    {fmt(p.dropped)}
                  </span>
                )}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function QAReportModal({ filename, label, baseUrl, onClose }: {
  popId?: string;
  filename: string;
  label: string;
  /** Origin the QC PDFs are served from — the dataset's bundle base (R2 when
   *  VITE_BUNDLE_BASE_URL is set), '' for same-origin. Same contract as the
   *  meta/qc_global/track loaders, so the PDFs travel with the data bundles. */
  baseUrl: string;
  onClose: () => void;
}) {
  // The PDF can take a moment; the panel says it is coming (after the usual
  // beat, so a cached report never flashes a spinner) until the frame loads.
  const [loaded, setLoaded] = useState(false);
  const url = storedUrl(`${baseUrl}/qc/${filename}`);
  return (
    <Modal
      ariaLabel={`QA report for ${label}`}
      title={<>
        {label}
        <span style={{ color: 'var(--text-muted)', fontSize: 12, fontWeight: 400, marginLeft: 8 }}>/qc/{filename}</span>
      </>}
      headerRight={
        // target="_blank": cross-origin (R2) the browser ignores `download` and
        // navigates instead — without a new tab that navigation would replace
        // the app. Same-origin the download attribute still wins.
        <a href={url} download target="_blank" rel="noopener" className="btn"
          style={{ fontSize: 12, textDecoration: 'none', padding: '4px 10px' }}>
          Download PDF
        </a>
      }
      width="90vw" height="92vh"
      onClose={onClose}
    >
      <div style={{ flex: 1, display: 'flex', position: 'relative', minHeight: 0 }}>
        {!loaded && (
          <div role="status" className="motion-delayed"
            style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Spinner size={14} label="Loading the QA report…" />
          </div>
        )}
        <iframe
          title={`QA report: ${label}`}
          src={url}
          onLoad={() => setLoaded(true)}
          style={{ flex: 1, width: '100%', border: 'none', position: 'relative' }}
        />
      </div>
    </Modal>
  );
}

interface QAModalState {
  popId: string;
  filename: string;
  label: string;
}

interface QCTabProps {
  /**
   * Select a track. QC is a dataset-scoped tab, so the explorer position lands
   * the selection on the Gene Explorer — this tab never names a tab itself.
   */
  onSelectTrack: (popId: string) => void;
  qcData?: QcGlobal | null;
  /**
   * Where the QC blob stands (the explorer store's `qcStatus`). While it is on
   * its way the figures and tables that come from it say so; when it failed
   * they say that, with `onRetry`. Omitted, the tab draws what `qcData` holds,
   * so a dataset whose QC is simply empty still reads as empty.
   */
  qcStatus?: QcStatus;
  /** Re-attempt the QC load after a failure. */
  onRetry?: () => void;
  meta?: DatasetMeta | null;
  /** Where a missing `meta` stands (the store's `metaStatus`). Omitted, it reads as on its way. */
  metaStatus?: MetaStatus;
  dataset?: Dataset | null;
  contrast?: ResolvedContrast | null;
  /**
   * Loaded-track lookup for the active dataset (bare track id). Used by the
   * Sizes section to list each track's replicate sample ids; tracks the user
   * hasn't opened resolve undefined (bundles load lazily) and render an em-dash.
   */
  getTrack?: (trackId: string) => RawTrack | undefined;
}

export function QCTab({
  onSelectTrack, qcData, qcStatus, onRetry, meta, metaStatus, dataset, contrast, getTrack,
}: QCTabProps) {
  // 'idle' is the render before the store's effect has asked for the blob: it
  // is on its way all the same.
  const qcState: 'loading' | 'failed' | 'ready' = qcData || !qcStatus || qcStatus === 'ready'
    ? 'ready' : qcStatus === 'failed' ? 'failed' : 'loading';
  const sectionNav = useSelectionIndicator<HTMLDivElement>();
  const storeKey = dataset?.id ?? '';
  // Read once, at mount: the shell remounts this tab per dataset.
  const [saved] = useState(() => qcViewStore.get(storeKey) ?? QC_VIEW_DEFAULT);
  const [activeSection, setActiveSection] = useState('runs');
  const [deQuery, setDeQuery] = useState(saved.deQuery);
  const [fgseaQuery, setFgseaQuery] = useState(saved.fgseaQuery);
  const [deShowAll, setDeShowAll] = useState(saved.deShowAll);
  const [fgseaShowAll, setFgseaShowAll] = useState(saved.fgseaShowAll);
  const [compositionTab, setCompositionTab] = useState<'counts' | 'props'>(saved.compositionTab);
  const [modal, setModal] = useState<QAModalState | null>(null);
  // Sizes rows whose per-arm sample-id list is expanded (keyed by track id).
  const [expandedSamples, setExpandedSamples] = useState<Set<string>>(() => new Set(saved.expandedSamples));
  const toggleSamples = useCallback((id: string) => {
    setExpandedSamples((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const compositionSeg = useSelectionIndicator<HTMLFieldSetElement>();
  const containerRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const railNav = useCallback((el: HTMLDivElement | null) => { railRef.current = el; return sectionNav(el); }, [sectionNav]);
  const sectionRefs = useRef<Record<string, HTMLElement | null>>({});
  // Nothing to count yet: the tab shows a loading line instead of its scroll
  // container. The effects that hold the container re-attach when it mounts,
  // so a cold first visit is tracked and remembered like any other.
  const awaitingData = Boolean(dataset && !qcData && !meta);
  // ... and nothing left to wait for: both files failed, so the line says that.
  const nothingCame = awaitingData && qcState === 'failed' && metaStatus === 'failed';

  // Remember the view as it changes; the scroll position is read when the tab
  // goes away (a scroll listener writing the store on every frame buys nothing).
  const scrollTopRef = useRef(saved.scrollTop);
  useEffect(() => {
    qcViewStore.set(storeKey, {
      deQuery, fgseaQuery, deShowAll, fgseaShowAll, compositionTab,
      expandedSamples: [...expandedSamples], scrollTop: scrollTopRef.current,
    });
  }, [storeKey, deQuery, fgseaQuery, deShowAll, fgseaShowAll, compositionTab, expandedSamples]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: awaitingData is the trigger: the container mounts when it turns false
  useEffect(() => {
    const container = containerRef.current;
    return () => {
      const view = qcViewStore.get(storeKey);
      if (view && container) qcViewStore.set(storeKey, { ...view, scrollTop: container.scrollTop });
    };
  }, [storeKey, awaitingData]);
  // Put the scroll back once the tables it pointed into have rendered: on mount
  // when the QC data is already loaded, or when it arrives.
  const scrollRestored = useRef(saved.scrollTop === 0);
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (scrollRestored.current || !container || !qcData) return;
    scrollRestored.current = true;
    container.scrollTop = saved.scrollTop;
    scrollTopRef.current = saved.scrollTop;
  }, [qcData, saved.scrollTop]);

  // Scroll to a section. Each section carries a scroll margin the height of
  // the sticky rail, so it lands under the rail rather than behind it. While
  // that scroll runs, the scroll spy holds the section that was pressed: the
  // sections it passes on the way are not where the reader asked to go. The
  // shared helper glides when motion is welcome and jumps under reduced motion.
  // At the end of the page a section may have no room to reach the rail; the
  // hold then keeps it (`at`) until the reader scrolls away.
  const spyHold = useRef<{ el: HTMLElement; until: number; at?: number } | null>(null);
  const scrollTo = useCallback((sid: string) => {
    const el = sectionRefs.current[sid];
    if (!el) return;
    spyHold.current = { el, until: Date.now() + 1000 };
    scrollToSection(el);
    setActiveSection(sid);
  }, []);

  // Active section on scroll. Either the tab or the page may be what scrolls,
  // and a window can cross from one to the other, so this listens where both
  // are heard: a scroll event does not bubble, but the document captures it.
  useEffect(() => {
    const onScroll = () => {
      const container = containerRef.current;
      if (!container) return;
      const { scroller, top } = scrollView(container);
      const below = (el: HTMLElement) => el.getBoundingClientRect().top - top;
      const hold = spyHold.current;
      if (hold) {
        if (hold.at === undefined) {
          const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
          if (atEnd || Math.abs(below(hold.el) - SECTION_SCROLL_MARGIN) <= 2) hold.at = scroller.scrollTop;
          if (hold.at !== undefined || Date.now() < hold.until) return;
        } else if (Math.abs(scroller.scrollTop - hold.at) <= 2) return;
        spyHold.current = null;
      }
      let cur = 'runs';
      for (const sid of SCROLL_SPY_SECTION_IDS) {
        const el = sectionRefs.current[sid];
        if (el && below(el) <= 80) cur = sid;
      }
      setActiveSection(cur);
    };
    document.addEventListener('scroll', onScroll, { passive: true, capture: true });
    return () => document.removeEventListener('scroll', onScroll, { capture: true });
  }, []);

  // The table headers stick below the rail, whose height follows the text size
  // and the touch targets, so it is measured (`--qc-rail` in qcTab.css).
  // biome-ignore lint/correctness/useExhaustiveDependencies: awaitingData is the trigger: the rail mounts when it turns false
  useLayoutEffect(() => {
    const container = containerRef.current;
    const rail = railRef.current;
    if (!container || !rail) return undefined;
    const measure = () => { if (rail.offsetHeight) container.style.setProperty('--qc-rail', `${rail.offsetHeight}px`); };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(rail);
    return () => observer.disconnect();
  }, [awaitingData]);

  // ── Derived data ───────────────────────────────────────────────────
  // QC + metadata arrive as props from App (loadDatasetQC / active dataset
  // meta). Null props (mid dataset-switch, or a load failure) render the empty
  // shell — there is no ambient-global fallback, so a stale previous-dataset
  // blob can never render against the new dataset's labels.
  const v = useMemo(() => qcVocabulary(dataset, contrast), [dataset, contrast]);
  const size = useMemo(() => sizeTable(meta, v, { dataset, contrast, getTrack }), [meta, v, dataset, contrast, getTrack]);
  const kpis = useMemo(() => qcKpis(qcData, meta, size.rows), [qcData, meta, size.rows]);

  // Pop click in any QC table → go back to Gene Explorer.
  const jumpToPop = (popId: string) => {
    if (!popId) return;
    if (!meta?.populations?.includes(popId)) return;
    onSelectTrack(popId);
  };

  // ── Run status rows ────────────────────────────────────────────────
  const run = useMemo(() => runTable(qcData, meta, v), [qcData, meta, v]);
  const runCols = withRenderers<QcRunRow>(run.columns, {
    status: (r) => <span style={{ color: r.status === 'ok' ? '#2F7D31' : 'var(--danger-text)', fontWeight: 600 }}>{r.status ?? '–'}</span>,
    message: (r) => <span style={{ color: 'var(--text-muted)' }}>{r.message || ''}</span>,
  });

  // ── Sizes rows ────────────────────────────────────────────────────
  const armSize = (n: number | null): ReactNode => n
    ?? <span style={{ color: 'var(--text-muted)' }}><span aria-hidden="true">–</span><span className="visually-hidden">not known</span></span>;
  const sizeCols = withRenderers<QcSizeRow>(size.columns, {
    nObese: (r) => armSize(r.nObese),
    nNormal: (r) => armSize(r.nNormal),
    // Every design is written out, the case group first like the two columns
    // before it; an under-powered one says so in its badge.
    design: ({ nObese, nNormal }) => {
      if (nObese == null || nNormal == null) return armSize(null);
      if (!isLowPower({ nObese, nNormal })) return `${nObese} vs ${nNormal}`;
      // No (?) here: a press in this row opens the track, and the "Low power"
      // card above states the same sentence in view.
      return <PopWarningBadge explain={false} nNormal={nNormal} nObese={nObese} />;
    },
    samples: (r) => (
      <SamplesCell
        track={getTrack?.(r.cluster)}
        groups={v.sampleGroups}
        expanded={expandedSamples.has(r.cluster)}
        onToggle={() => toggleSamples(r.cluster)}
      />
    ),
  });

  // ── DE summary ────────────────────────────────────────────────────
  // Named only where there is another comparison to take the counts for.
  const defaultContrast = (dataset?.contrasts.length ?? 0) > 1 ? getActiveContrast(dataset) : null;
  const de = useMemo(
    () => deTable(qcData, meta, v, { query: deQuery, showAll: deShowAll, datasetId: dataset?.id }),
    [qcData, meta, v, deQuery, deShowAll, dataset?.id],
  );

  // ── FGSEA summary (aggregate per pop) ─────────────────────────────
  const fgsea = useMemo(
    () => fgseaTable(qcData, meta, v, { query: fgseaQuery, showAll: fgseaShowAll }),
    [qcData, meta, v, fgseaQuery, fgseaShowAll],
  );

  // ── Composition rows ─────────────────────────────────────────────
  const composition = useMemo(
    () => compositionTables(qcData, meta, compositionTab),
    [qcData, meta, compositionTab],
  );

  // ── QA reports rows ───────────────────────────────────────────────
  const reports = useMemo(() => reportTable(meta, v), [meta, v]);
  const reportCols = withRenderers<QcReportRow>(reports.columns, {
    filename: (r) => {
      const filename = r.filename;
      return filename ? (
        <button type="button" className="btn"
          onClick={(e) => { e.stopPropagation(); setModal({ popId: r.cluster, filename, label: r.label }); }}
          style={{ ...btnStyle, padding: '2px 10px', fontFamily: FONT_SANS }}
        >View report</button>
      ) : (
        <span title={`No QA report was generated for this ${v.trackNoun}.`}
          style={{ fontSize: 11, color: 'var(--text-muted)', fontStyle: 'italic' }}>
          No QA report
        </span>
      );
    },
  });

  const searchBox = (value: string, onChange: (v: string) => void, placeholder: string, label: string) => (
    <input
      type="search"
      className="gx-input"
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      style={{ width: 'min(220px, 100%)', minWidth: 0, height: 26, padding: '0 8px', fontSize: 12, fontFamily: FONT_SANS }}
    />
  );

  // What a table that draws from the QC blob says when it has no rows: that
  // the summary is still on its way, that it did not arrive (the retry is
  // offered once, under the figures), that a search matched nothing, or, for a
  // study whose QC simply has none, that there is nothing to show.
  const qcEmpty = (query?: string, clear?: () => void): ReactNode => {
    if (qcState === 'loading') return <span role="status" className="motion-delayed">Loading the QC summary…</span>;
    if (qcState === 'failed') return 'The QC summary did not load.';
    if (query?.trim() && clear) {
      return (
        <span style={{ display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'center', gap: 8, fontFamily: FONT_SANS }}>
          <span>No {v.trackNoun} matches &ldquo;{query.trim()}&rdquo;.</span>
          <button type="button" className="inline-action" onClick={clear}>Clear search</button>
        </span>
      );
    }
    return undefined;
  };
  // The same for the tables and figures the study's own summary fills.
  const metaState: MetaStatus = meta || !dataset ? 'ready' : metaStatus ?? 'loading';
  const metaEmpty = (what: string): ReactNode => {
    if (metaState === 'loading') return <span role="status" className="motion-delayed">Loading {what}…</span>;
    return metaState === 'failed' ? `Could not load ${what}.` : undefined;
  };
  // A figure from either file: an en dash until that file is here.
  const figure = (value: ReactNode, state: 'loading' | 'failed' | 'ready'): ReactNode => (state === 'ready'
    ? value
    : <><span aria-hidden="true">–</span><span className="visually-hidden">{state === 'loading' ? 'loading' : 'not available'}</span></>);
  const metaDetail = (detail: ReactNode) => (metaState === 'ready'
    ? detail
    : metaState === 'loading' ? 'Loading the study summary…' : 'The study summary did not load');

  // A section, and its link in the rail, renders only when its data exists.
  const visibleSections = useMemo(
    () => visibleQcSections(v, { fgsea: fgsea.hasData, composition: composition.hasData }),
    [v, fgsea.hasData, composition.hasData],
  );
  const shows = (id: string) => visibleSections.some((section) => section.id === id);

  // Nothing to count yet: four zero cards and "No rows." would read as an
  // empty dataset rather than one still on its way.
  if (nothingCame) {
    return (
      <div style={{ height: '100%', boxSizing: 'border-box', padding: 24 }}>
        <LoadFailed variant="block" what="the quality control data" onRetry={onRetry} />
      </div>
    );
  }
  if (awaitingData) {
    return (
      <div role="status" className="motion-delayed" style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 32, fontSize: 13, color: 'var(--text-muted)' }}>
        Loading quality control…
      </div>
    );
  }

  return (
    <div ref={containerRef} className="qc-tab">
      {/* Intro + KPI strip */}
      <div style={{ padding: '16px 24px 10px', background: 'var(--bg-panel)', borderBottom: '1px solid var(--border)' }}>
        <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600, color: 'var(--text-primary)' }}>Quality control</h2>
        {dataset && getAuthorValidation(dataset.id) && <div style={{ marginTop: 10 }}>
          <DatasetQualityBadges record={getAuthorValidation(dataset.id)!} contrastId={contrast?.id} />
        </div>}
        <div style={{ marginTop: 4, fontSize: 13, color: 'var(--text-muted)' }}>
          Sample sizes, analysis status and QA reports for {metaState === 'ready'
            ? `${kpis.pops} ${kpis.pops === 1 ? v.trackNoun : v.trackNounPlural}` : `every ${v.trackNoun}`}.
          {' '}Select a row to open that {v.trackNoun} in the Gene Explorer.
        </div>
        <div style={{ marginTop: 14, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
          <KPICard number={figure(kpis.pops, metaState)} label={`${v.trackNounCap}s`}
            detail={metaDetail(`${kpis.pops} ${kpis.pops === 1 ? v.trackNoun : v.trackNounPlural} in this study`)} />
          <KPICard number={figure(kpis.runs > 0 ? kpis.statusOk : '–', qcState)} label="Ran OK"
            detail={qcState === 'ready'
              ? runDetail(kpis, v)
              : qcState === 'loading' ? 'Loading the QC summary…' : 'The QC summary did not load'} />
          <KPICard number={figure(kpis.lowPower, metaState)} label="Low power"
            detail={metaDetail(<>
              {LOW_POWER_DETAIL}
              {kpis.sizesUnknown > 0 && ` ${kpis.sizesUnknown} ${kpis.sizesUnknown === 1 ? v.trackNoun : v.trackNounPlural} of unknown size not counted.`}
            </>)} />
          <KPICard number={figure(kpis.noQa, metaState)} label="No QA report" detail={metaDetail('No PDF in the analysis output')} />
        </div>
        {qcState === 'failed' && (
          <LoadFailed variant="block" what="the QC summary" onRetry={onRetry}
            detail="Run status, the DE summary and any FGSEA summary or cell composition come from it; sample sizes and QA reports below do not." />
        )}
      </div>

      {/* Sticky section rail. One underline slides to the section in view
          (.motion-indicator); each label reserves its bold width. */}
      <div ref={railNav} className="motion-indicator" style={{
        position: 'sticky', top: 0, zIndex: 5,
        background: 'var(--bg-panel)', borderBottom: '1px solid var(--border)',
        padding: '6px 24px', display: 'flex', gap: 8, overflowX: 'auto',
      }}>
        {visibleSections.map((s) => (
          <button key={s.id} type="button" onClick={() => scrollTo(s.id)}
            aria-current={activeSection === s.id ? 'location' : undefined}
            className="qc-section-link">
            <span className="bold-stable" data-text={s.label}>{s.label}</span>
          </button>
        ))}
      </div>

      {/* ── Runs ──────────────────────────────────────────────────── */}
      <section ref={(el) => { if (el) sectionRefs.current.runs = el; }} style={SECTION_STYLE}>
        <h3 style={{ fontSize: 14, fontWeight: 600, margin: '0 0 8px' }}>Run status</h3>
        <SortableTable
          rows={run.rows}
          columns={runCols}
          onRowClick={(r) => jumpToPop(r.cluster)}
          rowBgFn={(r) => r.status && r.status !== 'ok' ? 'var(--danger-bg)' : undefined}
          empty={qcEmpty()}
        />
      </section>

      {/* ── Sizes ─────────────────────────────────────────────────── */}
      <section ref={(el) => { if (el) sectionRefs.current.sizes = el; }} style={SECTION_STYLE}>
        <h3 style={{ fontSize: 14, fontWeight: 600, margin: '0 0 8px' }}>Per-{v.trackNoun} sample sizes</h3>
        <div style={{ fontSize: 11, color: 'var(--text-muted)', margin: '0 0 8px' }}>
          Expand &quot;Replicate samples&quot; to see retained and QC-dropped sample IDs in each arm.
          IDs are available for {v.trackNounPlural} you have opened.
          {(dataset?.contrasts.length ?? 0) > 1 && contrast && ` Sizes are for ${contrast.label}${size.columns.some((c) => c.key === 'minCells') ? '; Min cells covers every group' : ''}.`}
          {kpis.sizesUnknown > 0 && ` A dash is a size known once you open that ${v.trackNoun}.`}
        </div>
        <SortableTable rows={size.rows} columns={sizeCols} onRowClick={(r) => jumpToPop(r.cluster)} empty={metaEmpty('the sample sizes')} />
      </section>

      {/* ── DE ────────────────────────────────────────────────────── */}
      <section ref={(el) => { if (el) sectionRefs.current.de = el; }} style={SECTION_STYLE}>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 8 }}>
          <h3 style={{ fontSize: 14, fontWeight: 600, margin: 0 }}>DE summary</h3>
          {searchBox(deQuery, setDeQuery, `Search ${v.trackNoun} or label…`, 'Search the DE summary')}
          {de.hasExtraColumns && (
            <button type="button" className="btn" onClick={() => setDeShowAll((v) => !v)} aria-expanded={deShowAll}
              style={btnStyle}>
              <SwapLabel on={deShowAll} onLabel="Hide extra columns" offLabel="Show all columns" />
              {' '}<span aria-hidden="true" className="motion-chevron">▾</span>
            </button>
          )}
          {/* The bundle counts significant genes once per track, for the study's
              default comparison (countFdrSignificant in bundleWriter.mts). */}
          {defaultContrast && (
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              Counts are for {defaultContrast.label}, the study&apos;s default comparison
              {contrast && contrast.id !== defaultContrast.id ? `, not ${contrast.label}` : ''}.
            </span>
          )}
        </div>
        <SortableTable rows={de.rows} columns={de.columns} onRowClick={(r) => jumpToPop(r.cluster)}
          empty={qcEmpty(deQuery, () => setDeQuery(''))} />
      </section>

      {/* ── FGSEA (hidden when the study's QC carries no summary) ─────── */}
      {shows('fgsea') && (
      <section ref={(el) => { sectionRefs.current.fgsea = el; }} style={SECTION_STYLE}>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 8 }}>
          <h3 style={{ fontSize: 14, fontWeight: 600, margin: 0 }}>FGSEA summary</h3>
          {searchBox(fgseaQuery, setFgseaQuery, `Search ${v.trackNoun} or label…`, 'Search the FGSEA summary')}
          <button type="button" className="btn" onClick={() => setFgseaShowAll((v) => !v)} aria-expanded={fgseaShowAll}
            style={btnStyle}>
            <SwapLabel on={fgseaShowAll} onLabel="Hide FDR < 0.25 columns" offLabel="Show FDR < 0.25 columns" />
            {' '}<span aria-hidden="true" className="motion-chevron">▾</span>
          </button>
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Pathways passing each FDR threshold, by database.</span>
        </div>
        <SortableTable rows={fgsea.rows} columns={fgsea.columns} onRowClick={(r) => jumpToPop(r.cluster)}
          empty={qcEmpty(fgseaQuery, () => setFgseaQuery(''))} />
      </section>
      )}

      {/* ── Composition (single-cell QC; hidden when there is no data) ─ */}
      {shows('composition') && (
      <section ref={(el) => { sectionRefs.current.composition = el; }} style={SECTION_STYLE}>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 8 }}>
          <h3 style={{ fontSize: 14, fontWeight: 600, margin: 0 }}>Cell composition</h3>
          <fieldset aria-label="Composition values" className="gx-seg motion-indicator motion-indicator--fill" ref={compositionSeg}>
            {([['counts', 'Counts'], ['props', 'Proportions']] as const).map(([k, label]) => (
              <button key={k} type="button" aria-pressed={compositionTab === k} onClick={() => setCompositionTab(k)}>
                <span className="bold-stable" data-text={label}>{label}</span>
              </button>
            ))}
          </fieldset>
        </div>
        <SortableTable rows={composition.wide.rows} columns={composition.wide.columns} onRowClick={(r: QcCompositionRow) => jumpToPop(typeof r.cluster === 'string' ? r.cluster : '')}
          empty={qcEmpty()} />
        <h4 style={{ fontSize: 13, fontWeight: 600, margin: '14px 0 6px', color: 'var(--text-muted)' }}>
          Differential abundance (quasibinomial)
        </h4>
        <SortableTable rows={composition.daQuasi.rows} columns={composition.daQuasi.columns} onRowClick={(r: QcCompositionRow) => jumpToPop(typeof r.cluster === 'string' ? r.cluster : '')}
          empty={qcEmpty()} />
      </section>
      )}

      {/* ── Reports ───────────────────────────────────────────────── */}
      <section ref={(el) => { if (el) sectionRefs.current.reports = el; }} style={{ ...SECTION_STYLE, paddingBottom: 40 }}>
        <h3 style={{ fontSize: 14, fontWeight: 600, margin: '0 0 8px' }}>QA reports</h3>
        <SortableTable rows={reports.rows} columns={reportCols} empty={metaEmpty('the list of QA reports')} />
      </section>

      {modal && (
        <QAReportModal
          popId={modal.popId}
          filename={modal.filename}
          label={modal.label}
          baseUrl={dataset?.bundleBaseUrl ?? BUNDLE_BASE}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}
