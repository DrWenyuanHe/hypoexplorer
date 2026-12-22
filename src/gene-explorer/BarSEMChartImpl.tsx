// The recharts-backed implementation of BarSEMChart.
//
// Split out from BarSEMChart.tsx so that recharts (plus its d3 dependencies —
// 319 KB raw / 80 KB gzipped, the single largest chunk in the app) can be loaded
// on demand. This file is reached ONLY through the lazy wrapper in
// BarSEMChart.tsx; import it directly and you put recharts back on the landing
// page's critical path, which is exactly what the split exists to prevent.
//
import { useId, useLayoutEffect, useMemo, useRef, useState, type JSX } from 'react';
import {
  ComposedChart, Bar, XAxis, YAxis, ErrorBar,
  ReferenceLine, ResponsiveContainer, Cell, useXAxisTicks, useYAxisScale, ZIndexLayer, DefaultZIndexes,
  type XAxisTickContentProps,
} from 'recharts';
import { mean, std } from '../utils/math';
import { pToStar, fmtP } from '../utils/format';
import { getGroupedValues, getValuesForGroups } from '../utils/sampleValues';
import { niceTicks } from '../utils/axes';
import { formatAxisTick, resolveChartScale } from '../utils/chartScale';
import { useChartScale } from '../common/chartScaleStore';
import { FONT_MONO, FONT_SANS, NEUTRAL_TEXT_COLOR } from '../styles/constants';
import { BRACKET_LABEL, BRACKET_LEG, bracketHeadroom, placeBrackets, type BracketSpan } from './bracketLayout';
import { keepFigures, wordsFit, wrapInSlot } from './chartLabels';
import type { Group, PopData, ResolvedContrast } from '../types';

// Near-black "ink" for axes, bar edges, error bars and significance brackets.
// Bar + dot colours now come from the contrast's group definitions, not hardcoded
// Normal/Obese constants — the dot colour is a darkened shade of the group's bar
// colour so the raw-data dots stay readable on top of the bar.
const NATURE = { ink: '#1A1A1A' };

// Darken a hex colour (#rgb / #rrggbb) toward black for the raw-data dot overlay.
// Non-hex colours (e.g. hsl()) are returned unchanged so the dot still renders.
function darken(color: string, factor = 0.72): string {
  if (typeof color !== 'string' || color[0] !== '#') return color;
  let hex = color.slice(1);
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
  if (hex.length !== 6) return color;
  const r = Math.round(parseInt(hex.slice(0, 2), 16) * factor);
  const g = Math.round(parseInt(hex.slice(2, 4), 16) * factor);
  const b = Math.round(parseInt(hex.slice(4, 6), 16) * factor);
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

interface GroupDots {
  vals: number[];
  color: string;
}

/**
 * One significance bracket, already resolved to BAR POSITIONS.
 *
 * `from`/`to` are indices into the drawn bars rather than group keys, because
 * the overlay only ever sees bars: the key→index resolution belongs to the
 * component that decided the bar order. Where it goes is bracketLayout.ts's.
 */
interface Bracket extends BracketSpan {
  title?: string;
}

/** How the sample points of one chart are drawn. */
interface DotStyle {
  radius: number;
  /** How far a point reaches from its centre, its edge included. */
  reach: number;
  /** Share of the bar's width the points are spread over. */
  spread: number;
  ink: { stroke?: string; strokeWidth?: number; opacity: number };
  zIndex: number;
}
const DOTS: DotStyle = {
  radius: 3.5, reach: 3.9, spread: 0.54, ink: { stroke: 'white', strokeWidth: 0.8, opacity: 0.9 },
  // Recharts 3 paints its own series into z-index layers (bars at 300, error
  // bars at 400), and a plain child renders in the default layer BENEATH them,
  // so a dot inside a bar's height was hidden behind the bar. The scatter layer
  // draws every dot on top.
  zIndex: DefaultZIndexes.scatter,
};
/**
 * In a group of hundreds, full-size points merge into one patch over the bar's
 * top and its error bar. Small faint ones show where the samples crowd, and lie
 * under the error bar, which stays readable.
 */
const CROWD_DOTS: DotStyle = {
  radius: 1.5, reach: 1.5, spread: 0.8, ink: { opacity: 0.35 },
  zIndex: (DefaultZIndexes.bar + DefaultZIndexes.line) / 2,
};
/** A group with more samples than this is a crowd. */
const CROWD_SIZE = 30;

interface DotOverlayProps {
  /** Bar means and their SEM, in bar order. */
  means: number[];
  sems: number[];
  /** Pixel width of every bar (the Bar's barSize). */
  barSize: number;
  groupDots: GroupDots[];
  dots: DotStyle;
  brackets: Bracket[];
  /** Written across the plot when there is nothing to draw. */
  emptyNote: string | null;
}

// ─── Bar chart dot overlay ────────────────────────────────────────────────────
// groupDots is [{ vals:number[], color }, ...] aligned to the bars, one entry per
// bar — two for a contrast chart, one per design cell for a multi-condition one.
//
// Rendered as a chart child so it can read the chart's own axes: each bar is
// centred on its x tick (interval={0} gives every bar one, and ticks are indexed,
// so duplicate group labels still resolve) and is barSize wide; heights come from
// the y scale. The bars rise from 0, which the y domain always contains.
function DotOverlay({ means, sems, barSize, groupDots, dots, brackets, emptyNote }: DotOverlayProps) {
  const ticks = useXAxisTicks();
  const yScale = useYAxisScale();
  if (!ticks?.length || !yScale) return null;
  const toY = (val: number) => yScale(val) ?? Number.NaN;

  const zeroY = toY(0);
  const bars = means.flatMap((value, i) => {
    const center = ticks.find((tick) => tick.index === i)?.coordinate;
    if (center === undefined) return [];
    const top = toY(value);
    return [{ x: center - barSize / 2, width: barSize, y: Math.min(top, zeroY), height: Math.abs(top - zeroY) }];
  });
  if (bars.length !== means.length) return null;
  if (emptyNote) {
    return (
      <text x={(bars[0].x + bars[bars.length - 1].x + barSize) / 2} y={zeroY - PLOT_HEIGHT / 2} textAnchor="middle"
        fontFamily={FONT_SANS} fontSize={12} fontStyle="italic" fill={NEUTRAL_TEXT_COLOR}>{emptyNote}</text>
    );
  }

  const offsetsFor = (n: number): number[] => {
    if (n <= 1) return [0];
    if (n === 2) return [-0.2, 0.2];
    if (n === 3) return [-0.27, 0, 0.27];
    // Even spacing for 4+ (unlikely but safe).
    const step = dots.spread / (n - 1);
    return Array.from({ length: n }, (_, i) => -dots.spread / 2 + i * step);
  };
  const points: JSX.Element[] = [];

  bars.forEach((bar, gi) => {
    const group = groupDots[gi];
    const vals = group?.vals ?? [];
    const color = group?.color;
    const offs = offsetsFor(vals.length);
    vals.forEach((v, i) => {
      if (v == null) return;
      points.push(
        <circle
          // biome-ignore lint/suspicious/noArrayIndexKey: scatter dot position within a fixed-order group is the identity
          key={`${color}-${gi}-${i}`}
          cx={bar.x + bar.width * (0.5 + offs[i])}
          cy={toY(v)}
          r={dots.radius}
          fill={color}
          {...dots.ink}
        />,
      );
    });
  });

  // Significance brackets. Each one clears everything drawn for the bars it
  // spans (bar, error bar, points) and every bracket already placed under it.
  const columns = bars.map((bar, i) => ({
    center: bar.x + bar.width / 2,
    halfWidth: bar.width / 2,
    top: Math.min(
      bar.y,
      sems[i] > 0 ? toY(means[i] + sems[i]) : bar.y,
      ...(groupDots[i]?.vals ?? []).map((v) => toY(v) - dots.reach),
    ),
  }));
  const marks: JSX.Element[] = [];
  for (const { span, x1, x2, y } of placeBrackets(columns, brackets)) {
    // The asterisks hang near the top of their line box and "ns" stands on its
    // baseline, so each is set to sit the same 3px over the line.
    const stars = /^\*+$/.test(span.label);
    marks.push(
      <g key={`bracket-${span.from}-${span.to}`} className="bar-bracket">
        {span.title && <title>{span.title}</title>}
        {/* The whole bracket answers the pointer, not only its hairlines. */}
        {span.title && (
          <rect x={x1} y={y - BRACKET_LABEL} width={x2 - x1} height={BRACKET_LABEL + BRACKET_LEG} fill="none" pointerEvents="all" />
        )}
        <line x1={x1} y1={y + BRACKET_LEG} x2={x1} y2={y} stroke={NATURE.ink} strokeWidth={0.8} />
        <line x1={x1} y1={y} x2={x2} y2={y} stroke={NATURE.ink} strokeWidth={0.8} />
        <line x1={x2} y1={y} x2={x2} y2={y + BRACKET_LEG} stroke={NATURE.ink} strokeWidth={0.8} />
        <text x={(x1 + x2) / 2} y={stars ? y + 3 : y - 3} textAnchor="middle"
          fontFamily={FONT_SANS} fill={NATURE.ink}
          fontSize={stars ? 15 : 11} fontStyle={stars ? 'normal' : 'italic'}>
          {span.label}
        </text>
      </g>,
    );
  }

  return (
    <>
      <ZIndexLayer zIndex={dots.zIndex}><g className="bar-dot-overlay">{points}</g></ZIndexLayer>
      <ZIndexLayer zIndex={DefaultZIndexes.scatter}><g>{marks}</g></ZIndexLayer>
    </>
  );
}

// ─── X-axis labels ────────────────────────────────────────────────────────────
// Long study group labels would collide on one line, so every tick wraps to its
// bar's slot and the axis grows by the lines it needs: the plot keeps its
// height rather than being squeezed by the labels.

/** Chart margins and y-axis width, shared by the layout and the slot estimate. */
const MARGIN = { top: 28, right: 16, left: 36, bottom: 16 };
/** Height of the plot itself, whatever is written over and under it. */
const PLOT_HEIGHT = 134;
const Y_AXIS_WIDTH = 38;
/** The left margin when the labels need the width more than the air does. */
const TIGHT_LEFT = 6;
/** Assumed chart width before the container reports its size (a grid cell; a multi-condition one is wider). */
const FALLBACK_CHART_WIDTH = { arms: 300, conditions: 360 };
/** Group names never go smaller than this to fit. */
const MIN_TICK_FONT = 10;

interface TickLayout {
  /** The lines under each bar, ending in its n. */
  lines: string[][];
  /** Font size of the last line: the multi-condition chart's n is smaller and quieter. */
  countSize: number | null;
  fontSize: number;
  marginLeft: number;
}

const lineHeight = (fontSize: number) => Math.round(fontSize * 1.2);

/** A mean or SEM in the chart's description: four figures say as much as the drawing does. */
const fmtValue = (value: number) => `${Math.abs(value) >= 1000 ? Math.round(value) : +value.toPrecision(4)}`;

// Each bar owns an equal share of the plot width; a label wraps to it, less a
// little air so neighbouring labels never touch.
const slotWidth = (chartWidth: number, marginLeft: number, bars: number, air: number) =>
  Math.max(16, (chartWidth - marginLeft - MARGIN.right - Y_AXIS_WIDTH) / Math.max(1, bars) - air);

/**
 * How the group names fit under their bars. A name with a word wider than its
 * slot ("Constitutionally" in a narrow compare column) would run into its
 * neighbour, so such a chart first gives the plot its spare left margin, then
 * takes a smaller size, then less air, and only then breaks the word.
 *
 * The two-arm chart wraps "<label> (n=<n>)" as one string, so a short label is
 * the same single line it always was; a label cut at the line limit keeps its
 * n on a line of its own. The multi-condition chart always puts n there: four
 * labelled conditions on a single line collide at any readable font size.
 */
function layoutTicks(groups: Array<{ label: string; n: number }>, chartWidth: number, multiCondition: boolean): TickLayout {
  const base = groups.length > 2 ? MIN_TICK_FONT : 12;
  const texts = groups.map((g) => (multiCondition ? g.label : `${g.label} (n=${g.n})`));
  const option = (marginLeft: number, fontSize: number, air = 8) =>
    ({ marginLeft, fontSize, slot: slotWidth(chartWidth, marginLeft, groups.length, air) });
  const options = [option(MARGIN.left, base)];
  for (let size = base; size >= MIN_TICK_FONT; size--) options.push(option(TIGHT_LEFT, size));
  options.push(option(TIGHT_LEFT, MIN_TICK_FONT, 4));
  const { marginLeft, fontSize, slot } =
    options.find((o) => texts.every((t) => wordsFit(t, o.slot, o.fontSize))) ?? options[options.length - 1];
  const lines = groups.map((g, i) => {
    if (multiCondition) return [...wrapInSlot(g.label, slot, fontSize), `n=${g.n}`];
    const whole = wrapInSlot(texts[i], slot, fontSize);
    return whole[whole.length - 1].endsWith('…') ? [...wrapInSlot(g.label, slot, fontSize), `(n=${g.n})`] : whole;
  });
  return { lines, fontSize, marginLeft, countSize: multiCondition ? fontSize - 1 : null };
}

/** Height the x-axis needs for its tallest tick. */
function axisHeight({ lines, countSize, fontSize }: TickLayout, maxLines = Math.max(...lines.map((l) => l.length))): number {
  const labelLines = countSize == null ? maxLines : maxLines - 1;
  return 4 + labelLines * lineHeight(fontSize) + (countSize == null ? 0 : lineHeight(countSize)) + 4;
}

interface WrappedTickProps {
  // Injected by recharts: `index` is the tick's position along the axis.
  // Recharts types the geometry as number | string.
  x?: number | string;
  y?: number | string;
  index?: number;
  payload?: { value?: unknown };
  layout: TickLayout;
}

function WrappedTick({ x: rawX = 0, y: rawY = 0, index = 0, payload, layout }: WrappedTickProps) {
  const x = Number(rawX), y = Number(rawY);
  const { fontSize, countSize } = layout;
  const lines = layout.lines[index] ?? [];
  return (
    <g>
      {/* The full name, where the line limit cut it. */}
      {lines.some((line) => line.endsWith('…')) && <title>{String(payload?.value ?? '')}</title>}
      <text x={x} y={y} textAnchor="middle" fill={NATURE.ink} fontFamily={FONT_SANS}>
        {lines.map((line, i) => {
          const count = countSize != null && i === lines.length - 1;
          const size = count ? countSize : fontSize;
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: a wrapped line's position is its identity
            <tspan key={i} x={x} dy={lineHeight(size)} fontSize={size} opacity={count ? 0.75 : undefined}>{line}</tspan>
          );
        })}
      </text>
    </g>
  );
}

/**
 * One bracket the CALLER asks for, named by group key.
 *
 * Callers know contrasts, not bar positions, so this is the shape they speak;
 * the component resolves the keys against the bar order it drew and silently
 * drops a comparison naming a group that is not on screen.
 */
export interface ChartComparison {
  from: string;
  to: string;
  /** Null when this comparison has no result for the gene: nothing is bracketed. */
  star: string | null;
  /**
   * The contrast's label and its stats: the bracket's hover text, and a line of
   * the list a press on the chart opens (a finger cannot hover).
   */
  title?: string;
}

export interface BarSEMChartProps {
  gene: string;
  onRemove?: (() => void) | null;
  popData: PopData;
  popLabel?: string;
  onShowPathways?: ((gene: string) => void) | null;
  contrast?: ResolvedContrast | null;
  /**
   * Draw THESE groups, in this order, instead of the contrast's two arms — the
   * multi-condition view's axis (e.g. GSE135639's four diet × age cells).
   * Omitted, the chart is exactly the two-arm contrast chart it has always been.
   */
  groups?: Array<Group | null | undefined> | null;
  /**
   * Significance brackets to draw. Omitted, the chart draws its historical
   * single bracket across the two arms from the active contrast's p-value. Pass
   * one entry per comparison worth annotating (a factorial design has several,
   * each from its OWN contrast's DE table — the active contrast's p-value says
   * nothing about the other three).
   */
  comparisons?: ChartComparison[] | null;
}

// Default export: React.lazy in the wrapper requires one.
export default function BarSEMChartImpl({
  gene, onRemove, popData, popLabel, onShowPathways, contrast, groups, comparisons,
}: BarSEMChartProps) {
  // Single per-sample value seam. Two arms from the active contrast by default;
  // an explicit `groups` list swaps the axis without touching the read rule —
  // each entry carries that group's REAL sample values (nulls already dropped) + n.
  const activeContrast = contrast ?? popData.contrast;
  const multiCondition = (groups?.length ?? 0) > 0;
  const series = multiCondition
    ? getValuesForGroups(popData, gene, groups)
    : getGroupedValues(popData, gene, activeContrast);
  const shown = series.length
    ? series
    : [{ key: '', label: '', color: NATURE.ink, values: [], n: 0 },
       { key: '', label: '', color: NATURE.ink, values: [], n: 0 }];

  // The y-axis scale is one GLOBAL pick (chartScaleStore) resolved against THIS
  // dataset's deposited unit, so the same pick reads four ways across a grid of
  // mixed units and a chart that cannot honour it falls back and says so.
  //
  // The transform is applied here, once, because everything below reads the
  // PLOTTED values — bar means, error bars, dots, the y domain. Aggregating
  // after it is the point: a log2 axis whose bar is the log of the arithmetic
  // mean is a linear chart with relabelled ticks.
  const scale = useChartScale();
  const scaleView = resolveChartScale(popData.expressionUnit, scale);
  const drawn = shown.map((g) => ({ ...g, values: g.values.map(scaleView.transform) }));

  const stats = drawn.map((g) => {
    const m = mean(g.values);
    return { m, sem: g.values.length > 1 ? std(g.values) / Math.sqrt(g.values.length) : 0 };
  });
  // No DE row means the comparison has no result for this gene. That is not a
  // p of 1: the chart then names the gap and draws neither P nor a bracket.
  const de = popData.deByGene[gene];
  const undetected = !de && drawn.every((g) => g.n === 0);
  const allVals = drawn.flatMap((g) => g.values);
  // Centered log-expression values can be negative. Include zero, every sample
  // and both SEM bounds; retain the historical upper padding for positive data.
  const yMin = Math.min(0, ...stats.map((s) => s.m - s.sem), ...allVals) * 1.35;
  const yMax = Math.max(0, ...stats.map((s) => s.m + s.sem), ...allVals) * 1.35 || (yMin < 0 ? 0 : 1);

  // A tile appears with its bars already drawn: a scientific chart does not
  // grow in (DESIGN.md §7), and a later change (the scale toggle, a contrast
  // switch) redraws in place. So a download never meets a half-drawn frame.

  const canDrillDown = !!onShowPathways;
  const pathwayCount = useMemo(() => {
    if (!canDrillDown || !popData?.allPathways) return 0;
    let n = 0;
    for (const p of popData.allPathways) if (p.leadingEdge?.includes(gene)) n++;
    return n;
  }, [gene, popData.allPathways, canDrillDown]);

  const chartData = drawn.map((g, i) => ({
    name: g.label, n: g.n, mean: +stats[i].m.toFixed(3), sem: +stats[i].sem.toFixed(3),
  }));
  const colors = drawn.map((g) => g.color);
  const barSize = drawn.length > 2 ? 30 : 40;
  const groupDots: GroupDots[] = drawn.map((g) => ({ vals: g.values, color: darken(g.color) }));
  // One style for the whole chart, so its groups can be compared.
  const dots = drawn.some((g) => g.n > CROWD_SIZE) ? CROWD_DOTS : DOTS;

  // Bracket specs → bar indices. The default (no `comparisons`) is the historical
  // single bracket over the two arms, so every existing call site is untouched.
  // A bracket needs a result to state and values on both sides to compare.
  const indexOfKey = new Map(drawn.map((g, i) => [g.key, i]));
  const wanted: Array<{ from?: number; to?: number; label: string | null; title?: string }> = comparisons?.length
    ? comparisons.map((c) => ({ from: indexOfKey.get(c.from), to: indexOfKey.get(c.to), label: c.star, title: c.title }))
    : drawn.length > 1 ? [{ from: 0, to: 1, label: de ? pToStar(de.PValue) : null }] : [];
  const brackets = wanted.flatMap(({ from, to, label, title }): Bracket[] =>
    (from == null || to == null || label == null || !drawn[from].n || !drawn[to].n ? [] : [{ from, to, label, title }]));

  // Every comparison's exact statistics, for a finger or a keyboard: a bracket's
  // hover text reaches neither. The Statistics button and a press anywhere on
  // the chart open the same list.
  const statLines = (comparisons ?? []).flatMap((c) => (c.title ? [c.title] : []));
  const untested = undetected ? 0 : (comparisons ?? []).filter((c) => c.star == null).length;
  const [statsOpen, setStatsOpen] = useState(false);
  const statsId = useId();
  const toggleStats = () => setStatsOpen((open) => !open);

  // The labels wrap, and the axis takes its height, against the container's last
  // reported width. The tile is measured before its first paint, so the chart is drawn once at
  // the height it keeps: waiting for the container's first report drew it at
  // the fallback width and then moved everything under it by a wrapped line.
  // A tile with no width yet (jsdom, a hidden parent) keeps the fallback.
  // Measured again when the number of bars changes: the charts pop-up widens
  // its grid for the all-conditions view, and the tile with it.
  const [chartWidth, setChartWidth] = useState(multiCondition ? FALLBACK_CHART_WIDTH.conditions : FALLBACK_CHART_WIDTH.arms);
  const tileRef = useRef<HTMLDivElement>(null);
  const barCount = drawn.length;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new bar count is the trigger; the tile is read from the DOM
  useLayoutEffect(() => {
    const tile = tileRef.current;
    if (!tile || tile.clientWidth === 0) return;
    const style = getComputedStyle(tile);
    const width = tile.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
    if (width > 0) setChartWidth(width);
  }, [barCount]);
  const ticks = layoutTicks(drawn, chartWidth, multiCondition);
  const xAxisHeight = axisHeight(ticks);
  // The plot keeps one height. What the wrapped labels and the brackets need is
  // added around it, never taken from the bars: the y domain's own headroom
  // over the highest mark holds a bracket or two, and the margin the rest. It
  // is worked out for bars of equal height, so every gene's tile in a grid
  // keeps the same size. For the common single-line case the total is the
  // 200 px of the lazy wrapper's skeleton.
  const highest = Math.max(0, ...stats.map((s) => s.m + s.sem), ...allVals);
  const domainRoom = PLOT_HEIGHT * (yMax - highest) / (yMax - yMin);
  const barPitch = (chartWidth - ticks.marginLeft - MARGIN.right - Y_AXIS_WIDTH) / drawn.length;
  const marginTop = Math.max(MARGIN.top, Math.ceil(bracketHeadroom(drawn.length, barPitch, brackets) + dots.reach - domainRoom));
  const chartHeight = marginTop + PLOT_HEIGHT + MARGIN.bottom + xAxisHeight;

  // The drawing in words. A screen reader meets the drawing as one image, so
  // its name says all the drawing does: the groups with their means, the
  // result, and in the all-conditions chart each comparison's.
  const inWords = [
    `${gene}: ${undetected ? 'no detected expression' : `mean ± SEM in ${scaleView.unitLabel}`}`,
    ...(undetected ? [] : drawn.map((g, i) =>
      `${g.label} ${g.n ? `${fmtValue(stats[i].m)}${g.n > 1 ? ` ± ${fmtValue(stats[i].sem)}` : ''}` : 'no values'} (n=${g.n})`)),
    ...(undetected ? [] : multiCondition ? statLines : [de ? `P = ${fmtP(de.PValue)}` : 'not tested']),
  ].join('; ');

  return (
    <div ref={tileRef}
      style={{ position: 'relative', background: 'var(--bg-panel)', border: '1px solid var(--border)', padding: '8px 8px 4px' }}>
      {/* The tile's controls are left out of the PNG download: it is a figure. */}
      {onRemove && (
        <button type="button" className="icon-x"
          data-html2canvas-ignore="true"
          onClick={onRemove}
          aria-label={`Remove ${gene}`}
          title={`Remove ${gene}`}
          style={{ position: 'absolute', top: 4, right: 4, fontSize: 14, padding: '2px 4px' }}
        >×</button>
      )}
      <div style={{ fontSize: 12, fontWeight: 600, fontFamily: FONT_MONO, color: 'var(--text-primary)' }}>{gene}</div>
      <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>
        {popLabel || popData.meta?.label} ·{' '}
        <span title={scaleView.provenance} style={{ cursor: 'help', borderBottom: '1px dotted currentColor' }}>
          {scaleView.unitLabel}{scaleView.unavailable ? '†' : ''}
        </span>{' '}
        (mean ± SEM){multiCondition ? ` · ${drawn.length} conditions` : ''}
        {undetected ? <>{' · '}<span style={{ whiteSpace: 'nowrap' }}>not detected</span></>
          : multiCondition
            ? untested > 0 && ` · ${untested} of ${comparisons?.length} comparisons not tested`
            : <>{' · '}{/* One figure, one line: "7.4e-4" broke after its hyphen in a narrow tile. */}
              <span style={{ whiteSpace: 'nowrap' }}>{de ? `P = ${fmtP(de.PValue)}` : 'not tested'}</span></>}
        {statLines.length > 0 && !undetected && (
          <span data-html2canvas-ignore="true">{' '}
            <button type="button" className="inline-action" onClick={toggleStats}
              style={{ fontSize: 11, fontWeight: 500, padding: '0 6px', marginLeft: 2 }}
              aria-expanded={statsOpen} aria-controls={statsOpen ? statsId : undefined}
              aria-label={`Statistics for ${gene}`}>Statistics</button>
          </span>
        )}
      </div>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a larger press target for the Statistics button above, which is the keyboard and screen reader path */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: as above */}
      <div onClick={statLines.length > 0 && !undetected ? toggleStats : undefined}>
      <div role="img" aria-label={inWords}>
      <ResponsiveContainer width="100%" height={chartHeight}
        onResize={(width) => { if (width > 0) setChartWidth(width); }}>
        {/* No tooltip to walk with the arrow keys, so the drawing is not a tab
            stop: it took one, and drew a focus box when pressed. */}
        <ComposedChart accessibilityLayer={false} data={chartData} margin={{ ...MARGIN, left: ticks.marginLeft, top: marginTop }}>
          <XAxis dataKey="name"
            tick={(props: XAxisTickContentProps) => <WrappedTick {...props} layout={ticks} />}
            height={xAxisHeight}
            axisLine={{ stroke: NATURE.ink, strokeWidth: 0.8 }}
            tickLine={{ stroke: NATURE.ink, strokeWidth: 0.8 }}
            tickMargin={0}
            interval={0}
          />
          <YAxis
            domain={[yMin, yMax]}
            // Round, even steps: left to itself recharts labels the domain's own
            // ends, which are the data's extremes padded. With "interval" set it
            // draws them all, rather than measuring each label for a collision
            // these never have; that measuring froze Safari's engine on a grid.
            ticks={niceTicks(yMin, yMax, 3)}
            interval={0}
            // No scale to read where nothing was measured.
            tick={undetected ? false : { fontSize: 10, fontFamily: FONT_SANS, fill: NATURE.ink }}
            axisLine={{ stroke: NATURE.ink, strokeWidth: 0.8 }}
            tickLine={{ stroke: NATURE.ink, strokeWidth: 0.8 }}
            tickFormatter={formatAxisTick}
            width={Y_AXIS_WIDTH}
          />
          {/* Bars that can hang below zero need the level they hang from. */}
          {yMin < 0 && <ReferenceLine y={0} stroke={NATURE.ink} strokeWidth={0.8} />}
          <Bar dataKey="mean" barSize={barSize}
            isAnimationActive={false}
            radius={0} stroke={NATURE.ink} strokeWidth={0.75}>
            {chartData.map((d, i) => <Cell key={d.name || i} fill={colors[i]} />)}
            <ErrorBar dataKey="sem" isAnimationActive={false} width={6} strokeWidth={1.4} stroke={NATURE.ink} direction="y" />
          </Bar>
          <DotOverlay means={chartData.map((d) => d.mean)} sems={chartData.map((d) => d.sem)} barSize={barSize}
            groupDots={groupDots} dots={dots} brackets={brackets} emptyNote={undetected ? 'No detected expression' : null} />
        </ComposedChart>
      </ResponsiveContainer>
      </div>
      </div>
      {statsOpen && !undetected && (
        <ul id={statsId} data-html2canvas-ignore="true" className="motion-reveal"
          style={{ listStyle: 'none', margin: '4px 0', padding: 0, fontSize: 11, lineHeight: 1.5, color: 'var(--text-muted)', fontFamily: FONT_SANS }}>
          {statLines.map((line) => <li key={line}>{keepFigures(line)}</li>)}
        </ul>
      )}
      {/* A gene that leads no pathway has nothing to drill into: a muted line,
          not a button that opens an empty list. */}
      {canDrillDown && pathwayCount === 0 && (
        <div data-html2canvas-ignore="true"
          style={{ marginTop: 4, fontSize: 11, padding: '3px 8px', color: 'var(--text-muted)', fontFamily: FONT_SANS, textAlign: 'center' }}>
          No leading-edge pathways
        </div>
      )}
      {canDrillDown && pathwayCount > 0 && (
        <button type="button" className="btn"
          data-html2canvas-ignore="true"
          onClick={() => onShowPathways?.(gene)}
          style={{
            width: '100%', marginTop: 4, fontSize: 11, padding: '3px 8px',
            border: '1px solid var(--border)', borderRadius: 3,
            color: 'var(--text-muted)', fontFamily: FONT_SANS,
          }}
        >
          ⊞ {pathwayCount} pathway{pathwayCount !== 1 ? 's' : ''} as leading gene
        </button>
      )}
    </div>
  );
}
