// Where the significance brackets go above a bar chart: over every bar, error
// bar and sample point they span, and over each other. Pure geometry in SVG
// pixels (y grows downwards), so the screen, the SVG and the PNG draw one
// figure and the chart can ask how much room a set of brackets needs before
// it is drawn.

/** Everything drawn for one bar, as the box a bracket has to clear. */
export interface BarColumn {
  center: number;
  halfWidth: number;
  /** The highest thing drawn there: bar, error bar cap or sample point. */
  top: number;
}

/** A bracket between two bars, by bar position. */
export interface BracketSpan {
  from: number;
  to: number;
  label: string;
}

export interface PlacedBracket<S extends BracketSpan> {
  span: S;
  x1: number;
  x2: number;
  /** The horizontal line. The legs drop BRACKET_LEG from it. */
  y: number;
}

/** Length of the two legs that point at the bars. */
export const BRACKET_LEG = 6;
/** Room over the line for the stars or "ns", including a little air. */
export const BRACKET_LABEL = 10;
/** Clear space between a bracket's legs and what is under them. */
const GAP = 4;
/** Brackets that end over the same bar stop short of its centre, so they never read as one line. */
const SHARED_END_INSET = 3;
/** Width of one star, the widest character a label uses. */
const LABEL_CHAR = 6;

/**
 * Short spans first, so neighbouring bars are bracketed closest to the bars and
 * wider brackets arch over them, the order a reader of a factorial figure
 * expects. Equal spans keep the order they were given in, so the same study
 * always draws the same picture.
 */
export function placeBrackets<S extends BracketSpan>(columns: readonly BarColumn[], spans: readonly S[]): PlacedBracket<S>[] {
  const drawn = spans.filter((s) => s.from !== s.to && columns[s.from] && columns[s.to]);
  const endsOn = (bar: number) => drawn.filter((s) => s.from === bar || s.to === bar).length;
  const placed: PlacedBracket<S>[] = [];
  const taken = columns.map((c) => ({ x1: c.center - c.halfWidth, x2: c.center + c.halfWidth, top: c.top }));
  const width = (s: S) => Math.abs(s.to - s.from);
  for (const span of [...drawn].sort((a, b) => width(a) - width(b))) {
    const lo = Math.min(span.from, span.to), hi = Math.max(span.from, span.to);
    const x1 = columns[lo].center + (endsOn(lo) > 1 ? SHARED_END_INSET : 0);
    const x2 = columns[hi].center - (endsOn(hi) > 1 ? SHARED_END_INSET : 0);
    // A label can be wider than a bracket between two narrow bars.
    const half = Math.max((x2 - x1) / 2, (span.label.length * LABEL_CHAR) / 2);
    const box = { x1: (x1 + x2) / 2 - half, x2: (x1 + x2) / 2 + half };
    const under = taken.filter((t) => t.x1 < box.x2 && box.x1 < t.x2);
    const y = Math.min(...under.map((t) => t.top)) - GAP - BRACKET_LEG;
    placed.push({ span, x1, x2, y });
    taken.push({ ...box, top: y - BRACKET_LABEL });
  }
  return placed;
}

/**
 * The most room these brackets can need above the chart's highest mark: with
 * every bar as tall as the tallest. The same for every gene in a grid, so the
 * tiles keep one height.
 */
export function bracketHeadroom(barCount: number, barPitch: number, spans: readonly BracketSpan[]): number {
  const flat = Array.from({ length: barCount }, (_, i) => ({ center: i * barPitch, halfWidth: barPitch / 2, top: 0 }));
  return Math.max(0, ...placeBrackets(flat, spans).map((b) => BRACKET_LABEL - b.y));
}
