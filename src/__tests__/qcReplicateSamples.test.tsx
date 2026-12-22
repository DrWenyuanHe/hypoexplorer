import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QCTab } from '../qc/QCTab';
import { getActiveContrast } from '../data/contrasts';
import { groupSampleTooltip } from '../utils/sampleIds';
import type { Dataset, DatasetMeta, RawTrack } from '../types';

// Per-track replicate sample ids: the QC "Sizes" section lists each loaded
// track's kept (and any QC-dropped) sample ids per arm — sourced from the track
// bundle (groupSamples + samplesKept), not the aggregate nNormal/nObese counts.
// The same partition feeds the hero pill tooltips via groupSampleTooltip.

const noop = () => {};
const ths = (c: HTMLElement) => [...c.querySelectorAll('th')].map((t) => (t.textContent ?? '').replace(/[↑↓\s]+$/, ''));
const S = (n: number) => `HCA_Macaque001_S00${n}`;

const dataset = {
  trackNoun: 'population',
  supportsPathways: true,
  modality: 'snRNA-seq',
  groups: [
    { key: 'normal', label: 'Normal', color: '#3775BA' },
    { key: 'obese', label: 'Obese', color: '#B64342' },
  ],
  contrasts: [{ id: 'obese_vs_normal', baseline: 'normal', case: 'obese', isDefault: true }],
} as unknown as Dataset;

const meta = {
  populations: ['e9', 'i23'],
  labels: { e9: 'POMC/TBX3', i23: 'AGRP/MCTP2' },
  // e9 dropped one obese replicate (3v3 → 3v2); i23 is a clean 3v3.
  qcFlags: { e9: { is3v3: false, nNormal: 3, nObese: 2 }, i23: { is3v3: true, nNormal: 3, nObese: 3 } },
  qaReportFilenames: {},
} as unknown as DatasetMeta;

const emptyQc = { runStatus: [], deSummary: [], fgseaSummary: [], composition: {} };

// Only e9's bundle is loaded; i23 has not been opened, so its ids are unavailable.
const tracks = {
  e9: {
    meta: {
      groupSamples: { normal: [S(1), S(2), S(3)], obese: [S(4), S(5), S(6)] },
      samplesKept: [S(1), S(2), S(3), S(4), S(5)],
    },
    qc: { samplesKept: [S(1), S(2), S(3), S(4), S(5)] },
    cpm: {},
  },
} as unknown as Record<string, RawTrack>;

const renderTab = () => render(
  <QCTab onSelectTrack={noop} qcData={emptyQc} meta={meta}
    dataset={dataset} contrast={getActiveContrast(dataset)} getTrack={(id) => tracks[id]} />,
);

describe('QCTab — per-track replicate sample ids in the Sizes section', () => {
  it('adds a "Replicate samples" column', () => {
    const { container } = renderTab();
    expect(ths(container)).toContain('Replicate samples');
  });

  it('shows a kept-count toggle for a loaded track and reveals per-arm ids on expand', () => {
    const { container } = renderTab();
    // One dropped sample → the toggle reports the kept/total ratio, collapsed.
    const toggle = screen.getByRole('button', { name: '5/6 kept' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    // Ids are hidden until expanded.
    expect(container.textContent).not.toContain('S001, S002, S003');

    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: '5/6 kept' })).toHaveAttribute('aria-expanded', 'true');
    // Per-arm kept ids, donor prefix stripped.
    expect(container.textContent).toContain('S001, S002, S003'); // Normal arm
    expect(container.textContent).toContain('S004, S005');       // Obese arm (kept)
    // The QC-dropped obese replicate is surfaced, struck through.
    const dropped = screen.getByTitle('Dropped by QC');
    expect(dropped).toHaveTextContent('S006');
    expect(dropped).toHaveStyle({ textDecoration: 'line-through' });
  });

  it('renders a dash, read out as "not loaded", for a track whose bundle is not loaded', () => {
    const { container } = renderTab();
    // i23 has no loaded bundle → no toggle: the same en dash as every other
    // empty cell, with the reason for a screen reader. The sighted reader has
    // it in the line above the table.
    const row = [...container.querySelectorAll('tr')].find((tr) => tr.textContent?.includes('AGRP/MCTP2') && tr.textContent.includes('3 vs 3'));
    expect(row?.textContent).toContain('–not loaded');
    expect(row?.querySelector('button[aria-expanded]')).toBeNull();
    expect(container.textContent).toContain('IDs are available for populations you have opened.');
  });
});

// The QC blob loads after the tab is on screen. Until it lands, the figures and
// tables that come from it must not read as an empty study ("0 ran OK",
// "No rows"); if it fails, the tab says so and offers the retry.
describe('QCTab — the QC summary on its way, failed, and empty', () => {
  const tab = (props: Partial<Parameters<typeof QCTab>[0]>) => render(
    <QCTab onSelectTrack={noop} meta={meta} dataset={dataset} contrast={getActiveContrast(dataset)}
      getTrack={() => undefined} {...props} />,
  );
  const ranOk = (container: HTMLElement) => {
    const dt = [...container.querySelectorAll('dt')].find((d) => d.textContent === 'Ran OK');
    return [...(dt?.parentElement?.querySelectorAll('dd') ?? [])].map((dd) => dd.textContent);
  };

  it('while loading: a dash for the figure and a loading line in its tables, never "0" or "No rows"', () => {
    const { container } = tab({ qcData: null, qcStatus: 'loading' });
    expect(ranOk(container)).toEqual(['–loading', 'Loading the QC summary…']);
    expect(screen.getAllByText('Loading the QC summary…').length).toBeGreaterThan(1);
    expect(container.textContent).not.toContain('No rows');
    expect(container.textContent).not.toContain('0 failed');
    // What comes from the metadata is already there.
    expect(container.textContent).toContain('POMC/TBX3');
  });

  it('treats the render before the load starts (idle) as loading', () => {
    const { container } = tab({ qcData: null, qcStatus: 'idle' });
    expect(ranOk(container)[0]).toBe('–loading');
  });

  it('on failure: says so once, with a Try again that calls the retry', () => {
    let retried = 0;
    const { container } = tab({ qcData: null, qcStatus: 'failed', onRetry: () => { retried += 1; } });
    expect(screen.getByRole('alert').textContent).toContain('Could not load the QC summary.');
    expect(ranOk(container)[0]).toBe('–not available');
    expect(container.textContent).not.toContain('No rows');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retried).toBe(1);
  });

  // The metadata failing with it used to leave "Loading quality control…" up
  // for good, with the banner's own Try again hidden.
  it('when neither file arrives: loading until both have failed, then a Try again', () => {
    const onRetry = vi.fn();
    const none = { qcData: null, meta: null, onRetry };
    const at = (props: Partial<Parameters<typeof QCTab>[0]>) => (
      <QCTab onSelectTrack={noop} dataset={dataset} contrast={getActiveContrast(dataset)} {...none} {...props} />
    );
    const { rerender } = render(at({ qcStatus: 'failed', metaStatus: 'loading' }));
    expect(screen.getByText('Loading quality control…')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();

    rerender(at({ qcStatus: 'failed', metaStatus: 'failed' }));
    expect(screen.queryByText('Loading quality control…')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('Could not load the quality control data.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    // The retry is a load again, and its answer replaces the message.
    rerender(at({ qcStatus: 'loading', metaStatus: 'loading' }));
    expect(screen.getByText('Loading quality control…')).toBeTruthy();
    rerender(at({ qcData: emptyQc, qcStatus: 'ready', meta, metaStatus: 'ready' }));
    expect(screen.getByRole('heading', { name: 'Quality control' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('without the metadata: dashes and what did not load, never "0 populations"', () => {
    const { container } = tab({ qcData: emptyQc, qcStatus: 'ready', meta: null, metaStatus: 'failed' });
    expect(container.textContent).not.toMatch(/\b0 populations/);
    expect(container.textContent).toContain('Could not load the sample sizes.');
    expect(container.textContent).toContain('Could not load the list of QA reports.');
  });

  it('a study whose QC is simply empty still says it has no rows', () => {
    const { container } = tab({ qcData: emptyQc, qcStatus: 'ready' });
    // No run was recorded, which is not the same as none that succeeded.
    expect(ranOk(container)).toEqual(['–', 'No run status recorded']);
    expect(container.textContent).toContain('No rows to show.');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a search that matches nothing names the query and offers to clear it', () => {
    const qc = { ...emptyQc, deSummary: [{ cluster: 'e9', nGenes: 10, nSig: 2 }] };
    tab({ qcData: qc, qcStatus: 'ready' });
    const search = screen.getByLabelText('Search the DE summary');
    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(screen.getByText('No population matches “zzz”.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect((search as HTMLInputElement).value).toBe('');
  });

  it('marks the section in view for the sliding indicator and assistive technology', () => {
    const { container } = tab({ qcData: emptyQc, qcStatus: 'ready' });
    const rail = container.querySelector('.motion-indicator');
    const current = rail?.querySelector('[aria-current="location"]');
    expect(current?.textContent).toBe('Runs');
    expect(current?.querySelector('.bold-stable')?.getAttribute('data-text')).toBe('Runs');
  });
});

describe('groupSampleTooltip — hero pill text', () => {
  const gs = { normal: [S(1), S(2), S(3)], obese: [S(4), S(5), S(6)] };
  const kept = [S(1), S(2), S(3), S(4), S(5)];

  it('lists kept ids and flags dropped ones for the affected arm', () => {
    expect(groupSampleTooltip(gs, kept, { key: 'obese', label: 'Obese' }))
      .toBe('Obese — 2 samples: S004, S005 · dropped by QC: S006');
  });

  it('lists only kept ids for an arm with no drops', () => {
    expect(groupSampleTooltip(gs, kept, { key: 'normal', label: 'Normal' }))
      .toBe('Normal — 3 samples: S001, S002, S003');
  });

  it('is undefined when the group has no ids yet (bundle unresolved)', () => {
    expect(groupSampleTooltip(undefined, undefined, { key: 'normal', label: 'Normal' })).toBeUndefined();
  });
});

describe('QCTab — the view survives a trip to a track and back', () => {
  it('restores the searches, column toggles and expanded sample lists for the same dataset', () => {
    // The FGSEA section, and its column toggle, need a stored summary.
    const qcData = { ...emptyQc, fgseaSummary: [{ cluster: 'e9', collection: 'hallmark', padj: 0.01 }] };
    const view = () => render(
      <QCTab onSelectTrack={noop} qcData={qcData} meta={meta}
        dataset={dataset} contrast={getActiveContrast(dataset)} getTrack={(id) => tracks[id]} />,
    );
    const first = view();
    fireEvent.click(screen.getByRole('button', { name: '5/6 kept' }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search the DE summary' }), { target: { value: 'e9' } });
    fireEvent.click(screen.getByRole('button', { name: /^Show FDR < 0.25 columns/ }));
    // A QC row click opens the track in the Gene Explorer, which unmounts this tab.
    first.unmount();

    view();
    expect(screen.getByRole('button', { name: '5/6 kept' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('searchbox', { name: 'Search the DE summary' })).toHaveValue('e9');
    expect(screen.getByRole('button', { name: /^Hide FDR < 0.25 columns/ })).toHaveAttribute('aria-expanded', 'true');
  });
});

describe('QCTab — a cold first visit', () => {
  it('remembers the scroll position when the QC data arrived after the tab opened', () => {
    // Opened before the QC ledger and metadata landed: the loading line first.
    const first = render(
      <QCTab onSelectTrack={noop} qcData={null} meta={null}
        dataset={dataset} contrast={getActiveContrast(dataset)} getTrack={(id) => tracks[id]} />,
    );
    expect(screen.getByText('Loading quality control…')).toBeTruthy();
    first.rerender(
      <QCTab onSelectTrack={noop} qcData={emptyQc} meta={meta}
        dataset={dataset} contrast={getActiveContrast(dataset)} getTrack={(id) => tracks[id]} />,
    );
    const scroller = first.container.firstElementChild as HTMLElement;
    scroller.scrollTop = 420;
    first.unmount();

    const second = renderTab();
    expect((second.container.firstElementChild as HTMLElement).scrollTop).toBe(420);
  });
});
