import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from '../App';
import { preloadAppViews } from '../appViews';
import { _resetTrackCache } from '../data/loadTrack';
import { _resetDatasetMetaCache } from '../data/loadDatasetMeta';
import { _resetCompareSetStore, getSnapshot } from '../compareset/compareSetStore';
import type { RawTrack } from '../types';

// The explorer's header (the population's name, its comparison, its counts and
// the tabs) on a study with several comparisons, before and after the
// population's file arrives. GSE262407 is the real registry entry: four
// comparisons over four arms, and populations that keep fewer samples than the
// study's default one.

// Track files the test delivers by hand: the wait is what is on test.
const held = vi.hoisted(() => ({ tracks: new Map<string, (raw: unknown) => void>() }));
vi.mock('../data/trackData', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/trackData')>();
  return {
    ...actual,
    loadTrackData: (dataset: { id: string }, trackId: string) => new Promise((resolve) => {
      held.tracks.set(`${dataset.id}/${trackId}`, (raw) => resolve({
        raw, pathwaysReady: Promise.resolve(null), pathwaysUnreadable: Promise.resolve(false),
      }));
    }),
  };
});

const STUDY = 'Mouse arcuate diet and glucose response';
const DEFAULT = 'HFD vs chow with saline';
const OTHER = 'glucose_vs_saline_hfd';
const SAMPLES = ['c1', 'c2', 'c3', 'h1', 'h2', 'h3', 'h4', 'cg1', 'hg1', 'hg2'];
const genes = (n: number) => Array.from({ length: n }, (_, i) => (
  { gene: `G${i}`, logFC: 0.1, logCPM: 5, PValue: 0.5, FDR: 0.9, rank_score: 0.1, rankPos: i + 1 }
));

const GHRH = {
  meta: {
    code: 'ghrh', label: 'Ghrh neurons', type: 'Tissue', nGenes: 7, sampleOrder: SAMPLES,
    groupSamples: { chow_saline: ['c1', 'c2', 'c3'], hfd_saline: ['h1', 'h2', 'h3', 'h4'], chow_glucose: ['cg1'], hfd_glucose: ['hg1', 'hg2'] },
  },
  qc: { cluster: 'ghrh', clusterLabel: 'Ghrh neurons', minCells: 21, nNormal: 3, nObese: 4, is3v3: false, samplesKept: SAMPLES },
  de: genes(7),
  deByContrast: { hfd_vs_chow_glucose: genes(5), glucose_vs_saline_chow: genes(6), [OTHER]: genes(4) },
  cpm: {},
} as unknown as RawTrack;

const g = window as unknown as Record<string, unknown>;
beforeAll(() => preloadAppViews());
beforeEach(() => {
  _resetCompareSetStore();
  g.HX_GSE262407_META = {
    populations: ['arcuate', 'ghrh'],
    labels: { arcuate: 'Arcuate/VMH cells', ghrh: 'Ghrh neurons' },
    types: { arcuate: 'Tissue', ghrh: 'Tissue' },
    nGenes: { arcuate: 20, ghrh: 7 },
    qcFlags: { arcuate: { is3v3: false, nNormal: 4, nObese: 5 }, ghrh: { is3v3: false, nNormal: 3, nObese: 4 } },
    groupN: { chow_saline: 4, hfd_saline: 5, chow_glucose: 5, hfd_glucose: 6 },
  };
});
afterEach(() => {
  delete g.HX_GSE262407_META;
  held.tracks.clear();
  _resetTrackCache();
  _resetDatasetMetaCache();
  _resetCompareSetStore();
});

async function openGhrh() {
  window.history.replaceState(null, '', '/#/dataset/gse262407/ghrh');
  render(<App />);
  // The study is on screen at once; the link's own population lands after it.
  await waitFor(() => expect(hero()?.textContent).toMatch(/^ghrh/));
  return screen.getByRole('combobox', { name: 'Active comparison' }) as HTMLSelectElement;
}
const deliver = () => act(async () => { held.tracks.get('gse262407/ghrh')?.(GHRH); });
const compareTo = (select: HTMLElement, id: string) => act(async () => { fireEvent.change(select, { target: { value: id } }); });
const hero = () => document.querySelector('.explorer-hero') as HTMLElement;
const veil = () => screen.queryAllByRole('status').find((el) => /^Loading Ghrh neurons/.test(el.textContent ?? ''));

describe('explorer header', () => {
  it('counts the genes of the comparison on screen, and says nothing before the file arrives', async () => {
    const select = await openGhrh();
    // The default comparison's count is in the metadata.
    expect(hero().textContent).toContain('7 genes detected');
    await compareTo(select, OTHER);
    expect(hero().textContent).toContain('– genes detected');
    await deliver();
    expect(hero().textContent).toContain('4 genes detected');
    await compareTo(select, 'glucose_vs_saline_chow');
    expect(hero().textContent).toContain('6 genes detected');
  });

  it('never shows the default population\'s sample counts while the file downloads', async () => {
    const select = await openGhrh();
    // 4 and 5 are the arcuate cells' own; this population's pair is 3 and 4.
    expect(hero().textContent).toMatch(/4\s*HFD \+ saline.*3\s*Chow \+ saline/);
    await compareTo(select, OTHER);
    // The metadata does not count the glucose arm for this population.
    expect(hero().textContent).toMatch(/–\s*HFD \+ glucose.*4\s*HFD \+ saline/);
    await deliver();
    expect(hero().textContent).toMatch(/2\s*HFD \+ glucose.*4\s*HFD \+ saline/);
  });

  it('keeps the name and the tabs above the loading veil, and leaves Quality control clear of it', async () => {
    await openGhrh();
    const cover = veil();
    expect(cover).toBeTruthy();
    const depth = Number(cover?.style.zIndex);
    expect(Number(hero().style.zIndex)).toBeGreaterThan(depth);
    const tabs = screen.getByRole('tablist', { name: 'Explorer views' });
    expect(Number(tabs.style.zIndex)).toBeGreaterThan(depth);

    fireEvent.click(within(tabs).getByRole('tab', { name: 'Quality control' }));
    expect(veil()).toBeUndefined();
    fireEvent.click(within(tabs).getByRole('tab', { name: 'Gene Explorer' }));
    expect(veil()).toBeTruthy();

    await deliver();
    expect(veil()).toBeUndefined();
    // At rest nothing is lifted: a chart's own menus open over the tab bar.
    expect(tabs.style.zIndex).toBe('');
  });

  it('has one page heading: the population, or what Compare compares', async () => {
    await openGhrh();
    const headings = () => screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent);
    expect(headings()).toEqual(['ghrh']);
    fireEvent.click(screen.getByRole('button', { name: /Compare tracks|Compare populations/i }));
    await screen.findByRole('button', { name: /Back to single/i });
    expect(headings()).toHaveLength(1);
    expect(headings()[0]).toMatch(/^Compare /);
  });

  it('says which comparison joins the compare set when another one is on screen', async () => {
    const select = await openGhrh();
    const banner = within(screen.getByRole('banner'));
    expect(banner.getByRole('button', { name: `Add ${STUDY} ghrh to compare set` })).toBeTruthy();
    await compareTo(select, OTHER);

    fireEvent.click(banner.getByRole('button', { name: `Add ${STUDY} ghrh (${DEFAULT}) to compare set` }));
    expect(banner.getByText(`Added ${DEFAULT}, the study's default comparison.`)).toBeTruthy();
    expect(getSnapshot()).toEqual([{ datasetId: 'gse262407', trackId: 'ghrh' }]);

    // Taking it out again needs no remark.
    fireEvent.click(banner.getByRole('button', { name: `Remove ${STUDY} ghrh (${DEFAULT}) from compare set` }));
    expect(banner.queryByText(/default comparison/)).toBeNull();
    expect(getSnapshot()).toEqual([]);
  });
});
