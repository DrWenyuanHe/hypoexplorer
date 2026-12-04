import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { parseRoute } from '../utils/appLinks';
import { useAppRouter } from '../appRouter';

afterEach(() => { window.history.replaceState(null, '', '/'); });

// The expression survey page was retired when the survey moved onto the gene
// page; its population catalog and sources are sections of Methods & statistics.
describe('the retired expression survey route', () => {
  it('parses #/expression as Methods & statistics', () => {
    expect(parseRoute('#/expression')).toEqual({ view: 'methodology' });
    expect(parseRoute('#/expression/')).toEqual({ view: 'methodology' });
  });

  it('lands an old link on Methods & statistics and rewrites the address', () => {
    window.history.replaceState(null, '', '#/expression');
    const explorer = { navigate: vi.fn() };
    const { result } = renderHook(() => useAppRouter('hub', explorer));
    expect(result.current.view).toBe('methodology');
    expect(window.location.hash).toBe('#/methodology');
    expect(explorer.navigate).not.toHaveBeenCalled();
  });
});
