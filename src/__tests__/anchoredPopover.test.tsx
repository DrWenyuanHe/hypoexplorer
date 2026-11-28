import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, fireEvent, render } from '@testing-library/react';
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

// The browser's half of a popover="auto" close (light dismiss, Escape, another
// menu opening), which the stubs above do not perform.
function browserCloses(menu: HTMLElement) {
  const ev = (type: string) => Object.assign(new Event(type), { newState: 'closed', oldState: 'open' });
  act(() => {
    menu.dispatchEvent(ev('beforetoggle'));
    shown.delete(menu);
    menu.dispatchEvent(ev('toggle'));
  });
}

// `outer` stands for a React handler around the menu, as the study record's
// onKeyDown (Escape leaves the record) is.
async function toolbarMenu(outer: (e: { key: string }) => void = () => {}) {
  const { ToolbarPopover, MenuItem } = await import('../common/ToolbarPopover');
  return render(
    // biome-ignore lint/a11y/noStaticElementInteractions: a stand-in for a page-level key handler
    <div onKeyDown={outer}>
      <ToolbarPopover kind="menu" label="Gene list" popupLabel="Gene list menu">
        {(close) => <MenuItem onSelect={close}>Save</MenuItem>}
      </ToolbarPopover>
      <button type="button">Elsewhere</button>
    </div>,
  );
}

describe('useMenuPopover with popovers and anchor positioning', () => {
  it('opens the menu as an auto popover under its trigger', async () => {
    await loadWithSupport();
    const { getByRole } = await toolbarMenu();
    const trigger = getByRole('button', { name: /Gene list/ });
    fireEvent.click(trigger);
    const menu = getByRole('menu', { name: 'Gene list menu' });
    expect(menu.getAttribute('popover')).toBe('auto');
    expect(menu.className).toContain('hx-anchored--below-start');
    expect(menu.style.transform).toBe('');
    expect(shown.has(menu)).toBe(true);
    expect(menu.style.getPropertyValue('position-anchor')).toBe(trigger.style.getPropertyValue('anchor-name'));
    expect(document.activeElement).toBe(getByRole('menuitem', { name: 'Save' }));
  });

  it('follows the browser closing it, and returns focus only when focus was inside', async () => {
    await loadWithSupport();
    const { getByRole, queryByRole } = await toolbarMenu();
    const trigger = getByRole('button', { name: /Gene list/ });
    fireEvent.click(trigger);
    browserCloses(getByRole('menu'));
    expect(queryByRole('menu')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
    expect(trigger.style.getPropertyValue('anchor-name')).toBe('');

    fireEvent.click(trigger);
    const elsewhere = getByRole('button', { name: 'Elsewhere' });
    elsewhere.focus();
    browserCloses(getByRole('menu'));
    expect(queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(elsewhere);
  });

  it('takes Escape itself, cancelled, so a dialog or page handler never sees it', async () => {
    await loadWithSupport();
    const page = vi.fn();
    const { getByRole, queryByRole } = await toolbarMenu(page);
    const trigger = getByRole('button', { name: /Gene list/ });
    fireEvent.click(trigger);
    const escKey = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    act(() => { getByRole('menuitem', { name: 'Save' }).dispatchEvent(escKey); });
    expect(escKey.defaultPrevented).toBe(true);
    expect(page).not.toHaveBeenCalled();
    // Unmounted while open; removing an open popover hides it in a browser.
    expect(queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('keeps the menu closed when the trigger press is what light-dismissed it', async () => {
    await loadWithSupport();
    const { getByRole, queryByRole } = await toolbarMenu();
    const trigger = getByRole('button', { name: /Gene list/ });
    fireEvent.click(trigger);
    fireEvent.pointerDown(trigger);
    browserCloses(getByRole('menu'));
    fireEvent.click(trigger);
    expect(queryByRole('menu')).toBeNull();
    // The next press opens it again.
    fireEvent.pointerDown(trigger);
    fireEvent.click(trigger);
    expect(getByRole('menu')).toBeTruthy();
  });
});

describe('useMenuPopover without them (jsdom, older browsers)', () => {
  it('stays in place and closes on an outside press or Escape itself', async () => {
    vi.resetModules();
    const { getByRole, queryByRole } = await toolbarMenu();
    const trigger = getByRole('button', { name: /Gene list/ });
    fireEvent.click(trigger);
    const menu = getByRole('menu');
    expect(menu.hasAttribute('popover')).toBe(false);
    expect(menu.className).toContain('gx-popup--left');
    fireEvent.mouseDown(getByRole('button', { name: 'Elsewhere' }));
    expect(queryByRole('menu')).toBeNull();

    fireEvent.click(trigger);
    const escKey = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    act(() => { getByRole('menuitem', { name: 'Save' }).dispatchEvent(escKey); });
    expect(escKey.defaultPrevented).toBe(true);
    expect(queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
