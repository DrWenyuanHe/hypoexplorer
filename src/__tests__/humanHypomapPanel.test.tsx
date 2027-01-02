import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type CellAtlasSpec, cellAtlasFiles, cellMemoryTransport } from './cellAtlasFixture';
import { csvDownloadTable } from './csvDownload';

// The HYPOMAP snRNA-seq panel over an in-memory release with the published cohort's
// 11 donors: C4 ranking, the C4/C3/C2 switch, the CSV's headers and provenance.

const pin = vi.hoisted(() => ({ tag: 'hypomap-human-test', archive: '', archiveSha256: '', manifestSha256: '' }));
vi.mock('../../hypomap-human-release.json', () => ({ default: pin }));
const downloadFile = vi.hoisted(() => vi.fn());
vi.mock('../utils/exportAction', async importOriginal => ({ ...(await importOriginal() as Record<string, unknown>), downloadFile }));
vi.mock('../data/symbolRenames', async importOriginal => ({
  ...(await importOriginal() as Record<string, unknown>),
  loadSymbolRenames: async () => ({ byMember: new Map() }),
}));

const { humanReader, HUMAN_COHORT } = await import('../search/hypomapHuman/atlas');
const { HumanPanel } = await import('../search/hypomapHuman/HumanPanel');

const DONORS = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'S1', 'S2', 'S3'];
const MID = { C2: 'C2-44 Mid-2 GABA-GLU-3', C1: 'C1-9 Neuron', C0: 'C0-3 Neuron' };
const GROUPS = [
  { key: 'C4-2 Astrocytes GFAP', code: 'C4-2', name: 'Astrocytes GFAP', parent: 'AstroEpendymal', region: null,
    parents: { C3: 'C3-3 Astrocytes', C2: 'C2-1 Astrocytes', C1: 'C1-1 Astrocytes', C0: 'C0-1 AstroEpendymal' } },
  { key: 'C4-373 Mid-2 GABA-GLU-3 POMC PRDM12', code: 'C4-373', name: 'Mid-2 GABA-GLU-3 POMC PRDM12', parent: 'Neuron', region: 'ARC',
    parents: { C3: 'C3-129 Mid-2 GABA-GLU-3 POMC', ...MID } },
  { key: 'C4-374 Mid-2 GABA-GLU-3 POMC CALCR', code: 'C4-374', name: 'Mid-2 GABA-GLU-3 POMC CALCR', parent: 'Neuron', region: 'ARC',
    parents: { C3: 'C3-129 Mid-2 GABA-GLU-3 POMC', ...MID } },
];
const ELIGIBLE = DONORS.map((id, u) => (id.startsWith('S') ? [100, 200, 100] : [u === 0 ? 0 : 100, u < 2 ? 10 : 0, 0]));
ELIGIBLE[0][0] = HUMAN_COHORT.nuclei - ELIGIBLE.flat().reduce((sum, n) => sum + n, 0);
// POMC: C4-374 leads in Tadross T1 only; C4-373 is the most detected pooled.
const pair = (u: number): [number[], number[]] => (DONORS[u].startsWith('S')
  ? [[0, 150, 40], [0, 300, 40]]
  : u === 0 ? [[0, 5, 0], [0, 10, 0]] : [[0, 0, 0], [0, 0, 0]]);

function serve() {
  const spec: CellAtlasSpec = {
    atlas: 'hypomap-human',
    units: DONORS.map(id => ({ id, label: id, group: id.startsWith('T') ? 'Tadross' : 'Siletti' })),
    groups: GROUPS, eligible: ELIGIBLE,
    genes: [['ENSG00000115138', 'POMC', ''], ['ENSG00000159723', 'AGRP', '']],
    records: { 0: DONORS.map((_, u) => pair(u)) },
    cohort: 'Published human HYPOMAP snRNA-seq atlas (Tadross et al. 2025)', atlasCells: HUMAN_COHORT.nuclei,
    extra: { region_names: { ARC: 'Arcuate nucleus' } },
  };
  const { files, manifestSha256 } = cellAtlasFiles(spec);
  pin.manifestSha256 = manifestSha256;
  humanReader.setTransport(cellMemoryTransport(files).transport);
}

beforeEach(() => {
  humanReader.reset();
  downloadFile.mockClear();
  serve();
});

describe('HumanPanel', () => {
  it('ranks the C4 clusters by % detected, with the cohort, caveats, region note and Dataset columns', async () => {
    render(<HumanPanel symbol="Pomc" />);
    const table = await screen.findByRole('table', { name: 'POMC detection by HYPOMAP snRNA-seq cell type, most detected first' });
    expect(screen.getByText(/433,369 nuclei from 11 donors \(8 Tadross et al\. 2025, 3 Siletti et al\. 2023\)/)).toBeTruthy();
    // How to read the table is behind its (?).
    expect(screen.queryByText(/not a dissection/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'About detection by cell type' }));
    expect(screen.getByRole('tooltip').textContent).toMatch(/not a dissection.*Human Protein Atlas snRNA-seq clusters tile.*not independent.*ambient RNA/);
    expect(screen.getByText(/aggregated by HypoExplorer/).textContent).toMatch(/^Tadross et al\. 2025, Nature, with nuclei of Siletti et al\. 2023, Science · CELLxGENE Discover, CC BY 4\.0/);
    expect(within(table).getAllByRole('rowheader').map(cell => cell.firstChild?.textContent))
      .toEqual(['Mid-2 GABA-GLU-3 POMC PRDM12', 'Mid-2 GABA-GLU-3 POMC CALCR', 'Astrocytes GFAP']);
    const headers = within(table).getAllByRole('columnheader').map(cell => cell.textContent);
    expect(headers.slice(0, 6)).toEqual(['Cell type', 'Class', '% detected', 'Detected nuclei', '% detected, Tadross', '% detected, Siletti']);
    const lead = within(table).getAllByRole('row')[1];
    expect(lead.querySelector('.sc-note')?.textContent).toBe('Region (cluster-assigned): Arcuate nucleus');
    expect(lead.querySelector('.sc-detail')).toBeNull();
    // 455 of 620: Tadross 5 of 20 (25%), Siletti 450 of 600 (75%).
    expect([...lead.querySelectorAll('td')].map(cell => cell.textContent).slice(0, 5))
      .toEqual(['Neuron', '73.39%', '455 of 620', '25.00% 5/20', '75.00% 450/600']);
    const matrix = screen.getByRole('img', { name: /POMC % detected by cell type and contributing donor/ });
    expect(matrix.querySelector('circle[data-few]')).toBeNull();
    expect(matrix.textContent).toContain('50.00% detected (5 of 10 nuclei)');
    expect(screen.queryByText(/stores Pomc as/)).toBeNull();
  });

  it('switches to the exact C3 roll-up and writes a CSV naming the atlas, its release and level', async () => {
    render(<HumanPanel symbol="POMC" />);
    await screen.findByRole('table');
    expect(screen.getAllByRole('button').map(button => button.textContent))
      .toEqual(expect.arrayContaining(['C4 (3 clusters)', 'C3 (2 clusters)', 'C2 (2 clusters)']));
    fireEvent.click(screen.getByRole('button', { name: 'C3 (2 clusters)' }));
    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('rowheader').map(cell => cell.firstChild?.textContent)).toEqual(['Mid-2 GABA-GLU-3 POMC', 'Astrocytes']);
    expect([...within(table).getAllByRole('row')[1].querySelectorAll('td')].map(cell => cell.textContent).slice(1, 2)).toEqual(['62.50%']);
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    await waitFor(() => expect(downloadFile).toHaveBeenCalledTimes(1));
    const [name, href] = downloadFile.mock.calls[0] as [string, string];
    expect(name).toBe('hypomap-human-test_POMC · Expression by cell type.csv');
    const [header, pooled, first] = csvDownloadTable(href);
    expect(header.slice(0, 13)).toEqual([
      'Cell type', 'Cluster', 'Class', 'Detail', 'Note', 'Donor', 'Donor ID', 'Donor group', 'Eligible nuclei', 'Detected nuclei',
      '% detected', 'Mean when detected, ln(1 + counts per 10k)', 'Mean over all nuclei, ln(1 + counts per 10k)',
    ]);
    expect(pooled.slice(0, 10)).toEqual([
      'Astrocytes', 'C3-3', 'AstroEpendymal', '', '', 'All contributing donors (pooled)', '', '', String(HUMAN_COHORT.nuclei - 920), '0',
    ]);
    expect(first.slice(5, 8)).toEqual(['T1', 'T1', 'Tadross']);
    expect(header).toEqual(expect.arrayContaining(['AtlasRelease', 'AtlasManifestSHA256', 'ExportMetadataJSON']));
    expect(pooled[header.indexOf('AtlasRelease')]).toBe('hypomap-human-test');
    expect(pooled[header.indexOf('AtlasManifestSHA256')]).toBe(pin.manifestSha256);
    const metadata = JSON.parse(pooled[header.indexOf('ExportMetadataJSON')]);
    expect(metadata.atlas).toMatchObject({
      name: 'HYPOMAP snRNA-seq', releaseTag: 'hypomap-human-test', manifestSha256: pin.manifestSha256,
      doi: '10.1038/s41586-024-08504-8', license: 'CC BY 4.0',
    });
    expect(metadata.settings).toEqual({ level: 'C3' });
    expect(metadata.exportKind).toBe('hypomap_human_cell_types');
    expect(metadata.dataset).toContain('not a registered HypoExplorer dataset');
  });

  it('says HYPOMAP lists no gene by a name it does not hold, the release having no aliases', async () => {
    render(<HumanPanel symbol="TAC2" />);
    expect(await screen.findByText('HYPOMAP snRNA-seq lists no gene named TAC2, and its gene list holds no aliases.')).toBeTruthy();
  });
});
