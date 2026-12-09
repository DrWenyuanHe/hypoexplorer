// The volcano as a standalone figure: the Export menu's SVG and PNG.
//
// The plot on screen is a canvas of points under an SVG of axes, sized to the
// panel and coloured with the page's CSS variables, so a snapshot of it would
// carry the reader's window size, theme and tooltip. The figure is drawn again
// here instead, from the same points and the same cutoffs, at a fixed size on
// white, with literal colours and fonts (FONT_MONO stays a literal list for
// this reason) so the file looks the same wherever it is opened. Selected genes
// are drawn as the plot draws them, purple diamonds, and labelled.
//
// Pure apart from `svgToPng`, which needs a browser canvas.

import { niceTicks } from '../utils/axes';
import { fmtCutoff } from '../utils/format';
import { DOWN_COLOR, FONT_MONO, UP_COLOR } from '../styles/constants';
import { VOLCANO_SELECTED_COLOR } from './volcanoColors';
import type { VolcanoPoint } from '../types';

const SANS = 'Hanken Grotesk, Source Sans 3, Helvetica, Arial, sans-serif';
const INK = '#1f2328';
const MUTED = '#57606a';
const AXIS = '#8c959f';
const GREY = '#aaaaaa';
/** Selected genes past this many are drawn but not labelled: labels would cover the plot. */
export const FIGURE_LABEL_CAP = 30;

export interface VolcanoFigureInput {
  points: readonly VolcanoPoint[];
  metric: 'pval' | 'fdr';
  logFCThresh: number;
  /** The significance cutoff on the −log10 scale. */
  sigThresh: number;
  selectedGenes: readonly string[];
  caseLabel: string;
  baselineLabel: string;
  /** The figure's title line: the study, the population and the comparison. */
  title: string;
  /** A line under the title: the data source, so a pasted figure still says where it came from. */
  subtitle?: string;
  width?: number;
  height?: number;
}

const esc = (text: string): string => text
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Numbers short enough for a file of thousands of points, exact enough for print. */
const n = (v: number): string => (Math.round(v * 10) / 10).toString();

/** The volcano as an SVG document. */
export function volcanoFigureSvg(input: VolcanoFigureInput): string {
  const {
    points, metric, logFCThresh, sigThresh, selectedGenes, caseLabel, baselineLabel, title, subtitle,
    width = 760, height = 560,
  } = input;
  const M = { top: subtitle ? 78 : 62, right: 24, bottom: 52, left: 62 };
  const chartW = width - M.left - M.right;
  const chartH = height - M.top - M.bottom;
  const y = (pt: VolcanoPoint) => (metric === 'pval' ? pt.yPval : pt.yFdr);

  // The plot's own domain rule (VolcanoPlot): symmetric x floored at ±5, y to
  // the highest point or the cutoff, whichever is higher, with headroom.
  let lo = 0, hi = 0, yMax = 0;
  for (const pt of points) {
    if (pt.logfc < lo) lo = pt.logfc;
    if (pt.logfc > hi) hi = pt.logfc;
    if (y(pt) > yMax) yMax = y(pt);
  }
  const bound = Math.max(Math.abs(lo), Math.abs(hi), 5) * 1.05;
  const yDom = (Math.max(yMax, sigThresh) || 1) * 1.08;
  const sx = (v: number) => M.left + ((v + bound) / (2 * bound)) * chartW;
  const sy = (v: number) => M.top + (1 - v / yDom) * chartH;

  const selected = new Set(selectedGenes);
  const grey: string[] = [];
  const up: string[] = [];
  const down: string[] = [];
  const marked: VolcanoPoint[] = [];
  let upCount = 0, downCount = 0;
  for (const pt of points) {
    const passes = Math.abs(pt.logfc) > logFCThresh && y(pt) > sigThresh;
    if (passes) { if (pt.logfc > 0) upCount++; else downCount++; }
    if (selected.has(pt.gene)) { marked.push(pt); continue; }
    const dot = `<circle cx="${n(sx(pt.logfc))}" cy="${n(sy(y(pt)))}" r="${passes ? 2.6 : 1.6}"/>`;
    if (!passes) grey.push(dot);
    else if (pt.logfc > 0) up.push(dot);
    else down.push(dot);
  }

  const sigName = metric === 'pval' ? 'p' : 'FDR';
  const xTicks = niceTicks(-bound, bound, 8);
  const yTicks = niceTicks(0, yDom, 5);
  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${esc(SANS)}">`);
  out.push(`<title>${esc(title)}</title>`);
  out.push(`<rect width="${width}" height="${height}" fill="#ffffff"/>`);
  out.push(`<text x="${M.left}" y="24" font-size="15" font-weight="600" fill="${INK}">${esc(title)}</text>`);
  if (subtitle) out.push(`<text x="${M.left}" y="42" font-size="11" fill="${MUTED}">${esc(subtitle)}</text>`);
  // The key line, as the plot's own top line says it.
  const keyY = M.top - 12;
  out.push(`<text x="${M.left}" y="${keyY}" font-size="12" fill="${MUTED}">`
    + `<tspan fill="${UP_COLOR}">●</tspan> <tspan fill="${INK}">${upCount.toLocaleString('en-US')} up in ${esc(caseLabel)}</tspan>`
    + `   <tspan fill="${DOWN_COLOR}">●</tspan> <tspan fill="${INK}">${downCount.toLocaleString('en-US')} down</tspan>`
    + `   of ${points.length.toLocaleString('en-US')} genes · ${esc(sigName)} &lt; ${esc(fmtCutoff(10 ** -sigThresh))}`
    + `${logFCThresh > 0 ? ` · |log₂FC| &gt; ${+logFCThresh.toFixed(2)}` : ''}`
    + `${marked.length ? `   <tspan fill="${VOLCANO_SELECTED_COLOR}">◆ ${marked.length.toLocaleString('en-US')} selected</tspan>` : ''}</text>`);

  // Axes and ticks.
  const x0 = M.left, x1 = M.left + chartW, y0 = M.top, y1 = M.top + chartH;
  out.push(`<g stroke="${AXIS}" stroke-width="1"><line x1="${x0}" y1="${y1}" x2="${x1}" y2="${y1}"/><line x1="${x0}" y1="${y0}" x2="${x0}" y2="${y1}"/></g>`);
  out.push(`<g font-family="${esc(FONT_MONO)}" font-size="11" fill="${MUTED}">`);
  for (const t of xTicks) {
    out.push(`<line x1="${n(sx(t))}" y1="${y1}" x2="${n(sx(t))}" y2="${y1 + 4}" stroke="${AXIS}"/><text x="${n(sx(t))}" y="${y1 + 16}" text-anchor="middle">${t}</text>`);
  }
  for (const t of yTicks) {
    out.push(`<line x1="${x0 - 4}" y1="${n(sy(t))}" x2="${x0}" y2="${n(sy(t))}" stroke="${AXIS}"/><text x="${x0 - 7}" y="${n(sy(t) + 4)}" text-anchor="end">${t}</text>`);
  }
  out.push('</g>');
  out.push(`<text x="${n(M.left + chartW / 2)}" y="${height - 12}" text-anchor="middle" font-size="12" fill="${INK}">log₂ fold change (${esc(caseLabel)} / ${esc(baselineLabel)})</text>`);
  out.push(`<text transform="translate(16 ${n(M.top + chartH / 2)}) rotate(-90)" text-anchor="middle" font-size="12" fill="${INK}">−log₁₀(${metric === 'pval' ? 'p-value' : 'FDR'})</text>`);

  // Cutoff lines under the points, as on screen.
  out.push(`<g stroke="#bbbbbb" stroke-width="1" stroke-dasharray="4 3">`);
  out.push(`<line x1="${x0}" y1="${n(sy(sigThresh))}" x2="${x1}" y2="${n(sy(sigThresh))}"/>`);
  if (logFCThresh > 0) {
    out.push(`<line x1="${n(sx(logFCThresh))}" y1="${y0}" x2="${n(sx(logFCThresh))}" y2="${y1}"/>`);
    out.push(`<line x1="${n(sx(-logFCThresh))}" y1="${y0}" x2="${n(sx(-logFCThresh))}" y2="${y1}"/>`);
  }
  out.push('</g>');

  out.push(`<g fill="${GREY}" fill-opacity="0.35">${grey.join('')}</g>`);
  out.push(`<g fill="${UP_COLOR}" fill-opacity="0.8">${up.join('')}</g>`);
  out.push(`<g fill="${DOWN_COLOR}" fill-opacity="0.8">${down.join('')}</g>`);
  out.push(`<g fill="${VOLCANO_SELECTED_COLOR}" stroke="#ffffff" stroke-width="1.5">`);
  for (const pt of marked) {
    const cx = sx(pt.logfc), cy = sy(y(pt));
    out.push(`<path d="M${n(cx)} ${n(cy - 6)}L${n(cx + 6)} ${n(cy)}L${n(cx)} ${n(cy + 6)}L${n(cx - 6)} ${n(cy)}Z"/>`);
  }
  out.push('</g>');
  // Labels for the selected genes, beside each diamond on the side with room.
  if (marked.length > 0 && marked.length <= FIGURE_LABEL_CAP) {
    out.push(`<g font-family="${esc(FONT_MONO)}" font-size="11" fill="${INK}" stroke="#ffffff" stroke-width="3" paint-order="stroke" stroke-linejoin="round">`);
    for (const pt of marked) {
      const cx = sx(pt.logfc), cy = sy(y(pt));
      const right = cx < M.left + chartW * 0.75;
      out.push(`<text x="${n(cx + (right ? 9 : -9))}" y="${n(cy + 4)}" text-anchor="${right ? 'start' : 'end'}">${esc(pt.gene)}</text>`);
    }
    out.push('</g>');
  }
  out.push(`<text x="${x1}" y="${n(sy(sigThresh) - 4)}" text-anchor="end" font-family="${esc(FONT_MONO)}" font-size="10" fill="${MUTED}">${esc(sigName)} &lt; ${esc(fmtCutoff(10 ** -sigThresh))}</text>`);
  out.push('</svg>');
  return out.join('\n');
}

/**
 * An SVG document drawn onto a canvas at `scale` (2 for a print-ready PNG),
 * as a PNG data URL. Rejects when the browser cannot decode or draw it.
 */
export function svgToPng(svg: string, width: number, height: number, scale = 2): Promise<string> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) { reject(new Error('No 2D canvas to draw the figure on')); return; }
      ctx.scale(scale, scale);
      ctx.drawImage(image, 0, 0, width, height);
      resolve(canvas.toDataURL('image/png'));
    };
    image.onerror = () => reject(new Error('The figure could not be drawn as an image'));
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}
