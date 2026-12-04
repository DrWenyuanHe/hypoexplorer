import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { PathwayReport } from '../crossdataset/PathwayReport';
import { DEFAULT_STUDY_SELECTION } from '../crossdataset/studySelectionLink';
import { CompareSetButton } from '../compareset/CompareSetButton';
import { _resetCompareSetStore, getSnapshot } from '../compareset/compareSetStore';
import { getDataset } from '../data/datasets';
import { getActiveContrast } from '../data/contrasts';
import { datasetHref } from '../utils/appLinks';
import { pathwayRow, type PathwayRowInput } from '../data/crossDatasetRows';
import type { CrossDatasetPathwayReport, PathwayTrackRow } from '../types';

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
beforeEach(() => {
  _resetCompareSetStore();
  const report: CrossDatasetPathwayReport = { pathway, total: 6, loaded: 6, groups: [
    { dataset: macaque, contrast: getActiveContrast(macaque), tracks: [track('e9', true), track('i23'), track('e1'), track('e2'), track('e3')] },
    { dataset: mouse, contrast: getActiveContrast(mouse), tracks: [track(mouse.defaultTrack, true)] },
  ] };
  query.mockResolvedValue(report);
});

function mount(onCompare = vi.fn()) {
  return render(<PathwayReport pathway={pathway} selection={DEFAULT_STUDY_SELECTION} onSelectionChange={() => {}} onHome={() => {}} onSearch={() => {}} onSearchPathway={() => {}} headerRight={<CompareSetButton onCompare={onCompare} />} />);
}

// A study whose tracks could not be read (a failed load, or a pathway table
// the app refuses) is not a confirmed miss, even when nothing else was found.
describe('pathway report with unreadable studies and no tracks', () => {
  it('says the data could not be read, and offers to try again, when every study failed', async () => {
    query.mockResolvedValue({ pathway, total: 2, loaded: 2, groups: [
      { dataset: macaque, contrast: getActiveContrast(macaque), tracks: [], error: true },
      { dataset: mouse, contrast: getActiveContrast(mouse), tracks: [], error: true },
    ] } satisfies CrossDatasetPathwayReport);
    mount();
    expect(await screen.findByText('Could not read the pathway data for any of the 2 selected studies.')).toBeTruthy();
    expect(screen.getByText('2 studies could not be read, so this is not a confirmed absence.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.queryByText(/No enrichment found/)).toBeNull();
  });

  // Issue #135: a refused table reads the same on every retry.
  it('offers no Try again when no failed study could be read on another try', async () => {
    query.mockResolvedValue({ pathway, total: 2, loaded: 2, groups: [
      { dataset: macaque, contrast: getActiveContrast(macaque), tracks: [], error: true, retryable: false },
      { dataset: mouse, contrast: getActiveContrast(mouse), tracks: [], error: true, retryable: false },
    ] } satisfies CrossDatasetPathwayReport);
    mount();
    expect(await screen.findByText('Could not read the pathway data for any of the 2 selected studies.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  // Issue #138: a study with rows and failed tracks says it is partial.
  it('names the tracks a study could not read beside the ones it could, with a retry', async () => {
    query.mockResolvedValue({ pathway, total: 3, loaded: 3, groups: [
      { dataset: mouse, contrast: getActiveContrast(mouse), tracks: [track(mouse.defaultTrack, true)], failedTracks: 2, retryable: true },
    ] } satisfies CrossDatasetPathwayReport);
    mount();
    expect(await screen.findByText(/· 2 not read/)).toBeTruthy();
    expect(screen.getByText(/Could not load 2 tracks of this study\./)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  // Codex review of #140: a partial study with no match is not a confirmed
  // absence, and its block says where the pathway was not found.
  it('limits the miss to the tracks that could be read in a partial study with no match', async () => {
    query.mockResolvedValue({ pathway, total: 2, loaded: 2, groups: [
      { dataset: mouse, contrast: getActiveContrast(mouse), tracks: [], failedTracks: 1, retryable: true },
    ] } satisfies CrossDatasetPathwayReport);
    mount();
    expect(await screen.findByText(`No enrichment found for “${pathway}” in the tracks that could be read.`)).toBeTruthy();
    expect(screen.getByText('1 study could not be read in full, so this is not a confirmed absence.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('limits the miss to the studies that could be read when only some failed', async () => {
    query.mockResolvedValue({ pathway, total: 2, loaded: 2, groups: [
      { dataset: macaque, contrast: getActiveContrast(macaque), tracks: [] },
      { dataset: mouse, contrast: getActiveContrast(mouse), tracks: [], error: true },
    ] } satisfies CrossDatasetPathwayReport);
    mount();
    expect(await screen.findByText(`No enrichment found for “${pathway}” in the studies that could be read.`)).toBeTruthy();
    expect(screen.getByText('1 study could not be read, so this is not a confirmed absence.')).toBeTruthy();
  });
});

describe('pathway forest colours', () => {
  it('draws the NES figure in the AA text token and keeps the chart fill for the dot', async () => {
    mount();
    const row = (await screen.findByTitle('Open e9 in the pathway explorer')).closest('.report-forest-row') as HTMLElement;
    const nes = [...row.querySelectorAll('span')].find((span) => span.textContent === '+2.50');
    // UP_TEXT_COLOR #AD3433, held to 4.5:1 by resultTextContrast.test.tsx.
    expect(nes?.style.color).toBe('rgb(173, 52, 51)');
    const dot = [...row.querySelectorAll('span')].find((span) => span.style.borderRadius === '50%');
    expect(dot?.style.background).toBe('var(--color-obese)');
  });
});

describe('pathway result study cards', () => {
  it('links to the library record and exact pathway tab, with no inline QC or source links', async () => {
    const { container } = mount();
    const info = await screen.findByRole('link', { name: `More information about ${mouse.name}` });
    expect(info).toHaveAttribute('href', `#/library/${mouse.id}`);
    expect(screen.getByTitle(`Browse ${mouse.name} in the pathway explorer`)).toHaveAttribute('href', datasetHref(mouse.id, mouse.defaultTrack, 'pathway'));
    expect(screen.getByTitle('Open e9 in the pathway explorer')).toHaveAttribute('href', datasetHref(macaque.id, 'e9', 'pathway'));
    expect(screen.queryByRole('link', { name: /Verification evidence|GSE220533|PMID/ })).toBeNull();
    expect(container.querySelector('.report-dataset')?.textContent).not.toMatch(/Pipeline QC|Experimental design|Author concordance/);
    expect(container.querySelector('.report-filters')).not.toHaveAttribute('open');
    fireEvent.click(screen.getByRole('button', { name: /^Mouse whole hypothalamus/ }));
    expect(info).toBeVisible();
    expect(screen.queryByTitle(`Open ${mouse.defaultTrack} in the pathway explorer`)).toBeNull();
  });

  it('shows significant populations first and expands the remaining rows without duplicates', async () => {
    mount();
    await screen.findByText(macaque.name);
    expect(screen.getAllByTitle('Open e9 in the pathway explorer')).toHaveLength(1);
    expect(screen.queryByTitle('Open i23 in the pathway explorer')).toBeNull();
    const more = screen.getByRole('button', { name: /Show all 5 tracks/ });
    fireEvent.click(more);
    const i23 = screen.getByTitle('Open i23 in the pathway explorer');
    expect(i23).toBeVisible();
    expect(screen.getAllByTitle('Open e9 in the pathway explorer')).toHaveLength(1);
    // The same button, its label swapped in place. It sits between the tracks
    // that lead and the rest, so every row it adds or removes is below it and
    // pressing it never moves it.
    const fewer = screen.getByRole('button', { name: /Show only the 1 track at p < 0\.05/ });
    expect(fewer).toBe(more);
    const follows = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(screen.getByTitle('Open e9 in the pathway explorer'), more)).toBe(true);
    expect(follows(more, i23)).toBe(true);
    fireEvent.click(fewer);
    expect(screen.queryByTitle('Open i23 in the pathway explorer')).toBeNull();
  });

  it('folds a research area from the gene page\'s header, and types its column heads in sentence case', async () => {
    const { container } = mount();
    await screen.findByText(macaque.name);
    const header = screen.getByRole('button', { name: /^Primate atlas 1 study · 1 significant/ });
    // The shared caption: hover, press and a 44px target (forestReport.css .report-de-caption).
    expect(header).toHaveClass('report-de-caption');
    expect(header).toHaveAttribute('aria-expanded', 'true');
    const axis = container.querySelector('.report-forest-axis') as HTMLElement;
    expect([...axis.children].map((cell) => cell.textContent)).toEqual(['Track', '−3.00+3.0', 'NES', 'p', 'FDR', 'Call']);
    fireEvent.click(header);
    expect(header).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(macaque.name)).toBeNull();
  });

  it('lists nominal tracks after the FDR ones and labels each call', async () => {
    query.mockResolvedValue({ pathway, total: 6, loaded: 6, groups: [
      { dataset: macaque, contrast: getActiveContrast(macaque), tracks: [
        track('e9', true), track('i23'), track('e1', false, { pval: 0.03, NES: -1.6 }), track('e2'), track('e3'),
      ] },
      { dataset: mouse, contrast: getActiveContrast(mouse), tracks: [track(mouse.defaultTrack, true)] },
    ] } satisfies CrossDatasetPathwayReport);
    const { container } = mount();
    await screen.findByText(macaque.name);
    // The headline count stays FDR; the nominal track is counted beside it.
    expect(container.textContent).toMatch(/Enriched \(FDR < 0\.05\) in 2 of 6 tracks\. .* 1 more track reaches p < 0\.05 only\./);
    expect(container.textContent).not.toMatch(/do not pass FDR/);
    fireEvent.click(screen.getByRole('button', { name: 'About FDR and p < 0.05' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent(/not corrected for testing many pathways and tracks/);
    expect(container.textContent).toContain('5 tracks · 1 significant · 1 at p < 0.05 only');
    const rows = [...container.querySelectorAll<HTMLElement>('.report-forest-row')];
    const macaqueRows = rows.filter((r) => r.closest('.report-dataset')?.textContent?.includes(macaque.name));
    expect(macaqueRows.map((r) => r.querySelector('a')?.textContent)).toEqual(['e9', 'e1']);
    expect(macaqueRows.map((r) => r.dataset.tier)).toEqual(['fdr', 'nominal']);
    expect(macaqueRows[0].lastElementChild).toHaveTextContent('FDR < 0.05');
    expect(macaqueRows[1].lastElementChild).toHaveTextContent('p < 0.05 only');
    expect(screen.getByRole('button', { name: /Show all 5 tracks \(3 not at p < 0\.05\)/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Show all 5 tracks/ }));
    const i23 = screen.getByTitle('Open i23 in the pathway explorer').closest('.report-forest-row') as HTMLElement;
    expect(i23.dataset.tier).toBe('none');
    expect(i23.lastElementChild).toHaveTextContent('n.s.');
  });

  it('lists only FDR survivors when switched to FDR, and explains the FDR column', async () => {
    query.mockResolvedValue({ pathway, total: 6, loaded: 6, groups: [
      { dataset: macaque, contrast: getActiveContrast(macaque), tracks: [
        track('e9', true), track('i23'), track('e1', false, { pval: 0.03 }), track('e2'), track('e3'),
      ] },
      { dataset: mouse, contrast: getActiveContrast(mouse), tracks: [track(mouse.defaultTrack, true)] },
    ] } satisfies CrossDatasetPathwayReport);
    const { container } = mount();
    await screen.findByText(macaque.name);
    expect(screen.getByTitle('Open e1 in the pathway explorer')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'FDR < 0.05' }));
    expect(screen.queryByTitle('Open e1 in the pathway explorer')).toBeNull();
    expect(container.textContent).not.toMatch(/p < 0\.05 only/);
    expect(screen.getByRole('button', { name: /Show all 5 tracks \(4 not significant\)/ })).toBeTruthy();
    fireEvent.focus(screen.getByRole('button', { name: 'About FDR and p < 0.05' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent(/FDR-adjusted p-value/);
  });

  it('lists the FDR survivors first in FDR mode, even under "Show all" beside a larger non-significant score', async () => {
    query.mockResolvedValue({ pathway, total: 6, loaded: 6, groups: [
      { dataset: macaque, contrast: getActiveContrast(macaque), tracks: [
        track('i23', false, { NES: 3.1 }), track('e9', true), track('e1'), track('e2'), track('e3'),
      ] },
      { dataset: mouse, contrast: getActiveContrast(mouse), tracks: [track(mouse.defaultTrack, true)] },
    ] } satisfies CrossDatasetPathwayReport);
    const { container } = mount();
    await screen.findByText(macaque.name);
    fireEvent.click(screen.getByRole('button', { name: 'FDR < 0.05' }));
    fireEvent.click(screen.getByRole('button', { name: /Show all 5 tracks/ }));
    const macaqueRows = [...container.querySelectorAll<HTMLElement>('.report-forest-row')]
      .filter((r) => r.closest('.report-dataset')?.textContent?.includes(macaque.name));
    expect(macaqueRows.map((r) => r.querySelector('a')?.textContent)).toEqual(['e9', 'i23', 'e1', 'e2', 'e3']);
  });

  it('adds studies to the shared cart and compares them through the header', async () => {
    const onCompare = vi.fn();
    mount(onCompare);
    fireEvent.click(await screen.findByRole('button', { name: `Add ${mouse.name} to compare set` }));
    fireEvent.click(screen.getByRole('button', { name: `Add ${macaque.name} to compare set` }));
    expect(getSnapshot()).toEqual([{ datasetId: mouse.id, trackId: mouse.defaultTrack }, { datasetId: macaque.id, trackId: macaque.defaultTrack }]);
    fireEvent.click(screen.getByRole('button', { name: 'Compare set, 2 studies' }));
    fireEvent.click(screen.getByRole('button', { name: /Compare 2/ }));
    expect(onCompare).toHaveBeenCalledWith(getSnapshot());
    fireEvent.click(screen.getByRole('button', { name: `Remove ${mouse.name} from compare set` }));
    expect(getSnapshot()).toHaveLength(1);
  });
});
