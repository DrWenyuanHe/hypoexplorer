import { useState, useMemo, useRef, useEffect, useLayoutEffect, useCallback } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { Modal } from '../common/Modal';
import { Spinner } from '../common/Spinner';
import { SwapLabel } from '../common/SwapLabel';
import { LoadFailed } from '../common/LoadFailed';
import { scrollToSection } from '../common/scrollToSection';
import { LOW_POWER_EXPLANATION } from '../utils/qcFlags';
import type { QcStatus } from '../data/explorerStore';
import { useSelectionIndicator } from '../common/selectionIndicator';
import '../gene-explorer/volcanoToolbar.css';
import { DatasetQualityBadges } from '../common/QualityBadges';
import { getAuthorValidation } from '../data/authorValidation';
import { PopWarningBadge } from '../common/PopWarningBadge';
import { SortableTable } from '../common/SortableTable';
import type { SortableColumn } from '../common/SortableTable';
import { BUNDLE_BASE } from '../data/bundleBase';
import {
  commonSamplePrefix, stripSamplePrefix, trackGroupSamples, trackSamplesKept, partitionGroupSamples,
} from '../utils/sampleIds';
import { UP_TEXT_COLOR, DOWN_TEXT_COLOR, FONT_MONO, FONT_SANS, btnStyle } from '../styles/constants';
import type { Dataset, DatasetMeta, QcGlobal, RawTrack, ResolvedContrast } from '../types';
import {
  compositionTables, deTable, fgseaTable, qcKpis, qcVocabulary, reportTable, runTable, sizeTable,
  visibleQcSections,
} from './qcTables';
import { QC_VIEW_DEFAULT, qcViewStore } from './qcViewStore';
import type {
  QcCompositionRow, QcDeRow, QcReportRow, QcRunRow, QcSizeRow,
} from './qcTables';

const SCROLL_SPY_SECTION_IDS = ['runs', 'sizes', 'de', 'fgsea', 'composition', 'reports'] as const;
/** Room a section keeps above it when scrolled to: the sticky section rail's height. */
const SECTION_SCROLL_MARGIN = 58;
const SECTION_STYLE: CSSProperties = { padding: '18px 24px', scrollMarginTop: SECTION_SCROLL_MARGIN };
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
        <a href={`${baseUrl}/qc/${filename}`} download target="_blank" rel="noopener" className="btn"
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
          src={`${baseUrl}/qc/${filename}`}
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
  dataset?: Dataset | null;
  contrast?: ResolvedContrast | null;
  /**
   * Loaded-track lookup for the active dataset (bare track id). Used by the
   * Sizes section to list each track's replicate sample ids; tracks the user
   * hasn't opened resolve undefined (bundles load lazily) and render an em-dash.
   */
  getTrack?: (trackId: string) => RawTrack | undefined;
}

export function QCTab({ onSelectTrack, qcData, qcStatus, onRetry, meta, dataset, contrast, getTrack }: QCTabProps) {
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
  const sectionRefs = useRef<Record<string, HTMLElement | null>>({});
  // Nothing to count yet: the tab shows a loading line instead of its scroll
  // container. The effects that hold the container re-attach when it mounts,
  // so a cold first visit is tracked and remembered like any other.
  const awaitingData = Boolean(dataset && !qcData && !meta);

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
  const spyHold = useRef<{ top: number; until: number } | null>(null);
  const scrollTo = useCallback((sid: string) => {
    const el = sectionRefs.current[sid];
    const container = containerRef.current;
    if (!el || !container) return;
    spyHold.current = { top: el.offsetTop - SECTION_SCROLL_MARGIN, until: Date.now() + 1000 };
    scrollToSection(el);
    setActiveSection(sid);
  }, []);

  // Active section on scroll.
  // biome-ignore lint/correctness/useExhaustiveDependencies: awaitingData is the trigger: the container mounts when it turns false
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const onScroll = () => {
      const hold = spyHold.current;
      if (hold) {
        const atEnd = container.scrollTop + container.clientHeight >= container.scrollHeight - 2;
        const arrived = Math.abs(container.scrollTop - hold.top) <= 2 || atEnd;
        if (!arrived && Date.now() < hold.until) return;
        spyHold.current = null;
        if (arrived) return;
      }
      const y = container.scrollTop + 80;
      let cur = 'runs';
      for (const sid of SCROLL_SPY_SECTION_IDS) {
        const el = sectionRefs.current[sid];
        if (el && el.offsetTop <= y) cur = sid;
      }
      setActiveSection(cur);
    };
    container.addEventListener('scroll', onScroll, { passive: true });
    return () => container.removeEventListener('scroll', onScroll);
  }, [awaitingData]);

  // ── Derived data ───────────────────────────────────────────────────
  // QC + metadata arrive as props from App (loadDatasetQC / active dataset
  // meta). Null props (mid dataset-switch, or a load failure) render the empty
  // shell — there is no ambient-global fallback, so a stale previous-dataset
  // blob can never render against the new dataset's labels.
  const v = useMemo(() => qcVocabulary(dataset, contrast), [dataset, contrast]);
  const kpis = useMemo(() => qcKpis(qcData, meta), [qcData, meta]);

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
  const size = useMemo(() => sizeTable(meta, v), [meta, v]);
  const sizeCols = withRenderers<QcSizeRow>(size.columns, {
    is3v3: (r) => r.is3v3
      ? <span style={{ color: '#2F7D31' }}>3 vs 3 ✓</span>
      // No (?) here: a press in this row opens the track, and the "Low power"
      // card above states the same sentence in view.
      : <PopWarningBadge is3v3={false} explain={false} nNormal={r.nNormal as number | undefined} nObese={r.nObese as number | undefined} />,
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
  const de = useMemo(
    () => deTable(qcData, meta, v, { query: deQuery, showAll: deShowAll, datasetId: dataset?.id }),
    [qcData, meta, v, deQuery, deShowAll, dataset?.id],
  );
  const deCols = withRenderers<QcDeRow>(de.columns, {
    top5_up: (r) => <span style={{ color: UP_TEXT_COLOR }}>{r.top5_up}</span>,
    top5_down: (r) => <span style={{ color: DOWN_TEXT_COLOR }}>{r.top5_down}</span>,
  });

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
  // A figure that comes from the QC blob: an en dash until the blob is here.
  const qcFigure = (value: number): ReactNode => (qcState === 'ready'
    ? value
    : <><span aria-hidden="true">–</span><span className="visually-hidden">{qcState === 'loading' ? 'loading' : 'not available'}</span></>);

  // A section renders only when its data exists / the dataset supports it.
  const showComposition = !v.hasDataset || composition.hasData;
  const visibleSections = useMemo(
    () => visibleQcSections(v, composition.hasData),
    [v, composition.hasData],
  );

  // Nothing to count yet: four zero cards and "No rows." would read as an
  // empty dataset rather than one still on its way.
  if (awaitingData) {
    return (
      <div role="status" className="motion-delayed" style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 32, fontSize: 13, color: 'var(--text-muted)' }}>
        Loading quality control…
      </div>
    );
  }

  return (
    <div ref={containerRef} style={{
      height: '100%', overflowY: 'auto',
      background: 'var(--bg-app)',
      position: 'relative',
    }}>
      {/* Intro + KPI strip */}
      <div style={{ padding: '16px 24px 10px', background: 'var(--bg-panel)', borderBottom: '1px solid var(--border)' }}>
        <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600, color: 'var(--text-primary)' }}>Quality control</h2>
        {dataset && getAuthorValidation(dataset.id) && <div style={{ marginTop: 10 }}>
          <DatasetQualityBadges record={getAuthorValidation(dataset.id)!} contrastId={contrast?.id} />
        </div>}
        <div style={{ marginTop: 4, fontSize: 13, color: 'var(--text-muted)' }}>
          Sample sizes, analysis status and QA reports for {kpis.pops} {kpis.pops === 1 ? v.trackNoun : v.trackNounPlural}.
          {' '}Select a row to open that {v.trackNoun} in the Gene Explorer.
        </div>
        <div style={{ marginTop: 14, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
          <KPICard number={kpis.pops} label={`${v.trackNounCap}s`} detail={`${kpis.pops} ${kpis.pops === 1 ? v.trackNoun : v.trackNounPlural} in this study`} />
          <KPICard number={qcFigure(kpis.statusOk)} label="Ran OK"
            detail={qcState === 'ready'
              ? `${kpis.statusFail} failed (no DE${v.supportsPathways ? '/FGSEA' : ''})`
              : qcState === 'loading' ? 'Loading the QC summary…' : 'The QC summary did not load'} />
          <KPICard number={kpis.lowPower} label="Low power" detail={LOW_POWER_DETAIL} />
          <KPICard number={kpis.noQa} label="No QA report" detail="No PDF in the analysis output" />
        </div>
        {qcState === 'failed' && (
          <LoadFailed variant="block" what="the QC summary" onRetry={onRetry}
            detail="Run status, the DE and FGSEA summaries and cell composition come from it; sample sizes and QA reports below do not." />
        )}
      </div>

      {/* Sticky section rail. One underline slides to the section in view
          (.motion-indicator); each label reserves its bold width. */}
      <div ref={sectionNav} className="motion-indicator" style={{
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
        </div>
        <SortableTable rows={size.rows} columns={sizeCols} onRowClick={(r) => jumpToPop(r.cluster)} />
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
        </div>
        <SortableTable rows={de.rows} columns={deCols} onRowClick={(r) => jumpToPop(r.cluster)}
          empty={qcEmpty(deQuery, () => setDeQuery(''))} />
      </section>

      {/* ── FGSEA (only when the dataset supports pathway enrichment) ─ */}
      {v.supportsPathways && (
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
      {showComposition && (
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
        <SortableTable rows={reports.rows} columns={reportCols} />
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
