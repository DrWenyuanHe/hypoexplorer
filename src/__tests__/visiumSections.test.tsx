// The HYPOMAP Visium sections dialog and its opener: what stays put while the
// gene's spot map loads, and what a finger does that a mouse does not.

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isTap, readoutPlace, resetSectionIndex, VisiumCarousel, VisiumSectionsButton } from '../search/VisiumSections';
import { type GeneMap, loadGeneMap, peekGeneMap } from '../search/visiumMaps';
import { labelInk, loadSectionIndex, placeLabels, regionCells, type VisiumSectionIndex } from '../search/visiumSectionIndex';

vi.mock('../search/visiumMaps', () => ({
  loadGeneMap: vi.fn(), peekGeneMap: vi.fn(), visiumMapsEnabled: () => true,
}));
vi.mock('../search/visiumSectionIndex', async (original) => ({
  ...await original<typeof import('../search/visiumSectionIndex')>(), loadSectionIndex: vi.fn(),
}));

const SECTIONS = [1, 2];
const index: VisiumSectionIndex = {
  schemaVersion: 3, source: 'test', title: 'Sections', value: 'log-normalized expression',
  scale: { min: 0, max: 3, stops: ['#E9E9E9', '#06302A'], above: 'drawn at the top color' }, order: 'Sections run front to back.',
  sections: SECTIONS.map((section) => ({ section, label: `Section ${section}`, width: 20, height: 12, spots: 2 })),
  regions: {
    images: SECTIONS.map((section) => ({ section, file: `regions/section-${section}.webp`, bytes: 1, sha256: 'a' })),
    colours: [{ key: 'ARC', name: 'Arcuate nucleus', colour: '#336699' }],
    anchors: [{ section: 1, region: 'ARC', spots: 2, points: [[5, 5]] }],
  },
  genes: [{ symbol: 'POMC', images: SECTIONS.map((section) => ({ section, file: `POMC/section-${section}.webp`, bytes: 1, sha256: 'a' })) }],
  notes: ['Curated note.', 'Shared note.'], credit: 'Tadross et al. 2025.', license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
};
// Two spots per section; only Section 1's first spot has a count.
const map: GeneMap = {
  geometry: {
    regions: ['ARC'],
    sections: SECTIONS.map((section) => ({ section, width: 20, height: 12, spots: 2, radius: 3 })),
    x: Uint16Array.from([20, 44, 20, 44]), y: Uint16Array.from([20, 20, 20, 20]),
    region: new Uint8Array(4), library: Uint32Array.from([1000, 1000, 1000, 1000]),
  } as GeneMap['geometry'],
  counts: { index: Uint32Array.from([0]), count: Uint32Array.from([4]) },
  values: Float32Array.from([1.5, 0, 0, 0]),
  credit: { text: 'Tadross et al. 2025, per-spot counts.', license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/' },
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

beforeEach(() => {
  resetSectionIndex();
  vi.mocked(loadSectionIndex).mockResolvedValue(index);
  vi.mocked(peekGeneMap).mockReturnValue(undefined);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({
    fillStyle: '', fillRect() {}, beginPath() {}, moveTo() {}, arc() {}, fill() {},
  }) as unknown as CanvasRenderingContext2D);
});
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.restoreAllMocks(); });

describe('VisiumSectionsButton', () => {
  it('keeps the opener under the pointer when the maps turn out to hold no spots for the gene', async () => {
    const gate = deferred<GeneMap | null>();
    vi.mocked(loadGeneMap).mockReturnValue(gate.promise);
    render(<VisiumSectionsButton gene="GLP1R" />);
    const button = await screen.findByRole('button', { name: 'GLP1R on all 2 sections' });
    button.focus();
    fireEvent.pointerEnter(button);
    await act(async () => { gate.resolve(null); });
    // Same element, still focused, now saying why it opens nothing.
    expect(screen.getByRole('button', { name: 'No GLP1R spots in the sections' })).toBe(button);
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).not.toBeDisabled();
    expect(button).toHaveFocus();
    fireEvent.click(button);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  // Issue #135: the tile's carousel may settle the map as absent after the
  // opener first renders; the opener reads that settled result and says so in
  // place rather than opening a dialog already known to hold no spots.
  it.each([
    ['pointed at', (b: HTMLElement) => fireEvent.pointerEnter(b)],
    ['tapped with no pointer-enter first', (b: HTMLElement) => fireEvent.click(b)],
  ])('says there are no spots when %s after the carousel found none', async (_how, touch) => {
    render(<VisiumSectionsButton gene="GLP1R" />);
    const button = await screen.findByRole('button', { name: 'GLP1R on all 2 sections' });
    vi.mocked(peekGeneMap).mockReturnValue(null);   // the carousel's lookup settled: no map
    touch(button);
    expect(screen.getByRole('button', { name: 'No GLP1R spots in the sections' })).toBe(button);
    expect(button).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(button);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(loadGeneMap).not.toHaveBeenCalled();
  });

  it('holds the opener\'s place, hidden and out of reach, until the index answers; a failed index leaves none', async () => {
    const gate = deferred<VisiumSectionIndex | null>();
    vi.mocked(loadSectionIndex).mockReturnValue(gate.promise);
    const { container, unmount } = render(<VisiumSectionsButton gene="GLP1R" />);
    const frame = container.querySelector('.visium-sections-open.place-frame');
    expect(frame).toHaveAttribute('aria-hidden', 'true');
    expect(frame).toHaveAttribute('tabindex', '-1');
    expect(frame).toBeDisabled();
    expect(screen.queryByRole('button')).toBeNull();
    await act(async () => { gate.resolve(index); });
    expect(container.querySelector('.place-frame')).toBeNull();
    expect(screen.getByRole('button', { name: 'GLP1R on all 2 sections' })).toBeInTheDocument();
    unmount();

    resetSectionIndex();
    vi.mocked(loadSectionIndex).mockResolvedValue(null);
    const failed = render(<VisiumSectionsButton gene="GLP1R" />);
    await act(async () => { await Promise.resolve(); });
    expect(failed.container).toBeEmptyDOMElement();
  });

  it('shows no opener when the absence is known before it first renders', async () => {
    vi.mocked(peekGeneMap).mockReturnValue(null);
    const { container } = render(<VisiumSectionsButton gene="GLP1R" />);
    await act(async () => { await Promise.resolve(); });
    expect(container.querySelector('button')).toBeNull();
  });

  it('holds the status row, the frames and the caption lines from the first frame to the drawn map', async () => {
    const gate = deferred<GeneMap | null>();
    vi.mocked(loadGeneMap).mockReturnValue(gate.promise);
    render(<VisiumSectionsButton gene="GLP1R" />);
    fireEvent.click(await screen.findByRole('button', { name: 'GLP1R on all 2 sections' }));
    const dialog = await screen.findByRole('dialog', { name: 'GLP1R · HYPOMAP Visium sections' });
    const slot = dialog.querySelector('.visium-sections-status')!;
    expect(slot).toHaveTextContent('Loading the GLP1R spot map…');
    const frames = [...dialog.querySelectorAll('.visium-sections-placeholder')];
    const captions = [...dialog.querySelectorAll('.visium-sections-summary')];
    expect(frames).toHaveLength(2);
    expect(captions).toHaveLength(2);
    expect(dialog.querySelectorAll('canvas')).toHaveLength(0);

    await act(async () => { gate.resolve(map); });
    // The same row now says how to read a spot (it used to sit in the notes below the maps).
    expect(dialog.querySelector('.visium-sections-status')).toBe(slot);
    expect(slot).toHaveTextContent('Point at a spot, or tap it, for its region and value.');
    expect(within(dialog).getAllByText(/Point at a spot/)).toHaveLength(1);
    // The same frames, each now holding its canvas over the tint; the caption lines are filled, not added.
    expect([...dialog.querySelectorAll('.visium-sections-placeholder')]).toEqual(frames);
    expect(frames.every((frame) => frame.querySelector('canvas'))).toBe(true);
    expect([...dialog.querySelectorAll('.visium-sections-summary')]).toEqual(captions);
    expect(captions[0]).toHaveTextContent('1 spot has a count; highest in ARC (up to 1.50).');
    expect(captions[1]).toHaveTextContent('No spot in this section has a count.');
    expect(dialog.querySelector('canvas')!.getAttribute('aria-label')).toBe(
      'GLP1R in Section 1 of 2 (2 spots), colored by log-normalized expression. 1 spot has a count; highest in ARC (up to 1.50).');
  });

  it('says so in the same row when the maps hold no spots, and offers a retry there when the load fails', async () => {
    vi.mocked(loadGeneMap).mockRejectedValueOnce(new Error('HTTP 503')).mockResolvedValue(null);
    render(<VisiumSectionsButton gene="GLP1R" />);
    fireEvent.click(await screen.findByRole('button', { name: 'GLP1R on all 2 sections' }));
    const dialog = await screen.findByRole('dialog');
    const slot = dialog.querySelector('.visium-sections-status')!;
    await waitFor(() => expect(slot).toHaveTextContent('Could not load the GLP1R spot map.'));
    fireEvent.click(within(slot as HTMLElement).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(slot).toHaveTextContent('The Visium maps hold no GLP1R spots.'));
    expect(dialog.querySelectorAll('.visium-sections-placeholder')).toHaveLength(2);
  });

  it('gives the precomputed images of a curated gene no status row and counts the sections from the index', async () => {
    render(<VisiumSectionsButton gene="POMC" />);
    fireEvent.click(await screen.findByRole('button', { name: 'POMC on all 2 sections' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.querySelector('.visium-sections-status')).toBeNull();
    expect(dialog.querySelectorAll('img')[1].getAttribute('alt')).toBe('POMC in Section 1 of 2 (2 spots), colored by log-normalized expression.');
    expect(within(dialog).getByRole('list', { name: 'Regional cluster colors' })).toBeInTheDocument();
  });
});

describe('section images that do not load', () => {
  const images = (root: ParentNode) => [...root.querySelectorAll('img')];
  const frames = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>('.visium-sections-placeholder')];

  it('keep their frames in the dialog, are named once, and all load on Try again', async () => {
    render(<VisiumSectionsButton gene="POMC" />);
    fireEvent.click(await screen.findByRole('button', { name: 'POMC on all 2 sections' }));
    const dialog = await screen.findByRole('dialog');
    const [regions, gene] = images(dialog);
    const alt = gene.getAttribute('alt');
    fireEvent.error(regions);
    fireEvent.error(gene);
    // No broken-image icon or raw alt text: the frame stays, at the image's proportions, and still says what it is of.
    expect(images(dialog)).toHaveLength(2);
    expect(frames(dialog)).toHaveLength(2);
    expect(frames(dialog)[1].style.aspectRatio).toBe('20 / 12');
    expect(within(dialog).getByRole('img', { name: `Image not loaded. ${alt}` })).toBe(frames(dialog)[1]);
    const alert = within(dialog).getByRole('alert');
    expect(alert).toHaveTextContent('Could not load some of the section images.');
    const retry = within(alert).getByRole('button', { name: 'Try again' });
    retry.focus();
    fireEvent.click(retry);
    expect(within(dialog).queryByRole('alert')).toBeNull();
    expect(images(dialog)).toHaveLength(4);
    expect(images(dialog)[1].getAttribute('alt')).toBe(alt);
    // The button left the page; the keyboard stays inside the dialog.
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
  });

  it('are named once in the carousel too', async () => {
    render(<VisiumCarousel gene="POMC" regions={['ARC']} />);
    const carousel = await screen.findByRole('region', { name: 'POMC on the HYPOMAP Visium sections' });
    for (const image of images(carousel)) fireEvent.error(image);
    expect(images(carousel)).toHaveLength(0);
    expect(within(carousel).getAllByRole('alert')).toHaveLength(1);
    fireEvent.click(within(carousel).getByRole('button', { name: 'Try again' }));
    expect(images(carousel)).toHaveLength(4);
    expect(within(carousel).queryByRole('alert')).toBeNull();
  });
});

describe('the spot readout', () => {
  it('reads a touch as a tap only when the finger lifts where it landed', () => {
    expect(isTap({ x: 100, y: 100 }, { x: 104, y: 97 })).toBe(true);
    expect(isTap({ x: 100, y: 100 }, { x: 100, y: 140 })).toBe(false);
  });

  it('shows the readout for a tap, not for a touch that scrolls or is cancelled', async () => {
    vi.mocked(peekGeneMap).mockReturnValue(map);
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => { frames.push(run); return frames.length; });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const flush = () => { for (const run of frames.splice(0)) run(0); };
    try {
      render(<VisiumSectionsButton gene="GLP1R" />);
      fireEvent.click(await screen.findByRole('button', { name: 'GLP1R on all 2 sections' }));
      const dialog = await screen.findByRole('dialog');
      const canvas = dialog.querySelector('canvas')!;
      const readout = dialog.querySelector('.visium-sections-readout') as HTMLElement;
      // The canvas on screen at 10x: the first spot (5, 5) px sits at (50, 50).
      canvas.getBoundingClientRect = () => ({ left: 0, top: 0, right: 200, bottom: 120, width: 200, height: 120, x: 0, y: 0, toJSON() {} });
      const touch = (type: string, x: number, y: number) =>
        fireEvent(canvas, new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }));
      const asTouch = (type: string, x: number, y: number) => {
        const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
        Object.defineProperties(event, { pointerType: { value: 'touch' }, pointerId: { value: 7 } });
        fireEvent(canvas, event);
      };
      // A finger that lands and drags (a scroll starting on the map) shows nothing.
      asTouch('pointerdown', 50, 50);
      asTouch('pointermove', 50, 90);
      flush();
      expect(readout.hidden).toBe(true);
      asTouch('pointerup', 50, 120);
      flush();
      expect(readout.hidden).toBe(true);
      // A tap shows the spot's region and value.
      asTouch('pointerdown', 50, 50);
      asTouch('pointerup', 51, 50);
      flush();
      expect(readout.hidden).toBe(false);
      expect(readout).toHaveTextContent('ARC · 1.50');
      // The browser taking over the gesture puts it away.
      asTouch('pointerdown', 50, 50);
      asTouch('pointercancel', 50, 60);
      expect(readout.hidden).toBe(true);
      // A mouse still reads out as it moves.
      touch('pointermove', 50, 50);
      flush();
      expect(readout.hidden).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps the readout inside its map, or inside the dialog when it is wider than the map', () => {
    const size = { width: 80, height: 18 };
    const mapEdges = { left: 200, right: 400 };
    // Centred above the spot in the middle of the map.
    expect(readoutPlace({ x: 300, y: 100 }, size, mapEdges, 600)).toEqual({ left: 260, top: 76 });
    // Held at the map's edges instead of hanging over them.
    expect(readoutPlace({ x: 395, y: 100 }, size, mapEdges, 600).left).toBe(320);
    expect(readoutPlace({ x: 205, y: 100 }, size, mapEdges, 600).left).toBe(200);
    // Wider than the map: held inside the dialog.
    expect(readoutPlace({ x: 590, y: 100 }, { width: 240, height: 18 }, { left: 500, right: 600 }, 600).left).toBe(360);
    expect(readoutPlace({ x: 10, y: 100 }, { width: 240, height: 18 }, { left: 0, right: 100 }, 600).left).toBe(0);
  });
});

describe('VisiumCarousel', () => {
  it('keeps the focus on the step that reaches an end, and says it goes no further', async () => {
    render(<VisiumCarousel gene="POMC" regions={['ARC']} />);
    const next = await screen.findByRole('button', { name: 'Next section' });
    const previous = screen.getByRole('button', { name: 'Previous section' });
    const position = () => document.querySelector('.visium-carousel-position')?.textContent;
    fireEvent.click(previous);
    expect(position()).toBe('Section 1 of 2');
    expect(previous).toHaveAttribute('aria-disabled', 'true');
    next.focus();
    fireEvent.click(next);
    expect(position()).toBe('Section 2 of 2');
    expect(next).toHaveAttribute('aria-disabled', 'true');
    expect(next).toHaveFocus();
    // Pressed again there it stays, and the way back still works.
    fireEvent.click(next);
    expect(position()).toBe('Section 2 of 2');
    fireEvent.click(previous);
    expect(position()).toBe('Section 1 of 2');
  });
});

describe('region labels', () => {
  const RED: [number, number, number] = [204, 0, 0];
  const BLUE: [number, number, number] = [0, 0, 204];
  const colours = [
    { key: 'ARC', name: 'Arcuate nucleus', colour: '#CC0000' },
    { key: 'VMH', name: 'Ventromedial nucleus', colour: '#0000CC' },
    { key: 'SCN', name: 'Suprachiasmatic nucleus', colour: '#F2B56B' },
    // Drawn in one colour, as the release draws two of its regions.
    { key: 'OT', name: 'Optic tract', colour: '#F1ECDF' },
    { key: 'Fx', name: 'Fornix', colour: '#F1ECDF' },
  ];
  const frame = { section: 1, width: 300, height: 150 };
  /** A white section image with these rectangles (x0, y0, x1, y1) filled. */
  const draw = (...filled: Array<[number, number, number, number, [number, number, number]]>) => {
    const pixels = new Uint8ClampedArray(frame.width * frame.height * 4).fill(255);
    for (const [x0, y0, x1, y1, colour] of filled) {
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) pixels.set(colour, 4 * (y * frame.width + x));
    }
    return regionCells(pixels, frame.width, frame.height, colours);
  };
  // 10 display px per character, so a three-letter label is 30 px wide; labels are 12 px tall.
  const measure = (text: string) => text.length * 10;
  const anchor = (region: string, points: Array<[number, number]>, spots = 50, section = 1) => ({ section, region, spots, points });
  const place = (cells: ReturnType<typeof draw>, anchors: ReturnType<typeof anchor>[], scale = 1) =>
    placeLabels(anchors, frame, scale, measure, cells, 12);

  it('reads each region from its colour, allowing the lossy image a little, and calls everything else no region', () => {
    const cells = draw([0, 0, 30, 30, RED], [30, 0, 60, 30, [4, 5, 200]], [60, 0, 90, 30, [120, 60, 60]]);
    const at = (x: number, y: number) => cells.codes[Math.floor(y / 3) * cells.columns + Math.floor(x / 3)];
    expect(at(10, 10)).toBe(cells.codeOf.get('ARC'));
    expect(at(40, 10)).toBe(cells.codeOf.get('VMH'));
    expect(at(70, 10)).toBe(at(200, 100));
    expect(cells.codeOf.get('OT')).toBe(cells.codeOf.get('Fx'));
  });

  it('moves a label off its neighbour onto its own region', () => {
    // The anchor is a spot at ARC's right edge: centred there, half the label would lie on VMH.
    const cells = draw([60, 60, 120, 90, RED], [120, 60, 200, 90, BLUE]);
    const [label] = place(cells, [anchor('ARC', [[118, 75]])]);
    expect(label.region).toBe('ARC');
    expect(label.x + 15).toBeLessThanOrEqual(120);
    // Still over its anchor's own column and row.
    expect(label.x + 15).toBeGreaterThanOrEqual(118);
    expect(Math.abs(label.y - 75)).toBeLessThanOrEqual(6);
  });

  it('leaves a region unlabelled where its label would cover mostly another region, or none', () => {
    // A 6 px strip of ARC inside VMH, and one alone on the background.
    expect(place(draw([0, 0, 300, 150, BLUE], [140, 60, 146, 90, RED]), [anchor('ARC', [[143, 75]])])).toEqual([]);
    expect(place(draw([140, 60, 146, 90, RED]), [anchor('ARC', [[143, 75]])])).toEqual([]);
  });

  it('asks more of its own colour under a white label than under a dark one', () => {
    // Two cells in five of the label's width: enough for dark text, too pale around it for white.
    const strip = (colour: [number, number, number]) => draw([144, 60, 156, 90, colour]);
    expect(place(strip([242, 181, 107]), [anchor('SCN', [[150, 75]])]).map((label) => label.region)).toEqual(['SCN']);
    expect(place(strip(RED), [anchor('ARC', [[150, 75]])])).toEqual([]);
  });

  it('labels only the larger of two regions the image draws in one colour', () => {
    const cells = draw([0, 0, 300, 150, [241, 236, 223]]);
    const anchors = [anchor('OT', [[60, 75]], 40), anchor('Fx', [[200, 75]], 90)];
    expect(place(cells, anchors).map((label) => label.region)).toEqual(['Fx']);
    // Alone in the section, the smaller one has the colour to itself.
    expect(place(cells, [anchors[0], anchor('Fx', [[200, 75]], 90, 2)]).map((label) => label.region)).toEqual(['OT']);
  });

  it('keeps labels inside the image and clear of each other at the size it is drawn', () => {
    const cells = draw([0, 0, 150, 150, RED], [150, 0, 300, 150, BLUE]);
    const anchors = [anchor('ARC', [[2, 2]]), anchor('VMH', [[298, 148]])];
    const labels = place(cells, anchors);
    expect(labels).toHaveLength(2);
    for (const label of labels) {
      expect(label.x - 15).toBeGreaterThanOrEqual(0);
      expect(label.x + 15).toBeLessThanOrEqual(300);
      expect(label.y - 6).toBeGreaterThanOrEqual(0);
      expect(label.y + 6).toBeLessThanOrEqual(150);
    }
    // One region's label takes the only spot the other could use.
    const crowded = [anchor('ARC', [[75, 75]]), anchor('ARC', [[75, 75]])];
    expect(place(draw([60, 69, 93, 81, RED]), crowded)).toHaveLength(1);
    expect(place(cells, anchors, 0)).toEqual([]);
  });

  it('inks a label for the most contrast with its colour', () => {
    expect(labelInk('#FFFFFF')).toBe('dark');
    expect(labelInk('#000000')).toBe('light');
    // Mid purple: white has 4.4:1 on it, the ink 3.5:1.
    expect(labelInk('#7A6FB0')).toBe('light');
  });
});
