import { describe, it, expect } from 'vitest';
import { labelWidth, wordsFit, wrapInSlot } from '../gene-explorer/chartLabels';

// The group names under a bar chart wrap to the bar's own share of the axis.
// A single word wider than that used to run into its neighbour
// ("HealthyConstitutionally" under two bars of a five-study compare set).

const fits = (lines: string[], width: number, size: number) =>
  lines.every((line) => labelWidth(line, size) <= width);

describe('wrapInSlot', () => {
  it('leaves a name that fits alone', () => {
    expect(wrapInSlot('Healthy control donors', 400, 12)).toEqual(['Healthy control donors']);
  });

  it('breaks a compound after its own hyphens and slashes, adding none', () => {
    const lines = wrapInSlot('Long-to-intermediate', 90, 10);
    expect(lines).toEqual(['Long-to-', 'intermediate']);
    expect(wrapInSlot('GLP-1/dexamethasone', 80, 10)).toEqual(['GLP-1/', 'dexamethasone']);
  });

  it('breaks a long word with a hyphen, never into scraps', () => {
    const lines = wrapInSlot('Constitutionally', 50, 10);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.map((l) => l.replace(/-$/, '')).join('')).toBe('Constitutionally');
    expect(lines.every((l) => l.replace(/-$/, '').length >= 3)).toBe(true);
  });

  it.each(['Constitutionally obese donors', 'Short-to-intermediate photoperiod', 'Naive infanticidal males'])(
    'keeps every line of "%s" inside a phone-width slot', (name) => {
      for (const width of [44, 60, 80, 120]) expect(fits(wrapInSlot(name, width, 10), width, 10)).toBe(true);
    });
});

describe('wordsFit', () => {
  it('judges the widest single word, not the whole name', () => {
    expect(wordsFit('one two three four five', 40, 10)).toBe(true);
    expect(wordsFit('a Constitutionally b', 40, 10)).toBe(false);
  });
});
