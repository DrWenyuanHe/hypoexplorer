import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { QCTab } from '../qc/QCTab';
import { getActiveContrast } from '../data/contrasts';
import type { Dataset, DatasetMeta } from '../types';

// Candidate #4 ("QCTab de-macaque"): QCTab must take its arm labels from the
// active contrast, its track noun from the manifest, and hide the FGSEA +
// composition sections for datasets that don't have that data — instead of
// hardcoding "n Normal / n Obese", "populations", and an always-on FGSEA table.

const noop = () => {};
const ths = (c: HTMLElement) => [...c.querySelectorAll('th')].map(t => t.textContent!.replace(/[↑↓\s]+$/, ''));
const h3s = (c: HTMLElement) => [...c.querySelectorAll('h3')].map(h => h.textContent);

const bulkDataset = {
  trackNoun: 'track',
  supportsPathways: false,
  modality: 'bulk RNA-seq',
  groups: [
    { key: 'chow', label: 'Chow', color: '#3775BA' },
    { key: 'hfd', label: 'HFD', color: '#B64342' },
  ],
  contrasts: [{ id: 'hfd_vs_chow', baseline: 'chow', case: 'hfd', isDefault: true }],
} as unknown as Dataset;
const bulkMeta = {
  populations: ['whole'],
  labels: { whole: 'Whole hypothalamus' },
  qcFlags: { whole: { is3v3: false, nNormal: 7, nObese: 8, minCells: 0, status: 'ok' } },
  qaReportFilenames: {},
} as unknown as DatasetMeta;
const emptyQc = { runStatus: [], deSummary: [], fgseaSummary: [], composition: {} };

describe('QCTab — de-macaque labels + section gating', () => {
  it('bulk dataset: arm labels + track noun come from the manifest/contrast', () => {
    const { container } = render(
      <QCTab onSelectTrack={noop} qcData={emptyQc} meta={bulkMeta}
        dataset={bulkDataset} contrast={getActiveContrast(bulkDataset)} />
    );
    const headers = ths(container);
    expect(headers).toContain('n Chow');
    expect(headers).toContain('n HFD');
    expect(headers).not.toContain('n Normal');
    expect(headers).not.toContain('n Obese');
    // Track-ID column header uses the manifest noun, capitalised.
    expect(headers).toContain('Track');
    expect(headers).not.toContain('Pop');
    // Sizes heading follows the noun.
    expect(h3s(container)).toContain('Per-track sample sizes');
    expect(h3s(container)).not.toContain('Per-population sample sizes');
  });

  it('bulk dataset: FGSEA + composition sections are hidden', () => {
    const { container } = render(
      <QCTab onSelectTrack={noop} qcData={emptyQc} meta={bulkMeta}
        dataset={bulkDataset} contrast={getActiveContrast(bulkDataset)} />
    );
    const headings = h3s(container);
    expect(headings).not.toContain('FGSEA summary');     // supportsPathways: false
    expect(headings).not.toContain('Cell composition');  // no composition data
    // The still-relevant sections remain.
    expect(headings).toContain('Run status');
    expect(headings).toContain('DE summary');
    expect(headings).toContain('QA reports');
  });

  it('a study with pathways but no stored summary has no empty FGSEA section, and every design is written out', () => {
    const dataset = { ...bulkDataset, supportsPathways: true } as unknown as Dataset;
    const tab = (qcData: Record<string, unknown>, flags = { nNormal: 199, nObese: 192, minCells: 0 }) => render(
      <QCTab onSelectTrack={noop} qcData={qcData} meta={{ ...bulkMeta, qcFlags: { whole: flags } } as unknown as DatasetMeta}
        dataset={dataset} contrast={getActiveContrast(dataset)} />
    ).container;
    const empty = tab(emptyQc);
    expect(h3s(empty)).not.toContain('FGSEA summary');
    expect([...empty.querySelectorAll('.qc-section-link')].map((b) => b.textContent)).not.toContain('FGSEA');
    expect(ths(empty)).not.toContain('Min cells');
    expect(empty.textContent).toContain('192 vs 199');

    const stored = tab({ ...emptyQc, fgseaSummary: [{ cluster: 'whole', collection: 'GO_BP', padj: 0.01 }] });
    expect(h3s(stored)).toContain('FGSEA summary');
    expect(ths(stored)).toContain('GO:BP (0.05)');
    // Under-powered designs keep their warning.
    expect(tab(emptyQc, { nNormal: 2, nObese: 3, minCells: 0 }).textContent).toContain('⚠ n = 3 vs 2 · low power');
  });

  it('several comparisons: the DE summary names the default one its counts belong to', () => {
    const factorial = {
      ...bulkDataset,
      groups: [...bulkDataset.groups, { key: 'fast', label: 'Fasted', color: '#59A14F' }],
      contrasts: [
        { id: 'hfd_vs_chow', label: 'HFD vs Chow', baseline: 'chow', case: 'hfd', isDefault: true },
        { id: 'fast_vs_chow', label: 'Fasted vs Chow', baseline: 'chow', case: 'fast' },
      ],
    } as unknown as Dataset;
    const text = (dataset: Dataset, contrastId?: string) => render(
      <QCTab onSelectTrack={noop} qcData={emptyQc} meta={bulkMeta}
        dataset={dataset} contrast={getActiveContrast(dataset, contrastId)} />
    ).container.textContent;
    expect(text(factorial, 'fast_vs_chow')).toContain("Counts are for HFD vs Chow, the study's default comparison, not Fasted vs Chow.");
    expect(text(factorial)).toContain("Counts are for HFD vs Chow, the study's default comparison.");
    // One comparison: nothing to mistake it for.
    expect(text(bulkDataset)).not.toContain('Counts are for');
  });

  it('no dataset prop (legacy/global fallback): NEUTRAL arm labels, macaque sections', () => {
    // The null-contrast arm labels come from the group-label seam
    // (sampleValues.groupLabels): neutral 'Baseline'/'Case', never the macaque
    // vocabulary — this view can be reached from any dataset in a degraded
    // state. Section gating still degrades to the macaque shape.
    const { container } = render(<QCTab onSelectTrack={noop} qcData={emptyQc} meta={bulkMeta} />);
    const headers = ths(container);
    expect(headers).toContain('n Baseline');
    expect(headers).toContain('n Case');
    expect(headers).not.toContain('n Normal');
    expect(headers).not.toContain('n Obese');
    expect(h3s(container)).toContain('FGSEA summary');
    expect(h3s(container)).toContain('Per-track sample sizes');
  });
});
