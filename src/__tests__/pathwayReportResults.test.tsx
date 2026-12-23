import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { PathwayReport } from '../crossdataset/PathwayReport';
import { DEFAULT_STUDY_SELECTION } from '../crossdataset/studySelectionLink';
import { CompareSetButton } from '../compareset/CompareSetButton';
import { _resetCompareSetStore, getSnapshot } from '../compareset/compareSetStore';
import { datasetCategory, getDataset } from '../data/datasets';
import { getActiveContrast } from '../data/contrasts';
import { openingAnalysis } from '../explorer/explorerSession';
import { routeHref } from '../utils/appLinks';
import { pathwayRow, type PathwayRowInput } from '../data/crossDatasetRows';
import type { CrossDatasetPathwayReport, PathwayTrackRow } from '../types';

// The pathway page reads like the gene page: the same cross-study table
// (StudyAreaTable), one row per track grouped by research area, the change in
// words over its NES, the FDR and call, and Info / Open / Compare per row.

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('../data/crossDataset', async (original) => ({ ...await original<typeof import('../data/crossDataset')>(), queryPathwayAcrossDatasets: query }));
const macaque = getDataset('macaque_snrna')!;
const mouse = getDataset('mouse_hypo_hfd_gse220533')!;
const pathway = 'HALLMARK_ADIPOGENESIS';

// A non-significant track defaults to raw p 0.4, outside the nominal tier; pass
// `pval` below 0.05 to make it nominal.
function track(trackId: string, significant = false, over: Partial<PathwayRowInput> = {}): PathwayTrackRow {
  return pathwayRow({ trackId, label: `${trackId} population`, type: 'Tissue', NES: significant ? 2.5 : 1.1, pval: significant ? 0.001 : 0.4, padj: significant ? 0.02 : 0.5, size: 30, db: 'HALLMARK', ...over });
}
function report(macaqueTracks: PathwayTrackRow[]): CrossDatasetPathwayReport {
  return { pathway, total: 6, loaded: 6, groups: [
    { dataset: macaque, contrast: getActiveContrast(macaque), tracks: macaqueTracks },
    { dataset: mouse, contrast: getActiveContrast(mouse), tracks: [track(mouse.defaultTrack, true)] },
  ] };
}
beforeEach(() => {
  _resetCompareSetStore();
  query.mockResolvedValue(report([track('e9', true), track('i23'), track('e1'), track('e2'), track('e3')]));
});

function mount(onCompare = vi.fn(), selection = DEFAULT_STUDY_SELECTION) {
  return render(<PathwayReport pathway={pathway} selection={selection} onSelectionChange={() => {}} onHome={() => {}} onSearch={() => {}} onSearchPathway={() => {}} headerRight={<CompareSetButton onCompare={onCompare} />} />);
}

/** A row's Open: its own comparison, on the Pathway Explorer with this pathway searched for. */
function openHref(dataset: typeof macaque, trackId: string): string {
  return routeHref({ view: 'explorer', datasetId: dataset.id, trackId, tab: 'pathway',
    analysis: openingAnalysis({ contrastId: getActiveContrast(dataset)!.id, genes: [], pathway, chartScale: 'native' }) });
}

/** The table rows of one research area, by population label. */
function populations(container: HTMLElement, area?: string): string[] {
  const tables = [...container.querySelectorAll<HTMLTableElement>('.report-de-table')]
    .filter((t) => !area || t.dataset.area === area);
  return tables.flatMap((t) => [...t.tBodies[0].rows].map((r) => r.querySelector('.report-de-population')?.textContent ?? ''));
}
function rowOf(container: HTMLElement, population: string): HTMLTableRowElement {
  const cell = [...container.querySelectorAll('.report-de-population')].find((c) => c.textContent === population);
  return cell?.closest('tr') as HTMLTableRowElement;
}
const macaqueArea = datasetCategory(macaque.id);

describe('the pathway page\'s cross-study table', () => {
  it('sits in the gene page\'s card, with its verdict, direction key and listing switch', async () => {
    const { container } = mount();
    const card = (await screen.findByRole('heading', { level: 2, name: 'Enrichment across studies' })).closest('section') as HTMLElement;
    expect(card).toHaveClass('portal-card', 'report-de-card');
    // The study filters sit in the card, with the table they narrow.
    expect(card.querySelector('.report-filters')).not.toBeNull();
    await screen.findByText('e9 population');
    expect(card.querySelector('.portal-verdict')?.textContent).toBe('Enriched in 2 of 2 studies (FDR < 0.05)');
    expect(card.querySelector('.report-de-key')?.textContent).toMatch(/◀ down\s*up ▶\s*in the first group/);
    expect(container.querySelector('.report-forest-row')).toBeNull();
  });

  it('says which way each track moved in words over its NES, in the AA text token', async () => {
    const { container } = mount();
    await screen.findByText('e9 population');
    const row = rowOf(container, 'e9 population');
    const phrase = row.querySelector('.report-de-phrase') as HTMLElement;
    expect(phrase.textContent).toBe(`Up in ${getActiveContrast(macaque)?.caseGroup.label}`);
    // UP_TEXT_COLOR #AD3433, held to 4.5:1 by resultTextContrast.test.tsx.
    expect(phrase.style.color).toBe('rgb(173, 52, 51)');
    expect(row.querySelector('.report-de-fc')?.textContent).toBe('NES +2.50');
    expect(row.cells[4]).toHaveTextContent('FDR 0.020');
    expect(row.cells[4]).toHaveTextContent('FDR < 0.05');
    // The score opens its enrichment preview.
    expect(within(row).getByRole('button', { name: /^Preview HALLMARK_ADIPOGENESIS enrichment in / })).toBeTruthy();
  });

  it('links each row to the library record and the exact pathway tab, with no inline QC or source links', async () => {
    const { container } = mount();
    await screen.findByText('e9 population');
    const row = rowOf(container, 'e9 population');
    expect(within(row).getByRole('link', { name: `More information about ${macaque.name}` })).toHaveAttribute('href', `#/library/${macaque.id}`);
    expect(within(row).getByTitle(`Open ${macaque.name}, e9 population, in the pathway explorer`)).toHaveAttribute('href', openHref(macaque, 'e9'));
    const mouseRow = rowOf(container, `${mouse.defaultTrack} population`);
    expect(within(mouseRow).getByRole('link', { name: 'Open →' })).toHaveAttribute('href', openHref(mouse, mouse.defaultTrack));
    expect(screen.queryByRole('link', { name: /Verification evidence|GSE220533|PMID/ })).toBeNull();
    expect(container.querySelector('.report-de-areas')?.textContent).not.toMatch(/Pipeline QC|Experimental design|Author concordance/);
  });

  it('leads with the significant tracks and lists the rest under "Show all" without duplicates', async () => {
    const { container } = mount();
    await screen.findByText('e9 population');
    expect(populations(container, macaqueArea)).toEqual(['e9 population']);
    const more = screen.getByRole('button', { name: 'Show all 6 measured tracks' });
    fireEvent.click(more);
    expect(populations(container, macaqueArea)).toEqual(['e9 population', 'i23 population', 'e1 population', 'e2 population', 'e3 population']);
    // The same button, its label swapped in place at the head of the table.
    const fewer = screen.getByRole('button', { name: 'Show only the 2 tracks at p < 0.05' });
    expect(fewer).toBe(more);
    fireEvent.click(fewer);
    expect(populations(container, macaqueArea)).toEqual(['e9 population']);
  });

  it('finds the table as it was left on Back: every track, and an area it closed', async () => {
    const first = mount();
    await screen.findByText('e9 population');
    fireEvent.click(screen.getByRole('button', { name: 'Show all 6 measured tracks' }));
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${macaqueArea} 1 significant`) }));
    first.unmount();
    // The same history entry, as Back lands on it.
    const { container } = mount();
    await screen.findByText('e9 population');
    expect(screen.getByRole('button', { name: 'Show only the 2 tracks at p < 0.05' })).toHaveAttribute('aria-expanded', 'true');
    expect(populations(container, macaqueArea)).toHaveLength(5);
    expect(container.querySelector(`[data-area="${macaqueArea}"] tbody`)).toHaveAttribute('hidden');
  });

  it('names the page in one level-1 heading: the readable title, without its collection', async () => {
    mount();
    await screen.findByText('e9 population');
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual(['Adipogenesis']);
  });

  it('draws the scores note with the app\'s turning caret', async () => {
    mount();
    await screen.findByText('e9 population');
    const summary = screen.getByText('About enrichment scores');
    expect(summary.tagName).toBe('SUMMARY');
    expect(summary).toHaveClass('disclosure-summary');
    expect(summary.querySelector('.motion-chevron--side')).toHaveAttribute('aria-hidden', 'true');
  });

  it('suggests wider filters for a miss only while the filters leave studies out', async () => {
    query.mockResolvedValue({ pathway, total: 2, loaded: 2, groups: [
      { dataset: macaque, contrast: getActiveContrast(macaque), tracks: [] },
      { dataset: mouse, contrast: getActiveContrast(mouse), tracks: [] },
    ] } satisfies CrossDatasetPathwayReport);
    const all = mount();
    expect(await screen.findByText('No enrichment found for “Adipogenesis” in any of the 2 studies with pathway results. The pathway may fall outside the gene-set size limits in every track.')).toBeTruthy();
    all.unmount();
    mount(undefined, { ...DEFAULT_STUDY_SELECTION, datasetIds: [macaque.id, mouse.id] });
    expect(await screen.findByText('No enrichment found for “Adipogenesis” in the selected studies. Widen the study filters above; the pathway may also fall outside the gene-set size limits in every track.')).toBeTruthy();
  });

  it('folds a research area from the gene page\'s caption', async () => {
    const { container } = mount();
    await screen.findByText('e9 population');
    const header = screen.getByRole('button', { name: new RegExp(`^${macaqueArea} 1 significant`) });
    expect(header).toHaveClass('report-de-caption');
    expect(header).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(header);
    expect(header).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('e9 population')).not.toBeVisible();
    // Closed, the area still says what leads it.
    expect(header.textContent).toContain(`Top: Up in ${getActiveContrast(macaque)?.caseGroup.label}`);
    expect(container.querySelector(`[data-area="${macaqueArea}"] tbody`)).toHaveAttribute('hidden');
  });

  it('lists nominal tracks after the FDR ones and labels each call', async () => {
    query.mockResolvedValue(report([track('e9', true), track('i23'), track('e1', false, { pval: 0.03, NES: -1.6 }), track('e2'), track('e3')]));
    const { container } = mount();
    await screen.findByText('e9 population');
    expect(populations(container, macaqueArea)).toEqual(['e9 population', 'e1 population']);
    expect(rowOf(container, 'e9 population').dataset.tier).toBe('fdr');
    const e1 = rowOf(container, 'e1 population');
    expect(e1.dataset.tier).toBe('nominal');
    expect(e1.cells[4]).toHaveTextContent('p < 0.05 only');
    expect(e1.querySelector('.report-de-fc')?.textContent).toBe('NES -1.60 · p 0.030');
    expect(e1.querySelector('.report-de-phrase')?.textContent).toMatch(/^Down in /);
    expect(screen.getByRole('button', { name: new RegExp(`^${macaqueArea} 1 significant · 1 at p < 0\\.05 only`) })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'About this table' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent(/2 tracks pass FDR < 0\.05 \(2 up, 0 down\).*1 more track reaches p < 0\.05 only/);
    fireEvent.click(screen.getByRole('button', { name: /^Show all 6 measured tracks/ }));
    const i23 = rowOf(container, 'i23 population');
    expect(i23.dataset.tier).toBe('none');
    expect(i23.querySelector('.report-de-fc')?.textContent).toBe('NES +1.10 · p 0.400 · n.s.');
  });

  it('lists only FDR survivors when switched to FDR, ahead of a larger non-significant score under "Show all"', async () => {
    query.mockResolvedValue(report([track('i23', false, { NES: 3.1 }), track('e9', true), track('e1', false, { pval: 0.03 }), track('e2'), track('e3')]));
    const { container } = mount();
    await screen.findByText('e9 population');
    expect(screen.getByText('e1 population')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'FDR < 0.05' }));
    // On a busy machine the click can land before the new table has subscribed to the listing mode.
    await waitFor(() => expect(screen.queryByText('e1 population')).toBeNull());
    expect(container.textContent).not.toMatch(/p < 0\.05 only/);
    fireEvent.click(screen.getByRole('button', { name: /^Show all 6 measured tracks/ }));
    expect(populations(container, macaqueArea)[0]).toBe('e9 population');
  });

  it('adds tracks to the shared compare set and compares them through the header', async () => {
    const onCompare = vi.fn();
    mount(onCompare);
    await screen.findByText('e9 population');
    fireEvent.click(screen.getByRole('button', { name: `Add ${mouse.name}, ${mouse.defaultTrack} population to compare set` }));
    fireEvent.click(screen.getByRole('button', { name: `Add ${macaque.name}, e9 population to compare set` }));
    expect(getSnapshot()).toEqual([{ datasetId: mouse.id, trackId: mouse.defaultTrack }, { datasetId: macaque.id, trackId: 'e9' }]);
    fireEvent.click(screen.getByRole('button', { name: 'Compare set, 2 studies' }));
    fireEvent.click(screen.getByRole('button', { name: /Compare 2/ }));
    expect(onCompare).toHaveBeenCalledWith(getSnapshot());
    fireEvent.click(screen.getByRole('button', { name: `Remove ${mouse.name}, ${mouse.defaultTrack} population from compare set` }));
    expect(getSnapshot()).toHaveLength(1);
  });
});

// A study whose tracks could not be read (a failed load, or a pathway table the
// app refuses) is not a confirmed miss, and a partial one says which tracks it
// lacks (issues #135 and #138, carried into the shared table).
describe('the pathway table with studies that could not be read', () => {
  it('names every failed study and offers to try again when none could be read', async () => {
    query.mockResolvedValue({ pathway, total: 2, loaded: 2, groups: [
      { dataset: macaque, contrast: getActiveContrast(macaque), tracks: [], error: true },
      { dataset: mouse, contrast: getActiveContrast(mouse), tracks: [], error: true },
    ] } satisfies CrossDatasetPathwayReport);
    mount();
    expect(await screen.findByText(`Could not load 2 selected studies (${macaque.name}, ${mouse.name}). The pathway may be enriched there.`)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.queryByText(/No enrichment found/)).toBeNull();
  });

  it('offers no Try again when no failed study could be read on another try', async () => {
    query.mockResolvedValue({ pathway, total: 2, loaded: 2, groups: [
      { dataset: macaque, contrast: getActiveContrast(macaque), tracks: [], error: true, retryable: false },
      { dataset: mouse, contrast: getActiveContrast(mouse), tracks: [], error: true, retryable: false },
    ] } satisfies CrossDatasetPathwayReport);
    mount();
    expect(await screen.findByText(/^Could not load 2 selected studies/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('names the tracks a study could not read above the rows it could, with a retry', async () => {
    query.mockResolvedValue({ pathway, total: 3, loaded: 3, groups: [
      { dataset: mouse, contrast: getActiveContrast(mouse), tracks: [track(mouse.defaultTrack, true)], failedTracks: 2, retryable: true },
    ] } satisfies CrossDatasetPathwayReport);
    mount();
    expect(await screen.findByText(`Could not load 2 tracks of a selected study (${mouse.name}). The pathway may be enriched there. The rows below are from the tracks that loaded.`)).toBeTruthy();
    expect(screen.getByText(`${mouse.defaultTrack} population`)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('limits the miss to the tracks that could be read in a partial study with no match', async () => {
    query.mockResolvedValue({ pathway, total: 2, loaded: 2, groups: [
      { dataset: mouse, contrast: getActiveContrast(mouse), tracks: [], failedTracks: 1, retryable: true },
    ] } satisfies CrossDatasetPathwayReport);
    mount();
    expect(await screen.findByText(/^No enrichment found for “.+” in the tracks that loaded\.$/)).toBeTruthy();
    // No table, so no "rows below" to point at.
    expect(screen.getByText(`Could not load 1 track of a selected study (${mouse.name}). The pathway may be enriched there.`)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('limits the miss to the studies that could be read when only some failed', async () => {
    query.mockResolvedValue({ pathway, total: 2, loaded: 2, groups: [
      { dataset: macaque, contrast: getActiveContrast(macaque), tracks: [] },
      { dataset: mouse, contrast: getActiveContrast(mouse), tracks: [], error: true },
    ] } satisfies CrossDatasetPathwayReport);
    mount();
    expect(await screen.findByText(/^No enrichment found for “.+” in any selected study that loaded\.$/)).toBeTruthy();
    expect(screen.getByText(`Could not load 1 selected study (${mouse.name}). The pathway may be enriched there.`)).toBeTruthy();
  });
});
