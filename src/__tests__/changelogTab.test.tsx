import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CHANGELOG } from '../changelog/changelog';
import { ChangelogTab } from '../changelog/ChangelogTab';

describe('ChangelogTab', () => {
  it('leaves the title to the dialog that shows it and keeps the subtitle', () => {
    render(<ChangelogTab />);
    // The dialog is titled "Changelog"; a second "Changelog" heading inside it said the same thing twice.
    expect(screen.queryByRole('heading', { name: 'Changelog' })).toBeNull();
    expect(screen.getByText(/What changed in HypoExplorer, newest first\./)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Technical changelog on GitHub' })).toHaveAttribute('href', 'https://github.com/DrWenyuanHe/hypoexplorer/blob/main/CHANGELOG.md');
    // It has no "← Back" of its own: the dialog's × closes it.
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('is a named Tab stop, so its notes can be scrolled from the keyboard in every browser', () => {
    render(<ChangelogTab />);
    expect(screen.getByRole('region', { name: 'Release notes' }).tabIndex).toBe(0);
  });

  it('lists every release with its date, title and notes', () => {
    render(<ChangelogTab />);
    const entries = document.querySelectorAll('.changelog-entry');
    expect(entries).toHaveLength(CHANGELOG.length);
    const first = entries[0];
    expect(first.querySelector('.changelog-date')).toHaveAttribute('datetime', CHANGELOG[0].date);
    expect(first.querySelector('.changelog-title')?.textContent).toBe(CHANGELOG[0].title);
    expect(first.querySelectorAll('li')).toHaveLength(CHANGELOG[0].items.length);
    // Only the newest release is marked.
    expect(document.querySelectorAll('.changelog-dot[data-latest]')).toHaveLength(1);
  });

  it('writes each date in words, on the day the entry names', () => {
    render(<ChangelogTab />);
    // The oldest entry: a date read in local time would show April 7 west of UTC.
    expect([...document.querySelectorAll('.changelog-date')].at(-1)?.textContent).toBe('Apr 8, 2026');
  });

  it('lists the entries newest first', () => {
    const dates = CHANGELOG.map((entry) => entry.date);
    expect(dates).toEqual([...dates].sort().reverse());
  });
});
