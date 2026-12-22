import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useEntryMemory } from '../common/entryMemory';
import { useViewScroll } from '../common/viewScroll';

const at = (hash: string) => `${window.location.origin}/${hash}`;
/** Back or Forward onto an entry, as the browser reports it. */
const traverse = (from: string, to: string, state: unknown) => act(() => {
  window.history.replaceState(state, '', `/${to}`);
  window.dispatchEvent(new HashChangeEvent('hashchange', { oldURL: at(from), newURL: at(to) }));
});

describe('useEntryMemory', () => {
  beforeEach(() => { window.history.replaceState(null, '', '/#/gene/POMC/Aging'); });

  it('shows what the entry holds after Back between two scopes of one page', () => {
    const { result } = renderHook(() => useEntryMemory('gene:POMC'));
    act(() => { result.current[1]('area:Aging', true); });
    expect(result.current[0]).toEqual({ 'area:Aging': true });

    traverse('#/gene/POMC/Aging', '#/gene/POMC', { hxOpened: { page: 'gene:POMC', opened: { filters: true } } });
    expect(result.current[0]).toEqual({ filters: true });
    // What is opened from here on is added to that entry, not to what was on screen.
    act(() => { result.current[1]('area:Feeding', true); });
    expect(window.history.state.hxOpened.opened).toEqual(result.current[0]);

    traverse('#/gene/POMC', '#/gene/POMC/Aging', null);
    expect(result.current[0]).toEqual({});
  });

  it('leaves the lists open, and tells the entry, when the router puts a followed address back', () => {
    const one = renderHook(() => useEntryMemory('gene:POMC'));
    const two = renderHook(() => useEntryMemory('gene:POMC'));
    act(() => { one.result.current[1]('all', true); });
    act(() => { two.result.current[1]('filters', true); });
    act(() => { one.result.current[1]('all', false); });
    // A dead link: the browser made an entry for it, and the router named the page again.
    act(() => {
      window.history.replaceState(null, '', '/#/gene/POMC/Aging');
      window.dispatchEvent(new HashChangeEvent('hashchange', { oldURL: at('#/gene/POMC/Aging'), newURL: at('#/nope') }));
    });
    expect(one.result.current[0]).toEqual({ all: false });
    expect(two.result.current[0]).toMatchObject({ filters: true });
    expect(window.history.state.hxOpened).toEqual({ page: 'gene:POMC', opened: { all: false, filters: true } });
  });

  it('keeps what is opened while a followed address is being checked with the page it was opened on', () => {
    const page = (pending: boolean) => { useViewScroll('gene:POMC', { pending }); return useEntryMemory('gene:POMC'); };
    const { result, rerender, unmount } = renderHook(({ pending }) => page(pending), { initialProps: { pending: false } });
    act(() => { result.current[1]('filters', true); });
    const gene = window.history.state;
    // The browser has made the study's entry, and its address is being checked.
    window.history.pushState(null, '', '/#/dataset/x/y');
    rerender({ pending: true });
    act(() => { result.current[1]('all', true); });
    expect(result.current[0]).toEqual({ filters: true, all: true });
    expect(window.history.state?.hxOpened).toBeUndefined();
    unmount();

    window.history.replaceState(gene, '', '/#/gene/POMC/Aging');
    const back = renderHook(() => page(false));
    expect(back.result.current[0]).toEqual({ filters: true, all: true });
    // The entry has it now, so a reload keeps it too, and is written again from here on.
    expect(window.history.state.hxOpened.opened).toEqual({ filters: true, all: true });
    act(() => { back.result.current[1]('all', false); });
    expect(window.history.state.hxOpened.opened).toEqual({ filters: true, all: false });
    expect(back.result.current[0]).toEqual({ filters: true, all: false });
  });

  it('shows what the entry holds after Back between two entries of one address', () => {
    const { result } = renderHook(() => { useViewScroll('gene:POMC'); return useEntryMemory('gene:POMC'); });
    act(() => { result.current[1]('all', true); });
    const { state } = window.history;
    act(() => { result.current[1]('all', false); });
    // No hashchange: the address is the same.
    act(() => {
      window.history.replaceState(state, '');
      window.dispatchEvent(new PopStateEvent('popstate', { state }));
    });
    expect(result.current[0]).toEqual({ all: true });
  });

  it('keeps what is open when only the settings in the address change', () => {
    const { result } = renderHook(() => useEntryMemory('gene:POMC'));
    act(() => { result.current[1]('filters', true); });
    const { state } = window.history;
    traverse('#/gene/POMC/Aging', '#/gene/POMC/Aging?scale=log2', state);
    expect(result.current[0]).toEqual({ filters: true });
  });
});
