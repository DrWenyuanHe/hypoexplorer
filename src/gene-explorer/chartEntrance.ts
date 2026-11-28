// The bar chart's entrance, as the figure downloads see it.
//
// A BarSEMChart tile grows its bars in when it first appears and fades its
// dots and brackets in after them. A download must never capture a frame of
// that: half-grown bars, or an overlay still at opacity 0. Two guards, used by
// every export path (the single-chart PNG/SVG, the row and grid snapshots, the
// Gene Explorer's grid PNG):
//   1. wait until no tile carries CHART_ANIMATING_ATTR (the tile keeps it
//      until the overlay has finished fading in), and
//   2. in whatever copy is serialised or rasterised, force the overlay to its
//      final, fully opaque state, in case the wait timed out.
//
// Kept free of recharts so the export helpers can import it without pulling
// the chart chunk into the eager bundle.

/** Set on a chart tile for as long as its entrance runs. */
export const CHART_ANIMATING_ATTR = 'data-animating';
/** The class on the chart's dot-and-bracket overlay <g>. */
export const CHART_OVERLAY_CLASS = 'bar-dot-overlay';

/** True while `root`, or a chart inside it, is still running its entrance. */
export function chartAnimating(root: Element): boolean {
  return root.hasAttribute(CHART_ANIMATING_ATTR) || root.querySelector(`[${CHART_ANIMATING_ATTR}]`) !== null;
}

/**
 * Put every chart overlay under `root` (a cloned SVG, or html2canvas's cloned
 * document) in its final state: fully opaque, no transition. A copy only; the
 * page's own charts are left to finish their entrance.
 */
export function settleChartEntrance(root: ParentNode): void {
  for (const el of root.querySelectorAll<SVGElement | HTMLElement>(`.${CHART_OVERLAY_CLASS}`)) {
    el.style.transition = 'none';
    el.style.opacity = '1';
  }
  for (const el of root.querySelectorAll(`[${CHART_ANIMATING_ATTR}]`)) el.removeAttribute(CHART_ANIMATING_ATTR);
}
