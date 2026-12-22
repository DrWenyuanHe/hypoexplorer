import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { DatasetLibrary } from '../library/DatasetLibrary';
import { loadDatasetCatalog } from '../data/datasetCatalog';
import { listDatasets } from '../data/datasets';
import type { DatasetCategory } from '../data/datasetCategories';
import { _resetBundleCache, _setBundleTransport } from '../data/bundleSource';
import { seedQueryManifest } from './fixtures';
import { csvDownloadTable } from './csvDownload';

// The library draws its list from a deferred copy of its controls. Under
// Testing Library every event is flushed whole, so the list has always caught
// up by the next line; `deferral.held` keeps each deferred value at the one it
// last settled on, which is what a slow device shows between a control
// changing and the rows following. Left off, the hook is React's own.
const deferral = vi.hoisted(() => ({ held: false }));
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  const useDeferredValue: typeof actual.useDeferredValue = (...args) => {
    const real = actual.useDeferredValue(...args);
    const shown = actual.useRef(real);
    if (!deferral.held) shown.current = real;
    return shown.current;
  };
  return { ...actual, useDeferredValue };
});

// The file a download hands to the browser, as libraryExport.test.ts reads it.
const downloadFile = vi.hoisted(() => vi.fn());
vi.mock('../utils/exportAction', async (importOriginal) => ({
  ...(await importOriginal() as Record<string, unknown>),
  downloadFile,
}));

/**
 * Make every bundle request fail, deterministically.
 *
 * Simply not seeding the manifest does NOT exercise the degraded path: jsdom has
 * no network, so the real transport neither resolves nor rejects and the promise
 * hangs. A hang is not the failure being tested — and it is precisely why the
 * library renders registry cards immediately instead of awaiting the catalog.
 */
function failEveryBundleLoad(): () => void {
  _setBundleTransport(async () => ({ status: 'load-failed' }));
  return () => { _setBundleTransport(null); };
}

// The dataset library — the browse surface that replaced the explorer topbar's
// 42-option <select>. These pin the two things the <select> could not do: show a
// study's replicate counts before you open it, and narrow the corpus by biology.

afterEach(() => {
  // Restore unconditionally: a test that fails mid-way would otherwise leave a
  // stubbed transport installed and take every later test down with it.
  _setBundleTransport(null);
  _resetBundleCache();
  // The library remembers its filters for the tab; each test starts fresh.
  try { window.sessionStorage.clear(); } catch { /* no storage */ }
  deferral.held = false;
  downloadFile.mockClear();
});

const countText = (visible: number, total: number) => `${visible} of ${total} studies`;

// What this file pays for is the list: the library renders every study it shows,
// and every document-wide query then walks all of them. A test about one study's
// record or table row therefore opens the library on that study's category, the
// way a hub link does. The tests about the corpus as a whole (the counts, the
// filters, the degraded catalog) keep every study.
//
// The macaque atlas is the only study in its category, and the 7 v 8 HFD study
// sits among the diet-induced obesity ones.
const ATLAS: readonly DatasetCategory[] = ['Primate atlas'];
const DIET: readonly DatasetCategory[] = ['Diet-induced obesity'];
const ATLAS_AND_DIET: readonly DatasetCategory[] = [...ATLAS, ...DIET];

// Keep role/name assertions inside their actual landmark. A document-wide
// button query computes names for every study card's styled descendants too;
// repeated queries block the jsdom worker long enough to delay Vitest RPCs.
const filterBar = () => within(screen.getByRole('region', { name: 'Filter studies' }));

/** Close whatever filter menu is open, the way a user would. */
const closeMenus = () => fireEvent.keyDown(document, { key: 'Escape' });

/**
 * Open one facet's option list through the bar's add-filter menu. The menus
 * render inside the bar's landmark, so every query stays scoped to it.
 */
function openFacet(title: string) {
  closeMenus();
  fireEvent.click(filterBar().getByRole('button', { name: /^(Filter|Add filter)$/ }));
  fireEvent.click(filterBar().getByRole('button', { name: title }));
  return filterBar();
}

const showTable = () => fireEvent.click(
  within(screen.getByRole('group', { name: 'Result layout' })).getByRole('button', { name: /^table$/i }),
);

function renderLibrary(over: Partial<Parameters<typeof DatasetLibrary>[0]> = {}) {
  const props = {
    onHome: vi.fn(),
    onOpenInExplorer: vi.fn(),
    onOpenTracker: vi.fn(),
    onCompareSet: vi.fn(),
    ...over,
  };
  render(<DatasetLibrary {...props} />);
  return props;
}

describe('DatasetLibrary', () => {
  it('drops a saved sort that is only an inherited property name', async () => {
    // `'toString' in SORT_LABELS` is true; a restored "sort" must be an own key.
    window.sessionStorage.setItem('hx-library-state', JSON.stringify({ sort: 'toString', view: 'table' }));
    const unseed = seedQueryManifest();
    renderLibrary();
    expect(await screen.findByText(/of \d+ studies/)).toBeTruthy();
    unseed();
  });

  it('lists every registered dataset once the catalog resolves', async () => {
    const unseed = seedQueryManifest();
    renderLibrary();
    expect(await screen.findByText(/of \d+ studies/)).toBeTruthy();
    // Registry decides which datasets exist, so the count is the registry's.
    expect(screen.getByText(countText(listDatasets().length, listDatasets().length))).toBeTruthy();
    unseed();
  });

  it('shows replicate counts on the card — the thing an <option> could not carry', async () => {
    const unseed = seedQueryManifest();
    renderLibrary({ initialCategories: ATLAS_AND_DIET });
    await screen.findByText(/of \d+ studies/);
    // Arm labels come from each dataset's own groups, never from the bundles'
    // nNormal/nObese keys — which on a mouse study mean Chow and HFD.
    //
    // The card prints the names beside the counts, case first; the title holds
    // the same words for a name cut short.
    expect((await screen.findAllByTitle('3 Obese vs 3 Normal')).length).toBeGreaterThan(0);
    // A mouse study names its own arms, and never inherits macaque's.
    expect(screen.getAllByTitle(/ vs 3 Chow$/).length).toBeGreaterThan(0);
    unseed();
  });

  it('flags the macaque atlas as having replicate counts that vary across tracks', async () => {
    const unseed = seedQueryManifest();
    renderLibrary();
    await screen.findByText(/of \d+ studies/);
    // 55 of 60 macaque populations are 3v3 and five drop to an arm of 2, so a
    // flat "3 v 3" on that card would overclaim. The corner readout carries the
    // caveat as the same asterisk the table has always used.
    const varies = await screen.findAllByTitle("Counts vary across this study's populations");
    expect(varies.length).toBe(1);
    expect(varies[0].querySelector('[aria-hidden="true"]')?.textContent).toBe('*');
    // ...and in words, for a reader who cannot hover the asterisk.
    expect(varies[0].textContent).toContain("counts vary across this study's populations");
    unseed();
  });

  it('offers the biology facets and no quality ones', async () => {
    const unseed = seedQueryManifest();
    renderLibrary();
    await screen.findByText(/of \d+ studies/);
    fireEvent.click(filterBar().getByRole('button', { name: 'Filter' }));
    const menu = within(filterBar().getByRole('dialog', { name: 'Add filter' }));
    for (const title of ['Category', 'Region', 'Perturbation', 'Preparation', 'Replicates']) {
      expect(menu.getByRole('button', { name: title })).toBeTruthy();
    }
    for (const gone of ['Pipeline QC', 'Experimental design', 'Author concordance', 'Detailed author review', 'Author-result availability']) {
      expect(menu.queryByRole('button', { name: gone })).toBeNull();
    }
    unseed();
  });

  it('closes the menu but keeps saying that it is filtering', async () => {
    // The reason the chip exists. Close the menu and the ticks go with it;
    // without the chip the reader cannot tell why 161 became 22.
    const unseed = seedQueryManifest();
    renderLibrary();
    await screen.findByText(/of \d+ studies/);
    fireEvent.click(openFacet('Region').getByRole('button', { name: /^Arcuate nucleus/ }));
    const narrowed = screen.getByText(/of \d+ studies/).textContent;

    closeMenus();
    expect(filterBar().queryByRole('dialog')).toBeNull();
    expect(filterBar().queryByRole('button', { name: /^Arcuate nucleus/ })).toBeNull();
    // ...but the chip still says what it is doing, and the filter still is.
    const chip = filterBar().getByRole('button', { name: 'Region, 1 selected' });
    expect(chip.textContent).toContain('Arcuate nucleus');
    expect(screen.getByText(/of \d+ studies/).textContent).toBe(narrowed);

    // The chip reopens its own options, and its x removes the filter.
    fireEvent.click(chip);
    expect(filterBar().getByRole('button', { name: /^Arcuate nucleus/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(filterBar().getByRole('button', { name: 'Remove Region filter' }));
    expect(filterBar().queryByRole('button', { name: 'Region, 1 selected' })).toBeNull();
    unseed();
  });

  it('offers several replicate floors, one at a time', async () => {
    const unseed = seedQueryManifest();
    renderLibrary();
    await screen.findByText(/of \d+ studies/);
    openFacet('Replicates');
    const rung = (n: number) => filterBar().getByRole('radio', { name: new RegExp(`^n \u2265 ${n} in both arms`) });
    for (const n of [3, 4, 6, 10]) expect(rung(n)).toBeTruthy();

    fireEvent.click(rung(3));
    expect(rung(3).getAttribute('aria-checked')).toBe('true');
    // A second rung REPLACES the first: two floors can only mean the higher.
    fireEvent.click(rung(6));
    expect(rung(6).getAttribute('aria-checked')).toBe('true');
    expect(rung(3).getAttribute('aria-checked')).toBe('false');
    // Clicking the live rung clears it.
    fireEvent.click(rung(6));
    expect(rung(6).getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText(countText(listDatasets().length, listDatasets().length))).toBeTruthy();
    unseed();
  });

  it('narrows the corpus by region and perturbation together', async () => {
    const unseed = seedQueryManifest();
    renderLibrary();
    await screen.findByText(/of \d+ studies/);
    const total = listDatasets().length;

    const visibleCount = () =>
      Number(/^(\d+) of/.exec(screen.getByText(/of \d+ studies/).textContent ?? '')?.[1]);

    fireEvent.click(openFacet('Region').getByRole('button', { name: /^Arcuate nucleus/ }));
    const afterRegion = visibleCount();
    expect(afterRegion).toBeLessThan(total);
    expect(afterRegion).toBeGreaterThan(0);

    fireEvent.click(openFacet('Perturbation').getByRole('button', { name: /^Genetic/ }));
    const afterBoth = visibleCount();
    expect(afterBoth).toBeLessThan(afterRegion);
    unseed();
  });

  it('explains the author-validation status in the study record', async () => {
    // Validation left the rail with the other quality facets: it answers a
    // question you ask ABOUT a study you have found, not one you browse by. The
    // record is where it has to keep answering it.
    const unseed = seedQueryManifest();
    renderLibrary({ initialCategories: ATLAS });
    await screen.findByText(/of \d+ studies/);

    expect(filterBar().queryByRole('button', { name: /^Author results untested/ })).toBeNull();
    expect(filterBar().queryByRole('button', { name: /^Outside verification scope/ })).toBeNull();

    const label = screen.getAllByText('Macaque hypothalamus (snRNA-seq)')[0];
    fireEvent.click(label.closest('button') as HTMLElement);
    const record = screen.getByRole('article', { name: /Macaque hypothalamus/i });
    // The status is stated in the summary strip, which is never collapsed.
    const summary = within(record).getByRole('region', { name: 'Verification summary' });
    expect(within(summary).getByText('Excluded by validation scope')).toBeTruthy();

    // The dossier and its evidence links live in the Verification tab. The
    // Overview tab does not mount them, so asserting their absence first proves
    // the tab is what shows them.
    expect(within(record).queryByRole('link', { name: 'CNGB record' })).toBeNull();
    fireEvent.click(within(record).getByRole('tab', { name: 'Verification' }));
    expect(within(record).getByRole('tab', { name: 'Verification' })).toHaveAttribute('aria-selected', 'true');
    expect(within(record).getAllByText('Excluded from scope').length).toBeGreaterThan(0);
    expect(within(record).getByRole('link', { name: 'CNGB record' })).toBeTruthy();
    unseed();
  });

  it('resets every filter at once', async () => {
    const unseed = seedQueryManifest();
    renderLibrary();
    await screen.findByText(/of \d+ studies/);
    fireEvent.click(openFacet('Region').getByRole('button', { name: /^Arcuate nucleus/ }));
    closeMenus();
    fireEvent.click(filterBar().getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByText(countText(listDatasets().length, listDatasets().length))).toBeTruthy();
    unseed();
  });

  it('opens a study record without entering the explorer', async () => {
    const unseed = seedQueryManifest();
    const props = renderLibrary({ initialCategories: ATLAS });
    await screen.findByText(/of \d+ studies/);

    const label = screen.getAllByText('Macaque hypothalamus (snRNA-seq)')[0];
    fireEvent.click(label.closest('button') as HTMLElement);

    // Selecting is preview, never commitment: switchDataset eagerly loads a
    // bundle and resets explorer state, so looking must not trigger it.
    const record = screen.getByRole('article', { name: /Macaque hypothalamus/i });
    expect(within(record).getAllByText('Macaca fascicularis').length).toBeGreaterThan(0);
    expect(props.onOpenInExplorer).not.toHaveBeenCalled();

    // One h1 for the view in both states; the open record's name is the h2 under it.
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual(['Dataset library']);
    expect(within(record).getByRole('heading', { level: 2, name: /Macaque hypothalamus/i })).toBeTruthy();

    fireEvent.click(within(record).getByRole('button', { name: /Open in explorer/i }));
    expect(props.onOpenInExplorer).toHaveBeenCalledWith('macaque_snrna');
    unseed();
  });

  it('opens with a study already showing when given one', async () => {
    const unseed = seedQueryManifest();
    renderLibrary({ initialSelectedId: 'macaque_snrna', initialCategories: ATLAS });
    const record = await screen.findByRole('article', { name: /Macaque hypothalamus/i });
    expect(within(record).getAllByText(/Macaca fascicularis/).length).toBeGreaterThan(0);
    // A page, not a popup: the list behind it is hidden rather than dimmed, and
    // the breadcrumb names the way back.
    expect(screen.queryByRole('region', { name: 'Filter studies' })).toBeNull();
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Breadcrumb' })).getByRole('button', { name: 'Dataset library' }));
    expect(screen.queryByRole('article')).toBeNull();
    expect(screen.getByRole('region', { name: 'Filter studies' })).toBeTruthy();
    unseed();
  });

  it('draws the study\'s volcano in the record without entering the explorer', async () => {
    const unseed = seedQueryManifest();
    const props = renderLibrary({ initialSelectedId: 'mouse_hypo_hfd_gse220533', initialCategories: DIET });
    const record = await screen.findByRole('article', { name: /Mouse whole hypothalamus — HFD vs LFD|Mouse whole hypothalamus/i });
    // The section stands in the Overview from the first frame; its bundle loads
    // behind it (or, in jsdom, never), and either way nothing is opened.
    const volcano = within(record).getByRole('region', { name: 'Volcano plot' });
    // Each arm is named with its n, baseline first, once the catalog lands.
    expect(await within(volcano).findByText('HFD (n = 8) vs Chow (n = 7)')).toBeTruthy();
    // Opening a record downloads nothing: the plot waits to be asked for.
    expect(within(volcano).queryByText(/Loading the track/)).toBeNull();
    fireEvent.click(within(volcano).getByRole('button', { name: 'Show volcano plot' }));
    expect(await within(volcano).findByText(/Loading the track/)).toBeTruthy();
    expect(props.onOpenInExplorer).not.toHaveBeenCalled();
    unseed();
  });

  it('steps through the current results from the record', async () => {
    const unseed = seedQueryManifest();
    const props = renderLibrary({ initialSelectedId: 'macaque_snrna', initialCategories: ATLAS_AND_DIET, onSelectedIdChange: vi.fn() });
    const record = await screen.findByRole('article', { name: /Macaque hypothalamus/i });
    // The macaque atlas sorts first under Category, so there is no previous.
    expect(within(record).getByRole('button', { name: 'Previous study' })).toBeDisabled();
    fireEvent.click(within(record).getByRole('button', { name: 'Next study' }));
    // The URL follows, the same as a click in the list.
    expect(props.onSelectedIdChange).toHaveBeenLastCalledWith(expect.not.stringMatching(/^macaque_snrna$/));
    expect(screen.queryByRole('article', { name: /Macaque hypothalamus/i })).toBeNull();
    unseed();
  });

  it('opens narrowed to the categories it was given', async () => {
    // 'Leptin, insulin & energy signaling' carries the comma that a naive
    // join/split treats as a separator, which silently drops it and its
    // neighbours from the rail. The hub's "Physiology & signaling" link is
    // exactly this list, so the shipped path is the one that breaks.
    const unseed = seedQueryManifest();
    renderLibrary({ initialCategories: ['Feeding & fasting', 'Leptin, insulin & energy signaling', 'Stress, immune & disease'] });
    await screen.findAllByText((t) => t.includes(' studies'));

    // Matched by prefix rather than by a built pattern: two of these names
    // carry characters a regex would have to escape, which is the same hazard
    // the test exists to catch.
    // The Category chip opens the same option list the add-filter menu does.
    fireEvent.click(filterBar().getByRole('button', { name: 'Category, 3 selected' }));
    const railRow = (label: string) => filterBar().getByRole('button', { name: (n: string) => n.startsWith(label) });

    for (const category of ['Feeding & fasting', 'Leptin, insulin & energy signaling', 'Stress, immune & disease']) {
      expect(railRow(category)).toHaveAttribute('aria-pressed', 'true');
    }
    expect(railRow('Diet-induced obesity')).toHaveAttribute('aria-pressed', 'false');
    unseed();
  });

  it('opens the Aging module on its nine validated studies', async () => {
    const unseed = seedQueryManifest();
    const props = renderLibrary({ initialCategories: ['Aging'] });
    const total = listDatasets().length;

    expect(await screen.findByText(countText(9, total))).toBeTruthy();
    // Arriving on one category names it once, on the view button, rather than
    // again in a Category chip; the Category filter still has it ticked.
    expect(screen.getByRole('button', { name: 'Aging' })).toHaveAttribute('aria-haspopup', 'dialog');
    expect(filterBar().queryByRole('button', { name: /^Category, / })).toBeNull();
    fireEvent.click(filterBar().getByRole('button', { name: 'Filter' }));
    fireEvent.click(filterBar().getByRole('button', { name: /^Category/ }));
    expect(filterBar().getByRole('button', { name: (name: string) => name.startsWith('Aging') }))
      .toHaveAttribute('aria-pressed', 'true');
    closeMenus();
    expect(screen.queryByText('Macaque hypothalamus (snRNA-seq)')).toBeNull();

    const title = 'Mouse hypothalamus — 22 months vs 12 weeks (bulk RNA-seq)';
    fireEvent.click(screen.getAllByText(title)[0].closest('button') as HTMLElement);
    const record = screen.getByRole('article', { name: /22 months vs 12 weeks/i });
    fireEvent.click(within(record).getByRole('button', { name: /Open in explorer/i }));
    expect(props.onOpenInExplorer).toHaveBeenCalledWith('mouse_hypo_aging_gse240365');
    unseed();
  });

  it('dismisses the record on Escape', async () => {
    // The record claims to be modal, so Escape has to be a way out of it —
    // otherwise a keyboard user who opens a study by accident is stuck behind a
    // focus trap with only the × to find.
    const unseed = seedQueryManifest();
    renderLibrary({ initialSelectedId: 'macaque_snrna', initialCategories: ATLAS });
    const record = await screen.findByRole('article', { name: /Macaque hypothalamus/i });

    fireEvent.keyDown(record, { key: 'Escape' });

    await waitFor(() => expect(screen.queryByRole('article')).toBeNull());
    unseed();
  });

  it('still lists every study, and says so, when the catalog does not load', async () => {
    // Every dataset must stay reachable — a missing card reads as "we don't have
    // that study", which would be false.
    const restore = failEveryBundleLoad();
    renderLibrary();
    expect(await screen.findByText(/Could not load the study counts/i)).toBeTruthy();
    // A dropped connection is not a version mismatch, and must not be called one.
    expect(screen.queryByText(/different data version/i)).toBeNull();
    expect(screen.getByText(countText(listDatasets().length, listDatasets().length))).toBeTruthy();
    restore();
  });

  it('reads the counts again on Try again, in the list and in an open record', async () => {
    failEveryBundleLoad();
    renderLibrary({ initialCategories: ATLAS, initialSelectedId: 'macaque_snrna' });
    const record = within(await screen.findByRole('article', { name: /Macaque hypothalamus/i }));
    // Said once: the open record carries the message, not the list behind it.
    expect((await record.findByRole('alert')).textContent).toContain('Could not load the study counts.');
    expect(screen.getAllByRole('alert')).toHaveLength(1);

    // The connection is back: this time the script runs and sets its global.
    let unseed = () => {};
    _setBundleTransport(async (_url, globalKey) => {
      unseed();
      unseed = seedQueryManifest();
      return { status: 'ok', value: (window as unknown as Record<string, unknown>)[globalKey] };
    });
    fireEvent.click(record.getByRole('button', { name: /Try again/ }));
    await waitFor(() => expect(screen.queryByText(/Could not load the study counts/i)).toBeNull());
    expect(screen.queryByText(/Replicate and feature counts are unavailable/i)).toBeNull();
    unseed();
  });

  it('names each category in words: over its studies in category order, on each study otherwise', async () => {
    const unseed = seedQueryManifest();
    renderLibrary({ initialCategories: ATLAS_AND_DIET });
    await countsSettled();
    showTable();
    const list = () => within(document.querySelector('.library-table') as HTMLElement);
    expect(list().getAllByRole('rowheader').map((h) => h.textContent?.replace(/\s*\d+$/, '')))
      .toEqual(['Primate atlas', 'Diet-induced obesity']);
    // The heading already names it, so the rows do not repeat it.
    expect(document.querySelectorAll('.library-study-category')).toHaveLength(0);

    fireEvent.click(filterBar().getByRole('button', { name: /^Sort/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'Study (A–Z)' }));
    await waitFor(() => expect(list().queryAllByRole('rowheader')).toHaveLength(0));
    const row = list().getByRole('button', { name: /^Macaque hypothalamus \(snRNA-seq\)$/ }).closest('tr') as HTMLElement;
    expect(within(row).getByText('Primate atlas')).toBeTruthy();
    unseed();
  });

  it('keeps the table\'s arm order and its N order aligned', async () => {
    // Regression. The Contrast column read "HFD vs Chow" while the N column read
    // "7 vs 8" (baseline-first), so the row claimed HFD=7 when HFD is 8. Every
    // other seeded dataset is 3v3, which is exactly why this survived: with
    // symmetric arms a reversal is invisible.
    const unseed = seedQueryManifest();
    renderLibrary({ initialCategories: ATLAS_AND_DIET });
    await screen.findAllByTitle('3 Obese vs 3 Normal');
    showTable();

    // Anchored: the row also carries an "Add … to compare set" toggle whose
    // name contains the study's.
    const row = screen.getByRole('button', { name: /^Mouse whole hypothalamus \(bulk RNA-seq\)$/ })
      .closest('tr') as HTMLElement;
    const cells = [...row.querySelectorAll('td')].map((c) => c.textContent?.trim());
    // Case first in BOTH columns: HFD vs Chow, and 8 (HFD) vs 7 (Chow).
    expect(cells).toContain('HFD vs Chow');
    expect(cells.some((c) => c === '8 vs 7')).toBe(true);
    // The same two counts the card leads with. Before these columns existed the
    // Cards/Table toggle swapped the subject, not just the layout.
    expect(cells.some((c) => c === '491')).toBe(true);
    expect(cells.some((c) => c === '121')).toBe(true);
    unseed();
  });

  it('writes a measured zero in the table, and an unmeasured count as a dash', async () => {
    // The macaque's default population finds nothing; the table has to say so
    // rather than leave the cell looking like the index failed to load.
    const unseed = seedQueryManifest();
    renderLibrary({ initialCategories: ATLAS });
    await screen.findAllByTitle('3 Obese vs 3 Normal');
    showTable();
    const row = screen.getByRole('button', { name: /^Macaque hypothalamus \(snRNA-seq\)$/ })
      .closest('tr') as HTMLElement;
    const genes = within(row).getByTitle('0 of 12,627 tested genes with FDR < 0.05');
    expect(genes.textContent).toBe('0');
    expect(within(row).getByTitle('57 of 4,584 tested pathway terms with FDR < 0.05').textContent).toBe('57');
    // The headers say these are significant counts, and the footer says at what
    // cutoff where hover tooltips are unavailable.
    const table = row.closest('table') as HTMLElement;
    const headers = [...table.querySelectorAll('thead th')].map((th) => th.textContent);
    expect(headers).toEqual(expect.arrayContaining(['Sig. genes', 'Sig. pathways']));
    expect(table.querySelector('tfoot')!.textContent).toContain('FDR < 0.05');
    unseed();
  });

  it('exposes every table record to the keyboard', async () => {
    // The row's onClick alone left the table view unusable without a pointer.
    const unseed = seedQueryManifest();
    const props = renderLibrary({ initialCategories: ATLAS });
    await screen.findAllByTitle('3 Obese vs 3 Normal');
    showTable();

    const rowButton = screen.getByRole('button', { name: /^Macaque hypothalamus \(snRNA-seq\)$/ });
    fireEvent.click(rowButton);
    const record = screen.getByRole('article', { name: /Macaque hypothalamus/i });
    expect(within(record).getAllByText('Macaca fascicularis').length).toBeGreaterThan(0);
    expect(props.onOpenInExplorer).not.toHaveBeenCalled();
    unseed();
  });

  it('ignores a summary whose default track disagrees with the registry', async () => {
    // Same id, different corpus: the manifest and the bundles deploy off-origin
    // on their own schedule, so a summary can describe a track the registry no
    // longer defaults to. Its N belongs to that other track, and showing it
    // beside this card's arm labels would be a silent mismatch.
    const unseed = seedQueryManifest();
    const manifest = (window as unknown as Record<string, { datasets: Array<{ ds: string; defaultTrack: string }> }>).HX_QUERY_TRACKS;
    const entry = manifest.datasets.find((d) => d.ds === 'macaque_snrna');
    if (entry) entry.defaultTrack = 'some_other_track';

    const catalog = await loadDatasetCatalog();
    expect(catalog.state).toBe('registry-only');
    const macaque = catalog.cards.find((c) => c.dataset.id === 'macaque_snrna');
    expect(macaque?.nBaseline).toBeNull();
    expect(macaque?.trackCount).toBeNull();
    unseed();
  });

  it('ignores a summary whose contrast disagrees with the registry', async () => {
    const unseed = seedQueryManifest();
    const manifest = (window as unknown as Record<string, {
      datasets: Array<{ ds: string; contrastId: string | null }>;
    }>).HX_QUERY_TRACKS;
    const entry = manifest.datasets.find((d) => d.ds === 'macaque_snrna');
    if (entry) entry.contrastId = 'wrong_contrast';

    const catalog = await loadDatasetCatalog();
    expect(catalog.state).toBe('registry-only');
    const macaque = catalog.cards.find((card) => card.dataset.id === 'macaque_snrna');
    expect(macaque?.nBaseline).toBeNull();
    expect(macaque?.trackCount).toBeNull();
    unseed();
  });

  it('withholds measured counts when the catalog omits a study from this build', async () => {
    // The realistic skew: bundles and the query index deploy off-origin on their
    // own schedule, so a registry that ships a dataset before its index rebuild
    // reaches the CDN leaves exactly one card with dashes. Calling that
    // "complete" would let the dashes read as a fact about the study.
    const unseed = seedQueryManifest();
    const manifest = (window as unknown as Record<string, { datasets: Array<{ ds: string }> }>).HX_QUERY_TRACKS;
    manifest.datasets = manifest.datasets.filter((d) => d.ds !== 'macaque_snrna');

    renderLibrary();
    expect(await screen.findByText(/Replicate and feature counts are unavailable/i)).toBeTruthy();
    // Every study stays listed and openable when the remote catalog is stale.
    expect(screen.getAllByText('Macaque hypothalamus (snRNA-seq)').length).toBeGreaterThan(0);
    unseed();
  });

  it('is usable before the catalog resolves rather than showing a spinner', () => {
    // Registry cards render on the first frame. Blocking the view on a network
    // fetch for NUMBERS would leave a stalled request showing a spinner forever.
    renderLibrary();
    expect(screen.getByText(countText(listDatasets().length, listDatasets().length))).toBeTruthy();
    expect(screen.getAllByText('Macaque hypothalamus (snRNA-seq)').length).toBeGreaterThan(0);
    // No premature claim about the numbers while they are still in flight.
    expect(screen.queryByText(/Replicate and feature counts are unavailable/i)).toBeNull();
  });
});

/** The counts catalog has settled, one way or the other. */
const countsSettled = () => waitFor(() => expect(document.querySelector('.library-results')).not.toHaveAttribute('aria-busy'));

describe('DatasetLibrary — while the counts are loading', () => {
  it('holds each number\'s place instead of printing a dash or a zero', () => {
    // No manifest and no transport: the catalog request stays in flight.
    renderLibrary({ initialCategories: ATLAS });
    showTable();
    const row = screen.getByRole('button', { name: /^Macaque hypothalamus \(snRNA-seq\)$/ }).closest('tr') as HTMLElement;
    // N, Sig. genes, Sig. pathways and Tracks each hold a block for their value.
    expect(row.querySelectorAll('.library-pending')).toHaveLength(4);
    // Not a dash with "not available" (the counts are on their way), and never
    // a 0 standing in for a number: zero is a finding.
    expect([...row.querySelectorAll('td.num')].map((td) => td.textContent?.trim())).toEqual(['', '', '', '']);
    expect(row.textContent).not.toContain('not available');
    expect(within(row).queryByTitle(/Counts are not available/)).toBeNull();
    // The list is marked busy for assistive technology.
    expect(document.querySelector('.library-results')).toHaveAttribute('aria-busy', 'true');
  });

  it('claims neither an empty list nor "0 studies" for a filter that needs the counts', () => {
    // A replicate floor restored from the tab's session: no study can pass it
    // until the counts arrive, which is not the same as none passing it.
    window.sessionStorage.setItem('hx-library-state', JSON.stringify({ filters: { q: '', minN: 6 }, sort: 'category', view: 'table' }));
    renderLibrary();
    expect(screen.queryByText(/No studies match these filters/)).toBeNull();
    const count = document.querySelector('.library-count') as HTMLElement;
    expect(count.textContent).toBe(` of ${listDatasets().length} studies`);
    expect(count.textContent).not.toMatch(/^0 of/);
    expect(screen.getByText('Loading study counts…').closest('[role="status"]')).not.toBeNull();
    // The filter itself is on show, so the reader can see why the list waits.
    expect(filterBar().getByRole('button', { name: 'Replicates, 1 selected' })).toBeTruthy();
  });

  it('does not rule out a filter value before the counts say so', () => {
    renderLibrary();
    openFacet('Replicates');
    // Every floor counts 0 studies against registry-only cards; none may be
    // offered as a dead end on that evidence.
    for (const rung of filterBar().getAllByRole('radio')) expect(rung).not.toHaveAttribute('aria-disabled');
    // The caveat is in view once, not in a tooltip on each rung.
    expect(filterBar().getByText('Studies with unmeasured replicate counts are left out while a minimum is set.')).toBeTruthy();
    expect(filterBar().getAllByRole('radio').every((rung) => !rung.getAttribute('title'))).toBe(true);
  });

  it('keeps the dash, with its reason, once the counts have failed to load', async () => {
    const restore = failEveryBundleLoad();
    renderLibrary({ initialCategories: ATLAS });
    await countsSettled();
    showTable();
    const row = screen.getByRole('button', { name: /^Macaque hypothalamus \(snRNA-seq\)$/ }).closest('tr') as HTMLElement;
    expect(row.querySelectorAll('.library-pending')).toHaveLength(0);
    const genes = within(row).getAllByTitle('The study counts did not load')[0];
    expect(genes.textContent).toBe('–not available');
    restore();
  });
});

describe('DatasetLibrary — the filter row', () => {
  it('keeps the Filter button ahead of the chips and its menu open across several ticks', async () => {
    const unseed = seedQueryManifest();
    renderLibrary();
    await countsSettled();
    const filterButton = () => filterBar().getByRole('button', { name: /^(Filter|Add filter)$/ });
    const before = filterButton();
    const menu = openFacet('Region');
    for (const region of [/^Arcuate nucleus/, /^Whole hypothalamus/, /^Preoptic area/]) {
      fireEvent.click(menu.getByRole('button', { name: region }));
      // Still open, still the same menu, after each tick.
      expect(filterBar().getByRole('dialog', { name: 'Filter by Region' })).toBeTruthy();
    }
    expect(menu.getAllByRole('button', { pressed: true })).toHaveLength(3);
    // The chip the ticks made comes AFTER the button, so it cannot push it.
    const chip = filterBar().getByRole('button', { name: 'Region, 3 selected' });
    expect(filterButton()).toBe(before);
    expect(before.compareDocumentPosition(chip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The chips have a row of their own; Sort, Filter and Clear stand outside it.
    const chipRow = chip.closest('.library-chips') as HTMLElement;
    expect(chipRow).toHaveClass('scroll-fade');
    expect(chipRow.contains(before)).toBe(false);
    expect(chipRow.contains(filterBar().getByRole('button', { name: 'Clear filters' }))).toBe(false);
    expect(chipRow.contains(filterBar().getByRole('button', { name: /^Sorted by/ }))).toBe(false);
    unseed();
  });

  it('drills into a facet inside the same menu, and moves focus with it', async () => {
    const unseed = seedQueryManifest();
    renderLibrary();
    await countsSettled();
    fireEvent.click(filterBar().getByRole('button', { name: 'Filter' }));
    const box = filterBar().getByRole('dialog', { name: 'Add filter' });
    fireEvent.click(within(box).getByRole('button', { name: 'Region' }));
    // The same element, renamed: the menu was not torn down and re-entered.
    expect(filterBar().getByRole('dialog', { name: 'Filter by Region' })).toBe(box);
    // The row just pressed is gone; focus is on the new page's first control.
    expect(document.activeElement).toBe(within(box).getByRole('button', { name: 'Back to all filters (Region)' }));
    fireEvent.click(within(box).getByRole('button', { name: 'Back to all filters (Region)' }));
    expect(filterBar().getByRole('dialog', { name: 'Add filter' })).toBe(box);
    expect(document.activeElement).toBe(within(box).getByRole('button', { name: 'Category' }));
    unseed();
  });

  it('lists a value no study carries without offering it', async () => {
    const unseed = seedQueryManifest();
    // The primate atlas is one whole-hypothalamus study: every other region is a dead end.
    renderLibrary({ initialCategories: ATLAS });
    await countsSettled();
    const total = listDatasets().length;
    const menu = openFacet('Region');
    const dead = menu.getByRole('button', { name: /^Arcuate nucleus/ });
    expect(dead).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(dead);
    expect(dead).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText(countText(1, total))).toBeTruthy();
    // A value with studies behind it is offered as before.
    const live = menu.getByRole('button', { name: /^Whole hypothalamus/ });
    expect(live).not.toHaveAttribute('aria-disabled');
    fireEvent.click(live);
    expect(live).toHaveAttribute('aria-pressed', 'true');
    unseed();
  });

  it('offers "Clear filters" only for a filter, and leaves a named view alone', async () => {
    const unseed = seedQueryManifest();
    const props = renderLibrary({ initialCategories: ATLAS, onCategoriesChange: vi.fn() });
    await countsSettled();
    // A view on its own is where the reader chose to stand, not a filter.
    expect(filterBar().queryByRole('button', { name: 'Clear filters' })).toBeNull();
    fireEvent.change(filterBar().getByRole('searchbox', { name: 'Search studies' }), { target: { value: 'macaque' } });
    fireEvent.click(filterBar().getByRole('button', { name: 'Clear filters' }));
    expect(filterBar().getByRole('searchbox', { name: 'Search studies' })).toHaveValue('');
    // The view is still the one category, in the button and in the URL.
    expect(screen.getByRole('button', { name: 'Primate atlas' })).toHaveAttribute('aria-haspopup', 'dialog');
    expect(props.onCategoriesChange).not.toHaveBeenCalled();
    expect(filterBar().getByText('Cleared filters')).toBeTruthy();
    unseed();
  });

  it('offers a chip of several values back when its × drops them all', async () => {
    const unseed = seedQueryManifest();
    renderLibrary();
    await countsSettled();
    const menu = openFacet('Region');
    fireEvent.click(menu.getByRole('button', { name: /^Arcuate nucleus/ }));
    fireEvent.click(menu.getByRole('button', { name: /^Whole hypothalamus/ }));
    closeMenus();
    fireEvent.click(filterBar().getByRole('button', { name: 'Remove Region filter' }));
    expect(filterBar().queryByRole('button', { name: /^Region, / })).toBeNull();
    expect(filterBar().getByText('Removed Region filter')).toBeTruthy();
    fireEvent.click(filterBar().getByRole('button', { name: 'Undo' }));
    expect(filterBar().getByRole('button', { name: 'Region, 2 selected' })).toBeTruthy();

    // One value is one press to put back: no offer for that.
    fireEvent.click(filterBar().getByRole('button', { name: 'Region, 2 selected' }));
    fireEvent.click(filterBar().getByRole('button', { name: /^Whole hypothalamus/ }));
    closeMenus();
    fireEvent.click(filterBar().getByRole('button', { name: 'Remove Region filter' }));
    expect(filterBar().queryByText('Removed Region filter')).toBeNull();
    unseed();
  });

  it('announces the count, names its controls for studies, and has no view search for nine views', async () => {
    const unseed = seedQueryManifest();
    renderLibrary();
    await countsSettled();
    expect(document.querySelector('.library-count')).toHaveAttribute('aria-live', 'polite');
    expect(filterBar().getByRole('searchbox', { name: 'Search studies' })).toBeTruthy();
    // The sort chip uses the table's own column words.
    expect(filterBar().getByRole('button', { name: 'Sorted by Category' })).toBeTruthy();
    fireEvent.click(filterBar().getByRole('button', { name: 'Sorted by Category' }));
    expect(filterBar().getAllByRole('radio').map((r) => r.textContent)).toEqual([
      'Category', 'Sig. genes (most first)', 'N (most first)', 'Tracks (most first)', 'Study (A–Z)',
    ]);
    closeMenus();
    fireEvent.click(screen.getByRole('button', { name: 'All studies' }));
    expect(filterBar().getByRole('dialog', { name: 'Views' })).toBeTruthy();
    expect(filterBar().queryByRole('searchbox', { name: 'Search views' })).toBeNull();
    unseed();
  });

  it('remembers the layout beyond the tab, and names the pane the list scrolls in', async () => {
    const unseed = seedQueryManifest();
    renderLibrary({ initialCategories: ATLAS });
    await countsSettled();
    expect(document.querySelector('.library-results')).toHaveAttribute('data-view-scroller');
    const layout = within(screen.getByRole('group', { name: 'Result layout' }));
    fireEvent.click(layout.getByRole('button', { name: /^cards$/i }));
    expect(window.localStorage.getItem('hx-library-layout')).toBe('cards');
    fireEvent.click(layout.getByRole('button', { name: /^table$/i }));
    expect(window.localStorage.getItem('hx-library-layout')).toBe('table');
    unseed();
  });
});

describe('DatasetLibrary — what a study record remembers', () => {
  it('keeps the tab across Previous / Next and starts a record opened from the list on its overview', async () => {
    const unseed = seedQueryManifest();
    renderLibrary({ initialSelectedId: 'macaque_snrna', initialCategories: ATLAS_AND_DIET });
    const tab = (name: string) => within(screen.getByRole('article')).getByRole('tab', { name });
    await screen.findByRole('article', { name: /Macaque hypothalamus/i });
    fireEvent.click(tab('Verification'));
    fireEvent.click(within(screen.getByRole('article')).getByRole('button', { name: 'Next study' }));
    expect(screen.queryByRole('article', { name: /Macaque hypothalamus/i })).toBeNull();
    // A reader comparing verification across studies stays on Verification...
    expect(tab('Verification')).toHaveAttribute('aria-selected', 'true');
    // ...and the step swaps at once: only a tab change fades its section in.
    expect(within(screen.getByRole('article')).getByRole('tabpanel')).not.toHaveClass('motion-fade');
    fireEvent.click(tab('Overview'));
    expect(within(screen.getByRole('article')).getByRole('tabpanel')).toHaveClass('motion-fade');
    fireEvent.click(tab('Verification'));

    // Back to the list, then a study opened from it: the overview.
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Breadcrumb' })).getByRole('button', { name: 'Dataset library' }));
    fireEvent.click(screen.getAllByText('Macaque hypothalamus (snRNA-seq)')[0].closest('button') as HTMLElement);
    expect(tab('Overview')).toHaveAttribute('aria-selected', 'true');
    unseed();
  });

  it('finds the record on its tab and its volcano asked for after leaving and coming back', async () => {
    const unseed = seedQueryManifest();
    const first = render(<DatasetLibrary onHome={vi.fn()} onOpenInExplorer={vi.fn()} onCompareSet={vi.fn()}
      initialSelectedId="mouse_hypo_hfd_gse220533" initialCategories={DIET} />);
    const record = await screen.findByRole('article');
    fireEvent.click(within(within(record).getByRole('region', { name: 'Volcano plot' })).getByRole('button', { name: 'Show volcano plot' }));
    fireEvent.click(within(record).getByRole('tab', { name: 'Verification' }));
    // Opening the study in the explorer unmounts the library; Back mounts it again.
    first.unmount();
    renderLibrary({ initialSelectedId: 'mouse_hypo_hfd_gse220533', initialCategories: DIET });
    const again = await screen.findByRole('article');
    expect(within(again).getByRole('tab', { name: 'Verification' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(within(again).getByRole('tab', { name: 'Overview' }));
    // Asked for once in this tab: the plot loads without being asked again.
    expect(within(again).queryByRole('button', { name: 'Show volcano plot' })).toBeNull();
    expect(within(again).getByRole('button', { name: 'Hide volcano' })).toBeTruthy();
    unseed();
  });

  it('starts a different record on its overview, whatever tab the last one was left on', async () => {
    const unseed = seedQueryManifest();
    window.sessionStorage.setItem('hx-library-state', JSON.stringify({ record: { id: 'macaque_snrna', tab: 'verification' } }));
    renderLibrary({ initialSelectedId: 'mouse_hypo_hfd_gse220533', initialCategories: DIET });
    const record = await screen.findByRole('article');
    expect(within(record).getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
    // Nothing was asked for in this tab, so nothing downloads.
    expect(within(record).getByRole('button', { name: 'Show volcano plot' })).toBeTruthy();
    unseed();
  });
});

describe('DatasetLibrary — the CSV while the list is catching up', () => {
  // Regression. The CSV was written from the list on screen, which is drawn a
  // beat behind the controls, and the button stayed live during that beat: a
  // press right after a filter or sort changed downloaded the PREVIOUS studies
  // or order under the new selection.
  const results = () => document.querySelector('.library-results') as HTMLElement;
  /** Study ids in the order the list draws them. */
  const listedIds = () => [...results().querySelectorAll('[data-study-id]')].map((el) => el.getAttribute('data-study-id') ?? '');
  /** Study ids in the order the last downloaded file lists them. */
  const exportedIds = () => {
    const [, href] = downloadFile.mock.calls.at(-1) as [string, string];
    return csvDownloadTable(href).slice(1).map((row) => row[0]);
  };
  const search = (q: string) => fireEvent.change(
    filterBar().getByRole('searchbox', { name: 'Search studies' }), { target: { value: q } },
  );
  const download = () => document.querySelector('.library-export') as HTMLButtonElement;
  // A new element each time, so that rendering it again draws the library again.
  const library = () => <DatasetLibrary onHome={vi.fn()} onOpenInExplorer={vi.fn()} onCompareSet={vi.fn()} initialCategories={ATLAS_AND_DIET} />;

  it('writes the studies and the order the controls show, never the list they replaced', async () => {
    const unseed = seedQueryManifest();
    const view = render(library());
    await countsSettled();
    const before = listedIds();
    expect(before.length).toBeGreaterThan(2);

    // A slow device: the search and the sort have changed, the rows have not.
    deferral.held = true;
    search('mouse');
    fireEvent.click(filterBar().getByRole('button', { name: 'Sorted by Category' }));
    fireEvent.click(filterBar().getByRole('radio', { name: 'N (most first)' }));
    expect(results()).toHaveAttribute('data-stale');
    expect(listedIds()).toEqual(before);

    // Awaited, so that the button's own "Downloaded" lands inside the act.
    await act(async () => { fireEvent.click(download()); });
    expect(downloadFile).toHaveBeenCalledTimes(1);
    const file = exportedIds();
    // Not the list still on screen: fewer studies, in another order.
    expect(file).not.toEqual(before);
    expect(file.length).toBeGreaterThan(1);
    expect(file.length).toBeLessThan(before.length);
    expect(file).not.toEqual(before.filter((id) => file.includes(id)));

    // The rows catch up, and they are the file: same studies, same order.
    deferral.held = false;
    view.rerender(library());
    expect(results()).not.toHaveAttribute('data-stale');
    expect(listedIds()).toEqual(file);
    unseed();
  });

  it('writes no file for a view the controls have emptied while the old rows are still drawn', async () => {
    const unseed = seedQueryManifest();
    const view = render(library());
    await countsSettled();
    const before = listedIds();

    deferral.held = true;
    search('no study carries these words');
    expect(listedIds()).toEqual(before);
    // The button still counts the old rows, so it is live; the press is not.
    expect(download()).toBeEnabled();
    fireEvent.click(download());
    expect(downloadFile).not.toHaveBeenCalled();

    deferral.held = false;
    view.rerender(library());
    expect(listedIds()).toEqual([]);
    expect(download()).toBeDisabled();
    expect(download()).toHaveAttribute('title', 'No studies in this view to download');
    unseed();
  });
});

describe('loadDatasetCatalog', () => {
  it.each(['previous-corpus', '', undefined])('withholds old sample counts when the corpus identity is %s', async (buildId) => {
    const unseed = seedQueryManifest();
    const manifest = (window as unknown as Record<string, { buildId?: string }>).HX_QUERY_TRACKS;
    manifest.buildId = buildId;
    const catalog = await loadDatasetCatalog();
    expect(catalog.state).toBe('registry-only');
    expect(catalog.cards.length).toBe(listDatasets().length);
    expect(catalog.cards.every((card) => card.nBaseline === null && card.nCase === null && card.nGenes === null)).toBe(true);
    // Quality badges still come from this app's current evidence ledger.
    expect(catalog.cards.every((card) => card.validation.datasetId === card.dataset.id)).toBe(true);
    unseed();
  });

  it('returns a card per registered dataset and reports which state it is in', async () => {
    const unseed = seedQueryManifest();
    const complete = await loadDatasetCatalog();
    expect(complete.state).toBe('complete');
    expect(complete.cards.length).toBe(listDatasets().length);
    // Real per-dataset numbers, not one seeded constant: the HFD study is 7 v 8.
    const hfd = complete.cards.find((c) => c.dataset.id === 'mouse_hypo_hfd_gse220533');
    expect([hfd?.nBaseline, hfd?.nCase]).toEqual([7, 8]);
    expect(complete.cards.filter((c) => c.nBaseline === 3).length).toBeGreaterThan(0);
    unseed();
    _resetBundleCache();

    const restore = failEveryBundleLoad();
    const bare = await loadDatasetCatalog();
    restore();
    expect(bare.state).toBe('registry-only');
    expect(bare.cards.length).toBe(listDatasets().length);
    // Unmeasured is null, never a plausible-looking default.
    expect(bare.cards.every((c) => c.nBaseline === null && c.trackCount === null)).toBe(true);
    // The registry half survives either way.
    expect(bare.cards.every((c) => c.baselineGroup && c.caseGroup)).toBe(true);
  });
});
