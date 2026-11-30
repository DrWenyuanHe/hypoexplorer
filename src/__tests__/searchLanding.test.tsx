import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { DatasetScopePanel } from '../crossdataset/searchLanding';
import { listDatasets } from '../data/datasets';

// The study-scope controls the gene and pathway reports share. The reports'
// own suites cover them in place; these pin the picker's contract directly.
describe('DatasetScopePanel', () => {
  function picker() {
    const onChange = vi.fn();
    render(<DatasetScopePanel datasets={listDatasets()} selected={null} onChange={onChange} />);
    return { onChange };
  }

  it('offers the study picker closed, and opens it on request', () => {
    picker();
    const toggle = screen.getByRole('button', { name: /^Studies/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    // Closed, so no study checkbox is in the document to collide with the
    // report's own per-dataset buttons.
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    act(() => { fireEvent.click(toggle); });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByRole('checkbox').length).toBeGreaterThan(0);
  });

  it('reports a study de-selection as a function of the previous scope', () => {
    // The panel emits an updater rather than a value, so two toggles landing in
    // one React batch cannot drop each other.
    const { onChange } = picker();
    act(() => { fireEvent.click(screen.getByRole('button', { name: /^Studies/ })); });
    const boxes = screen.getAllByRole('checkbox');
    act(() => { fireEvent.click(boxes[0]); });
    expect(onChange).toHaveBeenCalledTimes(1);
    const update = onChange.mock.calls[0][0] as (prev: string[] | null) => string[] | null;
    expect(typeof update).toBe('function');
    // From "all", one tick drops exactly one study rather than selecting one.
    const next = update(null);
    expect(next).not.toBeNull();
    expect((next as string[]).length).toBeGreaterThan(1);
  });
});
