// The first Tab stop of every view: past the header (and, in the explorer, the
// population list) to the view's main content. Drawn only while it is focused.
//
// The app routes on the URL hash, so the press moves focus itself instead of
// following "#main".
//
// For the same reason a new view is not a new page to the browser: the control
// that was pressed leaves with the old view, focus falls on the page itself,
// and the next Tab starts wherever that control used to be, past the skip link
// and the header. useViewArrival puts it back at the top, on a marker just
// before the link that carries the new view's name for a screen reader.

import { useEffect, useRef } from 'react';
import { focusRegion } from './focusHandoff';
import './siteChrome.css';

/** The view's own <main> (the prerendered introduction in index.html has one too), else what follows its header. */
function mainContent(): HTMLElement | null {
  const main = [...document.querySelectorAll<HTMLElement>('main')].find((el) => !el.closest('#skeleton'));
  const after = document.querySelector('.site-header')?.nextElementSibling;
  return main ?? (after instanceof HTMLElement ? after : null);
}

const ARRIVAL_ID = 'view-arrival';

/**
 * On a change of view (the key useViewScroll takes), moves focus to the marker,
 * but only when nothing holds it: a view that places focus itself (a study
 * record's title, a search box that stays) has done so by now, in its own
 * effects. Nothing is drawn and nothing scrolls: Back has an offset to restore.
 */
export function useViewArrival(viewKey: string, name: string): void {
  const previous = useRef(viewKey);
  useEffect(() => {
    if (previous.current === viewKey) return;
    previous.current = viewKey;
    const marker = document.getElementById(ARRIVAL_ID);
    if (!marker) return;
    // Still on the marker from the last arrival (Back, twice) is nobody's place
    // either: let go first, or the next name would not be read.
    marker.blur();
    if (document.activeElement && document.activeElement !== document.body) return;
    marker.textContent = name;
    // Read once, on arrival: left there it would name this view on the next one.
    marker.addEventListener('blur', () => { marker.textContent = ''; }, { once: true });
    marker.focus({ preventScroll: true });
  }, [viewKey, name]);
}

export function SkipLink() {
  return (
    <>
      <span id={ARRIVAL_ID} className="visually-hidden" tabIndex={-1} style={{ outline: 'none' }} />
      {/* biome-ignore lint/a11y/useValidAnchor: it is a link within the page; only the hash is not its to write */}
      <a href="#main" className="skip-link" onClick={(e) => {
        e.preventDefault();
        const main = mainContent();
        if (main) focusRegion(main);
      }}>
        Skip to main content
      </a>
    </>
  );
}
