import { useState } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { DATASETS, getDataset } from '../data/datasets';
import { Q_EXPLANATION } from '../statistics/ListingModeToggle';
import { getActiveContrast } from '../data/contrasts';
import { routeHref } from '../utils/appLinks';
import { openingAnalysis } from '../explorer/explorerSession';
import { geneRow, type GeneRowInput } from '../data/crossDatasetRows';
import { _resetCompareSetStore, getSnapshot } from '../compareset/compareSetStore';
import { CompareSetButton } from '../compareset/CompareSetButton';
import { DEFAULT_STUDY_SELECTION } from '../crossdataset/studySelectionLink';
import { _resetBundleCache, _setBundleTransport } from '../data/bundleSource';
import { _resetTrackCache } from '../data/loadTrack';
import type { BaselineTeaser } from '../search/searchSummaries';
import type { CrossDatasetGeneReport, Dataset, TrackRow } from '../types';

// The cross-dataset gene report renders against a MOCKED data layer (the real one
// injects <script> bundles per track). The differential-expression table, its
// verdict and its ordering are computed by the component from the fixture.
const REPORT_REF: { current: CrossDatasetGeneReport } = { current: null as never };

vi.mock('../data/crossDataset', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/crossDataset')>();
  return { ...actual, queryGeneAcrossDatasets: vi.fn(async () => REPORT_REF.current) };
});

// The gene page also draws the search portal's cards. Their loaders read the
// NeuroSeq files and the query index, so they are replaced here; the rest of the
// module stays real.
const summaries = vi.hoisted(() => ({
  loadBaselineTeaser: vi.fn(),
  loadConditionPathways: vi.fn(),
  loadReferenceAtlases: vi.fn(),
}));

vi.mock('../search/searchSummaries', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../search/searchSummaries')>();
  return { ...actual, ...summaries };
});

const BASELINE: BaselineTeaser = {
  status: 'available',
  gene: 'Pomc',
  groups: [
    { id: 'arc_pomc', populationId: 'arc_pomc', label: 'ARC POMC', group: null, region: 'ARC', meanTpm: 812.5, libraries: 4 },
    { id: 'arc_agrp', populationId: 'arc_agrp', label: 'ARC AgRP', group: null, region: 'ARC', meanTpm: 3.2, libraries: 4 },
  ],
  populationCount: 2,
  max: 812.5,
};

const { GeneReport } = await import('../crossdataset/GeneReport');
const { queryGeneAcrossDatasets } = await import('../data/crossDataset');

const MACAQUE = getDataset('macaque_snrna') as Dataset;
const MOUSE = getDataset('mouse_hypo_hfd_gse220533') as Dataset;

/** A track built through geneRow, so its direction and tier are the builder's. */
function track(trackId: string, over: Partial<GeneRowInput> = {}): TrackRow {
  return geneRow({
    trackId,
    label: `${trackId} population`,
    type: 'Glutamatergic',
    logFC: 0.3,
    fdr: 0.6,
    pval: 0.4,
    se: 0.25,
    lowPower: false,
    ...over,
  });
}

// Two research areas: the macaque atlas ('Primate atlas', five tracks, e9
// significant) and the mouse HFD study ('Diet-induced obesity', one track,
// significant). Within an area rows sort by q, and the q = 0.6 ties fall back
// to |log2FC| (e2, then i23, then e3).
function report(): CrossDatasetGeneReport {
  return {
    gene: 'POMC',
    total: 6,
    loaded: 6,
    groups: [
      {
        dataset: MACAQUE,
        contrast: getActiveContrast(MACAQUE),
        tracks: [
          track('e9', { logFC: -1.2, fdr: 0.03, pval: 0.0001 }),
          track('i23'),
          track('e1', { fdr: 0.3, pval: 0.1, lowPower: true }),
          track('e2', { logFC: -0.9 }),
          track('e3', { logFC: 0.1 }),
        ],
      },
      {
        dataset: MOUSE,
        contrast: getActiveContrast(MOUSE),
        tracks: [track('hypothalamus', { logFC: 0.8, fdr: 0.02, pval: 0.001 })],
      },
    ],
  };
}

/** The fixture with nothing reaching the FDR cutoff. */
function nothingSignificant(): CrossDatasetGeneReport {
  const base = report();
  return {
    ...base,
    groups: base.groups.map((group) => ({
      ...group,
      // Raw p too, so no track lands in the nominal tier: nothing at p < 0.05.
      tracks: group.tracks.map((t) => geneRow({ ...t, fdr: Math.max(t.fdr ?? 1, 0.2), pval: Math.max(t.pval, 0.08) })),
    })),
  };
}

/** The fixture with the macaque atlas measured but not significant: a quiet area. */
function quietPrimate(): CrossDatasetGeneReport {
  const base = report();
  const [macaque, mouse] = base.groups;
  return {
    ...base,
    groups: [
      { ...macaque, tracks: macaque.tracks.map((t) => geneRow({ ...t, fdr: Math.max(t.fdr ?? 1, 0.2), pval: Math.max(t.pval, 0.08) })) },
      mouse,
    ],
  };
}

const MACAQUE_CONTRAST = getActiveContrast(MACAQUE);
const MOUSE_CONTRAST = getActiveContrast(MOUSE);
if (!MACAQUE_CONTRAST || !MOUSE_CONTRAST) throw new Error('fixture datasets need an active contrast');

/** The fold phrase the Change cell shows for a log2FC in a comparison's first group. */
function expectedPhrase(logFC: number, caseLabel: string): string {
  const fold = 2 ** Math.abs(logFC);
  return `${fold >= 10 ? fold.toFixed(0) : fold.toFixed(1)}× ${logFC > 0 ? 'higher' : 'lower'} in ${caseLabel}`;
}

type ReportProps = Partial<Parameters<typeof GeneReport>[0]>;

function renderReport(onOpenDataset?: (datasetId: string, trackId?: string) => void, onCompare = vi.fn(), props: ReportProps = {}) {
  return render(
    <GeneReport gene="POMC" selection={DEFAULT_STUDY_SELECTION} onSelectionChange={() => {}} onHome={() => {}} onSearch={() => {}} onSearchGene={() => {}} onOpenDataset={onOpenDataset}
      headerRight={<CompareSetButton onCompare={onCompare} />} {...props} />,
  );
}

/** True when `a` comes before `b` in document order. */
function precedes(a: Element, b: Element): boolean {
  return Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
}

function deSection(): HTMLElement | null {
  return document.querySelector('section.portal-card[data-section="differential-expression"]');
}

/**
 * The differential-expression card, once the report has loaded. The section
 * and its heading render for any gene, through loading and empty states, so
 * this waits for the verdict (or the not-measured note) inside it.
 */
async function findDeCard(): Promise<HTMLElement> {
  return waitFor(() => {
    const section = deSection();
    expect(section?.querySelector('.portal-verdict, .portal-note')).toBeTruthy();
    return section as HTMLElement;
  });
}

/** One table per research area, in page order. */
function deTables(card: HTMLElement): HTMLTableElement[] {
  return [...card.querySelectorAll<HTMLTableElement>('.report-de-areas table.report-de-table')];
}

function areaTable(card: HTMLElement, area: string): HTMLTableElement {
  const table = card.querySelector<HTMLTableElement>(`table.report-de-table[data-area="${area}"]`);
  if (!table) throw new Error(`No table for ${area}`);
  return table;
}

/** The body rows of one table, or of every area table on the page, in order. */
function bodyRows(scope: HTMLElement): HTMLTableRowElement[] {
  // The selector matches against the whole document, so a table scope finds its own rows.
  return [...scope.querySelectorAll<HTMLTableRowElement>('table.report-de-table tbody tr')];
}

/** A row's track label: the population line of its study cell, without its pills. */
function trackLabel(tr: HTMLTableRowElement): string {
  return tr.cells[1].querySelector('.report-de-population')?.textContent ?? '';
}

/** The track label of each row, in order. */
function trackLabels(scope: HTMLElement): string[] {
  return bodyRows(scope).map(trackLabel);
}

/** The row for one track label. */
function rowFor(card: HTMLElement, label: string): HTMLTableRowElement {
  const row = bodyRows(card).find((tr) => trackLabel(tr) === label);
  if (!row) throw new Error(`No row for ${label}`);
  return row;
}

/** An area table's caption parts. */
function captionOf(table: HTMLTableElement) {
  const caption = table.caption as HTMLTableCaptionElement;
  return {
    name: caption.querySelector('.report-de-area-name')?.textContent,
    count: caption.querySelector('.report-de-area-count')?.textContent,
    dirs: caption.querySelector('.report-de-area-dirs')?.textContent ?? null,
  };
}

function moreButton(card: HTMLElement): HTMLButtonElement | null {
  return card.querySelector('button.search-more');
}

beforeEach(() => {
  _resetCompareSetStore();
  REPORT_REF.current = report();
  summaries.loadBaselineTeaser.mockReset().mockResolvedValue(BASELINE);
  // null keeps the reserved condition-pathways slot.
  summaries.loadConditionPathways.mockReset().mockResolvedValue(null);
  // null: the reference atlas cards say they could not load them.
  summaries.loadReferenceAtlases.mockReset().mockResolvedValue(null);
});

describe('GeneReport — differential expression table', () => {
  it('states how many datasets reach significance, with the tallies behind the (?)', async () => {
    renderReport();
    const card = await findDeCard();
    expect(within(card).getByRole('heading', { level: 2 })).toHaveTextContent('Differential expression across studies');
    const verdict = card.querySelector('.portal-verdict');
    // One short line: the area headers carry the per-area tallies.
    expect(verdict?.textContent).toBe('Significant in 2 of 2 studies (FDR < 0.05)');
    expect(verdict?.querySelectorAll('b')).toHaveLength(2);
    // The totals are one (?) away, on the FDR call.
    fireEvent.click(within(card).getByRole('button', { name: 'About this table' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent('2 tracks pass FDR < 0.05 (1 up, 1 down), in 2 research areas.');
  });

  it('reads every change as the first group of the comparison against the second', async () => {
    renderReport();
    const card = await findDeCard();
    // On screen, a compact key on the verdict's line; the sentence is behind the (?).
    const head = card.querySelector('.report-de-head') as HTMLElement;
    const key = head.querySelector('.report-de-key') as HTMLElement;
    expect(key).toHaveTextContent('◀ lower higher ▶ in the first group');
    expect(head.querySelector('.listing-mode')).toBeTruthy();
    expect(card.textContent).not.toMatch(/Each change is/);
    fireEvent.click(within(card).getByRole('button', { name: 'About this table' }));
    const help = screen.getByRole('tooltip');
    expect(help).toHaveTextContent('Each change is POMC in the first group of the comparison (in bold), relative to the second.');
    expect(help.querySelector('b')).toHaveTextContent('first group');
    // The header sits above the area tables. How to read the bars is in the same (?), not under the table.
    expect(precedes(head, deTables(card)[0])).toBe(true);
    const axis = help.querySelector('.report-de-axis') as Element;
    expect(axis).toHaveTextContent('Bars share one ±2 log₂FC axis. Fold change = 2|log₂FC|.');
    expect(card.querySelector('[data-cut]')).toBeNull();
    expect(axis.querySelector('sup')).toHaveTextContent('|log₂FC|');
    expect(card.textContent).not.toMatch(/log₂FC axis/);
  });

  it('draws one table per research area with its own tally, ordered by significant count', async () => {
    renderReport();
    const card = await findDeCard();
    // Both areas have one significant track and one listed row: registry order breaks the tie.
    expect(deTables(card).map((t) => t.dataset.area)).toEqual(['Primate atlas', 'Diet-induced obesity']);
    expect(captionOf(areaTable(card, 'Primate atlas'))).toEqual({ name: 'Primate atlas', count: '1 significant', dirs: '0 up · 1 down' });
    expect(captionOf(areaTable(card, 'Diet-induced obesity'))).toEqual({ name: 'Diet-induced obesity', count: '1 significant', dirs: '1 up · 0 down' });
    expect(trackLabels(areaTable(card, 'Primate atlas'))).toEqual(['e9 population']);
    expect(trackLabels(areaTable(card, 'Diet-induced obesity'))).toEqual(['hypothalamus population']);
    // The column headers are there for assistive technology only.
    for (const table of deTables(card)) {
      expect(table.querySelector('thead')).toHaveClass('portal-sr');
      expect([...table.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual(
        ['Comparison', 'Population and source', 'Effect bar', 'Change', 'FDR and call', 'Study actions'],
      );
    }
  });

  it('names the comparison with its first group in bold and the change as a fold phrase', async () => {
    renderReport();
    const card = await findDeCard();
    const mouse = rowFor(card, 'hypothalamus population');
    expect(mouse).toHaveAttribute('data-significant', 'true');
    const comparison = mouse.cells[0];
    expect(comparison).toHaveClass('report-de-comparison');
    expect(comparison.querySelector('b.report-de-first')).toHaveTextContent(MOUSE_CONTRAST.caseGroup.label);
    expect(comparison).toHaveTextContent(`${MOUSE_CONTRAST.caseGroup.label} vs ${MOUSE_CONTRAST.baseline.label}`);
    // The population leads; species, preparation and accession follow. The study's
    // full name is the cell's title rather than repeated in the row.
    expect(mouse.cells[1].querySelector('.report-de-population')).toHaveTextContent('hypothalamus population');
    expect(mouse.cells[1].querySelector('.report-de-source')?.textContent)
      .toBe(`${MOUSE.organism} · ${MOUSE.preparation} · GSE220533`);
    expect(mouse.cells[1].querySelector('.report-de-source i')).toHaveTextContent(MOUSE.organism);
    expect(mouse.cells[1]).toHaveAttribute('title', MOUSE.name);
    expect(mouse.cells[1]).not.toHaveTextContent(MOUSE.name);
    expect(mouse.cells[2]).toHaveAttribute('aria-hidden', 'true');
    expect(mouse.cells[3].querySelector('.report-de-phrase')).toHaveTextContent(expectedPhrase(0.8, MOUSE_CONTRAST.caseGroup.label));
    expect(mouse.cells[3].querySelector('.report-de-phrase')).toHaveTextContent(/^1\.7× higher in /);
    expect(mouse.cells[3].querySelector('.report-de-fc')?.textContent).toBe('log₂FC +0.80');
    // The FDR is named in the cell, so it is never read as the p-value.
    expect(mouse.cells[4]).toHaveTextContent(/^FDR 0\.020/);
    expect(mouse.cells[4].querySelector('.report-de-qlabel')).toHaveTextContent('FDR');
    // The FDR survivor is labelled under its value.
    expect(mouse.cells[4].querySelector('.report-de-tier')).toHaveTextContent('FDR < 0.05');
    expect(mouse).toHaveAttribute('data-tier', 'fdr');

    const e9 = rowFor(card, 'e9 population');
    expect(e9.cells[0].querySelector('b.report-de-first')).toHaveTextContent(MACAQUE_CONTRAST.caseGroup.label);
    expect(e9.cells[0]).toHaveTextContent(`${MACAQUE_CONTRAST.caseGroup.label} vs ${MACAQUE_CONTRAST.baseline.label}`);
    expect(e9.cells[3].querySelector('.report-de-phrase')).toHaveTextContent(expectedPhrase(-1.2, MACAQUE_CONTRAST.caseGroup.label));
    expect(e9.cells[3].querySelector('.report-de-phrase')).toHaveTextContent(/^2\.3× lower in /);
    expect(e9.cells[3].querySelector('.report-de-fc')?.textContent).toBe('log₂FC -1.20');
  });

  it('rounds large folds to whole numbers and reads a zero change as no change', async () => {
    const base = report();
    REPORT_REF.current = {
      ...base,
      groups: [base.groups[0], {
        ...base.groups[1],
        tracks: [
          track('hypothalamus', { logFC: 4, fdr: 0.001 }),
          track('flat', { logFC: 0, fdr: 0.9 }),
          track('huge', { logFC: 12, fdr: 0.001 }),
        ],
      }],
    };
    renderReport();
    const card = await findDeCard();
    expect(rowFor(card, 'hypothalamus population').querySelector('.report-de-phrase'))
      .toHaveTextContent(`16× higher in ${MOUSE_CONTRAST.caseGroup.label}`);
    expect(rowFor(card, 'huge population').querySelector('.report-de-phrase')).toHaveTextContent('4,096× higher');
    fireEvent.click(moreButton(card) as HTMLButtonElement);
    expect(rowFor(card, 'flat population').querySelector('.report-de-phrase')).toHaveTextContent('No change');
  });

  it('marks a bar that runs past the shared axis, and says what the mark means only then', async () => {
    const base = report();
    REPORT_REF.current = {
      ...base,
      groups: [base.groups[0], {
        ...base.groups[1],
        tracks: [
          track('higher', { logFC: 12.94, fdr: 0.001 }),
          track('lower', { logFC: -8.75, fdr: 0.001 }),
          track('edge', { logFC: 8, fdr: 0.001 }),
        ],
      }],
    };
    renderReport();
    const card = await findDeCard();
    const bar = (label: string) => rowFor(card, `${label} population`).querySelector('.report-de-bar-fill') as HTMLElement;
    // Both fill half the track, so only the arrow says that they are not equal.
    expect(bar('higher').style.width).toBe('50%');
    expect(bar('higher')).toHaveAttribute('data-cut', 'up');
    expect(bar('lower').style.width).toBe('50%');
    expect(bar('lower')).toHaveAttribute('data-cut', 'down');
    // A change of exactly the bound is drawn whole.
    expect(bar('edge')).not.toHaveAttribute('data-cut');
    // In the open, as the mark is on the rows; how to read the bars in general stays behind the (?).
    const cutNote = /A bar with an arrow runs past the shared ±8 axis; the exact value is beside the bar\./;
    expect(within(card).getByText(cutNote)).toHaveClass('portal-note');
    // Without a cut bar nothing explains an arrow that no row shows.
    cleanup();
    REPORT_REF.current = base;
    renderReport();
    expect(within(await findDeCard()).queryByText(/bar with an arrow/)).toBeNull();
  });

  it('finds the table as it was left on Back: all tracks, the closed area and the filters', async () => {
    window.history.replaceState({ hxScrollEntry: 'e1' }, '');
    const first = renderReport();
    let card = await findDeCard();
    fireEvent.click(moreButton(card) as HTMLButtonElement);
    fireEvent.click(within(areaTable(card, 'Diet-induced obesity').caption as HTMLElement).getByRole('button'));
    const filters = card.querySelector('details.report-filters') as HTMLDetailsElement;
    filters.open = true;
    fireEvent(filters, new Event('toggle'));
    // The scroll id the entry carries is kept beside it.
    expect(window.history.state).toMatchObject({ hxScrollEntry: 'e1' });
    first.unmount();

    // The same history entry, as Back lands on it.
    const back = renderReport();
    card = await findDeCard();
    expect(moreButton(card)).toHaveAttribute('aria-expanded', 'true');
    expect(bodyRows(card)).toHaveLength(6);
    expect(areaTable(card, 'Diet-induced obesity').tBodies[0]).toHaveAttribute('hidden');
    expect(areaTable(card, 'Primate atlas').tBodies[0]).not.toHaveAttribute('hidden');
    expect((card.querySelector('details.report-filters') as HTMLDetailsElement).open).toBe(true);
    // Closing the list again is remembered too.
    fireEvent.click(moreButton(card) as HTMLButtonElement);
    back.unmount();
    const again = renderReport();
    expect(moreButton(await findDeCard())).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(moreButton(await findDeCard()) as HTMLButtonElement);
    again.unmount();

    // Another gene on the entry, and a new visit to the same one, start fresh.
    const other = renderReport(undefined, undefined, { gene: 'AGRP' });
    expect(moreButton(await findDeCard())).toHaveAttribute('aria-expanded', 'false');
    other.unmount();
    window.history.pushState(null, '');
    renderReport();
    expect(moreButton(await findDeCard())).toHaveAttribute('aria-expanded', 'false');
  });

  it('names the page in one level-1 heading, the gene', async () => {
    renderReport();
    await findDeCard();
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual(['POMC']);
  });

  it('shows a dash for a comparison it cannot resolve', async () => {
    const base = report();
    REPORT_REF.current = { ...base, groups: [base.groups[0], { ...base.groups[1], contrast: null }] };
    renderReport();
    const card = await findDeCard();
    const mouse = rowFor(card, 'hypothalamus population');
    expect(mouse.cells[0].textContent).toBe('–');
    expect(mouse.cells[0].querySelector('b')).toBeNull();
    expect(mouse.cells[3].querySelector('.report-de-phrase')).toHaveTextContent('1.7× higher in the case group');
  });

  it('toggles between the significant tracks and every measured track, sorted by q within each area', async () => {
    renderReport();
    const card = await findDeCard();
    expect(bodyRows(card).every((tr) => tr.dataset.significant === 'true')).toBe(true);
    // Every measured area has a significant track, so there is no quiet line.
    expect(card.querySelector('.report-de-quiet')).toBeNull();
    const more = moreButton(card) as HTMLButtonElement;
    // The toggle sits at the head of the table, beside the listing choice and
    // above every row it adds or removes, so pressing it never moves it.
    const head = card.querySelector('.report-de-mode') as HTMLElement;
    expect(head.contains(more)).toBe(true);
    expect(within(head).getByRole('button', { name: 'FDR < 0.05' })).toBeTruthy();
    expect(precedes(more, deTables(card)[0])).toBe(true);
    expect(more).toHaveAccessibleName('Show all 6 measured tracks');
    expect(more).toHaveAttribute('aria-expanded', 'false');
    // The axis note, behind the table's (?).
    const axisNote = () => {
      const about = within(card).getByRole('button', { name: 'About this table' });
      fireEvent.click(about);
      const text = document.getElementById(about.getAttribute('aria-controls') ?? '')?.querySelector('.report-de-axis')?.textContent;
      fireEvent.click(about);
      return text;
    };
    const axisBefore = axisNote();
    expect(axisBefore).toMatch(/±\d+ log₂FC axis/);

    fireEvent.click(more);
    // The full list REPLACES the significant-only lead: no row renders twice.
    expect(deTables(card).map((t) => t.dataset.area)).toEqual(['Primate atlas', 'Diet-induced obesity']);
    expect(trackLabels(areaTable(card, 'Primate atlas'))).toEqual([
      'e9 population', 'e1 population', 'e2 population', 'i23 population', 'e3 population',
    ]);
    expect(trackLabels(areaTable(card, 'Diet-induced obesity'))).toEqual(['hypothalamus population']);
    expect(bodyRows(card)).toHaveLength(6);
    // The tally still counts the significant tracks only.
    expect(captionOf(areaTable(card, 'Primate atlas'))).toEqual({ name: 'Primate atlas', count: '1 significant', dirs: '0 up · 1 down' });
    expect(more).toHaveAttribute('aria-expanded', 'true');
    // The same button, its label swapped in place.
    expect(moreButton(card)).toBe(more);
    expect(more).toHaveAccessibleName('Show only the 2 tracks at p < 0.05');
    // The bars' axis is taken over every measured track, so listing them all does not rescale it.
    expect(axisNote()).toBe(axisBefore);

    // Non-significant rows are unmarked and say so beside their log2FC.
    const e1 = rowFor(card, 'e1 population');
    expect(e1).not.toHaveAttribute('data-significant');
    expect(e1).toHaveAttribute('data-tier', 'none');
    expect(e1.querySelector('.report-de-fc')?.textContent).toMatch(/^log₂FC \+0\.30 · p \S+ · n\.s\.$/);
    expect(e1.querySelector('.report-de-tier')).toBeNull();
    expect(rowFor(card, 'e2 population').querySelector('.report-de-phrase'))
      .toHaveTextContent(expectedPhrase(-0.9, MACAQUE_CONTRAST.caseGroup.label));
    expect(rowFor(card, 'e9 population').querySelector('.report-de-fc')?.textContent).toBe('log₂FC -1.20');

    fireEvent.click(more);
    expect(trackLabels(card)).toEqual(['e9 population', 'hypothalamus population']);
    expect(more).toHaveAttribute('aria-expanded', 'false');
  });

  it('names measured areas without a significant track instead of drawing them empty', async () => {
    REPORT_REF.current = quietPrimate();
    renderReport();
    const card = await findDeCard();
    const verdict = card.querySelector('.portal-verdict');
    // Substrings, so the area noun's number agreement is not pinned here.
    expect(verdict).toHaveTextContent('Significant in 1 of 2 studies (FDR < 0.05)');
    fireEvent.click(within(card).getByRole('button', { name: 'About this table' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent('1 track passes FDR < 0.05 (1 up, 0 down), in 1 research area.');
    expect(deTables(card).map((t) => t.dataset.area)).toEqual(['Diet-induced obesity']);
    const quiet = card.querySelector('.report-de-quiet') as HTMLElement;
    expect(quiet.querySelector('.report-de-quiet-label')).toHaveTextContent('No track at p < 0.05');
    // The label, then the quiet areas joined with " · " (one here).
    expect(quiet.querySelector('.report-de-quiet-label')?.nextElementSibling?.textContent).toBe('Primate atlas');
    const more = moreButton(card) as HTMLButtonElement;
    expect(quiet.contains(more)).toBe(false);
    expect(card.querySelector('.report-de-mode')?.contains(more)).toBe(true);
    expect(more).toHaveAccessibleName('Show all 6 measured tracks');

    fireEvent.click(more);
    // The area with a significant track leads the one with more rows.
    expect(deTables(card).map((t) => t.dataset.area)).toEqual(['Diet-induced obesity', 'Primate atlas']);
    expect(captionOf(areaTable(card, 'Primate atlas'))).toEqual({ name: 'Primate atlas', count: '5 measured, none significant', dirs: null });
    expect(trackLabels(areaTable(card, 'Primate atlas'))).toEqual([
      'e9 population', 'e1 population', 'e2 population', 'i23 population', 'e3 population',
    ]);
    expect(bodyRows(areaTable(card, 'Primate atlas')).some((tr) => tr.hasAttribute('data-significant'))).toBe(false);
    expect(card.querySelector('.report-de-quiet-label')).toBeNull();
    expect(more).toHaveAccessibleName('Show only the 1 track at p < 0.05');
    expect(more).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(more);
    expect(deTables(card).map((t) => t.dataset.area)).toEqual(['Diet-induced obesity']);
    expect(card.querySelector('.report-de-quiet-label')?.nextElementSibling?.textContent).toBe('Primate atlas');
  });

  it('lists nominal tracks after the FDR ones, labelled and never counted as significant', async () => {
    const base = report();
    const [macaque, mouse] = base.groups;
    REPORT_REF.current = {
      ...base,
      groups: [{
        ...macaque,
        // e2 and e1 reach raw p < 0.05 without passing FDR; e2 has the lower p.
        tracks: macaque.tracks.map((t) => (t.trackId === 'e2' ? geneRow({ ...t, pval: 0.004 }) : t.trackId === 'e1' ? geneRow({ ...t, pval: 0.03 }) : t)),
      }, mouse],
    };
    renderReport();
    const card = await findDeCard();
    const verdict = card.querySelector('.portal-verdict');
    expect(verdict?.textContent).toBe('Significant in 2 of 2 studies (FDR < 0.05)');
    // The nominal count and the explanation sit behind the toggle's (?), not in the reading flow.
    expect(card.textContent).not.toMatch(/do not pass FDR/);
    fireEvent.click(within(card).getByRole('button', { name: 'About this table' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent('2 more tracks reach p < 0.05 only.');
    expect(screen.getByRole('tooltip')).toHaveTextContent(/marked p < 0\.05 only, and are not corrected for the genes each study tested/);
    // Listed by default: the FDR survivor by q, then the nominal tracks by p.
    expect(trackLabels(areaTable(card, 'Primate atlas'))).toEqual(['e9 population', 'e2 population', 'e1 population']);
    expect(captionOf(areaTable(card, 'Primate atlas'))).toEqual({
      name: 'Primate atlas', count: '1 significant · 2 at p < 0.05 only', dirs: '0 up · 1 down',
    });
    const e2 = rowFor(card, 'e2 population');
    expect(e2).not.toHaveAttribute('data-significant');
    expect(e2).toHaveAttribute('data-tier', 'nominal');
    expect(e2.querySelector('.report-de-fc')?.textContent).toBe('log₂FC -0.90 · p 0.004');
    expect(e2.querySelector('.report-de-tier')).toHaveTextContent('p < 0.05 only');
    // Its FDR and p are each named: FDR 0.600 in the FDR cell, p 0.004 beside log2FC.
    expect(e2.cells[4].textContent).toBe('FDR 0.600p < 0.05 only');
    expect(rowFor(card, 'e9 population').querySelector('.report-de-tier')).toHaveTextContent('FDR < 0.05');
    const more = moreButton(card) as HTMLButtonElement;
    expect(more).toHaveAccessibleName('Show all 6 measured tracks');
    fireEvent.click(more);
    expect(more).toHaveAccessibleName('Show only the 4 tracks at p < 0.05');
    // Uncoloured like a non-significant row: direction colour is for the FDR call only.
    const phraseColor = (label: string) => (rowFor(card, label).querySelector('.report-de-phrase') as HTMLElement).style.color;
    expect(phraseColor('e2 population')).toBe(phraseColor('i23 population'));
    expect(phraseColor('e2 population')).not.toBe(phraseColor('e9 population'));
  });

  it('drops the nominal tier from the listing when switched to FDR only', async () => {
    const base = report();
    const [macaque, mouse] = base.groups;
    REPORT_REF.current = {
      ...base,
      groups: [{
        ...macaque,
        tracks: macaque.tracks.map((t) => (t.trackId === 'e2' ? geneRow({ ...t, pval: 0.004 }) : t)),
      }, mouse],
    };
    renderReport();
    const card = await findDeCard();
    expect(trackLabels(areaTable(card, 'Primate atlas'))).toEqual(['e9 population', 'e2 population']);
    fireEvent.click(within(card).getByRole('button', { name: 'FDR < 0.05' }));
    await waitFor(() => expect(trackLabels(areaTable(card, 'Primate atlas'))).toEqual(['e9 population']));
    expect(captionOf(areaTable(card, 'Primate atlas'))).toEqual({ name: 'Primate atlas', count: '1 significant', dirs: '0 up · 1 down' });
    expect(card.querySelector('.portal-verdict')?.textContent).not.toMatch(/p < 0\.05/);
    const more = moreButton(card) as HTMLButtonElement;
    fireEvent.click(more);
    expect(more).toHaveAccessibleName('Show only the 2 significant tracks');
    // Listed by q in FDR mode; e2 still carries its true label when shown.
    expect(trackLabels(areaTable(card, 'Primate atlas'))).toEqual([
      'e9 population', 'e1 population', 'e2 population', 'i23 population', 'e3 population',
    ]);
    expect(rowFor(card, 'e2 population').querySelector('.report-de-tier')).toHaveTextContent('p < 0.05 only');
  });

  it('explains q behind the (?) for keyboard users and on every row on hover', async () => {
    renderReport();
    const card = await findDeCard();
    expect(card.querySelector('.report-de-head abbr')).toBeNull();
    const help = within(card).getByRole('button', { name: 'About this table' });
    fireEvent.focus(help);
    expect(screen.getByRole('tooltip')).toHaveTextContent(Q_EXPLANATION);
    const rowQ = rowFor(card, 'e9 population').cells[4].querySelector('abbr') as HTMLElement;
    expect(rowQ.title).toBe(Q_EXPLANATION);
    expect(rowQ).not.toHaveAttribute('tabindex');
  });

  it('opens with the nominal tracks when no track passes FDR', async () => {
    const base = nothingSignificant();
    REPORT_REF.current = {
      ...base,
      groups: base.groups.map((g) => ({ ...g, tracks: g.tracks.map((t) => (t.trackId === 'e9' ? geneRow({ ...t, pval: 0.01 }) : t)) })),
    };
    renderReport();
    const card = await findDeCard();
    expect(card.querySelector('.portal-verdict')?.textContent).toBe('Significant in 0 of 2 studies (FDR < 0.05)');
    fireEvent.click(within(card).getByRole('button', { name: 'About this table' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent('No track passes FDR < 0.05. 1 more track reaches p < 0.05 only.');
    expect(trackLabels(card)).toEqual(['e9 population']);
    expect(captionOf(areaTable(card, 'Primate atlas'))).toEqual({ name: 'Primate atlas', count: 'none significant · 1 at p < 0.05 only', dirs: null });
    const quiet = card.querySelector('.report-de-quiet') as HTMLElement;
    expect(quiet.querySelector('.report-de-quiet-label')?.nextElementSibling?.textContent).toBe('Diet-induced obesity');
  });

  it('names a stored symbol behind the (?) and on its row, not in a paragraph', async () => {
    const base = report();
    const [macaque, mouse] = base.groups;
    REPORT_REF.current = { ...base, groups: [macaque, { ...mouse, tracks: mouse.tracks.map((t) => geneRow({ ...t, storedAs: 'Pomc2' })) }] };
    renderReport();
    const card = await findDeCard();
    expect(card.textContent).not.toMatch(/stores? this gene as/);
    const mark = rowFor(card, 'hypothalamus population').querySelector('.report-de-stored') as HTMLElement;
    expect(mark).toHaveTextContent('as Pomc2');
    expect(mark.title).toBe('This study stores the gene as Pomc2, which MGI records as the same gene as POMC.');
    fireEvent.click(within(card).getByRole('button', { name: 'About this table' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      '1 study stores this gene as Pomc2, which MGI records as the same gene as POMC. Their rows are marked as Pomc2.',
    );
  });

  it('marks low-power tracks with a pill', async () => {
    renderReport();
    const card = await findDeCard();
    expect(card.querySelector('.portal-lowpower')).toBeNull();
    fireEvent.click(moreButton(card) as HTMLButtonElement);
    const pills = card.querySelectorAll('td .portal-lowpower');
    expect(pills).toHaveLength(1);
    expect(pills[0]).toHaveTextContent('low power');
    expect(pills[0].closest('tr')).toBe(rowFor(card, 'e1 population'));
    // One sentence, the same wherever the mark is shown: in the row's title, and
    // once in the open under the tables for a reader who cannot hover.
    expect(pills[0]).toHaveAttribute('title', 'Low power: fewer than 3 replicates in an arm. Treat this result as exploratory.');
    const key = card.querySelector('.report-de-lowpower-key')?.closest('.portal-note');
    expect(key).toHaveTextContent('low power Low power: fewer than 3 replicates in an arm. Treat this result as exploratory.');
  });

  it('lists every measured track with a note when nothing is significant', async () => {
    REPORT_REF.current = nothingSignificant();
    renderReport();
    const card = await findDeCard();
    expect(card.querySelector('.portal-verdict')).toHaveTextContent('Significant in 0 of 2 studies (FDR < 0.05)');
    expect(card.querySelector('.portal-verdict')?.textContent).not.toMatch(/up|down/);
    expect(within(card).getByText('No track reaches p < 0.05. Every measured track is listed, lowest p first.')).toBeTruthy();
    // Still grouped by area, the area with more measured tracks first, lowest p first within it.
    expect(deTables(card).map((t) => t.dataset.area)).toEqual(['Primate atlas', 'Diet-induced obesity']);
    expect(trackLabels(areaTable(card, 'Primate atlas'))).toEqual([
      'e9 population', 'e1 population', 'e2 population', 'i23 population', 'e3 population',
    ]);
    expect(captionOf(areaTable(card, 'Primate atlas'))).toEqual({ name: 'Primate atlas', count: '5 measured, none significant', dirs: null });
    expect(captionOf(areaTable(card, 'Diet-induced obesity'))).toEqual({ name: 'Diet-induced obesity', count: '1 measured, none significant', dirs: null });
    expect(bodyRows(card).some((tr) => tr.hasAttribute('data-significant'))).toBe(false);
    expect(bodyRows(card).every((tr) => tr.querySelector('.report-de-fc')?.textContent?.endsWith(' · n.s.'))).toBe(true);
    expect(moreButton(card)).toBeNull();
    expect(card.querySelector('.report-de-quiet')).toBeNull();
  });

  it('counts only datasets that measure the gene, and says so when none does', async () => {
    REPORT_REF.current = { ...report(), groups: report().groups.map((g) => ({ ...g, tracks: [] })) };
    const all = renderReport();
    let card = await findDeCard();
    // With every study in, widening the filters cannot help: the symbol is what is left to check.
    expect(card.querySelector('.portal-note')).toHaveTextContent('POMC is not measured in any of the 2 studies. Check the symbol in Gene nomenclature.');
    all.unmount();

    renderReport(undefined, undefined, { selection: { ...DEFAULT_STUDY_SELECTION, datasetIds: [MACAQUE.id, MOUSE.id] } });
    card = await findDeCard();
    // Not a dead end: the note says what to change and where to check the symbol.
    const note = card.querySelector('.portal-note') as HTMLElement;
    expect(note).toHaveTextContent('POMC is not measured in the selected studies. Widen the study filters above, or check the symbol in Gene nomenclature.');
    expect(within(note).getByRole('link', { name: 'Gene nomenclature' })).toHaveAttribute('href', '#/nomenclature');
    expect(card.querySelector('table')).toBeNull();
  });

  it('names a study that failed to load instead of calling the gene unmeasured there', async () => {
    const [loaded, broken] = report().groups;
    REPORT_REF.current = { ...report(), groups: [loaded, { ...broken, tracks: [], error: true }] };
    renderReport();
    const card = await findDeCard();
    expect(within(card).getByText(
      `Could not load 1 selected study (${broken.dataset.name}). POMC may be measured there.`,
    )).toBeTruthy();
    // Trying again re-runs the report's query.
    expect(within(card).getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(card.querySelector('table')).not.toBeNull();
  });

  it('names three of many studies that failed to load, and folds the full list', async () => {
    const [loaded, broken] = report().groups;
    const many = DATASETS.filter((d) => d.id !== loaded.dataset.id).slice(0, 12)
      .map((dataset) => ({ ...broken, dataset, tracks: [], error: true }));
    const [a, b, c] = many.map((g) => g.dataset.name);
    REPORT_REF.current = { ...report(), groups: [loaded, ...many] };
    renderReport();
    const card = await findDeCard();
    expect(within(card).getByText(
      `Could not load 12 selected studies (${a}, ${b}, ${c} and 9 more). POMC may be measured there.`,
    )).toBeTruthy();
    const fold = within(card).getByText(/Name all 12 studies/).closest('details') as HTMLDetailsElement;
    expect(fold.open).toBe(false);
    expect(Array.from(fold.querySelectorAll('li')).map((li) => li.textContent)).toEqual(many.map((g) => g.dataset.name));
  });

  // A study read in part keeps its rows, and the tracks it could not read
  // are named: the gene may be there, so the rows are not the whole study.
  it('names the tracks a partly read study could not read, beside its rows', async () => {
    const [loaded, partial] = report().groups;
    REPORT_REF.current = { ...report(), groups: [loaded, { ...partial, failedTracks: 2, retryable: true }] };
    renderReport();
    const card = await findDeCard();
    expect(within(card).getByText(
      `Could not load 2 tracks of a selected study (${partial.dataset.name}). POMC may be measured there. The rows below are from the tracks that loaded.`,
    )).toBeTruthy();
    expect(within(card).getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(card.querySelector('table')).not.toBeNull();
  });

  it('does not call the gene unmeasured in a study it read only in part', async () => {
    const partial = report().groups[1];
    REPORT_REF.current = { ...report(), groups: [{ ...partial, tracks: [], failedTracks: 1, retryable: true }] };
    renderReport();
    const card = await findDeCard();
    expect(within(card).queryByText(/not measured in the selected studies/)).toBeNull();
    expect(within(card).getByText('POMC is not measured in the tracks that loaded.')).toBeTruthy();
    expect(within(card).getByText(/^Could not load 1 track of a selected study/)).toBeTruthy();
    // No table, so no "rows below" to point at.
    expect(within(card).queryByText(/rows below/)).toBeNull();
  });

  it('offers no Try again for a study that cannot change on another try', async () => {
    const [loaded, broken] = report().groups;
    REPORT_REF.current = { ...report(), groups: [loaded, { ...broken, tracks: [], error: true, retryable: false }] };
    renderReport();
    const card = await findDeCard();
    expect(within(card).getByText(/^Could not load 1 selected study/)).toBeTruthy();
    expect(within(card).queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('does not call the gene unmeasured when no selected study loaded', async () => {
    const broken = report().groups[1];
    REPORT_REF.current = { ...report(), groups: [{ ...broken, tracks: [], error: true }] };
    renderReport();
    const card = await findDeCard();
    expect(within(card).queryByText(/not measured/)).toBeNull();
    expect(within(card).getByText(/^Could not load 1 selected study/)).toBeTruthy();
  });

  it('narrows the table to the active categories', async () => {
    renderReport(undefined, vi.fn(), { selection: { ...DEFAULT_STUDY_SELECTION, categories: ['Primate atlas'] } });
    const card = await findDeCard();
    expect(card.querySelector('.portal-verdict')).toHaveTextContent('Significant in 1 of 1 studies (FDR < 0.05)');
    expect(deTables(card).map((t) => t.dataset.area)).toEqual(['Primate atlas']);
    expect(trackLabels(card)).toEqual(['e9 population']);
  });

  // The empty states render inside the section, below its study filters, so the
  // control that fixes the selection sits right above the message.
  it('shows the empty state inside the section when no dataset is selected', async () => {
    renderReport(undefined, vi.fn(), { selection: { ...DEFAULT_STUDY_SELECTION, datasetIds: [] } });
    const empty = await screen.findByText('No studies selected.');
    const section = deSection() as HTMLElement;
    expect(section.contains(empty)).toBe(true);
    expect(within(section).getByRole('heading', { level: 2 })).toHaveTextContent('Differential expression across studies');
    const filters = section.querySelector('details.report-filters') as HTMLElement;
    expect(filters).toBeTruthy();
    expect(precedes(filters, empty)).toBe(true);
    expect(section.querySelector('table, .portal-verdict')).toBeNull();
  });

  it('keeps the section and its filters on screen while the report loads', async () => {
    vi.mocked(queryGeneAcrossDatasets).mockImplementationOnce(() => new Promise(() => {}));
    renderReport();
    const loading = await screen.findByText(/^Loading POMC across /);
    const section = deSection() as HTMLElement;
    expect(section.contains(loading)).toBe(true);
    expect(within(section).getByRole('heading', { level: 2 })).toHaveTextContent('Differential expression across studies');
    expect(precedes(section.querySelector('details.report-filters') as Element, loading)).toBe(true);
    expect(section.querySelector('table, .portal-verdict')).toBeNull();
  });

  // A study-filter tick must not wipe the table to a spinner: the previous
  // result stays, narrowed to the new selection at once and marked as updating.
  it('keeps the results on screen, narrowed, while a new selection loads', async () => {
    function Harness() {
      const [selection, setSelection] = useState(DEFAULT_STUDY_SELECTION);
      return <GeneReport gene="POMC" selection={selection} onSelectionChange={setSelection} onHome={() => {}} onSearch={() => {}} onSearchGene={() => {}} />;
    }
    render(<Harness />);
    const card = await findDeCard();
    expect(deTables(card).length).toBeGreaterThan(1);
    vi.mocked(queryGeneAcrossDatasets).mockImplementationOnce(() => new Promise(() => {}));
    const filters = card.querySelector('details.report-filters') as HTMLElement;
    fireEvent.click(within(filters).getByRole('button', { name: /^Primate atlas / }));
    expect(screen.queryByText(/^Loading POMC across /)).toBeNull();
    expect(deTables(card).map((t) => t.dataset.area)).toEqual(['Primate atlas']);
    expect(card.querySelector('.report-results')).toHaveAttribute('aria-busy', 'true');
  });

  it('resets to every study at once and offers the selection back', async () => {
    function Harness() {
      const [selection, setSelection] = useState({ ...DEFAULT_STUDY_SELECTION, categories: ['Primate atlas'] as typeof DEFAULT_STUDY_SELECTION.categories });
      return <GeneReport gene="POMC" selection={selection} onSelectionChange={setSelection} onHome={() => {}} onSearch={() => {}} onSearchGene={() => {}} />;
    }
    render(<Harness />);
    const card = await findDeCard();
    const filters = card.querySelector('details.report-filters') as HTMLElement;
    fireEvent.click(within(filters).getByRole('button', { name: /^All studies / }));
    expect(within(filters).getByRole('button', { name: /^Primate atlas / })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(await within(card).findByRole('button', { name: /Undo/ }));
    await waitFor(() => expect(within(filters).getByRole('button', { name: /^Primate atlas / })).toHaveAttribute('aria-pressed', 'true'));
  });

  it('withdraws the reset Undo once the selection changes again', async () => {
    // Undoing would throw the later change away, so the stale offer leaves.
    function Harness() {
      const [selection, setSelection] = useState({ ...DEFAULT_STUDY_SELECTION, categories: ['Primate atlas'] as typeof DEFAULT_STUDY_SELECTION.categories });
      return <GeneReport gene="POMC" selection={selection} onSelectionChange={setSelection} onHome={() => {}} onSearch={() => {}} onSearchGene={() => {}} />;
    }
    render(<Harness />);
    const card = await findDeCard();
    const filters = card.querySelector('details.report-filters') as HTMLElement;
    fireEvent.click(within(filters).getByRole('button', { name: /^All studies / }));
    await within(card).findByRole('button', { name: /Undo/ });
    fireEvent.click(within(filters).getByRole('button', { name: /^Primate atlas / }));
    await waitFor(() => expect(within(card).queryByRole('button', { name: /Undo/ })).toBeNull());
  });

  it('reports a failed query inside the section', async () => {
    vi.mocked(queryGeneAcrossDatasets).mockImplementationOnce(async () => { throw new Error('offline'); });
    renderReport();
    const [message] = await screen.findAllByText('Could not load cross-dataset data.');
    const section = deSection() as HTMLElement;
    expect(section.contains(message)).toBe(true);
    expect(section.querySelector('table, .portal-verdict')).toBeNull();
  });

  it('shows the empty state when the selection leaves no result groups', async () => {
    renderReport(undefined, vi.fn(), { selection: { ...DEFAULT_STUDY_SELECTION, categories: ['Aging'] } });
    const empty = await screen.findByText('No results for this selection.');
    const section = deSection() as HTMLElement;
    expect(section.contains(empty)).toBe(true);
    expect(section.querySelector('table, .portal-verdict')).toBeNull();
  });

  // The datasets are not interchangeable — eleven species, several platforms, a
  // dozen perturbations — so the report never combines them. Every number on the
  // page belongs to the one dataset it came from.
  it('never renders a pooled row, diamond or cross-dataset q', async () => {
    const { container } = renderReport();
    const card = await findDeCard();
    fireEvent.click(moreButton(card) as HTMLButtonElement);
    expect(within(card).queryByText(/^Pooled/)).toBeNull();
    expect(within(card).queryByText(/meta-analysis/i)).toBeNull();
    expect(within(card).queryByText(/^I² =/)).toBeNull();
    expect(container.textContent).not.toContain('q = ');
    expect(bodyRows(card)).toHaveLength(6);
  });
});

describe('GeneReport — folding research areas', () => {
  /** An area's header toggle and the body it controls. */
  function fold(table: HTMLTableElement) {
    const toggle = (table.caption as HTMLTableCaptionElement).querySelector('button.report-de-caption') as HTMLButtonElement;
    const body = table.tBodies[0];
    return { toggle, body, lead: () => toggle.querySelector('.report-de-area-lead')?.textContent ?? null };
  }

  it('opens every area with a significant track and folds it from its header', async () => {
    renderReport();
    const card = await findDeCard();
    for (const table of deTables(card)) {
      const { toggle, body, lead } = fold(table);
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      expect(toggle).toHaveAttribute('aria-controls', body.id);
      expect(body).not.toHaveAttribute('hidden');
      expect(lead()).toBeNull();
    }

    const dio = areaTable(card, 'Diet-induced obesity');
    const { toggle, body, lead } = fold(dio);
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(body).toHaveAttribute('hidden');
    expect(dio.tHead).toHaveAttribute('hidden');
    // Folded, the header still names the area, its tally and what leads it.
    expect(captionOf(dio)).toEqual({ name: 'Diet-induced obesity', count: '1 significant', dirs: '1 up · 0 down' });
    expect(lead()).toBe(`Top: ${expectedPhrase(0.8, MOUSE_CONTRAST.caseGroup.label)}`);
    // The other area is untouched.
    expect(fold(areaTable(card, 'Primate atlas')).toggle).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(body).not.toHaveAttribute('hidden');
    expect(lead()).toBeNull();
  });

  it('starts an area with no significant track folded once Show all lists it', async () => {
    REPORT_REF.current = quietPrimate();
    renderReport();
    const card = await findDeCard();
    fireEvent.click(moreButton(card) as HTMLButtonElement);
    const primate = fold(areaTable(card, 'Primate atlas'));
    expect(primate.toggle).toHaveAttribute('aria-expanded', 'false');
    expect(primate.body).toHaveAttribute('hidden');
    // Its lead is the lowest-q track, e9.
    expect(primate.lead()).toBe(`Top: ${expectedPhrase(-1.2, MACAQUE_CONTRAST.caseGroup.label)}`);
    expect(fold(areaTable(card, 'Diet-induced obesity')).toggle).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(primate.toggle);
    expect(primate.body).not.toHaveAttribute('hidden');
    expect(trackLabels(areaTable(card, 'Primate atlas'))).toHaveLength(5);
  });

  it('keeps every area open when nothing is significant', async () => {
    REPORT_REF.current = nothingSignificant();
    renderReport();
    const card = await findDeCard();
    expect(deTables(card).map((t) => fold(t).toggle.getAttribute('aria-expanded'))).toEqual(['true', 'true']);
  });
});

describe('GeneReport — table row actions', () => {
  it('reaches the library record through Info without inline QC or source links', async () => {
    renderReport();
    const card = await findDeCard();
    const actions = rowFor(card, 'hypothalamus population').querySelector('.report-de-actions') as HTMLElement;
    const info = within(actions).getByRole('link', { name: `More information about ${MOUSE.name}` });
    expect(info).toHaveTextContent('Info');
    expect(info).toHaveAttribute('href', '#/library/mouse_hypo_hfd_gse220533');
    const areas = card.querySelector('.report-de-areas') as HTMLElement;
    expect(within(areas).queryByRole('link', { name: /Verification evidence|GSE220533|PMID/ })).toBeNull();
    // The study filters (inside this section) name the quality checks; the tables do not.
    expect(areas.textContent).not.toMatch(/Pipeline QC|Experimental design|Author concordance/);
  });

  it('opens each row at its own track on a plain click', async () => {
    const onOpenDataset = vi.fn();
    renderReport(onOpenDataset);
    const card = await findDeCard();
    const mouse = within(rowFor(card, 'hypothalamus population')).getByTitle(`Open ${MOUSE.name}, hypothalamus population, in the explorer with POMC selected`);
    expect(mouse).toHaveTextContent('Open →');
    // The row's own comparison, with the gene selected: the href says what the click does.
    const mouseFocus = { contrastId: getActiveContrast(MOUSE)?.id ?? null, genes: ['POMC'] };
    expect(mouse).toHaveAttribute('href', routeHref({
      view: 'explorer', datasetId: 'mouse_hypo_hfd_gse220533', trackId: 'hypothalamus', analysis: openingAnalysis({ ...mouseFocus, chartScale: 'native' }),
    }));
    fireEvent.click(mouse);
    expect(onOpenDataset).toHaveBeenLastCalledWith('mouse_hypo_hfd_gse220533', 'hypothalamus', mouseFocus);

    fireEvent.click(moreButton(card) as HTMLButtonElement);
    const i23 = within(rowFor(card, 'i23 population')).getByTitle(`Open ${MACAQUE.name}, i23 population, in the explorer with POMC selected`);
    const i23Focus = { contrastId: getActiveContrast(MACAQUE)?.id ?? null, genes: ['POMC'] };
    expect(i23).toHaveAttribute('href', routeHref({
      view: 'explorer', datasetId: 'macaque_snrna', trackId: 'i23', analysis: openingAnalysis({ ...i23Focus, chartScale: 'native' }),
    }));
    fireEvent.click(i23);
    expect(onOpenDataset).toHaveBeenLastCalledWith('macaque_snrna', 'i23', i23Focus);
  });

  it('leaves a modified click to the browser', async () => {
    const onOpenDataset = vi.fn();
    renderReport(onOpenDataset);
    const card = await findDeCard();
    fireEvent.click(within(rowFor(card, 'e9 population')).getByTitle(/^Open .* in the explorer with POMC selected$/), { ctrlKey: true });
    expect(onOpenDataset).not.toHaveBeenCalled();
  });

  it('omits Open when no navigation handler is wired, keeping Info', async () => {
    renderReport(undefined);
    const card = await findDeCard();
    expect(within(card).queryByTitle(/^Open .* in the explorer/)).toBeNull();
    expect(within(card).queryByText('Open →')).toBeNull();
    expect(card.querySelectorAll('.report-de-actions a')).toHaveLength(2);
  });

  it('adds the row\'s own track to the shared compare set and opens their comparison from the header', async () => {
    const onCompare = vi.fn();
    renderReport(undefined, onCompare);
    const card = await findDeCard();
    const mouseRow = rowFor(card, 'hypothalamus population');
    fireEvent.click(within(mouseRow).getByRole('button', { name: `Add ${MOUSE.name}, hypothalamus population to compare set` }));
    // The row's track, not the dataset's default track.
    expect(getSnapshot()).toEqual([{ datasetId: MOUSE.id, trackId: 'hypothalamus' }]);
    expect(within(mouseRow).getByRole('button', { name: `Remove ${MOUSE.name}, hypothalamus population from compare set` }))
      .toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(moreButton(card) as HTMLButtonElement);
    fireEvent.click(within(rowFor(card, 'i23 population')).getByRole('button', { name: `Add ${MACAQUE.name}, i23 population to compare set` }));
    expect(getSnapshot()).toEqual([
      { datasetId: MOUSE.id, trackId: 'hypothalamus' },
      { datasetId: MACAQUE.id, trackId: 'i23' },
    ]);
    // Another track of the same dataset is its own column.
    expect(within(rowFor(card, 'e9 population')).getByRole('button', { name: /^Add .* to compare set$/ }))
      .toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(screen.getByRole('button', { name: 'Compare set, 2 studies' }));
    fireEvent.click(screen.getByRole('button', { name: /Compare 2/ }));
    expect(onCompare).toHaveBeenCalledWith(getSnapshot());

    fireEvent.click(within(rowFor(card, 'hypothalamus population')).getByRole('button', { name: /^Remove .* from compare set$/ }));
    expect(getSnapshot()).toEqual([{ datasetId: MACAQUE.id, trackId: 'i23' }]);
  });
});

describe('GeneReport — expression and context cards', () => {
  it('shows baseline expression before the table and opens a source in place', async () => {
    const { container } = renderReport();
    const table = await findDeCard();
    const cards = container.querySelector('.report-gene-cards:not(.report-gene-cards--after)') as HTMLElement;
    const baseline = await waitFor(() => {
      const section = cards.querySelector('[data-section="baseline-expression"]') as HTMLElement;
      expect(within(section).getByText('ARC POMC')).toBeTruthy();
      return section;
    });
    expect(within(baseline).getByText('813')).toBeTruthy();
    expect(summaries.loadBaselineTeaser).toHaveBeenCalledWith('POMC');
    expect(cards.querySelector('[data-lane]')).toBeNull();
    // The atlases resolve to nothing here, so the human column says so once
    // instead of drawing an empty block per atlas.
    const human = cards.querySelector('[data-section="reference-atlases"]') as HTMLElement;
    expect(await within(human).findByText('Could not load the reference atlases.')).toBeTruthy();
    expect(human.querySelector('[data-section="single-cell-human"]')).toBeNull();
    expect(summaries.loadReferenceAtlases).toHaveBeenCalledWith('POMC');
    // Expression cards, then the DE section with its study filters inside it.
    const filters = container.querySelector('details.report-filters') as HTMLElement;
    expect(table.contains(filters)).toBe(true);
    expect(precedes(baseline, filters)).toBe(true);
    expect(precedes(baseline, table)).toBe(true);
    expect(precedes(filters, deTables(table)[0])).toBe(true);

    // A source tile opens that source's survey inside the card.
    fireEvent.click(within(cards).getByRole('button', { name: 'Every source group' }));
    expect(cards.querySelector('[data-drill="neuroseq"]')).toBeTruthy();
  });

  it('offers the way straight to the cross-study table from under the gene\'s name', async () => {
    renderReport();
    const card = await findDeCard();
    fireEvent.click(screen.getByRole('button', { name: /^Jump to differential expression/ }));
    // Focus lands on the table's heading, so a keyboard reader continues from there.
    expect(within(card).getByRole('heading', { level: 2 })).toHaveFocus();
  });

  it('holds the same search box as the hub, showing the gene the page is on', async () => {
    const onSearch = vi.fn();
    renderReport(undefined, vi.fn(), { onSearch });
    await findDeCard();
    const form = screen.getByRole('search', { name: 'Search genes and pathways' });
    expect(form).toHaveClass('usearch--report');
    const box = within(form).getByRole('combobox', { name: 'Search genes and pathways across all studies' });
    expect(box).toHaveValue('POMC');
    // Typed text goes to the results page, where a name or an alias is resolved.
    fireEvent.change(box, { target: { value: 'oxytocin' } });
    fireEvent.submit(form);
    expect(onSearch).toHaveBeenCalledWith('oxytocin');
  });

  it('leaves out the context cards unless the pathway page handler is wired', async () => {
    const { container } = renderReport();
    await findDeCard();
    expect(container.querySelector('[data-cards="context"]')).toBeNull();
    expect(container.querySelector('.report-gene-cards--after')).toBeNull();
    expect(summaries.loadConditionPathways).not.toHaveBeenCalled();
  });

  it('follows the selected studies in the context cards after the table', async () => {
    const { container } = renderReport(undefined, vi.fn(), { onOpenPathway: vi.fn() });
    const table = await findDeCard();
    await waitFor(() => expect(summaries.loadConditionPathways).toHaveBeenCalled());
    const context = container.querySelector('[data-cards="context"]') as HTMLElement;
    expect(context.closest('.report-gene-cards--after')).toBeTruthy();
    // An index that cannot answer (null) and a build without co-expression
    // leave their cards out rather than holding "coming soon" slots.
    expect(context.querySelector('[data-section="condition-pathways"]')).toBeNull();
    expect(context.querySelector('.hm-coexpression')).toBeNull();
    expect(precedes(table, context)).toBe(true);

    expect(summaries.loadConditionPathways).toHaveBeenCalled();
    const [symbol, studies] = summaries.loadConditionPathways.mock.lastCall as [string, Dataset[]];
    expect(symbol).toBe('POMC');
    expect(studies.map((d) => d.id)).toEqual(expect.arrayContaining([MACAQUE.id, MOUSE.id]));
  });
});

describe('GeneReport — table expression preview', () => {
  beforeEach(() => {
    // No bundle is reachable: the preview opens and reports that, without the network.
    _resetBundleCache();
    _resetTrackCache();
    _setBundleTransport(async () => ({ status: 'load-failed' }));
    return () => { _setBundleTransport(null); _resetBundleCache(); _resetTrackCache(); };
  });

  function previewTrigger(row: HTMLElement): HTMLButtonElement {
    return within(row).getByRole('button', { name: /^Preview POMC expression in / }) as HTMLButtonElement;
  }

  it('wraps each row\'s change in the preview trigger and opens it on focus', async () => {
    renderReport();
    const card = await findDeCard();
    const row = rowFor(card, 'hypothalamus population');
    const trigger = previewTrigger(row);
    expect(trigger).toHaveClass('report-effect-trigger');
    expect(trigger).toHaveAccessibleName(`Preview POMC expression in ${MOUSE.name}, hypothalamus population; log2 fold change +0.80`);
    // The Change cell: the fold phrase and the log2FC both sit inside the trigger.
    expect(trigger.closest('td')).toBe(row.cells[3]);
    expect(trigger.querySelector('.report-de-phrase')).toHaveTextContent(expectedPhrase(0.8, MOUSE_CONTRAST.caseGroup.label));
    expect(trigger.querySelector('.report-de-fc')).toHaveTextContent('log₂FC +0.80');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    fireEvent.focus(trigger);
    const preview = await screen.findByRole('region', { name: 'POMC expression preview' });
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(within(preview).getByText(MOUSE.name)).toBeTruthy();
    expect(within(preview).getByText('hypothalamus population')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'POMC expression preview' })).toBeNull();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  it('opens on hover from a row of the full list and closes on Escape', async () => {
    renderReport();
    const card = await findDeCard();
    fireEvent.click(moreButton(card) as HTMLButtonElement);
    const trigger = previewTrigger(rowFor(card, 'i23 population'));
    fireEvent.mouseEnter(trigger);
    const preview = await screen.findByRole('region', { name: 'POMC expression preview' });
    expect(within(preview).getByText(MACAQUE.name)).toBeTruthy();
    expect(within(preview).getByText('i23 population')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'POMC expression preview' })).toBeNull();
  });
});
