import { beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

import { SearchPage, matchingStudies, nearestSymbols } from '../search/SearchPage';
import { resetSearchSummaries } from '../search/searchSummaries';
import { getDataset, listDatasets } from '../data/datasets';
import { getActiveContrast } from '../data/contrasts';
import { geneRow, pathwayRow } from '../data/crossDatasetRows';
import type { GeneHit, PathwayHit, SearchFilter, SearchResults, SearchVocabulary } from '../search/searchTypes';
import type { CrossDatasetGeneReport, CrossDatasetPathwayReport, Dataset } from '../types';

// ── Fixtures ────────────────────────────────────────────────────────────────

const VOCAB: SearchVocabulary = { genes: [], pathways: [] };
const MACAQUE = getDataset('macaque_snrna') as Dataset;
const MOUSE = getDataset('mouse_hypo_hfd_gse220533') as Dataset;

const gene = (symbol: string, name: string, match: GeneHit['match'], matchedText = '', datasets = 12): GeneHit => ({
  entry: { symbol, name, otherNames: [], aliases: [], datasets }, match, matchedText, score: 1,
});
const pathway = (id: string, title: string): PathwayHit => ({ id, db: 'GO_BP', dbLabel: 'GO BP', title, score: 1 });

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
  describePathway: (id: string) => ({ db: 'GO_BP', dbLabel: 'GO BP', title: id }),
  loadSearchVocabulary: () => Promise.resolve(VOCAB),
}));
// The summaries are the real module over a mocked index: these tests prove
// what the rows and the pathway portal render from index rows, and that the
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
  mocks.useSearchVocabulary.mockReturnValue(VOCAB);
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

const pathwayPortal = () => document.querySelector('[data-portal="pathway"]') as HTMLElement | null;
/** The section holding the direct gene match; its heading is exactly "Gene". */
const matchList = () => screen.queryByRole('region', { name: 'Gene' });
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
    expect(strongest.textContent).toMatch(/PVN neurons log₂FC \+1\.80 FDR 2\.0e-4$/);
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
    expect(rows[0].textContent).toContain('30 studies');
    // The summary's box is there, at its settled height's class, before the summary lands.
    expect(summaryOf(rows[0])).toHaveAttribute('data-summary', 'loading');
    const box = summaryOf(rows[0]);

    await waitFor(() => expect(summaryOf(rows[0])).toHaveAttribute('data-summary', 'done'));
    // The same box, filled in place: nothing was remounted under the row.
    expect(summaryOf(rows[0])).toBe(box);
    expect(box.querySelector('.search-row-settled')).toHaveClass('motion-fade');
    expect(summaryOf(rows[0]).textContent).toMatch(/Significant in 1 of 2 studies · 1 track up · 0 down/);
    expect(rows[0].querySelector('.search-row-strongest')?.textContent).toMatch(/PVN neurons log₂FC \+1\.80 FDR /);
    expect(rows[0].textContent).not.toMatch(/[▲▼]|Name starts with/);
    expect(rows[0].textContent).not.toContain('30 studies');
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
    expect(screen.getByRole('region', { name: 'Also matching 100+' })).toBeTruthy();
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
        gene('OXTX', 'unmeasured', 'name-word', '', 0),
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
      } : symbol === 'OXTY' ? flat : null,
    ));
    renderPage('ox');
    const rows = rowsOf(screen.getByRole('region', { name: 'Genes 4' }));
    expect(await within(rows[0]).findByText(/Not significant in its 1 study/)).toBeTruthy();
    expect(rows[0].textContent).toContain('(lowest p 0.300, FDR 0.400)');
    expect(rows[1].textContent).toContain('Not measured in any study.');
    expect(summaryOf(rows[1])).toHaveAttribute('data-summary', 'none');
    expect(await within(rows[2]).findByText(/Not significant in any of 2 studies/)).toBeTruthy();
    expect(rows[2].textContent).toContain('(lowest p 0.080, FDR 0.900)');
    expect(await within(rows[3]).findByText('Could not load the cross-study summary.')).toBeTruthy();
    // The retry sits beside the row, not inside it: the row is itself a button.
    expect(screen.getByRole('button', { name: 'Try again to load the OXTZ summary' })).toBeTruthy();
    expect(mocks.queryGeneViaIndex.mock.calls.map((c) => c[0]).sort()).toEqual(['OXTR', 'OXTY', 'OXTZ']);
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
    expect(summaryOf(row).textContent).toContain('(lowest FDR 0.500)');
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
    expect(closest.textContent).toMatch(/^Closest.*Whole hypothalamus log₂FC -0\.30 p 0\.004 FDR 0\.300$/);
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
    expect(row.querySelector('.search-row-strongest')?.textContent).toMatch(/^Strongest.*PVN neurons log₂FC \+1\.80 FDR 2\.0e-4$/);
  });

  it('runs a search for a pathway row', () => {
    const { onSearch, onOpenGene } = renderPage('oxytocin');
    const pathways = screen.getByRole('region', { name: 'Pathways 2' });
    const rows = rowsOf(pathways);
    expect(rows.map((r) => r.querySelector('.search-row-id')?.textContent)).toEqual(['GOBP_OXYTOCIN_SECRETION', 'KEGG_OXYTOCIN_SIGNALING_PATHWAY']);
    fireEvent.click(rows[1]);
    expect(onSearch).toHaveBeenLastCalledWith('KEGG_OXYTOCIN_SIGNALING_PATHWAY', 'all');
    expect(onOpenGene).not.toHaveBeenCalled();
  });

  it('shows only pathways on the Pathways breakdown', () => {
    renderPage('oxytocin', 'pathway');
    expect(matchList()).toBeNull();
    expect(screen.queryByRole('region', { name: /^(Genes|Also matching)/ })).toBeNull();
    expect(screen.getByRole('region', { name: 'Pathways 2' })).toBeTruthy();
  });

  it('opens a pathway portal from the index', async () => {
    const { onOpenPathway } = renderPage('GOBP_OXYTOCIN_SECRETION');
    const card = pathwayPortal() as HTMLElement;
    expect(within(card).getByRole('heading', { level: 2, name: 'Oxytocin secretion' })).toBeTruthy();
    expect(card.textContent).toContain('GO BP');
    expect(card.querySelector('.portal-id')?.textContent).toBe('GOBP_OXYTOCIN_SECRETION');
    const section = card.querySelector('[data-section="enrichment"]') as HTMLElement;
    expect(await within(section).findByText(/Enriched/)).toBeTruthy();
    expect(section.querySelector('.portal-verdict')?.textContent)
      .toMatch(/Enriched \(FDR < 0\.05\) in 2 of 3 tracks across 1 study · 1 up · 1 down/);
    const bodyRows = within(section).getAllByRole('row').slice(1) as HTMLTableRowElement[];
    expect(bodyRows.map((r) => r.cells[1].textContent)).toEqual(['PVN', 'SON']);
    expect(bodyRows.map((r) => r.cells[6].textContent)).toEqual(['FDR < 0.05', 'FDR < 0.05']);
    expect(section.textContent).not.toMatch(/p < 0\.05 only|reach p < 0\.05/);
    expect(mocks.queryPathwayViaIndex).toHaveBeenCalledWith('GOBP_OXYTOCIN_SECRETION', expect.any(Array));
    expect(mocks.queryPathwayAcrossDatasets).not.toHaveBeenCalled();
    // The way to the full report is in the portal's head, which the summary landing never moves.
    expect(within(section).queryByRole('button', { name: 'Open full pathway report →' })).toBeNull();
    fireEvent.click(within(card.querySelector('.portal-head') as HTMLElement).getByRole('button', { name: 'Open full pathway report →' }));
    expect(onOpenPathway).toHaveBeenCalledWith('GOBP_OXYTOCIN_SECRETION');
    // No "coming soon" card for the member genes: the portal shows only what it has.
    expect(card.querySelector('[data-slot]')).toBeNull();

    // The portal's pathway is marked in the list below it.
    const [current] = rowsOf(screen.getByRole('region', { name: 'Pathways 1' }));
    expect(current).toHaveAttribute('aria-current', 'true');
    expect(current.textContent).toContain('Shown above');
  });

  it('explains the low-power mark once under the summary table, not only in a row\'s title', async () => {
    const report = pathwayReport();
    report.groups[0].tracks = report.groups[0].tracks.map((t) => (t.trackId === 'PVN' ? { ...t, lowPower: true } : t));
    mocks.queryPathwayViaIndex.mockResolvedValue(report);
    renderPage('GOBP_OXYTOCIN_SECRETION');
    const section = (pathwayPortal() as HTMLElement).querySelector('[data-section="enrichment"]') as HTMLElement;
    expect(await within(section).findByText(/Low power: fewer than 3 replicates in an arm/)).toBeTruthy();
    expect(section.querySelector('td .portal-lowpower')?.getAttribute('title')).toMatch(/^Low power: fewer than 3 replicates/);
  });

  it('lists nominal pathway tracks after the FDR ones and labels only the FDR survivors', async () => {
    const report = pathwayReport();
    const nominal = (trackId: string, NES: number, pval: number) =>
      pathwayRow({ trackId, label: trackId, type: '', NES, padj: 0.2, pval, size: 40, db: 'GO_BP' });
    report.groups[0].tracks.push(nominal('DMH', 1.4, 0.03), nominal('VMH', -1.5, 0.004));
    mocks.queryPathwayViaIndex.mockResolvedValue(report);
    renderPage('GOBP_OXYTOCIN_SECRETION');
    const section = (pathwayPortal() as HTMLElement).querySelector('[data-section="enrichment"]') as HTMLElement;
    await within(section).findByText(/Enriched/);
    // The headline count is still the FDR call.
    expect(section.querySelector('.portal-verdict')?.textContent)
      .toMatch(/Enriched \(FDR < 0\.05\) in 2 of 5 tracks across 1 study · 1 up · 1 down/);
    expect(section.textContent).toMatch(/A further 2 tracks reach p < 0\.05 without passing FDR \(1 up · 1 down\)/);
    const bodyRows = within(section).getAllByRole('row').slice(1) as HTMLTableRowElement[];
    // FDR survivors by q, then the nominal tracks by p; ARC (p 0.07) is in neither tier.
    expect(bodyRows.map((r) => r.cells[1].textContent)).toEqual(['PVN', 'SON', 'VMH', 'DMH']);
    expect(bodyRows.map((r) => r.cells[6].textContent)).toEqual(['FDR < 0.05', 'FDR < 0.05', 'p < 0.05 only', 'p < 0.05 only']);
    expect(bodyRows.map((r) => r.dataset.tier)).toEqual(['fdr', 'fdr', 'nominal', 'nominal']);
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
    expect(row.querySelector('.search-row-verdict')?.textContent).toBe('Significant in 1 of 2 studies · 1 track up · 0 down');
    expect(summaryOf(row).textContent).not.toMatch(/p < 0\.05/);
  });

  it('lists only FDR pathway tracks in FDR mode, and the lowest q when none passes', async () => {
    const report = pathwayReport();
    report.groups[0].tracks.push(pathwayRow({ trackId: 'VMH', label: 'VMH', type: '', NES: -1.5, padj: 0.2, pval: 0.004, size: 40, db: 'GO_BP' }));
    mocks.queryPathwayViaIndex.mockResolvedValue(report);
    renderPage('GOBP_OXYTOCIN_SECRETION');
    const section = (pathwayPortal() as HTMLElement).querySelector('[data-section="enrichment"]') as HTMLElement;
    await within(section).findByText(/Enriched/);
    const labels = () => (within(section).getAllByRole('row').slice(1) as HTMLTableRowElement[]).map((r) => r.cells[1].textContent);
    expect(labels()).toEqual(['PVN', 'SON', 'VMH']);
    fireEvent.click(screen.getByRole('button', { name: 'FDR < 0.05' }));
    expect(labels()).toEqual(['PVN', 'SON']);
    expect(section.textContent).not.toMatch(/reach p < 0\.05/);
    // The q column explains itself.
    const qHeader = within(section).getAllByRole('columnheader')[5];
    expect(qHeader.querySelector('abbr')?.title).toMatch(/FDR-adjusted p-value/);
  });

  it('says so when no pathway track reaches even p < 0.05, listing the lowest p-values', async () => {
    const report = pathwayReport();
    report.groups[0].tracks = report.groups[0].tracks.map((t) =>
      pathwayRow({ ...t, padj: 0.8, pval: t.trackId === 'SON' ? 0.06 : 0.5 }));
    mocks.queryPathwayViaIndex.mockResolvedValue(report);
    renderPage('GOBP_OXYTOCIN_SECRETION');
    const section = (pathwayPortal() as HTMLElement).querySelector('[data-section="enrichment"]') as HTMLElement;
    expect(await within(section).findByText(/No track reaches p < 0\.05\. The lowest p-values are listed\./)).toBeTruthy();
    const bodyRows = within(section).getAllByRole('row').slice(1) as HTMLTableRowElement[];
    expect(bodyRows[0].cells[1].textContent).toBe('SON');
    expect(bodyRows.every((r) => r.cells[6].textContent === 'n.s.')).toBe(true);
  });

  it('degrades the pathway portal to a sentence when the index is unavailable, never to the full download', async () => {
    mocks.queryPathwayViaIndex.mockResolvedValue(null);
    const { onOpenPathway } = renderPage('GOBP_OXYTOCIN_SECRETION');
    const section = (pathwayPortal() as HTMLElement).querySelector('[data-section="enrichment"]') as HTMLElement;
    expect(await within(section).findByText(/Could not load the cross-study enrichment summary/)).toBeTruthy();
    expect(within(section).getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(mocks.queryPathwayAcrossDatasets).not.toHaveBeenCalled();
    fireEvent.click(within(pathwayPortal() as HTMLElement).getByRole('button', { name: 'Open full pathway report →' }));
    expect(onOpenPathway).toHaveBeenCalledWith('GOBP_OXYTOCIN_SECRETION');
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

  it('offers the nearest measured symbols for a mistyped one, and never opens one by itself', () => {
    const entry = (symbol: string, datasets: number) => ({ symbol, name: '', otherNames: [], aliases: [], datasets });
    mocks.useSearchVocabulary.mockReturnValue({ genes: [entry('POMC', 40), entry('POMP', 12), entry('PONC', 0), entry('AGRP', 30)], pathways: [] });
    const { onOpenGene, onSearch } = renderPage('POMX');
    const offer = (screen.getByText('Did you mean').parentElement as HTMLElement);
    // Within one edit of a four-letter term; PONC is measured nowhere, so it is not offered.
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

  it('disables the listing choice, with its reason, where it would change nothing', () => {
    // The Pathways tab of a gene query: pathway names only, no summary to relist.
    renderPage('oxytocin', 'pathway');
    const fdr = screen.getByRole('button', { name: 'FDR < 0.05' });
    expect(fdr).toHaveAttribute('aria-disabled', 'true');
    expect(fdr.title).toMatch(/This tab lists pathway names only/);
    const pressed = screen.getByRole('button', { name: 'p < 0.05' });
    expect(pressed).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(fdr);
    expect(screen.getByRole('button', { name: 'p < 0.05' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps the listing choice live on the Pathways tab of a pathway query, whose portal it relists', () => {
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
