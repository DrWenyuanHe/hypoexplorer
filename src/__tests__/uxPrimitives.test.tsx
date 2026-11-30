import { describe, it, expect, vi, afterEach } from 'vitest';
import { useState } from 'react';
import { act, render, screen, fireEvent, cleanup, renderHook } from '@testing-library/react';
import { useSelectionIndicator } from '../common/selectionIndicator';
import { ExportButton } from '../common/ExportButton';
import { LoadFailed } from '../common/LoadFailed';
import { Modal, useModalClose } from '../common/Modal';
import { useExportAction } from '../utils/exportAction';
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
    // fireEvent commits the click's updates, as the browser does for a press;
    // the focus hand-back waits a frame for the restored control.
    fireEvent.click(undoButton);
    await act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Clear all' }));
  });
});
