// Text that has to fit a measured width inside a chart: the group names under
// the bars and the volcano's axis title.

import { wrapLabel } from '../utils/axes';

let measureCtx: CanvasRenderingContext2D | null | undefined;

/**
 * Rendered width of `text` in the app's sans face. Canvas cannot read a CSS
 * variable, so the face is resolved first; without a 2D canvas (jsdom) an
 * average glyph width stands in.
 */
export function labelWidth(text: string, fontSize: number): number {
  if (measureCtx === undefined) {
    measureCtx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
  }
  if (!measureCtx) return text.length * fontSize * 0.56;
  const face = getComputedStyle(document.documentElement).getPropertyValue('--font-sans').trim() || 'sans-serif';
  measureCtx.font = `${fontSize}px ${face}`;
  return measureCtx.measureText(text).width;
}

const words = (text: string) => text.split(/\s+/).filter(Boolean);

/** Whether every single word of `text` fits on a line of its own. */
export function wordsFit(text: string, maxWidth: number, fontSize: number): boolean {
  return words(text).every((word) => labelWidth(word, fontSize) <= maxWidth);
}

/** A line of statistics whose figures stay on the line of their own name ("FDR 3.0e-4"). */
export function keepFigures(stats: string): string {
  return stats.replace(/(log₂FC|p =|FDR) /g, '$1\u00a0');
}

/** A broken word never leaves fewer letters than this on a line. */
const MIN_PART = 3;

/**
 * One word cut into parts that fit `maxWidth`: after its own hyphens and
 * slashes where it has them, otherwise between letters with a hyphen added.
 */
function breakWord(word: string, maxWidth: number, fontSize: number): string[] {
  const fits = (s: string) => labelWidth(s, fontSize) <= maxWidth;
  const parts: string[] = [];
  let line = '';
  for (let piece of word.split(/(?<=[-/])/)) {
    if (line && fits(line + piece)) { line += piece; continue; }
    if (line) parts.push(line);
    while (!fits(piece) && piece.length > 2 * MIN_PART) {
      let cut = piece.length - MIN_PART;
      while (cut > MIN_PART && !fits(`${piece.slice(0, cut)}-`)) cut--;
      parts.push(`${piece.slice(0, cut)}-`);
      piece = piece.slice(cut);
    }
    line = piece;
  }
  return line ? [...parts, line] : parts;
}

/**
 * wrapLabel for a narrow slot: a word wider than the slot is broken instead of
 * running into the next bar's label.
 */
export function wrapInSlot(text: string, maxWidth: number, fontSize: number): string[] {
  const whole = words(text).flatMap((word) =>
    (labelWidth(word, fontSize) <= maxWidth ? [word] : breakWord(word, maxWidth, fontSize)));
  const lines = wrapLabel(whole.join(' '), maxWidth, fontSize);
  // A cut label ends in "…". Where the cut falls on a broken word the ellipsis
  // takes the place of its hyphen, and of any letters it has no room beside.
  const last = lines[lines.length - 1];
  if (last.endsWith('…')) {
    let kept = last.slice(0, -1).replace(/-$/, '');
    while (kept.length > 1 && labelWidth(`${kept}…`, fontSize) > maxWidth) kept = kept.slice(0, -1).trimEnd();
    lines[lines.length - 1] = `${kept}…`;
  }
  return lines;
}
