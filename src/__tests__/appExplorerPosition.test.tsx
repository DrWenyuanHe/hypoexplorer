import { describe, it, expect, beforeAll } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import App from '../App';
import { preloadAppViews } from '../appViews';

// App's views are separate chunks (src/appViews.tsx); load them first so every
// render below is synchronous.
beforeAll(() => preloadAppViews());

// The explorer position's rules as the user meets them in the mounted app. The
// transition table itself is pinned in explorerPosition.test.ts; these check
// that the shell routes its real controls through it.

const activeTab = () => document.querySelector('.tab-btn--active')?.textContent;

describe('App — explorer position', () => {
  it('the hub "Quality control" link opens QC even when Compare was showing', async () => {
    render(<App initialView="explorer" />);
    fireEvent.click(screen.getByRole('button', { name: /Compare populations/i }));
    await screen.findByRole('button', { name: /Back to single population/i });

    fireEvent.click(screen.getByRole('link', { name: /HypoExplorer home/i }));
    await screen.findByRole('search', { name: 'Search genes and pathways' });
    fireEvent.click(screen.getByRole('button', { name: 'Quality control' }));

    // Before: the tab was set underneath Compare, which kept rendering.
    await waitFor(() => expect(activeTab()).toBe('Quality control'));
    expect(screen.queryByRole('button', { name: /Back to single population/i })).toBeNull();
  });

  it('a fresh Compare link to another dataset compares that dataset\'s own populations', async () => {
    // The link lands in the same render as the dataset switch, before the
    // store has this dataset's meta. Compare used to mount then and take the
    // macaque pair e9/i23, which the study does not have, as its selection.
    (window as any).HX_GSE262407_META = {
      populations: ['arcuate', 'vmh', 'dmh'],
      labels: { arcuate: 'Arcuate', vmh: 'VMH', dmh: 'DMH' },
      types: { arcuate: 'Region', vmh: 'Region', dmh: 'Region' },
      nGenes: { arcuate: 2, vmh: 2, dmh: 2 },
    };
    window.history.replaceState(null, '', '/#/dataset/gse262407/compare');
    try {
      render(<App />);
      await screen.findByRole('button', { name: /Back to single population/i });
      // The selection shows as chips; the loading line only counts them.
      expect(await screen.findByRole('button', { name: 'Remove arcuate' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Remove vmh' })).toBeTruthy();
      expect(document.body.textContent).not.toMatch(/\be9\b|\bi23\b/);
    } finally {
      delete (window as any).HX_GSE262407_META;
      window.history.replaceState(null, '', '/');
    }
  });

  it('marks the populations being compared in the navigator, and drops the marks on the way out', async () => {
    render(<App initialView="explorer" />);
    const compared = () => [...document.querySelectorAll('.cell-nav-row')]
      .filter((row) => row.querySelector('.cell-nav-compared'))
      .map((row) => row.textContent ?? '');
    // Outside Compare no row carries the mark.
    expect(compared()).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: /Compare populations/i }));
    await screen.findByRole('button', { name: /Back to single population/i });
    // The pair Compare opened on: named by its chips, marked in the list, and
    // said in words for a screen reader.
    const chips = await screen.findAllByRole('button', { name: /^Remove (e|i)\d+$/ });
    const ids = chips.map((chip) => chip.getAttribute('aria-label')!.replace('Remove ', ''));
    await waitFor(() => expect(compared().length).toBe(ids.length));
    for (const id of ids) expect(compared().some((text) => text.startsWith(id) && text.includes('in the comparison'))).toBe(true);

    expect(ids.length).toBeGreaterThanOrEqual(2);

    // Back on a single population there is no comparison to mark.
    fireEvent.click(screen.getByRole('button', { name: /Back to single population/i }));
    await waitFor(() => expect(compared()).toEqual([]));
  });

  it('leaving Compare returns to the tab it was entered from', async () => {
    render(<App initialView="explorer" />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Pathway Explorer' }));
    await waitFor(() => expect(activeTab()).toBe('Pathway Explorer'));

    fireEvent.click(screen.getByRole('button', { name: /Compare populations/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Back to single population/i }));

    await waitFor(() => expect(activeTab()).toBe('Pathway Explorer'));
  });
});
