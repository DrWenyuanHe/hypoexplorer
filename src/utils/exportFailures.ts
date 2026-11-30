// How many exports have failed in this tab. The export wrappers
// (utils/lazyExport.ts) report a failure and resolve, so a button's promise
// cannot say whether a file was written; useExportAction compares this count
// before and after its export and says "Downloaded" only when it did not move.
//
// It is also where a failure finds the control that should say so, and only
// that control. Each export started through useExportAction is a run with its
// own identity; three steps tie a failure to the control of the run it
// happened in:
//
//  1. The run is current while its body executes (withinExportRun). The
//     wrappers read it on entry and set it again around the bodies they call
//     later, so it follows the export through its awaits, and they report a
//     failure with the run they were entered under.
//  2. The control that shows the run's busy state (ExportButton, the toolbar
//     popovers) claims it as it turns busy, and keeps it until it is idle.
//  3. A failure goes to the claim of its run. One that has no run (an export
//     started from a plain button, or a wrapper called after an await in the
//     body, where the run is no longer current), or whose control never
//     claimed it or has left the page, goes to the page-level fallback
//     (ExportFailureFallback in App).
//
// So one failure is one notice: never beside another export that is running or
// showing "Downloaded", and never silent.

let failures = 0;

type FailureListener = () => void;

/** The identity of one export started through useExportAction. */
export type ExportRun = symbol;

let current: ExportRun | null = null;
/** Runs that have started and wait for the control that shows them. */
const offered = new Set<ExportRun>();
const claims = new Map<ExportRun, FailureListener>();
let fallback: FailureListener | null = null;

/** A new run, on offer to the control that turns busy for it. */
export function offerExportRun(): ExportRun {
  const run: ExportRun = Symbol('export run');
  offered.add(run);
  return run;
}

/** End the offer: a run no control has claimed by now belongs to the fallback. */
export function withdrawExportRun(run: ExportRun): void {
  offered.delete(run);
}

/** The run whose body is executing, if any. Read it before the first await. */
export function currentExportRun(): ExportRun | null {
  return current;
}

/**
 * Call `body` with `run` as the current run. It covers the synchronous part of
 * `body` only: code that continues after an await must be entered again.
 */
export function withinExportRun<T>(run: ExportRun | null, body: () => T): T {
  const outer = current;
  current = run;
  try {
    return body();
  } finally {
    current = outer;
  }
}

/**
 * Record one failed export (called where the failure is reported) and show it:
 * beside the control that claimed `run`, else at page level. `run` defaults to
 * the one executing; pass it when reporting after an await.
 */
export function noteExportFailure(run: ExportRun | null = current): void {
  failures += 1;
  const claim = run ? claims.get(run) : undefined;
  if (claim) claim();
  else fallback?.();
}

/** Failed exports so far in this tab. */
export function exportFailureCount(): number {
  return failures;
}

/**
 * For a control that has just turned busy: take the runs on offer, and hear
 * about their failures (no one else's) until the release this returns.
 *
 * A control's busy flag comes from the component that called useExportAction,
 * so its effect runs before that hook's (React runs a child's effects first),
 * which is where the offer ends. The runs on offer are therefore the ones
 * started in the update that made this control busy: one, unless a single
 * handler started several.
 */
export function claimStartedExportRuns(listener: FailureListener): () => void {
  const mine = Array.from(offered);
  offered.clear();
  for (const run of mine) claims.set(run, listener);
  return () => {
    for (const run of mine) if (claims.get(run) === listener) claims.delete(run);
  };
}

/** The page-level listener for a failure no control claimed. Returns the release. */
export function setExportFailureFallback(listener: FailureListener): () => void {
  fallback = listener;
  return () => { if (fallback === listener) fallback = null; };
}
