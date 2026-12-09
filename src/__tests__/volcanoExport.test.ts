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

  it('draws the fold-change lines only when a fold-change cutoff is set', () => {
    const lines = (svg: string) => (svg.match(/<line /g) ?? []).length;
    // Two vertical lines at ±logFCThresh, beside the significance line.
    expect(lines(figure()) - lines(figure({ logFCThresh: 0 }))).toBe(2);
  });
});
