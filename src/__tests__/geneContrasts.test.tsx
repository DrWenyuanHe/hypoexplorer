// A gene under each study's other comparisons (data/geneContrasts), from the
// query index or from the study's own bundles, and the gene page's block that
// lists them (crossdataset/OtherComparisons).
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { defineDataset } from '../data/datasets';
import { geneRow } from '../data/crossDatasetRows';
import { encodeContrastGeneRow, indexKey } from '../data/queryWire';
import { openingAnalysis } from '../explorer/explorerSession';
import type { Dataset, DatasetGroup, RawTrack } from '../types';

const loadDatasetMeta = vi.hoisted(() => vi.fn());
const loadTrack = vi.hoisted(() => vi.fn());
const openQueryIndex = vi.hoisted(() => vi.fn());
vi.mock('../data/loadDatasetMeta', async (importOriginal) => ({
  ...(await importOriginal() as Record<string, unknown>), loadDatasetMeta,
}));
vi.mock('../data/loadTrack', async (importOriginal) => ({
  ...(await importOriginal() as Record<string, unknown>), loadTrack,
}));
vi.mock('../data/queryIndex', async (importOriginal) => ({
  ...(await importOriginal() as Record<string, unknown>), openQueryIndex,
}));

const { geneContrastsFromBundles, geneContrastsViaIndex, otherContrasts } = await import('../data/geneContrasts');
const { OtherComparisons } = await import('../crossdataset/OtherComparisons');

const STUDY: Dataset = defineDataset({
  id: 'multi_study',
  category: 'Diet-induced obesity',
  name: 'Synthetic multi-comparison study',
  organism: 'Mus musculus',
  modality: 'bulk RNA-seq',
  region: 'Whole hypothalamus',
  perturbation: 'Diet & obesity',
  preparation: 'Bulk tissue',
  featureType: 'gene',
  featureLabel: 'Gene',
  supportsPathways: false,
  citation: 'Synthetic fixture',
  isDefault: false,
  defaultTrack: 'a',
  trackCategoryOrder: ['Tissue'],
  groups: [
    { key: 'control', label: 'Control', color: '#3775BA' },
    { key: 'case', label: 'HFD', color: '#B64342' },
    { key: 'fast', label: 'Fasted', color: '#2E7D32' },
  ],
  contrasts: [
    { id: 'main', baseline: 'control', case: 'case', isDefault: true },
    { id: 'fasting', baseline: 'control', case: 'fast' },
  ],
});

/** The study's group as the table above holds it: track a's default-comparison row. */
const GROUP: DatasetGroup = {
  dataset: STUDY,
  contrast: null,
  tracks: [geneRow({
    trackId: 'a', label: 'Arcuate', type: 'Tissue', logFC: 0.5, fdr: 0.3, pval: 0.1, se: 0.2, lowPower: false,
  })],
};

beforeEach(() => {
  loadDatasetMeta.mockReset();
  loadTrack.mockReset();
  openQueryIndex.mockReset();
});

describe('otherContrasts', () => {
  it('is every declared comparison but the default', () => {
    expect(otherContrasts(STUDY).map((c) => c.id)).toEqual(['fasting']);
  });
});

describe('geneContrastsFromBundles', () => {
  it("reads each track's explicit table for each other comparison, and nothing from the default's", async () => {
    loadDatasetMeta.mockResolvedValue({ populations: ['a', 'b'], labels: { a: 'Arcuate', b: 'PVH' }, types: {} });
    loadTrack.mockImplementation((_ds: Dataset, trackId: string): Promise<RawTrack> => Promise.resolve({
      de: [{ gene: 'Per1', logFC: 0.5, PValue: 0.1, FDR: 0.3 }],
      // Track b carries no table for the other comparison: no row, never the default's.
      ...(trackId === 'a' ? { deByContrast: { fasting: [{ gene: 'per1', logFC: -2, PValue: 0.0001, FDR: 0.001 }] } } : {}),
    } as unknown as RawTrack));
    const [fasting] = await geneContrastsFromBundles('PER1', GROUP);
    expect(fasting.contrast.id).toBe('fasting');
    expect(fasting.tracks).toHaveLength(1);
    expect(fasting.tracks[0]).toMatchObject({ trackId: 'a', label: 'Arcuate', logFC: -2, fdr: 0.001, significant: true });
  });
});

describe('geneContrastsViaIndex', () => {
  const handle = (contrasts: Array<{ ds: string; id: string }>, rows: Record<string, unknown[]>) => ({
    contrastGenes: { shards: 256, contrasts },
    answers: () => ({ ok: true, problems: [] }),
    tracksOf: () => [{ idx: 7, entry: { ds: STUDY.id, trackId: 'a', label: 'Arcuate', type: 'Tissue', lowPower: false } }],
    contrastGeneRows: (key: string) => Promise.resolve(rows[key] ?? []),
  });

  it("answers for a study whose every other comparison the index lists", async () => {
    openQueryIndex.mockResolvedValue(handle([{ ds: STUDY.id, id: 'fasting' }], {
      [indexKey('Per1')]: [encodeContrastGeneRow({ trackIdx: 7, contrastIdx: 0, logFC: 1.2, pval: 0.01, fdr: 0.2, se: 0.3 })],
    }));
    const answer = await geneContrastsViaIndex('PER1', [GROUP]);
    expect(answer?.get(STUDY.id)?.[0].tracks[0]).toMatchObject({ trackId: 'a', logFC: 1.2, fdr: 0.2, tier: 'nominal' });
  });

  it('leaves a study the index does not cover to its bundles, and has nothing without the family', async () => {
    openQueryIndex.mockResolvedValue(handle([], {}));
    expect((await geneContrastsViaIndex('PER1', [GROUP]))?.has(STUDY.id)).toBe(false);
    openQueryIndex.mockResolvedValue({ ...handle([], {}), contrastGenes: null });
    expect(await geneContrastsViaIndex('PER1', [GROUP])).toBeNull();
  });
});

describe('OtherComparisons', () => {
  it("lists a study's other comparisons when the reader opens it, each opening its own comparison", async () => {
    openQueryIndex.mockResolvedValue(null);
    loadDatasetMeta.mockResolvedValue({ populations: ['a'], labels: { a: 'Arcuate' }, types: {} });
    loadTrack.mockResolvedValue({
      de: [], deByContrast: { fasting: [{ gene: 'Per1', logFC: -2, PValue: 0.0001, FDR: 0.001 }] },
    } as unknown as RawTrack);
    const open = vi.fn((_ds: Dataset, contrast: { id: string }) => <button type="button">Open {contrast.id}</button>);
    const { container } = render(
      <OtherComparisons page="gene:PER1" gene="PER1" groups={[GROUP]} phrase={(t) => `logFC ${t.logFC}`} openLink={open} />,
    );
    expect(screen.getByText('Other comparisons in these studies')).toBeInTheDocument();
    // Nothing is downloaded until the study is opened.
    await waitFor(() => expect(openQueryIndex).toHaveBeenCalled());
    expect(loadTrack).not.toHaveBeenCalled();

    const fold = container.querySelector('details') as HTMLDetailsElement;
    expect(within(fold).getByText('1 more comparison')).toBeInTheDocument();
    fold.open = true;
    fireEvent(fold, new Event('toggle'));
    await within(fold).findByText('Fasted');
    expect(loadTrack).toHaveBeenCalledTimes(1);
    expect(within(fold).getByText('Open fasting')).toBeInTheDocument();
    expect(within(fold).getByText(/1/, { selector: 'b' })).toBeInTheDocument();
  });

  /** The one study's fold, opened as a click opens it. */
  const openFold = (container: HTMLElement) => {
    const fold = container.querySelector('details') as HTMLDetailsElement;
    fold.open = true;
    fireEvent(fold, new Event('toggle'));
    return fold;
  };
  const bundles = () => {
    loadDatasetMeta.mockResolvedValue({ populations: ['a'], labels: { a: 'Arcuate' }, types: {} });
    loadTrack.mockResolvedValue({
      de: [], deByContrast: { fasting: [{ gene: 'Per1', logFC: -2, PValue: 0.0001, FDR: 0.001 }] },
    } as unknown as RawTrack);
  };

  it("loads a study opened while the index was being read from its own files when the index fails", async () => {
    bundles();
    let fail = (_error: Error) => {};
    openQueryIndex.mockReturnValue(new Promise((_resolve, reject) => { fail = reject; }));
    const { container } = render(<OtherComparisons page="gene:PER1" gene="PER1" groups={[GROUP]} phrase={(t) => `logFC ${t.logFC}`} />);
    const fold = openFold(container);
    expect(within(fold).getByText(/^Loading PER1 under/)).toBeInTheDocument();
    expect(loadTrack).not.toHaveBeenCalled();
    fail(new Error('refused'));
    await within(fold).findByText('Fasted');
    expect(loadTrack).toHaveBeenCalledTimes(1);
  });

  it('downloads nothing for a study left closed when the index has no answer', async () => {
    bundles();
    openQueryIndex.mockResolvedValue(null);
    const { container } = render(<OtherComparisons page="gene:PER1" gene="PER1" groups={[GROUP]} phrase={() => ''} />);
    await act(async () => {});
    expect((container.querySelector('details') as HTMLDetailsElement).open).toBe(false);
    expect(loadTrack).not.toHaveBeenCalled();
  });

  it('finds an opened study open again on Back, with its rows', async () => {
    bundles();
    openQueryIndex.mockResolvedValue(null);
    const props = { page: 'gene:PER1', gene: 'PER1', groups: [GROUP], phrase: () => 'changed' };
    const first = render(<OtherComparisons {...props} />);
    await act(async () => {});
    await within(openFold(first.container)).findByText('Fasted');
    first.unmount();
    const back = render(<OtherComparisons {...props} />);
    const fold = back.container.querySelector('details') as HTMLDetailsElement;
    expect(fold.open).toBe(true);
    expect(await within(fold).findByText('Fasted')).toBeInTheDocument();
  });

  it('renders nothing when no selected study has another comparison', () => {
    const single = { ...GROUP, dataset: { ...STUDY, contrasts: [STUDY.contrasts[0]] } as Dataset };
    const { container } = render(<OtherComparisons page="gene:PER1" gene="PER1" groups={[single]} phrase={() => ''} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('openingAnalysis', () => {
  it('opens one comparison with the genes selected and every other setting at its default', () => {
    const analysis = openingAnalysis({ contrastId: 'fasting', genes: ['Per1', 'Per1'] });
    expect(analysis).toMatchObject({ version: 1, contrastId: 'fasting', genes: ['Per1'] });
    expect(analysis.volcano).toEqual({ metric: 'pval', logFCThresh: 0, sigThresh: 2 });
    expect(analysis).not.toHaveProperty('chartScale');
  });
});
