import { SOURCE_REPO_URL } from '../data/siteInfo';
import { CHANGELOG } from './changelog';
import './changelog.css';

/** "Dec 22, 2026". The entries hold calendar dates, so they are read and written in UTC and never shift a day. */
const DATE = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });

/**
 * The release notes, shown in a dialog titled "Changelog" (the hub's and the
 * explorer's). The dialog names them and closes them, so this is only the
 * subtitle and the entries. They are written for readers; the technical record
 * of each change is CHANGELOG.md, which the subtitle links.
 */
export function ChangelogTab() {
  return (
    // The pane scrolls and its only control is the link at the top, so it is a Tab stop itself:
    // Safari, unlike Chrome, does not make a scroller one, and the keys could not reach it.
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region has to take focus to be scrolled from the keyboard
    <section className="changelog" aria-label="Release notes" tabIndex={0}>
      <div className="changelog-inner">
        <p className="changelog-sub">
          What changed in HypoExplorer, newest first. Features and study counts are as they were on each date.{' '}
          <a href={`${SOURCE_REPO_URL}/blob/main/CHANGELOG.md`} target="_blank" rel="noopener noreferrer">Technical changelog on GitHub</a>
        </p>

        {CHANGELOG.map((entry, i) => (
          <section key={`${entry.date} ${entry.title}`} className="changelog-entry">
            <time className="changelog-date" dateTime={entry.date}>{DATE.format(new Date(entry.date))}</time>

            {/* The timeline: a dot per release on one rule. Dropped on a phone, where the date sits above the title. */}
            <div className="changelog-rail" aria-hidden="true">
              {/* The newest release is marked in ink, not a color that would claim a meaning. */}
              <span className="changelog-dot" data-latest={i === 0 || undefined} />
              {i < CHANGELOG.length - 1 && <span className="changelog-line" />}
            </div>

            <div className="changelog-body">
              <h3 className="changelog-title">{entry.title}</h3>
              <ul>
                {entry.items.map((item) => <li key={item}>{item}</li>)}
              </ul>
            </div>
          </section>
        ))}
      </div>
    </section>
  );
}
