import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState, type ComponentProps } from 'react';
import { LoadFailed } from '../common/LoadFailed';
import { SkipLink, useViewArrival } from '../common/SkipLink';
import { getDataset } from '../data/datasets';
import { CellNavigator } from '../explorer/CellNavigator';
import type { DatasetMeta } from '../types';

// Where the keyboard is: past the header in one press, one Tab stop for the
// population list, and never dropped on the page by a control that goes away.

afterEach(cleanup);

describe('SkipLink', () => {
  it("moves focus to the view's main content and leaves the address to the router", () => {
    window.location.hash = '#/library';
    render(<><SkipLink /><header className="site-header" /><main data-testid="main">Studies</main></>);
    fireEvent.click(screen.getByRole('link', { name: 'Skip to main content' }));
    const main = screen.getByTestId('main');
    expect(document.activeElement).toBe(main);
    expect(window.location.hash).toBe('#/library');
    // It was focusable for the visit only, so a later click on the page does not land on it.
    act(() => main.blur());
    expect(main.hasAttribute('tabindex')).toBe(false);
  });

  it('falls back to what follows the header where a view has no main', () => {
    render(<><SkipLink /><header className="site-header" /><div data-testid="body">Tracker</div></>);
    fireEvent.click(screen.getByRole('link', { name: 'Skip to main content' }));
    expect(document.activeElement).toBe(screen.getByTestId('body'));
  });
});

describe('arriving on a new view', () => {
  function Views({ view, own = false }: { view: string; own?: boolean }) {
    useViewArrival(view, `${view}, page`);
    return <>
      <SkipLink />
      <button type="button">Kept</button>
      <main key={view}><button type="button" ref={own ? (el) => el?.focus() : undefined}>In {view}</button></main>
    </>;
  }
  const marker = () => document.getElementById('view-arrival') as HTMLElement;

  it('puts lost focus just before the skip link, on the new view\'s name', () => {
    const { rerender } = render(<Views view="Library" />);
    expect(document.activeElement).toBe(document.body);
    act(() => screen.getByRole('button', { name: 'In Library' }).focus());
    rerender(<Views view="Search" />);
    expect(document.activeElement).toBe(marker());
    expect(marker().textContent).toBe('Search, page');
    expect(marker().nextElementSibling).toBe(screen.getByRole('link', { name: 'Skip to main content' }));
    // It speaks once; left there it would name this view on the next one.
    act(() => screen.getByRole('button', { name: 'Kept' }).focus());
    expect(marker().textContent).toBe('');
  });

  it('names each view of several moves in a row, with focus still where the last one put it', () => {
    const { rerender } = render(<Views view="Library" />);
    rerender(<Views view="Search" />);
    const focused = vi.fn();
    marker().addEventListener('focus', focused);
    rerender(<Views view="Home" />);
    expect(document.activeElement).toBe(marker());
    expect(marker().textContent).toBe('Home, page');
    expect(focused).toHaveBeenCalledTimes(1);
    rerender(<Views view="Record" own />);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'In Record' }));
    expect(marker().textContent).toBe('');
  });

  it('leaves focus that is held, or that the view placed itself', () => {
    const { rerender } = render(<Views view="Library" />);
    act(() => screen.getByRole('button', { name: 'Kept' }).focus());
    rerender(<Views view="Search" />);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Kept' }));
    act(() => screen.getByRole('button', { name: 'In Search' }).focus());
    rerender(<Views view="Record" own />);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'In Record' }));
  });
});

describe('LoadFailed keyboard focus', () => {
  function Section() {
    const [failed, setFailed] = useState(true);
    return <section data-testid="section">{failed ? <LoadFailed what="the studies" onRetry={() => setFailed(false)} /> : <p>Studies</p>}</section>;
  }

  it('stays where the message was when Try again takes it away', async () => {
    render(<Section />);
    const again = screen.getByRole('button', { name: 'Try again' });
    again.focus();
    await act(async () => { fireEvent.click(again); });
    expect(screen.getByText('Studies')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByTestId('section'));
  });

  it('is left alone when it was elsewhere', async () => {
    render(<><button type="button">Other</button><Section /></>);
    const other = screen.getByRole('button', { name: 'Other' });
    other.focus();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })); });
    expect(document.activeElement).toBe(other);
  });

  it('stays on the button through a retry that reports itself, which a second press does not restart', () => {
    const retry = vi.fn();
    const { rerender } = render(<LoadFailed what="the studies" onRetry={retry} />);
    const button = screen.getByRole('button');
    button.focus();
    rerender(<LoadFailed what="the studies" onRetry={retry} retrying />);
    expect(document.activeElement).toBe(button);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button);
    expect(retry).not.toHaveBeenCalled();
  });
});

describe('CellNavigator', () => {
  const meta = {
    labels: { e1: 'e1 (CBLN1)', e2: 'e2 (LEPR)', i1: 'i1 (AGRP)' },
    types: { e1: 'Glutamatergic', e2: 'Glutamatergic', i1: 'GABAergic' },
  } as unknown as DatasetMeta;
  const navigator = (over: Partial<ComponentProps<typeof CellNavigator>> = {}) => (
    <CellNavigator dataset={getDataset('macaque_snrna')!} meta={meta} populations={['e1', 'e2', 'i1']} activeTrackId="e2"
      isCompare={false} search="" onSearchChange={() => {}} onSelectTrack={() => {}} onLeaveCompare={() => {}} {...over} />
  );
  const rows = () => [...document.querySelectorAll<HTMLElement>('.cell-nav-row')];
  const stops = () => rows().filter((r) => r.tabIndex === 0).map((r) => r.textContent?.slice(0, 2));

  it('is one Tab stop, on the current population, walked with the arrow keys', () => {
    render(navigator());
    expect(stops()).toEqual(['e2']);
    act(() => rows()[1].focus());
    fireEvent.keyDown(rows()[1], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(rows()[2]);
    expect(stops()).toEqual(['i1']);
    // Past the end it wraps, as the app's tabs and menus do.
    fireEvent.keyDown(rows()[2], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(rows()[0]);
    fireEvent.keyDown(rows()[0], { key: 'End' });
    expect(document.activeElement).toBe(rows()[2]);
    fireEvent.keyDown(rows()[2], { key: 'Home' });
    expect(document.activeElement).toBe(rows()[0]);
    // Moving opens nothing, and the stop returns to the current population on leaving.
    act(() => rows()[0].blur());
    expect(stops()).toEqual(['e2']);
  });

  it('keeps a Tab stop when the current population is filtered out, and in Compare', () => {
    const { rerender } = render(navigator({ search: 'agrp' }));
    expect(stops()).toEqual(['i1']);
    rerender(navigator({ isCompare: true, activeTrackId: 'compare', comparedTracks: ['e2'] }));
    expect(stops()).toEqual(['e1']);
  });

  it('says that the list failed to load, and asks again', () => {
    const retry = vi.fn();
    const { rerender } = render(navigator({ meta: null, populations: [] }));
    expect(screen.queryByRole('alert')).toBeNull();
    rerender(navigator({ meta: null, populations: [], failed: true, onRetry: retry }));
    expect(screen.getByRole('alert').textContent).toContain('Could not load the populations.');
    expect(screen.queryByText(/Loading/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledOnce();
  });
});
