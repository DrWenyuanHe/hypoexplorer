import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CHANGELOG } from '../changelog/changelog';
import { ChangelogTab } from '../changelog/ChangelogTab';

describe('ChangelogTab', () => {
  it('leaves the title to the dialog that shows it and keeps the subtitle', () => {
    render(<ChangelogTab />);
    // The dialog is titled "Changelog"; a second "Changelog" heading inside it said the same thing twice.
    expect(screen.queryByRole('heading', { name: 'Changelog' })).toBeNull();
    expect(screen.getByText(/Release notes\. Features and dataset counts reflect each release date\./)).toBeInTheDocument();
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
    expect(first.querySelector('.changelog-date')?.textContent).toBe(CHANGELOG[0].date);
    expect(first.querySelector('.changelog-title')?.textContent).toBe(CHANGELOG[0].title);
    expect(first.querySelectorAll('li')).toHaveLength(CHANGELOG[0].items.length);
    // Only the newest release is marked.
    expect(document.querySelectorAll('.changelog-dot[data-latest]')).toHaveLength(1);
  });
});
