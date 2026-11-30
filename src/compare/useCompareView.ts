// The shell's hold on Compare's view: the link it last showed for a dataset,
// so leaving Compare and coming back resumes it and the URL can name it.
//
// CompareTab owns the view while it is open and reads where to start only
// when it mounts. So a link that LANDS (a Compare URL, Back or Forward onto
// one) bumps `epoch`, which the shell uses as CompareTab's key to remount it
// on the landed view; a change CompareTab REPORTS keeps the epoch, so the tab
// the user is working in is never remounted under them.
//
// A landed link is opened as written, once: `landed` stays true until the
// Compare it opened reports back. After that the held link is Compare's own
// account of itself, and it too is opened as written, even when it names
// nothing: the reader who cleared Compare's genes and left finds them still
// cleared.
//
// So `link` also says whether Compare has been opened on the active dataset:
// it is undefined until Compare first reports there (or a link lands), and
// only then is Compare seeded from what the explorer shows (compareView.ts,
// openCompareView). The hold lives in the explorer, above Compare, so that
// outlasts Compare unmounting; another dataset reads none and starts over.

import { useCallback, useState } from 'react';
import type { CompareViewState } from '../utils/analysisState';
import { sameCompareLink } from './compareView';

interface Held {
  datasetId: string;
  link: CompareViewState;
  epoch: number;
  landed: boolean;
}

export interface CompareViewHold {
  /**
   * The link held for the active dataset, or undefined when none is (another
   * dataset's is not resumed). Undefined means Compare has not been opened
   * here; `{}` is a held view that names nothing, and is not the same thing.
   */
  link: CompareViewState | undefined;
  /** CompareTab's key: changes only when a link lands. */
  epoch: number;
  /** The held link came from a URL and the Compare it opens has not reported yet. */
  landed: boolean;
  /** A Compare link landed on `datasetId`: remount Compare on it. */
  land: (datasetId: string, link: CompareViewState) => void;
  /** CompareTab reporting what it shows for the active dataset. A link equal to the held one changes nothing. */
  report: (link: CompareViewState) => void;
}

export function useCompareView(activeDatasetId: string): CompareViewHold {
  const [held, setHeld] = useState<Held>({ datasetId: '', link: {}, epoch: 0, landed: false });
  const land = useCallback((datasetId: string, link: CompareViewState) => {
    setHeld((prev) => ({ datasetId, link, epoch: prev.epoch + 1, landed: true }));
  }, []);
  const report = useCallback((link: CompareViewState) => {
    setHeld((prev) => {
      const same = prev.datasetId === activeDatasetId && sameCompareLink(prev.link, link);
      if (same && !prev.landed) return prev;
      // The same link keeps its identity, so a report that only spends the
      // landing does not read as a change of view.
      return { datasetId: activeDatasetId, link: same ? prev.link : link, epoch: prev.epoch, landed: false };
    });
  }, [activeDatasetId]);
  const here = held.datasetId === activeDatasetId;
  return {
    link: here ? held.link : undefined,
    epoch: held.epoch,
    landed: here && held.landed,
    land,
    report,
  };
}
