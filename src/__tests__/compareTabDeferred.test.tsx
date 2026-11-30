import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act, within } from '@testing-library/react';
import { CompareTab } from '../compare/CompareTab';
import { getActiveContrast } from '../data/contrasts';
import { _resetTrackCache } from '../data/loadTrack';
import { _resetBundleCache, _setBundleTransport, type BundleOutcome } from '../data/bundleSource';
import { loadExportEvidence } from '../utils/lazyExport';
import { MULTICONTRAST_DATASET_FIXTURE as DS, MULTICONTRAST_TRACK_FIXTURE as FIXTURE } from './fixtures';
import type { DatasetMeta } from '../types';

const { deferral, savePng, saveWorkbook } = vi.hoisted(() => ({
  deferral: { held: false },
  savePng: vi.fn(async (_el: HTMLElement, _filename: string) => true),
  saveWorkbook: vi.fn(async (
    _filename: string, _sheets: ReadonlyArray<{ name: string; rows: ReadonlyArray<Record<string, unknown>> }>,
  ) => true),
}));

// useDeferredValue with a hold. Under act() React finishes its deferred render
// before a test can look, so the moment the grid is behind the selection
// cannot be observed as it is. While `deferral.held`, every deferred value
// stays at what it last was, as it does in the browser until the deferred
// render commits; released, it is React's own value again (after a render).
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useDeferredValue: <T,>(value: T): T => {
      const real = actual.useDeferredValue(value);
      const kept = actual.useRef(real);
      if (!deferral.held) kept.current = real;
      return kept.current;
    },
  };
});

// The two writers the views' own downloads end in: recorded, not run.
vi.mock('../compare/compareFigureExport', async (importOriginal) => ({
  ...await importOriginal<typeof import('../compare/compareFigureExport')>(),
  saveElementPng: savePng,
}));
vi.mock('../utils/workbook', async (importOriginal) => ({
  ...await importOriginal<typeof import('../utils/workbook')>(),
  writeWorkbook: saveWorkbook,
}));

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

// Export provenance records the QC ledger, which loads on the first export.
beforeAll(() => loadExportEvidence());

beforeEach(() => {
  draws.clear();
  release = [];
  hold = false;
  deferral.held = false;
  savePng.mockClear();
  saveWorkbook.mockClear();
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

// The toolbar's Download menu waited for the deferred grid; the downloads
// inside the views did not. Unticking a population and pressing a gene row's
// "Download PNG", a chart tile's menu or the pathway view's "Download Excel"
// before the grid caught up wrote the population that had just been removed.
describe('CompareTab — the views\' own downloads, while the grid is behind the selection', () => {
  const THREE = ['whole', 'other_population', 'third'];
  const HELD = /once every selected track has loaded/;

  function untick(id: string) {
    fireEvent.click(screen.getByTitle('Select tracks to compare'));
    const box = screen.getByRole('checkbox', { name: new RegExp(`^${id}\\b`) });
    fireEvent.click(box);
    expect(box).not.toBeChecked();
    fireEvent.keyDown(window, { key: 'Escape' });
  }

  it('holds a gene row\'s PNG and a chart tile\'s downloads until the grid has caught up', async () => {
    // A fresh element each time: re-rendering with the same one is skipped.
    const tab = () => <CompareTab meta={META} dataset={DS} contrast={getActiveContrast(DS)} defaultPops={THREE} />;
    const view = render(tab());
    await waitFor(() => expect(screen.queryByText(/Loading \d+ of/)).toBeNull());
    selectGene('IGFBP2');
    await screen.findByTestId('chart-IGFBP2@Third');
    const rowPng = () => screen.getByRole('button', { name: 'Download PNG' });
    const tileMenu = (label: string) => {
      fireEvent.click(screen.getByRole('button', { name: `Download IGFBP2 chart for ${label}` }));
      return screen.getByRole('menu', { name: `Download IGFBP2 chart for ${label}` });
    };
    await waitFor(() => expect(rowPng()).not.toBeDisabled());
    const before = new Map(draws);

    // Unticked, and the grid has not caught up: the population's chart is still drawn.
    deferral.held = true;
    untick('third');
    expect(screen.getByTestId('chart-IGFBP2@Third')).toBeTruthy();

    // The row's PNG would be a picture of three charts for a selection of two.
    expect(rowPng()).toBeDisabled();
    expect(rowPng().getAttribute('title')).toMatch(HELD);
    await act(async () => { fireEvent.click(rowPng()); rowPng().click(); });
    expect(savePng).not.toHaveBeenCalled();
    // A tile's menu still opens, says why, and offers nothing: the removed
    // population's own tile included.
    for (const label of ['Third', 'Whole']) {
      const menu = tileMenu(label);
      expect(within(menu).getByRole('note').textContent).toMatch(HELD);
      const items = within(menu).getAllByRole('menuitem');
      expect(items).toHaveLength(2);
      for (const item of items) expect(item).toBeDisabled();
      fireEvent.keyDown(document, { key: 'Escape' });
    }
    // Holding the downloads back drew no chart again.
    expect(draws).toEqual(before);

    // The grid catches up: two charts, and the downloads are back.
    deferral.held = false;
    view.rerender(tab());
    await waitFor(() => expect(screen.queryByTestId('chart-IGFBP2@Third')).toBeNull());
    await waitFor(() => expect(rowPng()).not.toBeDisabled());
    expect(rowPng().getAttribute('title')).toMatch(/every IGFBP2 chart/);
    const menu = tileMenu('Whole');
    expect(within(menu).queryByRole('note')).toBeNull();
    for (const item of within(menu).getAllByRole('menuitem')) expect(item).not.toBeDisabled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(draws.get('IGFBP2@Whole')).toBe(before.get('IGFBP2@Whole'));
    expect(draws.get('IGFBP2@Other')).toBe(before.get('IGFBP2@Other'));

    await act(async () => { fireEvent.click(rowPng()); });
    expect(savePng).toHaveBeenCalledTimes(1);
    // The row it snapshots holds the two selected populations and no other.
    const block = savePng.mock.calls[0][0];
    expect([...block.querySelectorAll('[data-compare-tile]')].map((el) => el.getAttribute('data-compare-tile')))
      .toEqual(['whole', 'other_population']);
  });

  it('holds the pathway workbooks until the grid has caught up', async () => {
    const tab = () => (
      <CompareTab meta={META} dataset={DS} contrast={getActiveContrast(DS)} defaultPops={THREE}
        initialView={{ mode: 'pathways' }} />
    );
    const view = render(tab());
    await waitFor(() => expect(screen.queryByText(/Loading \d+ of/)).toBeNull());
    // Open a pathway, so its leading-edge workbook is on screen beside the table's.
    fireEvent.click((await screen.findByText('GOBP_RESPONSE_TO_FASTING')).closest('tr') as HTMLElement);
    const excel = () => screen.getAllByRole('button', { name: 'Download Excel' });
    await waitFor(() => expect(excel()).toHaveLength(2));
    for (const button of excel()) expect(button).not.toBeDisabled();

    deferral.held = true;
    untick('third');
    // The matrix still carries the population that was just removed.
    expect(screen.getByRole('columnheader', { name: 'third NES' })).toBeTruthy();
    for (const button of excel()) {
      expect(button).toBeDisabled();
      expect(button.getAttribute('title')).toMatch(HELD);
    }
    await act(async () => { for (const button of excel()) { fireEvent.click(button); button.click(); } });
    expect(saveWorkbook).not.toHaveBeenCalled();

    deferral.held = false;
    view.rerender(tab());
    await waitFor(() => expect(screen.queryByRole('columnheader', { name: 'third NES' })).toBeNull());
    await waitFor(() => { for (const button of excel()) expect(button).not.toBeDisabled(); });
    expect(excel()[0].getAttribute('title')).toBeNull();

    await act(async () => { fireEvent.click(excel()[0]); });
    expect(saveWorkbook).toHaveBeenCalledTimes(1);
    // One NES and one padj column per selected population, and none for the third.
    const [, sheets] = saveWorkbook.mock.calls[0];
    expect(sheets[0].name).toBe('PathwayCompare');
    expect(Object.keys(sheets[0].rows[0])).toEqual([
      'Pathway', 'DB', 'Size', 'whole_NES', 'whole_padj', 'other_population_NES', 'other_population_padj',
    ]);
  });
});
