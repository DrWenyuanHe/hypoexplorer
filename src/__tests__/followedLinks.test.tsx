import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import App from '../App';
import { useAppRouter } from '../appRouter';
import { useExplorer } from '../explorer/useExplorer';
import { getDataset, getDefaultDataset } from '../data/datasets';
import { openingAnalysis } from '../explorer/explorerSession';
import { getActiveContrast, listContrasts } from '../data/contrasts';
import { _resetDatasetMetaCache, loadDatasetMeta } from '../data/loadDatasetMeta';
import { CHART_SCALE_STORAGE_KEY, _resetChartScaleStore, getSnapshot, setChartScale } from '../common/chartScaleStore';

// An address the reader follows (Back, a pasted link, a link on a page) into an
// app that is already open: it shows what the address says, the tab says what
// it is, and a link that leads nowhere says so on whatever page was open.

vi.mock('../data/loadDatasetMeta', async (original) => {
  const real = await original<typeof import('../data/loadDatasetMeta')>();
  return { ...real, loadDatasetMeta: vi.fn(real.loadDatasetMeta) };
});
vi.mock('../methodology/MethodologyView', () => ({ MethodologyView: () => <h1>Methods &amp; statistics</h1> }));

const MACAQUE = getDefaultDataset();
const FACTORIAL = getDataset('gse148252')!; // four contrasts, one track

const hash = () => window.location.hash;
const follow = (url: string) => act(async () => {
  window.history.pushState(null, '', url);
  window.dispatchEvent(new PopStateEvent('popstate'));
});

/** The router over the real explorer, as App wires them. */
function renderBoth() {
  return renderHook(() => {
    const explorer = useExplorer(MACAQUE);
    return { explorer, router: useAppRouter('hub', explorer.nav, explorer.at) };
  });
}

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  _resetDatasetMetaCache();
  _resetChartScaleStore();
});
afterEach(() => { _resetChartScaleStore(); });

describe('an address opens on what it says', () => {
  it('opens a plain address on the study\'s defaults, not on what was picked since', async () => {
    const { result } = renderBoth();
    await follow(`/#/dataset/${FACTORIAL.id}`);
    const home = getActiveContrast(FACTORIAL)!.id;
    const other = listContrasts(FACTORIAL).find((c) => c.id !== home)!.id;
    act(() => {
      result.current.explorer.nav.navigate({ type: 'contrast', contrastId: other });
      result.current.explorer.screen.session.genes.add('Pomc');
      result.current.explorer.screen.session.volcano.selectMetric('fdr');
    });
    expect(result.current.explorer.at.analysis).toMatchObject({ contrastId: other, genes: ['Pomc'] });

    await follow(`/#/dataset/${FACTORIAL.id}`);
    const { screen: shown, at } = result.current.explorer;
    expect(shown.contrast?.id).toBe(home);
    expect(shown.session.genes.genes).toEqual([]);
    expect(shown.session.volcano.metric).toBe('pval');
    expect(at.analysis).toBeUndefined();
    expect(hash()).toBe(`#/dataset/${FACTORIAL.id}`);
  });

  it('keeps the session for a move made inside the app, and the chart scale for both', async () => {
    setChartScale('log2');
    const { result } = renderBoth();
    act(() => { result.current.router.openLink(`#/dataset/${MACAQUE.id}`); });
    act(() => { result.current.explorer.screen.session.genes.add('POMC'); result.current.explorer.screen.session.volcano.selectMetric('fdr'); });
    act(() => { result.current.router.goHome(); });
    // The home page's atlas row: the same study again, as it was set up.
    act(() => { result.current.router.openLink(`#/dataset/${MACAQUE.id}`); });
    expect(result.current.router.view).toBe('explorer');
    expect(result.current.explorer.screen.session.genes.genes).toEqual(['POMC']);
    expect(result.current.explorer.screen.session.volcano.metric).toBe('fdr');
    // A gene page's row opens its own comparison and gene, in the reader's scale.
    await act(async () => { result.current.router.openInExplorer(MACAQUE.id, MACAQUE.defaultTrack, { contrastId: null, genes: ['AGRP'] }); });
    expect(result.current.explorer.screen.session.genes.genes).toEqual(['AGRP']);
    expect(getSnapshot()).toBe('log2');
    await follow(`/#/dataset/${MACAQUE.id}`);
    expect(result.current.explorer.screen.session.genes.genes).toEqual([]);
    expect(getSnapshot()).toBe('log2');
  });

  it('never shows another population when the one named could not be checked, and keeps the address', async () => {
    vi.mocked(loadDatasetMeta).mockRejectedValueOnce(new Error('offline'));
    const link = `#/dataset/${MACAQUE.id}/i23/pathway`;
    window.history.replaceState(null, '', `/${link}`);
    const { result } = renderBoth();
    await waitFor(() => expect(result.current.router.routeError).toMatch(/could not be checked/));
    expect(hash()).toBe(link);
    // The same link followed again, now that the data answers.
    await follow(`/${link}`);
    await waitFor(() => expect(result.current.explorer.at).toMatchObject({ trackId: 'i23', tab: 'pathway' }));
    expect(result.current.router.routeError).toBeNull();
  });

  it('tries a link again from where it was followed, and keeps the refusal while it cannot', async () => {
    vi.mocked(loadDatasetMeta).mockRejectedValueOnce(new Error('down')).mockRejectedValueOnce(new Error('still down'));
    window.history.replaceState(null, '', '/#/methodology');
    const { result } = renderBoth();
    // The gene page's row, the compare set's button: a click, not an address.
    await act(async () => { result.current.router.openInExplorer(MACAQUE.id, 'i23'); });
    expect(result.current.router.routeError).toMatch(/could not be checked/);
    expect(hash()).toBe('#/methodology');
    await act(async () => { await result.current.router.retryRoute!(); });
    expect(result.current.router.routeError).toMatch(/could not be checked/);
    await act(async () => { await result.current.router.retryRoute!(); });
    expect(result.current.router.routeError).toBeNull();
    expect(result.current.router.retryRoute).toBeNull();
    await waitFor(() => expect(hash()).toBe(`#/dataset/${MACAQUE.id}/i23`));
  });

  it('steps back from a refused click onto the page it was made on, and from a refused address in the history', async () => {
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    vi.mocked(loadDatasetMeta).mockRejectedValueOnce(new Error('down'));
    window.history.replaceState(null, '', '/#/methodology');
    const { result } = renderBoth();
    await act(async () => { result.current.router.openInExplorer(MACAQUE.id, 'i23'); });
    act(() => { result.current.router.leaveRefusal!(); });
    expect(back).not.toHaveBeenCalled();
    expect(result.current.router).toMatchObject({ routeError: null, view: 'methodology', leaveRefusal: null });
    expect(hash()).toBe('#/methodology');
    // A followed address has an entry of its own to go back from, and nothing to try again here.
    await follow('/#/dataset/macaque_snrna/e9?analysis=broken');
    expect(result.current.router.routeError).toMatch(/saved analysis is invalid/);
    expect(result.current.router.retryRoute).toBeNull();
    act(() => { result.current.router.leaveRefusal!(); });
    expect(back).toHaveBeenCalledOnce();
    back.mockRestore();
  });

  it('shows the chart scale an address names without saving it over the reader\'s own', async () => {
    setChartScale('log2');
    const { result } = renderBoth();
    const analysis = { contrastId: null, genes: ['POMC'] };
    // An entry left as deposited, Back onto it, and Forward to a page that names no scale.
    act(() => { result.current.explorer.nav.navigate({ type: 'open', datasetId: MACAQUE.id, analysis: openingAnalysis({ ...analysis, chartScale: 'native' }) }); });
    expect(getSnapshot()).toBe('native');
    expect(localStorage.getItem(CHART_SCALE_STORAGE_KEY)).toBe('log2');
    await follow('/#/compare-set/mouse_arc_hfd_gse225038,mouse_arc_hfd_gse284408');
    expect(getSnapshot()).toBe('log2');
  });

  it('opens a page of the app in the reader\'s own chart scale after an entry that named another', () => {
    setChartScale('log2');
    const { result } = renderBoth();
    const analysis = openingAnalysis({ contrastId: null, genes: ['POMC'], chartScale: 'native' });
    const open: ReadonlyArray<(router: ReturnType<typeof useAppRouter>) => void> = [
      (router) => router.searchGene('POMC'),
      (router) => router.searchPathway('GO:0000001'),
      (router) => router.openCompareSet([{ datasetId: 'mouse_arc_hfd_gse225038' }, { datasetId: 'mouse_arc_hfd_gse284408' }]),
    ];
    for (const go of open) {
      act(() => { result.current.explorer.nav.navigate({ type: 'open', datasetId: MACAQUE.id, analysis }); });
      expect(getSnapshot()).toBe('native');
      act(() => { go(result.current.router); });
      expect(getSnapshot()).toBe('log2');
    }
  });
});

describe('a link that leads nowhere, followed on another page', () => {
  const notice = () => document.querySelector<HTMLElement>('.export-failed');

  it('says so once, over the page that stays, until it is dismissed or left', async () => {
    window.history.replaceState(null, '', '/#/methodology');
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Methods & statistics' })).toBeInTheDocument();
    expect(notice()).toBeNull();

    await follow('/#/dataset/gse999999');
    expect(hash()).toBe('#/methodology');
    expect(notice()).toHaveAttribute('role', 'status');
    expect(notice()?.querySelector('p')?.textContent).toBe('Study gse999999 was not found. Browse the dataset library.');
    expect(within(notice()!).getByRole('link', { name: 'dataset library' })).toHaveAttribute('href', '#/library');
    fireEvent.click(within(notice()!).getByRole('button', { name: 'Dismiss' }));
    expect(notice()).toBeNull();

    // The same link again is a new miss; home says it in its own place, once.
    await follow('/#/no-such-page');
    expect(notice()?.querySelector('p')?.textContent).toBe('That link does not lead to a page here. Browse the dataset library.');
    await follow('/');
    await waitFor(() => expect(document.querySelector('.hub')).not.toBeNull());
    expect(notice()).toBeNull();
    await follow('/#/dataset/gse999999');
    expect(document.querySelectorAll('.missing-link')).toHaveLength(1);
    expect(document.querySelector('.hub-missing')).not.toBeNull();
  });
});

describe('the tab\'s title', () => {
  it('names the page, and home keeps the site\'s own', async () => {
    render(<App />);
    const home = document.title;
    await follow('/#/methodology');
    await waitFor(() => expect(document.title).toBe('Methods & statistics | HypoExplorer'));
    await follow('/#/dataset/no_such?analysis=%7B%22version%22%3A99%7D');
    expect(document.title).toBe('Analysis link unavailable | HypoExplorer');
    await follow('/#/');
    expect(document.title).toBe(home);
  });
});
