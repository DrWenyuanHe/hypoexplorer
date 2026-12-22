import { afterEach, describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import { RunningScorePlot, rankLabel } from '../pathway-explorer/RunningScorePlot';
import { UP_COLOR, DOWN_COLOR } from '../styles/constants';
import type { GeneDERecord, PathwayRecordWithDb } from '../types';
import { makePopData } from './fixtures';

// The dashed line on the running-score plot marks the enrichment score: the
// running sum's extreme in the direction of NES. It used to sit at the minimum
// for every pathway, which for an up-enriched pathway is near zero rather
// than at the peak the score is read from.

// Twenty ranked genes, strongest positive first.
const de: GeneDERecord[] = Array.from({ length: 20 }, (_, i) => ({
  gene: `G${i + 1}`, logFC: 2 - i * 0.2, PValue: 0.01, FDR: 0.05, se: 0.2, rank_score: 10 - i,
} as GeneDERecord));
const popData = makePopData({ de });

const pathway = (NES: number, leadingEdge: string[]): PathwayRecordWithDb => ({
  pathway: 'TEST_PATHWAY', db: 'HALLMARK', NES, padj: 0.01, pval: 0.001, size: leadingEdge.length, leadingEdge,
});

function peakLine(container: HTMLElement) {
  const line = container.querySelector('line[data-es-peak]');
  expect(line).toBeTruthy();
  return line as SVGLineElement;
}

/** The y-axis tick labelled with this value (the plot labels min, zero and max). */
function tickY(container: HTMLElement, value: number): number {
  const text = [...container.querySelectorAll('svg text')].find((t) => t.textContent === value.toFixed(2));
  expect(text).toBeTruthy();
  return Number(text?.getAttribute('y')) - 3.5;
}

describe('RunningScorePlot — the enrichment-score line', () => {
  it('marks the maximum for a pathway enriched at the top (NES > 0), in the up colour', () => {
    const { container } = render(<RunningScorePlot pathway={pathway(1.8, ['G1', 'G2', 'G3'])} popData={popData} />);
    const line = peakLine(container);
    const peak = Number(line.getAttribute('data-es-peak'));
    expect(peak).toBeGreaterThan(0.5);
    expect(Number(line.getAttribute('y1'))).toBeCloseTo(tickY(container, peak), 5);
    expect(line.getAttribute('stroke')).toBe(UP_COLOR);
  });

  it('marks the minimum for a pathway enriched at the bottom (NES < 0), in the down colour', () => {
    const { container } = render(<RunningScorePlot pathway={pathway(-1.8, ['G18', 'G19', 'G20'])} popData={popData} />);
    const line = peakLine(container);
    const peak = Number(line.getAttribute('data-es-peak'));
    expect(peak).toBeLessThan(-0.5);
    expect(Number(line.getAttribute('y1'))).toBeCloseTo(tickY(container, peak), 5);
    expect(line.getAttribute('stroke')).toBe(DOWN_COLOR);
  });
});

// 1,573 genes were ranked 1, 394, 787, "1k" and "2k", at equal distances.
describe('rankLabel', () => {
  it('names the rank its tick stands at', () => {
    expect([1, 394, 787, 1180, 1573].map(rankLabel)).toEqual(['1', '394', '787', '1.2k', '1.6k']);
    expect([1, 1187, 2374, 3560, 4746].map(rankLabel)).toEqual(['1', '1.2k', '2.4k', '3.6k', '4.7k']);
    // GSE225038 and GSE284408: equal gaps read as equal above ten thousand too.
    expect([5616, 11232, 16847, 22463].map(rankLabel)).toEqual(['5.6k', '11.2k', '16.8k', '22.5k']);
    expect([3538, 7076, 10613, 14151].map(rankLabel)).toEqual(['3.5k', '7.1k', '10.6k', '14.2k']);
    expect([1000, 9999, 10000].map(rankLabel)).toEqual(['1k', '10k', '10k']);
  });

  it('is never more than 5% from the rank', () => {
    for (let rank = 1; rank < 30000; rank += 1) {
      const said = rankLabel(rank);
      const value = said.endsWith('k') ? Number(said.slice(0, -1)) * 1000 : Number(said);
      expect(Math.abs(value - rank) / rank).toBeLessThanOrEqual(0.05);
    }
  });
});

describe('RunningScorePlot — what is printed on it', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('keeps the statistics off the curve, and prints no two axis values over each other', () => {
    for (const [NES, genes] of [[1.8, ['G1', 'G2', 'G3']], [-1.8, ['G18', 'G19', 'G20']]] as const) {
      const { container, unmount } = render(<RunningScorePlot pathway={pathway(NES, [...genes])} popData={popData} />);
      const svg = container.querySelector('svg');
      expect(container.textContent).toContain('NES = ');
      expect(svg?.textContent).not.toContain('NES');
      const ys = [...container.querySelectorAll('svg text')]
        .filter((t) => /^-?\d+\.\d\d$/.test(t.textContent ?? '')).map((t) => Number(t.getAttribute('y'))).sort((a, b) => a - b);
      expect(ys.length).toBeGreaterThanOrEqual(2);
      for (let i = 1; i < ys.length; i += 1) expect(ys[i] - ys[i - 1]).toBeGreaterThanOrEqual(9);
      unmount();
    }
  });

  it('draws its words at 10px or more in a phone-wide panel', () => {
    const panel = 300;
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(panel);
    const { container } = render(<RunningScorePlot pathway={pathway(1.8, ['G1', 'G2', 'G3'])} popData={popData} />);
    const drawn = panel / Number(container.querySelector('svg')?.getAttribute('viewBox')?.split(' ')[2]);
    const sizes = [...container.querySelectorAll('svg text')].map((t) => Number(t.getAttribute('font-size')) * drawn);
    expect(sizes.length).toBeGreaterThan(5);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(10);
  });
});
