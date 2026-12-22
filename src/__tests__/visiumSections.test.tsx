// The HYPOMAP Visium sections dialog and its opener: what stays put while the
// gene's spot map loads, and what a finger does that a mouse does not.

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isTap, readoutPlace, resetSectionIndex, VisiumSectionsButton } from '../search/VisiumSections';
import { type GeneMap, loadGeneMap, peekGeneMap } from '../search/visiumMaps';
import { loadSectionIndex, placeLabels, type VisiumSectionIndex } from '../search/visiumSectionIndex';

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

describe('placeLabels', () => {
  const frame = { section: 1, width: 100, height: 100 };
  // 10 display px per character, so a three-letter label is 30 px wide; labels are 10 px tall.
  const measure = (text: string) => text.length * 10;
  const anchor = (region: string, points: Array<[number, number]>, section = 1) => ({ section, region, spots: 50, points });

  it('labels each region at its first candidate that fits, in the given order', () => {
    const placed = placeLabels([
      anchor('ARC', [[50, 50]]),
      // Its first candidate overlaps ARC, so it takes the second.
      anchor('VMH', [[52, 52], [50, 80]]),
      // Another section's anchors are ignored.
      anchor('PVN', [[20, 20]], 2),
    ], frame, 1, measure, 10);
    expect(placed).toEqual([{ region: 'ARC', x: 50, y: 50 }, { region: 'VMH', x: 50, y: 80 }]);
  });

  it('leaves a region unlabelled when no candidate fits inside the image and clear of the others', () => {
    const placed = placeLabels([
      anchor('ARC', [[50, 50]]),
      // Off the left edge, then on top of ARC.
      anchor('SON', [[5, 50], [55, 50]]),
    ], frame, 1, measure, 10);
    expect(placed.map((label) => label.region)).toEqual(['ARC']);
  });

  it('lays out at the size the image is drawn', () => {
    const anchors = [anchor('ARC', [[30, 50]]), anchor('VMH', [[70, 50]])];
    // Drawn at full size the two labels are 40 px apart and fit; at half size they are 20 px apart and collide.
    expect(placeLabels(anchors, frame, 1, measure, 10)).toHaveLength(2);
    expect(placeLabels(anchors, frame, 0.5, measure, 10)).toHaveLength(1);
    expect(placeLabels(anchors, frame, 0, measure, 10)).toEqual([]);
  });
});
