// React binding for the search vocabulary.
//
// Kept out of ./searchVocabulary.ts so that module stays React-free, as
// useAliasIndex.ts does for the nomenclature index. This is the only file that
// knows the vocabulary arrives asynchronously.
//
// The load is fired from an effect, and only once `enabled` is true, so the hub
// can wait for the visitor to reach for its search box: a visitor who never
// searches never downloads the names file. Every consumer shares one request
// (loadSearchVocabulary memoizes its promise).

import { useEffect, useState } from 'react';
import { loadSearchVocabulary, peekSearchVocabulary, subscribeSearchVocabulary } from './searchVocabulary';
import type { SearchVocabulary } from './searchTypes';

export interface SearchVocabularyOptions {
  /**
   * Follow the vocabulary as each source lands instead of waiting for all of
   * them. For suggestions, which can show the named genes as soon as the
   * same-origin names file arrives; not for a page whose counts must not shift.
   */
  partial?: boolean;
}

/**
 * The vocabulary once it has arrived, or null until then (and while disabled).
 * With `partial`, the richest stage that has arrived so far.
 *
 * A failure does not leave it null: loadSearchVocabulary never rejects and
 * resolves to whatever its sources yield, naming those that failed in
 * `missing`. Those are fetched again when the browser comes back online, and by
 * whoever calls loadSearchVocabulary (Try again, the next search); every mounted
 * consumer then follows, whichever of them asked.
 */
export function useSearchVocabulary(enabled = true, { partial = false }: SearchVocabularyOptions = {}): SearchVocabulary | null {
  // An already-loaded vocabulary is read synchronously, so a remount (each new
  // query remounts the results page) renders results on its first frame.
  const [vocabulary, setVocabulary] = useState<SearchVocabulary | null>(() => (enabled ? peekSearchVocabulary(partial) : null));
  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    // Without `partial`, only a finished load counts: that is the one peeked at without it.
    const unsubscribe = subscribeSearchVocabulary((v) => { if (alive && (partial || v === peekSearchVocabulary())) setVocabulary(v); });
    // A stage may have landed between the first render and this effect.
    const seen = peekSearchVocabulary(partial);
    if (seen) setVocabulary(seen);
    loadSearchVocabulary().then((v) => { if (alive) setVocabulary(v); });
    return () => { alive = false; unsubscribe(); };
  }, [enabled, partial]);
  const incomplete = Boolean(vocabulary?.missing?.length);
  useEffect(() => {
    if (!incomplete) return undefined;
    const reload = () => { void loadSearchVocabulary(); };
    window.addEventListener('online', reload);
    return () => window.removeEventListener('online', reload);
  }, [incomplete]);
  return vocabulary;
}
