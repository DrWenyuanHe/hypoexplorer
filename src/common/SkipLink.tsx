// The first Tab stop of every view: past the header (and, in the explorer, the
// population list) to the view's main content. Drawn only while it is focused.
//
// The app routes on the URL hash, so the press moves focus itself instead of
// following "#main".

import { focusRegion } from './focusHandoff';
import './siteChrome.css';

/** The view's own <main> (the prerendered introduction in index.html has one too), else what follows its header. */
function mainContent(): HTMLElement | null {
  const main = [...document.querySelectorAll<HTMLElement>('main')].find((el) => !el.closest('#skeleton'));
  const after = document.querySelector('.site-header')?.nextElementSibling;
  return main ?? (after instanceof HTMLElement ? after : null);
}

export function SkipLink() {
  return (
    // biome-ignore lint/a11y/useValidAnchor: it is a link within the page; only the hash is not its to write
    <a href="#main" className="skip-link" onClick={(e) => {
      e.preventDefault();
      const main = mainContent();
      if (main) focusRegion(main);
    }}>
      Skip to main content
    </a>
  );
}
