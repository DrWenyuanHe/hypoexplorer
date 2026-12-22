import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { fmtP, fmtFDR, fmtSigned } from '../utils/format';
import { UP_COLOR, DOWN_COLOR, FONT_MONO, FONT_SANS } from '../styles/constants';
import type { GeneDERecord, PathwayRecordWithDb, PopData } from '../types';

interface RunningScorePlotProps {
  pathway: PathwayRecordWithDb;
  popData: PopData;
}

interface ScorePoint { x: number; y: number }
interface ScoreTick { gene: string; rank: number; logfc: number }

/** The drawing's own width. A wider panel enlarges it; a narrower one gets a narrower drawing. */
const FULL_W = 560;
/** The smallest the plot's words are drawn, in screen pixels, at any panel width. */
const MIN_TEXT = 10;

/** The width the plot has, in pixels; FULL_W until it is measured. */
function usePlotWidth(drawn: boolean) {
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(FULL_W);
  useLayoutEffect(() => {
    const el = frame.current;
    if (!drawn || !el) return undefined;
    const measure = () => { if (el.clientWidth > 0) setWidth(el.clientWidth); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [drawn]);
  return { frame, width };
}

export function RunningScorePlot({ pathway, popData }: RunningScorePlotProps) {
  const { leadingEdge, NES, padj, pval, size } = pathway;

  const { pts, minES, maxES, ticks } = useMemo<{
    pts: ScorePoint[];
    minES: number;
    maxES: number;
    ticks: ScoreTick[];
  }>(() => {
    if (!leadingEdge?.length || !popData) return { pts: [], minES: 0, maxES: 0, ticks: [] };

    const leSet = new Set(leadingEdge);
    const leDE = leadingEdge.map((g) => popData.deByGene[g])
      .filter((d): d is GeneDERecord => !!d);
    const NR = leDE.reduce((s, d) => s + Math.abs(d.rank_score ?? 0), 0) || 1;
    // Miss decrement divides by the misses actually walked below: de rows NOT
    // in the leading edge. leDE.length (leading-edge genes present in de), not
    // leSet.size — a leading-edge gene absent from de never hits the else
    // branch, and counting it would deflate every miss step.
    const NMiss = popData.de.length - leDE.length || 1;

    let es = 0, minES = 0, maxES = 0;
    const pts: ScorePoint[] = [];
    const ticks: ScoreTick[] = [];

    // Rank is the 1-based position in the rank-ordered DE table — the table is
    // sorted by rank (optimized bundles no longer ship a rankPos field).
    popData.de.forEach((d, i) => {
      const rank = i + 1;
      if (leSet.has(d.gene)) {
        es += Math.abs(d.rank_score ?? 0) / NR;
        ticks.push({ gene: d.gene, rank, logfc: d.logFC });
        pts.push({ x: rank, y: es });
      } else {
        es -= 1 / NMiss;
        // Downsample background: every 25th point
        if (i % 25 === 0) pts.push({ x: rank, y: es });
      }
      if (es < minES) minES = es;
      if (es > maxES) maxES = es;
    });

    return { pts, minES, maxES, ticks };
  }, [leadingEdge, popData]);

  const { frame, width } = usePlotWidth(pts.length > 0);

  if (!pts.length) return null;

  // SVG layout. On a phone the drawing takes the panel's width instead of being
  // shrunk to it, which printed its labels at 4 to 5px.
  const VW = Math.max(240, Math.min(FULL_W, width)), VH = 164;
  const fontSize = Math.max(8, MIN_TEXT / (width / VW));
  const ML = Math.ceil(24 + 5 * fontSize * 0.6), MR = 12, MT = 6, MB = 28;
  const TICK_H = 18; // top area for gene ticks
  const plotY = MT + TICK_H;
  const plotH = VH - plotY - MB;
  const plotW = VW - ML - MR;
  const nGenes = popData.de.length;

  // Y range: pad 10%
  const yRange = (maxES - minES) || 1;
  const yLo = minES - yRange * 0.08;
  const yHi = maxES + yRange * 0.08;

  const toX = (rank: number) => ML + ((rank - 1) / Math.max(1, nGenes - 1)) * plotW;
  const toY = (es: number) => plotY + plotH - ((es - yLo) / (yHi - yLo)) * plotH;
  const zeroY = toY(0);
  // The enrichment score is the running sum's largest deviation from zero in
  // the direction of NES: its maximum for a pathway enriched at the top of
  // the ranking (NES > 0), its minimum for one enriched at the bottom. The
  // dashed line marks that extreme, in the direction's colour.
  const enrichedUp = !(NES < 0);
  const peakES = enrichedUp ? maxES : minES;
  const peakY = toY(peakES);
  const peakColor = enrichedUp ? UP_COLOR : DOWN_COLOR;

  // Build polyline points string (downsampled)
  const polyPts = pts.map((p) => `${toX(p.x).toFixed(1)},${toY(p.y).toFixed(1)}`).join(' ');

  // Y-axis ticks: the enrichment score, zero, and the curve's other extreme,
  // each only where it has room. The other extreme is often a hair from zero,
  // and the two numbers were printed over each other.
  const yTicks: Array<{ label: string; v: number; y: number }> = [];
  for (const [label, v] of [['peak', peakES], ['zero', 0], ['other', enrichedUp ? minES : maxES]] as const) {
    const y = toY(v);
    if (yTicks.every((t) => Math.abs(t.y - y) >= fontSize * 1.2)) yTicks.push({ label, v, y });
  }
  // The comparison's name goes under the axis where it fits; the panel around the plot names it too.
  const fullXLabel = `Ranked genes (${popData.contrast?.label ?? 'active comparison'})`;
  const xLabel = fullXLabel.length * fontSize * 0.55 <= plotW ? fullXLabel : 'Ranked genes';

  return (
    <div ref={frame} style={{ marginTop: 14 }}>
      {/* Above the plot, not in it: inside, the box covered the end of the
          curve, which is where a pathway enriched at the bottom peaks. */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 14px', marginBottom: 4, fontSize: 11, fontFamily: FONT_MONO, color: 'var(--text-muted)' }}>
        <span style={{ color: 'var(--text-primary)' }}>NES = {fmtSigned(NES, 3)}</span>
        <span>FDR = {fmtFDR(padj)}</span>
        <span><i>p</i> = {fmtP(pval)}</span>
        <span>n = {size} genes</span>
      </div>
      <svg
        width="100%"
        viewBox={`0 0 ${VW} ${VH}`}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label="GSEA running enrichment score plot"
        style={{ display: 'block', overflow: 'visible' }}
      >
        {/* Gene tick marks */}
        {ticks.map((t) => (
          <rect
            key={t.gene}
            x={toX(t.rank) - 0.5}
            y={MT}
            width={1.5}
            height={TICK_H - 2}
            fill={t.logfc > 0 ? UP_COLOR : DOWN_COLOR}
            opacity={0.8}
          >
            <title>{`${t.gene} · rank ${t.rank}, log₂FC ${t.logfc.toFixed(2)}`}</title>
          </rect>
        ))}

        {/* Plot background */}
        <rect x={ML} y={plotY} width={plotW} height={plotH} fill="var(--bg-app)" stroke="var(--border)" strokeWidth={0.5} />

        {/* Zero line */}
        <line x1={ML} y1={zeroY} x2={ML + plotW} y2={zeroY} stroke="var(--border-dark)" strokeWidth={0.5} />

        {/* The enrichment score: the curve's extreme in the direction of NES */}
        <line x1={ML} y1={peakY} x2={ML + plotW} y2={peakY} data-es-peak={peakES}
          stroke={peakColor} strokeWidth={1} strokeDasharray="4 2" />

        {/* Running score curve: ink, since the line is no direction itself */}
        <polyline points={polyPts} fill="none" stroke="var(--text-mono)" strokeWidth={1.5} strokeLinejoin="round" />

        {/* Y-axis */}
        <line x1={ML} y1={plotY} x2={ML} y2={plotY + plotH} stroke="var(--border-dark)" strokeWidth={0.5} />
        {yTicks.map(({ label, v, y }) => (
          <g key={label}>
            <line x1={ML - 3} y1={y} x2={ML} y2={y} stroke="var(--border-dark)" strokeWidth={0.5} />
            <text x={ML - 5} y={y + 3.5} fontSize={fontSize} textAnchor="end" fill="var(--text-muted)" fontFamily={FONT_MONO}>
              {v.toFixed(2)}
            </text>
          </g>
        ))}

        {/* Y-axis label */}
        <text
          x={10} y={plotY + plotH / 2}
          fontSize={Math.max(9, fontSize)} fill="var(--text-muted)" fontFamily={FONT_SANS}
          textAnchor="middle"
          transform={`rotate(-90, 10, ${plotY + plotH / 2})`}
        >Enrichment score</text>

        {/* X-axis label */}
        <text x={ML + plotW / 2} y={VH - 3} fontSize={Math.max(9, fontSize)} textAnchor="middle" fill="var(--text-muted)" fontFamily={FONT_SANS}>
          {xLabel}
        </text>
        {/* X-axis ticks */}
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const rank = Math.round(f * (nGenes - 1)) + 1;
          const x = toX(rank);
          return (
            <g key={f}>
              <line x1={x} y1={plotY + plotH} x2={x} y2={plotY + plotH + 3} stroke="var(--border-dark)" strokeWidth={0.5} />
              <text x={x} y={plotY + plotH + 11} fontSize={fontSize} textAnchor="middle" fill="var(--text-muted)" fontFamily={FONT_MONO}>
                {/* Below a thousand the rank itself: "0k" named no rank at all. */}
                {rank < 1000 ? String(rank) : `${(rank / 1000).toFixed(0)}k`}
              </text>
            </g>
          );
        })}
      </svg>
      <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 2, fontStyle: 'italic' }}>
        Running enrichment score · leading-edge approx. (n={leadingEdge.length} of {size} pathway genes)
      </div>
    </div>
  );
}
