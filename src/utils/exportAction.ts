// The export-action seam — what an export CLICK does, beside the workbook seam
// (utils/workbook.ts) which owns what an export WRITES.
//
// Every export button in the app repeats the same three mechanics, and each was
// spelled out by hand at every site:
//
//  1. Busy state: flip a flag, hand the promise off, clear the flag a moment
//     after the file lands. Five copies, and one of them (SummaryTable) started
//     its reset timer synchronously instead of chaining the promise — so its
//     "Downloading…" label was a fixed 1 s animation that described nothing.
//  2. The filename: the same forbidden-character class, spelled five times.
//  3. The transport: create an <a>, set href + download, click it. Twice.
//
// The delay is an argument; every site takes the default, the app's one
// confirmation dwell (CONFIRM_DWELL_MS in common/motion.ts).
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { CONFIRM_DWELL_MS } from '../common/motion';
import { exportFailureCount, offerExportRun, withdrawExportRun, withinExportRun } from './exportFailures';
import type { ExportRun } from './exportFailures';

// Exports in flight across the whole tab, whichever component started them.
// The update prompt reads it: asking to reload while a file is still being
// written would interrupt the reader and could lose the file.
let inFlight = 0;

/** How many exports started through `useExportAction` have yet to settle. */
export function exportsBusy(): number {
  return inFlight;
}

/** What an export body may return: true or false when it knows whether a file was written. */
type ExportOutcome = void | boolean;

/** The `run` of useExportAction, for a caller that renders menu items into another component's export control. */
export type RunExport = ExportAction['run'];

interface ExportAction {
  /** True while an export is in flight, and for `settleMs` after it lands. */
  busy: boolean;
  /**
   * True for the `settleMs` after an export finished without throwing: the
   * button says "Downloaded" then, instead of still saying "Preparing…".
   */
  done: boolean;
  /**
   * Start one export. Fire-and-forget: `busy` clears once the returned promise
   * settles (writeWorkbook never rejects) plus the settle delay. A click while
   * an export is already running is ignored, so the state cannot be started
   * twice by a button that renders no disabled state.
   */
  run: (start: () => ExportOutcome | Promise<ExportOutcome>) => void;
}

/**
 * Busy state for one export button.
 *
 * `settleMs` holds the busy label up briefly AFTER the promise resolves: the
 * browser's own save step follows the resolve, and a label that vanished on the
 * same frame read as if nothing had happened.
 */
export function useExportAction(settleMs = CONFIRM_DWELL_MS): ExportAction {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  // Mirrors `busy` for the re-entrancy check, which has to read the CURRENT
  // value from inside a stable callback rather than a closed-over render.
  const busyRef = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);
  // The run just started, while it is on offer to the control that shows it
  // (utils/exportFailures.ts); `offers` counts them, to end each offer below.
  const offer = useRef<ExportRun | null>(null);
  const [offers, countOffer] = useReducer((n: number) => n + 1, 0);

  // A settle must not outlive the component that owns it — neither a timer that
  // is already pending, nor one an export still in flight would schedule after
  // the view closed (closing the modal mid-export is the ordinary case).
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (timer.current !== null) clearTimeout(timer.current);
      if (offer.current) withdrawExportRun(offer.current);
    };
  }, []);

  // The control that shows this export claims the run in its own effect, as it
  // turns busy, and React runs a child's effects before its parent's. A run
  // still on offer here has no such control: its failure is the fallback's,
  // and no control that turns busy later may take it.
  useEffect(() => {
    if (offers === 0 || !offer.current) return;
    withdrawExportRun(offer.current);
    offer.current = null;
  }, [offers]);

  const run = useCallback((start: () => ExportOutcome | Promise<ExportOutcome>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setDone(false);
    // The export wrappers report a failure and resolve, so success is read
    // from the failure count rather than from the promise.
    const failuresBefore = exportFailureCount();
    // This export's identity: a failure reported from inside `start` reaches
    // the control that shows this export, and no other busy control.
    if (offer.current) withdrawExportRun(offer.current);
    const thisRun = mounted.current ? offerExportRun() : null;
    offer.current = thisRun;
    if (thisRun) countOffer();
    inFlight += 1;
    const settle = (ok: boolean) => {
      // Counted down whether or not the button is still on screen.
      inFlight = Math.max(0, inFlight - 1);
      if (!mounted.current) return;
      if (ok) setDone(true);
      timer.current = setTimeout(() => {
        timer.current = null;
        busyRef.current = false;
        setBusy(false);
        setDone(false);
      }, settleMs);
    };
    // `start()` runs synchronously (the export body is built from render state
    // and must not observe a later frame); only the settle waits on it. Both
    // outcomes settle — a stuck busy button is worse than a silent failure, and
    // reporting failures is lazyExport's job.
    try {
      // An export that returns the wrapper's result (withXLSX and friends
      // resolve true or false) says for itself whether it wrote a file; one
      // that returns nothing falls back to the failure count.
      Promise.resolve(withinExportRun(thisRun, start)).then(
        (result) => settle(result === true || (result !== false && exportFailureCount() === failuresBefore)),
        () => settle(false),
      );
    } catch (err) {
      settle(false);
      throw err;
    }
  }, [settleMs]);

  return { busy, done, run };
}

// The characters Windows and macOS reject in a filename. Pathway and gene names
// carry all of them ("Signaling by NOTCH1 t(7;9)", "HLA-DRB1*04").
const UNSAFE_FILENAME_CHARS = /[\\/:*?"<>|]/g;

/**
 * One export filename: the parts joined with `_`, each stripped of the
 * characters a filesystem would reject, plus the extension.
 *
 * A nullish part stringifies to "undefined" exactly as the template literals
 * this replaces did — the filenames are user-visible artifacts, so this is a
 * byte-for-byte move, not a cleanup.
 */
export function exportFilename(parts: Array<string | undefined>, extension: string): string {
  return `${parts.map((p) => `${p}`.replace(UNSAFE_FILENAME_CHARS, '_')).join('_')}.${extension}`;
}

/**
 * Hand a file to the browser: the anchor dance every non-xlsx export repeats.
 * `href` is a data:/blob: URL the caller has already built — this owns only the
 * delivery, never the content.
 */
export function downloadFile(filename: string, href: string): void {
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  a.click();
}
