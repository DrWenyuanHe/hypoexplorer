import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { tabKeyTarget } from '../utils/tabKeys';
import { atlasFiles, fixtureDatasets, memoryTransport } from './hypomapFixture';
import { csvDownloadTable } from './csvDownload';

const downloadFile = vi.hoisted(() => vi.fn());
vi.mock('../utils/exportAction', async (importOriginal) => ({
  ...(await importOriginal() as Record<string, unknown>),
  downloadFile,
}));

// The HypoMap export is not checked in; a three-context, 18-dataset fixture export is served
// to the atlas client through its in-memory transport. Study 3's card is blank. Pomc is detected
// more often in GABA-1 than in GLU-2, so the ranked cell types run against cluster order.
const pin = vi.hoisted(() => ({ tag: 'hypomap-atlas-test', archive: '', archiveSha256: '', manifestSha256: '' }));
vi.mock('../../hypomap-release.json', () => ({ default: pin }));

const { _resetAtlasCache, _setAtlasTransport } = await import('../search/hypomap/atlas');
const { HypoMapPreview } = await import('../search/hypomap/HypoMapPreview');

const { files, manifestSha256 } = atlasFiles({
  contexts: ['Whole hypothalamus', 'Arcuate hypothalamic nucleus', 'Supraoptic nucleus'],
  datasets: fixtureDatasets(18, i => (i < 2 ? [[100, 40, 10], [50, 20, 5]][i] : [10, 4, 1]))
    .map((ds, i) => ({ ...ds, typeEligible: [[60, 40, 0], [30, 20, 0]][i] ?? [6, 4, 0] }))
    .map((ds, i) => (i === 2 ? { ...ds, card: {} } : ds)),
  cellTypes: [{ label: 'C25-2: GLU-2', parent: 'C7-1: GLU' }, { label: 'C25-9: GABA-1', parent: 'C7-2: GABA' }],
  genes: [['ENSMUSG1', 'Pomc', 'pro-opiomelanocortin'], ['ENSMUSG2', 'Cartpt', 'CART prepropeptide']],
  aliases: { cart: [1] },
  outside: { cart: ['Cart-ps'] },
  records: { 0: [[[20, 10, 2], [40, 20, 4]], [[5, 4, 1], [10, 8, 2]], ...Array(16).fill(null)] },
  typeRecords: { 0: [[[6, 14, 0], [6, 28, 0]], [[0, 5, 0], [0, 10, 0]], ...Array(16).fill(null)] },
});

beforeEach(() => {
  pin.manifestSha256 = manifestSha256;
  _resetAtlasCache();
  _setAtlasTransport(memoryTransport(files).transport);
});

async function renderReady() {
  render(<HypoMapPreview symbol="Pomc" />);
  return screen.findByRole('tablist', { name: 'HypoMap view' });
}

describe('tabKeyTarget', () => {
  it('wraps the arrow keys, jumps with Home and End and ignores other keys', () => {
    expect(tabKeyTarget('ArrowRight', 2, 3)).toBe(0);
    expect(tabKeyTarget('ArrowLeft', 0, 3)).toBe(2);
    expect(tabKeyTarget('Home', 2, 3)).toBe(0);
    expect(tabKeyTarget('End', 0, 3)).toBe(2);
    expect(tabKeyTarget('Enter', 1, 3)).toBeNull();
  });
});

describe('HypoMapPreview views', () => {
  it('switches views from a click, focusing the clicked tab and showing the spatial export only on Spatial', async () => {
    const tablist = await renderReady();
    const [spatial, datasets] = within(tablist).getAllByRole('tab');
    expect(spatial.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(spatial.id);
    expect(screen.getByRole('button', { name: 'Download CSV' })).toBeTruthy();

    fireEvent.click(datasets);
    expect(datasets.getAttribute('aria-selected')).toBe('true');
    expect(datasets.tabIndex).toBe(0);
    expect(spatial.tabIndex).toBe(-1);
    expect(document.activeElement).toBe(datasets);
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(datasets.id);
    expect(screen.queryByTitle(/^Spatial expression/)).toBeNull();
    expect(screen.getByRole('combobox', { name: 'Region' })).toBeTruthy();
  });

  it('downloads every dataset with a value in one press when none is ticked', async () => {
    const tablist = await renderReady();
    fireEvent.click(within(tablist).getByRole('tab', { name: /By dataset/ }));
    const [detection] = screen.getAllByRole('button', { name: 'Download CSV' });
    expect(detection).not.toBeDisabled();
    const shown = Number(/\((\d+)\)/.exec(detection.title)?.[1]);
    expect(shown).toBeGreaterThan(0);
    downloadFile.mockClear();
    fireEvent.click(detection);
    expect(downloadFile).toHaveBeenCalledTimes(1);
    const [header, ...rows] = csvDownloadTable(downloadFile.mock.calls[0][1] as string);
    expect(header[0]).toBe('Dataset');
    expect(rows).toHaveLength(shown);
  });

  it('moves selection and focus with the arrow, Home and End keys', async () => {
    const tablist = await renderReady();
    const [spatial, datasets, cellTypes] = within(tablist).getAllByRole('tab');
    fireEvent.keyDown(spatial, { key: 'ArrowRight' });
    expect(datasets.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(datasets);
    fireEvent.keyDown(datasets, { key: 'ArrowRight' });
    expect(cellTypes.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(cellTypes, { key: 'ArrowRight' });
    expect(spatial.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(spatial);
    fireEvent.keyDown(spatial, { key: 'End' });
    expect(document.activeElement).toBe(cellTypes);
    fireEvent.keyDown(cellTypes, { key: 'Home' });
    expect(spatial.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(spatial, { key: 'Enter' });
    expect(spatial.getAttribute('aria-selected')).toBe('true');
  });

  it('scopes the summary to an off-plane region and resets it to the whole hypothalamus', async () => {
    await renderReady();
    expect(screen.queryByRole('button', { name: 'Reset to whole hypothalamus' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Supraoptic nucleus/ }));
    expect(screen.getByRole('heading', { name: 'Supraoptic nucleus' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reset to whole hypothalamus' }));
    expect(screen.getByRole('heading', { name: 'Whole hypothalamus' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reset to whole hypothalamus' })).toBeNull();
  });
});

describe('HypoMapPreview cell types', () => {
  async function openCellTypes() {
    const tablist = await renderReady();
    fireEvent.click(within(tablist).getByRole('tab', { name: /By cell type/ }));
    return screen.getByRole('table', { name: /Pomc detection by HypoMap cell type/ });
  }

  it('ranks cell types by pooled detection, most detected first, with class, counts and mean', async () => {
    const table = await openCellTypes();
    const rows = within(table).getAllByRole('row').slice(1).map(row =>
      Array.from((row as HTMLTableRowElement).cells, cell => cell.textContent));
    expect(rows).toEqual([
      ['GABA-1C25-9', 'GABA', '31.67%', '19of 60', '2.00'],
      ['GLU-2C25-2', 'GLU', '6.67%', '6of 90', '1.00'],
    ]);
  });

  it("draws each study's cells of a type as a dot labelled with its counts, and a ring when none is detected", async () => {
    await openCellTypes();
    const matrix = screen.getByRole('img', { name: /% detected by cell type and contributing dataset/ });
    const dots = Object.fromEntries(Array.from(matrix.querySelectorAll('circle > title'), title => [title.textContent, title.parentElement]));
    // Studies 3 to 18 hold these types but lack the feature: no dot, not a zero.
    expect(Object.keys(dots)).toEqual([
      'Study 1 · GABA-1: 35.00% detected (14 of 40 cells)', 'Study 2 · GABA-1: 25.00% detected (5 of 20 cells)',
      'Study 1 · GLU-2: 10.00% detected (6 of 60 cells)', 'Study 2 · GLU-2: 0.00% detected (0 of 30 cells)',
    ]);
    expect(dots['Study 1 · GABA-1: 35.00% detected (14 of 40 cells)']?.getAttribute('fill')).toBe('#376592');
    expect(dots['Study 2 · GLU-2: 0.00% detected (0 of 30 cells)']?.getAttribute('fill')).toBe('none');
  });

  it('downloads every cell type, pooled and per dataset, from the header button', async () => {
    await openCellTypes();
    downloadFile.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    expect(downloadFile).toHaveBeenCalledTimes(1);
    const [header, ...rows] = csvDownloadTable(downloadFile.mock.calls[0][1] as string);
    expect(header.slice(0, 4)).toEqual(['Cell type', 'Cluster', 'Class', 'Dataset']);
    expect(rows).toHaveLength(2 * 19);
    expect(rows[0].slice(0, 4)).toEqual(['GLU-2', 'C25-2', 'GLU', 'All contributing datasets (pooled)']);
  });
});

describe('HypoMapPreview study details', () => {
  async function checkDataset(label: string) {
    const tablist = await renderReady();
    fireEvent.click(within(tablist).getByRole('tab', { name: /By dataset/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: label }));
    return screen.getByRole('region', { name: label });
  }

  it("shows a checked dataset's publication, linked, and its study card fields", async () => {
    const card = await checkDataset('Study 2');
    const link = within(card).getByRole('link', { name: 'Author2 et al. 2021, Cell (opens in a new tab)' });
    expect(link.getAttribute('href')).toBe('https://pubmed.ncbi.nlm.nih.gov/1002/');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    const facts = Object.fromEntries(within(card).getAllByRole('term').map(term => [term.textContent, term.nextElementSibling?.textContent]));
    expect(facts).toEqual({
      Technology: '10x v3 (nuclei)', 'Region sampled': 'Hypothalamus', Sex: 'M & F', Age: 'adult (6+ wk)',
      Condition: 'normal chow', 'Cells in HypoMap': '2,000',
    });
  });

  it("says so when a dataset's study card is blank", async () => {
    const card = await checkDataset('Study 3');
    expect(within(card).getByText('No study details recorded.')).toBeTruthy();
    expect(within(card).queryByRole('link')).toBeNull();
    expect(within(card).queryAllByRole('term')).toEqual([]);
  });
});

describe('HypoMapPreview states', () => {
  it('names an ambiguous symbol and its canonical candidates', async () => {
    render(<HypoMapPreview symbol="cart" />);
    expect(await screen.findByText('Multiple HypoMap features match cart. Search a canonical symbol: Cartpt, Cart-ps.')).toBeTruthy();
  });

  it('states the cohort and lists the off-plane region with its detection', async () => {
    await renderReady();
    expect(screen.getByText('Among cells included in HypoMap · 384,925 cells from 18 contributing datasets.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Supraoptic nucleus · 20.00%' })).toBeTruthy();
  });
});
