import { describe, expect, it } from 'vitest';
import { sectionBeingRead } from '../common/prose';

// Which entry the "On this page" list marks (src/common/prose.tsx). Tops are
// measured from the window's top, so scrolling down by y lowers each by y.
describe('sectionBeingRead', () => {
  // A 3000px page in a 900px window: the last two sections are 300px and 200px
  // tall, too short to reach the reading line at 90px.
  const page = [100, 1000, 2500, 2800];
  const at = (scroll: number, picked?: number) => sectionBeingRead({
    tops: page.map((top) => top - scroll), line: 90, windowHeight: 900, remaining: 2100 - scroll, picked,
  });

  it('marks the last section whose top has passed under the header', () => {
    expect(at(0)).toBe(0);
    expect(at(800)).toBe(0);
    expect(at(910)).toBe(1);
  });

  it('gives each short section at the end of the page its turn, in order', () => {
    const seen = Array.from({ length: 211 }, (_, i) => at(i * 10));
    expect([...new Set(seen)]).toEqual([0, 1, 2, 3]);
    expect(seen).toEqual([...seen].sort());
    expect(at(2100)).toBe(3);
  });

  it('marks the section picked in the contents when the page ends before reaching it', () => {
    expect(at(2100, 2)).toBe(2);
    expect(at(2100, 3)).toBe(3);
    // Elsewhere the reader's place decides.
    expect(at(910, 3)).toBe(1);
  });

  it('keeps a section that does reach the line, however near the end of the page', () => {
    // The third section stops at the line with 40px of page left; the last one never gets there.
    const near = { tops: [-2000, -900, 90, 500], line: 90, windowHeight: 900 };
    expect(sectionBeingRead({ ...near, remaining: 40 })).toBe(2);
    expect(sectionBeingRead({ ...near, tops: near.tops.map((top) => top - 40), remaining: 0 })).toBe(3);
  });

  it('marks nothing until the first section is near the top of the window', () => {
    expect(sectionBeingRead({ tops: [600, 1400], line: 90, windowHeight: 900, remaining: 3000 })).toBeNull();
    expect(sectionBeingRead({ tops: [300, 1400], line: 90, windowHeight: 900, remaining: 3000 })).toBe(0);
    expect(sectionBeingRead({ tops: [], line: 90, windowHeight: 900, remaining: 0 })).toBeNull();
  });
});
