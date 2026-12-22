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
import { labelWidth, wrapInSlot } from './chartLabels';
import { VOLCANO_SELECTED_COLOR } from './volcanoColors';
import type { VolcanoPoint } from '../types';

// Quoted: a name with a digit for a word is not valid CSS bare, and one such
// name makes the browser drop the whole list and set the figure in Times.
const SANS = "'Hanken Grotesk', 'Source Sans 3', Helvetica, Arial, sans-serif";
/**
 * Text here is measured in the page's own face, but the file is usually read
 * where that face is not installed, and Arial, bold above all, is wider.
 */
const FACE_SLACK = 1.15;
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

interface Box { x0: number; y0: number; x1: number; y1: number }

/** The area two boxes share; 0 when they are apart. */
const overlap = (a: Box, b: Box): number =>
  Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));

/** Width of one figure character at the labels' 11px. */
const MONO_CHAR = 6.6;
/** Reach of a selected gene's diamond, its white edge included. */
const DIAMOND = 7;

interface PlacedLabel { x: number; y: number; anchor: 'start' | 'middle' | 'end' }

/**
 * Where each selected gene's name goes: beside its diamond, on the side with
 * room, unless that covers another name, a diamond, `taken` or the plot's edge.
 * Then the other side is tried, above, below and the four corners. In a crowd
 * with no clear place the name goes where it covers the least.
 */
function placeLabels(marks: ReadonlyArray<{ x: number; y: number; text: string }>, plot: Box, taken: readonly Box[]): PlacedLabel[] {
  const diamonds = marks.map((m): Box => ({ x0: m.x - DIAMOND, y0: m.y - DIAMOND, x1: m.x + DIAMOND, y1: m.y + DIAMOND }));
  const placed: Box[] = [];
  return marks.map(({ x, y, text }) => {
    const width = text.length * MONO_CHAR;
    const at = (dx: number, dy: number, anchor: PlacedLabel['anchor']) => {
      const left = anchor === 'start' ? x + dx : anchor === 'end' ? x + dx - width : x - width / 2;
      return { label: { x: x + dx, y: y + dy, anchor }, box: { x0: left, y0: y + dy - 9, x1: left + width, y1: y + dy + 2 } };
    };
    const right = at(9, 4, 'start'), left = at(-9, 4, 'end');
    const options = [
      ...(x < plot.x0 + (plot.x1 - plot.x0) * 0.75 ? [right, left] : [left, right]),
      at(0, -10, 'middle'), at(0, 18, 'middle'),
      at(7, -8, 'start'), at(7, 16, 'start'), at(-7, -8, 'end'), at(-7, 16, 'end'),
    ];
    const covers = ({ box }: (typeof options)[number]) => {
      const area = width * 11;
      const inside = overlap(box, { ...plot, y1: plot.y1 + DIAMOND });
      return [...diamonds, ...placed, ...taken].reduce((sum, other) => sum + overlap(box, other), area - inside);
    };
    let best = options[0], least = covers(best);
    for (const option of options.slice(1)) {
      if (least < 0.5) break;
      const cost = covers(option);
      if (cost < least) { best = option; least = cost; }
    }
    placed.push(best.box);
    return best.label;
  });
}

/** The volcano as an SVG document. */
export function volcanoFigureSvg(input: VolcanoFigureInput): string {
  const {
    points, metric, logFCThresh, sigThresh, selectedGenes, caseLabel, baselineLabel, title, subtitle,
    width = 760, height = 560,
  } = input;
  const M = { top: 0, right: 24, bottom: 52, left: 62 };
  const chartW = width - M.left - M.right;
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

  // What passes, counted before anything is drawn: the counts are in the key.
  const selected = new Set(selectedGenes);
  const passes = (pt: VolcanoPoint) => Math.abs(pt.logfc) > logFCThresh && y(pt) > sigThresh;
  const marked = points.filter((pt) => selected.has(pt.gene));
  const passing = points.filter(passes);
  const upCount = passing.filter((pt) => pt.logfc > 0).length;
  const downCount = passing.length - upCount;

  // The text over the plot, each part on as many lines as it needs. The plot
  // starts under it.
  const sigName = metric === 'pval' ? 'p' : 'FDR';
  const cutoff = `${sigName} < ${fmtCutoff(10 ** -sigThresh)}`;
  const wrap = (text: string, fontSize: number) => wrapInSlot(text, chartW / FACE_SLACK, fontSize)
    // A separator at the end of a line, or the start of the next, separates nothing.
    .map((part) => part.replace(/^· | ·$/g, ''));
  // The key, as the plot's own top line says it, or on two lines where the
  // case group's name is long.
  const count = (mark: string, text: string) => `<tspan fill="${mark}">●</tspan> <tspan fill="${INK}">${esc(text)}</tspan>`;
  const counts = `${count(UP_COLOR, `${upCount.toLocaleString('en-US')} up in ${caseLabel}`)}   ${count(DOWN_COLOR, `${downCount.toLocaleString('en-US')} down`)}`;
  const basis = `of ${points.length.toLocaleString('en-US')} genes · ${esc(cutoff)}`
    + `${logFCThresh > 0 ? ` · |log₂FC| &gt; ${+logFCThresh.toFixed(2)}` : ''}`
    + `${marked.length ? `   <tspan fill="${VOLCANO_SELECTED_COLOR}">◆ ${marked.length.toLocaleString('en-US')} selected</tspan>` : ''}`;
  const key = `${counts}   ${basis}`;
  const keyLines = labelWidth(key.replace(/<[^>]*>/g, ''), 12) * FACE_SLACK <= chartW ? [key] : [counts, basis];

  const head: string[] = [];
  let headY = 24;
  const line = (attrs: string, content: string, next: number) => {
    head.push(`<text x="${M.left}" y="${headY}" ${attrs}>${content}</text>`);
    headY += next;
  };
  for (const text of wrap(title, 15)) line(`font-size="15" font-weight="600" fill="${INK}"`, esc(text), 18);
  for (const text of subtitle ? wrap(subtitle, 11) : []) line(`font-size="11" fill="${MUTED}"`, esc(text), 14);
  headY += subtitle ? 10 : 8;
  for (const content of keyLines) line(`font-size="12" fill="${MUTED}"`, content, 16);
  M.top = headY - 4;

  const chartH = height - M.top - M.bottom;
  const sx = (v: number) => M.left + ((v + bound) / (2 * bound)) * chartW;
  const sy = (v: number) => M.top + (1 - v / yDom) * chartH;
  const grey: string[] = [];
  const up: string[] = [];
  const down: string[] = [];
  for (const pt of points) {
    if (selected.has(pt.gene)) continue;
    const hit = passes(pt);
    const dot = `<circle cx="${n(sx(pt.logfc))}" cy="${n(sy(y(pt)))}" r="${hit ? 2.6 : 1.6}"/>`;
    if (!hit) grey.push(dot);
    else if (pt.logfc > 0) up.push(dot);
    else down.push(dot);
  }

  const xTicks = niceTicks(-bound, bound, 8);
  const yTicks = niceTicks(0, yDom, 5);
  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${esc(SANS)}">`);
  out.push(`<title>${esc(title)}</title>`);
  out.push(`<rect width="${width}" height="${height}" fill="#ffffff"/>`);
  out.push(...head);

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
  // The significance line's own label holds its place; the genes' names keep off it.
  const sigLabel = { x: x1, y: sy(sigThresh) - 4 };
  const sigBox: Box = { x0: x1 - cutoff.length * MONO_CHAR, y0: sigLabel.y - 9, x1, y1: sigLabel.y + 2 };
  if (marked.length > 0 && marked.length <= FIGURE_LABEL_CAP) {
    out.push(`<g font-family="${esc(FONT_MONO)}" font-size="11" fill="${INK}" stroke="#ffffff" stroke-width="3" paint-order="stroke" stroke-linejoin="round">`);
    const names = placeLabels(marked.map((pt) => ({ x: sx(pt.logfc), y: sy(y(pt)), text: pt.gene })), { x0, y0, x1, y1 }, [sigBox]);
    for (const [i, name] of names.entries()) {
      out.push(`<text x="${n(name.x)}" y="${n(name.y)}" text-anchor="${name.anchor}">${esc(marked[i].gene)}</text>`);
    }
    out.push('</g>');
  }
  out.push(`<text x="${sigLabel.x}" y="${n(sigLabel.y)}" text-anchor="end" font-family="${esc(FONT_MONO)}" font-size="10" fill="${MUTED}">${esc(cutoff)}</text>`);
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
