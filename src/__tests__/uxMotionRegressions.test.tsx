import { describe, it, expect, vi, afterEach } from 'vitest';
import { useState } from 'react';
import { act, render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react';
import { ComparePathwayView, useComparePathwayView } from '../compare/ComparePathwayView';
import { columnsForPops } from '../compare/compareColumns';
import { chartSvgMarkup, untilChartsDrawn } from '../compare/compareFigureExport';
import { DownloadMenu } from '../compare/DownloadMenu';
import { ToolbarPopover } from '../common/ToolbarPopover';
import { LoadGeneListDialog } from '../common/GeneListTools';
import { GeneSearchBox } from '../gene-explorer/GeneSearchBox';
import { useUndo } from '../common/UndoNotice';
import { buildPopData } from '../data/buildPopData';
import { POP_E9_FIXTURE, MACAQUE_DATASET, MACAQUE_CONTRAST } from './fixtures';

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
      {showPathways && <ComparePathwayView columns={columnsForPops(null, pops, map)} popDataMap={map} pathwayView={view} />}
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

// ── Figure exports never capture the chart entrance ──────────────────────────

function tileWithOverlay(animating: boolean): HTMLElement {
  const tile = document.createElement('div');
  if (animating) tile.setAttribute('data-animating', 'true');
  tile.innerHTML = `
    <svg class="recharts-surface" width="220" height="200">
      <rect width="10" height="40" fill="#4C78A8"/>
      <g class="bar-dot-overlay" style="opacity: 0; transition: opacity 140ms ease-out;"><circle r="2"/></g>
    </svg>`;
  document.body.appendChild(tile);
  return tile;
}

describe('chart entrance and figure exports', () => {
  it('writes the overlay fully opaque into the SVG even mid-entrance', () => {
    const tile = tileWithOverlay(true);
    const markup = chartSvgMarkup(tile, { title: 'POMC' })!;
    tile.remove();
    expect(markup).not.toMatch(/opacity:\s*0(?![.\d])/);
    expect(markup).toMatch(/class="bar-dot-overlay"[^>]*opacity:\s*1/);
  });

  it('waits for a tile to finish its entrance before a download reads it', async () => {
    const tile = tileWithOverlay(true);
    let settled = false;
    const wait = untilChartsDrawn([tile], 2000).then(() => { settled = true; });
    await new Promise((r) => setTimeout(r, 60));
    expect(settled).toBe(false);
    tile.removeAttribute('data-animating');
    await wait;
    expect(settled).toBe(true);
    tile.remove();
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
