// @vitest-environment jsdom
// The volcano toolbar's Export menu: the full results table it writes (every
// gene, marked by the plot's cutoffs, filtering none) and the figure it draws
// (the plot's own cutoffs and selection, on a fixed white page).
import { describe, expect, it } from 'vitest';
import { passesCutoffs, resultsTable } from '../gene-explorer/geneExport';
import { volcanoFigureSvg } from '../gene-explorer/volcanoFigure';
import { makePopData } from './fixtures';
import type { VolcanoPoint } from '../types';

const point = (gene: string, logfc: number, pval: number, fdr: number): VolcanoPoint => ({
  gene, logfc, pval, fdr, yPval: -Math.log10(pval), yFdr: -Math.log10(fdr),
});

const POINTS = [point('POMC', 1.5, 0.001, 0.01), point('AGRP', -0.8, 0.04, 0.2)];

describe('passesCutoffs', () => {
  it('reads the metric the plot reads, strictly past both lines', () => {
    const cutoffs = { metric: 'pval' as const, logFCThresh: 1, sigThresh: 2 };
    expect(passesCutoffs(POINTS[0], cutoffs)).toBe(true);
    // p = 0.04 is 1.4 on the -log10 scale: under the line.
    expect(passesCutoffs(POINTS[1], { ...cutoffs, logFCThresh: 0 })).toBe(false);
    // FDR 0.01 is exactly 2: on the line is not past it.
    expect(passesCutoffs(POINTS[0], { ...cutoffs, metric: 'fdr' })).toBe(false);
    expect(passesCutoffs(POINTS[0], { ...cutoffs, logFCThresh: 1.5 })).toBe(false);
  });
});

describe('resultsTable', () => {
  it('lists every gene in table order, marking the ones past the cutoffs and their direction', () => {
    const pop = makePopData({ volcanoPts: POINTS });
    const { headers, rows } = resultsTable(pop, { metric: 'pval', logFCThresh: 0, sigThresh: 1.3 });
    expect(headers.slice(0, 5)).toEqual(['Gene', 'logFC', 'PValue', 'FDR', 'Stars']);
    expect(headers.slice(-2)).toEqual(['PassesCutoffs', 'Direction']);
    expect(rows.map((r) => r[0])).toEqual(['POMC', 'AGRP']);
    expect(rows.map((r) => r.slice(-2))).toEqual([['yes', 'up'], ['yes', 'down']]);

    const strict = resultsTable(pop, { metric: 'fdr', logFCThresh: 0, sigThresh: 1.3 });
    // Still every gene: the cutoffs mark rows, never drop them.
    expect(strict.rows.map((r) => [r[0], ...r.slice(-2)])).toEqual([['POMC', 'yes', 'up'], ['AGRP', 'no', '']]);
  });

  it('marks a gene the plot did not draw as not passing', () => {
    const { rows } = resultsTable(makePopData({ volcanoPts: [] }), { metric: 'pval', logFCThresh: 0, sigThresh: 0 });
    expect(rows.map((r) => r.at(-2))).toEqual(['no', 'no']);
  });
});

describe('volcanoFigureSvg', () => {
  const figure = (over: Partial<Parameters<typeof volcanoFigureSvg>[0]> = {}) => volcanoFigureSvg({
    points: POINTS, metric: 'pval', logFCThresh: 1, sigThresh: 2, selectedGenes: ['POMC'],
    caseLabel: 'HFD', baselineLabel: 'Chow', title: 'Study · Arcuate · HFD vs Chow', subtitle: 'Mus musculus <bulk>',
    ...over,
  });

  it('is a standalone SVG on a white page, with its title, escaped text and every point', () => {
    const svg = figure();
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('fill="#ffffff"');
    expect(svg).toContain('Study · Arcuate · HFD vs Chow');
    expect(svg).toContain('Mus musculus &lt;bulk&gt;');
    expect(svg).not.toContain('var(--');
    // The selected gene is labelled; the other is not.
    expect(svg).toMatch(/>POMC</);
    expect(svg).not.toMatch(/>AGRP</);
  });

  it('names its faces so that the whole list is valid CSS', () => {
    // An unquoted "Source Sans 3" is not a font name (a word starts with a
    // digit), and a browser then drops every face and sets the figure in Times.
    const family = /font-family="([^"]*)"/.exec(figure())![1];
    expect(family).toContain("'Source Sans 3'");
    expect(family).toMatch(/sans-serif$/);
  });

  it('wraps a title and a key that are wider than the plot, and starts the plot below them', () => {
    // Read by an XML parser, as a program that opens the file does.
    const textAt = (svg: string) => [...new DOMParser().parseFromString(svg, 'image/svg+xml').querySelectorAll('text[x="62"][font-size]')]
      .map((line) => ({ y: Number(line.getAttribute('y')), size: Number(line.getAttribute('font-size')), text: line.textContent ?? '' }));
    const plotTop = (svg: string) => Number(/<line x1="62" y1="([\d.]+)" x2="62"/.exec(svg)![1]);
    const short = figure();
    expect(textAt(short).map((t) => t.size)).toEqual([15, 11, 12]);
    const title = 'Hypothalamic-pituitary organoids · Whole organoid · Patient-derived organoids vs Healthy control organoids';
    const long = figure({ title, caseLabel: 'Patient-derived organoids carrying the mutation' });
    const lines = textAt(long);
    expect(lines.map((t) => t.size)).toEqual([15, 15, 11, 12, 12]);
    for (const { text, size } of lines) expect(text.length * size * 0.56).toBeLessThanOrEqual(674);
    // No line starts or ends on the separator it was broken at.
    for (const { text } of lines) expect(text).not.toMatch(/^· | ·$/);
    // Every line is a line lower than the last, and the plot is below them all.
    for (const [i, line] of lines.slice(1).entries()) expect(line.y - lines[i].y).toBeGreaterThanOrEqual(12);
    expect(plotTop(long)).toBeGreaterThan(lines.at(-1)!.y);
    expect(plotTop(short)).toBeGreaterThan(textAt(short).at(-1)!.y);
    expect(long).toContain(`<title>${title}</title>`);
  });

  it('keeps the names of close neighbours apart and inside the plot', () => {
    // Three genes at nearly one place, and one at the right edge.
    const crowd = [point('Pomc', 1, 0.001, 0.01), point('Agrp', 1.15, 0.00098, 0.01), point('Npy', 0.9, 0.00102, 0.01), point('Trh', 5, 0.0005, 0.01)];
    const svg = figure({ points: crowd, selectedGenes: crowd.map((p) => p.gene) });
    const names = [...svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)" text-anchor="(start|middle|end)">(Pomc|Agrp|Npy|Trh)</g)].map(([, x, y, anchor, text]) => {
      const width = text.length * 6.6;
      const left = Number(x) - (anchor === 'end' ? width : anchor === 'middle' ? width / 2 : 0);
      return { left, right: left + width, top: Number(y) - 9, bottom: Number(y) + 2 };
    });
    expect(names).toHaveLength(4);
    names.forEach((a, i) => {
      expect(a.right).toBeLessThanOrEqual(736);
      for (const b of names.slice(i + 1)) {
        expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top).toBe(true);
      }
    });
  });

  it('draws the fold-change lines only when a fold-change cutoff is set', () => {
    const lines = (svg: string) => (svg.match(/<line /g) ?? []).length;
    // Two vertical lines at ±logFCThresh, beside the significance line.
    expect(lines(figure()) - lines(figure({ logFCThresh: 0 }))).toBe(2);
  });
});
