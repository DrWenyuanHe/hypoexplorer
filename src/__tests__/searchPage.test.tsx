import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';

import { SearchPage, matchingStudies, nearestSymbols } from '../search/SearchPage';
import { resetSearchSummaries } from '../search/searchSummaries';
import { enabledCellSources } from '../search/singlecell/sources';
import { getDataset, listDatasets } from '../data/datasets';
import { getActiveContrast } from '../data/contrasts';
import { geneRow, pathwayRow } from '../data/crossDatasetRows';
import type { GeneHit, PathwayHit, SearchFilter, SearchResults, SearchVocabulary } from '../search/searchTypes';
import type { CrossDatasetGeneReport, CrossDatasetPathwayReport, Dataset } from '../types';

// ── Fixtures ────────────────────────────────────────────────────────────────

const VOCAB: SearchVocabulary = { genes: [], pathways: [] };
const MACAQUE = getDataset('macaque_snrna') as Dataset;
const MOUSE = getDataset('mouse_hypo_hfd_gse220533') as Dataset;

const gene = (symbol: string, name: string, match: GeneHit['match'], matchedText = '', datasets: number | null = 12): GeneHit => ({
  entry: { symbol, name, otherNames: [], aliases: [], datasets }, match, matchedText, score: 1,
});
const pathway = (id: string, title: string): PathwayHit => ({ id, db: 'GO_BP', dbLabel: 'GO:BP', title, score: 1 });

const OXT = gene('OXT', 'oxytocin/neurophysin I prepropeptide', 'name', 'oxytocin');
const OXTR = gene('OXTR', 'oxytocin receptor', 'name-prefix', 'oxytocin receptor', 30);
const SECRETION = pathway('GOBP_OXYTOCIN_SECRETION', 'Oxytocin secretion');
const SIGNALING = pathway('KEGG_OXYTOCIN_SIGNALING_PATHWAY', 'Oxytocin signaling pathway');
const TWELVE = Array.from({ length: 12 }, (_, i) => gene(`G${i}`, `gene ${i}`, 'name-word'));
const HUNDRED = Array.from({ length: 100 }, (_, i) => gene(`H${i}`, `gene ${i}`, 'name-word'));

const FIXTURES: Record<string, SearchResults> = {
  oxytocin: { query: 'oxytocin', genes: [OXT, OXTR], pathways: [SECRETION, SIGNALING], best: { kind: 'gene', hit: OXT } },
  GOBP_OXYTOCIN_SECRETION: { query: 'GOBP_OXYTOCIN_SECRETION', genes: [], pathways: [SECRETION], best: { kind: 'pathway', hit: SECRETION } },
  // A direct match with eleven more genes behind it.
  G0: { query: 'G0', genes: TWELVE, pathways: [], best: { kind: 'gene', hit: TWELVE[0] } },
  // No decisive match.
  many: { query: 'many', genes: TWELVE, pathways: [SECRETION], best: null },
  // A direct match at the head of a list cut off at the 100-gene limit.
  H0: { query: 'H0', genes: HUNDRED, pathways: [], best: { kind: 'gene', hit: HUNDRED[0] } },
};

function geneReport(): CrossDatasetGeneReport {
  const t = (trackId: string, label: string, logFC: number, pval: number, fdr: number, lowPower = false) =>
    geneRow({ trackId, label, type: '', logFC, pval, fdr, se: 0.2, lowPower });
  return {
    gene: 'OXT', total: 4, loaded: 4,
    groups: [
      { dataset: MACAQUE, contrast: getActiveContrast(MACAQUE), tracks: [t('PVN', 'PVN neurons', 1.8, 1e-6, 2e-4, true), t('ARC', 'ARC neurons', 0.1, 0.4, 0.8)] },
      { dataset: MOUSE, contrast: getActiveContrast(MOUSE), tracks: [t('whole', 'Whole hypothalamus', -0.3, 0.2, 0.6)] },
    ],
  };
}

function pathwayReport(): CrossDatasetPathwayReport {
  const t = (trackId: string, NES: number, padj: number) =>
    pathwayRow({ trackId, label: trackId, type: '', NES, padj, pval: padj / 10, size: 40, db: 'GO_BP' });
  return {
    pathway: 'GOBP_OXYTOCIN_SECRETION', total: 3, loaded: 3,
    groups: [{ dataset: MACAQUE, contrast: getActiveContrast(MACAQUE), tracks: [t('PVN', -2.1, 0.01), t('SON', 1.9, 0.03), t('ARC', 0.4, 0.7)] }],
  };
}

// ── Mocks ───────────────────────────────────────────────────────────────────

const mocks = vi.hoisted(() => ({
  useSearchVocabulary: vi.fn(),
  loadSearchVocabulary: vi.fn(),
  searchAll: vi.fn(),
  queryGeneViaIndex: vi.fn(),
  queryPathwayViaIndex: vi.fn(),
  queryGeneAcrossDatasets: vi.fn(),
  queryPathwayAcrossDatasets: vi.fn(),
}));

vi.mock('../search/useSearchVocabulary', () => ({ useSearchVocabulary: mocks.useSearchVocabulary }));
vi.mock('../search/searchVocabulary', () => ({
  searchAll: mocks.searchAll,
  geneMatchLabel: (hit: GeneHit) => (hit.match === 'name' ? 'Gene name' : 'Name starts with'),
  describePathway: (id: string) => ({ db: 'GO_BP', dbLabel: 'GO:BP', title: id }),
  loadSearchVocabulary: mocks.loadSearchVocabulary,
}));
// The summaries are the real module over a mocked index: these tests prove
// what the gene and pathway rows render from index rows, and that the
// page never takes the per-track download path.
vi.mock('../data/crossDataset', async (original) => ({
  ...await original<typeof import('../data/crossDataset')>(),
  queryGeneViaIndex: mocks.queryGeneViaIndex,
  queryPathwayViaIndex: mocks.queryPathwayViaIndex,
  queryGeneAcrossDatasets: mocks.queryGeneAcrossDatasets,
  queryPathwayAcrossDatasets: mocks.queryPathwayAcrossDatasets,
}));

beforeEach(() => {
  resetSearchSummaries();
  for (const m of Object.values(mocks)) m.mockReset();
  // Each test is a page of its own: nothing it opened is kept for the next one.
  window.history.replaceState(null, '');
  mocks.useSearchVocabulary.mockReturnValue(VOCAB);
  mocks.loadSearchVocabulary.mockResolvedValue(VOCAB);
  mocks.searchAll.mockImplementation((_v: SearchVocabulary, query: string): SearchResults =>
    FIXTURES[query] ?? { query, genes: [], pathways: [], best: null });
  mocks.queryGeneViaIndex.mockResolvedValue(geneReport());
  mocks.queryPathwayViaIndex.mockResolvedValue(pathwayReport());
});

function renderPage(query: string, filter: SearchFilter = 'all') {
  const props = {
    onSearch: vi.fn(), onFilterChange: vi.fn(), onHome: vi.fn(),
    onOpenGene: vi.fn(), onOpenPathway: vi.fn(),
  };
  const view = render(<SearchPage query={query} filter={filter} {...props} />);
  return { ...props, view };
}

/** The section holding the direct gene match; its heading is exactly "Gene". */
const matchList = () => screen.queryByRole('region', { name: 'Gene' });
/** The section holding the direct pathway match; its heading is exactly "Pathway". */
const pathwayMatch = () => screen.queryByRole('region', { name: 'Pathway' });
const rowsOf = (region: HTMLElement) => within(region).getAllByRole('listitem').map((li) => li.querySelector('button') as HTMLButtonElement);
const summaryOf = (row: HTMLElement) => row.querySelector('.search-row-summary') as HTMLElement;

// ── Tests ───────────────────────────────────────────────────────────────────

describe('SearchPage', () => {
  it('introduces the search and offers examples when there is no query', () => {
    const { onSearch } = renderPage('');
    expect(screen.getByRole('heading', { level: 1, name: 'Search genes and pathways' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'oxytocin' }));
    expect(onSearch).toHaveBeenCalledWith('oxytocin', 'all');
    expect(screen.queryByRole('tablist')).toBeNull();
  });

  it('waits quietly for the vocabulary', () => {
    mocks.useSearchVocabulary.mockReturnValue(null);
    renderPage('oxytocin');
    expect(screen.getByRole('status').textContent).toMatch(/Loading gene and pathway names/);
    expect(screen.queryByRole('tablist')).toBeNull();
  });

  it('breaks results down with counted tabs, bound to the filter', () => {
    const { onFilterChange } = renderPage('oxytocin');
    const tablist = screen.getByRole('tablist', { name: 'Result types' });
    const tabs = within(tablist).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['All 4', 'Genes 2', 'Pathways 2']);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(tabs[2]);
    expect(onFilterChange).toHaveBeenLastCalledWith('pathway');
    fireEvent.keyDown(tabs[0], { key: 'ArrowRight' });
    expect(onFilterChange).toHaveBeenLastCalledWith('gene');
  });

  it('leads with the gene a name search snapped to, as one row that opens its gene page', async () => {
    const { onOpenGene, onSearch } = renderPage('oxytocin');
    expect(document.querySelector('[data-portal]')).toBeNull();
    expect(document.querySelector('[data-section], [data-slot]')).toBeNull();

    const match = matchList() as HTMLElement;
    expect(match).toHaveClass('search-list--match');
    expect(within(match).getByRole('heading', { level: 2 }).textContent).toBe('Gene');
    const rows = rowsOf(match);
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row).toHaveClass('search-row', 'search-row--featured');
    expect(row.querySelector('.search-row-sym')?.textContent).toBe('OXT');
    expect(row.querySelector('.search-row-meta')?.textContent).toBe('Open gene page →');

    // How it changes, from the index: the tally, then the strongest change.
    await waitFor(() => expect(summaryOf(row)).toHaveAttribute('data-summary', 'done'));
    expect(summaryOf(row).textContent).toMatch(/Significant in 1 of 2 studies · 1 track up · 0 down/);
    const strongest = row.querySelector('.search-row-strongest') as HTMLElement;
    expect(strongest.textContent).toContain('Strongest');
    expect(strongest.textContent).toContain(`${MACAQUE.name} · PVN neurons`);
    expect(strongest.textContent).toMatch(/PVN neurons · Obese vs Normal log₂FC \+1\.80 FDR 2\.0e-4$/);
    expect(row.textContent).not.toMatch(/[▲▼]|Name starts with|Gene name/);
    expect(mocks.queryGeneViaIndex).toHaveBeenCalledWith('OXT', expect.any(Array));
    expect(mocks.queryGeneAcrossDatasets).not.toHaveBeenCalled();

    fireEvent.click(row);
    expect(onOpenGene).toHaveBeenCalledWith('OXT');
    expect(onSearch).not.toHaveBeenCalled();
  });

  it('follows the direct match with the other genes the query matched', async () => {
    const { onOpenGene, onSearch } = renderPage('oxytocin');
    expect(screen.queryByRole('region', { name: /^Genes \d/ })).toBeNull();
    const also = screen.getByRole('region', { name: 'Also matching 1' });
    expect(also.compareDocumentPosition(matchList() as HTMLElement) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();

    const rows = rowsOf(also);
    expect(rows).toHaveLength(1);
    expect(rows[0]).not.toHaveClass('search-row--featured');
    expect(rows[0].querySelector('.search-row-sym')?.textContent).toBe('OXTR');
    // The names file's count can be out of date: no number stands in for the summary while it loads.
    expect(rows[0].textContent).not.toMatch(/\d+ stud/);
    // The summary's box is there, at its settled height's class, before the summary lands.
    expect(summaryOf(rows[0])).toHaveAttribute('data-summary', 'loading');
    const box = summaryOf(rows[0]);

    await waitFor(() => expect(summaryOf(rows[0])).toHaveAttribute('data-summary', 'done'));
    // The same box, filled in place: nothing was remounted under the row.
    expect(summaryOf(rows[0])).toBe(box);
    expect(box.querySelector('.search-row-settled')).toHaveClass('motion-fade');
    expect(summaryOf(rows[0]).textContent).toMatch(/Significant in 1 of 2 studies · 1 track up · 0 down/);
    expect(rows[0].querySelector('.search-row-strongest')?.textContent).toMatch(/PVN neurons · Obese vs Normal log₂FC \+1\.80 FDR /);
    expect(rows[0].textContent).not.toMatch(/[▲▼]|Name starts with/);
    expect(mocks.queryGeneViaIndex).toHaveBeenCalledWith('OXTR', expect.any(Array));
    expect(mocks.queryGeneAcrossDatasets).not.toHaveBeenCalled();

    fireEvent.click(rows[0]);
    expect(onOpenGene).toHaveBeenCalledWith('OXTR');
    expect(onSearch).not.toHaveBeenCalled();
  });

  it('caps the other genes under All, opens the rest in place, and lists them all on the Genes breakdown', () => {
    const all = renderPage('G0');
    expect(rowsOf(matchList() as HTMLElement).map((r) => r.querySelector('.search-row-sym')?.textContent)).toEqual(['G0']);
    const also = screen.getByRole('region', { name: 'Also matching 11' });
    const symbols = () => rowsOf(also).map((r) => r.querySelector('.search-row-sym')?.textContent);
    expect(symbols()).toEqual(['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G8']);
    fireEvent.click(within(also).getByRole('button', { name: 'Show all 12 genes' }));
    // The rest opens under the rows already read: no tab switch, so the reader keeps their place.
    expect(all.onFilterChange).not.toHaveBeenCalled();
    expect(symbols()).toEqual(['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G8', 'G9', 'G10', 'G11']);
    const added = also.querySelector('.search-list-more') as HTMLElement;
    expect(added).toHaveClass('motion-fade');
    expect(rowsOf(added).map((r) => r.querySelector('.search-row-sym')?.textContent)).toEqual(['G9', 'G10', 'G11']);
    // The pressed button is gone; the first row it revealed has the focus, not the page.
    expect(within(also).queryByRole('button', { name: /^Show all/ })).toBeNull();
    expect(rowsOf(added)[0]).toHaveFocus();
    all.view.unmount();

    renderPage('G0', 'gene');
    expect(matchList()).toBeTruthy();
    const listed = screen.getByRole('region', { name: 'Also matching 11' });
    expect(within(listed).getAllByRole('listitem')).toHaveLength(11);
    expect(listed.querySelector('.search-more')).toBeNull();
    expect(screen.queryByRole('region', { name: /^Pathways/ })).toBeNull();
  });

  it('marks the other genes as capped when the result list hit its limit', () => {
    renderPage('H0', 'gene');
    expect(matchList()).toBeTruthy();
    const list = screen.getByRole('region', { name: 'Also matching 100+' });
    // The list says where it stops: it holds the best matches, not all of them.
    expect(list.lastElementChild?.textContent).toBe('Only the top 100 genes are listed. A longer search term narrows them.');
  });

  it('never promises all of a capped list: the button names the number it shows, and the end of the list says so', () => {
    renderPage('H0');
    const list = screen.getByRole('region', { name: 'Also matching 100+' });
    expect(within(list).queryByText(/^Only the top 100/)).toBeNull();
    fireEvent.click(within(list).getByRole('button', { name: 'Show the top 100 genes' }));
    expect(within(list).getAllByRole('listitem')).toHaveLength(99);
    expect(list.lastElementChild?.textContent).toMatch(/^Only the top 100 genes are listed\./);
  });

  it('finds an opened list open again on Back, and only for its own query', () => {
    const opened = renderPage('many');
    fireEvent.click(screen.getByRole('button', { name: 'Show all 12 genes' }));
    opened.view.unmount();
    // The same history entry, as Back lands on it: every row is there on the first frame, and the focus is left alone.
    const back = renderPage('many');
    expect(within(screen.getByRole('region', { name: 'Genes 12' })).getAllByRole('listitem')).toHaveLength(12);
    expect(document.body).toHaveFocus();
    back.view.unmount();
    renderPage('G0');
    expect(screen.getByRole('button', { name: 'Show all 12 genes' })).toBeTruthy();
  });

  it('keeps the rest of the history entry\'s state when it remembers an opened list', () => {
    window.history.replaceState({ hxScrollEntry: 7 }, '');
    renderPage('many');
    fireEvent.click(screen.getByRole('button', { name: 'Show all 12 genes' }));
    expect(window.history.state).toMatchObject({ hxScrollEntry: 7, hxOpened: { page: 'search:many', opened: { genes: true } } });
  });

  it('lists the genes without a lead row when no gene is a direct match, capped under All', () => {
    const { onFilterChange } = renderPage('many');
    expect(matchList()).toBeNull();
    expect(screen.queryByRole('region', { name: /^Also matching/ })).toBeNull();
    expect(screen.getByText(/Pick a gene or pathway below/)).toBeTruthy();
    const genes = screen.getByRole('region', { name: 'Genes 12' });
    const rows = rowsOf(genes);
    expect(rows).toHaveLength(8);
    for (const row of rows) expect(row).not.toHaveClass('search-row--featured');
    fireEvent.click(within(genes).getByRole('button', { name: 'Show all 12 genes' }));
    expect(onFilterChange).not.toHaveBeenCalled();
    expect(rowsOf(genes)).toHaveLength(12);
  });

  it('says when a matching gene does not change, is not measured, or cannot be summarized', async () => {
    mocks.searchAll.mockReturnValue({
      query: 'ox',
      genes: [
        gene('OXTR', 'oxytocin receptor', 'name-word'),
        // Its study count is unknown, which says nothing of whether a study measures it.
        gene('OXTX', '', 'symbol-prefix', 'OX', null),
        gene('OXTY', 'flat everywhere', 'name-word'),
        gene('OXTZ', 'no index', 'name-word'),
      ],
      pathways: [], best: null,
    });
    // No track below p 0.05, so neither tier: the row says where it came closest, by p.
    const flat = geneReport();
    flat.groups = flat.groups.map((g) => ({
      ...g,
      tracks: g.tracks.map((t) => geneRow({ ...t, pval: t.trackId === 'whole' ? 0.08 : 0.3, fdr: 0.9 })),
    }));
    mocks.queryGeneViaIndex.mockImplementation((symbol: string) => Promise.resolve(
      symbol === 'OXTR' ? {
        gene: 'OXTR', total: 1, loaded: 1,
        groups: [{ dataset: MOUSE, contrast: getActiveContrast(MOUSE), tracks: [geneRow({ trackId: 'whole', label: 'Whole', type: '', logFC: 0.2, pval: 0.3, fdr: 0.4, se: 0.2, lowPower: false })] }],
      } : symbol === 'OXTY' ? flat : symbol === 'OXTX' ? { gene: 'OXTX', total: 0, loaded: 0, groups: [] } : null,
    ));
    renderPage('ox');
    const rows = rowsOf(screen.getByRole('region', { name: 'Genes 4' }));
    expect(await within(rows[0]).findByText(/Not significant in its 1 study/)).toBeTruthy();
    expect(rows[0].textContent).toContain('(lowest p 0.300, FDR 0.400)');
    // Only its loaded summary says that no study measures it.
    expect(summaryOf(rows[1])).toHaveAttribute('data-summary', 'done');
    expect(rows[1].textContent).toContain('Not measured in any study.');
    expect(await within(rows[2]).findByText(/Not significant in any of 2 studies/)).toBeTruthy();
    expect(rows[2].textContent).toContain('(lowest p 0.080, FDR 0.900)');
    expect(await within(rows[3]).findByText('Could not load the cross-study summary.')).toBeTruthy();
    // The retry sits beside the row, not inside it: the row is itself a button.
    expect(screen.getByRole('button', { name: 'Try again to load the OXTZ summary' })).toBeTruthy();
    expect(mocks.queryGeneViaIndex.mock.calls.map((c) => c[0]).sort()).toEqual(['OXTR', 'OXTX', 'OXTY', 'OXTZ']);
    expect(mocks.queryGeneAcrossDatasets).not.toHaveBeenCalled();
  });

  it('names the lowest p in the p < 0.05 listing and the lowest FDR in the FDR listing, even on different tracks', async () => {
    const split = geneReport();
    split.groups = split.groups.map((g) => ({
      ...g,
      // ARC has the lowest p, whole hypothalamus the lowest q; neither reaches a tier.
      tracks: g.tracks.map((t) => geneRow({ ...t, ...(t.trackId === 'ARC' ? { pval: 0.06, fdr: 0.9 } : t.trackId === 'whole' ? { pval: 0.2, fdr: 0.5 } : { pval: 0.4, fdr: 0.95 }) })),
    }));
    mocks.queryGeneViaIndex.mockResolvedValue(split);
    renderPage('oxytocin');
    const [row] = rowsOf(matchList() as HTMLElement);
    await waitFor(() => expect(summaryOf(row)).toHaveAttribute('data-summary', 'done'));
    expect(summaryOf(row).textContent).toContain('(lowest p 0.060, FDR 0.900)');
    fireEvent.click(screen.getByRole('button', { name: 'FDR < 0.05' }));
    await waitFor(() => expect(summaryOf(row).textContent).toContain('(lowest FDR 0.500)'));
  });

  it('shows a gene that reaches p < 0.05 but not FDR as nominal, never as significant', async () => {
    const nominal = geneReport();
    nominal.groups = nominal.groups.map((g) => ({
      ...g,
      tracks: g.tracks.map((t) => geneRow({ ...t, fdr: 0.3, pval: t.trackId === 'whole' ? 0.004 : t.trackId === 'PVN' ? 0.02 : 0.4 })),
    }));
    mocks.queryGeneViaIndex.mockResolvedValue(nominal);
    renderPage('oxytocin');
    const [row] = rowsOf(matchList() as HTMLElement);
    await waitFor(() => expect(summaryOf(row)).toHaveAttribute('data-summary', 'done'));
    expect(summaryOf(row).textContent).toMatch(
      /Not significant after FDR in any of 2 studies · p < 0\.05 in 2 tracks of 2 studies \(1 up · 1 down, uncorrected\)/,
    );
    expect(summaryOf(row).textContent).not.toMatch(/Significant in/);
    // Closest by p, uncoloured: whole hypothalamus at p 0.004 leads PVN at 0.02.
    const closest = row.querySelector('.search-row-strongest') as HTMLElement;
    expect(closest.textContent).toMatch(/^Closest.*Whole hypothalamus · HFD vs Chow log₂FC -0\.30 p 0\.004 FDR 0\.300$/);
  });

  it('counts the nominal tracks beside the FDR result without adding them to it', async () => {
    const mixed = geneReport();
    mixed.groups = mixed.groups.map((g) => ({
      ...g, tracks: g.tracks.map((t) => (t.trackId === 'whole' ? geneRow({ ...t, pval: 0.01, fdr: 0.2 }) : t)),
    }));
    mocks.queryGeneViaIndex.mockResolvedValue(mixed);
    renderPage('oxytocin');
    const [row] = rowsOf(matchList() as HTMLElement);
    await waitFor(() => expect(summaryOf(row)).toHaveAttribute('data-summary', 'done'));
    expect(summaryOf(row).textContent).toMatch(/Significant in 1 of 2 studies · 1 track up · 0 down · 1 more track at p < 0\.05 only/);
    expect(row.querySelector('.search-row-strongest')?.textContent).toMatch(/^Strongest.*PVN neurons · Obese vs Normal log₂FC \+1\.80 FDR 2\.0e-4$/);
  });

  it('names no comparison for a strongest track whose study has none it can resolve', async () => {
    const report = geneReport();
    report.groups = report.groups.map((g) => ({ ...g, contrast: null }));
    mocks.queryGeneViaIndex.mockResolvedValue(report);
    renderPage('oxytocin');
    const [row] = rowsOf(matchList() as HTMLElement);
    await waitFor(() => expect(summaryOf(row)).toHaveAttribute('data-summary', 'done'));
    expect(row.querySelector('.search-row-strongest')?.textContent).toMatch(/· PVN neurons log₂FC \+1\.80 FDR 2\.0e-4$/);
  });

  it('keeps keyboard focus at the row when its Try again takes itself away', async () => {
    mocks.queryGeneViaIndex.mockResolvedValue(null);
    renderPage('oxytocin', 'gene');
    const list = matchList() as HTMLElement;
    const retry = await within(list).findByRole('button', { name: 'Try again to load the OXT summary' });
    mocks.queryGeneViaIndex.mockResolvedValue(geneReport());
    retry.focus();
    fireEvent.click(retry);
    await waitFor(() => expect(summaryOf(rowsOf(list)[0])).toHaveAttribute('data-summary', 'done'));
    expect(within(list).getByRole('listitem')).toHaveFocus();
  });

  it('opens the pathway page from a pathway row, summarized like a gene row', async () => {
    const { onSearch, onOpenGene, onOpenPathway } = renderPage('oxytocin');
    const pathways = screen.getByRole('region', { name: 'Pathways 2' });
    const rows = rowsOf(pathways);
    expect(rows.map((r) => r.querySelector('.search-row-id')?.textContent)).toEqual(['GOBP_OXYTOCIN_SECRETION', 'KEGG_OXYTOCIN_SIGNALING_PATHWAY']);
    for (const row of rows) expect(row).not.toHaveClass('search-row--featured');
    await waitFor(() => expect(summaryOf(rows[0])).toHaveAttribute('data-summary', 'done'));
    expect(rows[0].querySelector('.search-row-verdict')?.textContent).toMatch(/^Enriched in 1 of 1 studies · 1 track up · 1 down/);
    fireEvent.click(rows[1]);
    expect(onOpenPathway).toHaveBeenLastCalledWith('KEGG_OXYTOCIN_SIGNALING_PATHWAY');
    expect(onSearch).not.toHaveBeenCalled();
    expect(onOpenGene).not.toHaveBeenCalled();
  });

  it('loads the summary of a gene whose study count is unknown, and shows the studies that measure it', async () => {
    mocks.searchAll.mockReturnValue({ query: 'gm10076', genes: [gene('GM10076', '', 'symbol', 'GM10076', null)], pathways: [], best: null });
    renderPage('gm10076');
    const [row] = rowsOf(screen.getByRole('region', { name: 'Genes 1' }));
    expect(row.textContent).not.toContain('Not measured');
    expect(await within(row).findByText(/Significant in/)).toBeTruthy();
    expect(row.textContent).toMatch(/Significant in 1 of 2 studies/);
  });

  it('loads a failed row again by itself when the browser is back online', async () => {
    mocks.queryGeneViaIndex.mockResolvedValue(null);
    renderPage('oxytocin', 'gene');
    const [row] = rowsOf(matchList() as HTMLElement);
    expect(await within(row).findByText('Could not load the cross-study summary.')).toBeTruthy();
    mocks.queryGeneViaIndex.mockResolvedValue(geneReport());
    // The row listens from its effect, which may still be pending when its text is found.
    await act(async () => {});
    fireEvent(window, new Event('online'));
    await waitFor(() => expect(summaryOf(rowsOf(matchList() as HTMLElement)[0])).toHaveAttribute('data-summary', 'done'));
  });

  it('shows only pathways on the Pathways breakdown', () => {
    renderPage('oxytocin', 'pathway');
    expect(matchList()).toBeNull();
    expect(screen.queryByRole('region', { name: /^(Genes|Also matching)/ })).toBeNull();
    expect(screen.getByRole('region', { name: 'Pathways 2' })).toBeTruthy();
  });

  it('leads with a direct pathway match as one featured row that opens its pathway page', async () => {
    const { onOpenPathway, onSearch } = renderPage('GOBP_OXYTOCIN_SECRETION');
    expect(document.querySelector('[data-portal], [data-section]')).toBeNull();
    const [row] = rowsOf(pathwayMatch() as HTMLElement);
    expect(row).toHaveClass('search-row--featured', 'search-row--pathway');
    expect(row.querySelector('.search-row-title')?.textContent).toBe('Oxytocin secretion');
    expect(row.querySelector('.search-row-id')?.textContent).toBe('GOBP_OXYTOCIN_SECRETION');
    expect(row.textContent).toContain('GO:BP');
    expect(row.textContent).toContain('Open pathway page →');
    await waitFor(() => expect(summaryOf(row)).toHaveAttribute('data-summary', 'done'));
    expect(row.querySelector('.search-row-verdict')?.textContent).toBe('Enriched in 1 of 1 studies · 1 track up · 1 down');
    // The strongest track is the lowest q: PVN, down.
    expect(row.querySelector('.search-row-strongest')?.textContent).toMatch(/^Strongest.*PVN · Obese vs Normal NES -2\.10 FDR 0\.010$/);
    expect(mocks.queryPathwayViaIndex).toHaveBeenCalledWith('GOBP_OXYTOCIN_SECRETION', expect.any(Array));
    expect(mocks.queryPathwayAcrossDatasets).not.toHaveBeenCalled();
    fireEvent.click(row);
    expect(onOpenPathway).toHaveBeenCalledWith('GOBP_OXYTOCIN_SECRETION');
    expect(onSearch).not.toHaveBeenCalled();
    // Its only match leads; no "Also matching" list repeats it.
    expect(screen.queryByRole('region', { name: /^(Also matching|Pathways)/ })).toBeNull();
  });

  it('counts the nominal pathway tracks beside the FDR result without adding them to it', async () => {
    const report = pathwayReport();
    const nominal = (trackId: string, NES: number, pval: number) =>
      pathwayRow({ trackId, label: trackId, type: '', NES, padj: 0.2, pval, size: 40, db: 'GO_BP' });
    report.groups[0].tracks.push(nominal('DMH', 1.4, 0.03), nominal('VMH', -1.5, 0.004));
    mocks.queryPathwayViaIndex.mockResolvedValue(report);
    renderPage('GOBP_OXYTOCIN_SECRETION');
    const [row] = rowsOf(pathwayMatch() as HTMLElement);
    await waitFor(() => expect(summaryOf(row)).toHaveAttribute('data-summary', 'done'));
    expect(row.querySelector('.search-row-verdict')?.textContent)
      .toBe('Enriched in 1 of 1 studies · 1 track up · 1 down · 2 more tracks at p < 0.05 only');
    // One toggle, on the results heading row: the FDR listing drops the nominal count.
    fireEvent.click(screen.getByRole('button', { name: 'FDR < 0.05' }));
    await waitFor(() => expect(row.querySelector('.search-row-verdict')?.textContent).toBe('Enriched in 1 of 1 studies · 1 track up · 1 down'));
  });

  it('shows a pathway that reaches p < 0.05 but not FDR as nominal, never as enriched', async () => {
    const report = pathwayReport();
    report.groups[0].tracks = report.groups[0].tracks.map((t) =>
      pathwayRow({ ...t, padj: 0.3, pval: t.trackId === 'SON' ? 0.004 : 0.4 }));
    mocks.queryPathwayViaIndex.mockResolvedValue(report);
    renderPage('GOBP_OXYTOCIN_SECRETION');
    const [row] = rowsOf(pathwayMatch() as HTMLElement);
    await waitFor(() => expect(summaryOf(row)).toHaveAttribute('data-summary', 'done'));
    expect(summaryOf(row).textContent).toMatch(
      /Not enriched after FDR in its 1 study · p < 0\.05 in 1 track of 1 study \(1 up · 0 down, uncorrected\)/,
    );
    expect(row.querySelector('.search-row-strongest')?.textContent).toMatch(/^Closest.*SON · Obese vs Normal NES \+1\.90 p 0\.004 FDR 0\.300$/);
  });

  it('says where a pathway came closest when no track reaches even p < 0.05', async () => {
    const report = pathwayReport();
    report.groups[0].tracks = report.groups[0].tracks.map((t) =>
      pathwayRow({ ...t, padj: 0.8, pval: t.trackId === 'SON' ? 0.06 : 0.5 }));
    mocks.queryPathwayViaIndex.mockResolvedValue(report);
    renderPage('GOBP_OXYTOCIN_SECRETION');
    const [row] = rowsOf(pathwayMatch() as HTMLElement);
    await waitFor(() => expect(summaryOf(row)).toHaveAttribute('data-summary', 'done'));
    expect(summaryOf(row).textContent).toBe('Not enriched in its 1 study (lowest p 0.060, FDR 0.800)');
  });

  it('degrades a pathway row to a sentence when the index is unavailable, never to the full download', async () => {
    mocks.queryPathwayViaIndex.mockResolvedValue(null);
    const { onOpenPathway } = renderPage('GOBP_OXYTOCIN_SECRETION');
    const [row] = rowsOf(pathwayMatch() as HTMLElement);
    expect(await within(row).findByText('Could not load the cross-study summary.')).toBeTruthy();
    // The retry sits beside the row, not inside it: the row is itself a button.
    expect(screen.getByRole('button', { name: 'Try again to load the GOBP_OXYTOCIN_SECRETION summary' })).toBeTruthy();
    expect(mocks.queryPathwayAcrossDatasets).not.toHaveBeenCalled();
    fireEvent.click(row);
    expect(onOpenPathway).toHaveBeenCalledWith('GOBP_OXYTOCIN_SECRETION');
  });

  it('lists only the FDR survivors when the listing is set to FDR, everywhere on the page', async () => {
    const mixed = geneReport();
    mixed.groups = mixed.groups.map((g) => ({
      ...g, tracks: g.tracks.map((t) => (t.trackId === 'whole' ? geneRow({ ...t, pval: 0.01, fdr: 0.2 }) : t)),
    }));
    mocks.queryGeneViaIndex.mockResolvedValue(mixed);
    const report = pathwayReport();
    report.groups[0].tracks.push(pathwayRow({ trackId: 'VMH', label: 'VMH', type: '', NES: -1.5, padj: 0.2, pval: 0.004, size: 40, db: 'GO_BP' }));
    mocks.queryPathwayViaIndex.mockResolvedValue(report);

    renderPage('oxytocin');
    const [row] = rowsOf(matchList() as HTMLElement);
    await waitFor(() => expect(summaryOf(row)).toHaveAttribute('data-summary', 'done'));
    expect(summaryOf(row).textContent).toMatch(/at p < 0\.05 only/);
    // One toggle, on the results heading row.
    fireEvent.click(screen.getByRole('button', { name: 'FDR < 0.05' }));
    await waitFor(() => expect(row.querySelector('.search-row-verdict')?.textContent).toBe('Significant in 1 of 2 studies · 1 track up · 0 down'));
    expect(summaryOf(row).textContent).not.toMatch(/p < 0\.05/);
  });

  it('says so when nothing matches, and offers examples and the way to the dataset library', () => {
    const { onSearch } = renderPage('zzzz');
    expect(screen.getByRole('heading', { level: 1, name: 'No genes or pathways match “zzzz”' })).toBeTruthy();
    expect(screen.queryByRole('tablist')).toBeNull();
    // Nothing near it, and it names no study: one quiet line to the library.
    expect(screen.queryByText('Did you mean')).toBeNull();
    expect(screen.getByRole('link', { name: 'Dataset library' })).toHaveAttribute('href', '#/library');
    fireEvent.click(screen.getByRole('button', { name: 'leptin signaling' }));
    expect(onSearch).toHaveBeenCalledWith('leptin signaling', 'all');
  });

  it('says it could not search when the names did not load, and offers Try again', async () => {
    const missing: SearchVocabulary = { genes: [], pathways: [], missing: ['genes', 'pathways'] };
    mocks.useSearchVocabulary.mockReturnValue(missing);
    renderPage('zzzz');
    expect(screen.getByRole('heading', { level: 1, name: 'Could not search for “zzzz”' })).toBeTruthy();
    expect(screen.queryByText(/No genes or pathways match/)).toBeNull();
    expect(screen.getByRole('alert').textContent).toMatch(/^Could not load the gene list and the pathway list\./);
    mocks.loadSearchVocabulary.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /Try again/ }));
    expect(mocks.loadSearchVocabulary).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByRole('button', { name: /Try again/ })).toBeEnabled());
  });

  it('asks again for names that did not load when a new search is made', () => {
    mocks.useSearchVocabulary.mockReturnValue({ genes: [], pathways: [], missing: ['pathways'] });
    const { view } = renderPage('oxytocin');
    mocks.loadSearchVocabulary.mockClear();
    const props = { onSearch: vi.fn(), onFilterChange: vi.fn(), onHome: vi.fn(), onOpenGene: vi.fn(), onOpenPathway: vi.fn() };
    view.rerender(<SearchPage query="many" filter="all" {...props} />);
    expect(mocks.loadSearchVocabulary).toHaveBeenCalledTimes(1);
  });

  it('gives no pathway count and no "no match" when only the pathway list did not load', () => {
    mocks.useSearchVocabulary.mockReturnValue({ genes: [], pathways: [], missing: ['pathways'] });
    renderPage('G0');
    expect(within(screen.getByRole('tablist')).getAllByRole('tab').map((t) => t.textContent)).toEqual(['All 12+', 'Genes 12', 'Pathways ']);
    // Its heading counts nothing either, as its tab does.
    const pathways = screen.getByRole('region', { name: 'Pathways' });
    expect(pathways.querySelector('.search-list-count')).toBeNull();
    expect(pathways.textContent).not.toContain('No pathway matches');
    expect(within(pathways).getByRole('alert').textContent).toMatch(/^Could not load the pathway list\./);
  });

  it('gives the gene heading no count when the gene list did not load, and a true zero its 0', () => {
    mocks.useSearchVocabulary.mockReturnValue({ genes: [], pathways: [], missing: ['genes'] });
    mocks.searchAll.mockReturnValue({ query: 'insulin secretion', genes: [], pathways: [SECRETION], best: null });
    const refused = renderPage('insulin secretion');
    expect(screen.getByRole('region', { name: 'Genes' }).querySelector('.search-list-count')).toBeNull();
    refused.view.unmount();
    mocks.useSearchVocabulary.mockReturnValue(VOCAB);
    renderPage('insulin secretion');
    const genes = screen.getByRole('region', { name: 'Genes 0' });
    expect(genes).toHaveTextContent('No gene matches this search.');
  });

  it('offers the nearest measured symbols for a mistyped one, and never opens one by itself', () => {
    const entry = (symbol: string, datasets: number | null) => ({ symbol, name: '', otherNames: [], aliases: [], datasets });
    mocks.useSearchVocabulary.mockReturnValue({ genes: [entry('POMC', 40), entry('POMP', 12), entry('PONC', null), entry('AGRP', 30)], pathways: [] });
    const { onOpenGene, onSearch } = renderPage('POMX');
    const offer = (screen.getByText('Did you mean').parentElement as HTMLElement);
    // Within one edit of a four-letter term; whether a study measures PONC is unknown, so it is not offered.
    expect(within(offer).getAllByRole('button').map((b) => b.textContent)).toEqual(['POMC', 'POMP']);
    expect(onOpenGene).not.toHaveBeenCalled();
    expect(onSearch).not.toHaveBeenCalled();
    fireEvent.click(within(offer).getByRole('button', { name: 'POMC' }));
    expect(onOpenGene).toHaveBeenCalledWith('POMC');
  });

  it('links the study a term names instead of leaving a dead end', () => {
    const study = listDatasets().find((d) => d.geo) as Dataset;
    renderPage(String(study.geo).toLowerCase());
    const link = screen.getAllByRole('link').find((a) => a.getAttribute('href') === `#/library/${encodeURIComponent(study.id)}`) as HTMLElement;
    expect(link).toBeTruthy();
    expect(link.textContent).toContain(String(study.geo));
    expect(screen.queryByRole('link', { name: 'Dataset library' })).toBeNull();
  });

  it('keeps the search box mounted and focused when the query changes', () => {
    const { view } = renderPage('oxytocin');
    const box = screen.getByRole('combobox');
    box.focus();
    const props = { onSearch: vi.fn(), onFilterChange: vi.fn(), onHome: vi.fn(), onOpenGene: vi.fn(), onOpenPathway: vi.fn() };
    view.rerender(<SearchPage query="many" filter="all" {...props} />);
    expect(screen.getByRole('combobox')).toBe(box);
    expect(box).toHaveFocus();
    expect(box).toHaveValue('many');
    expect(screen.getByRole('heading', { level: 1, name: 'Results for “many”' })).toBeTruthy();
  });

  it('opens a picked suggestion directly: a gene on its page, a pathway on its report', () => {
    const { onOpenGene, onOpenPathway, onSearch } = renderPage('oxytocin');
    const box = screen.getByRole('combobox');
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'oxytocin' } });
    const list = screen.getByRole('listbox', { name: 'Search suggestions' });
    fireEvent.click(within(within(list).getByRole('group', { name: 'Genes' })).getAllByRole('option')[1]);
    expect(onOpenGene).toHaveBeenCalledWith('OXTR');
    fireEvent.change(box, { target: { value: 'oxytocin' } });
    fireEvent.click(within(within(screen.getByRole('listbox', { name: 'Search suggestions' })).getByRole('group', { name: 'Pathways' })).getAllByRole('option')[0]);
    expect(onOpenPathway).toHaveBeenCalledWith('GOBP_OXYTOCIN_SECRETION');
    expect(onSearch).not.toHaveBeenCalled();
  });

  it('keeps the listing choice live on the Pathways tab of a gene query, whose pathway rows it relists', () => {
    renderPage('oxytocin', 'pathway');
    expect(screen.getByRole('button', { name: 'FDR < 0.05' })).not.toHaveAttribute('aria-disabled');
  });

  it('keeps the listing choice live on the Pathways tab of a pathway query, whose featured row it relists', () => {
    renderPage('GOBP_OXYTOCIN_SECRETION', 'pathway');
    expect(screen.getByRole('button', { name: 'FDR < 0.05' })).not.toHaveAttribute('aria-disabled');
  });
});

describe('nearestSymbols', () => {
  const entry = (symbol: string, datasets = 5) => ({ symbol, name: '', otherNames: [], aliases: [], datasets });
  const genes = [entry('POMC', 40), entry('POMGNT1', 3), entry('PCSK1', 9), entry('PCSK2', 20), entry('AGRP', 30), entry('AGRN', 2)];
  it('allows one edit for a short term and two for a longer one, nearest and most measured first', () => {
    expect(nearestSymbols(genes, 'agrr')).toEqual(['AGRP', 'AGRN']);
    expect(nearestSymbols(genes, 'pcsk9')).toEqual(['PCSK2', 'PCSK1']);
    expect(nearestSymbols(genes, 'pomcc')).toEqual(['POMC']);
  });
  it('offers nothing for a phrase or a term too short to be near anything in particular', () => {
    expect(nearestSymbols(genes, 'leptin signaling')).toEqual([]);
    expect(nearestSymbols(genes, 'po')).toEqual([]);
  });
});

describe('matchingStudies', () => {
  it('finds a study by its accession or id, whatever the case, and nothing for a gene-like term', () => {
    const all = listDatasets();
    const study = all.find((d) => d.geo) as Dataset;
    expect(matchingStudies(all, String(study.geo).toLowerCase()).map((d) => d.id)).toContain(study.id);
    expect(matchingStudies(all, study.id.toUpperCase()).map((d) => d.id)).toEqual([study.id]);
    expect(matchingStudies(all, 'zzzz')).toEqual([]);
  });
});

describe('the place of the species lines', () => {
  afterEach(() => vi.unstubAllEnvs());

  const FLAGS = ['VITE_HYPOMAP_EXPRESSION', 'VITE_HYPOMAP_HUMAN_EXPRESSION', 'VITE_MACAQUE_ATLAS_EXPRESSION'];

  it.each([...FLAGS, 'none'])('is held while their code loads only in a build with an atlas (%s)', (on) => {
    for (const flag of FLAGS) vi.stubEnv(flag, flag === on ? '1' : '');
    // The page reads the flags itself; the atlases it stands in for must agree.
    const held = on === 'none' ? 0 : 1;
    expect(enabledCellSources()).toHaveLength(held);
    renderPage('oxytocin');
    // The first paint, before the lines' code can have arrived.
    expect(matchList()).toBeTruthy();
    expect(document.querySelectorAll('.search-where')).toHaveLength(held);
  });
});
