import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import App from '../App';
import { preloadAppViews } from '../appViews';
import { parseRoute, routeHref } from '../utils/appLinks';

// App's views are separate chunks (src/appViews.tsx); load them first so every
// render below is synchronous.
beforeAll(() => preloadAppViews());

// A Compare link names what Compare shows — its populations, genes and
// Genes/Pathways sub-tab — so a refresh, Back or a copied link reopens the same
// comparison instead of the bare default pair.

describe('Compare links — the codec', () => {
  const roundTrips = (hash: string) => expect(routeHref(parseRoute(hash)!)).toBe(hash);

  it('carries populations, genes and the Pathways sub-tab', () => {
    const hash = '#/dataset/macaque_snrna/compare/pathways?pops=e9,i23,Ast1&genes=POMC,AGRP';
    expect(parseRoute(hash)).toEqual({
      view: 'explorer', datasetId: 'macaque_snrna', trackId: 'compare',
      compare: { mode: 'pathways', pops: ['e9', 'i23', 'Ast1'], genes: ['POMC', 'AGRP'] },
    });
    roundTrips(hash);
    roundTrips('#/dataset/macaque_snrna/compare?genes=POMC');
    roundTrips('#/dataset/macaque_snrna/compare/pathways');
  });

  it('keeps an id\'s own comma inside it', () => {
    const route = { view: 'explorer' as const, datasetId: 'd', trackId: 'compare', compare: { pops: ['a,b', 'c'] } };
    expect(parseRoute(routeHref(route))).toEqual(route);
  });

  it('keeps an analysis-only Compare link byte-identical, after the lists', () => {
    const plain = '#/dataset/macaque_snrna/compare';
    expect(routeHref(parseRoute(plain)!)).toBe(plain);
    const href = routeHref({
      view: 'explorer', datasetId: 'd', trackId: 'compare', compare: { genes: ['X'] },
      analysis: {
        version: 1, contrastId: 'c', genes: [],
        volcano: { metric: 'pval', logFCThresh: 0.5, sigThresh: 0.05 },
        pathway: { search: '', dbFilter: { GOBP: true, GOMF: true, GOCC: true, KEGG: true, REACTOME: true, HALLMARK: true }, fdrThresh: 0.25, sortKey: 'padj' },
      },
    });
    expect(href).toMatch(/^#\/dataset\/d\/compare\?genes=X&analysis=/);
  });

  it('writes /compare/genes back as plain /compare', () => {
    expect(routeHref(parseRoute('#/dataset/d/compare/genes')!)).toBe('#/dataset/d/compare');
  });

  it('rejects a malformed or unknown field rather than guessing', () => {
    for (const bad of [
      '#/dataset/d/compare?pops=',
      '#/dataset/d/compare?pops=a&pops=b',
      '#/dataset/d/compare?colour=red',
      '#/dataset/d/compare?p%6Fps=a,b',
      '#/dataset/d/e9?pops=a,b',
    ]) expect(parseRoute(bad)).toBeNull();
  });
});

describe('Compare links — in the app', () => {
  const META = {
    populations: ['arcuate', 'vmh', 'dmh'],
    labels: { arcuate: 'Arcuate', vmh: 'VMH', dmh: 'DMH' },
    types: { arcuate: 'Region', vmh: 'Region', dmh: 'Region' },
    nGenes: { arcuate: 2, vmh: 2, dmh: 2 },
  };
  afterEach(() => {
    cleanup();
    delete (window as any).HX_GSE262407_META;
    window.history.replaceState(null, '', '/');
  });

  it('opens a Compare link on its populations and genes, dropping ids the dataset lacks', async () => {
    (window as any).HX_GSE262407_META = META;
    window.history.replaceState(null, '', '/#/dataset/gse262407/compare?pops=vmh,not_a_region,dmh&genes=POMC');
    render(<App />);
    expect(await screen.findByRole('button', { name: 'Remove vmh' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove dmh' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove arcuate' })).toBeNull();
    // The count is a mono figure inside a sans sentence, so match the whole line.
    expect(screen.getByText(/gene selected/).textContent).toBe('1 gene selected');
    // The address bar is rewritten to the comparison actually shown.
    await waitFor(() => expect(window.location.hash).toBe('#/dataset/gse262407/compare?pops=vmh,dmh&genes=POMC'));
  });

  // Entering Compare from the explorer opened on the default pair with no
  // genes: the reader picked the population and typed the genes again.
  it('enters Compare on the population on screen and the genes selected in the Gene Explorer', async () => {
    // The explorer's own analysis state (its gene selection) rides after it.
    const SEEDED = /^#\/dataset\/macaque_snrna\/compare\?pops=e33,e9&genes=POMC(&analysis=|$)/;
    render(<App initialView="explorer" />);
    const input = await screen.findByPlaceholderText(/Search gene/i);
    fireEvent.change(input, { target: { value: 'POMC' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(await screen.findByRole('button', { name: 'Remove POMC' })).toBeTruthy();

    // A population outside the curated pair (e9, i23) leads the comparison.
    const sidebar = () => within(screen.getByRole('complementary'));
    fireEvent.click(sidebar().getByRole('button', { name: /e33/i }));
    fireEvent.click(screen.getByRole('button', { name: /Compare (all )?populations/i }));
    await screen.findByRole('button', { name: /Back to single population/i });
    expect(await screen.findByRole('button', { name: 'Remove e33' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove e9' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove i23' })).toBeNull();
    expect(screen.getByText(/gene selected/).textContent).toBe('1 gene selected');
    // The link names the comparison shown, so a reload reopens it.
    await waitFor(() => expect(window.location.hash).toMatch(SEEDED));

    // What Compare now holds wins over the explorer on the way back in.
    fireEvent.click(screen.getByRole('button', { name: /Back to single population/i }));
    fireEvent.click(await sidebar().findByRole('button', { name: /i26/i }));
    fireEvent.click(screen.getByRole('button', { name: /Compare (all )?populations/i }));
    expect(await screen.findByRole('button', { name: 'Remove e33' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove i26' })).toBeNull();
    await waitFor(() => expect(window.location.hash).toMatch(SEEDED));
  });

  it('opens an untouched Compare link on the default pair, and keeps its plain address', async () => {
    (window as any).HX_GSE262407_META = META;
    window.history.replaceState(null, '', '/#/dataset/gse262407/compare');
    render(<App />);
    expect(await screen.findByRole('button', { name: 'Remove arcuate' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove vmh' })).toBeTruthy();
    expect(screen.queryByText(/genes? selected/)).toBeNull();
    // Nothing is written into it: the link still says "the default comparison".
    await waitFor(() => expect(window.location.hash).toBe('#/dataset/gse262407/compare'));
  });

  it('writes a change of populations into the URL', async () => {
    (window as any).HX_GSE262407_META = META;
    window.history.replaceState(null, '', '/#/dataset/gse262407/compare?pops=arcuate,vmh,dmh');
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove dmh' }));
    await waitFor(() => expect(window.location.hash).toBe('#/dataset/gse262407/compare'));
  });
});
