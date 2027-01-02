import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HYPOMAP_SOURCE } from '../search/hypomap/atlas';
import { CellAtlasBody } from '../search/singlecell/CellAtlasBody';
import { CellAtlasPanel } from '../search/singlecell/CellAtlasPanel';
import { type CellAtlasReady, type CellAtlasResult, type CellGroup, cellMetrics, poolCells } from '../search/singlecell/model';
import { csvDownloadTable } from './csvDownload';
import { tipText } from './tipText';

// The shared panel views with an atlas built by hand: two donor groups (Normal, Obese),
// a ranked table, the dot matrix and the CSV. Each atlas's own panel is tested with its
// own export.

const downloadFile = vi.hoisted(() => vi.fn());
vi.mock('../utils/exportAction', async (importOriginal) => ({
  ...(await importOriginal() as Record<string, unknown>),
  downloadFile,
}));

function group(i: number, byUnit: [number, number | null, number | null][], extra: Partial<CellGroup> = {}): CellGroup {
  const metrics = byUnit.map(([eligible, positive, logSum]) => cellMetrics(eligible, positive, logSum));
  return {
    key: `g${i}`, code: `C4-${i}`, name: `Population ${i}`, parent: i % 2 ? 'Neuron' : null, detail: null, note: null,
    pooled: poolCells(metrics), byUnit: metrics, ...extra,
  };
}

function atlas(groups: CellGroup[], change: Partial<CellAtlasReady> = {}): CellAtlasReady {
  return {
    state: 'ready', atlas: 'macaque-atlas', gene: { id: 'ENSMMUG1', symbol: 'POMC' }, level: 'population',
    words: { group: 'population', parent: 'class', unit: 'animal', unitId: 'Animal ID', cells: 'nuclei' },
    units: [
      { id: 'm1', label: 'Monkey 1', group: 'Normal', color: '#1f77b4' },
      { id: 'm2', label: 'Monkey 2', group: 'Obese', color: '#ff7f0e' },
    ],
    groups, release: { tag: 'macaque-atlas-test', manifestSha256: 'cd'.repeat(32) }, cohort: 'fixture monkeys', source: HYPOMAP_SOURCE,
    exportKind: 'macaque_atlas_cell_types', ...change,
  };
}

const GROUPS = [
  group(1, [[200, 20, 10], [300, 60, 90]], { detail: 'Arcuate POMC neurons', note: 'Annotated by the authors' }),
  group(2, [[100, 80, 40], [40, 10, 5]]),
  group(3, [[30, 0, 0], [0, 0, 0]]),
  group(4, [[150, null, null], [50, 5, 20]]),
];

beforeEach(() => { downloadFile.mockClear(); });

describe('CellAtlasBody', () => {
  it('ranks by % detected, names each column in the atlas words and splits % detected by unit group', () => {
    render(<CellAtlasBody ready={atlas(GROUPS)} minUnitCells={50} help="Nuclei from 2 monkeys." />);
    // The help waits behind the table's (?).
    expect(screen.queryByText('Nuclei from 2 monkeys.')).toBeNull();
    expect(tipText(document.body, 'About detection by population')).toBe('Nuclei from 2 monkeys.');
    const table = screen.getByRole('table', { name: 'POMC detection by HypoMap population, most detected first' });
    const headers = within(table).getAllByRole('columnheader').map(cell => cell.textContent);
    expect(headers).toEqual([
      'Population', 'Class', '% detected', 'Detected nuclei', '% detected, Normal', '% detected, Obese',
      'Mean when detected' + 'ln(1 + counts per 10k)', 'Mean over all nuclei' + 'ln(1 + counts per 10k)',
    ]);
    const names = within(table).getAllByRole('rowheader').map(cell => cell.firstChild?.textContent);
    expect(names).toEqual(['Population 2', 'Population 1', 'Population 4', 'Population 3']);
    const second = within(table).getAllByRole('row')[2];
    // Detail under the name, then the muted note.
    expect(second.querySelector('.sc-detail')?.textContent).toBe('Arcuate POMC neurons');
    expect(second.querySelector('.sc-note')?.textContent).toBe('Annotated by the authors');
    expect([...second.querySelectorAll('td')].map(cell => cell.textContent)).toEqual([
      'Neuron', '16.00%', '80 of 500', '10.00% 20/200', '20.00% 60/300', '1.25', '0.20',
    ]);
    // Population 4: monkey 1 lacks the feature, so only monkey 2's 50 nuclei count.
    const fourth = within(table).getAllByRole('row')[3];
    expect(fourth.querySelector('.sc-few')).toBeNull();
    const fourthCells = [...fourth.querySelectorAll('td')];
    expect(fourthCells.map(cell => cell.textContent).slice(1, 5)).toEqual(['10.00%', '5 of 50', '—', '10.00% 5/50']);
    expect(fourthCells[3].getAttribute('title')).toBeNull();
    expect(fourthCells[4].getAttribute('title')).toBe('Obese: 5 of 50 nuclei detected');
    expect(second.querySelectorAll('td')[3].getAttribute('title')).toBe('Normal: 20 of 200 nuclei detected');
  });

  it('distinguishes very small counts and means from zero, full detection and unavailable values', () => {
    render(<CellAtlasBody ready={atlas([
      group(1, [[100_000, 1, 1], [0, 0, 0]]),
      group(2, [[100_000, 99_999, 100_000], [0, 0, 0]]),
      group(3, [[1, 1, 1], [0, 0, 0]]),
      group(4, [[1, null, null], [0, null, null]]),
    ])} />);
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    const cells = rows.map(row => within(row).getAllByRole('cell').slice(1).map(cell => cell.textContent));
    expect(cells.map(row => row.slice(0, 2))).toEqual([
      ['100.00%', '1 of 1'], ['99.9990%', '99,999 of 100,000'], ['0.0010%', '1 of 100,000'], ['—', '—'],
    ]);
    expect(cells[2].at(-1)).toBe('0.000010');
    expect(screen.getByRole('img').textContent).toContain('0.0010% detected (1 of 100,000 nuclei)');
  });

  it('distinguishes sparse counts, measured zeros, and unavailable groups in the table and matrix', () => {
    render(<CellAtlasBody ready={atlas([
      group(1, [[400000, 1, 1], [1, null, null]]),
      group(2, [[1, 0, 0], [0, 0, 0]]),
      group(3, [[1, null, null], [1, null, null]]),
    ])} />);
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    expect(rows.map(row => [...row.querySelectorAll('td')].slice(1).map(cell => cell.textContent))).toEqual([
      ['0.00025%', '1 of 400,000', '0.00025% 1/400,000', '—', '1.00', '0.0000025'],
      ['0.00%', '0 of 1', '0.00% 0/1', '—', '—', '0.00'],
      ['—', '—', '—', '—', '—', '—'],
    ]);
    expect(screen.getByRole('img').textContent).toContain('0.00025% detected (1 of 400,000 nuclei)');
  });

  it('reranks by mean over all nuclei', () => {
    render(<CellAtlasBody ready={atlas(GROUPS)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Mean over all nuclei' }));
    expect(screen.getByRole('button', { name: 'Mean over all nuclei' }).getAttribute('aria-pressed')).toBe('true');
    const table = screen.getByRole('table', { name: 'POMC detection by HypoMap population, highest mean over all nuclei first' });
    // Population 4's 50 nuclei average 0.40, above population 2's 0.32 and population 1's 0.20.
    expect(within(table).getAllByRole('rowheader').map(cell => cell.firstChild?.textContent))
      .toEqual(['Population 4', 'Population 2', 'Population 1', 'Population 3']);
  });

  it('scales sparse dot areas by detection and keeps the full hover target', () => {
    render(<CellAtlasBody ready={atlas([group(1, [[400000, 1, 1], [400000, 4, 4]])])} />);
    const matrix = screen.getByRole('img');
    const dots = [...matrix.querySelectorAll('circle > title')].map(title => title.parentElement!);
    expect(dots.map(dot => dot.textContent)).toEqual([
      'Monkey 1 · Population 1: 0.00025% detected (1 of 400,000 nuclei)',
      'Monkey 2 · Population 1: 0.0010% detected (4 of 400,000 nuclei)',
    ]);
    const radii = dots.map(dot => Number(dot.getAttribute('r')));
    expect(radii[0]).toBeGreaterThan(0);
    expect((radii[1] / radii[0]) ** 2).toBeCloseTo(4);
    for (const [i, dot] of dots.entries()) {
      expect(dot.getAttribute('stroke')).toBe('transparent');
      expect(dot.getAttribute('pointer-events')).toBe('all');
      expect(radii[i] + Number(dot.getAttribute('stroke-width')) / 2).toBeCloseTo(8);
    }
  });

  it('draws one dot per unit and group, a ring for none detected, a blank for no nuclei and a dashed dot for few', () => {
    const { container } = render(<CellAtlasBody ready={atlas(GROUPS)} minUnitCells={50} />);
    const matrix = screen.getByRole('img', { name: /^POMC % detected by population and contributing animal/ });
    const titles = [...matrix.querySelectorAll('circle > title')].map(title => title.textContent);
    expect(titles).toContain('Monkey 1 · Population 2: 80.00% detected (80 of 100 nuclei)');
    expect(titles).toContain('Monkey 2 · Population 2: 25.00% detected (10 of 40 nuclei) · fewer than 50 nuclei');
    expect(titles).toContain('Monkey 1 · Population 3: 0.00% detected (0 of 30 nuclei) · fewer than 50 nuclei');
    // Monkey 2 holds no population-3 nuclei and monkey 1 lacks the feature in population 4: no dot.
    expect(titles.some(title => title?.startsWith('Monkey 2 · Population 3'))).toBe(false);
    expect(titles.some(title => title?.startsWith('Monkey 1 · Population 4'))).toBe(false);
    expect(matrix.querySelectorAll('circle[data-few]')).toHaveLength(2);
    expect(container.querySelector('.sc-matrix-legend')?.textContent).toContain('fewer than 50 nuclei');
  });

  it('shows the top 30 groups and all on request', () => {
    const many = Array.from({ length: 35 }, (_, i) => group(i + 1, [[100, 35 - i, 35 - i], [100, 0, 0]]));
    render(<CellAtlasBody ready={atlas(many)} />);
    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('rowheader')).toHaveLength(30);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 35 populations' }));
    expect(within(table).getAllByRole('rowheader')).toHaveLength(35);
    fireEvent.click(screen.getByRole('button', { name: 'Show top 30' }));
    expect(within(table).getAllByRole('rowheader')).toHaveLength(30);
  });

  it('switches level from the same gene and downloads the level shown', async () => {
    const coarse = atlas([group(9, [[500, 250, 250], [500, 50, 50]], { name: 'Neurons' })], { level: 'class' });
    const at = vi.fn(() => coarse);
    render(<CellAtlasBody ready={atlas(GROUPS, { levels: [{ id: 'population', label: 'Population', at: () => atlas(GROUPS) }, { id: 'class', label: 'Class', at }] })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Class' }));
    expect(at).toHaveBeenCalledTimes(1);
    expect(within(screen.getByRole('table')).getAllByRole('rowheader').map(cell => cell.firstChild?.textContent)).toEqual(['Neurons']);
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    await waitFor(() => expect(downloadFile).toHaveBeenCalledTimes(1));
    const [name, href] = downloadFile.mock.calls[0] as [string, string];
    expect(name).toBe('macaque-atlas-test_POMC · Expression by population.csv');
    const [header, pooled] = csvDownloadTable(href);
    expect(header.slice(0, 13)).toEqual([
      'Population', 'Cluster', 'Class', 'Detail', 'Note', 'Animal', 'Animal ID', 'Animal group', 'Eligible nuclei', 'Detected nuclei',
      '% detected', 'Mean when detected, ln(1 + counts per 10k)', 'Mean over all nuclei, ln(1 + counts per 10k)',
    ]);
    expect(pooled.slice(0, 11)).toEqual(['Neurons', 'C4-9', 'Neuron', '', '', 'All contributing animals (pooled)', '', '', '1000', '300', '30']);
    expect(JSON.parse(pooled[pooled.length - 1]).settings).toEqual({ level: 'class' });
  });

  it('adds a per-group action column and can leave the download out', () => {
    render(<CellAtlasBody ready={atlas(GROUPS)} download={false} action={g => <a href={`#${g.code}`}>Open {g.code}</a>} />);
    expect(screen.queryByRole('button', { name: 'Download CSV' })).toBeNull();
    expect(screen.getByRole('columnheader', { name: 'Open' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open C4-1' }).getAttribute('href')).toBe('#C4-1');
  });
});

describe('CellAtlasPanel', () => {
  const source = { name: 'Macaque hypothalamus', credit: 'Fixture credit' };

  it('loads the gene, shows the body and the credit', async () => {
    const load = vi.fn(async () => atlas(GROUPS) as CellAtlasResult);
    render(<CellAtlasPanel symbol="POMC" source={source} cohort="Fixture cohort line" load={load} />);
    expect(screen.getByRole('status').textContent).toBe('Loading Macaque hypothalamus cell types…');
    expect(await screen.findByRole('table')).toBeTruthy();
    expect(screen.getByText('Fixture cohort line')).toBeTruthy();
    expect(screen.getByText('Fixture credit')).toBeTruthy();
    expect(load).toHaveBeenCalledWith('POMC');
  });

  it('words a miss and offers Try again after a failure', async () => {
    let fail = true;
    const load = vi.fn(async (): Promise<CellAtlasResult> => {
      if (fail) throw new Error('offline');
      return { state: 'ambiguous', candidates: ['POMC (ENSMMUG1)', 'POMC (ENSMMUG2)'] };
    });
    render(<CellAtlasPanel symbol="POMC" source={source} cohort="" load={load} />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Could not load the Macaque hypothalamus cell types.');
    fail = false;
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(
      'POMC matches more than one Macaque hypothalamus gene: POMC (ENSMMUG1), POMC (ENSMMUG2). Search one of them.',
    )).toBeTruthy();
  });

  it('lets an atlas render its own view around the ready gene', async () => {
    render(
      <CellAtlasPanel symbol="POMC" source={source} cohort="" load={async () => atlas(GROUPS)}>
        {ready => <p>Custom view of {ready.groups.length} populations</p>}
      </CellAtlasPanel>,
    );
    expect(await screen.findByText('Custom view of 4 populations')).toBeTruthy();
  });
});
