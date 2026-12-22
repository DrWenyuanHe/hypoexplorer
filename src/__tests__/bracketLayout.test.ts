import { describe, it, expect } from 'vitest';
import {
  BRACKET_LABEL, BRACKET_LEG, bracketHeadroom, placeBrackets, type BarColumn, type BracketSpan,
} from '../gene-explorer/bracketLayout';

// Significance brackets used to be drawn at a height worked out from the bar
// means alone, so they ran through sample points, error bars and each other's
// stars. The rule now: nothing a bracket spans may reach it.

/** Bars `pitch` apart whose highest marks sit at the given heights (y grows downwards). */
const bars = (tops: number[], pitch = 60): BarColumn[] =>
  tops.map((top, i) => ({ center: 40 + i * pitch, halfWidth: 20, top }));
const span = (from: number, to: number, label = 'ns'): BracketSpan => ({ from, to, label });

type Placed = ReturnType<typeof placeBrackets>[number];
/** The box a drawn bracket fills: its label on top, its legs below. */
const box = (b: Placed) => {
  const half = Math.max((b.x2 - b.x1) / 2, (b.span.label.length * 6) / 2);
  const mid = (b.x1 + b.x2) / 2;
  return { x1: mid - half, x2: mid + half, top: b.y - BRACKET_LABEL, bottom: b.y + BRACKET_LEG };
};
const overlap = (a: ReturnType<typeof box>, b: ReturnType<typeof box>) =>
  a.x1 < b.x2 && b.x1 < a.x2 && a.top < b.bottom && b.top < a.bottom;

const expectClear = (columns: BarColumn[], placed: Placed[]) => {
  const boxes = placed.map(box);
  boxes.forEach((b, i) => {
    for (const c of columns) {
      if (c.center + c.halfWidth > b.x1 && c.center - c.halfWidth < b.x2) expect(b.bottom).toBeLessThan(c.top);
    }
    for (const other of boxes.slice(i + 1)) expect(overlap(b, other)).toBe(false);
  });
};

describe('placeBrackets', () => {
  it('clears the highest mark between its ends, not only the two bars it joins', () => {
    const columns = bars([100, 20, 90]);
    const [bracket] = placeBrackets(columns, [span(0, 2)]);
    expect(bracket.y + BRACKET_LEG).toBeLessThan(20);
  });

  it('puts neighbours closest to the bars and lets wider brackets arch over them', () => {
    const placed = placeBrackets(bars([100, 100, 100]), [span(0, 2, '**'), span(0, 1)]);
    const wide = placed.find((b) => b.span.to === 2)!;
    const near = placed.find((b) => b.span.to === 1)!;
    expect(wide.y).toBeLessThan(near.y);
  });

  it('shares a level between brackets that do not meet', () => {
    const placed = placeBrackets(bars([100, 100, 100, 100]), [span(0, 1), span(2, 3)]);
    expect(placed[0].y).toBe(placed[1].y);
  });

  it('keeps two brackets that end over one bar apart', () => {
    const [left, right] = placeBrackets(bars([100, 100, 100]), [span(0, 1), span(1, 2)]);
    expect(left.x2).toBeLessThan(right.x1);
  });

  it('draws nothing for a comparison whose group is not on the axis', () => {
    expect(placeBrackets(bars([100, 100]), [span(0, 5), span(1, 1)])).toEqual([]);
  });

  // Every design in the collection has two to five groups; every pair of them
  // at once is far more than any study draws. Bar widths go down to a phone's.
  it.each([2, 3, 4, 5, 6])('never touches a mark or another bracket with %i groups', (count) => {
    const all = Array.from({ length: count }, (_, a) => Array.from({ length: count - a - 1 }, (_, i) => [a, a + i + 1])).flat();
    let seed = count;
    const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let round = 0; round < 60; round++) {
      const pitch = [28, 45, 90][round % 3];
      const columns = Array.from({ length: count }, (_, i) => ({
        center: 40 + i * pitch, halfWidth: pitch * 0.4, top: Math.round(random() * 130),
      }));
      const spans = all.map(([a, b]) => span(a, b, ['ns', '*', '**', '***', '****'][Math.floor(random() * 5)]));
      const placed = placeBrackets(columns, spans);
      expect(placed).toHaveLength(spans.length);
      expectClear(columns, placed);
      // The room the chart sets aside is enough for any gene: nothing is drawn above it.
      const highest = Math.min(...columns.map((c) => c.top));
      expect(Math.min(...placed.map((b) => box(b).top))).toBeGreaterThanOrEqual(highest - bracketHeadroom(count, pitch, spans));
    }
  });
});

describe('bracketHeadroom', () => {
  it('needs no room without brackets', () => {
    expect(bracketHeadroom(3, 60, [])).toBe(0);
  });
});
