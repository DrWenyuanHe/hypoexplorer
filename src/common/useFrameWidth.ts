import { useLayoutEffect, useRef, useState } from 'react';

/**
 * The width a drawing has to fill, in pixels, measured before the first paint
 * and again whenever its frame changes. Null until then, and where there is no
 * layout to measure, so each drawing says what it falls back to. `drawn` is
 * whether the frame is on the page: a drawing with nothing to show returns
 * early, and its frame mounts later.
 */
export function useFrameWidth(drawn: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!drawn || !el) return undefined;
    const measure = () => { if (el.clientWidth > 0) setWidth(el.clientWidth); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [drawn]);
  return { ref, width };
}
