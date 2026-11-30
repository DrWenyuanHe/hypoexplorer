import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useCompareView, type CompareViewHold } from '../compare/useCompareView';
import { compareLink, openCompareView } from '../compare/compareView';

// The shell's hold on Compare's view. A link that lands remounts Compare (a
// new epoch); a change Compare reports never does, so the tab the user is in
// is not remounted under them.

describe('useCompareView', () => {
  it('lands a link with a new epoch, and keeps it for that dataset only', () => {
    const { result, rerender } = renderHook(({ id }) => useCompareView(id), { initialProps: { id: 'a' } });
    expect(result.current.link).toBeUndefined();
    const before = result.current.epoch;

    act(() => { result.current.land('a', { genes: ['POMC'] }); });
    expect(result.current.link).toEqual({ genes: ['POMC'] });
    expect(result.current.epoch).toBe(before + 1);

    // Another dataset's view is not resumed.
    rerender({ id: 'b' });
    expect(result.current.link).toBeUndefined();
  });

  it('records what Compare reports without changing the epoch', () => {
    const { result } = renderHook(() => useCompareView('a'));
    const epoch = result.current.epoch;
    act(() => { result.current.report({ pops: ['e9', 'e33'] }); });
    expect(result.current.link).toEqual({ pops: ['e9', 'e33'] });
    expect(result.current.epoch).toBe(epoch);
  });

  it('ignores a report equal to the view it holds', () => {
    const { result } = renderHook(() => useCompareView('a'));
    act(() => { result.current.report({ genes: ['POMC'] }); });
    const held = result.current.link;
    act(() => { result.current.report({ genes: ['POMC'], mode: 'genes' }); });
    expect(result.current.link).toBe(held);
  });

  // A landed link is opened as written, once: `landed` tells the shell not to
  // seed Compare from the explorer for that one opening.
  it('marks a landed link until the Compare it opened reports back', () => {
    const { result, rerender } = renderHook(({ id }) => useCompareView(id), { initialProps: { id: 'a' } });
    expect(result.current.landed).toBe(false);

    act(() => { result.current.land('a', {}); });
    expect(result.current.landed).toBe(true);
    expect(result.current.link).toEqual({});
    // Another dataset's landing is not this dataset's.
    rerender({ id: 'b' });
    expect(result.current.landed).toBe(false);
    rerender({ id: 'a' });

    // Compare mounts and reports the very view that landed: the landing is
    // spent, the link is the same object, and the epoch does not move.
    const { link, epoch } = result.current;
    act(() => { result.current.report({}); });
    expect(result.current.landed).toBe(false);
    expect(result.current.link).toBe(link);
    expect(result.current.epoch).toBe(epoch);
  });

  it('is not landed for a view Compare reported itself', () => {
    const { result } = renderHook(() => useCompareView('a'));
    act(() => { result.current.report({ genes: ['POMC'] }); });
    expect(result.current.landed).toBe(false);
  });

  // The hold is what tells a Compare never opened on a dataset (no link) from
  // one the reader emptied (the link `{}`). Driven as the shell drives it:
  // Compare mounts on openCompareView(link, pair, seed), reports its link, and
  // unmounts; the hold outlives it.
  describe('with the view Compare opens on (openCompareView)', () => {
    const pair = ['e9', 'i23'];
    const POPS = ['e9', 'i23', 'e33'];
    const seed = { trackId: 'e9', genes: ['POMC'] };
    // What CompareTab does on mount: open on the held link, report what it shows.
    const enter = (hold: CompareViewHold) => {
      const view = openCompareView(hold.link, pair, hold.landed ? undefined : seed, POPS);
      act(() => { hold.report(compareLink(view, pair)); });
      return view;
    };

    it('seeds the first entry from the explorer', () => {
      const { result } = renderHook(() => useCompareView('a'));
      expect(result.current.link).toBeUndefined();
      expect(enter(result.current).genes).toEqual(['POMC']);
      expect(result.current.link).toEqual({ genes: ['POMC'] });
    });

    it('does not seed again a Compare whose genes the reader cleared before leaving', () => {
      const { result } = renderHook(() => useCompareView('a'));
      expect(enter(result.current).genes).toEqual(['POMC']);
      // Clearing the genes reports the default view, which is written `{}`.
      act(() => { result.current.report(compareLink({ pops: pair, genes: [], mode: 'genes' }, pair)); });
      expect(result.current.link).toEqual({});
      // Leave and return: POMC is still selected in the Gene Explorer.
      expect(enter(result.current)).toEqual({ pops: pair, genes: [], mode: 'genes' });
      expect(result.current.link).toEqual({});
    });

    it('starts over on another dataset, which has not opened Compare', () => {
      const { result, rerender } = renderHook(({ id }) => useCompareView(id), { initialProps: { id: 'a' } });
      enter(result.current);
      act(() => { result.current.report({}); });
      rerender({ id: 'b' });
      expect(result.current.link).toBeUndefined();
      expect(enter(result.current).genes).toEqual(['POMC']);
    });

    it('opens a plain link that has just landed as written, and keeps it plain afterwards', () => {
      const { result } = renderHook(() => useCompareView('a'));
      act(() => { result.current.land('a', {}); });
      expect(enter(result.current)).toEqual({ pops: pair, genes: [], mode: 'genes' });
      expect(result.current.landed).toBe(false);
      expect(enter(result.current)).toEqual({ pops: pair, genes: [], mode: 'genes' });
    });
  });

  it('keeps land stable, and report stable for one dataset', () => {
    const { result, rerender } = renderHook(({ id }) => useCompareView(id), { initialProps: { id: 'a' } });
    const { land, report } = result.current;
    rerender({ id: 'a' });
    expect(result.current.land).toBe(land);
    expect(result.current.report).toBe(report);
  });
});
