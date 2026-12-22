// The curated HYPOMAP Visium section images: precomputed by
// scripts/render_visium_sections.R, pinned in data/expression/visium/ and
// shipped by the Visium builder under /expression/visium/sections/. The gene
// page offers them for the genes the index lists, each section beside its map
// of the authors' regional clusters.

import { EXTERNAL_REFERENCE_ROOTS } from '../expression-survey/externalReferenceFormat';
import { sourceJson } from '../expression-survey/sourceJson';

export interface VisiumSectionFrame { section: number; label: string; width: number; height: number; spots: number }
export interface VisiumSectionImage { section: number; file: string; bytes: number; sha256: string }
/**
 * Where one region of one section may be labelled: some of the region's own
 * spots in image pixels, best first, and how many spots it has there. The page
 * labels regions in the index's order, each over one of these spots, where the
 * label lies on the region's colour (placeLabels).
 */
export interface VisiumRegionAnchors { section: number; region: string; spots: number; points: Array<[number, number]> }
export interface VisiumSectionIndex {
  schemaVersion: 3;
  source: string;
  title: string;
  value: string;
  scale: { min: number; max: number; stops: string[]; above: string };
  order: string;
  sections: VisiumSectionFrame[];
  regions: {
    images: VisiumSectionImage[];
    colours: Array<{ key: string; name: string | null; colour: string }>;
    anchors: VisiumRegionAnchors[];
  };
  genes: Array<{ symbol: string; images: VisiumSectionImage[] }>;
  notes: string[];
  credit: string;
  license: string;
  licenseUrl: string;
}

const ROOT = `${EXTERNAL_REFERENCE_ROOTS.visium}/sections`;
const FILE = /^(?:regions|[A-Z0-9]+)\/section-\d+\.webp$/;
const HEX = /^#[0-9A-Fa-f]{6}$/;

function invalid(): never {
  throw new Error('Visium section index is inconsistent.');
}

function checkSet(set: string, images: VisiumSectionImage[], sections: number[]): void {
  if (!Array.isArray(images) || images.length !== sections.length) invalid();
  images.forEach((image, at) => {
    if (image.section !== sections[at] || image.file !== `${set}/section-${image.section}.webp` || !FILE.test(image.file)) invalid();
  });
}

/** Checks the index's shape, so a file name from it can only name an image under the sections root, and a colour only a colour. */
export function validateSectionIndex(index: VisiumSectionIndex): VisiumSectionIndex {
  if (index?.schemaVersion !== 3 || !Array.isArray(index.sections) || !Array.isArray(index.genes) || !index.sections.length) invalid();
  if (index.sections.some((frame, at) => frame.section !== at + 1 || !(frame.width > 0) || !(frame.height > 0))) invalid();
  const sections = index.sections.map((frame) => frame.section);
  if (!Array.isArray(index.scale?.stops) || index.scale.stops.length < 2 || !index.scale.stops.every((stop) => HEX.test(stop))) invalid();
  checkSet('regions', index.regions?.images, sections);
  if (!index.regions.colours.every((entry) => HEX.test(entry.colour))) invalid();
  const keys = new Set(index.regions.colours.map((entry) => entry.key));
  if (!Array.isArray(index.regions.anchors)) invalid();
  for (const entry of index.regions.anchors) {
    const frame = index.sections[entry.section - 1];
    if (!frame || !keys.has(entry.region) || !(entry.spots > 0) || !Array.isArray(entry.points) || !entry.points.length) invalid();
    for (const point of entry.points) {
      if (!Array.isArray(point) || !(point[0] >= 1 && point[0] <= frame.width && point[1] >= 1 && point[1] <= frame.height)) invalid();
    }
  }
  for (const gene of index.genes) {
    if (!/^[A-Z0-9]+$/.test(gene.symbol)) invalid();
    checkSet(gene.symbol, gene.images, sections);
  }
  return index;
}

/** The section index, or null when this build ships none. */
export async function loadSectionIndex(): Promise<VisiumSectionIndex | null> {
  try {
    return validateSectionIndex(await sourceJson<VisiumSectionIndex>('visium', `${ROOT}/index.json`));
  } catch {
    return null;
  }
}

/** One image's URL, tied to the app release like the rest of the atlas. */
export function sectionImageUrl(image: VisiumSectionImage): string {
  if (!FILE.test(image.file)) invalid();
  return `${ROOT}/${image.file}?v=${encodeURIComponent(__APP_VERSION__)}`;
}

const rgb = (hex: string): [number, number, number] =>
  [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as [number, number, number];

/** Light or dark text, whichever contrasts more with the region colour under it. */
export function labelInk(colour: string): 'light' | 'dark' {
  const [r, g, b] = rgb(colour).map((value) => {
    const v = value / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  // The relative luminance at which white and the ink (--text-primary) contrast equally.
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.218 ? 'light' : 'dark';
}

// ── Region labels ──────────────────────────────────────────────────────────
//
// A label names what lies under it, so where one may go is read from the image
// it is drawn on. The index's anchors are single spots of a region: at the
// tile's size a label is far larger than a spot (its box is some 20 by 7 of
// them), so one centred on a spot of a thin or scattered region mostly covered,
// and seemed to name, the region next to it.

/** Which region colour lies under each cell of a section's region image, CELL image pixels square. */
export interface RegionCells {
  columns: number;
  rows: number;
  /** Per cell, row by row: a colour's code, or NO_REGION for the background and blended edges. */
  codes: Uint8Array;
  /** Each region's colour code. Regions drawn in the same colour share one. */
  codeOf: ReadonlyMap<string, number>;
  /** Per code, the ink a label takes on that colour. */
  inks: ReadonlyArray<ReturnType<typeof labelInk>>;
}

/** About one display pixel where the tile draws the images. */
const CELL = 3;
const NO_REGION = 255;
/** How far (RGB distance) the lossy image may stray from a region's colour and still be it. */
const COLOUR_TOLERANCE = 12;

/** Reads a region image's pixels (RGBA) against the regions' colours. */
export function regionCells(
  pixels: ArrayLike<number>, width: number, height: number, colours: VisiumSectionIndex['regions']['colours'],
): RegionCells {
  const hexes = [...new Set(colours.map((entry) => entry.colour.toUpperCase()))];
  const palette = hexes.map(rgb);
  const columns = Math.floor(width / CELL);
  const rows = Math.floor(height / CELL);
  const codes = new Uint8Array(columns * rows).fill(NO_REGION);
  // This runs while the gene page loads, over some 34,000 cells a section:
  // squared distances, and a colour is looked up once.
  const codeOfColour = new Map<number, number>();
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const at = 4 * ((row * CELL + 1) * width + column * CELL + 1);
      const colour = pixels[at] * 65536 + pixels[at + 1] * 256 + pixels[at + 2];
      let found = codeOfColour.get(colour);
      if (found === undefined) {
        found = NO_REGION;
        let nearest = COLOUR_TOLERANCE ** 2;
        for (let code = 0; code < palette.length; code++) {
          const [r, g, b] = palette[code];
          const distance = (pixels[at] - r) ** 2 + (pixels[at + 1] - g) ** 2 + (pixels[at + 2] - b) ** 2;
          if (distance < nearest) { nearest = distance; found = code; }
        }
        codeOfColour.set(colour, found);
      }
      codes[row * columns + column] = found;
    }
  }
  return {
    columns, rows, codes, codeOf: new Map(colours.map((entry) => [entry.key, hexes.indexOf(entry.colour.toUpperCase())])), inks: hexes.map(labelInk),
  };
}

/** A region label placed on a section: its centre in image pixels. */
export interface PlacedLabel { region: string; x: number; y: number }

/** A label's box in cells. */
interface CellBox { column: number; row: number; columns: number; rows: number }

/**
 * The least share of a label's box its own region must fill. White text needs
 * more of it: what surrounds a dark region is mostly pale tissue and background.
 */
const LABEL_MIN_SHARE = { dark: 1 / 3, light: 1 / 2 };

/** How many cells of any box hold `code`, from one summed-area table. */
function cellCounter({ columns, rows, codes }: RegionCells, code: number): (box: CellBox) => number {
  const stride = columns + 1;
  const sums = new Int32Array(stride * (rows + 1));
  for (let row = 0; row < rows; row++) {
    let line = 0;
    for (let column = 0; column < columns; column++) {
      if (codes[row * columns + column] === code) line += 1;
      sums[(row + 1) * stride + column + 1] = sums[row * stride + column + 1] + line;
    }
  }
  return (box) => {
    const top = box.row * stride;
    const bottom = (box.row + box.rows) * stride;
    const right = box.column + box.columns;
    return sums[bottom + right] - sums[top + right] - sums[bottom + box.column] + sums[top + box.column];
  };
}

/** Whether no other region fills more of the box than `code` does. */
function leads({ columns, codes }: RegionCells, box: CellBox, code: number): boolean {
  const counts = new Map<number, number>();
  for (let row = box.row; row < box.row + box.rows; row++) {
    for (let column = box.column; column < box.column + box.columns; column++) {
      const here = codes[row * columns + column];
      if (here !== NO_REGION) counts.set(here, (counts.get(here) ?? 0) + 1);
    }
  }
  const own = counts.get(code) ?? 0;
  return [...counts.values()].every((count) => count <= own);
}

/**
 * The labels of one section where its image is drawn `scale` display pixels per
 * image pixel. Regions are taken in the index's order. Each is labelled over one
 * of its anchors, moved about it to where its own colour fills the most of the
 * label's box (`measure` gives a label's display width; every label is `height`
 * tall), inside the image and clear of the labels already placed by `gap`
 * display pixels.
 *
 * A region is left unlabelled, and the colour key names it, when no such place
 * holds enough of its own colour or another region fills more of it; and when a
 * larger region of the section is drawn in the same colour, since the image
 * cannot say which of the two a label there would name.
 */
export function placeLabels(
  anchors: readonly VisiumRegionAnchors[], frame: Pick<VisiumSectionFrame, 'section' | 'width' | 'height'>, scale: number,
  measure: (text: string) => number, cells: RegionCells, height = 12, gap = 1,
): PlacedLabel[] {
  if (!(scale > 0)) return [];
  const here = anchors.filter((entry) => entry.section === frame.section);
  const perCell = CELL * scale;
  const space = gap / perCell;
  const boxes: CellBox[] = [];
  const placed: PlacedLabel[] = [];
  const clear = (box: CellBox) => boxes.every((other) => box.column >= other.column + other.columns + space
    || other.column >= box.column + box.columns + space || box.row >= other.row + other.rows + space || other.row >= box.row + box.rows + space);
  for (const entry of here) {
    const code = cells.codeOf.get(entry.region);
    if (code === undefined) continue;
    if (here.some((other) => other !== entry && cells.codeOf.get(other.region) === code && other.spots > entry.spots)) continue;
    const columns = Math.ceil(measure(entry.region) / perCell);
    const rows = Math.ceil(height / perCell);
    const count = cellCounter(cells, code);
    const enough = LABEL_MIN_SHARE[cells.inks[code]] * columns * rows;
    let best: { box: CellBox; own: number; rank: number; off: number } | null = null;
    entry.points.forEach(([x, y], rank) => {
      const atColumn = Math.min(cells.columns - 1, Math.floor(x / CELL));
      const atRow = Math.min(cells.rows - 1, Math.floor(y / CELL));
      for (let row = Math.max(0, atRow - rows + 1); row <= atRow && row + rows <= cells.rows; row++) {
        for (let column = Math.max(0, atColumn - columns + 1); column <= atColumn && column + columns <= cells.columns; column++) {
          const box = { column, row, columns, rows };
          const own = count(box);
          if (own < enough) continue;
          // Equally good places: the better anchor, then the one nearest its centre.
          const off = Math.hypot(column + columns / 2 - atColumn, row + rows / 2 - atRow);
          if (best && (own < best.own || (own === best.own && (rank > best.rank || off >= best.off)))) continue;
          if (clear(box)) best = { box, own, rank, off };
        }
      }
    });
    const found = best as { box: CellBox } | null;
    if (!found || !leads(cells, found.box, code)) continue;
    boxes.push(found.box);
    placed.push({ region: entry.region, x: (found.box.column + columns / 2) * CELL, y: (found.box.row + rows / 2) * CELL });
  }
  return placed;
}
