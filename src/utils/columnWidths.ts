// Column widths, in characters (the unit Excel's own widths are in). A sheet
// that sets none opens at about eight, where "mouse_arc_hfd_gse225038:arcuate_logFC"
// and nine more headings like it all read "mouse_ar".
const MIN_WIDTH = 9;
/** A paragraph in a cell widens its column no further than this. */
const TEXT_WIDTH = 45;
/** A number needs no more: Excel rounds what it shows to the room there is. */
const NUMBER_WIDTH = 12;
/** Sheets run to tens of thousands of rows; the first ones say how wide a column is. */
const MEASURED_ROWS = 100;

/**
 * A width per column, from its heading and its first cells. The heading always
 * fits: a comparison's begin with the study and the track, and differ only in
 * their last word. In the sheet's own column order: like json_to_sheet, by where
 * each key first appears.
 */
export function columnWidths(rows: readonly Readonly<Record<string, unknown>>[]): Array<{ wch: number }> {
  const measured = rows.slice(0, MEASURED_ROWS);
  const headings = [...new Set(measured.flatMap((row) => Object.keys(row)))];
  return tableWidths(headings, measured.map((row) => headings.map((heading) => row[heading])));
}

/** The same rule for a sheet written from arrays, its header row apart. */
export function tableWidths(headings: readonly string[], rows: readonly (readonly unknown[])[]): Array<{ wch: number }> {
  const measured = rows.slice(0, MEASURED_ROWS);
  return headings.map((heading, column) => {
    const cells = measured.map((row) => Math.min(String(row[column] ?? '').length, typeof row[column] === 'number' ? NUMBER_WIDTH : TEXT_WIDTH));
    // One more than the text, so it never touches the next column.
    return { wch: Math.max(MIN_WIDTH, Math.max(heading.length, ...cells) + 1) };
  });
}
