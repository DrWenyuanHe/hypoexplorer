import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildSymbolRenames, type SymbolRenames } from '../data/symbolRenames';
import { openingAnalysis } from '../explorer/explorerSession';
import { parseRoute, routeHref } from '../utils/appLinks';
import { type CellAtlasSpec, cellAtlasFiles, cellMemoryTransport } from './cellAtlasFixture';
import { csvDownloadTable } from './csvDownload';

// The macaque viewer under the species row, over a schema-3 fixture with the real cohort's
// shape (six animals, 60 populations holding 343,111 of 346,100 nuclei): the cohort line,
// the ranking, the Normal and Obese columns, the dashed dot of an animal under 15 nuclei,
// the link from each population to its obese-vs-normal analysis in the explorer, the CSV's
// provenance and the stored symbol of a gene found under another HGNC symbol.

const pin = vi.hoisted(() => ({ tag: 'macaque-atlas-test', archive: '', archiveSha256: '', manifestSha256: '' }));
vi.mock('../../macaque-atlas-release.json', () => ({ default: pin }));
const renames = vi.hoisted(() => ({ table: { byMember: new Map() } as SymbolRenames | null }));
vi.mock('../data/symbolRenames', async (importOriginal) => ({
  ...(await importOriginal() as Record<string, unknown>),
  loadSymbolRenames: async () => renames.table,
}));
const downloadFile = vi.hoisted(() => vi.fn());
vi.mock('../utils/exportAction', async (importOriginal) => ({
  ...(await importOriginal() as Record<string, unknown>),
  downloadFile,
}));

const { _resetMacaqueAtlas, _setMacaqueTransport, MACAQUE_SOURCE } = await import('../search/macaqueAtlas/atlas');
const { MacaquePanel } = await import('../search/macaqueAtlas/MacaquePanel');

const ANIMALS = ['S001', 'S002', 'S003', 'S004', 'S005', 'S006'];
// key, name, class, nuclei per animal (as provenance.json publishes them), synthetic POMC detected
// per animal (the real per-animal counts are not committed), mean when detected
const NAMED = [
  ['e9', 'POMC/TBX3', 'Glutamatergic', [2638, 2238, 1425, 840, 811, 1903], [1500, 1600, 1000, 600, 500, 1200], 3],
  ['i23', 'AGRP/MCTP2', 'GABAergic', [1433, 1043, 1092, 594, 467, 764], [200, 200, 100, 300, 100, 100], 1.5],
  ['TanyB', 'Tanycyte B', 'Non-neuronal', [2527, 557, 1684, 3322, 2123, 769], [400, 100, 200, 1700, 200, 100], 2],
  ['e36', 'CARTPT/GHR', 'Glutamatergic', [13, 421, 749, 216, 466, 366], [2, 50, 30, 10, 20, 10], 1.5],
] as const;
// Per animal: nuclei in the registered populations (the last fixture population takes the
// remainder), and in the three labels the registry leaves out.
const REGISTERED = [60436, 59539, 51246, 42739, 52788, 76363];
const UNREGISTERED = { e27: [2616, 223, 9, 2, 2, 12], e47: [2, 8, 4, 3, 3, 3], h46: [33, 17, 17, 12, 11, 12] };

function macaqueSpec(): CellAtlasSpec {
  const groups = [
    ...NAMED.map(([key, name, parent]) => ({ key, code: key, name, parent })),
    ...Array.from({ length: 56 }, (_, i) => ({ key: `p${i}`, code: `p${i}`, name: `Population ${i}`, parent: 'Non-neuronal' })),
  ];
  return {
    atlas: 'macaque-atlas',
    units: ANIMALS.map((id, u) => ({ id: `HCA_Macaque001_${id}`, label: `${id} (${u < 3 ? 'Normal' : 'Obese'})`, group: u < 3 ? 'Normal' : 'Obese' })),
    groups,
    eligible: ANIMALS.map((_, u) => {
      const row = groups.map((_, g) => (g < NAMED.length ? NAMED[g][3][u] : 50));
      row[row.length - 1] += REGISTERED[u] - row.reduce((sum, n) => sum + n, 0);
      return row;
    }),
    genes: [['POMC', 'POMC', ''], ['OLDSYM', 'OLDSYM', ''], ['TRAF3IP1', 'TRAF3IP1', '']],
    aliases: { mipt3: [2] },
    records: {
      0: ANIMALS.map((_, u): [number[], number[]] => [
        groups.map((_, g) => (g < NAMED.length ? NAMED[g][4][u] : 0)),
        groups.map((_, g) => (g < NAMED.length ? NAMED[g][4][u] * NAMED[g][5] : 0)),
      ]),
    },
    atlasCells: 346_100,
    cellNoun: 'nuclei',
    level: 'registered',
    cohort: 'Lei et al. 2024 macaque hypothalamus snRNA-seq (CNP0003785)',
    extra: { min_cells: 15, unregistered: UNREGISTERED },
  };
}

beforeEach(() => {
  _resetMacaqueAtlas();
  renames.table = { byMember: new Map() };
  downloadFile.mockClear();
  const { files, manifestSha256 } = cellAtlasFiles(macaqueSpec());
  pin.manifestSha256 = manifestSha256;
  _setMacaqueTransport(cellMemoryTransport(files).transport);
});

describe('MacaquePanel', () => {
  it('ranks the populations by % detected, with Normal and Obese columns and no CPM', async () => {
    render(<MacaquePanel symbol="Pomc" />);
    const table = await screen.findByRole('table', { name: 'POMC detection by Macaque atlas population, most detected first' });
    expect(screen.getByText('346,100 nuclei from 6 animals (3 Normal, 3 Obese); the 343,111 in the 60 populations registered '
      + 'for the macaque_snrna dataset are shown, pooled over animals (e27, e47 and h46 are not registered).')).toBeTruthy();
    const headers = within(table).getAllByRole('columnheader').map(cell => cell.textContent);
    expect(headers).toEqual([
      'Population', 'Class', '% detected', 'Detected nuclei', '% detected, Normal', '% detected, Obese',
      'Mean when detected' + 'ln(1 + counts per 10k)', 'Mean over all nuclei' + 'ln(1 + counts per 10k)', 'Open',
    ]);
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.slice(0, 4).map(row => within(row).getByRole('rowheader').firstChild?.textContent))
      .toEqual(['POMC/TBX3', 'Tanycyte B', 'AGRP/MCTP2', 'CARTPT/GHR']);
    const e9 = within(rows[0]).getAllByRole('cell').map(cell => cell.textContent);
    expect(e9.slice(0, 6)).toEqual(['Glutamatergic', '64.94%', '6,400 of 9,855', '65.07% 4,100/6,301', '64.72% 2,300/3,554', '3.00']);
    expect(table.textContent).not.toMatch(/CPM/);
    // How to read the table is behind its (?).
    fireEvent.click(screen.getByRole('button', { name: 'About detection by population' }));
    expect(screen.getByRole('tooltip').textContent).toMatch(/ambient RNA.*descriptive, with no test.*fewer than 15 nuclei.*only macaque expression readout/);
    expect(screen.getByText('Lei et al. 2024, Cell Metab (CNP0003785) · aggregated per population by HypoExplorer')).toBeTruthy();
    // The line's count is what the table pools: every population's eligible nuclei.
    fireEvent.click(screen.getByRole('button', { name: 'Show all 60 populations' }));
    const pooledNuclei = within(table).getAllByRole('row').slice(1)
      .map(row => Number(within(row).getAllByRole('cell')[2].textContent?.replace(/^[\d,]+ of /, '').replace(/,/g, '')));
    expect(pooledNuclei).toHaveLength(60);
    expect(pooledNuclei.reduce((sum, n) => sum + n, 0)).toBe(343_111);
  });

  it('links each population to its obese-vs-normal analysis in the explorer with the gene selected', async () => {
    render(<MacaquePanel symbol="Pomc" />);
    const link = await screen.findByRole('link', { name: 'Open e9 in the explorer' });
    const href = link.getAttribute('href') ?? '';
    expect(href).toBe(routeHref({
      view: 'explorer', datasetId: 'macaque_snrna', trackId: 'e9',
      analysis: openingAnalysis({ contrastId: 'obese_vs_normal', genes: ['POMC'], chartScale: 'native' }),
    }));
    expect(href.startsWith('#/dataset/macaque_snrna/e9?analysis=')).toBe(true);
    expect(parseRoute(href)).toMatchObject({
      view: 'explorer', datasetId: 'macaque_snrna', trackId: 'e9', analysis: { contrastId: 'obese_vs_normal', genes: ['POMC'] },
    });
    expect(screen.getByRole('link', { name: 'Open i23 in the explorer' }).getAttribute('href'))
      .toMatch(/^#\/dataset\/macaque_snrna\/i23\?analysis=/);
  });

  it('draws a dashed dot for an animal with fewer than 15 nuclei of a population', async () => {
    const { container } = render(<MacaquePanel symbol="POMC" />);
    await screen.findByRole('table');
    const few = [...container.querySelectorAll('circle[data-few]')];
    expect(few).toHaveLength(1);
    expect(few[0].getAttribute('stroke-dasharray')).toBe('2 1.5');
    expect(few[0].querySelector('title')?.textContent)
      .toBe('S001 (Normal) · CARTPT/GHR: 15.38% detected (2 of 13 nuclei) · fewer than 15 nuclei');
    expect(screen.getByText(/fewer than 15 nuclei/, { selector: '.sc-legend-item' })).toBeTruthy();
  });

  it('downloads a CSV that names the macaque atlas, its release and citation', async () => {
    render(<MacaquePanel symbol="Pomc" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Download CSV' }));
    await waitFor(() => expect(downloadFile).toHaveBeenCalledTimes(1));
    const [name, href] = downloadFile.mock.calls[0] as [string, string];
    expect(name).toBe('macaque-atlas-test_POMC · Expression by population.csv');
    const [header, pooled, first] = csvDownloadTable(href);
    expect(header.slice(0, 13)).toEqual([
      'Population', 'Cluster', 'Class', 'Detail', 'Note', 'Animal', 'Animal ID', 'Animal group', 'Eligible nuclei', 'Detected nuclei',
      '% detected', 'Mean when detected, ln(1 + counts per 10k)', 'Mean over all nuclei, ln(1 + counts per 10k)',
    ]);
    expect(header.some(cell => cell.includes('CPM'))).toBe(false);
    expect(pooled.slice(0, 10)).toEqual(['POMC/TBX3', 'e9', 'Glutamatergic', '', '', 'All contributing animals (pooled)', '', '', '9855', '6400']);
    expect(first.slice(5, 10)).toEqual(['S001 (Normal)', 'HCA_Macaque001_S001', 'Normal', '2638', '1500']);
    expect(JSON.parse(pooled[pooled.length - 1])).toMatchObject({
      exportKind: 'macaque_atlas_cell_types',
      atlas: {
        name: 'Macaque atlas', releaseTag: 'macaque-atlas-test', manifestSha256: pin.manifestSha256,
        cohort: 'Lei et al. 2024 macaque hypothalamus snRNA-seq (CNP0003785)', citation: 'Lei et al. Cell Metab. 2024 (PMID 38325338)',
        doi: '10.1016/j.cmet.2024.01.003', license: 'Not recorded: CNGB CNP0003785 terms', licenseUrl: null,
      },
      dataset: MACAQUE_SOURCE.dataset,
      evidence: MACAQUE_SOURCE.evidence,
      settings: { level: 'registered' },
    });
  });

  it('names the stored symbol when the gene was found under its HGNC rename', async () => {
    renames.table = buildSymbolRenames({ v: 1, authorities: ['HGNC'], groups: [[0, 'NEWSYM', 'OLDSYM']] });
    render(<MacaquePanel symbol="NEWSYM" />);
    expect(await screen.findByText(/These numbers are for OLDSYM, another name of NEWSYM\./)).toBeTruthy();
    expect(screen.getByRole('table', { name: /^OLDSYM detection by Macaque atlas population/ })).toBeTruthy();
  });

  it('names the stored symbol when the gene was found under a release alias, in the panel and its CSV', async () => {
    render(<MacaquePanel symbol="MIPT3" />);
    expect(await screen.findByText(/These numbers are for TRAF3IP1\. HGNC lists MIPT3 as another name of TRAF3IP1\./)).toBeTruthy();
    expect(screen.getByRole('table', { name: /^TRAF3IP1 detection by Macaque atlas population/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    await waitFor(() => expect(downloadFile).toHaveBeenCalledTimes(1));
    const [name, href] = downloadFile.mock.calls[0] as [string, string];
    expect(name).toBe('macaque-atlas-test_MIPT3 (stored as TRAF3IP1) · Expression by population.csv');
    const [, pooled] = csvDownloadTable(href);
    expect(JSON.parse(pooled[pooled.length - 1])).toMatchObject({
      gene: { id: 'TRAF3IP1', symbol: 'TRAF3IP1' },
      settings: { level: 'registered', searchedSymbol: 'MIPT3' },
    });
  });
});
