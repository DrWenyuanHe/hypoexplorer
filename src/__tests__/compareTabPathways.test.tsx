import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { CompareTab } from '../compare/CompareTab';
import { _resetTrackCache } from '../data/loadTrack';
import { _resetBundleCache, _setBundleTransport, type BundleOutcome } from '../data/bundleSource';
import { resolvePathwayUrl, resolveTrackUrl } from '../data/bundleLocators';
import { MACAQUE_CONTRAST, MACAQUE_DATASET as DS, POP_E9_FIXTURE } from './fixtures';

// Regression: the Compare tab passed every READY population to the pathway
// matrix. A population whose track bundle had landed but whose pathway
// sibling was still in flight has an empty pathway list, so the matrix printed
// "–" down its whole column and "not detected" in the open pathway's
// statistics — a claim about an enrichment table nobody had read. It is held
// out and named until its pathways land.

const { pathways: SIBLING, ...TRACK } = POP_E9_FIXTURE;

let held: Map<string, () => void>;

beforeEach(() => {
  held = new Map();
  _resetBundleCache();
  _resetTrackCache();
  _setBundleTransport((url): Promise<BundleOutcome> => {
    if (url === resolveTrackUrl(DS, 'e9') || url === resolveTrackUrl(DS, 'i23')) {
      return Promise.resolve({ status: 'ok', value: { ...TRACK } });
    }
    if (url === resolvePathwayUrl(DS, 'e9')) return Promise.resolve({ status: 'ok', value: SIBLING });
    if (url === resolvePathwayUrl(DS, 'i23')) {
      return new Promise((resolve) => { held.set(url, () => resolve({ status: 'ok', value: SIBLING })); });
    }
    return Promise.resolve({ status: 'load-failed' });
  });
});
afterEach(() => { cleanup(); _setBundleTransport(null); _resetBundleCache(); _resetTrackCache(); });

describe('CompareTab — pathways still landing', () => {
  it('names a population whose pathways are in flight instead of printing it as not detected', async () => {
    render(<CompareTab meta={null} dataset={DS} contrast={MACAQUE_CONTRAST} defaultPops={['e9', 'i23']} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Pathways' }));

    const note = await screen.findByText(/Not in this matrix/);
    expect(note.textContent).toContain('i23 (loading pathways…)');
    // The matrix has e9's columns and none of i23's.
    const cell = await screen.findByText('GOBP_NEURON_DIFFERENTIATION');
    expect(screen.getByText('e9 NES')).toBeTruthy();
    expect(screen.queryByText('i23 NES')).toBeNull();
    fireEvent.click(cell);
    expect(screen.queryByText(/not detected/i)).toBeNull();

    // Once the sibling lands, i23 joins the matrix and the note goes.
    await waitFor(() => expect(held.has(resolvePathwayUrl(DS, 'i23'))).toBe(true));
    held.get(resolvePathwayUrl(DS, 'i23'))?.();
    await waitFor(() => expect(screen.getByText('i23 NES')).toBeTruthy());
    expect(screen.queryByText(/Not in this matrix/)).toBeNull();
  });
});
