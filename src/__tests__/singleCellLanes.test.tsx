import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { HYPOMAP_SOURCE } from '../search/hypomap/atlas';
import type { CellAtlasReady, CellAtlasResult, CellGroup, CellSource } from '../search/singlecell/model';
import { cellMetrics } from '../search/singlecell/model';
import { tipText } from './tipText';

// The gene page's single-cell lanes, with the three atlas descriptors replaced by fakes
// whose flags, loads and panels each test sets: which lanes appear, what a tile lists,
// where an atlas's panel opens, and that nothing is read while no atlas is enabled. The
// real descriptors are checked at the end, against the build flags and the pins.

const fake = vi.hoisted(() => {
  const on: Record<string, boolean> = {};
  const loads: Record<string, Mock<(symbol: string) => Promise<unknown>>> = {};
  const make = (id: string, row: 'animal' | 'human', name: string, tileLabel: string, panel: (symbol: string) => unknown) => {
    on[id] = false;
    loads[id] = vi.fn<(symbol: string) => Promise<unknown>>();
    return {
      id, row, name, method: `${row} fixture`, tileLabel, drillTitle: `${name} panel`, credit: `${name} credit`,
      enabled: () => on[id],
      load: (symbol: string) => loads[id](symbol),
      Panel: ({ symbol }: { symbol: string }) => panel(symbol),
    };
  };
  return { on, loads, make };
});

vi.mock('../search/hypomap/source', async () => {
  const { createElement } = await import('react');
  return { HYPOMAP_MOUSE_CELLS: fake.make('hypomap-mouse', 'animal', 'HypoMap', 'Every cell type and study', s => createElement('p', null, `Mouse panel for ${s}`)) };
});
vi.mock('../search/macaqueAtlas/source', async () => {
  const { createElement } = await import('react');
  return { MACAQUE_ATLAS_CELLS: fake.make('macaque-atlas', 'animal', 'Macaque hypothalamus', 'Every population and animal', s => createElement('p', null, `Macaque panel for ${s}`)) };
});
vi.mock('../search/hypomapHuman/source', async () => {
  const { createElement } = await import('react');
  return { HYPOMAP_HUMAN_CELLS: fake.make('hypomap-human', 'human', 'HYPOMAP snRNA-seq', 'Every cell type and donor', s => createElement('p', null, `Human panel for ${s}`)) };
});

// The other tiles' loaders never settle: these tests are about the single-cell lanes.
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
const { cellSource, enabledCellSources, isCellSource } = await import('../search/singlecell/sources');

const pending = () => new Promise<never>(() => {});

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
  group(1, 1000, 557, 1970, { detail: 'Pomc.GLU-5' }),
  group(2, 99, 99, 99),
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
    animal: within(section).getByRole('region', { name: 'Animal hypothalamus' }),
    human: section.querySelector('[data-section="reference-atlases"]') as HTMLElement,
  };
}

beforeEach(() => {
  enable();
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
  it('lists each row\'s enabled atlases in lane order and knows every atlas id', () => {
    enable('hypomap-mouse', 'macaque-atlas', 'hypomap-human');
    expect(enabledCellSources('animal').map(source => source.id)).toEqual(['hypomap-mouse', 'macaque-atlas']);
    expect(enabledCellSources('human').map(source => source.id)).toEqual(['hypomap-human']);
    enable('macaque-atlas');
    expect(enabledCellSources('animal').map(source => source.id)).toEqual(['macaque-atlas']);
    expect(['hypomap-mouse', 'hypomap-human', 'macaque-atlas', 'gtex', 'single-cell'].map(isCellSource)).toEqual([true, true, true, false, false]);
    expect(cellSource('macaque-atlas').name).toBe('Macaque hypothalamus');
    expect(() => cellSource('nope' as never)).toThrow('Unknown single-cell atlas: nope');
  });
});

describe('GeneExpressionCards single-cell lanes', () => {
  it('shows no lane and reads no atlas while none is enabled', () => {
    const { section } = cards();
    expect(section.querySelector('[data-lane]')).toBeNull();
    expect(section.querySelector('.gene-expr-tiles')?.getAttribute('data-count')).toBe('3');
    expect(tipText(section, 'About these sources')).not.toMatch(/Single-cell/);
    for (const load of Object.values(fake.loads)) expect(load).not.toHaveBeenCalled();
  });

  it('sets the animal atlases in a lane under the animal row, each tile listing its top cell types by % detected', async () => {
    enable('hypomap-mouse', 'macaque-atlas');
    fake.loads['hypomap-mouse'].mockResolvedValue(ready(GROUPS));
    fake.loads['macaque-atlas'].mockResolvedValue({ state: 'missing' } satisfies CellAtlasResult);
    const { section, animal, human } = cards();
    const lane = animal.querySelector('[data-lane="cells-animal"]') as HTMLElement;
    expect(lane.getAttribute('aria-label')).toBe('Animal single-cell atlases');
    // The lane's label is not a heading: its tiles keep the row's h4 level under the row's h3.
    const label = lane.querySelector('.gene-expr-lane-sub') as HTMLElement;
    expect(label.tagName).toBe('P');
    expect(label.textContent).toBe('Single-cell atlases, by cell type');
    expect([...lane.querySelectorAll('h1, h2, h3, h4, h5, h6')].map(heading => heading.tagName)).toEqual(['H4', 'H4']);
    // After the animal row's own tiles, never inside the human row.
    expect(animal.querySelector('.gene-expr-tiles')?.nextElementSibling).toBe(lane);
    expect(human.querySelector('[data-lane]')).toBeNull();
    const tiles = lane.querySelector('.gene-expr-tiles') as HTMLElement;
    expect(tiles.getAttribute('data-count')).toBe('2');
    expect([...tiles.querySelectorAll('[data-tile]')].map(tile => [tile.getAttribute('data-tile'), (tile as HTMLElement).style.order]))
      .toEqual([['hypomap-mouse', '0'], ['macaque-atlas', '10']]);

    const mouse = tiles.querySelector('[data-section="cells-hypomap-mouse"]') as HTMLElement;
    expect(within(mouse).getByRole('heading', { name: /HypoMap/ }).id).toBe('cells-hypomap-mouse-title');
    const list = await within(mouse).findByRole('list', { name: 'Pomc: % of cells detected, then mean over all cells in ln(1 + counts per 10k), by cell type' });
    const rows = [...list.querySelectorAll('li')];
    // Fewer than 100 cells (type 2), an absent feature (type 5) and no count at all (type 4) are left out.
    expect(rows.map(row => row.querySelector('.portal-bar-label')?.firstChild?.textContent)).toEqual(['Type 1', 'Type 3', 'Type 6']);
    expect(rows.map(row => row.querySelector('.portal-bar-sub')?.textContent)).toEqual(['C25-1 · Pomc.GLU-5', 'C25-3 · C7-2: GABA', 'C25-6 · C7-6: Class 6']);
    expect(rows.map(row => row.querySelector('.portal-bar-value')?.textContent)).toEqual(['55.7% · 1.97', '20.0% · 0.10', '1.0% · 0.01']);
    // A fixed 0–100% axis, not scaled to the top row.
    expect((rows[0].querySelector('.portal-bar') as HTMLElement).style.width).toBe('55.7%');
    expect(rows[0].getAttribute('title')).toBe(
      'C25-1 Type 1 · Pomc.GLU-5 · 557 of 1,000 cells · mean when detected 3.54, mean over all cells 1.97 ln(1 + counts per 10k)');
    // The two numbers' unit at the tile's top right; how to read them, and what the ranking pools, behind its (?).
    expect(mouse.querySelector('.portal-source-unit')?.textContent).toBe('ln(1+CP10k)');
    const help = tipText(mouse, /^About the .* values$/);
    expect(help).toContain('% of cells with at least one count, on a fixed 0–100% scale. The second: the mean over all cells, ln(1 + counts per 10k).');
    expect(help).toContain('Pooled over 2 datasets; top 3 of 3 C25 cell types with ≥100 cells where Pomc is detected.');
    expect(mouse.textContent).not.toContain('Pooled over');
    expect(within(mouse).getByText('HypoMap credit')).toBeTruthy();
    expect(within(tiles.querySelector('[data-tile="hypomap-mouse"]') as HTMLElement).getByRole('button', { name: 'Every cell type and study' })).toBeTruthy();

    // A symbol the atlas lacks is said so, and its tile offers no panel.
    const macaque = tiles.querySelector('[data-tile="macaque-atlas"]') as HTMLElement;
    expect(await within(macaque).findByText('Pomc is not in the Macaque hypothalamus gene list.')).toBeTruthy();
    // Only its (?) on reading the atlas, which stays from the first paint.
    expect(within(macaque).getAllByRole('button').map(button => button.getAttribute('aria-label'))).toEqual(['About the Macaque hypothalamus values']);
    expect(fake.loads['macaque-atlas']).toHaveBeenCalledWith('Pomc');
    expect(tipText(section, 'About these sources')).toMatch(/Single-cell tiles draw the share of cells or nuclei/);
  });

  it('opens an atlas\'s own panel directly after its tile, inside its lane', async () => {
    enable('hypomap-mouse', 'macaque-atlas');
    fake.loads['hypomap-mouse'].mockResolvedValue(ready(GROUPS));
    fake.loads['macaque-atlas'].mockResolvedValue(ready(GROUPS, { atlas: 'macaque-atlas' }));
    const { animal } = cards('POMC');
    const lane = animal.querySelector('[data-lane="cells-animal"] .gene-expr-tiles') as HTMLElement;
    const open = await within(lane.querySelector('[data-tile="macaque-atlas"]') as HTMLElement)
      .findByRole('button', { name: 'Every population and animal' });
    fireEvent.click(open);
    expect(open).toHaveAttribute('aria-expanded', 'true');
    const drill = lane.querySelector('[data-drill="macaque-atlas"]') as HTMLElement;
    expect(drill).toBeTruthy();
    expect(open.getAttribute('aria-controls')).toBe(drill.id);
    // Inside the lane, among the h4 tiles of the row's h3: the panel's title is an h4 too.
    expect(drill.querySelector('h3')).toBeNull();
    expect(drill.querySelector('h4')?.textContent)
      .toBe('Macaque hypothalamus panel POMC by cell type: % of cells or nuclei detected and mean when detected, ln(1 + counts per 10k)');
    expect(within(drill).getByText('Macaque panel for POMC')).toBeTruthy();
    // An atlas panel is the atlas alone: no "All sources and filters".
    expect(within(drill).queryByRole('button', { name: /All sources/ })).toBeNull();
    // Second tile of the lane: after it on a phone, after the pair two across.
    expect(drill.style.getPropertyValue('--drill-order-1')).toBe('15');
    expect(drill.style.getPropertyValue('--drill-order-2')).toBe('15');
    // The animal row's own grid holds no panel.
    expect(animal.querySelector(':scope > .gene-expr-tiles [data-drill]')).toBeNull();
    fireEvent.click(within(drill).getByRole('button', { name: 'Close Macaque hypothalamus panel' }));
    await waitFor(() => expect(lane.querySelector('[data-drill]')).toBeNull());
  });

  it('sets the human atlas in a lane after the reference atlases, loaded or failed', async () => {
    enable('hypomap-human');
    fake.loads['hypomap-human'].mockResolvedValue(ready([group(1, 100, 5, 5)], { atlas: 'hypomap-human' }));
    summaries.loadReferenceAtlases.mockResolvedValue(null);
    const { animal, human } = cards();
    expect(animal.querySelector('[data-lane]')).toBeNull();
    await within(human).findByRole('alert');
    const lane = human.querySelector('[data-lane="cells-human"]') as HTMLElement;
    expect(lane.getAttribute('aria-label')).toBe('Human single-cell atlases');
    expect(human.lastElementChild).toBe(lane);
    expect(lane.querySelector('.gene-expr-tiles')?.getAttribute('data-count')).toBe('1');
    const tile = lane.querySelector('[data-tile="hypomap-human"]') as HTMLElement;
    expect(await within(tile).findByText('5.0% · 0.05')).toBeTruthy();
    fireEvent.click(within(tile).getByRole('button', { name: 'Every cell type and donor' }));
    expect(within(lane).getByText('Human panel for Pomc')).toBeTruthy();
  });

  it('keeps the human lane and its open panel mounted when the reference atlases are retried', async () => {
    enable('hypomap-human');
    fake.loads['hypomap-human'].mockResolvedValue(ready(GROUPS, { atlas: 'hypomap-human' }));
    summaries.loadReferenceAtlases.mockResolvedValueOnce(null);
    const { human } = cards();
    const failed = await within(human).findByRole('alert');
    const lane = human.querySelector('[data-lane="cells-human"]') as HTMLElement;
    const tile = lane.querySelector('[data-tile="hypomap-human"]') as HTMLElement;
    fireEvent.click(await within(tile).findByRole('button', { name: 'Every cell type and donor' }));
    const panel = within(lane).getByText('Human panel for Pomc');
    // Try again: the atlases load once more (and stay pending here).
    fireEvent.click(within(failed).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(summaries.loadReferenceAtlases).toHaveBeenCalledTimes(2));
    expect(within(human).queryByRole('alert')).toBeNull();
    expect(human.querySelector('[data-lane="cells-human"]')).toBe(lane);
    expect(within(lane).getByText('Human panel for Pomc')).toBe(panel);
    expect(fake.loads['hypomap-human']).toHaveBeenCalledTimes(1);
  });

  it('lists no cell type for a gene no nucleus detects, and says so', async () => {
    enable('hypomap-human');
    const words = { group: 'cell type', parent: 'class', unit: 'donor', unitId: 'Donor ID', cells: 'nuclei' } as const;
    fake.loads['hypomap-human'].mockResolvedValue(ready(
      [group(1, 8097, 0, 0), group(2, 21951, 0, 0), group(3, 1841, 0, 0), group(4, 50, 3, 3)],
      { atlas: 'hypomap-human', gene: { id: 'ENSG00000137440', symbol: 'FGFBP1' }, level: 'C4', words },
    ));
    const { human } = cards('FGFBP1');
    const tile = human.querySelector('[data-tile="hypomap-human"]') as HTMLElement;
    // Type 4 has a count but under 100 nuclei; the other three have 100 or more and none.
    expect(await within(tile).findByText('FGFBP1 has no count in any of the 3 C4 cell types with 100 or more nuclei measuring it.'))
      .toBeTruthy();
    expect(within(tile).queryByRole('list')).toBeNull();
    expect(tile.textContent).not.toContain('0.0%');
  });

  it('lists only the cell types that detect a sparse gene, and the note counts only them', async () => {
    enable('hypomap-mouse');
    fake.loads['hypomap-mouse'].mockResolvedValue(ready(
      [group(1, 8097, 0, 0), group(2, 131, 2, 1), group(3, 1841, 0, 0), group(4, 300, 6, 3)],
      { gene: { id: 'ENSMUSG2', symbol: 'Olig3' } },
    ));
    const { animal } = cards('Olig3');
    const list = await within(animal).findByRole('list', { name: 'Olig3: % of cells detected, then mean over all cells in ln(1 + counts per 10k), by cell type' });
    const rows = [...list.querySelectorAll('li')];
    expect(rows.map(row => row.querySelector('.portal-bar-label')?.firstChild?.textContent)).toEqual(['Type 4', 'Type 2']);
    expect(rows.map(row => row.querySelector('.portal-bar-value')?.textContent)).toEqual(['2.0% · 0.01', '1.5% · 0.01']);
    expect(tipText(animal.querySelector('[data-section="cells-hypomap-mouse"]') as HTMLElement, /^About the .* values$/))
      .toContain('Pooled over 2 datasets; top 2 of 2 C25 cell types with ≥100 cells where Olig3 is detected.');
  });

  it('names the stored symbol in the tile when the atlas holds the gene under another name', async () => {
    enable('hypomap-human', 'macaque-atlas');
    // A rename retry answered (D11): the page searched IFT54, the human atlas stores TRAF3IP1.
    fake.loads['hypomap-human'].mockResolvedValue(ready(GROUPS, { atlas: 'hypomap-human', gene: { id: 'ENSG00000204104', symbol: 'TRAF3IP1' } }));
    // A case-only difference is the same symbol: no line.
    fake.loads['macaque-atlas'].mockResolvedValue(ready(GROUPS, { atlas: 'macaque-atlas', gene: { id: 'ift54', symbol: 'ift54' } }));
    const { animal, human } = cards('IFT54');
    const tile = human.querySelector('[data-tile="hypomap-human"]') as HTMLElement;
    const note = (await within(tile).findByText(/This atlas stores IFT54 as TRAF3IP1\./)).textContent;
    // A status, not a reading note: it stays on the tile, on its own line.
    expect(note).toBe('This atlas stores IFT54 as TRAF3IP1.');
    expect(within(tile).getByRole('list').getAttribute('aria-label')).toBe('TRAF3IP1: % of cells detected, then mean over all cells in ln(1 + counts per 10k), by cell type');
    const macaque = animal.querySelector('[data-tile="macaque-atlas"]') as HTMLElement;
    await within(macaque).findByRole('list');
    expect(macaque.textContent).not.toContain('This atlas stores');
  });

  it('names no stored symbol when the page searched the gene by its feature id', async () => {
    enable('hypomap-human');
    fake.loads['hypomap-human'].mockResolvedValue(ready(GROUPS, { atlas: 'hypomap-human', gene: { id: 'ENSG00000115138', symbol: 'POMC' } }));
    const { human } = cards('ENSG00000115138');
    const tile = human.querySelector('[data-tile="hypomap-human"]') as HTMLElement;
    await within(tile).findByRole('list');
    expect(tile.textContent).not.toContain('This atlas stores');
  });

  it('says when no cell type has 100 cells measuring the gene, and offers Try again after a failed read', async () => {
    enable('hypomap-mouse', 'macaque-atlas');
    fake.loads['hypomap-mouse'].mockResolvedValue(ready([group(1, 99, 50, 50), group(2, 500, null, null)]));
    fake.loads['macaque-atlas'].mockRejectedValueOnce(new Error('offline')).mockResolvedValue(ready(GROUPS, { atlas: 'macaque-atlas' }));
    const { animal } = cards();
    const lane = animal.querySelector('[data-lane="cells-animal"]') as HTMLElement;
    expect(await within(lane).findByText('No cell type has 100 or more cells measuring Pomc.')).toBeTruthy();
    const macaque = lane.querySelector('[data-tile="macaque-atlas"]') as HTMLElement;
    const alert = await within(macaque).findByRole('alert');
    expect(alert.textContent).toContain('Could not load the Macaque hypothalamus cell types.');
    // A failed read still opens its panel, which reads the atlas itself.
    expect(within(macaque).getByRole('button', { name: 'Every population and animal' })).toBeTruthy();
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await within(macaque).findByText('55.7% · 1.97')).toBeTruthy();
    expect(fake.loads['macaque-atlas']).toHaveBeenCalledTimes(2);
  });

  it('reads an atlas only once its lane nears the viewport', async () => {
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
    const animal = within(scroller).getByRole('region', { name: 'Animal hypothalamus' });
    expect(fake.loads['hypomap-mouse']).not.toHaveBeenCalled();
    expect(animal.querySelector('[data-section="cells-hypomap-mouse"] .portal-pending')).toBeTruthy();
    const [observer] = observers;
    expect(observer.options?.root).toBe(scroller);
    expect(observer.options?.rootMargin).toBe('400px 0px');
    observer.callback([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
    expect(await within(animal).findByText('55.7% · 1.97')).toBeTruthy();
    expect(fake.loads['hypomap-mouse']).toHaveBeenCalledTimes(1);
    expect(observer.disconnected).toBe(true);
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
    expect([mouse.id, mouse.row, mouse.name, mouse.tileLabel]).toEqual(['hypomap-mouse', 'animal', 'HypoMap', 'Every cell type and study']);
    expect(mouse.credit).toBe('Steuernagel et al. 2022, Nat Metab · CELLxGENE Discover, CC BY 4.0 · aggregated by HypoExplorer');
  });

  it('enables the human atlas only with its build flag, its pin naming a built release', async () => {
    const { HYPOMAP_HUMAN_CELLS: human } = await vi.importActual<Module>('../search/hypomapHuman/source');
    vi.stubEnv('VITE_HYPOMAP_HUMAN_EXPRESSION', '');
    expect(human.enabled()).toBe(false);
    vi.stubEnv('VITE_HYPOMAP_HUMAN_EXPRESSION', '1');
    expect(human.enabled()).toBe(true);
    expect([human.id, human.row, human.name]).toEqual(['hypomap-human', 'human', 'HYPOMAP snRNA-seq']);
  });

  it('enables the macaque atlas only with its build flag, its pin naming a built release', async () => {
    const { MACAQUE_ATLAS_CELLS: macaque } = await vi.importActual<Module>('../search/macaqueAtlas/source');
    vi.stubEnv('VITE_MACAQUE_ATLAS_EXPRESSION', '');
    expect(macaque.enabled()).toBe(false);
    vi.stubEnv('VITE_MACAQUE_ATLAS_EXPRESSION', '1');
    expect(macaque.enabled()).toBe(true);
    expect([macaque.id, macaque.row]).toEqual(['macaque-atlas', 'animal']);
    // The load reaches ./atlas's release reader, which asks for the pinned manifest; none is served here.
    const fetch = vi.fn(async () => new Response(null, { status: 404 }));
    vi.stubGlobal('fetch', fetch);
    await expect(macaque.load('POMC')).rejects.toThrow('Atlas file returned HTTP 404');
    expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/\/macaque-atlas\/macaque-atlas-[\d-]+\/manifest\.json$/));
  });
});
