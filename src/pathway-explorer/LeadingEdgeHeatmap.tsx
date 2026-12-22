import { useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useFrameWidth } from '../common/useFrameWidth';
import { displayUnit, groupLabels, sampleAxis, unitProvenance, valueAt } from '../utils/sampleValues';
import type { SampleSlot } from '../utils/sampleValues';
import { fmtFDR, fmtSigned } from '../utils/format';
import { FONT_MONO } from '../styles/constants';
import { directionTextColor } from '../statistics/direction';
import { effectDirection, significanceTier } from '../statistics/policy';
import { sampleLabels } from './sampleLabels';
import type { Group, PopData } from '../types';
import './pathwayTable.css';

function zToColor(z: number): string {
  const t = Math.max(-1, Math.min(1, z / 2));
  if (t <= 0) {
    const f = 1 + t;
    return `rgb(${Math.round(76 + f * 179)},${Math.round(120 + f * 135)},${Math.round(168 + f * 87)})`;
  }
  return `rgb(255,${Math.round(255 - t * 168)},${Math.round(255 - t * 169)})`;
}

interface LeadingEdgeHeatmapProps {
  leadingEdge?: string[];
  popData: PopData;
  groups?: Group[];
}

// Group-bar colours: baseline grey, case gold — neutral so they don't clash with
// the z-score blue/red scale. (Matches the original macaque Normal/Obese bar.)
const BASE_COLOR = '#888888';
const CASE_COLOR = '#F0A500';

/** A character's width in the monospace face, as a share of its size. */
const MONO_ADVANCE = 0.6;
/** A sample column's width: as wide as the frame has room for, between these. */
const CELL_MAX = 38;
const CELL_MIN = 12;

/** "199 Low-fat diet, then 192 High-fat diet": the columns from left to right, for a view that cannot show them all. */
function columnOrder(axis: readonly SampleSlot[]): string {
  const runs: Array<{ label: string; n: number }> = [];
  for (const { group } of axis) {
    const label = group?.label ?? 'Unassigned';
    const last = runs.at(-1);
    if (last?.label === label) last.n += 1;
    else runs.push({ label, n: 1 });
  }
  const text = (run: { label: string; n: number }) => `${run.n} ${run.label}`;
  if (new Set(runs.map((run) => run.label)).size === runs.length) return runs.map(text).join(', then ');
  // Groups that alternate have no left and right: only how many there are of each.
  const totals = new Map<string, number>();
  for (const run of runs) totals.set(run.label, (totals.get(run.label) ?? 0) + run.n);
  return [...totals].map(([label, n]) => text({ label, n })).join(', ');
}

/**
 * The gene names, held at the right edge of the scroller. The strip above them
 * is clear at the scrolled end, where the last samples' names slant over it.
 * Before that it is covered: those names belong to columns that are still
 * hidden behind the genes. Its own component, so reaching the end redraws the
 * names and not every cell.
 */
function PinnedGenes({ width, height, headerH, layoutKey, children }: {
  width: number; height: number; headerH: number;
  /** Changes with the frame or the cells, when the end may have moved without a scroll. */
  layoutKey: string;
  children: ReactNode;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const [atEnd, setAtEnd] = useState(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new layout is the trigger
  useLayoutEffect(() => {
    const scroller = ref.current?.closest<HTMLElement>('.le-heatmap-scroll');
    if (!scroller) return undefined;
    const measure = () => setAtEnd(scroller.scrollLeft + scroller.clientWidth >= scroller.scrollWidth - 1);
    measure();
    scroller.addEventListener('scroll', measure, { passive: true });
    return () => scroller.removeEventListener('scroll', measure);
  }, [layoutKey]);
  const top = atEnd ? headerH : 0;
  return (
    <svg ref={ref} width={width} height={height} aria-hidden="true"
      style={{ display: 'block', flex: 'none', position: 'sticky', right: 0, fontFamily: FONT_MONO }}>
      <rect x={0} y={top} width={width} height={height - top} fill="var(--bg-panel)" />
      {children}
    </svg>
  );
}

export function LeadingEdgeHeatmap({ leadingEdge, popData, groups }: LeadingEdgeHeatmapProps) {
  const frame = useFrameWidth(Boolean(leadingEdge?.some((gene) => popData.deByGene[gene])));
  if (!leadingEdge?.length) {
    return <div style={{ color: 'var(--text-muted)', fontSize: 12, padding: 8 }}>No leading edge genes.</div>;
  }

  // Explicit groups select the comparison's pair or every design condition.
  // Without them, retain the historical full sample axis, including unassigned
  // samples. Values stay indexed by their original sampleOrder positions.
  const allSamples = sampleAxis(popData, undefined, groups);
  const axis = allSamples.filter((slot) => !groups || slot.group != null);
  // The value columns, as cpm indices. Normally one per axis slot (a slot's
  // index IS its cpm column — cpm arrays are parallel to sampleOrder). The
  // historical `|| 6` only fires when sampleOrder is empty, where there are no
  // slots to label but the first six cpm cells are still read, as before.
  const columns = axis.length ? axis.map((s) => s.index) : groups ? [] : [0, 1, 2, 3, 4, 5];
  const N = columns.length;

  // Leading-edge genes absent from this track's DE table are dropped (the flatMap
  // is the filter): deByGene is an index over the DE table, not over the pathway.
  const genes = leadingEdge
    .flatMap((g) => {
      const de = popData.deByGene[g];
      // Per-column values through the seam's one null-drop rule. Value-identical
      // to the old raw cpm[i] read: a gene missing from cpm, a short row and an
      // over-long row all read exactly as `?? new Array(N).fill(null)` plus the
      // `i < N` filter did.
      return de ? [{ gene: g, de, values: columns.map((i) => valueAt(popData, g, i)) }] : [];
    })
    .sort((a, b) => b.de.logFC - a.de.logFC);

  // Z-score per gene across the present (non-null) columns, so cells, column
  // headers, and the group bar all share one axis.
  const zData = genes.map(({ gene, de, values }) => {
    const present = values.filter((v): v is number => v != null);
    const m = present.length ? present.reduce((s, v) => s + v, 0) / present.length : 0;
    const variance = present.length ? present.reduce((s, v) => s + (v - m) ** 2, 0) / present.length : 0;
    const sd = Math.sqrt(variance) || 1;
    const z = values.map((v) => (v == null ? null : (v - m) / sd));
    return { gene, de, values, z };
  });
  // An empty grid of headers says nothing: say why there is no heatmap.
  if (zData.length === 0) {
    return (
      <div style={{ color: 'var(--text-muted)', fontSize: 12, padding: 8 }}>
        None of the {leadingEdge.length} leading-edge genes is in this track&apos;s expression table.
      </div>
    );
  }

  // Per-sample group membership (baseline vs case) from the resolved contrast.
  const baseline = popData.groups[0] ?? null;
  const caseGroup = popData.groups[1] ?? null;
  // Legend labels through the group-label seam: identical to the groups' own
  // labels whenever the contrast resolved (groups IS [baseline, caseGroup]),
  // neutral 'Baseline'/'Case' on the degraded null-contrast path.
  const { baselineLabel, caseLabel } = groupLabels(popData.contrast);
  const legendGroups = groups ?? [
    { key: baseline?.key ?? 'baseline', label: baselineLabel, color: BASE_COLOR },
    { key: caseGroup?.key ?? 'case', label: caseLabel, color: CASE_COLOR },
  ];
  // The seam already answered "which arm"; all that is left is the bar colour —
  // baseline grey, case gold, neither-arm (and null-contrast) a lighter grey.
  const groupColor = (group: SampleSlot['group']) =>
    (group == null ? '#cccccc'
      : groups ? group.color
      : group.key === baseline?.key ? BASE_COLOR
      : group.key === caseGroup?.key ? CASE_COLOR
      : '#cccccc');

  const CELL_H = 18;
  const LEFT = 10, GENE_FONT = 10;
  const GENE_W = Math.max(90, Math.ceil(Math.max(...zData.map(({ gene }) => gene.length)) * GENE_FONT * MONO_ADVANCE) + 8);
  // Short names, no two alike, worked out over the whole track so a sample keeps
  // its name when the view narrows to one comparison.
  const shortNames = sampleLabels(allSamples.map((s) => s.id), (id) => allSamples.find((s) => s.id === id)?.group?.label);
  const SAMPLE_NAMES = axis.map((s) => shortNames[s.index]);
  const shortened = axis.some((s, i) => s.id !== SAMPLE_NAMES[i]);
  // The names slant at 45 degrees; the header is as tall as the longest of them.
  const HEADER_FONT = 9;
  const longestName = Math.max(0, ...SAMPLE_NAMES.map((name) => name.length)) * HEADER_FONT * MONO_ADVANCE;
  const GROUP_H = 8, GAP = 4, HEADER_H = Math.max(28, Math.ceil(longestName * Math.SQRT1_2) + 10);
  // Narrower columns before a scroll: at a fixed width the first group alone
  // filled the frame of a larger study, and nothing said a second one followed.
  const CELL_W = frame.width == null ? CELL_MAX
    : Math.max(CELL_MIN, Math.min(CELL_MAX, Math.floor((frame.width - LEFT - GENE_W) / N)));
  const cellsW = LEFT + CELL_W * N;
  const overflows = frame.width != null && cellsW + GENE_W > frame.width;
  const totalH = HEADER_H + GROUP_H + GAP + zData.length * CELL_H + 4;

  return (
    <div>
      <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 4 }}>
        Leading-edge genes, n={zData.length}.{' '}
        <span title={unitProvenance(popData)} style={{ cursor: 'help', borderBottom: '1px dotted currentColor' }}>
          {displayUnit(popData)}
        </span>, z-scored per gene{shortened && <span style={{ fontWeight: 400 }}>. Sample names are shortened; Download Excel has them in full</span>}
        {overflows && <span style={{ fontWeight: 400 }}>. Columns: {columnOrder(axis)}; scroll right for the rest</span>}
      </div>
      {/* Two drawings side by side: the cells scroll, and the gene names stay
          at the right edge however many samples there are. */}
      <div ref={frame.ref} className="le-heatmap-scroll" style={{ border: '1px solid var(--border)', overflowX: 'auto' }}
        // Only while it scrolls is it a Tab stop, so the arrow keys can move it.
        {...(overflows ? { role: 'region', 'aria-label': 'Leading-edge heatmap', tabIndex: 0 } : {})}>
        <div style={{ display: 'flex', width: 'max-content' }}>
        <svg width={cellsW} height={totalH} style={{ display: 'block', flex: 'none', overflow: 'visible', fontFamily: FONT_MONO }} role="img" aria-label="Leading edge gene heatmap">
          {/* Column headers */}
          {SAMPLE_NAMES.map((s, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: sample column position is the identity
            <g key={`${s}-${i}`}>
              <title>{`${axis[i].id} · ${axis[i].group?.label ?? 'Unassigned'}`}</title>
              <text
                x={LEFT + i * CELL_W + CELL_W / 2}
                y={HEADER_H - 2}
                fontSize={HEADER_FONT}
                textAnchor="start"
                transform={`rotate(-45, ${LEFT + i * CELL_W + CELL_W / 2}, ${HEADER_H - 2})`}
                fill="var(--text-muted)"
              >{s}</text>
            </g>
          ))}

          {/* Group colour bar — one cell per sample, coloured by its group. */}
          {axis.map((s, i) => (
            <rect
              // biome-ignore lint/suspicious/noArrayIndexKey: sample column position is the identity
              key={`grp-${s.id}-${i}`}
              x={LEFT + i * CELL_W} y={HEADER_H} width={CELL_W} height={GROUP_H} fill={groupColor(s.group)}
            ><title>{s.id} · {s.group?.label ?? 'Unassigned'}</title></rect>
          ))}

          {/* Heatmap cells — dropped-sample slots render as hatched grey */}
          {zData.map(({ gene, values, z }, gi) => {
            const y = HEADER_H + GROUP_H + GAP + gi * CELL_H;
            return (
              <g key={gene}>
                {z.map((zv, si) => {
                  const missing = zv == null;
                  return (
                    <rect
                      // biome-ignore lint/suspicious/noArrayIndexKey: cell column position is the identity
                      key={`${gene}-${si}`}
                      x={LEFT + si * CELL_W}
                      y={y}
                      width={CELL_W - 1}
                      height={CELL_H - 1}
                      fill={missing ? '#e5e7eb' : zToColor(zv)}
                      stroke={missing ? '#9ca3af' : 'none'}
                      strokeDasharray={missing ? '2,2' : 'none'}
                    >
                      <title>{gene} · {axis[si]?.id ?? SAMPLE_NAMES[si] ?? si} · {missing ? 'dropped from QC' : `${(values[si] ?? 0).toFixed(1)} · z: ${(zv ?? 0).toFixed(2)}`}</title>
                    </rect>
                  );
                })}
              </g>
            );
          })}
        </svg>
        <PinnedGenes width={GENE_W} height={totalH} headerH={HEADER_H} layoutKey={`${frame.width}/${cellsW}/${GENE_W}`}>
          {zData.map(({ gene, de }, gi) => (
            <g key={gene}>
              <title>{`${gene} · log₂FC ${fmtSigned(de.logFC, 3)} · FDR ${fmtFDR(de.FDR)}`}</title>
              <text
                x={4}
                y={HEADER_H + GROUP_H + GAP + gi * CELL_H + CELL_H / 2 + 4}
                fontSize={GENE_FONT}
                fill={directionTextColor(effectDirection(de.logFC), significanceTier(de.FDR, de.PValue))}
                fontWeight={500}
              >{gene}</text>
            </g>
          ))}
        </PinnedGenes>
        </div>
      </div>
      {/* Color scale legend */}
      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 4, marginTop: 4, fontSize: 9, color: 'var(--text-muted)', fontFamily: FONT_MONO }}>
        <span>−2</span>
        <svg width={80} height={10} role="img" aria-label="Heatmap color scale from −2 to +2">
          <defs>
            <linearGradient id="hm-grad" x1="0" x2="1" y1="0" y2="0">
              <stop offset="0%" stopColor="#4C78A8" />
              <stop offset="50%" stopColor="#ffffff" />
              <stop offset="100%" stopColor="#E45756" />
            </linearGradient>
          </defs>
          <rect x={0} y={0} width={80} height={10} fill="url(#hm-grad)" stroke="var(--border)" strokeWidth={0.5} />
        </svg>
        <span>+2 (z-score)</span>
        {legendGroups.map((group) => (
          <span key={group.key} style={{ marginLeft: 8 }}>
            <span style={{ display: 'inline-block', width: 8, height: 8, background: group.color, marginRight: 2, verticalAlign: 'middle' }} /> {group.label}
          </span>
        ))}
      </div>
    </div>
  );
}
