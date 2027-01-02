import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { HYPOMAP_SOURCE } from '../search/hypomap/atlas';
import type { CellAtlasReady, CellAtlasResult, CellGroup, CellSource } from '../search/singlecell/model';
import { cellMetrics } from '../search/singlecell/model';
import { tipText } from './tipText';

// The gene page's species row and the search page's species lines, with the three atlas
// descriptors replaced by fakes whose flags, loads and panels each test sets: which tiles
// appear, what each says, where a viewer opens, and that nothing is read while no atlas is
// enabled. The words themselves are tested in singleCellWhere.test.ts. The real descriptors
// are checked at the end, against the build flags and the pins.

const fake = vi.hoisted(() => {
  const on: Record<string, boolean> = {};
  const loads: Record<string, Mock<(symbol: string) => Promise<unknown>>> = {};
  const make = (id: string, species: string, name: string, panel: (symbol: string) => unknown) => {
    on[id] = false;
    loads[id] = vi.fn<(symbol: string) => Promise<unknown>>();
    return {
      id, species, name, method: 'fixture cells', drillTitle: `${name} panel`, credit: `${name} credit`,
      enabled: () => on[id],
      load: (symbol: string) => loads[id](symbol),
      Panel: ({ symbol }: { symbol: string }) => panel(symbol),
    };
  };
  return { on, loads, make };
});

vi.mock('../search/hypomap/source', async () => {
  const { createElement } = await import('react');
  return { HYPOMAP_MOUSE_CELLS: fake.make('hypomap-mouse', 'Mouse', 'HypoMap', s => createElement('p', null, `Mouse panel for ${s}`)) };
});
vi.mock('../search/macaqueAtlas/source', async () => {
  const { createElement } = await import('react');
  return { MACAQUE_ATLAS_CELLS: fake.make('macaque-atlas', 'Macaque', 'Macaque hypothalamus', s => createElement('p', null, `Macaque panel for ${s}`)) };
});
vi.mock('../search/hypomapHuman/source', async () => {
  const { createElement } = await import('react');
  return { HYPOMAP_HUMAN_CELLS: fake.make('hypomap-human', 'Human', 'HYPOMAP snRNA-seq', s => createElement('p', null, `Human panel for ${s}`)) };
});

// The other tiles' loaders never settle: these tests are about the species row.
const summaries = vi.hoisted(() => ({
  loadBaselineTeaser: vi.fn(),
  loadFamilyTeaser: vi.fn(),
  loadReferenceAtlases: vi.fn(),
}));
vi.mock('../search/searchSummaries', async (importOriginal) => ({
  ...await importOriginal<typeof import('../search/searchSummaries')>(),
  ...summaries,
}));

const { GeneExpressionCards } = await import('../search/portalCards');
const { GeneWhereLines } = await import('../search/speciesWhere');
const { storedNote } = await import('../search/singlecell/where');
const { cellSource, enabledCellSources, isCellSource } = await import('../search/singlecell/sources');
const { forgetViewerRequest } = await import('../search/singlecell/viewerRequest');
const { AtlasReadError } = await import('../search/singlecell/atlasFailure');

const pending = () => new Promise<never>(() => {});

const VISIUM_MISS = (symbol: string) => `HYPOMAP Visium lists no gene named ${symbol}. `
  + 'The human gene may have another symbol or may not have been measured.';

function group(i: number, eligible: number, positive: number | null, logSum: number | null, change: Partial<CellGroup> = {}): CellGroup {
  const pooled = cellMetrics(eligible, positive, logSum);
  return {
    key: `C25-${i}`, code: `C25-${i}`, name: `Type ${i}`, parent: `C7-${i}: Class ${i}`, detail: null, note: null, pooled, byUnit: [pooled],
    ...change,
  };
}

function ready(groups: CellGroup[], change: Partial<CellAtlasReady> = {}): CellAtlasReady {
  return {
    state: 'ready', atlas: 'hypomap-mouse', gene: { id: 'ENSMUSG1', symbol: 'Pomc' }, level: 'C25',
    words: { group: 'cell type', parent: 'class', unit: 'dataset', unitId: 'Accession', cells: 'cells' },
    units: [{ id: 'd1', label: 'Study 1', group: null, color: '#000' }, { id: 'd2', label: 'Study 2', group: null, color: '#111' }],
    groups, release: { tag: 'fixture', manifestSha256: 'ab'.repeat(32) }, cohort: 'fixture', source: HYPOMAP_SOURCE,
    exportKind: 'hypomap_cell_types', ...change,
  };
}

const GROUPS = [
  group(1, 1000, 557, 1970, { detail: 'Pomc.GLU-5 · Tac2.GLU-5' }),
  group(2, 99, 55, 99),
  group(3, 500, 100, 50, { parent: 'C7-2: GABA' }),
  group(4, 200, 0, 0),
  group(5, 300, null, null),
  group(6, 400, 4, 4),
];

function enable(...ids: string[]) {
  for (const id of Object.keys(fake.on)) fake.on[id] = ids.includes(id);
}

function cards(symbol = 'Pomc') {
  render(<GeneExpressionCards symbol={symbol} />);
  const section = screen.getByRole('region', { name: `Where ${symbol} is expressed` });
  return {
    section,
    row: section.querySelector('[data-section="species"]') as HTMLElement,
  };
}

const tile = (row: HTMLElement, id: string) => row.querySelector(`[data-tile="${id}"]`) as HTMLElement;
/** The labeled answers a tile gives in words, where it has no bar to draw: { 'Cell type': '0/30,098 nuclei …' }. */
const facts = (el: HTMLElement) => Object.fromEntries([...el.querySelectorAll('.where-facts dt')]
  .map(dt => [dt.textContent, dt.nextElementSibling?.textContent?.replace(/\u00a0/g, ' ')]));

/** A tile's rows, as read: [name and class, cells with a count / measured, value]. The human regions have no cell counts. */
const bars = (el: HTMLElement) => [...el.querySelectorAll('.where-bars li')].map(item =>
  ['.portal-bar-label', '.where-count', '.portal-bar-value'].map(part => item.querySelector(part)?.textContent));

/** The reference atlases with Visium alone answering: regions as [key, pooled CPM]. */
function visium(...regions: [string, number][]) {
  const row = { levels: [], spread: null, regions: regions.map(([key, value]) => ({ key, label: key, value, donors: [], unassigned: key === 'Unassigned', spots: 1 })) };
  return { visium: { status: 'available', source: {}, gene: 'POMC', rows: [row] }, ...Object.fromEntries(['gtex', 'allen', 'subregions', 'clusters'].map((key) => [key, { status: 'unavailable' }])) };
}
const visiumOf = (gene: string, ...regions: [string, number][]) => ({ ...visium(), visium: { ...visium(...regions).visium, gene } });

beforeEach(() => {
  enable();
  forgetViewerRequest();
  for (const load of Object.values(fake.loads)) load.mockReset();
  summaries.loadBaselineTeaser.mockImplementation(pending);
  summaries.loadFamilyTeaser.mockImplementation(pending);
  summaries.loadReferenceAtlases.mockImplementation(pending);
  vi.stubGlobal('fetch', vi.fn(pending));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('the single-cell registry', () => {
  it('lists the enabled atlases by species, in tile order, and knows every atlas id', () => {
    enable('hypomap-mouse', 'macaque-atlas', 'hypomap-human');
    expect(enabledCellSources().map(source => source.species)).toEqual(['Mouse', 'Human', 'Macaque']);
    enable('macaque-atlas');
    expect(enabledCellSources().map(source => source.id)).toEqual(['macaque-atlas']);
    expect(['hypomap-mouse', 'hypomap-human', 'macaque-atlas', 'gtex', 'single-cell'].map(isCellSource)).toEqual([true, true, true, false, false]);
    expect(cellSource('macaque-atlas').name).toBe('Macaque hypothalamus');
    expect(() => cellSource('nope' as never)).toThrow('Unknown single-cell atlas: nope');
  });
});

describe('the species row', () => {
  it('is absent, and reads no atlas, while none is enabled', () => {
    const { section, row } = cards();
    expect(row).toBeNull();
    expect(tipText(section, 'About these sources')).not.toMatch(/species tiles/);
    for (const load of Object.values(fake.loads)) expect(load).not.toHaveBeenCalled();
  });

  it('leads the section with one tile per species, each ranking its cell types and its region with their counts', async () => {
    enable('hypomap-mouse', 'macaque-atlas', 'hypomap-human');
    fake.loads['hypomap-mouse'].mockResolvedValue(ready(GROUPS, {
      regions: [{ name: 'Arcuate hypothalamic nucleus', pooled: cellMetrics(1000, 295, 650) }, { name: 'Zona incerta', pooled: cellMetrics(1000, 50, 60) }],
    }));
    fake.loads['hypomap-human'].mockResolvedValue(ready(GROUPS, { atlas: 'hypomap-human' }));
    fake.loads['macaque-atlas'].mockResolvedValue(ready(GROUPS, { atlas: 'macaque-atlas' }));
    summaries.loadReferenceAtlases.mockResolvedValue(visium(['Unassigned', 9000], ['PVN', 1208.2], ['LH 2', 70]));
    const { section, row } = cards();
    // First in the section, before the animal and human rows.
    expect(section.querySelector('.gene-expr-row')).toBe(row);
    // The tiles are headed by their species; the row's own name is there for the outline, not on screen.
    expect(within(row).getByRole('heading', { level: 3, name: 'By species' })).toHaveClass('visually-hidden');
    expect(tipText(section, 'About these sources')).toContain('The mouse, human and macaque tiles name the cell type and region with the highest % detected; '
      + 'human regions are ranked by CPM. Mouse, Human and Macaque: % of cells or nuclei with at least one count, on a fixed 0–100% scale. '
      + 'The percentages of two atlases are not on one scale.');
    expect(within(row).getAllByRole('heading', { level: 4 }).map(heading => heading.textContent)).toEqual([
      'Mouse HypoMap · fixture cells', 'Human HYPOMAP snRNA-seq · fixture cells', 'Macaque Macaque hypothalamus · fixture cells',
    ]);
    // One icon per species, each its own, beside the name it repeats.
    const icons = within(row).getAllByRole('heading', { level: 4 }).map(heading => heading.querySelector('.portal-source-icon[aria-hidden="true"] > svg')?.innerHTML);
    expect(icons.every(Boolean)).toBe(true);
    expect(new Set(icons).size).toBe(3);
    const mouse = tile(row, 'hypomap-mouse');
    const list = await within(mouse).findByRole('list', { name: 'Pomc: % of cells detected, by cell type' });
    // Each value is said once, in its row: the cell types, then the region with the highest percentage.
    // Type 2 qualifies with 99 cells. Missing and all-zero groups stay out of the positive ranking.
    expect(bars(mouse)).toEqual([
      ['Type 1 Class 1', '557/1,000 cells', '55.70%'],
      ['Type 2 Class 2', '55/99 cells', '55.56%'],
      ['Type 3 GABAergic neurons', '100/500 cells', '20.00%'],
      ['Arcuate hypothalamic nucleus', '295/1,000 cells', '29.50%'],
    ]);
    expect(facts(mouse)).toEqual({});
    expect(within(mouse).getByRole('list', { name: 'Pomc: region with the highest % of cells detected' }).textContent).toContain('Arcuate');
    expect(mouse.querySelector('.portal-source-unit')?.textContent).toBe('% of cells');
    const rows = [...list.querySelectorAll('li')];
    // A fixed 0–100% axis, not scaled to the top row.
    expect((rows[0].querySelector('.portal-bar') as HTMLElement).style.width).toBe('55.7%');
    expect(rows[0].getAttribute('title')).toBe(
      'C25-1 Type 1 · Pomc.GLU-5 · Tac2.GLU-5 · 557 of 1,000 cells · mean when detected 3.54, mean over all cells 1.97 ln(1 + counts per 10k)');
    const help = tipText(mouse, 'About the mouse values');
    expect(help).toContain('% of cells with at least one count, on a fixed 0–100% scale. Beside each: cells with a count / cells measured.');
    expect(help).toContain('Pooled over 2 datasets. Showing the top 3 of 4 C25 cell types where Pomc is detected. Type 1 includes the finer cluster Pomc.GLU-5.');
    // Whose data it is: behind the (?), not on the tile.
    expect(help).toContain('HypoMap credit');
    expect(within(mouse).queryByText('HypoMap credit')).toBeNull();
    // The human region comes from Visium, unassigned spots aside; the macaque atlas has none, and its (?) says so.
    await waitFor(() => expect(facts(tile(row, 'hypomap-human')).Region).toBe('Paraventricular nucleus (PVN) 1,208 CPM'));
    const macaque = tile(row, 'macaque-atlas');
    expect(facts(macaque)).toEqual({});
    expect(bars(macaque)).toHaveLength(3);
    expect(tipText(macaque, 'About the macaque values')).toContain('This atlas records no regions.');
  });

  it('names a class the listed types share once, and answers in words where no region has a count', async () => {
    enable('hypomap-mouse');
    const glu = { parent: 'C7-1: GLU' };
    fake.loads['hypomap-mouse'].mockResolvedValue(ready([group(1, 1000, 30, 30, { ...glu, name: 'GLU-8' }), group(2, 1000, 20, 20, { ...glu, name: 'GLU-3' })], {
      regions: [{ name: 'Zona incerta', pooled: cellMetrics(4627, 0, 0) }, { name: 'Arcuate hypothalamic nucleus', pooled: cellMetrics(1000, 0, 0) }],
    }));
    const mouse = tile(cards('SLC17A6').row, 'hypomap-mouse');
    await waitFor(() => expect(bars(mouse)).toEqual([
      ['GLU-8 glutamatergic neurons', '30/1,000 cells', '3.00%'],
      ['GLU-3', '20/1,000 cells', '2.00%'],
    ]));
    expect(facts(mouse)).toEqual({ Region: '0/5,627 cells (0.00%) across 2 regions' });
  });

  it('opens an atlas\'s own viewer directly after its tile\'s row, and closes it from the same button', async () => {
    enable('hypomap-mouse', 'macaque-atlas', 'hypomap-human');
    for (const load of Object.values(fake.loads)) load.mockResolvedValue(ready(GROUPS));
    const { row } = cards('POMC');
    const open = await within(tile(row, 'macaque-atlas')).findByRole('button', { name: /Open the macaque viewer/ });
    fireEvent.click(open);
    expect(open).toHaveAttribute('aria-expanded', 'true');
    expect(open).toHaveAccessibleName(/Close the macaque viewer/);
    const drill = row.querySelector('.gene-expr-tiles > [data-drill="macaque-atlas"]') as HTMLElement;
    expect(open.getAttribute('aria-controls')).toBe(drill.id);
    // Among the h4 tiles of the row's h3, the panel's title is an h4 too.
    expect(drill.querySelector('h3')).toBeNull();
    expect(drill.querySelector('h4')?.textContent)
      .toBe('Macaque hypothalamus panel POMC by cell type: % of cells or nuclei detected and mean when detected, ln(1 + counts per 10k)');
    expect(within(drill).getByText('Macaque panel for POMC')).toBeTruthy();
    // An atlas panel is the atlas alone: no "All sources and filters".
    expect(within(drill).queryByRole('button', { name: /All sources/ })).toBeNull();
    // Third tile: after it one across, after the second row two across, after the one row three across.
    expect(['1', '2', '4'].map(across => drill.style.getPropertyValue(`--drill-order-${across}`))).toEqual(['25', '35', '35']);
    fireEvent.click(open);
    await waitFor(() => expect(row.querySelector('[data-drill]')).toBeNull());
  });

  it('answers for human by region where the build has no human atlas, and leads to the maps', async () => {
    enable('hypomap-mouse');
    fake.loads['hypomap-mouse'].mockResolvedValue(ready(GROUPS));
    summaries.loadReferenceAtlases.mockResolvedValue(visiumOf('TRH', ['LH 2', 310], ['PVN', 529.3], ['VMH', 0], ['ARC', 0], ['ME', 0]));
    const { section, row } = cards('TRH');
    expect(within(row).getAllByRole('heading', { level: 4 }).map(heading => heading.textContent)).toEqual([
      'Mouse HypoMap · fixture cells', 'Human HYPOMAP Visium · tissue sections',
    ]);
    // The (?) says what these two tiles draw: percentages for one, CPM for the other.
    expect(tipText(section, 'About these sources')).toContain('The mouse tile names the cell type and region with the highest % detected, the human '
      + 'tile the region with the highest CPM. Mouse: % of cells or nuclei with at least one count, on a fixed 0–100% scale. '
      + 'Percentages and CPM cannot be compared.');
    const human = tile(row, 'human-regions');
    await within(human).findByRole('list', { name: 'Regions with the highest pooled TRH, CPM' });
    // Highest first, and a region without a count is not listed.
    expect(bars(human)).toEqual([
      ['Paraventricular nucleus (PVN)', undefined, '529'],
      ['Lateral hypothalamus (LH 2)', undefined, '310'],
    ]);
    expect(facts(human)).toEqual({});
    expect(human.querySelector('.portal-source-unit')?.textContent).toBe('CPM');
    expect(tipText(human, 'About the human values')).toContain('Showing the top 2 of 5 regions; unassigned spots are not ranked.');
    fireEvent.click(within(human).getByRole('button', { name: /See the human tissue maps/ }));
    // On the tile's title: its first control is the (?), whose panel would open over the maps.
    expect(document.activeElement).toBe(section.querySelector('[data-tile="visium"] h4'));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('offers the maps only where they are or may come, and leads to Try again where the human row failed', async () => {
    enable('hypomap-mouse');
    fake.loads['hypomap-mouse'].mockResolvedValue(ready(GROUPS));
    summaries.loadReferenceAtlases.mockResolvedValue(null);
    const { section, row } = cards('TRH');
    const human = tile(row, 'human-regions');
    const maps = () => within(human).queryByRole('button', { name: /See the human tissue maps/ });
    expect(maps()).toBeTruthy();
    const alert = await within(human).findByRole('alert');
    expect(maps()).toBeNull();
    // The regions load again, but the row below has not been tried again and has no Visium tile.
    await waitFor(() => expect(section.querySelector('[data-section="reference-atlases"] [role="alert"]')).toBeTruthy());
    expect(section.querySelector('[data-tile="visium"]')).toBeNull();
    summaries.loadReferenceAtlases.mockResolvedValue(visiumOf('TRH', ['PVN', 529.3], ['VMH', 0]));
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    await within(human).findByRole('list');
    fireEvent.click(maps() as HTMLElement);
    expect(document.activeElement?.textContent).toBe('Human hypothalamus');
    expect(within(section.querySelector('[data-section="reference-atlases"]') as HTMLElement).getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('keeps apart a gene the atlas lacks, one no nucleus detects, and one with low detection', async () => {
    enable('hypomap-mouse', 'macaque-atlas', 'hypomap-human');
    fake.loads['hypomap-mouse'].mockResolvedValue(ready([group(1, 1000, 2, 2), group(2, 1000, 1, 1), group(3, 1000, 0, 0)]));
    fake.loads['hypomap-human'].mockResolvedValue(ready([group(1, 8097, 0, 0), group(2, 21951, 0, 0), group(4, 50, 0, 0)], {
      atlas: 'hypomap-human', words: { group: 'cell type', parent: 'class', unit: 'donor', unitId: 'Donor ID', cells: 'nuclei' },
    }));
    fake.loads['macaque-atlas'].mockResolvedValue({ state: 'missing' } satisfies CellAtlasResult);
    summaries.loadReferenceAtlases.mockResolvedValue({ visium: { status: 'not-retained', source: {} } });
    const { row } = cards('HOTAIR');
    const [mouse, human, macaque] = ['hypomap-mouse', 'hypomap-human', 'macaque-atlas'].map(id => tile(row, id));
    await waitFor(() => expect(bars(mouse)).toEqual([['Type 1 Class 1', '2/1,000 cells', '0.20%'], ['Type 2 Class 2', '1/1,000 cells', '0.10%']]));
    // The bars say it all: this fixture records no region, so there is no row and no words for one.
    expect(facts(mouse)).toEqual({});
    await waitFor(() => expect(facts(human)).toEqual({
      'Cell type': '0/30,098 nuclei (0.00%) across 3 cell types', Region: VISIUM_MISS('HOTAIR'),
    }));
    expect(within(mouse).getAllByRole('listitem')).toHaveLength(2);
    expect(within(human).queryByRole('list')).toBeNull();
    for (const el of [mouse, human]) {
      expect(within(el).getByRole('button', { name: /Open the/ })).toBeTruthy();
    }
    // An atlas that lists no gene by this name says so of the name, not of the gene, and has nothing to open.
    expect(await within(macaque).findByText('No gene by this name.')).toBeTruthy();
    expect(macaque.textContent).toContain('Macaque hypothalamus lists no gene named HOTAIR. The macaque gene may have another symbol or may not be in the atlas.');
    expect(within(macaque).queryByRole('button', { name: /viewer/ })).toBeNull();
    // Its place is not held any longer (search.css); the tiles with an answer keep theirs.
    expect([mouse, human, macaque].map(el => el.dataset.source)).toEqual(['has', 'has', 'lacks']);
  });

  it('offers Try again after a failed read, and the viewer still opens', async () => {
    enable('macaque-atlas', 'hypomap-human');
    fake.loads['macaque-atlas'].mockRejectedValueOnce(new Error('offline')).mockResolvedValue(ready(GROUPS, { atlas: 'macaque-atlas' }));
    fake.loads['hypomap-human'].mockRejectedValue(new Error('offline'));
    summaries.loadReferenceAtlases.mockResolvedValue(visium(['ARC', 1208], ['VMH', 73], ['ME', 1]));
    const { row } = cards();
    const macaque = tile(row, 'macaque-atlas');
    const alert = await within(macaque).findByRole('alert');
    expect(alert.textContent).toContain('Could not load the Macaque hypothalamus cell types.');
    expect(within(macaque).getByRole('button', { name: /Open the macaque viewer/ })).toBeTruthy();
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await within(macaque).findByText('55.70%')).toBeTruthy();
    expect(fake.loads['macaque-atlas']).toHaveBeenCalledTimes(2);
    // The human region has a load of its own: it answers although the atlas did not.
    await waitFor(() => expect(facts(tile(row, 'hypomap-human'))).toEqual({ Region: 'Arcuate nucleus (ARC) 1,208 CPM' }));
  });

  it('names the stored symbol when the atlas holds the gene under another name, and only then', async () => {
    enable('hypomap-human', 'macaque-atlas', 'hypomap-mouse');
    // The page searched IFT54, the mouse gene's symbol; the human atlas stores TRAF3IP1.
    fake.loads['hypomap-human'].mockResolvedValue(ready(GROUPS, { atlas: 'hypomap-human', gene: { id: 'ENSG00000204104', symbol: 'TRAF3IP1', relation: 'the human counterpart of mouse Ift54' } }));
    // A case-only difference is the same symbol, and so is the gene's own feature id.
    fake.loads['macaque-atlas'].mockResolvedValue(ready(GROUPS, { atlas: 'macaque-atlas', gene: { id: 'ift54', symbol: 'ift54' } }));
    fake.loads['hypomap-mouse'].mockResolvedValue(ready(GROUPS, { gene: { id: 'IFT54', symbol: 'Other' } }));
    const { row } = cards('IFT54');
    expect(await within(tile(row, 'hypomap-human')).findByText('These numbers are for TRAF3IP1, the human counterpart of mouse Ift54.')).toBeTruthy();
    // A name that led there as an alias says whose list it comes from.
    expect(storedNote(cellSource('hypomap-mouse'), 'CXCL6', { id: 'ENSMUSG00000029371', symbol: 'Cxcl5' })).toBe('These numbers are for Cxcl5. MGI lists CXCL6 as another name of Cxcl5.');
    for (const id of ['macaque-atlas', 'hypomap-mouse']) {
      await within(tile(row, id)).findByRole('list');
      expect(tile(row, id).textContent).not.toContain('These numbers are for');
    }
  });

  it('reads an atlas only once its tile nears the viewport', async () => {
    const observers: { callback: IntersectionObserverCallback; options?: IntersectionObserverInit; disconnected: boolean }[] = [];
    vi.stubGlobal('IntersectionObserver', class {
      entry: (typeof observers)[number];
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        this.entry = { callback, options, disconnected: false };
        observers.push(this.entry);
      }
      observe() {}
      disconnect() { this.entry.disconnected = true; }
    });
    enable('hypomap-mouse');
    fake.loads['hypomap-mouse'].mockResolvedValue(ready(GROUPS));
    // The gene page scrolls inside <main> (PageShell fill, overflow-y auto): the observer's root.
    const { container } = render(<main style={{ overflowY: 'auto' }}><GeneExpressionCards symbol="Pomc" /></main>);
    const scroller = container.querySelector('main') as HTMLElement;
    expect(fake.loads['hypomap-mouse']).not.toHaveBeenCalled();
    expect(scroller.querySelector('[data-section="cells-hypomap-mouse"] .portal-pending')).toBeTruthy();
    const [observer] = observers;
    expect(observer.options?.root).toBe(scroller);
    expect(observer.options?.rootMargin).toBe('400px 0px');
    observer.callback([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
    expect(await within(scroller).findByText('55.70%')).toBeTruthy();
    expect(fake.loads['hypomap-mouse']).toHaveBeenCalledTimes(1);
    expect(observer.disconnected).toBe(true);
  });
});

describe('a local preview', () => {
  // jsdom serves these pages from localhost, as a preview does.
  const off = () => document.querySelector('[data-note="viewers-off"]')?.textContent;

  it('names the viewers it was built without, on both pages', () => {
    for (const load of Object.values(fake.loads)) load.mockResolvedValue(ready(GROUPS));
    enable('hypomap-mouse');
    const { unmount } = render(<GeneExpressionCards symbol="POMC" />);
    expect(off()).toBe('This local preview is built without the human and macaque single-cell viewers.');
    unmount();
    enable();
    const search = render(<GeneWhereLines symbol="POMC" onOpenGene={() => {}} />);
    expect(off()).toBe('This local preview is built without the mouse, human and macaque single-cell viewers.');
    search.unmount();
    enable('hypomap-mouse', 'hypomap-human', 'macaque-atlas');
    render(<GeneExpressionCards symbol="POMC" />);
    expect(off()).toBeUndefined();
  });

  it('says a refused atlas will not load here, and offers neither Try again nor the viewer', async () => {
    enable('hypomap-mouse');
    fake.loads['hypomap-mouse'].mockRejectedValue(new AtlasReadError('refused', 'refused'));
    const { row } = cards('POMC');
    const mouse = tile(row, 'hypomap-mouse');
    expect((await within(mouse).findByRole('alert')).textContent).toBe('Could not load the HypoMap cell types. '
      + `The data host does not share the atlas files with ${window.location.host}, so this viewer does not work in this preview.`);
    expect(within(mouse).queryByRole('button', { name: /Try again|viewer/ })).toBeNull();
    cleanup();
    render(<GeneWhereLines symbol="POMC" onOpenGene={() => {}} />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/^Could not load the mouse atlas\. The data host does not share/);
    expect(screen.queryByRole('button', { name: /Try again|viewer/ })).toBeNull();
  });
});

describe('the human regions fact', () => {
  const region = async (visiumResult: object) => {
    enable('hypomap-mouse');
    fake.loads['hypomap-mouse'].mockResolvedValue(ready(GROUPS));
    summaries.loadReferenceAtlases.mockResolvedValue({ visium: visiumResult });
    const { row } = cards('CGA');
    await waitFor(() => expect(tile(row, 'human-regions').textContent).not.toMatch(/Loading/));
    return tile(row, 'human-regions');
  };

  it('does not call a symbol with several matches unmeasured', async () => {
    const human = await region({ status: 'ambiguous', source: {}, candidates: ['CGA1', 'CGA2'] });
    expect(human.querySelector('.portal-note')?.textContent).toBe('CGA matches more than one HYPOMAP Visium gene: CGA1, CGA2. Search one of them.');
  });

  it('says of a symbol Visium does not list only that, and holds no place for its maps', async () => {
    const human = await region({ status: 'not-retained', source: {} });
    expect(facts(human)).toEqual({});
    expect(human.querySelector('.portal-note')?.textContent).toBe(VISIUM_MISS('CGA'));
    // No values, so no unit for them and no way to maps that are not there.
    expect(human.querySelector('.portal-source-unit')).toBeNull();
    expect(within(human).queryByRole('button', { name: /tissue maps/ })).toBeNull();
    expect(human.dataset.source).toBe('lacks');
  });

  it('says which human gene it read when that is spelled otherwise', async () => {
    const human = await region(visiumOf('CGA2', ['ARC', 90], ['VMH', 2], ['ME', 1]).visium);
    expect(bars(human)[0]).toEqual(['Arcuate nucleus (ARC)', undefined, '90.0']);
    expect(within(human).getByText('Values for human CGA2.')).toBeTruthy();
  });

  it('offers Try again when the regions did not load', async () => {
    const human = await region({ status: 'unavailable' });
    expect(within(human).getByRole('alert').textContent).toContain('Could not load the regions.');
  });
});

describe('the search page\'s species lines', () => {
  const notes = () => [...document.querySelectorAll('.search-where-note')].map(note => note.textContent);
  const lines = () => [...document.querySelectorAll('.search-where-line')].map(line => line.textContent?.replace(/\u00a0/g, ' '));

  it('says where the gene is in each species, from the same atlases', async () => {
    enable('hypomap-mouse', 'macaque-atlas', 'hypomap-human');
    fake.loads['hypomap-mouse'].mockResolvedValue(ready(GROUPS, { regions: [{ name: 'Arcuate hypothalamic nucleus', pooled: cellMetrics(1000, 295, 650) }] }));
    fake.loads['hypomap-human'].mockResolvedValue(ready(GROUPS, { atlas: 'hypomap-human' }));
    fake.loads['macaque-atlas'].mockResolvedValue({ state: 'missing' } satisfies CellAtlasResult);
    summaries.loadReferenceAtlases.mockResolvedValue(visium(['ARC', 1208], ['VMH', 73], ['ME', 1]));
    render(<GeneWhereLines symbol="POMC" onOpenGene={() => {}} />);
    await waitFor(() => expect(lines()).toEqual([
      'MouseClass 1 Type 1 (includes Pomc.GLU-5) · 557/1,000 cells (55.70%) · Arcuate hypothalamic nucleus 295/1,000 cells (29.50%)Open viewer →',
      'HumanClass 1 Type 1 (includes Pomc.GLU-5) · 557/1,000 cells (55.70%) · Arcuate nucleus (ARC) 1,208 CPMOpen viewer →',
      'MacaqueNo gene by this name. Macaque hypothalamus lists no gene named POMC. The macaque gene may have another symbol or may not be in the atlas.',
    ]));
    expect(notes()).toEqual([
      'The mouse, human and macaque lines name the cell type and region with the highest % detected; human regions are ranked by CPM.',
      'Mouse: HypoMap · HypoMap credit. Human: HYPOMAP snRNA-seq · HYPOMAP snRNA-seq credit. Macaque: Macaque hypothalamus · Macaque hypothalamus credit. '
        + 'Human regions: HYPOMAP Visium · Tadross et al. 2025, Nature · CC BY 4.0 · aggregated by HypoExplorer.',
    ]);
  });

  it('names the stored gene when its counterpart or an alias led to it, and only then', async () => {
    enable('hypomap-mouse', 'macaque-atlas');
    fake.loads['hypomap-mouse'].mockResolvedValue(ready(GROUPS, { gene: { id: 'ENSMUSG00000022510', symbol: 'Trp63', relation: 'the mouse counterpart of human TP63' } }));
    fake.loads['macaque-atlas'].mockResolvedValue(ready([group(1, 10, 0, 0)], { atlas: 'macaque-atlas', gene: { id: 'tp63', symbol: 'tp63' } }));
    summaries.loadReferenceAtlases.mockResolvedValue(visiumOf('TP63', ['ARC', 8]));
    render(<GeneWhereLines symbol="TP63" onOpenGene={() => {}} />);
    await waitFor(() => expect(lines()).toEqual([
      'MouseClass 1 Type 1 · 557/1,000 cells (55.70%)These numbers are for Trp63, the mouse counterpart of human TP63.Open viewer →',
      'HumanArcuate nucleus (ARC) 8.00 CPM',
      'Macaque0/10 cells (0.00%) across 1 cell typeOpen viewer →',
    ]));
  });

  it('says of a name an atlas does not list only that, since the gene may be there under another', async () => {
    enable('hypomap-mouse');
    fake.loads['hypomap-mouse'].mockResolvedValue({ state: 'missing' } satisfies CellAtlasResult);
    summaries.loadReferenceAtlases.mockResolvedValue({ visium: { status: 'not-retained', source: {} } });
    render(<GeneWhereLines symbol="TAC3" onOpenGene={() => {}} />);
    await waitFor(() => expect(lines()).toEqual([
      'MouseNo gene by this name. HypoMap lists no gene named TAC3. The mouse gene may have another symbol or may not be in the atlas.',
      `Human${VISIUM_MISS('TAC3')}`,
    ]));
  });

  it('opens the gene page with that species\' viewer open, once', async () => {
    enable('hypomap-mouse', 'hypomap-human');
    for (const load of Object.values(fake.loads)) load.mockResolvedValue(ready(GROUPS));
    const onOpenGene = vi.fn();
    const search = render(<GeneWhereLines symbol="POMC" onOpenGene={onOpenGene} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open viewer for POMC in the human atlas' }));
    expect(onOpenGene).toHaveBeenCalledWith('POMC');
    search.unmount();
    const first = render(<GeneExpressionCards symbol="POMC" />);
    expect(screen.getByText('Human panel for POMC')).toBeTruthy();
    first.unmount();
    // The next visit opens the page as usual.
    render(<GeneExpressionCards symbol="POMC" />);
    expect(screen.queryByText('Human panel for POMC')).toBeNull();
  });

  it('answers for human by region without the human atlas, and is absent without any', async () => {
    enable('hypomap-mouse');
    fake.loads['hypomap-mouse'].mockRejectedValue(new Error('offline'));
    summaries.loadReferenceAtlases.mockResolvedValue(visiumOf('TRH', ['PVN', 529.3], ['LH 2', 310], ['VMH', 1], ['ARC', 1], ['ME', 1]));
    const { unmount } = render(<GeneWhereLines symbol="TRH" onOpenGene={() => {}} />);
    await waitFor(() => expect(lines()[1]).toBe('HumanParaventricular nucleus (PVN) 529 CPM'));
    expect(notes()).toEqual([
      'The mouse line names the cell type and region with the highest % detected, the human line the region with the highest CPM.',
      'Mouse: HypoMap · HypoMap credit. Human regions: HYPOMAP Visium · Tadross et al. 2025, Nature · CC BY 4.0 · aggregated by HypoExplorer.',
    ]);
    expect(screen.getByRole('alert').textContent).toContain('Could not load the mouse atlas.');
    unmount();
    enable();
    render(<GeneWhereLines symbol="TRH" onOpenGene={() => {}} />);
    expect(lines()).toEqual([]);
  });
});

describe('the atlas descriptors', () => {
  type Module = Record<string, CellSource>;

  it('enables the mouse atlas only with its build flag, its pin naming a built release', async () => {
    const { HYPOMAP_MOUSE_CELLS: mouse } = await vi.importActual<Module>('../search/hypomap/source');
    vi.stubEnv('VITE_HYPOMAP_EXPRESSION', '');
    expect(mouse.enabled()).toBe(false);
    vi.stubEnv('VITE_HYPOMAP_EXPRESSION', '1');
    expect(mouse.enabled()).toBe(true);
    expect([mouse.id, mouse.species, mouse.name]).toEqual(['hypomap-mouse', 'Mouse', 'HypoMap']);
    expect(mouse.credit).toBe('Steuernagel et al. 2022, Nat Metab · CELLxGENE Discover, CC BY 4.0 · aggregated by HypoExplorer');
  });

  it('enables the human atlas only with its build flag, its pin naming a built release', async () => {
    const { HYPOMAP_HUMAN_CELLS: human } = await vi.importActual<Module>('../search/hypomapHuman/source');
    vi.stubEnv('VITE_HYPOMAP_HUMAN_EXPRESSION', '');
    expect(human.enabled()).toBe(false);
    vi.stubEnv('VITE_HYPOMAP_HUMAN_EXPRESSION', '1');
    expect(human.enabled()).toBe(true);
    expect([human.id, human.species, human.name]).toEqual(['hypomap-human', 'Human', 'HYPOMAP snRNA-seq']);
  });

  it('enables the macaque atlas only with its build flag, its pin naming a built release', async () => {
    const { MACAQUE_ATLAS_CELLS: macaque } = await vi.importActual<Module>('../search/macaqueAtlas/source');
    vi.stubEnv('VITE_MACAQUE_ATLAS_EXPRESSION', '');
    expect(macaque.enabled()).toBe(false);
    vi.stubEnv('VITE_MACAQUE_ATLAS_EXPRESSION', '1');
    expect(macaque.enabled()).toBe(true);
    expect([macaque.id, macaque.species]).toEqual(['macaque-atlas', 'Macaque']);
    // The load reaches ./atlas's release reader, which asks for the pinned manifest; none is served here.
    const fetch = vi.fn(async () => new Response(null, { status: 404 }));
    vi.stubGlobal('fetch', fetch);
    await expect(macaque.load('POMC')).rejects.toThrow('Atlas file returned HTTP 404');
    expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/\/macaque-atlas\/macaque-atlas-[\d-]+\/manifest\.json$/));
  });
});
