import { describe, it, expect, vi, afterEach } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { CellSelectorPopup } from '../common/CellSelectorPopup';
import { POP_META_FIXTURE } from './fixtures';

// CellSelectorPopup owns the Compare selection. Its minimum-selection guard
// (default 2) lives in togglePop/removeChip: the selection can never drop below
// `minSelection`. This is the "togglePop min-2 guard" the TODO tracked — it
// moved here from CompareTab when the cell picker was extracted. The dataset
// meta (populations e9,i23,e33,…) is a prop, passed explicitly.

/** A row's checkbox in the picker, found by the name its row gives it. */
const rowCheckbox = (id: string) => screen.getByRole('checkbox', { name: new RegExp(`^${id}\\b`) });

describe('CellSelectorPopup — minimum-selection guard', () => {
  it('disables chip removal and blocks toggling-off at the floor (2)', () => {
    const onChange = vi.fn();
    render(<CellSelectorPopup meta={POP_META_FIXTURE} selectedPops={['e9', 'i23']} onChange={onChange} minSelection={2} />);

    // Chip × is disabled at the floor; clicking it is a no-op.
    const removeE9 = screen.getByLabelText('Remove e9');
    expect(removeE9).toBeDisabled();
    fireEvent.click(removeE9);
    expect(onChange).not.toHaveBeenCalled();

    // In the picker, the selected pops' checkboxes are disabled (can't uncheck
    // below the floor), so toggling one off does nothing.
    fireEvent.click(screen.getByTitle('Select populations to compare'));
    const toggleE9 = rowCheckbox('e9');
    expect(toggleE9).toBeDisabled();
    fireEvent.click(toggleE9);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('allows removal once above the floor', () => {
    const onChange = vi.fn();
    render(<CellSelectorPopup meta={POP_META_FIXTURE} selectedPops={['e9', 'i23', 'e33']} onChange={onChange} minSelection={2} />);
    const removeE9 = screen.getByLabelText('Remove e9');
    expect(removeE9).not.toBeDisabled();
    fireEvent.click(removeE9);
    expect(onChange).toHaveBeenCalledWith(['i23', 'e33']);
  });

  it('adds a non-selected pop via the picker checkbox', () => {
    const onChange = vi.fn();
    render(<CellSelectorPopup meta={POP_META_FIXTURE} selectedPops={['e9', 'i23']} onChange={onChange} minSelection={2} />);
    fireEvent.click(screen.getByTitle('Select populations to compare'));
    fireEvent.click(rowCheckbox('e33'));
    expect(onChange).toHaveBeenCalledWith(['e9', 'i23', 'e33']);
  });

  // The checkbox used to be named "Toggle e9", which named the control rather
  // than the population. Its row names it now: the id, then the cell's name.
  it('names each checkbox by its row, not by an instruction', () => {
    render(<CellSelectorPopup meta={POP_META_FIXTURE} selectedPops={['e9', 'i23']} onChange={() => {}} />);
    fireEvent.click(screen.getByTitle('Select populations to compare'));
    expect(screen.queryByLabelText(/^Toggle /)).toBeNull();
    const box = rowCheckbox('e33');
    expect(box.getAttribute('aria-label')).toBeNull();
    expect(box.closest('label')?.textContent).toMatch(/^e33 /);
  });
});

// The picker's dialog chrome is the shared <Modal>: the backdrop itself carries
// role=dialog + aria-modal, the name comes from Modal's `ariaLabel`, and Escape
// / the body-scroll lock are Modal's — the picker no longer hand-rolls any of it.
describe('CellSelectorPopup — dialog chrome', () => {
  it('opens a named modal dialog that Escape closes', () => {
    render(<CellSelectorPopup meta={POP_META_FIXTURE} selectedPops={['e9', 'i23']} onChange={() => {}} />);
    fireEvent.click(screen.getByTitle('Select populations to compare'));

    const dialog = screen.getByRole('dialog') as HTMLDialogElement;
    expect(dialog.tagName).toBe('DIALOG');
    expect(dialog.open).toBe(true);
    expect(dialog.getAttribute('aria-label')).toBe('Select populations to compare');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  // The picker hard-coded "populations"; a study whose tracks are regions or
  // tissues calls them tracks, in the trigger, the dialog and its notices.
  it('speaks of the dataset\'s own track noun', () => {
    render(<CellSelectorPopup meta={POP_META_FIXTURE} selectedPops={['e9', 'i23']} onChange={() => {}}
      nouns={{ singular: 'track', plural: 'tracks', heading: 'Tracks' }} />);
    const trigger = screen.getByTitle('Select tracks to compare');
    expect(trigger.textContent).toMatch(/^Tracks/);
    fireEvent.click(trigger);
    expect(screen.getByRole('dialog').getAttribute('aria-label')).toBe('Select tracks to compare');
    expect(screen.getByRole('searchbox', { name: 'Search tracks' })).toBeTruthy();
    expect(screen.queryByText(/population/i)).toBeNull();
  });
});

// With every population selected the chips wrapped to a dozen rows and pushed
// the charts off screen. Collapsed, the row shows at most `collapsedChipCount`
// chips (fewer when they do not fit one line; jsdom has no layout, so the cap
// decides here) and a "+N more" that expands the list inline.
describe('CellSelectorPopup — collapsed chip row', () => {
  const ALL = ['e9', 'i23', 'e33', 'i26', 'i40', 'o30', 'e38'];
  /** The label a swap-label control is showing (the other one is hidden). */
  const shownLabel = (button: HTMLElement) => button.querySelector('[data-on]')?.textContent;

  afterEach(() => { vi.restoreAllMocks(); });

  it('shows the first chips and "+N more", expands with it and collapses with Show less', () => {
    render(<CellSelectorPopup meta={POP_META_FIXTURE} selectedPops={ALL} onChange={() => {}} collapsedChipCount={3} />);
    expect(screen.getAllByLabelText(/^Remove /)).toHaveLength(3);
    const more = screen.getByRole('button', { name: 'Show all 7 selected populations' });
    expect(shownLabel(more)).toBe('+4 more');
    expect(more.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(more);
    expect(screen.getAllByLabelText(/^Remove /)).toHaveLength(7);
    const less = screen.getByRole('button', { name: 'Show less' });
    expect(less.getAttribute('aria-expanded')).toBe('true');
    expect(shownLabel(less)).toBe('Show less');

    fireEvent.click(less);
    expect(screen.getAllByLabelText(/^Remove /)).toHaveLength(3);
  });

  // "+N more" and "Show less" were two buttons, each unmounted by its own
  // press, so a keyboard user lost the focus on every toggle.
  it('is one control both ways, so the focus stays on it', () => {
    render(<CellSelectorPopup meta={POP_META_FIXTURE} selectedPops={ALL} onChange={() => {}} collapsedChipCount={3} />);
    const more = screen.getByRole('button', { name: 'Show all 7 selected populations' });
    more.focus();
    fireEvent.click(more);
    const less = screen.getByRole('button', { name: 'Show less' });
    expect(less).toBe(more);
    expect(document.activeElement).toBe(more);
    fireEvent.click(less);
    expect(screen.getByRole('button', { name: 'Show all 7 selected populations' })).toBe(more);
    expect(document.activeElement).toBe(more);
  });

  it('has no toggle when every chip fits under the cap', () => {
    render(<CellSelectorPopup meta={POP_META_FIXTURE} selectedPops={['e9', 'i23', 'e33']} onChange={() => {}} collapsedChipCount={3} />);
    expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show less' })).toBeNull();
  });

  // On a phone no chip fits beside the controls, and the control read
  // "Show 2", a number with no noun.
  it('says what it shows when no chip fits the row', () => {
    // A 50px row and 100px chips: none fits.
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(50);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100);
    render(<CellSelectorPopup meta={POP_META_FIXTURE} selectedPops={['e9', 'i23']} onChange={() => {}} />);
    const show = screen.getByRole('button', { name: 'Show all 2 selected populations' });
    expect(shownLabel(show)).toBe('Show 2 selected');
  });

  // At 320px the controls leave the chips no room at all. The row's own width,
  // then 0, was read as "no layout yet": every chip was drawn, the control was
  // dropped, the row measured again, and the line flickered between the two.
  it('keeps the control when the chips are left no room, and wraps it', () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function width(this: HTMLElement) {
      return this.dataset.testid === 'cell-chip-row' ? 0 : 296;
    });
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(182);
    render(<CellSelectorPopup meta={POP_META_FIXTURE} selectedPops={ALL} onChange={() => {}} compact />);
    expect(shownLabel(screen.getByRole('button', { name: 'Show all 7 selected populations' }))).toBe('Show 7 selected');
    expect(screen.getByTestId('cell-chip-row').parentElement?.style.flexWrap).toBe('wrap');
  });

  // Expanded on a phone the chips were squeezed into the 52px left beside the
  // controls, their × off screen. They take a full line of their own there.
  it('gives the expanded chips a full-width line under the compact layout', () => {
    const { rerender } = render(<CellSelectorPopup meta={POP_META_FIXTURE} selectedPops={ALL} onChange={() => {}} collapsedChipCount={3} compact />);
    const row = screen.getByTestId('cell-chip-row');
    expect(row.parentElement?.style.flexWrap).toBe('nowrap');
    fireEvent.click(screen.getByRole('button', { name: 'Show all 7 selected populations' }));
    expect(row.parentElement?.style.flexWrap).toBe('wrap');
    expect(row.style.flex).toBe('1 1 100%');
    // After the controls, so they stay on the first line where they were pressed.
    expect(row.style.order).toBe('1');

    // The wide layout keeps the chips beside the controls.
    rerender(<CellSelectorPopup meta={POP_META_FIXTURE} selectedPops={ALL} onChange={() => {}} collapsedChipCount={3} />);
    expect(row.parentElement?.style.flexWrap).toBe('nowrap');
    expect(row.style.order).toBe('');
  });

  it('offers Reset outside the modal only when the selection differs from the default', () => {
    const onChange = vi.fn();
    const { rerender } = render(<CellSelectorPopup meta={POP_META_FIXTURE} selectedPops={['i23', 'e9']}
      onChange={onChange} defaultSelection={['e9', 'i23']} />);
    // Same set in another order is still the default.
    expect(screen.queryByRole('button', { name: 'Reset to the default selection' })).toBeNull();

    rerender(<CellSelectorPopup meta={POP_META_FIXTURE} selectedPops={ALL} onChange={onChange} defaultSelection={['e9', 'i23']} />);
    const reset = screen.getByRole('button', { name: 'Reset to the default selection' });
    // The shared quiet text action, not a hand-styled underline.
    expect(reset.className).toContain('text-action');
    fireEvent.click(reset);
    expect(onChange).toHaveBeenCalledWith(['e9', 'i23']);
  });

  it('says what Reset did, and offers the selection back', () => {
    function Harness() {
      const [pops, setPops] = useState(ALL);
      return <CellSelectorPopup meta={POP_META_FIXTURE} selectedPops={pops} onChange={setPops} defaultSelection={['e9', 'i23']} />;
    }
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Reset to the default selection' }));
    const notice = screen.getByRole('status');
    expect(within(notice).getByText('Restored the default selection')).toBeTruthy();
    fireEvent.click(within(notice).getByRole('button', { name: 'Undo' }));
    // Ink on the cream fill: the selection orange there was 2.2:1.
    expect(screen.getByText('7 selected').style.color).toBe('var(--text-primary)');
  });
});

// Removing a chip from the keyboard used to leave the focus on the page: the
// × that held it was gone. It is handed to the × of the chip that took its
// place, else the one before it, else the picker's trigger.
describe('CellSelectorPopup — focus after a chip is removed', () => {
  function Harness({ initial }: { initial: string[] }) {
    const [pops, setPops] = useState(initial);
    return <CellSelectorPopup meta={POP_META_FIXTURE} selectedPops={pops} onChange={setPops} minSelection={2} />;
  }
  const remove = (id: string) => screen.getByRole('button', { name: `Remove ${id}` });
  const press = (button: HTMLElement) => { button.focus(); fireEvent.click(button); };

  it('moves to the chip that took its place, then to the one before', () => {
    render(<Harness initial={['e9', 'i23', 'e33', 'i26', 'i40']} />);
    press(remove('i23'));
    expect(screen.queryByRole('button', { name: 'Remove i23' })).toBeNull();
    expect(document.activeElement).toBe(remove('e33'));

    // The last chip has nothing after it: the one before takes the focus.
    press(remove('i40'));
    expect(document.activeElement).toBe(remove('i26'));
  });

  it('moves to the trigger when the minimum is reached and every × is disabled', () => {
    render(<Harness initial={['e9', 'i23', 'e33']} />);
    press(remove('e33'));
    expect(remove('e9')).toBeDisabled();
    expect(document.activeElement).toBe(screen.getByTitle('Select populations to compare'));
    expect(document.activeElement).not.toBe(document.body);
  });

  it('uses the shared × look, with no inline fill to beat its hover', () => {
    render(<Harness initial={['e9', 'i23', 'e33']} />);
    const x = remove('e9');
    expect(x.className).toContain('icon-x');
    expect(x.style.background).toBe('');
  });
});
