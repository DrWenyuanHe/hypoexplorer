import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useEffect, useState } from 'react';
import { act, render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react';
import { ComparePathwayView, useComparePathwayView } from '../compare/ComparePathwayView';
import { chartSvgMarkup, untilChartsDrawn } from '../compare/compareFigureExport';
import { DownloadMenu } from '../compare/DownloadMenu';
import { ToolbarPopover } from '../common/ToolbarPopover';
import { LoadGeneListDialog } from '../common/GeneListTools';
import { GeneSearchBox } from '../gene-explorer/GeneSearchBox';
import { useUndo } from '../common/UndoNotice';
import { useViewScroll } from '../common/viewScroll';
import { buildPopData } from '../data/buildPopData';
import { POP_E9_FIXTURE, MACAQUE_DATASET, MACAQUE_CONTRAST, readyPathwayInputs } from './fixtures';

// Regressions from the review of the UX + motion pass: each pins one edge the
// pass opened and its fix closed.

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

// ── Compare pathways: the held selection follows the current columns ─────────

const popData = buildPopData(POP_E9_FIXTURE, MACAQUE_DATASET, MACAQUE_CONTRAST)!;

function PathwayHarness() {
  // Held ABOVE the view, as CompareTab does, so it survives the view's unmount.
  const view = useComparePathwayView();
  const [pops, setPops] = useState(['e9']);
  const map = Object.fromEntries(pops.map((p) => [p, popData]));
  const [showPathways, setShowPathways] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setShowPathways((v) => !v)}>Toggle view</button>
      <button type="button" onClick={() => setPops(['e9', 'e9b'])}>Add column</button>
      {showPathways && <ComparePathwayView inputs={readyPathwayInputs(pops, map)} pathwayView={view} />}
    </>
  );
}

describe('ComparePathwayView — a pathway kept open across a column change', () => {
  it('derives the leading-edge overlap from the current row, not the row it was opened on', () => {
    render(<PathwayHarness />);
    fireEvent.click(screen.getByText('GOBP_NEURON_DIFFERENTIATION'));
    // Switch to Genes, add a column, come back.
    fireEvent.click(screen.getByRole('button', { name: 'Toggle view' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add column' }));
    fireEvent.click(screen.getByRole('button', { name: 'Toggle view' }));

    // Both columns carry POMC and TBX3 in this pathway's leading edge.
    expect(screen.getAllByText('2/2')).toHaveLength(2);
    expect(screen.queryByText('1/2')).toBeNull();
  });
});

// ── Compare pathways: an open pathway's controls stay where they were pressed ─

describe('ComparePathwayView — the open pathway', () => {
  const open = (name: string) => fireEvent.click(screen.getByText(name));

  it('keeps the leading-edge tabs in place when Gene profiles is chosen', () => {
    render(<PathwayHarness />);
    open('GOBP_NEURON_DIFFERENTIATION');
    const tabs = screen.getByRole('tablist', { name: 'Leading-edge view' });
    const header = tabs.parentElement as HTMLElement;
    const column = header.parentElement as HTMLElement;
    const grid = column.parentElement as HTMLElement;
    const columns = grid.style.gridTemplateColumns;
    expect(columns).toMatch(/minmax/);
    const title = header.firstElementChild?.textContent;

    fireEvent.click(within(tabs).getByRole('tab', { name: 'Gene profiles' }));
    // The same row, in the same column of the same two-column grid: it used
    // to collapse to one column, which carried the tabs down and to the left.
    expect(screen.getByRole('tablist', { name: 'Leading-edge view' })).toBe(tabs);
    expect(tabs.parentElement).toBe(header);
    expect(header.parentElement).toBe(column);
    expect(grid.style.gridTemplateColumns).toBe(columns);
    // The title beside the tabs says the same thing in both views.
    expect(header.firstElementChild?.textContent).toBe(title);
    // The charts, which need the room, are a full-width section under the grid.
    const profiles = screen.getByRole('region', { name: 'Gene profiles' });
    expect(grid.contains(profiles)).toBe(false);
    expect(within(column).getByText('Gene summary')).toBeTruthy();
  });

  it('is a tab list like the others: arrow keys, shared classes, no inline transition', () => {
    render(<PathwayHarness />);
    open('GOBP_NEURON_DIFFERENTIATION');
    const overlap = screen.getByRole('tab', { name: 'Overlap' });
    const profiles = screen.getByRole('tab', { name: 'Gene profiles' });
    expect(overlap.getAttribute('aria-selected')).toBe('true');
    expect(overlap.tabIndex).toBe(0);
    expect(profiles.tabIndex).toBe(-1);
    overlap.focus();
    fireEvent.keyDown(overlap, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(profiles);
    fireEvent.keyDown(profiles, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(overlap);
    for (const tab of [overlap, profiles]) {
      expect(tab.className).toContain('tab-btn');
      expect(tab.style.transition).toBe('');
      expect(tab.style.background).toBe('');
    }
    expect(overlap.closest('[role="tablist"]')?.className).toContain('motion-indicator');
    // The panel is named by the tab that shows it.
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(overlap.id);
  });

  it('offers Undo for cleared filters on the search row, not in a row above the table', () => {
    render(<PathwayHarness />);
    const search = screen.getByRole('searchbox', { name: 'Search pathways' });
    expect(search.className).toContain('input');
    fireEvent.change(search, { target: { value: 'no such pathway' } });
    const clear = screen.getByRole('button', { name: 'Clear filters' });
    expect(clear.className).toBe('inline-action');
    fireEvent.click(clear);

    const offer = screen.getByText('Cleared filters').closest('[role="status"]') as HTMLElement;
    // Beside the field it put back, on the row that is always there.
    expect(offer.parentElement).toBe(search.parentElement);
    const table = screen.getByRole('table');
    expect(table.previousElementSibling).toBeNull();
    fireEvent.click(within(offer).getByRole('button', { name: 'Undo' }));
    expect((screen.getByRole('searchbox', { name: 'Search pathways' }) as HTMLInputElement).value).toBe('no such pathway');
  });

  it('keeps a pressed row where it was when an open detail above it folds away', () => {
    render(<PathwayHarness />);
    const rows = () => screen.getAllByRole('row').filter((row) => row.hasAttribute('data-pathway-row'));
    const [first, second] = rows();
    fireEvent.click(first);
    expect(first.getAttribute('aria-expanded')).toBe('true');

    // The detail above the second row is about to go: the row is at 500px
    // before the press and would be at 180px after it.
    const scroller = second.closest('table')?.parentElement as HTMLElement;
    scroller.scrollTop = 400;
    const tops = [500, 180];
    vi.spyOn(second, 'getBoundingClientRect').mockImplementation(() => ({ top: tops.shift() ?? 180 }) as DOMRect);
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    fireEvent.click(second);

    expect(second.getAttribute('aria-expanded')).toBe('true');
    expect(first.getAttribute('aria-expanded')).toBe('false');
    // The scroller gives back the 320px the row would have moved (or, where
    // it cannot scroll, the page does).
    const corrected = 400 - scroller.scrollTop;
    const byPage = scrollBy.mock.calls.reduce((sum, [arg]) => sum - ((arg as ScrollToOptions).top ?? 0), 0);
    expect(corrected + byPage).toBe(320);
  });

  it('returns the focus to the pathway\'s row when its detail is closed from inside', () => {
    render(<PathwayHarness />);
    open('GOBP_NEURON_DIFFERENTIATION');
    const row = document.querySelector('tr[data-pathway-row][aria-expanded="true"]') as HTMLElement;
    const close = screen.getByRole('button', { name: 'Close pathway detail' });
    expect(close.className).toContain('icon-x');
    expect(close.style.background).toBe('');
    close.focus();
    fireEvent.click(close);
    expect(screen.queryByRole('button', { name: 'Close pathway detail' })).toBeNull();
    expect(document.activeElement).toBe(row);
  });
});

// ── Figure exports wait for the lazily loaded chart, and nothing else ───────

function tileWithChart(): HTMLElement {
  const tile = document.createElement('div');
  tile.innerHTML = `
    <svg class="recharts-surface" width="220" height="200">
      <rect width="10" height="40" fill="#4C78A8"/>
      <g class="bar-dot-overlay"><circle r="2"/></g>
    </svg>`;
  document.body.appendChild(tile);
  return tile;
}

describe('figure exports', () => {
  it('serialises the drawn chart as it stands', () => {
    const tile = tileWithChart();
    const markup = chartSvgMarkup(tile, { title: 'POMC' })!;
    tile.remove();
    expect(markup).toMatch(/class="bar-dot-overlay"/);
    expect(markup).not.toMatch(/opacity:\s*0(?![.\d])/);
  });

  // On a fake clock: on a loaded machine a real 60 ms wait could run more than
  // the 2 s budget late, and the wait had already given up.
  it('waits for a tile whose chart has not mounted yet, then reads it', async () => {
    vi.useFakeTimers();
    const tile = document.createElement('div');
    document.body.appendChild(tile);
    try {
      let drawn: boolean | null = null;
      const wait = untilChartsDrawn([tile], 2000).then((ok) => { drawn = ok; });
      await vi.advanceTimersByTimeAsync(60);
      expect(drawn).toBeNull();
      tile.innerHTML = '<svg class="recharts-surface" width="220" height="200"></svg>';
      await vi.advanceTimersByTimeAsync(20);
      await wait;
      expect(drawn).toBe(true);
    } finally {
      vi.useRealTimers();
      tile.remove();
    }
  });

  it('gives up on a tile that never draws once its budget runs out', async () => {
    vi.useFakeTimers();
    const tile = document.createElement('div');
    document.body.appendChild(tile);
    try {
      let drawn: boolean | null = null;
      // A short budget: each fake frame yields to the real event loop once.
      const wait = untilChartsDrawn([tile], 100).then((ok) => { drawn = ok; });
      await vi.advanceTimersByTimeAsync(80);
      expect(drawn).toBeNull();
      await vi.advanceTimersByTimeAsync(40);
      await wait;
      expect(drawn).toBe(false);
    } finally {
      vi.useRealTimers();
      tile.remove();
    }
  });
});

// ── Gene search: a highlight belongs to the text it was made for ─────────────

describe('GeneSearchBox — Enter right after an edit', () => {
  it('takes the top match for the new text, not the suggestion highlighted for the old one', async () => {
    const onAdd = vi.fn();
    render(<GeneSearchBox onAdd={onAdd} selectedGenes={[]} geneNames={['POMC', 'POMK', 'AGRP']} />);
    const input = screen.getByLabelText('Search gene');
    fireEvent.change(input, { target: { value: 'POM' } });
    await screen.findByText('POMK');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    // Edit, then Enter inside the 80 ms debounce: the list still shows POM*.
    fireEvent.change(input, { target: { value: 'AGRP' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onAdd).toHaveBeenCalledWith('AGRP');
  });
});

describe('GeneSearchBox — combobox semantics', () => {
  it('is a combobox whose arrow keys select an option in its listbox', async () => {
    render(<GeneSearchBox onAdd={() => {}} selectedGenes={[]} geneNames={['POMC', 'POMK']} />);
    const box = screen.getByRole('combobox', { name: 'Search gene' });
    fireEvent.change(box, { target: { value: 'POM' } });
    const list = await screen.findByRole('listbox', { name: 'Gene suggestions' });
    expect(box.getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    const [first] = within(list).getAllByRole('option');
    expect(first.getAttribute('aria-selected')).toBe('true');
    expect(box.getAttribute('aria-activedescendant')).toBe(first.id);
  });
});

// ── Undo: the pointer and the focus each hold the offer ──────────────────────

function UndoHarness() {
  const { offer, notice } = useUndo();
  return (
    <>
      <button type="button" onClick={() => offer('Cleared', () => {})}>Clear</button>
      {notice}
    </>
  );
}

describe('useUndo — the offer holds while Undo has focus', () => {
  it('does not run out when the pointer leaves a focused Undo', () => {
    vi.useFakeTimers();
    try {
      render(<UndoHarness />);
      fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
      const undo = screen.getByRole('button', { name: 'Undo' });
      const notice = screen.getByRole('status');
      fireEvent.focus(undo);
      fireEvent.mouseEnter(notice);
      fireEvent.mouseLeave(notice);
      act(() => { vi.advanceTimersByTime(20_000); });
      expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('useUndo — focus goes back once the offer has left', () => {
  /** The offer stands in the Clear button's own slot until it has faded, as in the library. */
  function Slot() {
    const [query, setQuery] = useState('leptin');
    const undo = useUndo();
    return (
      <>
        <div>
          {undo.notice ?? (query && (
            <button type="button" onClick={() => { setQuery(''); undo.offer('Cleared filters', () => setQuery('leptin')); }}>Clear filters</button>
          ))}
        </div>
        <button type="button">Sort</button>
      </>
    );
  }
  const clearThenUndo = () => {
    const clear = screen.getByRole('button', { name: 'Clear filters' });
    clear.focus();
    fireEvent.click(clear);
    const undoButton = screen.getByRole('button', { name: 'Undo' });
    undoButton.focus();
    fireEvent.click(undoButton);
    // A browser blurs what turns inert; jsdom does not.
    expect(undoButton.closest('[inert]')).not.toBeNull();
    undoButton.blur();
  };

  it('waits for the offer to leave the slot the control returns to', async () => {
    const restore = withMotion();
    try {
      render(<Slot />);
      clearThenUndo();
      expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Clear filters' })));
    } finally { restore(); }
  });

  it('gives way to a reader who has moved on meanwhile', async () => {
    const restore = withMotion();
    try {
      render(<Slot />);
      clearThenUndo();
      const sort = screen.getByRole('button', { name: 'Sort' });
      sort.focus();
      await screen.findByRole('button', { name: 'Clear filters' });
      expect(document.activeElement).toBe(sort);
    } finally { restore(); }
  });
});

// ── Load a gene list: a restored paste draft is read at once ─────────────────

describe('LoadGeneListDialog — reopened with a paste draft', () => {
  it('shows the report and the Add button for the restored text without another keystroke', () => {
    const onAddGenes = vi.fn();
    const props = { onClose: () => {}, selectedGenes: [], onAddGenes, geneNames: ['POMC', 'AGRP'] };
    const first = render(<LoadGeneListDialog {...props} />);
    fireEvent.change(screen.getByLabelText(/paste symbols/i), { target: { value: 'POMC\nAGRP\n' } });
    first.unmount();

    render(<LoadGeneListDialog {...props} />);
    expect((screen.getByLabelText(/paste symbols/i) as HTMLTextAreaElement).value).toBe('POMC\nAGRP\n');
    fireEvent.click(screen.getByRole('button', { name: /Add 2 genes to the selection/ }));
    expect(onAddGenes).toHaveBeenCalledWith(['POMC', 'AGRP']);
  });
});

// ── A popup on its way out takes no keys or presses ──────────────────────────

/** Let usePresence run its exit, as in a browser. */
function withMotion() {
  vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 Chrome/130');
  const mm = window.matchMedia;
  window.matchMedia = ((q: string) => ({
    matches: false, media: q, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  return () => { window.matchMedia = mm; };
}

describe('closing popups are inert', () => {
  it('ToolbarPopover', async () => {
    const restore = withMotion();
    try {
      const { container } = render(
        <ToolbarPopover kind="menu" label="Options" popupLabel="Options menu">
          {(close) => <button type="button" role="menuitem" onClick={close}>Item</button>}
        </ToolbarPopover>,
      );
      fireEvent.click(screen.getByRole('button', { name: /Options/ }));
      const menu = container.querySelector('[role="menu"]')!;
      expect(menu.hasAttribute('inert')).toBe(false);
      fireEvent.click(within(menu as HTMLElement).getByRole('menuitem', { name: 'Item' }));
      // Still drawn for its fade, but out of reach.
      expect(container.querySelector('[role="menu"]')?.hasAttribute('inert')).toBe(true);
      await waitFor(() => expect(container.querySelector('[role="menu"]')).toBeNull());
    } finally { restore(); }
  });

  it('DownloadMenu', async () => {
    const restore = withMotion();
    try {
      const { container } = render(
        <DownloadMenu menuLabel="Download things" busy={false} busyLabel="Preparing…"
          sections={[{ heading: 'Data', items: [{ key: 'csv', label: 'CSV', description: 'A table.', onSelect: () => {} }] }]}>
          Download
        </DownloadMenu>,
      );
      const trigger = screen.getByRole('button', { name: /Download/ });
      fireEvent.click(trigger);
      expect(container.querySelector('[role="menu"]')?.hasAttribute('inert')).toBe(false);
      fireEvent.click(trigger);
      expect(container.querySelector('[role="menu"]')?.hasAttribute('inert')).toBe(true);
      await waitFor(() => expect(container.querySelector('[role="menu"]')).toBeNull());
    } finally { restore(); }
  });
});

// ── Third pass: the shared rules views rely on are in the stylesheet ─────────

describe('motion.css — shared rules', () => {
  // jsdom applies no stylesheet, so a class used in a component and missing
  // here would pass every other test and do nothing on screen.
  const css = readFileSync(join(process.cwd(), 'src', 'styles', 'motion.css'), 'utf8');
  const html = readFileSync(join(process.cwd(), 'index.html'), 'utf8');

  it('turns a caret that sits inside a swapping label', () => {
    expect(css).toContain('[aria-expanded="true"] > .motion-swap > [data-on] > .motion-chevron { rotate: 180deg; }');
    expect(css).toContain('[aria-expanded="true"] > .motion-swap > [data-on] > .motion-chevron--side { rotate: 0deg; }');
  });

  it('defines the ×, sortable header, stale-results and sideways-scroller primitives', () => {
    for (const rule of [
      /^\.icon-x \{/m, /^\.icon-x:hover:not\(:disabled\) \{/m, /^\.icon-x:focus-visible \{/m,
      /^\.sort-th \{/m, /^\.sort-th:focus-visible \{/m, /^\.sort-th-arrow \{/m,
      /^\.stale-dim \{/m, /^\.stale-dim\[data-stale\] \{/m,
      /^\.scroll-fade \{/m,
      /^\.sortable-row--action:hover, \.sortable-row--action:focus-visible \{/m,
      /^\.motion-swap > \[data-named\]:not\(\[data-on\]\) \{/m,
    ]) expect(css).toMatch(rule);
  });

  it('keeps one name per token: the legacy aliases and unused primitives stay gone', () => {
    expect(html).not.toMatch(/--t-fast|--t-med|--ease-in\b|--ease:|\.fade-in\b/);
    expect(css).not.toMatch(/motion-pop-in|motion-pop--up|--ease-in\b/);
    // From-only keyframes need no fill mode; only the delayed wait fills backwards.
    expect(css.match(/animation:[^;]*\bboth\b/g)).toBeNull();
    expect(css).toMatch(/^\.motion-delayed \{ animation: [^;]* backwards; \}/m);
  });
});

// ── A view's own scroll container is remembered per history entry ────────────

/** `push`: the address the router writes for this view, in the same commit and before the hook's own effect. */
function ScrollHarness({ viewKey, own, overflowY = 'auto', covered, pending, push }: {
  viewKey: string; own: boolean; overflowY?: 'auto' | 'visible'; covered?: boolean; pending?: boolean; push?: string;
}) {
  useEffect(() => { if (push) window.history.pushState({}, '', push); }, [push]);
  useViewScroll(viewKey, { covered, pending });
  return own ? <div data-view-scroller="" data-testid="own" style={{ overflowY }} /> : <p>Another view</p>;
}

describe('useViewScroll — a view\'s own scroller (data-view-scroller)', () => {
  const frame = () => act(async () => { await new Promise((resolve) => requestAnimationFrame(() => resolve(null))); });

  it('saves the pane\'s offset on scroll and restores it on Back, without scrolling the page meanwhile', async () => {
    // jsdom lays nothing out: the pane holds 2000px in a 500px box, the page 5000px in 800px.
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
      return this.hasAttribute('data-view-scroller') ? 2000 : this === document.documentElement ? 5000 : 0;
    });
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) {
      return this.hasAttribute('data-view-scroller') ? 500 : this === document.documentElement ? 800 : 0;
    });

    const { rerender } = render(<ScrollHarness viewKey="library" own />);
    const libraryEntry = (window.history.state as { hxScrollEntry: string }).hxScrollEntry;
    const pane = screen.getByTestId('own');
    pane.scrollTop = 300;
    fireEvent.scroll(pane);
    await frame();

    // A move inside the app: the view changes, then the router pushes its entry.
    rerender(<ScrollHarness viewKey="record" own={false} push="#/record" />);

    // Back: the library's entry is current again, and its view is still loading.
    window.history.replaceState({ hxScrollEntry: libraryEntry }, '', '#/library');
    rerender(<ScrollHarness viewKey="library" own={false} />);
    await frame();
    await frame();
    // The offset belongs to the pane, so the page is left alone while it is absent.
    expect(document.documentElement.scrollTop).toBe(0);

    rerender(<ScrollHarness viewKey="library" own />);
    await frame();
    await frame();
    expect(screen.getByTestId('own').scrollTop).toBe(300);
    expect(document.documentElement.scrollTop).toBe(0);
  });

  it('remembers scrolling done after Back to the view left last', async () => {
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
      return this === document.documentElement ? 5000 : 0;
    });
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) {
      return this === document.documentElement ? 800 : 0;
    });
    const scrollPage = async (top: number) => {
      document.documentElement.scrollTop = top;
      fireEvent.scroll(document);
      await frame();
      await frame();
    };
    const { rerender } = render(<ScrollHarness viewKey="gene" own={false} />);
    const geneEntry = (window.history.state as { hxScrollEntry: string }).hxScrollEntry;
    await scrollPage(400);

    // Into a view that never scrolls (the explorer), and Back.
    const open = () => {
      rerender(<ScrollHarness viewKey="explorer" own={false} push="#/explorer" />);
    };
    const back = async () => {
      window.history.replaceState({ hxScrollEntry: geneEntry }, '', '#/gene');
      rerender(<ScrollHarness viewKey="gene" own={false} />);
      await frame();
      await frame();
    };
    open();
    await back();
    expect(document.documentElement.scrollTop).toBe(400);

    // Read on from there, open the same view again, Back again: the new place.
    await scrollPage(1900);
    open();
    expect(document.documentElement.scrollTop).toBe(0);
    await back();
    expect(document.documentElement.scrollTop).toBe(1900);
    document.documentElement.scrollTop = 0;
  });

  it('opens a refused link\'s message at its top, and returns to the row when it is stepped back from', async () => {
    let height = 5000;
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
      return this === document.documentElement ? height : 0;
    });
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) {
      return this === document.documentElement ? 800 : 0;
    });
    const { rerender } = render(<ScrollHarness viewKey="gene" own={false} />);
    document.documentElement.scrollTop = 1400;
    fireEvent.scroll(document);
    await frame();
    await frame();

    // The message is short, so the page collapses to its top; no entry is made.
    height = 800;
    rerender(<ScrollHarness viewKey="gene" own={false} covered />);
    expect(document.documentElement.scrollTop).toBe(0);
    fireEvent.scroll(document);
    await frame();
    await frame();

    height = 5000;
    rerender(<ScrollHarness viewKey="gene" own={false} />);
    await frame();
    await frame();
    expect(document.documentElement.scrollTop).toBe(1400);
    document.documentElement.scrollTop = 0;
  });

  describe('where an entry\'s place comes from', () => {
    const scrollPage = async (top: number) => {
      document.documentElement.scrollTop = top;
      fireEvent.scroll(document);
      await frame();
      await frame();
    };
    const entry = () => (window.history.state as { hxScrollEntry: string }).hxScrollEntry;
    /** Back or Forward onto an entry: the browser changes the address first. */
    const onto = (id: string) => window.history.replaceState({ hxScrollEntry: id }, '');
    beforeEach(() => {
      vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
        return this === document.documentElement ? 5000 : 0;
      });
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) {
        return this === document.documentElement ? 800 : 0;
      });
      document.documentElement.scrollTop = 0;
    });
    afterEach(() => { document.documentElement.scrollTop = 0; });

    it('counts scrolling for the view on screen while an address is being checked', async () => {
      const { rerender } = render(<ScrollHarness viewKey="gene" own={false} />);
      const gene = entry();
      await scrollPage(700);
      // A followed population: its entry is there, its page is not yet.
      window.history.pushState({}, '', '#/population');
      rerender(<ScrollHarness viewKey="gene" own={false} pending />);
      await scrollPage(900);
      rerender(<ScrollHarness viewKey="explorer" own={false} />);
      expect(document.documentElement.scrollTop).toBe(0);
      const population = entry();
      await scrollPage(300);

      onto(gene);
      rerender(<ScrollHarness viewKey="explorer" own={false} pending />);
      rerender(<ScrollHarness viewKey="gene" own={false} />);
      await frame();
      await frame();
      expect(document.documentElement.scrollTop).toBe(900);

      // Forward onto the population, which is checked again: its own place, not the top.
      onto(population);
      rerender(<ScrollHarness viewKey="gene" own={false} pending />);
      rerender(<ScrollHarness viewKey="explorer" own={false} />);
      await frame();
      await frame();
      expect(document.documentElement.scrollTop).toBe(300);
    });

    it('opens the page a refused address leads to in the end at its top', async () => {
      const { rerender } = render(<ScrollHarness viewKey="explorer" own={false} />);
      window.history.pushState({}, '', '#/population');
      rerender(<ScrollHarness viewKey="explorer" own={false} pending />);
      await scrollPage(250);
      rerender(<ScrollHarness viewKey="explorer" own={false} covered />);
      expect(document.documentElement.scrollTop).toBe(0);
      rerender(<ScrollHarness viewKey="explorer" own={false} />);
      await frame();
      await frame();
      expect(document.documentElement.scrollTop).toBe(0);
    });

    it('keeps the place of the page left when a frame is drawn before the effects of the next one', async () => {
      // Safari's order: the view changes and scrolls to its top, a frame runs, and only then the effects.
      const frames: FrameRequestCallback[] = [];
      const run = () => { for (const callback of frames.splice(0)) callback(performance.now()); };
      function Early({ landed }: { landed: boolean }) {
        useEffect(() => { if (landed) { document.dispatchEvent(new Event('scroll')); run(); } }, [landed]);
        useViewScroll(landed ? 'explorer' : 'gene', { pending: !landed && window.location.hash === '#/population' });
        return <p>A view</p>;
      }
      window.history.replaceState(null, '', '#/gene');
      const { rerender } = render(<Early landed={false} />);
      const gene = entry();
      await scrollPage(1200);
      window.history.pushState({}, '', '#/population');
      rerender(<Early landed={false} />);
      vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
      try {
        rerender(<Early landed />);
        expect(document.documentElement.scrollTop).toBe(0);
        onto(gene);
        rerender(<Early landed={false} />);
        run();
        expect(document.documentElement.scrollTop).toBe(1200);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it('returns to where the reader stood when Back changed only the scope of the page', async () => {
      const { rerender } = render(<ScrollHarness viewKey="gene" own={false} />);
      const gene = entry();
      await scrollPage(300);
      rerender(<ScrollHarness viewKey="gene" own={false} push="#/gene/scope" />);
      await scrollPage(900);
      onto(gene);
      rerender(<ScrollHarness viewKey="gene" own={false} />);
      expect(document.documentElement.scrollTop).toBe(900);

      rerender(<ScrollHarness viewKey="library" own={false} push="#/library" />);
      onto(gene);
      rerender(<ScrollHarness viewKey="gene" own={false} />);
      await frame();
      await frame();
      expect(document.documentElement.scrollTop).toBe(900);
    });

    it('keeps the place of a page left again before it was tall enough to return to it', async () => {
      let tall = 5000;
      vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
        return this === document.documentElement ? tall : 0;
      });
      const { rerender } = render(<ScrollHarness viewKey="gene" own={false} />);
      const gene = entry();
      await scrollPage(2400);
      rerender(<ScrollHarness viewKey="library" own={false} push="#/library" />);
      const library = entry();
      // Back, while the page has loaded no more than its first rows, and away again.
      tall = 1000;
      onto(gene);
      rerender(<ScrollHarness viewKey="gene" own={false} />);
      await frame();
      fireEvent.scroll(document);
      await frame();
      expect(document.documentElement.scrollTop).toBe(200);
      onto(library);
      rerender(<ScrollHarness viewKey="library" own={false} />);
      tall = 5000;
      onto(gene);
      rerender(<ScrollHarness viewKey="gene" own={false} />);
      await frame();
      await frame();
      expect(document.documentElement.scrollTop).toBe(2400);
    });

    it('gives a second Back within the page its own place when the first had not returned to one yet', async () => {
      let tall = 20000;
      vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
        return this === document.documentElement ? tall : 0;
      });
      const { rerender } = render(<ScrollHarness viewKey="gene" own={false} />);
      const scoped = entry();
      await scrollPage(300);
      rerender(<ScrollHarness viewKey="gene" own={false} push="#/gene" />);
      const whole = entry();
      await scrollPage(15000);
      rerender(<ScrollHarness viewKey="library" own={false} push="#/library" />);
      tall = 4000;
      onto(whole);
      rerender(<ScrollHarness viewKey="gene" own={false} />);
      await frame();
      expect(document.documentElement.scrollTop).toBe(3200); // as far as it goes, still waiting
      onto(scoped);
      rerender(<ScrollHarness viewKey="gene" own={false} />);
      await frame();
      await frame();
      expect(document.documentElement.scrollTop).toBe(300);
    });

    it('returns to a page left without scrolling it since its scope changed', async () => {
      const { rerender } = render(<ScrollHarness viewKey="gene" own={false} />);
      await scrollPage(1800);
      window.history.pushState({}, '', '#/gene/scope');
      rerender(<ScrollHarness viewKey="gene" own={false} />);
      const scoped = entry();
      document.documentElement.scrollTop = 0; // the next view is short
      rerender(<ScrollHarness viewKey="library" own={false} push="#/library" />);

      onto(scoped);
      rerender(<ScrollHarness viewKey="gene" own={false} />);
      await frame();
      await frame();
      expect(document.documentElement.scrollTop).toBe(1800);
    });
  });

  it('restores the page around the pane too, where a narrow window scrolls both', async () => {
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
      return this.hasAttribute('data-view-scroller') ? 2000 : this === document.documentElement ? 1100 : 0;
    });
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) {
      return this.hasAttribute('data-view-scroller') ? 500 : this === document.documentElement ? 800 : 0;
    });

    const { rerender } = render(<ScrollHarness viewKey="nomenclature" own />);
    const entry = (window.history.state as { hxScrollEntry: string }).hxScrollEntry;
    document.documentElement.scrollTop = 250;
    const pane = screen.getByTestId('own');
    pane.scrollTop = 900;
    fireEvent.scroll(pane);
    await frame();

    rerender(<ScrollHarness viewKey="gene" own={false} push="#/gene/POMC" />);
    document.documentElement.scrollTop = 0;

    window.history.replaceState({ hxScrollEntry: entry }, '', '#/nomenclature');
    rerender(<ScrollHarness viewKey="nomenclature" own />);
    await frame();
    await frame();
    expect(screen.getByTestId('own').scrollTop).toBe(900);
    expect(document.documentElement.scrollTop).toBe(250);
    document.documentElement.scrollTop = 0;
  });

  it('restores to the page when the layout has handed scrolling to it since the offset was saved', async () => {
    // Saved on a desktop, where the pane scrolls; the window is narrowed while
    // the reader is away, and on Back the same pane is laid out in the page.
    let narrow = false;
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
      if (this.hasAttribute('data-view-scroller')) return narrow ? 400 : 2000;
      return this === document.documentElement ? 5000 : 0;
    });
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) {
      if (this.hasAttribute('data-view-scroller')) return narrow ? 400 : 500;
      return this === document.documentElement ? 800 : 0;
    });

    const { rerender } = render(<ScrollHarness viewKey="tracker" own />);
    const trackerEntry = (window.history.state as { hxScrollEntry: string }).hxScrollEntry;
    const pane = screen.getByTestId('own');
    pane.scrollTop = 300;
    fireEvent.scroll(pane);
    await frame();

    rerender(<ScrollHarness viewKey="detail" own={false} push="#/detail" />);

    narrow = true;
    window.history.replaceState({ hxScrollEntry: trackerEntry }, '', '#/tracker');
    rerender(<ScrollHarness viewKey="tracker" own overflowY="visible" />);
    await frame();
    await frame();
    expect(document.documentElement.scrollTop).toBe(300);
    expect(screen.getByTestId('own').scrollTop).toBe(0);
  });

  it('restores to the page under the 900px layout even when the pane still computes a scrolling overflow', async () => {
    // The library's pane keeps overflow-x: auto on phones, so its overflow-y
    // computes to auto although the page is what scrolls there.
    let narrow = false;
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
      if (this.hasAttribute('data-view-scroller')) return narrow ? 400 : 2000;
      return this === document.documentElement ? 5000 : 0;
    });
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) {
      if (this.hasAttribute('data-view-scroller')) return narrow ? 400 : 500;
      return this === document.documentElement ? 800 : 0;
    });
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: narrow && query === '(max-width: 900px)', media: query,
      addEventListener() {}, removeEventListener() {},
    }));
    try {
      const { rerender } = render(<ScrollHarness viewKey="library" own />);
      const libraryEntry = (window.history.state as { hxScrollEntry: string }).hxScrollEntry;
      const pane = screen.getByTestId('own');
      pane.scrollTop = 300;
      fireEvent.scroll(pane);
      await frame();

      rerender(<ScrollHarness viewKey="record" own={false} push="#/record" />);

      narrow = true;
      window.history.replaceState({ hxScrollEntry: libraryEntry }, '', '#/library');
      rerender(<ScrollHarness viewKey="library" own overflowY="auto" />);
      await frame();
      await frame();
      expect(document.documentElement.scrollTop).toBe(300);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('ignores a marked pane that does not scroll (a phone, where the page scrolls instead)', async () => {
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
      return this === document.documentElement ? 5000 : 400;
    });
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) {
      return this === document.documentElement ? 800 : 400;
    });
    const { rerender } = render(<ScrollHarness viewKey="tracker" own />);
    const trackerEntry = (window.history.state as { hxScrollEntry: string }).hxScrollEntry;
    document.documentElement.scrollTop = 640;
    fireEvent.scroll(document);
    await frame();

    rerender(<ScrollHarness viewKey="detail" own={false} push="#/detail" />);
    expect(document.documentElement.scrollTop).toBe(0); // a view opens at its top

    window.history.replaceState({ hxScrollEntry: trackerEntry }, '', '#/tracker');
    rerender(<ScrollHarness viewKey="tracker" own />);
    await frame();
    await frame();
    expect(document.documentElement.scrollTop).toBe(640);
    expect(screen.getByTestId('own').scrollTop).toBe(0);
  });
});
