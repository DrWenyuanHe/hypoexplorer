import { describe, it, expect, vi, afterEach } from 'vitest';
import { render } from '@testing-library/react';
import { useRef } from 'react';

// useAnchoredPopover in a browser that has the Popover API and CSS anchor
// positioning. jsdom has neither (so every other test runs the JavaScript
// placement fallback); here both are stubbed before the module is loaded,
// since it reads support once at import.

const shown = new WeakSet<Element>();

async function loadWithSupport() {
  vi.resetModules();
  vi.stubGlobal('CSS', { supports: () => true });
  const proto = HTMLElement.prototype as any;
  Object.defineProperty(proto, 'popover', { configurable: true, get() { return this.getAttribute('popover'); } });
  proto.showPopover = vi.fn(function (this: HTMLElement) { shown.add(this); });
  proto.hidePopover = vi.fn(function (this: HTMLElement) { shown.delete(this); });
  const matches = Element.prototype.matches;
  vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, selector: string) {
    return selector === ':popover-open' ? shown.has(this) : matches.call(this, selector);
  });
  return import('../common/anchoredPopover');
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  const proto = HTMLElement.prototype as any;
  delete proto.popover;
  delete proto.showPopover;
  delete proto.hidePopover;
  vi.resetModules();
});

describe('useAnchoredPopover', () => {
  it('shows the panel as a popover tethered to its anchor, and undoes both on close', async () => {
    const { useAnchoredPopover, SUPPORTS_ANCHOR, SUPPORTS_POPOVER } = await loadWithSupport();
    expect(SUPPORTS_ANCHOR && SUPPORTS_POPOVER).toBe(true);
    function Popup({ open }: { open: boolean }) {
      const anchor = useRef<HTMLButtonElement>(null);
      const panel = useRef<HTMLDivElement>(null);
      useAnchoredPopover(open, anchor, panel);
      // The panel stays mounted here, so closing must hide it. (A panel that
      // unmounts on close is removed first, and removal hides a popover.)
      return <><button ref={anchor} type="button">Trigger</button><div ref={panel} popover="manual">Panel</div></>;
    }
    const { rerender, getByText } = render(<Popup open />);
    const trigger = getByText('Trigger');
    const panel = getByText('Panel');
    const name = trigger.style.getPropertyValue('anchor-name');
    expect(name).toMatch(/^--hx-anchor-[\w-]+$/);
    expect(panel.style.getPropertyValue('position-anchor')).toBe(name);
    expect(HTMLElement.prototype.showPopover).toHaveBeenCalledTimes(1);
    expect(shown.has(panel)).toBe(true);

    rerender(<Popup open={false} />);
    expect(HTMLElement.prototype.hidePopover).toHaveBeenCalledTimes(1);
    expect(shown.has(panel)).toBe(false);
    expect(trigger.style.getPropertyValue('anchor-name')).toBe('');
  });

  it('clears the anchor name when the panel unmounts on close', async () => {
    const { useAnchoredPopover } = await loadWithSupport();
    function Popup({ open }: { open: boolean }) {
      const anchor = useRef<HTMLButtonElement>(null);
      const panel = useRef<HTMLDivElement>(null);
      useAnchoredPopover(open, anchor, panel);
      return <><button ref={anchor} type="button">Trigger</button>{open && <div ref={panel} popover="manual">Panel</div>}</>;
    }
    const { rerender, getByText, queryByText } = render(<Popup open />);
    expect(getByText('Trigger').style.getPropertyValue('anchor-name')).not.toBe('');
    rerender(<Popup open={false} />);
    expect(queryByText('Panel')).toBeNull();
    expect(getByText('Trigger').style.getPropertyValue('anchor-name')).toBe('');
  });

  it('gives each popup its own anchor name', async () => {
    const { useAnchoredPopover } = await loadWithSupport();
    function Popup({ label }: { label: string }) {
      const anchor = useRef<HTMLButtonElement>(null);
      const panel = useRef<HTMLDivElement>(null);
      useAnchoredPopover(true, anchor, panel);
      return <><button ref={anchor} type="button">{label}</button><div ref={panel} popover="manual">{`${label} panel`}</div></>;
    }
    const { getByText } = render(<><Popup label="A" /><Popup label="B" /></>);
    const a = getByText('A').style.getPropertyValue('anchor-name');
    const b = getByText('B').style.getPropertyValue('anchor-name');
    expect(a).not.toBe(b);
    expect(getByText('B panel').style.getPropertyValue('position-anchor')).toBe(b);
  });
});

describe('without anchor positioning or the Popover API (jsdom, older browsers)', () => {
  it('leaves the panel and anchor untouched, for the JavaScript placement', async () => {
    vi.resetModules();
    const { useAnchoredPopover, SUPPORTS_ANCHOR } = await import('../common/anchoredPopover');
    expect(SUPPORTS_ANCHOR).toBe(false);
    function Popup() {
      const anchor = useRef<HTMLButtonElement>(null);
      const panel = useRef<HTMLDivElement>(null);
      useAnchoredPopover(true, anchor, panel);
      return <><button ref={anchor} type="button">Trigger</button><div ref={panel} popover="manual">Panel</div></>;
    }
    const { getByText } = render(<Popup />);
    expect(getByText('Trigger').style.getPropertyValue('anchor-name')).toBe('');
    expect(getByText('Panel').style.getPropertyValue('position-anchor')).toBe('');
  });
});
