// How many exports have failed in this tab. The export wrappers
// (utils/lazyExport.ts) report a failure and resolve, so a button's promise
// cannot say whether a file was written; useExportAction compares this count
// before and after its export and says "Downloaded" only when it did not move.
//
// It is also where a failure finds the control that should say so. A button
// whose export is running claims the next failure (ExportButton, the toolbar
// popovers) and shows the notice beside itself; a failure nobody claimed goes
// to the page-level fallback (ExportFailureFallback in App), so no export path
// can fail silently.

let failures = 0;

type FailureListener = () => void;
const claimants = new Set<FailureListener>();
let fallback: FailureListener | null = null;

/** Record one failed export (called where the failure is reported). */
export function noteExportFailure(): void {
  failures += 1;
  if (claimants.size > 0) for (const listener of Array.from(claimants)) listener();
  else fallback?.();
}

/** Failed exports so far in this tab. */
export function exportFailureCount(): number {
  return failures;
}

/**
 * Hear about the next export failure while this control's export is running.
 * Returns the release.
 */
export function claimExportFailure(listener: FailureListener): () => void {
  claimants.add(listener);
  return () => { claimants.delete(listener); };
}

/** The page-level listener for a failure no control claimed. Returns the release. */
export function setExportFailureFallback(listener: FailureListener): () => void {
  fallback = listener;
  return () => { if (fallback === listener) fallback = null; };
}
