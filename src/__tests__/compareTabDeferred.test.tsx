import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';
import { CompareTab } from '../compare/CompareTab';
import { getActiveContrast } from '../data/contrasts';
import { _resetTrackCache } from '../data/loadTrack';
import { _resetBundleCache, _setBundleTransport, type BundleOutcome } from '../data/bundleSource';
import { MULTICONTRAST_DATASET_FIXTURE as DS, MULTICONTRAST_TRACK_FIXTURE as FIXTURE } from './fixtures';
import type { DatasetMeta } from '../types';

// Ticking a population in Compare's picker used to redraw every chart on the
// page before the checkbox could show its tick, and again when the population
// started loading, and again when it arrived. The tick is urgent now and the
// grid follows; a chart that is already drawn, for a population that has not
// changed, is not drawn again for any of it.

// Each chart counts its own draws, by gene and population.
const draws = new Map<string, number>();
vi.mock('../gene-explorer/BarSEMChart', () => ({
  BarSEMChart: ({ gene, popLabel }: { gene: string; popLabel?: string }) => {
    const key = `${gene}@${popLabel}`;
    draws.set(key, (draws.get(key) ?? 0) + 1);
    return <svg data-testid={`chart-${key}`} />;
  },
  preloadBarSEMChart: () => Promise.resolve(),
}));

const META = {
  populations: ['whole', 'other_population', 'third'],
  labels: { whole: 'Whole', other_population: 'Other', third: 'Third' },
  types: { whole: 'Tissue', other_population: 'Tissue', third: 'Tissue' },
  nGenes: { whole: 2, other_population: 2, third: 2 },
} as unknown as DatasetMeta;

let release: Array<() => void>;
let hold: boolean;

beforeEach(() => {
  draws.clear();
  release = [];
  hold = false;
  _resetBundleCache();
  _resetTrackCache();
  _setBundleTransport(async (): Promise<BundleOutcome> => {
    if (hold) await new Promise<void>((resolve) => release.push(resolve));
    return { status: 'ok', value: { ...FIXTURE } };
  });
});
afterEach(() => { cleanup(); _setBundleTransport(null); _resetBundleCache(); _resetTrackCache(); });

function selectGene(gene: string) {
  const input = screen.getByPlaceholderText(/Search gene/i);
  fireEvent.change(input, { target: { value: gene } });
  fireEvent.keyDown(input, { key: 'Enter' });
}

describe('CompareTab — a population ticked in the picker', () => {
  it('draws the new population\'s chart and leaves the charts already drawn alone', async () => {
    render(<CompareTab meta={META} dataset={DS} contrast={getActiveContrast(DS)} defaultPops={['whole', 'other_population']} />);
    await waitFor(() => expect(screen.queryByText(/Loading \d+ of/)).toBeNull());
    selectGene('IGFBP2');
    await screen.findByTestId('chart-IGFBP2@Whole');
    await screen.findByTestId('chart-IGFBP2@Other');
    const before = new Map(draws);
    expect(before.get('IGFBP2@Whole')).toBeGreaterThan(0);

    // The third population's bundle is held back: ticked and loading.
    hold = true;
    fireEvent.click(screen.getByTitle('Select tracks to compare'));
    const box = screen.getByRole('checkbox', { name: /^third\b/ });
    fireEvent.click(box);
    expect(box).toBeChecked();
    expect(await screen.findByText('Loading 1 of 3 tracks…')).toBeTruthy();
    // Selected, loading, and nothing on the page was drawn again for it.
    expect(draws).toEqual(before);
    // The downloads wait for it, and say so.
    expect(screen.getByRole('button', { name: 'Download' }).getAttribute('title'))
      .toMatch(/once every selected track has loaded \(2 of 3 loaded\)/);

    await act(async () => { for (const r of release) r(); });
    await screen.findByTestId('chart-IGFBP2@Third');
    await waitFor(() => expect(screen.queryByText(/Loading \d+ of/)).toBeNull());
    // Its own chart is new; the two that were there were not redrawn.
    expect(draws.get('IGFBP2@Third')).toBeGreaterThan(0);
    expect(draws.get('IGFBP2@Whole')).toBe(before.get('IGFBP2@Whole'));
    expect(draws.get('IGFBP2@Other')).toBe(before.get('IGFBP2@Other'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Download' }).getAttribute('title'))
      .toBe('Download the summary data or the charts'));
  });

  it('keeps what the comparison shows identical: the same rows for the same selection', async () => {
    render(<CompareTab meta={META} dataset={DS} contrast={getActiveContrast(DS)} defaultPops={['whole', 'other_population']} />);
    await waitFor(() => expect(screen.queryByText(/Loading \d+ of/)).toBeNull());
    selectGene('IGFBP2');
    fireEvent.click(screen.getByTitle('Select tracks to compare'));
    fireEvent.click(screen.getByRole('checkbox', { name: /^third\b/ }));
    await screen.findByTestId('chart-IGFBP2@Third');
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: /Compare summary/ }));
    const rows = [...document.querySelectorAll('[data-summary-gene] tr')].map((tr) => tr.textContent);
    // One row per selected population, in the order selected, each with the
    // fixture's statistics.
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatch(/^IGFBP2whole/);
    expect(rows[1]).toMatch(/^other_population/);
    expect(rows[2]).toMatch(/^third/);
    expect(new Set(rows.map((row) => row?.replace(/^(IGFBP2)?(whole|other_population|third)\s?\w*/, ''))).size).toBe(1);
  });
});
