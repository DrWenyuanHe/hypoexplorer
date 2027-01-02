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
vi.mock('../data/symbolRenames', async importOriginal => ({
  ...(await importOriginal() as Record<string, unknown>),
  loadSymbolRenames: async () => ({ byMember: new Map() }),
}));

// The HypoMap export is not checked in; a three-context, 18-dataset fixture export is served
// to the atlas client through its in-memory transport. Study 3's card is blank. Pomc is detected
// more often in GABA-1 than in GLU-2, so the ranked cell types run against cluster order.
const pin = vi.hoisted(() => ({ tag: 'hypomap-atlas-test', archive: '', archiveSha256: '', manifestSha256: '' }));
vi.mock('../../hypomap-release.json', () => ({ default: pin }));

const { _resetAtlasCache, _setAtlasTransport } = await import('../search/hypomap/atlas');
const { c25Detail } = await import('../search/hypomap/cellAtlas');
const { HypoMapPreview } = await import('../search/hypomap/HypoMapPreview');

const { files, manifestSha256 } = atlasFiles({
  contexts: ['Whole hypothalamus', 'Arcuate hypothalamic nucleus', 'Supraoptic nucleus'],
  datasets: fixtureDatasets(18, i => (i < 2 ? [[100, 40, 10], [50, 20, 5]][i] : [10, 4, 1]))
    .map((ds, i) => ({ ...ds, typeEligible: [[60, 40, 0], [30, 20, 0]][i] ?? [6, 4, 0] }))
    .map((ds, i) => (i === 2 ? { ...ds, card: {} } : ds)),
  cellTypes: [{ label: 'C25-2: GLU-2', parent: 'C7-1: GLU' }, { label: 'C25-9: GABA-1', parent: 'C7-2: GABA' }],
  genes: [['ENSMUSG1', 'Pomc', 'pro-opiomelanocortin'], ['ENSMUSG2', 'Cartpt', 'CART prepropeptide'], ['ENSMUSG3', 'Trp53', 'transformation related protein 53']],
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

/** Opens the Spatial view (the panel opens on By cell type). */
async function renderSpatial() {
  const tablist = await renderReady();
  fireEvent.click(within(tablist).getByRole('tab', { name: /Spatial/ }));
  return tablist;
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
  it('opens on By cell type and switches views from a click, focusing the clicked tab', async () => {
    const tablist = await renderReady();
    const [cellTypes, spatial, datasets] = within(tablist).getAllByRole('tab');
    expect(within(tablist).getAllByRole('tab').map(tab => tab.querySelector('span')?.textContent)).toEqual(['By cell type', 'Spatial', 'By dataset']);
    expect(cellTypes.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(cellTypes.id);
    expect(screen.getByRole('button', { name: 'Download CSV' }).title).toMatch(/^Expression by cell type/);

    fireEvent.click(spatial);
    expect(spatial.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(spatial);
    expect(screen.getByRole('button', { name: 'Download CSV' }).title).toMatch(/^Spatial expression/);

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
    const [detection, mean] = screen.getAllByRole('button', { name: 'Download CSV' });
    expect(detection).not.toBeDisabled();
    const shown = Number(/\((\d+)\)/.exec(detection.title)?.[1]);
    expect(shown).toBeGreaterThan(0);
    downloadFile.mockClear();
    fireEvent.click(detection);
    expect(downloadFile).toHaveBeenCalledTimes(1);
    const [header, ...rows] = csvDownloadTable(downloadFile.mock.calls[0][1] as string);
    expect(header[0]).toBe('Dataset');
    expect(rows).toHaveLength(shown);
    // The mean chart's file says which mean it holds, as the chart title does.
    expect(mean.title).toMatch(/^Mean when detected for every dataset with a value/);
    fireEvent.click(mean);
    expect(downloadFile).toHaveBeenCalledTimes(2);
    expect(csvDownloadTable(downloadFile.mock.calls[1][1] as string)[0][3]).toBe('Mean when detected, ln(1 + counts per 10k)');
  });

  it('gives every dataset a named row of its own, with its value, and says which have none', async () => {
    const tablist = await renderReady();
    fireEvent.click(within(tablist).getByRole('tab', { name: /By dataset/ }));
    const chart = screen.getByRole('list', { name: '% detected' });
    const rows = within(chart).getAllByRole('listitem');
    expect(rows).toHaveLength(18);
    expect(rows.slice(0, 3).map(row => [row.querySelector('.hm-chart-name')?.textContent, row.querySelector('.hm-chart-value')?.textContent]))
      .toEqual([['Study 1', '20.00% 20 of 100'], ['Study 2', '10.00% 5 of 50'], ['Study 3', '—no value']]);
    // Each value has a dot on its own row, in its dataset's colour; no value, no dot.
    const dots = rows.map(row => row.querySelectorAll<HTMLElement>('.hm-chart-dot'));
    expect(dots.map(dot => dot.length)).toEqual([1, 1, ...Array(16).fill(0)]);
    expect(dots[0][0].style.left).toBe('20%');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Study 2' }));
    expect(rows.map(row => row.hasAttribute('data-checked'))).toEqual([false, true, ...Array(16).fill(false)]);
  });

  it('moves selection and focus with the arrow, Home and End keys', async () => {
    const tablist = await renderReady();
    const [cellTypes, spatial, datasets] = within(tablist).getAllByRole('tab');
    fireEvent.keyDown(cellTypes, { key: 'ArrowRight' });
    expect(spatial.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(spatial);
    fireEvent.keyDown(spatial, { key: 'ArrowRight' });
    expect(datasets.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(datasets, { key: 'ArrowRight' });
    expect(cellTypes.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(cellTypes);
    fireEvent.keyDown(cellTypes, { key: 'End' });
    expect(document.activeElement).toBe(datasets);
    fireEvent.keyDown(datasets, { key: 'Home' });
    expect(cellTypes.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(cellTypes, { key: 'Enter' });
    expect(cellTypes.getAttribute('aria-selected')).toBe('true');
  });

  it('scopes the summary to an off-plane region and resets it to the whole hypothalamus', async () => {
    await renderSpatial();
    expect(screen.queryByRole('button', { name: 'Reset to whole hypothalamus' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Supraoptic nucleus/ }));
    expect(screen.getByRole('heading', { name: 'Supraoptic nucleus' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reset to whole hypothalamus' }));
    expect(screen.getByRole('heading', { name: 'Whole hypothalamus' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reset to whole hypothalamus' })).toBeNull();
  });

  it('summarizes a scope by % detected and both means', async () => {
    await renderSpatial();
    // Whole hypothalamus: 25 of 150 cells, log sum 50 (studies 1 and 2; the rest lack the feature).
    const summary = document.querySelector('.hm-summary') as HTMLElement;
    expect(summary.textContent).toContain('16.67% detected');
    expect(summary.textContent).toContain('2.00 mean when detected');
    expect(summary.textContent).toContain('0.33 mean over all cells');
  });
});

describe('HypoMapPreview cell types', () => {
  async function openCellTypes() {
    await renderReady();
    return screen.getByRole('table', { name: 'Pomc detection by HypoMap cell type, most detected first' });
  }

  it('ranks cell types by pooled detection, most detected first, with class, C66 children, counts and both means', async () => {
    const table = await openCellTypes();
    const rows = within(table).getAllByRole('row').slice(1).map(row =>
      Array.from((row as HTMLTableRowElement).cells, cell => cell.textContent));
    // Both types pool under 100 cells; GLU-2 is a real HypoMap label, so its C66 children sit under its name.
    expect(rows).toEqual([
      ['GABA-1C25-9', 'GABA', '31.67%', '19 of 60', '2.00', '0.63'],
      [`GLU-2C25-2${c25Detail('C25-2: GLU-2')}`, 'GLU', '6.67%', '6 of 90', '1.00', '0.07'],
    ]);
    expect(within(table).getAllByRole('columnheader').map(header => header.textContent)).toEqual([
      'Cell type', 'Class', '% detected', 'Detected cells', 'Mean when detectedln(1 + counts per 10k)', 'Mean over all cellsln(1 + counts per 10k)',
    ]);
  });

  it('explains the pooling, the C66 children and the ambient-RNA caveat, and ranks by mean over all cells on request', async () => {
    await openCellTypes();
    // Behind the table's (?), so the table is the first thing read.
    expect(screen.queryByText(/cells pooled across the 18 contributing datasets/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'About detection by cell type' }));
    const help = screen.getByRole('tooltip');
    expect(help.textContent).toMatch(/cells pooled across the 18 contributing datasets/);
    expect(help.textContent).toMatch(/C25\s+clusters, each with its C7 class/);
    expect(help.textContent).toMatch(/finer C66 clusters/);
    expect(help.textContent).toMatch(/ambient RNA, so the mean over all cells is the steadier rank/);
    fireEvent.click(screen.getByRole('button', { name: 'Mean over all cells' }));
    expect(screen.getByRole('table', { name: 'Pomc detection by HypoMap cell type, highest mean over all cells first' })).toBeTruthy();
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
    // The body offers no second download: the tab header's button is the view's.
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    expect(downloadFile).toHaveBeenCalledTimes(1);
    const [header, ...rows] = csvDownloadTable(downloadFile.mock.calls[0][1] as string);
    expect(header.slice(0, 13)).toEqual([
      'Cell type', 'Cluster', 'Class', 'Detail', 'Note', 'Dataset', 'Accession', 'Dataset group', 'Eligible cells', 'Detected cells',
      '% detected', 'Mean when detected, ln(1 + counts per 10k)', 'Mean over all cells, ln(1 + counts per 10k)',
    ]);
    expect(rows).toHaveLength(2 * 19);
    expect(rows[0].slice(0, 6)).toEqual(['GLU-2', 'C25-2', 'GLU', c25Detail('C25-2: GLU-2'), '', 'All contributing datasets (pooled)']);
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
  it('says whose numbers a human symbol shows, in the panel and its downloads', async () => {
    downloadFile.mockClear();
    render(<HypoMapPreview symbol="TP53" />);
    expect(await screen.findByText('These numbers are for Trp53, the mouse counterpart of TP53.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    fireEvent.click(screen.getByRole('tab', { name: /Spatial/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Download CSV' }));
    expect(downloadFile).toHaveBeenCalledTimes(2);
    expect(downloadFile.mock.calls.map(([name]) => name)).toEqual([
      'hypomap-atlas-test_TP53 (stored as Trp53) · Expression by cell type.csv',
      'hypomap-atlas-test_TP53 (stored as Trp53) · Spatial expression.csv',
    ]);
    for (const [, href] of downloadFile.mock.calls) {
      const row = csvDownloadTable(href as string)[1];
      expect(JSON.parse(row[row.length - 1])).toMatchObject({ gene: { id: 'ENSMUSG3', symbol: 'Trp53' }, settings: { searchedSymbol: 'TP53' } });
    }
  });

  it('names an ambiguous symbol and its canonical candidates', async () => {
    render(<HypoMapPreview symbol="cart" />);
    expect(await screen.findByText('Multiple HypoMap features match cart. Search a canonical symbol: Cartpt, Cart-ps.')).toBeTruthy();
  });

  it('states the cohort and lists the off-plane region with its detection', async () => {
    await renderSpatial();
    expect(screen.getByText('Among cells included in HypoMap · 384,925 cells from 18 contributing datasets.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Supraoptic nucleus · 20.00%' })).toBeTruthy();
  });

  it('leaves the title to the drill that opens it and credits the atlas and its licence', async () => {
    await renderReady();
    const panel = screen.getByRole('region', { name: 'Mouse single-cell expression in HypoMap' });
    expect(within(panel).queryAllByRole('heading', { level: 3 })).toEqual([]);
    const credit = panel.querySelector('.portal-credit') as HTMLElement;
    expect(credit.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'Steuernagel et al. 2022, Nat Metab (doi:10.1038/s42255-022-00657-y). Atlas from CELLxGENE Discover '
      + '(dataset dbb4e1ed-d820-4e83-981f-88ef7eb55a35, version 2408fb24-d43f-42a2-8962-72ad13b899e8), CC BY 4.0, '
      + 'aggregated per gene, region and cell type by HypoExplorer.',
    );
    expect(within(credit).getByRole('link', { name: 'doi:10.1038/s42255-022-00657-y' }).getAttribute('href'))
      .toBe('https://doi.org/10.1038/s42255-022-00657-y');
    expect(within(credit).getByRole('link', { name: 'CC BY 4.0' }).getAttribute('href')).toBe('https://creativecommons.org/licenses/by/4.0/');
    expect(Array.from(credit.querySelectorAll('a'), link => link.className)).toEqual(['site-reference-link', 'site-reference-link']);
  });
});
