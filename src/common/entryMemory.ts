// What a reader opened on a page, kept with its history entry.
//
// "Show all" and the folds are the page's own state, so a reader who opened a
// row from a lengthened list and came Back used to find the list short again,
// their row gone and the page too short for the scroll offset they left
// (common/viewScroll.ts). The entry's state remembers what they opened, so Back
// builds the page as tall as it was. A new visit is a new entry and starts
// fresh, and so does another gene, pathway or query on the same entry.

import { useCallback, useEffect, useState } from 'react';
import { ENTRY, addressOnScreen, entryBehind } from './viewScroll';

const KEY = 'hxOpened';

/** The lists and folds the reader changed: true when opened, false when closed. */
export type Opened = Readonly<Record<string, boolean>>;

/** The page an address names, without its scope: `#/gene/POMC/Aging` and `#/gene/POMC` are one. */
export const subjectOf = (address: string) => (/#[^?]*/.exec(address)?.[0] ?? '').split('/').slice(0, 3).join('/');

/**
 * What the entry on screen holds, whole: each part of a page knows only what it
 * opened itself. Needed once the reader has followed an address away from it.
 */
let onScreen: { page: string; opened: Opened } = { page: '', opened: {} };

/**
 * What was opened while a followed address was being checked, by the entry of the
 * page still on screen: the browser writes to the current entry only, and that
 * is the followed one by then.
 */
const late = new Map<unknown, typeof onScreen>();

/** What this entry holds, for whichever page it was written. */
function held(): unknown {
  const state = window.history.state as Record<string, unknown> | null;
  return late.get(state?.[ENTRY]) ?? state?.[KEY];
}

/** What this entry holds for `page`; nothing when it was written for another page. */
function recall(page: string): Opened {
  if (onScreen.page === page && entryBehind()) return onScreen.opened;
  const kept = held() as { page?: unknown; opened?: unknown } | undefined;
  if (kept?.page !== page || typeof kept.opened !== 'object' || !kept.opened) return {};
  return kept.opened as Opened;
}

/**
 * What this entry remembers, as the state of a new entry for the same page
 * (appRouter.ts); null when that is nothing. The page it was written for goes
 * with it, so it opens nothing anywhere else.
 */
export function openedOnThisEntry(): Record<string, unknown> | null {
  const kept = held();
  return kept ? { [KEY]: kept } : null;
}

/** Writes `opened` to the entry of the page on screen. Its other state (the scroll id, say) is kept. */
function keep(page: string, opened: Opened): void {
  onScreen = { page, opened };
  const behind = entryBehind();
  if (behind) { late.set(behind, onScreen); return; }
  const state = window.history.state as Record<string, unknown> | null;
  late.delete(state?.[ENTRY]);
  window.history.replaceState({ ...state, [KEY]: { page, opened } }, '');
}

/** Takes up what this entry holds for `page`, and writes to it what could not be written before. */
function arrive(page: string): typeof onScreen {
  onScreen = { page, opened: recall(page) };
  const id = (window.history.state as Record<string, unknown> | null)?.[ENTRY];
  if (late.get(id)?.page === page && !entryBehind()) keep(page, onScreen.opened);
  return onScreen;
}

function remember(page: string, name: string, open: boolean): void {
  const opened = recall(page);
  if (opened[name] !== open) keep(page, { ...opened, [name]: open });
}

/** An address without the settings after its `?`. */
const place = (address: string) => address.split('?')[0];

/**
 * The lists and folds of `page` (its kind and subject, "gene:POMC") that the
 * reader opened or closed on this history entry, and the setter that records
 * one. A name that is not there keeps the page's own default.
 */
export function useEntryMemory(page: string): [Opened, (name: string, open: boolean) => void] {
  const [shown, setShown] = useState(() => ({ page, opened: recall(page) }));
  const setOpen = useCallback((name: string, open: boolean) => {
    remember(page, name, open);
    setShown((h) => {
      const opened = h.page === page ? h.opened : recall(page);
      return h.page === page && opened[name] === open ? h : { page, opened: { ...opened, [name]: open } };
    });
  }, [page]);
  // An address followed on the page can leave it on screen under another entry.
  // One the router put back (a dead link, a scope that does not exist) moved
  // nothing, so the lists stay as they are and its entry is told of them. One
  // that names another scope of the page, as Back does, shows what its own
  // entry holds. Not popstate, which the page hears before the router does,
  // except for Back to the same address, which no hashchange follows.
  useEffect(() => {
    arrive(page);
    const show = () => setShown(arrive(page));
    const onBack = (event: PopStateEvent) => {
      if (event.state && window.location.href === addressOnScreen()) show();
    };
    const onFollowed = (event: HashChangeEvent) => {
      if (place(event.newURL) !== place(window.location.href)) {
        if (onScreen.page === page && Object.keys(onScreen.opened).length) keep(page, onScreen.opened);
      } else if (subjectOf(event.oldURL) === subjectOf(event.newURL)) {
        show();
      }
    };
    window.addEventListener('popstate', onBack);
    window.addEventListener('hashchange', onFollowed);
    return () => {
      window.removeEventListener('popstate', onBack);
      window.removeEventListener('hashchange', onFollowed);
    };
  }, [page]);
  return [shown.page === page ? shown.opened : recall(page), setOpen];
}
