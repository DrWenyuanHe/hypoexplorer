// How many exports have failed in this tab. The export wrappers
// (utils/lazyExport.ts) report a failure and resolve, so a button's promise
// cannot say whether a file was written; useExportAction compares this count
// before and after its export and says "Downloaded" only when it did not move.

let failures = 0;

/** Record one failed export (called where the failure is reported). */
export function noteExportFailure(): void {
  failures += 1;
}

/** Failed exports so far in this tab. */
export function exportFailureCount(): number {
  return failures;
}
