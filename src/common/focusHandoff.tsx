// Where keyboard focus goes when the control that held it leaves the page.
//
// The browser drops it on the page itself, so a reader who pressed "Try again"
// starts over from the first control of the header. Here it moves to the
// nearest part of the page still standing around the control, which is where
// whatever replaced it appears: the next Tab continues from there.

import { useLayoutEffect, useRef, type ComponentProps, type MouseEvent, type RefObject } from 'react';

/**
 * Focus a region that is not a control. It takes focus for this visit only:
 * once focus moves on, the region is as it was. Its ring is the keyboard's
 * (motion.css [data-focus-handoff]). False when it cannot be focused.
 */
export function focusRegion(el: HTMLElement, options?: FocusOptions): boolean {
  if (!el.hasAttribute('tabindex')) {
    el.tabIndex = -1;
    el.dataset.focusHandoff = '';
    el.addEventListener('blur', () => { el.removeAttribute('tabindex'); delete el.dataset.focusHandoff; }, { once: true });
  }
  el.focus(options);
  return document.activeElement === el;
}

/** While `ref`'s element is mounted: if it is removed holding focus, focus stays in place on the page. */
export function useFocusHandoff(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const el = ref.current;
    return () => {
      if (!el?.contains(document.activeElement)) return;
      const around: HTMLElement[] = [];
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) around.push(p);
      // After the commit that removed it, and only if nothing else took focus.
      queueMicrotask(() => {
        if (document.activeElement && document.activeElement !== document.body) return;
        // The reader is already looking at this spot, so nothing scrolls.
        around.some((p) => p.isConnected && focusRegion(p, { preventScroll: true }));
      });
    };
  }, [ref]);
}

/** A button that may remove itself when pressed (Try again): it hands its focus on. */
export function HandoffButton(props: ComponentProps<'button'>) {
  const ref = useRef<HTMLButtonElement>(null);
  useFocusHandoff(ref);
  return <button ref={ref} type="button" {...props} />;
}

/**
 * A pager's step buttons. The one that reaches an end is disabled, which would
 * drop the keyboard's focus on the page: the other step button, beside it,
 * takes it. Call the result with the click before turning the page.
 */
export function useStepFocus(page: number): (event: MouseEvent<HTMLButtonElement>) => void {
  const held = useRef<HTMLButtonElement | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new page is the trigger
  useLayoutEffect(() => {
    const step = held.current;
    held.current = null;
    if (step?.disabled) step.parentElement?.querySelector<HTMLButtonElement>('button:enabled')?.focus();
  }, [page]);
  return (event) => {
    if (document.activeElement === event.currentTarget) held.current = event.currentTarget;
  };
}
