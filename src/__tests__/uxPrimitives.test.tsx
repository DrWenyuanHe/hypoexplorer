import { describe, it, expect, vi, afterEach } from 'vitest';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { act, render, screen, fireEvent, cleanup, renderHook, waitFor } from '@testing-library/react';
import { useSelectionIndicator } from '../common/selectionIndicator';
import { ExportButton } from '../common/ExportButton';
import { ExportFailureFallback } from '../common/ExportFailure';
import { LoadFailed } from '../common/LoadFailed';
import { Modal, useModalClose } from '../common/Modal';
import { SortableTable } from '../common/SortableTable';
import { ToolbarPopover } from '../common/ToolbarPopover';
import { lazyView } from '../common/lazyView';
import { ProsePage, ProseSection } from '../common/prose';
import { scrollToSection } from '../common/scrollToSection';
import { prefersCoarsePointer } from '../common/useCompactLayout';
import { exportsBusy, useExportAction } from '../utils/exportAction';
import { noteExportFailure } from '../utils/exportFailures';
import { withXLSX } from '../utils/lazyExport';
import { useUndo } from '../common/UndoNotice';

// The shared primitives of the second UX and motion pass. Each test pins the
// behaviour a view relies on, not the look (jsdom has no layout or CSS).

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

// ── Selection indicator ──────────────────────────────────────────────────────

function Tabs() {
  const [on, setOn] = useState('a');
  const ref = useSelectionIndicator<HTMLDivElement>();
  return (
    <div role="tablist" className="motion-indicator" ref={ref} data-testid="list">
      {['a', 'b'].map((id) => (
        <button key={id} type="button" role="tab" aria-selected={on === id} onClick={() => setOn(id)}>{id}</button>
      ))}
    </div>
  );
}

describe('useSelectionIndicator', () => {
  it('marks the list once an option is selected and writes the option geometry', () => {
    // jsdom has no layout: give the options a width so they count as rendered.
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(40);
    vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
      return this.textContent === 'b' ? 40 : 0;
    });
    render(<Tabs />);
    const list = screen.getByTestId('list');
    expect(list.dataset.ind).toBeDefined();
    expect(list.style.getPropertyValue('--ind-x')).toBe('0px');
    expect(list.style.getPropertyValue('--ind-w')).toBe('40');
  });

  it('drops the mark when no option is selected or rendered', () => {
    render(<Tabs />); // offsetWidth is 0 in jsdom: nothing is rendered
    expect(screen.getByTestId('list').dataset.ind).toBeUndefined();
  });
});

// ── ExportButton: one width, three labels ────────────────────────────────────

describe('ExportButton', () => {
  it('is a .btn by default and names only the current phase to assistive technology', () => {
    const { rerender } = render(<ExportButton onClick={() => {}} busy={false} busyLabel="Preparing…">Download CSV</ExportButton>);
    const button = screen.getByRole('button', { name: 'Download CSV' });
    expect(button.className).toBe('btn');
    rerender(<ExportButton onClick={() => {}} busy busyLabel="Preparing…">Download CSV</ExportButton>);
    expect(screen.getByRole('button', { name: 'Preparing…' })).toBeDisabled();
    rerender(<ExportButton onClick={() => {}} busy done busyLabel="Preparing…">Download CSV</ExportButton>);
    expect(screen.getByRole('button', { name: '✓ Downloaded' })).toBeDisabled();
  });

  it('keeps an icon-only trigger (no busy label) on its icon throughout', () => {
    render(<ExportButton onClick={() => {}} busy done busyLabel=""><span aria-hidden="true">↓</span><span className="visually-hidden">Download chart</span></ExportButton>);
    expect(screen.getByRole('button', { name: 'Download chart' })).toBeDefined();
  });
});

describe('useExportAction done', () => {
  it('is true only for the settle after a file that landed', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useExportAction(500));
    await act(async () => { result.current.run(() => Promise.resolve()); });
    expect(result.current.busy).toBe(true);
    expect(result.current.done).toBe(true);
    await act(async () => { vi.advanceTimersByTime(600); });
    expect(result.current.busy).toBe(false);
    expect(result.current.done).toBe(false);
  });

  it('stays false when an export wrapper reported a failure and resolved', async () => {
    // withXLSX / withExportEvidence catch, report and resolve: the promise
    // alone cannot say whether a file was written.
    vi.useFakeTimers();
    const { noteExportFailure } = await import('../utils/exportFailures');
    const { result } = renderHook(() => useExportAction(500));
    await act(async () => { result.current.run(async () => { noteExportFailure(); }); });
    expect(result.current.busy).toBe(true);
    expect(result.current.done).toBe(false);
  });

  it('trusts an export that says it wrote its file, whatever another export did meanwhile', async () => {
    // A concurrent export's failure moves the shared count; a wrapper's own
    // true (withXLSX resolves true or false) wins over it.
    vi.useFakeTimers();
    const { noteExportFailure } = await import('../utils/exportFailures');
    const { result } = renderHook(() => useExportAction(500));
    await act(async () => { result.current.run(async () => { noteExportFailure(); return true; }); });
    expect(result.current.done).toBe(true);
  });

  it('stays false when the export failed', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useExportAction(500));
    await act(async () => { result.current.run(() => Promise.reject(new Error('no'))); });
    expect(result.current.done).toBe(false);
  });
});

// ── LoadFailed ───────────────────────────────────────────────────────────────

describe('LoadFailed', () => {
  it('says "Could not load …" and offers Try again only with a retry', () => {
    const retry = vi.fn();
    const { rerender } = render(<LoadFailed what="the reference atlases" onRetry={retry} />);
    expect(screen.getByRole('alert').textContent).toContain('Could not load the reference atlases.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledOnce();
    rerender(<LoadFailed what="the reference atlases" />);
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
});

// ── useModalClose ────────────────────────────────────────────────────────────

function Done() {
  const close = useModalClose(() => { throw new Error('the fallback must not run inside a modal'); });
  return <button type="button" onClick={close}>Done</button>;
}

describe('useModalClose', () => {
  it("closes through the modal's own close inside a Modal", () => {
    const onClose = vi.fn();
    render(<Modal title="Pick" onClose={onClose}><Done /></Modal>);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('falls back outside a modal', () => {
    const fallback = vi.fn();
    function Outside() { const close = useModalClose(fallback); return <button type="button" onClick={close}>Close</button>; }
    render(<Outside />);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(fallback).toHaveBeenCalledOnce();
  });
});

// ── Undo keeps keyboard focus ────────────────────────────────────────────────

function Clearable() {
  const [items, setItems] = useState(['POMC', 'AGRP']);
  const undo = useUndo();
  return (
    <div>
      {items.length > 0 && (
        <button type="button" onClick={() => { const prev = items; setItems([]); undo.offer('Cleared 2 genes', () => setItems(prev)); }}>
          Clear all
        </button>
      )}
      {undo.notice}
    </div>
  );
}

describe('useUndo focus', () => {
  it('hands focus back to the restored control after Undo', async () => {
    render(<Clearable />);
    const clear = screen.getByRole('button', { name: 'Clear all' });
    clear.focus();
    fireEvent.click(clear);
    const undoButton = screen.getByRole('button', { name: 'Undo' });
    undoButton.focus();
    fireEvent.click(undoButton);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Clear all' }));
  });

  /** A list whose Remove takes its whole row away, as in the compare set; `renamed` rows come back under another name. */
  function Rows({ renamed = false }: { renamed?: boolean }) {
    const [rows, setRows] = useState(['Zimmerman 2017', 'Campbell 2017']);
    const undo = useUndo();
    return (
      <section data-testid="studies">
        <ul>
          {rows.map((row) => (
            <li key={row}>
              <button type="button" onClick={() => {
                const prev = rows;
                setRows(rows.filter((r) => r !== row));
                undo.offer(`Removed ${row}`, () => setRows(renamed ? prev.map((r) => `${r} again`) : prev));
              }}>Remove {row}</button>
            </li>
          ))}
        </ul>
        {undo.notice}
      </section>
    );
  }
  const removeFirst = () => {
    const remove = screen.getByRole('button', { name: 'Remove Zimmerman 2017' });
    remove.focus();
    fireEvent.click(remove);
    screen.getByRole('button', { name: 'Undo' }).focus();
  };

  it('finds the restored control when the row round it came back with it', () => {
    render(<Rows />);
    removeFirst();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove Zimmerman 2017' }));
  });

  it('stays in place when what came back has no such control', () => {
    render(<Rows renamed />);
    removeFirst();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(document.activeElement?.tagName).toBe('UL');
  });
});

// ── Third pass ───────────────────────────────────────────────────────────────

describe('scrollToSection', () => {
  const media = (reduced: boolean) => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({ matches: reduced && query.includes('prefers-reduced-motion') })) as unknown as typeof window.matchMedia;
    return () => { window.matchMedia = original; };
  };

  it('glides to the section, and jumps under reduced motion', () => {
    const el = document.createElement('section');
    const scrollIntoView = vi.fn();
    el.scrollIntoView = scrollIntoView;
    let restore = media(false);
    scrollToSection(el);
    expect(scrollIntoView).toHaveBeenLastCalledWith({ behavior: 'smooth', block: 'start' });
    restore();
    restore = media(true);
    scrollToSection(el, { block: 'nearest' });
    expect(scrollIntoView).toHaveBeenLastCalledWith({ behavior: 'auto', block: 'nearest' });
    restore();
  });

  it('does nothing for no element, or where the engine has no scrollIntoView', () => {
    expect(() => scrollToSection(null)).not.toThrow();
    const bare = document.createElement('div');
    (bare as { scrollIntoView?: unknown }).scrollIntoView = undefined;
    expect(() => scrollToSection(bare)).not.toThrow();
  });
});

describe('prefersCoarsePointer', () => {
  it('reads the pointer media query, and is false where there is none', () => {
    const original = window.matchMedia;
    try {
      window.matchMedia = ((query: string) => ({ matches: query === '(pointer: coarse)' })) as unknown as typeof window.matchMedia;
      expect(prefersCoarsePointer()).toBe(true);
      (window as { matchMedia?: unknown }).matchMedia = undefined;
      expect(prefersCoarsePointer()).toBe(false);
    } finally { window.matchMedia = original; }
  });
});

describe('useSelectionIndicator — a section rail and a sideways-scrolling list', () => {
  function Rail() {
    const [on, setOn] = useState('a');
    const ref = useSelectionIndicator<HTMLDivElement>();
    return (
      <div className="motion-indicator" ref={ref} data-testid="rail">
        {['a', 'b', 'c'].map((id) => (
          <button key={id} type="button" aria-current={on === id ? 'location' : undefined} onClick={() => setOn(id)}>{id}</button>
        ))}
      </div>
    );
  }
  const layout = () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100);
    vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
      return { a: 0, b: 100, c: 200 }[this.textContent as 'a' | 'b' | 'c'] ?? 0;
    });
  };

  it('marks the option that carries aria-current="location"', async () => {
    layout();
    render(<Rail />);
    const rail = screen.getByTestId('rail');
    expect(rail.style.getPropertyValue('--ind-x')).toBe('0px');
    fireEvent.click(screen.getByRole('button', { name: 'c' }));
    await waitFor(() => expect(rail.style.getPropertyValue('--ind-x')).toBe('200px'));
  });

  it('brings the selected option into view by the list\'s own scrollLeft, only when the list scrolls', async () => {
    layout();
    // A list 150px wide holding 300px of options.
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(300);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(150);
    const scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
    render(<Rail />);
    const rail = screen.getByTestId('rail');
    expect(rail.scrollLeft).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'c' }));
    // Option c ends at 300; with the margin the list scrolls to show it whole.
    await waitFor(() => expect(rail.scrollLeft).toBeGreaterThanOrEqual(150));
    // The page is never asked to scroll.
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it('leaves scrollLeft alone when everything fits', async () => {
    layout();
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(300);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300);
    render(<Rail />);
    const rail = screen.getByTestId('rail');
    fireEvent.click(screen.getByRole('button', { name: 'c' }));
    await waitFor(() => expect(rail.style.getPropertyValue('--ind-x')).toBe('200px'));
    expect(rail.scrollLeft).toBe(0);
  });
});

describe('SortableTable — rows and the empty state', () => {
  const columns = [{ key: 'cluster', label: 'Cluster' }, { key: 'n', label: 'Cells', align: 'right' as const }];
  const rows = [{ _key: 'e1', cluster: 'e1', n: 10 }, { _key: 'e2', cluster: 'e2', n: 20 }];

  it('stripes in CSS and gives a clickable row the hover and focus treatment', () => {
    const onRowClick = vi.fn();
    render(<SortableTable rows={rows} columns={columns} onRowClick={onRowClick} />);
    const [, first] = screen.getAllByRole('row');
    expect(first.className).toBe('sortable-row sortable-row--action');
    // No inline background or cursor: either would beat the stylesheet's hover.
    expect(first.style.background).toBe('');
    expect(first.style.cursor).toBe('');
    expect(first.tabIndex).toBe(0);
    fireEvent.keyDown(first, { key: 'Enter' });
    expect(onRowClick).toHaveBeenCalledWith(rows[0]);
  });

  it('gives a table without onRowClick no hover class and no tab stop', () => {
    render(<SortableTable rows={rows} columns={columns} />);
    const [, first] = screen.getAllByRole('row');
    expect(first.className).toBe('sortable-row');
    expect(first.tabIndex).toBe(-1);
  });

  it('keeps a rowBgFn colour inline, where it wins over the stripes and the hover', () => {
    render(<SortableTable rows={rows} columns={columns} onRowClick={() => {}}
      rowBgFn={(r) => (r.cluster === 'e2' ? 'rgb(255, 243, 243)' : undefined)} />);
    const [, first, second] = screen.getAllByRole('row');
    expect(first.style.background).toBe('');
    expect(second.style.background).toBe('rgb(255, 243, 243)');
  });

  // The palette is for marks: as text, 49 of the atlas's 60 ids fell under 4.5:1.
  it('shows a column colour as a dot beside ink text, never as the text colour', () => {
    const coloured = [{ ...columns[0], color: () => 'rgb(200, 220, 90)' }, columns[1]];
    render(<SortableTable rows={rows} columns={coloured} />);
    const cell = screen.getByRole('cell', { name: 'e1' });
    expect(cell.style.color).toBe('var(--text-primary)');
    expect(cell.querySelector<HTMLElement>('.identity-dot')?.style.background).toBe('rgb(200, 220, 90)');
    expect(screen.getByRole('cell', { name: '10' }).querySelector('.identity-dot')).toBeNull();
  });

  it('says "No rows to show." by default, or what the caller passes as `empty`', () => {
    const { rerender } = render(<SortableTable rows={[]} columns={columns} />);
    expect(screen.getByText('No rows to show.')).toBeTruthy();
    rerender(<SortableTable rows={[]} columns={columns} empty={<span>No population matches “zz”.</span>} />);
    expect(screen.getByText('No population matches “zz”.')).toBeTruthy();
    expect(screen.queryByText('No rows to show.')).toBeNull();
  });
});

describe('ExportButton — third pass', () => {
  it('announces "File downloaded." in a live region outside the button, whose name stays the phase label', () => {
    const { rerender } = render(<ExportButton onClick={() => {}} busy={false} busyLabel="Preparing…">Download CSV</ExportButton>);
    // Nothing is mounted until an export starts.
    expect(screen.queryByRole('status')).toBeNull();
    rerender(<ExportButton onClick={() => {}} busy busyLabel="Preparing…">Download CSV</ExportButton>);
    // Mounted empty while the export runs, so the text is announced when it lands.
    expect(screen.getByRole('status').textContent).toBe('');
    rerender(<ExportButton onClick={() => {}} busy done busyLabel="Preparing…">Download CSV</ExportButton>);
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('File downloaded.');
    expect(status.className).toBe('visually-hidden');
    const button = screen.getByRole('button', { name: '✓ Downloaded' });
    expect(button.contains(status)).toBe(false);
    rerender(<ExportButton onClick={() => {}} busy={false} busyLabel="Preparing…">Download CSV</ExportButton>);
    expect(screen.getByRole('status').textContent).toBe('');
  });

  it('shows an icon-only trigger busy, then done, in the icon\'s own cell, under a stable name', () => {
    const icon = <><span aria-hidden="true">↓</span><span className="visually-hidden">Download chart</span></>;
    const { rerender } = render(<ExportButton onClick={() => {}} busy={false} busyLabel="" spinnerSize={10}>{icon}</ExportButton>);
    const button = screen.getByRole('button', { name: 'Download chart' });
    const shown = () => button.querySelector('.motion-swap > [data-on]') as HTMLElement;
    expect(shown().textContent).toBe('↓Download chart');
    rerender(<ExportButton onClick={() => {}} busy busyLabel="" spinnerSize={10}>{icon}</ExportButton>);
    expect((shown().querySelector('.spinner') as HTMLElement).style.width).toBe('10px');
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(screen.getByRole('button', { name: 'Download chart' })).toBe(button);
    rerender(<ExportButton onClick={() => {}} busy done busyLabel="" spinnerSize={10}>{icon}</ExportButton>);
    expect(shown().textContent).toBe('✓');
    expect(screen.getByRole('button', { name: 'Download chart' })).toBe(button);
    // One cell throughout: three states stacked in the same .motion-swap.
    expect(button.querySelectorAll('.motion-swap > *')).toHaveLength(3);
  });

  it('shows a failed export as an inline alert by the button, not a browser alert', async () => {
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    function Failing() {
      const { busy, done, run } = useExportAction(50);
      return (
        <ExportButton busy={busy} done={done} busyLabel="Preparing…"
          onClick={() => run(() => withXLSX(() => { throw new Error('disk full'); }))}>
          Download Excel
        </ExportButton>
      );
    }
    render(<Failing />);
    fireEvent.click(screen.getByRole('button', { name: 'Download Excel' }));
    const notice = await screen.findByRole('alert');
    expect(notice.textContent).toContain('Could not load the export tools. Try again, or reload the page if the app was just updated.');
    expect(notice.className).toContain('motion-notice');
    expect(alert).not.toHaveBeenCalled();
    // The button never claims a download that did not happen.
    expect(screen.queryByRole('button', { name: '✓ Downloaded' })).toBeNull();
    // It can be dismissed, and a new attempt withdraws it.
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('counts exports in flight for the update prompt, and counts them back down', async () => {
    let finish!: () => void;
    const { result } = renderHook(() => useExportAction(50));
    expect(exportsBusy()).toBe(0);
    act(() => { result.current.run(() => new Promise<void>((resolve) => { finish = resolve; })); });
    expect(exportsBusy()).toBe(1);
    await act(async () => { finish(); await Promise.resolve(); });
    expect(exportsBusy()).toBe(0);
  });
});

describe('export failure fallback', () => {
  it('shows the notice at page level when no control claimed the failure', () => {
    render(<ExportFailureFallback />);
    expect(screen.queryByRole('alert')).toBeNull();
    act(() => { noteExportFailure(); });
    expect(screen.getByRole('alert').textContent).toContain('Could not load the export tools.');
  });
});

describe('ToolbarPopover — the trigger label swaps in one cell', () => {
  const trigger = (props: { busy?: boolean; done?: boolean }) => (
    <ToolbarPopover kind="menu" label="Gene list" popupLabel="Gene list" busyLabel="Preparing…" {...props}>
      {() => <button type="button" role="menuitem">Save</button>}
    </ToolbarPopover>
  );

  it('keeps idle, busy and done in one .motion-swap, naming only the one shown', () => {
    const { rerender, container } = render(trigger({}));
    const button = container.querySelector('button.gx-btn') as HTMLButtonElement;
    expect(button.querySelectorAll('.motion-swap > *')).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Gene list' })).toBe(button);
    // The caret turns with the menu: it sits inside the shown label.
    expect(button.querySelector('.motion-swap > [data-on] > .motion-chevron')).toBeTruthy();
    rerender(trigger({ busy: true }));
    expect(screen.getByRole('button', { name: 'Preparing…' })).toBeDisabled();
    rerender(trigger({ busy: true, done: true }));
    expect(screen.getByRole('button', { name: '✓ Downloaded' })).toBeDisabled();
  });

  it('keeps an explicit accessible name through the busy state', () => {
    render(
      <ToolbarPopover kind="dialog" label="p < 0.05" ariaLabel="Thresholds: p < 0.05" popupLabel="Plot thresholds" busy busyLabel="Preparing…">
        {() => <input aria-label="Cutoff" />}
      </ToolbarPopover>,
    );
    expect(screen.getByRole('button', { name: 'Thresholds: p < 0.05' })).toBeTruthy();
  });
});

describe('ProsePage — "On this page"', () => {
  const SECTIONS = [{ id: 'prose-one', title: 'One' }, { id: 'prose-two', title: 'Two' }];
  const page = (
    <ProsePage title="Methods" intro={<p>Intro</p>} sections={SECTIONS}>
      {SECTIONS.map((s) => <ProseSection key={s.id} section={s}><p>{s.title} body</p></ProseSection>)}
    </ProsePage>
  );

  it('marks the section being read with aria-current as the page scrolls', () => {
    // jsdom lays nothing out: a 3000px page in a 900px window, its sections 700px and 1500px down.
    const top: Record<string, number> = { 'prose-one': 700, 'prose-two': 1500 };
    let scrolled = 0;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 0; });
    const root = document.documentElement;
    const spies = [
      vi.spyOn(root, 'clientHeight', 'get').mockReturnValue(900),
      vi.spyOn(root, 'scrollHeight', 'get').mockReturnValue(3000),
      vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scrolled),
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function rect(this: HTMLElement) {
        return new DOMRect(0, (top[this.id] ?? 0) - scrolled, 0, 0);
      }),
    ];
    const scrollTo = (y: number) => { scrolled = y; fireEvent.scroll(window); };
    const marked = () => Array.from(document.querySelectorAll('.prose-contents [aria-current="location"]')).map((el) => el.textContent);
    try {
      render(page);
      expect(marked()).toEqual([]);
      scrollTo(700);
      expect(marked()).toEqual(['One']);
      scrollTo(1500);
      expect(marked()).toEqual(['Two']);
      // Straight back to the top, above every section: the first stays marked, not the last one read.
      scrollTo(0);
      expect(marked()).toEqual(['One']);
    } finally { spies.forEach((spy) => { spy.mockRestore(); }); vi.unstubAllGlobals(); }
  });

  it('glides to a section and hands it the focus', () => {
    render(page);
    const section = document.getElementById('prose-two')!;
    const scrollIntoView = vi.fn();
    section.scrollIntoView = scrollIntoView;
    fireEvent.click(screen.getByRole('button', { name: 'Two' }));
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
    expect(document.activeElement).toBe(section);
  });
});

describe('lazyView — a fallback made from the view\'s own props', () => {
  it('renders the fallback with the props while the chunk downloads', async () => {
    let arrive!: (component: (props: { gene: string }) => ReactNode) => void;
    const View = lazyView<{ gene: string }>(
      () => new Promise((resolve) => { arrive = resolve; }),
      ({ gene }) => <p>Opening {gene}</p>,
    );
    render(<View gene="POMC" />);
    expect(screen.getByText('Opening POMC')).toBeTruthy();
    await act(async () => { arrive(({ gene }) => <h1>{gene}</h1>); });
    expect(await screen.findByRole('heading', { name: 'POMC' })).toBeTruthy();
  });
});
