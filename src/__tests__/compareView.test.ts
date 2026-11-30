import { describe, expect, it } from 'vitest';
import {
  compareLink, comparePair, landCompareLink, openCompareView, sameCompareLink, seededPair, untouchedCompareLink,
} from '../compare/compareView';

// What Compare shows and how its link writes it, pinned without mounting the
// tab: the default pair, the known-population rule a link lands through, and
// the link form that leaves defaults out.

const POPS = ['e9', 'i23', 'e33', 'i5'];

describe('comparePair', () => {
  it('opens on the curated pair when the dataset has those populations', () => {
    expect(comparePair({ defaultCompareTracks: ['e9', 'i23'] }, POPS)).toEqual(['e9', 'i23']);
  });

  it('falls back to the first two populations without a curated pair', () => {
    expect(comparePair({}, POPS)).toEqual(['e9', 'i23']);
    expect(comparePair({ defaultCompareTracks: [] }, ['whole', 'other'])).toEqual(['whole', 'other']);
  });

  it('never opens on a curated population the data lacks', () => {
    expect(comparePair({ defaultCompareTracks: ['e9', 'gone'] }, ['e33', 'e9', 'i5'])).toEqual(['e33', 'e9']);
    expect(comparePair({ defaultCompareTracks: ['e9', 'i23'] }, ['whole'])).toEqual(['whole']);
    expect(comparePair({ defaultCompareTracks: ['e9', 'i23'] }, [])).toEqual([]);
  });
});

describe('landCompareLink', () => {
  it('drops populations the dataset lacks and keeps genes and the sub-tab', () => {
    expect(landCompareLink({ pops: ['e9', 'gone', 'i5'], genes: ['POMC'], mode: 'pathways' }, POPS))
      .toEqual({ pops: ['e9', 'i5'], genes: ['POMC'], mode: 'pathways' });
  });

  it('leaves the populations out when fewer than two are known (the default pair)', () => {
    expect(landCompareLink({ pops: ['e9', 'gone'], genes: ['POMC'] }, POPS)).toEqual({ genes: ['POMC'] });
    expect(landCompareLink(undefined, POPS)).toEqual({});
  });
});

describe('openCompareView and compareLink', () => {
  const pair = ['e9', 'i23'];

  it('fills a link\'s left-out defaults back in', () => {
    expect(openCompareView(undefined, pair)).toEqual({ pops: pair, genes: [], mode: 'genes' });
    expect(openCompareView({ genes: ['POMC'] }, pair)).toEqual({ pops: pair, genes: ['POMC'], mode: 'genes' });
    expect(openCompareView({ pops: ['i5', 'e33'], mode: 'pathways' }, pair))
      .toEqual({ pops: ['i5', 'e33'], genes: [], mode: 'pathways' });
  });

  it('leaves the default pair, no genes and the Genes sub-tab out of the link', () => {
    expect(compareLink({ pops: ['e9', 'i23'], genes: [], mode: 'genes' }, pair)).toEqual({});
    expect(compareLink({ pops: ['i23', 'e9'], genes: ['POMC'], mode: 'pathways' }, pair))
      .toEqual({ pops: ['i23', 'e9'], genes: ['POMC'], mode: 'pathways' });
  });

  it('round-trips: a link opened and written again is the same link', () => {
    for (const link of [{}, { genes: ['POMC', 'AGRP'] }, { pops: ['e33', 'i5', 'e9'], mode: 'pathways' as const }]) {
      expect(compareLink(openCompareView(link, pair), pair)).toEqual(link);
    }
  });

  it('copies, so a caller cannot change the pair through a view', () => {
    const view = openCompareView(undefined, pair);
    view.pops.push('i5');
    expect(pair).toEqual(['e9', 'i23']);
  });
});

// Entering Compare from the explorer used to open on the default pair with no
// genes, whatever was on screen: the reader picked the population and typed
// the genes a second time. A Compare with no view held now opens on them.
describe('seeding an untouched Compare from the explorer', () => {
  const pair = ['e9', 'i23'];

  // "Untouched" used to mean a link that names nothing, so the empty link a
  // reader left behind by clearing Compare's genes was seeded all over again.
  it('calls Compare untouched only when no link is held, not when the held link is empty', () => {
    expect(untouchedCompareLink(undefined)).toBe(true);
    expect(untouchedCompareLink({})).toBe(false);
    expect(untouchedCompareLink({ mode: 'genes' })).toBe(false);
    expect(untouchedCompareLink({ genes: ['POMC'] })).toBe(false);
    expect(untouchedCompareLink({ pops: ['e33', 'i5'] })).toBe(false);
    expect(untouchedCompareLink({ mode: 'pathways' })).toBe(false);
  });

  it('leads the pair with the population on screen, unless the pair already has it', () => {
    expect(seededPair(pair, 'e33', POPS)).toEqual(['e33', 'e9']);
    // Already in the curated pair: the pair stays as curated, in its order.
    expect(seededPair(pair, 'i23', POPS)).toEqual(['e9', 'i23']);
    // Compare itself, a stale id, or no track at all changes nothing.
    expect(seededPair(pair, 'compare', POPS)).toEqual(pair);
    expect(seededPair(pair, undefined, POPS)).toEqual(pair);
    expect(seededPair([], 'e33', POPS)).toEqual([]);
  });

  it('opens a Compare with no view held on the population on screen and the selected genes', () => {
    const seed = { trackId: 'e33', genes: ['POMC', 'AGRP', 'POMC'] };
    expect(openCompareView(undefined, pair, seed, POPS))
      .toEqual({ pops: ['e33', 'e9'], genes: ['POMC', 'AGRP'], mode: 'genes' });
  });

  // Default pair, POMC selected in the Gene Explorer, into Compare (seeded
  // with POMC), clear Compare's genes, leave, return: POMC came back, because
  // the cleared view is written `{}` and `{}` was read as "never opened".
  it('opens a held view that names nothing as written: cleared genes stay cleared', () => {
    const seed = { trackId: 'e9', genes: ['POMC'] };
    // First entry: nothing held, so the seed is taken.
    const entered = openCompareView(undefined, pair, seed, POPS);
    expect(entered).toEqual({ pops: pair, genes: ['POMC'], mode: 'genes' });
    // The reader clears the genes; this is the link Compare reports and the shell holds.
    const cleared = compareLink({ ...entered, genes: [] }, pair);
    expect(cleared).toEqual({});
    // Back in, with POMC still selected in the Gene Explorer.
    expect(openCompareView(cleared, pair, seed, POPS)).toEqual({ pops: pair, genes: [], mode: 'genes' });
    // The population on screen does not move the held pair either.
    expect(openCompareView(cleared, pair, { trackId: 'e33', genes: ['POMC'] }, POPS))
      .toEqual({ pops: pair, genes: [], mode: 'genes' });
  });

  it('opens a link that names anything as written: the held view wins', () => {
    const seed = { trackId: 'e33', genes: ['POMC'] };
    expect(openCompareView({ genes: ['NPY'] }, pair, seed, POPS)).toEqual({ pops: pair, genes: ['NPY'], mode: 'genes' });
    expect(openCompareView({ pops: ['i5', 'e9'] }, pair, seed, POPS)).toEqual({ pops: ['i5', 'e9'], genes: [], mode: 'genes' });
    expect(openCompareView({ mode: 'pathways' }, pair, seed, POPS)).toEqual({ pops: pair, genes: [], mode: 'pathways' });
  });

  it('opens the plain default view when no seed is passed (a link that has just landed)', () => {
    expect(openCompareView({}, pair, undefined, POPS)).toEqual({ pops: pair, genes: [], mode: 'genes' });
    // …which is the view the plain /compare link writes back.
    expect(compareLink(openCompareView({}, pair, undefined, POPS), pair)).toEqual({});
  });

  it('writes a seeded view as a link that reopens it, and leaves an unchanged one plain', () => {
    const seeded = openCompareView(undefined, pair, { trackId: 'e33', genes: ['POMC'] }, POPS);
    const link = compareLink(seeded, pair);
    expect(link).toEqual({ pops: ['e33', 'e9'], genes: ['POMC'] });
    // The link it reports is no longer untouched, so it is resumed as written.
    expect(untouchedCompareLink(link)).toBe(false);
    expect(openCompareView(link, pair, { trackId: 'i5', genes: ['NPY'] }, POPS)).toEqual(seeded);
    // On a pair population with nothing selected, the seed changes nothing.
    expect(compareLink(openCompareView(undefined, pair, { trackId: 'e9', genes: [] }, POPS), pair)).toEqual({});
  });
});

describe('sameCompareLink', () => {
  it('compares by value, treating an absent field as its default', () => {
    expect(sameCompareLink({}, { mode: 'genes' })).toBe(true);
    expect(sameCompareLink({ genes: ['POMC'] }, { genes: ['POMC'] })).toBe(true);
    expect(sameCompareLink({ pops: ['e9', 'i23'] }, { pops: ['i23', 'e9'] })).toBe(false);
    expect(sameCompareLink({ genes: ['POMC'] }, {})).toBe(false);
    expect(sameCompareLink({ mode: 'pathways' }, {})).toBe(false);
  });
});
