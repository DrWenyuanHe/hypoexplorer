import { CHANGELOG } from './changelog';
import './changelog.css';

/**
 * The release notes, shown in a dialog titled "Changelog" (the hub's and the
 * explorer's). The dialog names them and closes them, so this is only the
 * subtitle and the entries.
 */
export function ChangelogTab() {
  return (
    // The pane scrolls and holds no control, so it is a Tab stop itself: Safari,
    // unlike Chrome, does not make a scroller one, and the keys could not reach it.
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region has to take focus to be scrolled from the keyboard
    <section className="changelog" aria-label="Release notes" tabIndex={0}>
      <div className="changelog-inner">
        <p className="changelog-sub">
          Release notes. Features and dataset counts reflect each release date.
        </p>

        {CHANGELOG.map((entry, i) => (
          <section key={`${entry.date} ${entry.title}`} className="changelog-entry">
            <div className="changelog-date">{entry.date}</div>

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
