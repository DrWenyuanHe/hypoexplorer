// The gene page's HYPOMAP Visium sections: a button on the Visium tile opening
// all nine sections in a modal, each as a pair: the authors' regional clusters
// (each labelled where a label fits on it) and the gene. For the curated genes the gene images are
// precomputed (src/search/visiumSectionIndex.ts). With interactive maps enabled
// (VITE_VISIUM_MAPS, src/search/visiumMaps.ts), any other measured gene is drawn
// here on a canvas from its per-spot counts, in the same frames and colours,
// with a readout of the spot under the pointer.
//
// The dialog takes its final size on the first frame: the legend, key, the
// status line and the section frames render at once (each frame sized from the
// index, each caption line already in place), and only the gene's spots arrive
// later, one canvas per animation frame, fading in over the frame's tint.

import { createContext, type KeyboardEvent, type ReactNode, type RefObject, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { HelpTip } from '../common/HelpTip';
import { LoadFailed } from '../common/LoadFailed';
import { Modal } from '../common/Modal';
import { SwapLabel } from '../common/SwapLabel';
import {
  labelInk, loadSectionIndex, type PlacedLabel, placeLabels, type RegionCells, regionCells, sectionImageUrl, type VisiumSectionFrame,
  type VisiumSectionIndex,
} from './visiumSectionIndex';
import { type GeneMap, loadGeneMap, peekGeneMap, visiumMapsEnabled } from './visiumMaps';
import { type MapGeometry, POSITION_SCALE } from './visiumMapFormat';

let indexRequest: Promise<VisiumSectionIndex | null> | null = null;
/** The index once it has loaded, so a later tile or a reopened dialog renders it on its first frame. */
let indexValue: VisiumSectionIndex | null = null;
/** One index request per session; a failure is forgotten so a later visit retries. */
function sectionIndex(): Promise<VisiumSectionIndex | null> {
  indexRequest ??= loadSectionIndex().then((index) => {
    if (!index) indexRequest = null;
    else indexValue = index;
    return index;
  });
  return indexRequest;
}

/** Starts the index request early (the tile calls it while its atlases load), so the button arrives with the tile. */
export function prefetchVisiumSections(): void { void sectionIndex(); }

/** Test seam. */
export function resetSectionIndex(): void { indexRequest = null; indexValue = null; }

/**
 * Whether the tile will hold sections for a gene, as far as is known now: a curated gene always; with
 * interactive maps on, any gene the maps are not already known to lack; with them off, none until the index
 * names it curated. The tile draws its carousel's and its button's places only for a gene that will fill them.
 */
export function visiumSectionsExpected(gene: string): boolean {
  const human = gene.toUpperCase();
  if (indexValue?.genes.some((entry) => entry.symbol === human)) return true;
  // The maps are keyed by the atlas's (human) symbol; the page's may be a mouse one ('Glp1r').
  return visiumMapsEnabled() && peekGeneMap(gene) !== null && peekGeneMap(human) !== null;
}

/** visiumSectionsExpected, read again once the section index arrives (it can name a curated gene). */
export function useVisiumSectionsExpected(gene: string): boolean {
  const [, setIndexed] = useState(() => indexValue !== null);
  useEffect(() => {
    if (indexValue) return;
    let live = true;
    void sectionIndex().then(() => { if (live) setIndexed(true); });
    return () => { live = false; };
  }, []);
  return visiumSectionsExpected(gene);
}

/** The value colors: the stops interpolated linearly in RGB into 256 levels, as the section images are drawn. */
export function valuePalette(stops: string[]): string[] {
  const rgb = stops.map((stop) => [1, 3, 5].map((at) => Number.parseInt(stop.slice(at, at + 2), 16)));
  return Array.from({ length: 256 }, (_, level) => {
    const t = (level / 255) * (rgb.length - 1);
    const at = Math.min(Math.floor(t), rgb.length - 2);
    const f = t - at;
    const channel = (c: number) => Math.round(rgb[at][c] + (rgb[at + 1][c] - rgb[at][c]) * f);
    return `rgb(${channel(0)}, ${channel(1)}, ${channel(2)})`;
  });
}

/** The color level of a value on the scale: 0 for zero, 255 at or above the top. */
export const valueLevel = (value: number, max: number): number => Math.max(0, Math.min(255, Math.round((Math.min(value, max) / max) * 255)));

/** Canvas pixels per image pixel, so discs stay round on high-density screens. */
const CANVAS_SCALE = 2;

// ── Drawing: one canvas per animation frame ────────────────────────────────
//
// Nine sections of about 10,000 discs each would block the dialog's first
// frames if drawn together; queued, each frame draws one.

const drawQueue: Array<() => void> = [];
let drawFrame = 0;
const nextFrame = (run: () => void): number =>
  typeof requestAnimationFrame === 'function' ? requestAnimationFrame(run) : (setTimeout(run, 16) as unknown as number);

function runDraws(): void {
  drawFrame = 0;
  drawQueue.shift()?.();
  if (drawQueue.length) drawFrame = nextFrame(runDraws);
}

/** Queues a draw for a coming frame; the returned function withdraws it. */
function scheduleDraw(job: () => void): () => void {
  drawQueue.push(job);
  if (!drawFrame) drawFrame = nextFrame(runDraws);
  return () => {
    const at = drawQueue.indexOf(job);
    if (at >= 0) drawQueue.splice(at, 1);
  };
}

function SpotCanvas({ map, frame, palette, max, label }: { map: GeneMap; frame: VisiumSectionFrame; palette: string[]; max: number; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => scheduleDraw(() => {
    const canvas = ref.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    const { geometry, values } = map;
    const start = geometry.sections.slice(0, frame.section - 1).reduce((sum, s) => sum + s.spots, 0);
    const section = geometry.sections[frame.section - 1];
    const radius = section.radius * CANVAS_SCALE;
    const unit = CANVAS_SCALE / POSITION_SCALE;
    const buckets: number[][] = Array.from({ length: 256 }, () => []);
    for (let k = start; k < start + section.spots; k++) buckets[valueLevel(values[k], max)].push(k);
    context.fillStyle = '#FFFFFF';
    context.fillRect(0, 0, frame.width * CANVAS_SCALE, frame.height * CANVAS_SCALE);
    // Lowest level first, so a higher value is drawn over its neighbours, as in the section images.
    buckets.forEach((spots, level) => {
      if (!spots.length) return;
      context.fillStyle = palette[level];
      context.beginPath();
      for (const k of spots) {
        const x = geometry.x[k] * unit;
        const y = geometry.y[k] * unit;
        context.moveTo(x + radius, y);
        context.arc(x, y, radius, 0, 2 * Math.PI);
      }
      context.fill();
    });
    // Fades in once drawn (search.css), never as an empty frame.
    canvas.dataset.drawn = '';
  }), [map, frame, palette, max]);
  return (
    <canvas ref={ref} className="visium-sections-canvas" data-section={frame.section}
      width={frame.width * CANVAS_SCALE} height={frame.height * CANVAS_SCALE} role="img" aria-label={label} />
  );
}

// ── The spot under the pointer ─────────────────────────────────────────────
//
// A grid one disc across, built once per section from the geometry, answers
// "which spot is here" from at most nine cells. Pointer moves are coalesced to
// one lookup per frame, and the readout is one element whose text and
// translate are written directly: no React render per move, and no work at all
// while the pointer is still. A finger is different from a mouse: it shows the
// readout only when it taps (lifts where it landed), never while it scrolls.

interface SpotGrid { start: number; cell: number; cols: number; rows: number; offsets: Uint32Array; spots: Uint32Array }
const grids = new WeakMap<MapGeometry, SpotGrid[]>();

function sectionGrid(geometry: MapGeometry, at: number): SpotGrid {
  let list = grids.get(geometry);
  if (!list) { list = []; grids.set(geometry, list); }
  const known = list[at];
  if (known) return known;
  const section = geometry.sections[at];
  const start = geometry.sections.slice(0, at).reduce((sum, s) => sum + s.spots, 0);
  const cell = Math.max(1, section.radius * 2);
  const cols = Math.ceil(section.width / cell) + 1;
  const rows = Math.ceil(section.height / cell) + 1;
  const cellOf = (k: number) => {
    const col = Math.min(cols - 1, Math.max(0, Math.floor(geometry.x[k] / POSITION_SCALE / cell)));
    const row = Math.min(rows - 1, Math.max(0, Math.floor(geometry.y[k] / POSITION_SCALE / cell)));
    return row * cols + col;
  };
  // A counting sort of the section's spots by cell.
  const offsets = new Uint32Array(cols * rows + 1);
  for (let k = start; k < start + section.spots; k++) offsets[cellOf(k) + 1]++;
  for (let c = 0; c < cols * rows; c++) offsets[c + 1] += offsets[c];
  const fill = offsets.slice(0, cols * rows);
  const spots = new Uint32Array(section.spots);
  for (let k = start; k < start + section.spots; k++) spots[fill[cellOf(k)]++] = k;
  const grid = { start, cell, cols, rows, offsets, spots };
  list[at] = grid;
  return grid;
}

/** The spot whose disc holds (x, y), in image pixels of section `at` (0-based), or -1. */
export function spotAt(geometry: MapGeometry, at: number, x: number, y: number): number {
  const section = geometry.sections[at];
  if (!section) return -1;
  const grid = sectionGrid(geometry, at);
  const col = Math.floor(x / grid.cell);
  const row = Math.floor(y / grid.cell);
  // Discs touch their neighbours, so a point between three discs still names the nearest.
  let best = -1;
  let bestDistance = (section.radius * 1.2) ** 2;
  for (let r = row - 1; r <= row + 1; r++) {
    if (r < 0 || r >= grid.rows) continue;
    for (let c = col - 1; c <= col + 1; c++) {
      if (c < 0 || c >= grid.cols) continue;
      const cell = r * grid.cols + c;
      for (let i = grid.offsets[cell]; i < grid.offsets[cell + 1]; i++) {
        const k = grid.spots[i];
        const dx = geometry.x[k] / POSITION_SCALE - x;
        const dy = geometry.y[k] / POSITION_SCALE - y;
        const distance = dx * dx + dy * dy;
        if (distance <= bestDistance) { best = k; bestDistance = distance; }
      }
    }
  }
  return best;
}

const fmtSpotValue = (value: number): string => (value === 0 ? '0' : value.toFixed(2));

/**
 * What a section shows, in words, for a reader who cannot point at its spots:
 * how many spots carry a count and the regions holding its highest values.
 * The per-region values themselves are in the tile's region table.
 */
export function sectionSummary(map: GeneMap, at: number): string {
  const section = map.geometry.sections[at];
  if (!section) return '';
  const start = map.geometry.sections.slice(0, at).reduce((sum, s) => sum + s.spots, 0);
  const top = new Map<string, number>();
  let counted = 0;
  for (let k = start; k < start + section.spots; k++) {
    const value = map.values[k];
    if (!(value > 0)) continue;
    counted += 1;
    const region = map.geometry.regions[map.geometry.region[k]] ?? 'Unassigned';
    if (region !== 'Unassigned' && value > (top.get(region) ?? 0)) top.set(region, value);
  }
  if (counted === 0) return 'No spot in this section has a count.';
  const leaders = [...top].sort((a, b) => b[1] - a[1]).slice(0, 3)
    .map(([region, value]) => `${region} (up to ${fmtSpotValue(value)})`);
  const spots = counted === 1 ? '1 spot has' : `${counted.toLocaleString('en-US')} spots have`;
  return `${spots} a count${leaders.length ? `; highest in ${leaders.join(', ')}` : ''}.`;
}

/** "ARC · 1.42": the spot's regional cluster and its value. */
export function spotReadout(map: GeneMap, k: number): string {
  return `${map.geometry.regions[map.geometry.region[k]] ?? 'Unassigned'} · ${fmtSpotValue(map.values[k])}`;
}

/** How far a finger may drift between landing and lifting and still be a tap, in CSS pixels. */
const TAP_SLOP = 10;
export const isTap = (from: { x: number; y: number }, to: { x: number; y: number }): boolean =>
  Math.hypot(to.x - from.x, to.y - from.y) <= TAP_SLOP;

/**
 * Where the readout's top-left corner goes, in the container's pixels: centred
 * above the spot, then held inside the spot's own map, or inside the container
 * when the text is wider than the map. One `translate` places it; the
 * stylesheet adds no offset of its own.
 */
export function readoutPlace(
  spot: { x: number; y: number },
  size: { width: number; height: number },
  map: { left: number; right: number },
  containerWidth: number,
): { left: number; top: number } {
  const fits = size.width <= map.right - map.left;
  const low = fits ? map.left : 0;
  const high = Math.max(low, (fits ? map.right : containerWidth) - size.width);
  return { left: Math.min(high, Math.max(low, spot.x - size.width / 2)), top: spot.y - size.height - 6 };
}

function useSpotReadout(map: GeneMap | null, root: RefObject<HTMLElement | null>, tip: RefObject<HTMLDivElement | null>): void {
  useEffect(() => {
    const container = root.current;
    const readout = tip.current;
    if (!map || !container || !readout) return;
    let frame = 0;
    let pending: { canvas: HTMLCanvasElement; x: number; y: number } | null = null;
    const hide = () => {
      pending = null;
      if (frame) { cancelAnimationFrame(frame); frame = 0; }
      readout.hidden = true;
    };
    const update = () => {
      frame = 0;
      const p = pending;
      pending = null;
      if (!p) return;
      const at = Number(p.canvas.dataset.section) - 1;
      const section = map.geometry.sections[at];
      const rect = p.canvas.getBoundingClientRect();
      if (!section || !rect.width) { readout.hidden = true; return; }
      const perPixel = section.width / rect.width;
      const k = spotAt(map.geometry, at, (p.x - rect.left) * perPixel, (p.y - rect.top) * perPixel);
      if (k < 0) { readout.hidden = true; return; }
      const box = container.getBoundingClientRect();
      readout.textContent = spotReadout(map, k);
      readout.hidden = false;
      // Pinned to the spot's centre, not the pointer, so it holds still within a disc.
      const x = rect.left - box.left + map.geometry.x[k] / POSITION_SCALE / perPixel;
      const y = rect.top - box.top + map.geometry.y[k] / POSITION_SCALE / perPixel;
      const place = readoutPlace(
        { x, y }, { width: readout.offsetWidth, height: readout.offsetHeight },
        { left: rect.left - box.left, right: rect.right - box.left }, box.width,
      );
      readout.style.translate = `${place.left.toFixed(1)}px ${place.top.toFixed(1)}px`;
    };
    const show = (canvas: HTMLCanvasElement, x: number, y: number) => {
      pending = { canvas, x, y };
      if (!frame) frame = requestAnimationFrame(update);
    };
    const canvasOf = (event: PointerEvent) =>
      (event.target as Element | null)?.closest?.('canvas[data-section]') as HTMLCanvasElement | null;
    // Where a finger landed, until it lifts or the browser takes the gesture for a scroll.
    let touch: { id: number; x: number; y: number } | null = null;
    const move = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      const canvas = canvasOf(event);
      if (canvas) show(canvas, event.clientX, event.clientY);
      else hide();
    };
    const down = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') { move(event); return; }
      touch = { id: event.pointerId, x: event.clientX, y: event.clientY };
    };
    const up = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') return;
      const start = touch?.id === event.pointerId ? touch : null;
      touch = null;
      if (!start) return;
      const canvas = canvasOf(event);
      // A tap: lifted where it landed. A tap off the maps puts the readout away.
      if (canvas && isTap(start, { x: event.clientX, y: event.clientY })) show(canvas, event.clientX, event.clientY);
      else hide();
    };
    // The gesture became a scroll or a pinch: no spot was pointed at.
    const cancel = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') return;
      touch = null;
      hide();
    };
    // A touch "leaves" right after the tap that showed the readout; it stays until the next tap.
    const leave = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      if ((event.target as Element | null)?.matches?.('canvas[data-section]')) hide();
    };
    container.addEventListener('pointermove', move, { passive: true });
    container.addEventListener('pointerdown', down, { passive: true });
    container.addEventListener('pointerup', up, { passive: true });
    container.addEventListener('pointercancel', cancel, { passive: true });
    container.addEventListener('pointerout', leave, { passive: true });
    return () => {
      hide();
      container.removeEventListener('pointermove', move);
      container.removeEventListener('pointerdown', down);
      container.removeEventListener('pointerup', up);
      container.removeEventListener('pointercancel', cancel);
      container.removeEventListener('pointerout', leave);
    };
  }, [map, root, tip]);
}

// ── The dialog ─────────────────────────────────────────────────────────────

/**
 * The images that did not load in one view (the tile's carousel, the dialog).
 * One dropped connection fails up to eighteen of them, so the view says it once
 * for all of them and its Try again asks for each one again.
 */
const FailedImages = createContext<{ failed: ReadonlySet<string>; fail: (url: string) => void }>({ failed: new Set(), fail: () => {} });

function useFailedImages() {
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  const fail = useCallback((url: string) => setFailed((now) => new Set(now).add(url)), []);
  const images = useMemo(() => ({ failed, fail }), [failed, fail]);
  return {
    images,
    // No count in the words: an alert is read out again each time it changes.
    message: failed.size > 0 && (
      <LoadFailed variant="block" className="visium-sections-failed" what="some of the section images" onRetry={() => setFailed(new Set())} />
    ),
  };
}

/**
 * An image that fades in once decoded; one already in the cache shows at once.
 * One that did not load leaves its frame, tinted, at its size (FailedImages).
 * `onLoaded` is given the image once it can be read.
 */
function SectionImage({ image, frame, alt, onLoaded }: {
  image: VisiumSectionIndex['regions']['images'][number]; frame: VisiumSectionFrame; alt: string; onLoaded?: (element: HTMLImageElement) => void;
}) {
  const { failed, fail } = useContext(FailedImages);
  const url = sectionImageUrl(image);
  if (failed.has(url)) {
    return (
      <span className="visium-sections-placeholder" role="img" aria-label={`Image not loaded. ${alt}`}
        style={{ aspectRatio: `${frame.width} / ${frame.height}` }} />
    );
  }
  const loaded = (element: HTMLImageElement) => { element.dataset.loaded = ''; onLoaded?.(element); };
  return (
    <img src={url} width={frame.width} height={frame.height} loading="lazy" decoding="async" draggable={false} alt={alt}
      ref={(element) => { if (element?.complete && element.naturalWidth > 0) loaded(element); }}
      onLoad={(event) => loaded(event.currentTarget)} onError={() => fail(url)} />
  );
}

/** Each section's region image as read for its labels, once per index: the tile and the dialog draw the same images. */
const cellsRead = new WeakMap<VisiumSectionIndex, Map<number, RegionCells | null>>();

/** The regions under a loaded image, or null where its pixels cannot be read. */
function readCells(index: VisiumSectionIndex, frame: VisiumSectionFrame, image: HTMLImageElement): RegionCells | null {
  let sections = cellsRead.get(index);
  if (!sections) { sections = new Map(); cellsRead.set(index, sections); }
  const known = sections.get(frame.section);
  if (known !== undefined) return known;
  let cells: RegionCells | null = null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = frame.width;
    canvas.height = frame.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (context) {
      context.drawImage(image, 0, 0, frame.width, frame.height);
      cells = regionCells(context.getImageData(0, 0, frame.width, frame.height).data, frame.width, frame.height, index.regions.colours);
    }
  } catch { /* A label that cannot be checked against its region is not drawn; the colour key names them all. */ }
  sections.set(frame.section, cells);
  return cells;
}

/** A label's display font, as .visium-sections-tag sets it. */
const TAG_FONT_PX = 10;
const TAG_HEIGHT = 12;
/** Padding the tag's text shadow needs on each side. */
const TAG_PAD = 2;
let tagContext: CanvasRenderingContext2D | null | undefined;
/** A label's display width: measured where a canvas can measure text, otherwise estimated. */
function tagWidth(text: string, family: string): number {
  if (tagContext === undefined) {
    try { tagContext = document.createElement('canvas').getContext('2d'); } catch { tagContext = null; }
  }
  if (tagContext && typeof tagContext.measureText === 'function') {
    tagContext.font = `700 ${TAG_FONT_PX}px ${family}`;
    const width = tagContext.measureText(text).width;
    if (width > 0) return width + 2 * TAG_PAD;
  }
  return text.length * TAG_FONT_PX * 0.62 + 2 * TAG_PAD;
}

/**
 * The section's labels at the width the figure is drawn, once its image has
 * loaded and been read, laid out again when that width changes, with that scale
 * (display px per image px).
 */
function useLabels(
  figure: RefObject<HTMLElement | null>, index: VisiumSectionIndex, frame: VisiumSectionFrame, cells: RegionCells | null,
): { labels: PlacedLabel[]; scale: number } {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = figure.current;
    if (!element) return;
    setWidth(element.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, [figure]);
  return useMemo(() => {
    if (!width || !cells) return { labels: [], scale: 0 };
    const scale = width / frame.width;
    const family = figure.current ? getComputedStyle(figure.current).fontFamily : 'sans-serif';
    return { labels: placeLabels(index.regions.anchors, frame, scale, (text) => tagWidth(text, family), cells, TAG_HEIGHT), scale };
  }, [width, cells, index.regions.anchors, frame, figure]);
}

/** One section's pair: the authors' regional clusters (each labelled where a label fits on it) beside the gene. */
function SectionPair({ gene, index, frame, geneFigure, geneCaption }: {
  gene: string;
  index: VisiumSectionIndex;
  frame: VisiumSectionFrame;
  geneFigure: (frame: VisiumSectionFrame) => ReactNode;
  /** The gene map's caption, where it says more than the gene's name (the tile's carousel). */
  geneCaption?: ReactNode;
}) {
  const colour = new Map(index.regions.colours.map((entry) => [entry.key, entry.colour]));
  const regions = index.regions.images[frame.section - 1];
  const present = index.regions.anchors.filter((entry) => entry.section === frame.section).map((entry) => entry.region);
  const figure = useRef<HTMLElement>(null);
  const [cells, setCells] = useState<RegionCells | null>(null);
  const { labels, scale } = useLabels(figure, index, frame, cells);
  return (
    <div className="visium-sections-pair">
      <figure className="visium-sections-map" ref={figure}>
        <SectionImage image={regions} frame={frame} onLoaded={(image) => setCells(readCells(index, frame, image))}
          alt={`Regional clusters in ${frame.label} of ${index.sections.length}${present.length ? `, including ${present.join(', ')}` : ''}.`} />
        {labels.map((label) => (
          <span key={label.region} aria-hidden="true"
            className={`motion-fade visium-sections-tag visium-sections-tag--${labelInk(colour.get(label.region) ?? '#FFFFFF')}`}
            // In px from the image's top: a percentage would count the caption under the image in the figure's height.
            style={{ left: `${(100 * label.x) / frame.width}%`, top: `${label.y * scale}px` }}>
            {label.region}
          </span>
        ))}
        <figcaption>Regions</figcaption>
      </figure>
      <figure className="visium-sections-map">
        {geneFigure(frame)}
        <figcaption>{geneCaption ?? gene}</figcaption>
      </figure>
    </div>
  );
}

/** The region colours, each with its name, read beside the maps they color: in the dialog, and behind the carousel's (?). */
function RegionKey({ index, inTip = false }: { index: VisiumSectionIndex; inTip?: boolean }) {
  return (
    <ul className={`visium-sections-key${inTip ? ' visium-sections-key--tip' : ''}`} aria-label="Regional cluster colors">
      {index.regions.colours.map((entry) => {
        const named = entry.name && entry.name !== entry.key ? entry.name : null;
        return (
          <li key={entry.key}>
            <span className="visium-sections-swatch" style={{ background: entry.colour }} aria-hidden="true" />
            <span>{entry.key}{named ? <span className="visium-sections-name"> {named}</span> : null}</span>
          </li>
        );
      })}
    </ul>
  );
}

function Sections({ gene, index, geneFigure, status, summary, notes, credit, containerRef, overlay }: {
  gene: string;
  index: VisiumSectionIndex;
  geneFigure: (frame: VisiumSectionFrame) => ReactNode;
  /**
   * The line above the maps about the gene's figures: loading, how to read a
   * spot, absent, failed. Its row is there from the first frame, whatever it
   * says, so the maps never move when the answer comes.
   */
  status?: ReactNode;
  /**
   * What each section shows, in words, under its pair. Given (even as an empty
   * string while the map loads), the line's room is kept from the first frame.
   */
  summary?: (frame: VisiumSectionFrame) => string;
  notes: string[];
  credit: { text: string; license: string; licenseUrl: string };
  containerRef?: RefObject<HTMLDivElement | null>;
  overlay?: ReactNode;
}) {
  const { images, message } = useFailedImages();
  return (
    <div className="visium-sections" ref={containerRef}>
      <div className="visium-sections-legend">
        <span className="visium-sections-scale" aria-hidden="true"
          style={{ background: `linear-gradient(to right, ${index.scale.stops.join(', ')})` }} />
        <span className="visium-sections-ticks" aria-hidden="true"><span>{index.scale.min}</span><span>{index.scale.max}+</span></span>
        <p className="portal-note">
          {gene} color: {index.value}, on a scale from {index.scale.min} to {index.scale.max}; values above {index.scale.max} are{' '}
          {index.scale.above}. {index.order}
        </p>
      </div>
      {/* The region colors, read before the maps they color. */}
      <RegionKey index={index} />
      {status !== undefined && <div className="visium-sections-status">{status}</div>}
      <FailedImages.Provider value={images}>
        <ol className="visium-sections-grid">
          {index.sections.map((frame) => (
            <li key={frame.section}>
              <span className="visium-sections-label">{frame.label}</span>
              <SectionPair gene={gene} index={index} frame={frame} geneFigure={geneFigure} />
              {/* The same words as the gene map's accessible name, for a reader who sees the map. */}
              {summary && <p className="visium-sections-summary" aria-hidden="true">{summary(frame)}</p>}
            </li>
          ))}
        </ol>
      </FailedImages.Provider>
      {/* Under the maps, so none of them moves, and held at the dialog's lower edge while they are in view (search.css). */}
      {message}
      {notes.map((note) => <p key={note} className="portal-note">{note}</p>)}
      <p className="portal-note portal-credit">
        {credit.text} <a href={credit.licenseUrl} target="_blank" rel="noreferrer">{credit.license}</a>.
      </p>
      {overlay}
    </div>
  );
}

const indexCredit = (index: VisiumSectionIndex) => ({ text: index.credit, license: index.license, licenseUrl: index.licenseUrl });

function CuratedSections({ gene, index, images }: { gene: string; index: VisiumSectionIndex; images: VisiumSectionIndex['genes'][number]['images'] }) {
  return (
    <Sections gene={gene} index={index} notes={index.notes} credit={indexCredit(index)} geneFigure={(frame) => (
      <SectionImage image={images[frame.section - 1]} frame={frame}
        alt={`${gene} in ${frame.label} of ${index.sections.length} (${frame.spots.toLocaleString('en-US')} spots), colored by log-normalized expression.`} />
    )} />
  );
}

type MapState = { state: 'loading' } | { state: 'ready'; map: GeneMap } | { state: 'missing' } | { state: 'failed' };

/** The state a gene's map is already known to be in, so a reopened dialog never shows loading. */
function knownMap(gene: string): MapState {
  const known = peekGeneMap(gene);
  return known === undefined ? { state: 'loading' } : known ? { state: 'ready', map: known } : { state: 'missing' };
}

/**
 * A gene's drawn map, loaded once `enabled` (the dialog: at once; the tile's
 * carousel: once it scrolls into view), with a retry for a failed load.
 */
function useGeneMap(gene: string, enabled: boolean): [MapState, () => void] {
  const [map, setMap] = useState<MapState>(() => knownMap(gene));
  const [attempt, setAttempt] = useState(0);
  // Another view of the same gene (the tile's carousel, the dialog) settling
  // its map settles this one too: a load that failed here and succeeded there
  // never leaves this view showing the failure.
  useEffect(() => {
    let listeners = settledListeners.get(gene);
    if (!listeners) { listeners = new Set(); settledListeners.set(gene, listeners); }
    const listener = (settled: MapState) => setMap(settled);
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, [gene]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt is the retry trigger, not read inside.
  useEffect(() => {
    let live = true;
    const known = knownMap(gene);
    if (known.state !== 'loading') {
      setMap((current) => (current.state === known.state && (known.state !== 'ready' || (current.state === 'ready' && current.map === known.map)) ? current : known));
      return;
    }
    setMap(known);
    if (!enabled) return;
    loadGeneMap(gene).then(
      (loaded) => { if (live) announceSettled(gene, loaded ? { state: 'ready', map: loaded } : { state: 'missing' }); },
      () => { if (live) setMap({ state: 'failed' }); },
    );
    return () => { live = false; };
  }, [gene, attempt, enabled]);
  return [map, () => setAttempt((n) => n + 1)];
}

/** The mounted views of each gene's map, told when any of them settles it. */
const settledListeners = new Map<string, Set<(settled: MapState) => void>>();
function announceSettled(gene: string, settled: MapState): void {
  for (const listener of settledListeners.get(gene) ?? []) listener(settled);
}

/** The gene's drawn section: the frame and its tint stay, and the canvas fades in over them once drawn. */
function DrawnFigure({ gene, index, frame, ready, palette, summary }: {
  gene: string; index: VisiumSectionIndex; frame: VisiumSectionFrame; ready: GeneMap | null; palette: string[]; summary: string;
}) {
  return (
    <span className="visium-sections-placeholder" style={{ aspectRatio: `${frame.width} / ${frame.height}` }}>
      {ready && (
        <SpotCanvas map={ready} frame={frame} palette={palette} max={index.scale.max}
          label={`${gene} in ${frame.label} of ${index.sections.length} (${frame.spots.toLocaleString('en-US')} spots), colored by log-normalized expression. ${summary}`} />
      )}
    </span>
  );
}

function DrawnSections({ gene, index }: { gene: string; index: VisiumSectionIndex }) {
  const [map, retry] = useGeneMap(gene, true);
  const palette = useMemo(() => valuePalette(index.scale.stops), [index.scale.stops]);
  const container = useRef<HTMLDivElement>(null);
  const readout = useRef<HTMLDivElement>(null);
  const ready = map.state === 'ready' ? map.map : null;
  useSpotReadout(ready, container, readout);

  // One row, always there: what it says changes, where the maps sit does not.
  const status = map.state === 'loading'
    ? <p key="loading" className="portal-note motion-delayed" role="status">Loading the {gene} spot map…</p>
    : map.state === 'missing'
      ? <p key="missing" className="portal-note motion-fade">The Visium maps hold no {gene} spots.</p>
      : map.state === 'failed'
        ? <LoadFailed variant="block" what={`the ${gene} spot map`} onRetry={retry} />
        : <p key="ready" className="portal-note motion-fade">Point at a spot, or tap it, for its region and value.</p>;
  const notes = ready
    ? [
      `Drawn in your browser from the authors' per-spot counts: ${ready.counts.index.length.toLocaleString('en-US')} of ${ready.geometry.x.length.toLocaleString('en-US')} spots have a ${gene} count. Each disc is one 55 µm spot, drawn to touch its neighbors; a spot with no count is light gray.`,
      ...index.notes.slice(1),
    ]
    : index.notes.slice(1);
  const summaries = useMemo(
    () => (ready ? index.sections.map((frame) => sectionSummary(ready, frame.section - 1)) : null),
    [ready, index.sections],
  );
  const summaryOf = (frame: VisiumSectionFrame) => summaries?.[index.sections.indexOf(frame)] ?? '';
  return (
    <Sections gene={gene} index={index} status={status} summary={summaryOf} notes={notes} credit={ready?.credit ?? indexCredit(index)} containerRef={container}
      overlay={<div ref={readout} className="visium-sections-readout" aria-hidden="true" hidden />}
      geneFigure={(frame) => <DrawnFigure gene={gene} index={index} frame={frame} ready={ready} palette={palette} summary={summaryOf(frame)} />} />
  );
}

export function VisiumSectionsButton({ gene }: { gene: string }) {
  const [index, setIndex] = useState<VisiumSectionIndex | null>(() => indexValue);
  // Whether the index has answered; until it has, the button's place is kept (a failed index leaves none).
  const [settled, setSettled] = useState(() => indexValue !== null);
  const [open, setOpen] = useState(false);
  // A drawn gene the maps do not hold has nothing to open. Known before the
  // button first shows, there is no button. Learned later (pointing at the
  // button fetches the map), the button stays where the reader is aiming and
  // says so: nothing leaves from under a pointer or the keyboard focus.
  const [absence, setAbsence] = useState(() => ({ gene, atFirst: peekGeneMap(gene) === null, found: false }));
  const current = absence.gene === gene ? absence : { gene, atFirst: peekGeneMap(gene) === null, found: false };
  if (current !== absence) setAbsence(current);
  // The tile's carousel may settle the map first: a missing map then says so here too, in the same place.
  const [settledMap] = useGeneMap(gene, false);
  useEffect(() => {
    if (index) return;
    let live = true;
    void sectionIndex().then((loaded) => { if (live) { setIndex(loaded); setSettled(true); } });
    return () => { live = false; };
  }, [index]);
  if (!index) return settled || !visiumSectionsExpected(gene) ? null : <VisiumSectionsButtonFrame gene={gene} />;
  const entry = index.genes.find((candidate) => candidate.symbol === gene);
  const drawn = !entry && visiumMapsEnabled();
  // Without interactive maps a gene outside the curated set has no sections to open.
  if (!entry && !drawn) return null;
  if (drawn && current.atFirst && !open) return null;
  const none = drawn && (current.found || settledMap.state === 'missing') && !open;
  const markAbsent = () => setAbsence((now) => (now.gene === gene ? { ...now, found: true } : now));
  // Pointing at the button starts the map's download, so the dialog usually
  // opens on drawn spots. The map may already be settled by another reader
  // (the tile's carousel loads it on approach): a settled null says there is
  // nothing to open, and the button says so in place.
  const prefetch = () => {
    if (!drawn) return;
    const known = peekGeneMap(gene);
    if (known === null) { markAbsent(); return; }
    if (known !== undefined) return;
    loadGeneMap(gene).then((loaded) => { if (!loaded) markAbsent(); }, () => {});
  };
  return (
    <>
      {/* aria-disabled, not disabled: a disabled button would drop the keyboard focus it holds. */}
      <button type="button" className="portal-secondary visium-sections-open" aria-haspopup="dialog" aria-disabled={none || undefined}
        onClick={() => {
          if (none) return;
          // A tap may arrive with no pointer-enter or focus before it.
          if (drawn && peekGeneMap(gene) === null) { markAbsent(); return; }
          setOpen(true);
        }} onPointerEnter={prefetch} onFocus={prefetch}>
        <SwapLabel on={!none} onLabel={`${gene} on all ${index.sections.length} sections`} offLabel={`No ${gene} spots in the sections`} />
      </button>
      {open && (
        <Modal title={`${gene} · HYPOMAP Visium sections`} onClose={() => setOpen(false)} width="min(1200px, 96vw)" height="auto">
          {entry ? <CuratedSections gene={gene} index={index} images={entry.images} /> : <DrawnSections gene={gene} index={index} />}
        </Modal>
      )}
    </>
  );
}

/**
 * The button's place, hidden, while the section index loads, so the readout under it does not move when it
 * arrives. A button element, so it takes a button's line height and its touch height (src/styles/responsive.css).
 */
export function VisiumSectionsButtonFrame({ gene }: { gene: string }) {
  return (
    <button type="button" className="portal-secondary visium-sections-open place-frame" aria-hidden="true" tabIndex={-1} disabled>
      {gene} on all 9 sections
    </button>
  );
}

// ── The tile's carousel ────────────────────────────────────────────────────
//
// The gene page's Visium tile leads with the sections themselves: one section's
// pair per slide, swiped (a native scroll-snap track, so a finger flicks it as
// it would any phone carousel) or stepped with the buttons, the dots or the
// arrow keys. It opens on a section that holds the gene's top regional cluster.
// A drawn gene's spots load only once the tile comes near the viewport.

/**
 * The slide to open on: the section holding the most spots of the highest-ranked
 * region that any section labels (the earlier section on a tie). `regions` are
 * the tile's region keys, highest pooled value first.
 */
export function startSection(index: Pick<VisiumSectionIndex, 'sections' | 'regions'>, regions: readonly string[]): number {
  for (const region of regions) {
    let best: { section: number; spots: number } | null = null;
    for (const entry of index.regions.anchors) {
      if (entry.region === region && (!best || entry.spots > best.spots || (entry.spots === best.spots && entry.section < best.section))) best = entry;
    }
    if (!best) continue;
    const at = index.sections.findIndex((frame) => frame.section === best.section);
    if (at >= 0) return at;
  }
  return 0;
}

/**
 * The nearest ancestor that clips and scrolls vertically, or null for the
 * viewport. Not whether it overflows yet: on a gene page still loading, <main>
 * may not, but it clips at its box all the same.
 */
export function scrollContainer(element: Element): Element | null {
  for (let at = element.parentElement; at; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') return at;
  }
  return null;
}

/** True once the element has come within a screen of the visible part of its page, and from then on. */
function useSeen(ref: RefObject<HTMLElement | null>): boolean {
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const element = ref.current;
    if (seen || !element) return;
    // The app scrolls inside its own container (<main>), not the window. A
    // margin on the viewport would be clipped by that container, so the load
    // would wait until the tile is on screen; observed from the container, the
    // margin reaches a screen below what is shown.
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) { setSeen(true); observer.disconnect(); }
    }, { root: scrollContainer(element), rootMargin: '100% 0px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, seen]);
  return seen;
}

/**
 * Height over width that a slide's pair is fitted to. Eight of the nine frames
 * are within 0.93–1.05; Section 4 (1.31) is drawn narrower rather than making
 * every other slide leave a gap under it.
 */
const SLIDE_ASPECT = 1.05;

/**
 * The spot value's unit, short, under each gene map of the carousel: the index's value is
 * ln(1 + 10,000 × count / spot library), the same transform the single-cell tiles name the same way.
 */
const SPOT_UNIT_SHORT = 'ln(1+CP10k)';

const reducedMotion = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function Carousel({ gene, index, entry, regions }: {
  gene: string;
  index: VisiumSectionIndex;
  entry: VisiumSectionIndex['genes'][number] | undefined;
  regions: readonly string[];
}) {
  const root = useRef<HTMLElement>(null);
  const track = useRef<HTMLOListElement>(null);
  const readout = useRef<HTMLDivElement>(null);
  const seen = useSeen(root);
  const [map, retry] = useGeneMap(gene, !entry && seen);
  const ready = !entry && map.state === 'ready' ? map.map : null;
  useSpotReadout(ready, root, readout);
  const palette = useMemo(() => valuePalette(index.scale.stops), [index.scale.stops]);
  const { images, message } = useFailedImages();
  const count = index.sections.length;
  // Read on the first render only: the parent keys the carousel by gene.
  const [start] = useState(() => startSection(index, regions));
  const [active, setActive] = useState(start);
  // A tile too narrow for the pair side by side shows one map at a time, at the
  // tile's full width (search.css), the gene's first; this is which.
  const [layer, setLayer] = useState<'gene' | 'regions'>('gene');
  // The slide in view, for the resize below, which reads it outside a render.
  const activeNow = useRef(active);
  useLayoutEffect(() => { activeNow.current = active; }, [active]);

  // Opens on the start slide, without animating there. Later moves are the reader's.
  // biome-ignore lint/correctness/useExhaustiveDependencies: first layout only; the parent keys the carousel by gene.
  useLayoutEffect(() => {
    const element = track.current;
    if (element) element.scrollLeft = start * element.clientWidth;
  }, []);

  // The track is as wide as the tile, so a window resized or a phone turned
  // changes its width: keep the slide in view on its snap point, at once.
  useEffect(() => {
    const element = track.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    let width = element.clientWidth;
    const observer = new ResizeObserver(() => {
      if (!element.clientWidth || element.clientWidth === width) return;
      width = element.clientWidth;
      element.scrollLeft = (target.current ?? activeNow.current) * width;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // A move the carousel itself started (a button, a dot, a key): the slide it is
  // heading for. While it is set, the scroll it caused does not move `active`
  // back through the slides it passes, and further steps count from it, so fast
  // clicks never lose a step and the label, dots and hidden slides do not flicker.
  const target = useRef<number | null>(null);
  const settle = useRef(0);

  // The slide in view follows the scroll, once per frame.
  useEffect(() => {
    const element = track.current;
    if (!element) return;
    let frame = 0;
    const clearTarget = () => { target.current = null; window.clearTimeout(settle.current); };
    const at = () => Math.max(0, Math.min(count - 1, Math.round(element.scrollLeft / element.clientWidth)));
    const update = () => {
      frame = 0;
      if (!element.clientWidth) return;
      if (target.current !== null) {
        // Arrived: hand the slide back to the scroll position.
        if (Math.abs(element.scrollLeft - target.current * element.clientWidth) > 1) return;
        clearTarget();
      }
      setActive(at());
    };
    const onScroll = () => {
      // A spot's value belongs to the slide it was read on.
      if (readout.current) readout.current.hidden = true;
      if (!frame) frame = requestAnimationFrame(update);
    };
    const onScrollEnd = () => { if (target.current !== null && element.clientWidth) { clearTarget(); setActive(at()); } };
    // A finger or a wheel takes the track over from a move in progress.
    const takeOver = () => { if (target.current !== null) clearTarget(); };
    element.addEventListener('scroll', onScroll, { passive: true });
    element.addEventListener('scrollend', onScrollEnd, { passive: true });
    element.addEventListener('pointerdown', takeOver, { passive: true });
    element.addEventListener('wheel', takeOver, { passive: true });
    return () => {
      element.removeEventListener('scroll', onScroll);
      element.removeEventListener('scrollend', onScrollEnd);
      element.removeEventListener('pointerdown', takeOver);
      element.removeEventListener('wheel', takeOver);
      if (frame) cancelAnimationFrame(frame);
      window.clearTimeout(settle.current);
    };
  }, [count]);

  const go = (to: number) => {
    const next = Math.max(0, Math.min(count - 1, to));
    const element = track.current;
    target.current = next;
    setActive(next);
    if (readout.current) readout.current.hidden = true;
    element?.scrollTo?.({ left: next * (element?.clientWidth ?? 0), behavior: reducedMotion() ? 'auto' : 'smooth' });
    // Where scrollend is missing (Safari before 26), give the slide back after the glide.
    window.clearTimeout(settle.current);
    settle.current = window.setTimeout(() => { target.current = null; }, 900);
  };
  /** Steps count from the slide a move in progress is heading for. */
  const from = () => target.current ?? active;
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const to = ({ ArrowRight: from() + 1, ArrowLeft: from() - 1, Home: 0, End: count - 1 } as Record<string, number>)[event.key];
    if (to === undefined) return;
    event.preventDefault();
    go(to);
  };

  const summaries = useMemo(
    () => (ready ? index.sections.map((frame) => sectionSummary(ready, frame.section - 1)) : null),
    [ready, index.sections],
  );
  // A map that turns out to hold no spots, or that could not be read, keeps the carousel in place (the regions,
  // and the gene's frames empty) and says so in the gene map's caption, with Try again on the slide in view:
  // nothing under the tile moves once it is in view.
  const failed = !entry && map.state === 'failed';
  const geneCaption = (at: number): ReactNode => failed
    ? <>Map not loaded{at === active ? <> · <button type="button" className="inline-action" onClick={retry}>Try again</button></> : null}</>
    : !entry && map.state === 'missing' ? `No ${gene} spots` : `${gene} · ${SPOT_UNIT_SHORT}`;
  const scale = index.scale;
  const geneFigure = (frame: VisiumSectionFrame) => entry
    ? <SectionImage image={entry.images[frame.section - 1]} frame={frame}
        alt={`${gene} in ${frame.label} of ${count} (${frame.spots.toLocaleString('en-US')} spots), colored by log-normalized expression.`} />
    : <DrawnFigure gene={gene} index={index} frame={frame} ready={ready} palette={palette} summary={summaries?.[index.sections.indexOf(frame)] ?? ''} />;

  return (
    <section className="visium-carousel" ref={root} aria-roledescription="carousel" aria-label={`${gene} on the HYPOMAP Visium sections`}
      data-layer={layer}>
      <div className="visium-carousel-head">
        {/* The gene's colour scale; what it measures, and every region's colour and name, are behind the (?). */}
        <span className="visium-carousel-legend" aria-hidden="true">
          <span className="visium-sections-scale" style={{ background: `linear-gradient(to right, ${scale.stops.join(', ')})` }} />
          <span className="visium-sections-ticks"><span>{scale.min}</span><span>{scale.max}+</span></span>
        </span>
        <HelpTip label="About the maps" width={420}>
          <p>
            {gene} color: {index.value}, on a scale from {scale.min} to {scale.max}; values above {scale.max} are {scale.above}.{' '}
            {index.order}
          </p>
          <p>Regions: the authors' regional clusters, each labelled on its map where a label fits on it.</p>
          <RegionKey index={index} inTip />
        </HelpTip>
        {/* Shown only where the tile shows one map at a time (search.css). */}
        <fieldset className="visium-carousel-layers">
          <legend className="visually-hidden">Map shown</legend>
          <button type="button" className="visium-carousel-layer" aria-pressed={layer === 'gene'} onClick={() => setLayer('gene')}>{gene}</button>
          <button type="button" className="visium-carousel-layer" aria-pressed={layer === 'regions'} onClick={() => setLayer('regions')}>Regions</button>
        </fieldset>
        <span className="visium-carousel-position" aria-live="polite">{index.sections[active]?.label ?? ''} of {count}</span>
      </div>
      <FailedImages.Provider value={images}>
        {/* The track takes the keyboard focus and steps with the arrow keys, Home and End. */}
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling carousel track must be reachable by keyboard. */}
        <ol className="visium-carousel-track" ref={track} tabIndex={0} onKeyDown={onKeyDown}
          aria-label={`${count} sections; the arrow keys move between them`}>
          {index.sections.map((frame, at) => (
            // biome-ignore lint/a11y/useSemanticElements: the WAI-ARIA carousel pattern makes each slide a list item with role group.
            <li key={frame.section} className="visium-carousel-slide" role="group" aria-roledescription="slide"
              aria-label={`${frame.label} of ${count}`} aria-hidden={at === active ? undefined : true}>
              {/* A section taller than the rest is drawn narrower, so every slide is about one height. */}
              <div className="visium-carousel-fit" style={{ width: `${(100 * Math.min(1, SLIDE_ASPECT / (frame.height / frame.width))).toFixed(1)}%` }}>
                <SectionPair gene={gene} index={index} frame={frame} geneFigure={geneFigure} geneCaption={geneCaption(at)} />
              </div>
            </li>
          ))}
        </ol>
      </FailedImages.Provider>
      {/* At either end the step is aria-disabled, not disabled, which would drop the focus of
          whoever stepped there; go() stops at the ends. */}
      <div className="visium-carousel-nav">
        <button type="button" className="visium-carousel-step" aria-label="Previous section" aria-disabled={active === 0} onClick={() => go(from() - 1)}>‹</button>
        <ol className="visium-carousel-dots" aria-label="Sections">
          {index.sections.map((frame, at) => (
            <li key={frame.section}>
              <button type="button" aria-label={frame.label} aria-current={at === active ? 'true' : undefined} onClick={() => go(at)} />
            </li>
          ))}
        </ol>
        <button type="button" className="visium-carousel-step" aria-label="Next section" aria-disabled={active === count - 1} onClick={() => go(from() + 1)}>›</button>
      </div>
      {message}
      {failed && <span role="alert" className="visually-hidden">Could not load the {gene} spot map.</span>}
      <div ref={readout} className="visium-sections-readout" aria-hidden="true" hidden />
    </section>
  );
}

/**
 * The carousel's boxes before it has its sections: its head, one slide's pair
 * of frames (at the tallest a slide is drawn, SLIDE_ASPECT) and its nav, in the
 * carousel's own classes, so the tile is its settled height from the first paint.
 */
export function VisiumCarouselFrame() {
  return (
    <div className="visium-carousel visium-carousel--frame" data-layer="gene" aria-hidden="true">
      <div className="visium-carousel-head" />
      <div className="visium-carousel-track">
        <div className="visium-carousel-slide">
          <div className="visium-sections-pair">
            {[0, 1].map((at) => (
              <figure key={at} className="visium-sections-map">
                <span className="visium-sections-placeholder" style={{ aspectRatio: `1 / ${SLIDE_ASPECT}` }} />
                <figcaption>{'\u00a0'}</figcaption>
              </figure>
            ))}
          </div>
        </div>
      </div>
      <div className="visium-carousel-nav"><span className="visium-carousel-step" /></div>
    </div>
  );
}

/**
 * The sections at the top of the gene page's Visium tile, one per slide. Shows
 * nothing for a gene with no sections to show: outside the curated set while
 * interactive maps are off, or a drawn gene the maps are known not to hold.
 * Until the section index arrives it holds the carousel's place.
 */
export function VisiumCarousel({ gene, regions }: { gene: string; regions: readonly string[] }) {
  const [index, setIndex] = useState<VisiumSectionIndex | null>(() => indexValue);
  const [settled, setSettled] = useState(() => indexValue !== null);
  useEffect(() => {
    if (index) return;
    let live = true;
    void sectionIndex().then((loaded) => { if (live) { setIndex(loaded); setSettled(true); } });
    return () => { live = false; };
  }, [index]);
  // A map known to hold no spots before the carousel first shows means no carousel; learned later, the
  // carousel stays (Carousel), so this is read once per gene.
  const [lacking, setLacking] = useState(() => ({ gene, known: peekGeneMap(gene) === null }));
  if (lacking.gene !== gene) setLacking({ gene, known: peekGeneMap(gene) === null });
  if (!index) return settled || !visiumSectionsExpected(gene) ? null : <VisiumCarouselFrame />;
  const entry = index.genes.find((candidate) => candidate.symbol === gene);
  if (!entry && (!visiumMapsEnabled() || (lacking.gene === gene ? lacking.known : peekGeneMap(gene) === null))) return null;
  return <Carousel key={gene} gene={gene} index={index} entry={entry} regions={regions} />;
}
