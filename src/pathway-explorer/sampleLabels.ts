// Short column names for the leading-edge heatmap.
//
// A 38px column has no room for "Control-Chow-M_302742-1_count". It used to
// show the last four letters of the id, which are often the part every id of a
// study has in common: seven columns headed "ount". The names here keep what
// tells one id from the others. They are a view's shorthand only: the tooltip
// and every export carry the id itself.

/** The longest name the slanted header is given room for. */
export const SAMPLE_LABEL_MAX = 14;
/** Accession-like ids longer than this keep only their last digits. */
const ACCESSION_MIN = 8;
const ACCESSION_DIGITS = 4;

const distinct = (labels: readonly string[]) => new Set(labels).size === labels.length;
const fits = (labels: readonly string[]) =>
  distinct(labels) && labels.every((label) => label.length > 0 && label.length <= SAMPLE_LABEL_MAX);

/** One part of an id, with the separator that stands before it ('' for the first). */
interface Part { before: string; text: string }

const partsOf = (id: string): Part[] => {
  const tokens = id.split(/([\s_.\-/]+)/);
  return tokens.filter((_, i) => i % 2 === 0).map((text, i) => ({ before: i ? tokens[i * 2 - 1] : '', text }));
};

const join = (parts: readonly Part[]) => parts.map((part, i) => (i ? part.before : '') + part.text).join('');

/** Drop the parts that every id shares at the same place, counting places from the end when `fromEnd`. */
function withoutShared(ids: ReadonlyArray<readonly Part[]>, fromEnd: boolean): Part[][] {
  const shortest = Math.min(...ids.map((parts) => parts.length));
  const at = (parts: readonly Part[], i: number) => parts[fromEnd ? parts.length - 1 - i : i];
  return ids.map((parts) => parts.filter((part, index) => {
    const i = fromEnd ? parts.length - 1 - index : index;
    return i >= shortest || ids.some((other) => at(other, i).text !== part.text);
  }));
}

/** "GSM6086522" → "6522": the last digits of a running number, more of them if four do not tell the ids apart. */
function lastDigits(labels: readonly string[]): string[] | null {
  if (!labels.every((label) => /^[A-Za-z]*\d+$/.test(label))) return null;
  const numbers = labels.map((label) => label.replace(/^\D+/, ''));
  for (let n = ACCESSION_DIGITS; n <= SAMPLE_LABEL_MAX; n += 1) {
    const tails = numbers.map((number) => number.slice(-n));
    if (distinct(tails)) return tails;
  }
  return null;
}

/** The longest run of neighbouring parts that fits and is different in every id. */
function longestRun(ids: ReadonlyArray<readonly Part[]>, fromEnd: boolean): string[] | null {
  const shortest = Math.min(...ids.map((parts) => parts.length));
  let best: { labels: string[]; length: number } | null = null;
  for (let start = 0; start < shortest; start += 1) {
    for (let end = start + 1; end <= shortest; end += 1) {
      const labels = ids.map((parts) => join(fromEnd ? parts.slice(parts.length - end, parts.length - start) : parts.slice(start, end)));
      const length = Math.max(...labels.map((label) => label.length));
      if (fits(labels) && (!best || length > best.length)) best = { labels, length };
    }
  }
  return best?.labels ?? null;
}

/** "Short photoperiod" samples as "Short 1", "Short 2", …: the group's first word and the sample's place in it. */
function groupAndNumber(ids: readonly string[], groupOf: (id: string) => string | undefined): string[] {
  const seen = new Map<string, number>();
  return ids.map((id) => {
    const group = groupOf(id) ?? '';
    const n = (seen.get(group) ?? 0) + 1;
    seen.set(group, n);
    return `${group.trim().split(/\s+/)[0].slice(0, SAMPLE_LABEL_MAX - 3)} ${n}`.trim();
  });
}

/**
 * One short name per sample, in the order given, no two alike. Pass a track's
 * whole sample list, not the columns on screen, so a sample keeps its name
 * when the view narrows to one comparison.
 */
export function sampleLabels(ids: readonly string[], groupOf: (id: string) => string | undefined): string[] {
  if (ids.length < 2) return [...ids];
  const split = ids.map(partsOf);
  const aligned = split.every((parts) => parts.length === split[0].length);
  // Ids with different numbers of parts are lined up from the end, where the replicate stands.
  const kept = withoutShared(aligned ? split : withoutShared(split, false), true);
  const labels = kept.map(join);
  if (labels.some((label) => label.length > ACCESSION_MIN)) {
    const digits = lastDigits(labels);
    if (digits) return digits;
  }
  if (fits(labels)) return labels;
  const run = longestRun(kept, !aligned);
  if (run) return run;
  const grouped = groupAndNumber(ids, groupOf);
  return fits(grouped) ? grouped : ids.map((_, i) => String(i + 1));
}
