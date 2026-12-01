import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { CompareTab } from '../compare/CompareTab';
import { ComparePathwayView } from '../compare/ComparePathwayView';
import type { PathwayColumnInput, PathwaySource } from '../compare/comparePathways';
import { _resetTrackCache } from '../data/loadTrack';
import { _resetBundleCache, _setBundleTransport, type BundleOutcome } from '../data/bundleSource';
import { resolvePathwayUrl, resolveTrackUrl } from '../data/bundleLocators';
import { buildPopData } from '../data/buildPopData';
import { loadExportEvidence } from '../utils/lazyExport';
import type { PopData } from '../types';
import { MACAQUE_CONTRAST, MACAQUE_DATASET as DS, POP_E9_FIXTURE } from './fixtures';

const { saveWorkbook } = vi.hoisted(() => ({
  saveWorkbook: vi.fn(async (
    _filename: string, _sheets: ReadonlyArray<{ name: string; rows: ReadonlyArray<Record<string, unknown>> }>,
  ) => true),
}));
vi.mock('../utils/workbook', async (importOriginal) => ({
  ...await importOriginal<typeof import('../utils/workbook')>(),
  writeWorkbook: saveWorkbook,
}));
beforeAll(() => loadExportEvidence());

// Regression: the Compare tab passed every READY population to the pathway
// matrix. A population whose track bundle had landed but whose pathway
// sibling was still in flight has an empty pathway list, so the matrix printed
// "–" down its whole column and "not detected" in the open pathway's
// statistics — a claim about an enrichment table nobody had read. It is held
// out until its pathways land, and the loading line counts it meanwhile.

const { pathways: SIBLING, ...TRACK } = POP_E9_FIXTURE;

let held: Map<string, () => void>;

beforeEach(() => {
  held = new Map();
  _resetBundleCache();
  _resetTrackCache();
  _setBundleTransport((url): Promise<BundleOutcome> => {
    if (url === resolveTrackUrl(DS, 'e9') || url === resolveTrackUrl(DS, 'i23')) {
      return Promise.resolve({ status: 'ok', value: { ...TRACK } });
    }
    if (url === resolvePathwayUrl(DS, 'e9')) return Promise.resolve({ status: 'ok', value: SIBLING });
    if (url === resolvePathwayUrl(DS, 'i23')) {
      return new Promise((resolve) => { held.set(url, () => resolve({ status: 'ok', value: SIBLING })); });
    }
    return Promise.resolve({ status: 'load-failed' });
  });
});
afterEach(() => { cleanup(); _setBundleTransport(null); _resetBundleCache(); _resetTrackCache(); });

describe('CompareTab — pathways still landing', () => {
  it('holds a population whose pathways are in flight out of the matrix instead of printing it as not detected', async () => {
    render(<CompareTab meta={null} dataset={DS} contrast={MACAQUE_CONTRAST} defaultPops={['e9', 'i23']} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Pathways' }));

    // A wait, said by the loading line; never named as left out.
    expect(await screen.findByText('Loading 1 of 2 pathway tables…')).toBeTruthy();
    expect(screen.queryByText(/Not in this matrix/)).toBeNull();
    // The matrix has e9's columns and none of i23's.
    const cell = await screen.findByText('GOBP_NEURON_DIFFERENTIATION');
    expect(screen.getByText('e9 NES')).toBeTruthy();
    expect(screen.queryByText('i23 NES')).toBeNull();
    fireEvent.click(cell);
    expect(screen.queryByText(/not detected/i)).toBeNull();
    // No workbook while a selected population's table is on its way: it would
    // silently leave i23 out.
    const downloads = () => screen.getAllByRole('button', { name: 'Download Excel' }) as HTMLButtonElement[];
    expect(downloads().length).toBe(2);
    expect(downloads().every((b) => b.disabled)).toBe(true);

    // Once the sibling lands, i23 joins the matrix and the note goes.
    await waitFor(() => expect(held.has(resolvePathwayUrl(DS, 'i23'))).toBe(true));
    held.get(resolvePathwayUrl(DS, 'i23'))?.();
    await waitFor(() => expect(screen.getByText('i23 NES')).toBeTruthy());
    expect(screen.queryByText(/pathway tables…/)).toBeNull();
    await waitFor(() => expect(downloads().every((b) => !b.disabled)).toBe(true));
  });
});

describe('CompareTab — a pathway table that cannot be read', () => {
  let i23Sibling: 'fail' | 'ok';
  beforeEach(() => {
    i23Sibling = 'fail';
    saveWorkbook.mockClear();
    _setBundleTransport((url): Promise<BundleOutcome> => {
      if (url === resolveTrackUrl(DS, 'e9') || url === resolveTrackUrl(DS, 'i23')) {
        return Promise.resolve({ status: 'ok', value: { ...TRACK } });
      }
      if (url === resolvePathwayUrl(DS, 'e9')) return Promise.resolve({ status: 'ok', value: SIBLING });
      if (url === resolvePathwayUrl(DS, 'i23') && i23Sibling === 'ok') return Promise.resolve({ status: 'ok', value: SIBLING });
      return Promise.resolve({ status: 'load-failed' });
    });
  });

  it('names the population as not read, not as having no enrichment results', async () => {
    render(<CompareTab meta={null} dataset={DS} contrast={MACAQUE_CONTRAST} defaultPops={['e9', 'i23']} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Pathways' }));
    await waitFor(() => expect(screen.getByText(/Not in this matrix/).textContent).toContain('i23 (enrichment table not read)'));
    expect(screen.getByText('e9 NES')).toBeTruthy();
    expect(screen.queryByText(/no enrichment results/)).toBeNull();
  });

  // A workbook holds only the matrix's columns, so it says which were asked
  // for and left out: one made for e9 and i23 must not read as e9's alone.
  it("records the population left out, and why, in the workbook's metadata", async () => {
    render(<CompareTab meta={null} dataset={DS} contrast={MACAQUE_CONTRAST} defaultPops={['e9', 'i23']} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Pathways' }));
    await waitFor(() => expect(screen.getByText(/Not in this matrix/).textContent).toContain('i23'));
    const download = screen.getByRole('button', { name: 'Download Excel' }) as HTMLButtonElement;
    await waitFor(() => expect(download.disabled).toBe(false));
    fireEvent.click(download);
    await waitFor(() => expect(saveWorkbook).toHaveBeenCalledTimes(1));
    const [, sheets] = saveWorkbook.mock.calls[0];
    const metadata = JSON.stringify(sheets.find((sheet) => sheet.name === 'Metadata'));
    expect(metadata).toContain('columnsNotInMatrix');
    expect(metadata).toContain('enrichment table not read');
    expect(metadata).toContain('i23');
  });

  // Its track is ready, so no failed-load alert offers a retry: the note does.
  // The button unmounts with the column it retried; focus goes to its
  // neighbour (the view), never to the page.
  it('hands keyboard focus to the view when Try again leaves with its column', async () => {
    render(<CompareTab meta={null} dataset={DS} contrast={MACAQUE_CONTRAST} defaultPops={['e9', 'i23']} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Pathways' }));
    const retry = await screen.findByRole('button', { name: 'Try reading the enrichment table again' });
    retry.focus();
    expect(document.activeElement).toBe(retry);
    i23Sibling = 'ok';
    fireEvent.click(retry);
    await waitFor(() => expect(screen.getByText('i23 NES')).toBeTruthy());
    expect(retry.isConnected).toBe(false);
    expect(document.activeElement).not.toBe(document.body);
    expect((document.activeElement as HTMLElement).contains(screen.getByText('i23 NES'))).toBe(true);
    // Visible to the keyboard: the shared ring, not a bare outline: none.
    expect((document.activeElement as HTMLElement).className).toContain('focus-handoff');
    expect((document.activeElement as HTMLElement).style.outline).toBe('');
  });

  it('reads the table again from the note, and the population joins the matrix', async () => {
    render(<CompareTab meta={null} dataset={DS} contrast={MACAQUE_CONTRAST} defaultPops={['e9', 'i23']} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Pathways' }));
    const retry = await screen.findByRole('button', { name: 'Try reading the enrichment table again' });
    i23Sibling = 'ok';
    fireEvent.click(retry);
    await waitFor(() => expect(screen.getByText('i23 NES')).toBeTruthy());
    expect(screen.queryByText(/Not in this matrix/)).toBeNull();
  });
});

describe('ComparePathwayView — nothing to compare', () => {
  const input = (key: string, source: Partial<PathwaySource>): PathwayColumnInput => ({
    column: { key, label: key, color: '#000', qc: null },
    source: { status: 'ready', pathwaysSettled: true, dataset: { supportsPathways: true }, popData: null, ...source },
  });

  it('does not say "no enrichment results" about populations that failed to load', () => {
    render(<ComparePathwayView inputs={[input('e10', { status: 'failed' }), input('e11', { status: 'failed' })]} />);
    expect(screen.getByText('No pathway results to compare.')).toBeTruthy();
    expect(screen.getByText(/Not in this matrix/).textContent).toContain('e10 (failed to load) · e11 (failed to load)');
    expect(screen.queryByText(/includes pathway enrichment/)).toBeNull();
    expect(screen.getByText('The note above says why each population is left out.')).toBeTruthy();
  });

  it('says so when every population was read and has no enrichment table', () => {
    render(<ComparePathwayView inputs={[input('e10', { dataset: { supportsPathways: false } })]} />);
    expect(screen.getByText('None of the selected populations includes pathway enrichment.')).toBeTruthy();
  });

  it('names a column whose enrichment table could not be read, and never calls it "no enrichment results"', () => {
    render(<ComparePathwayView inputs={[input('e10', { pathwaysUnreadable: true }), input('e11', { pathwaysUnreadable: true })]} />);
    expect(screen.getByText(/Not in this matrix/).textContent).toContain('e10 (enrichment table not read) · e11 (enrichment table not read)');
    expect(screen.queryByText(/includes pathway enrichment/)).toBeNull();
    expect(screen.queryByText(/no enrichment results/)).toBeNull();
    expect(screen.getByText('No pathway results to compare.')).toBeTruthy();
  });

  it('names the first six held-out columns and opens the rest from "and N more" by keyboard or tap', () => {
    const keys = ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', 'e8'];
    render(<ComparePathwayView inputs={keys.map((k) => input(k, { status: 'failed' }))} />);
    const more = screen.getByText(/and 2 more/);
    expect(more.tagName).toBe('SUMMARY');
    // The shared disclosure, so its state shows: the chevron turns when open.
    expect(more.className).toContain('disclosure-summary');
    expect(more.querySelector('.motion-chevron')).toBeTruthy();
    const details = more.closest('details')!;
    expect(details.open).toBe(false);
    fireEvent.click(more);
    expect(details.open).toBe(true);
    expect(details.textContent).toContain('e7 (failed to load) · e8 (failed to load)');
  });

  // Removing the column a pathway was opened in, while another that may
  // report the same pathway is still arriving, must not close it for good.
  it('keeps an open pathway while a column that may hold it is still arriving', () => {
    const pd = buildPopData(POP_E9_FIXTURE, DS, MACAQUE_CONTRAST) as PopData;
    const arriving = input('i23', { pathwaysSettled: false });
    const { rerender } = render(<ComparePathwayView inputs={[input('e9', { popData: pd }), arriving]} />);
    fireEvent.click(screen.getByText('GOBP_NEURON_DIFFERENTIATION'));
    expect(screen.getByRole('button', { name: 'Close pathway detail' })).toBeTruthy();
    rerender(<ComparePathwayView inputs={[arriving]} />);
    rerender(<ComparePathwayView inputs={[input('i23', { popData: pd })]} />);
    expect(screen.getByRole('button', { name: 'Close pathway detail' })).toBeTruthy();
  });

  it('closes an open pathway once nothing pending could hold it', () => {
    const pd = buildPopData(POP_E9_FIXTURE, DS, MACAQUE_CONTRAST) as PopData;
    const { rerender } = render(<ComparePathwayView inputs={[input('e9', { popData: pd }), input('e10', { popData: pd })]} />);
    fireEvent.click(screen.getByText('GOBP_NEURON_DIFFERENTIATION'));
    rerender(<ComparePathwayView inputs={[input('e10', { status: 'failed' })]} />);
    rerender(<ComparePathwayView inputs={[input('e10', { popData: pd })]} />);
    expect(screen.queryByRole('button', { name: 'Close pathway detail' })).toBeNull();
  });

  it('offers Try again only where another read could succeed', () => {
    const retry = vi.fn();
    render(<ComparePathwayView inputs={[
      input('e10', { pathwaysUnreadable: true, pathwaysRetryable: false, retry }),
      input('e11', { pathwaysUnreadable: true, pathwaysRetryable: true, retry }),
    ]} />);
    // One retryable column: the singular label, and it retries only that one.
    fireEvent.click(screen.getByRole('button', { name: 'Try reading the enrichment table again' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('offers no Try again when every unread table is a cached miss', () => {
    render(<ComparePathwayView inputs={[input('e10', { pathwaysUnreadable: true, pathwaysRetryable: false, retry: vi.fn() })]} />);
    expect(screen.getByText(/Not in this matrix/).textContent).toContain('e10 (enrichment table not read)');
    expect(screen.queryByRole('button', { name: /Try reading/ })).toBeNull();
  });

  // In every host, not only the Compare tab: the compare set retrying a study
  // moves it to pending, and a workbook made then could not name it.
  it('holds both workbooks while any column is still arriving', () => {
    const pd = buildPopData(POP_E9_FIXTURE, DS, MACAQUE_CONTRAST) as PopData;
    const { rerender } = render(<ComparePathwayView inputs={[input('e9', { popData: pd }), input('i23', { pathwaysSettled: false })]} />);
    fireEvent.click(screen.getByText('GOBP_NEURON_DIFFERENTIATION'));
    const downloads = () => screen.getAllByRole('button', { name: 'Download Excel' }) as HTMLButtonElement[];
    expect(downloads().length).toBe(2);
    expect(downloads().every((b) => b.disabled)).toBe(true);
    rerender(<ComparePathwayView inputs={[input('e9', { popData: pd }), input('i23', { popData: pd })]} />);
    expect(downloads().every((b) => !b.disabled)).toBe(true);
  });

  // A pending column can supply a missing row, but not make it pass a filter.
  it('closes an open pathway the reader filters out, even while a column is arriving', () => {
    const pd = buildPopData(POP_E9_FIXTURE, DS, MACAQUE_CONTRAST) as PopData;
    const inputs = [input('e9', { popData: pd }), input('i23', { pathwaysSettled: false })];
    render(<ComparePathwayView inputs={inputs} />);
    fireEvent.click(screen.getByText('GOBP_NEURON_DIFFERENTIATION'));
    expect(screen.getByRole('button', { name: 'Close pathway detail' })).toBeTruthy();
    const search = screen.getByRole('searchbox', { name: 'Search pathways' }) as HTMLInputElement;
    fireEvent.change(search, { target: { value: 'no pathway is called this' } });
    fireEvent.change(search, { target: { value: '' } });
    expect(screen.queryByRole('button', { name: 'Close pathway detail' })).toBeNull();
  });

  it('says the results are still loading while one may arrive, and names only the column that failed', () => {
    render(<ComparePathwayView inputs={[input('e10', { status: 'failed' }), input('e11', { status: 'loading', pathwaysSettled: false })]} />);
    expect(screen.getByText('Loading pathway results…')).toBeTruthy();
    const note = screen.getByText(/Not in this matrix/).textContent ?? '';
    expect(note).toContain('e10 (failed to load)');
    expect(note).not.toContain('e11');
  });
});
