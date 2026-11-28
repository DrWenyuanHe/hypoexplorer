// A row of tabs over one panel, wired the way the explorer's own tab bar is
// (explorer/ExplorerShell): one tablist, a roving tabindex so Tab enters the
// bar once at the selected tab, ArrowLeft / ArrowRight (wrapping) and Home /
// End move focus between tabs, Enter or Space opens the focused one (manual
// activation: opening a view can load data), and the panel names the tab that
// labels it.

import { useId, useRef } from 'react';
import type { KeyboardEvent } from 'react';

export interface TabList<T extends string> {
  /** Spread on each tab <button> (which keeps its own onClick and content). */
  tabProps: (id: T, index: number) => {
    role: 'tab';
    id: string;
    ref: (el: HTMLButtonElement | null) => void;
    'aria-selected': boolean;
    'aria-controls': string;
    tabIndex: number;
    onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => void;
  };
  /** Spread on the panel the selected tab shows. */
  panelProps: { id: string; role: 'tabpanel'; 'aria-labelledby': string };
}

export function useTabList<T extends string>(ids: readonly T[], active: T): TabList<T> {
  const base = useId();
  const refs = useRef(new Map<T, HTMLButtonElement>());
  const tabId = (id: T) => `${base}-tab-${id}`;
  const panelId = `${base}-panel`;
  return {
    tabProps: (id, index) => ({
      role: 'tab',
      id: tabId(id),
      ref: (el) => { if (el) refs.current.set(id, el); else refs.current.delete(id); },
      'aria-selected': active === id,
      'aria-controls': panelId,
      tabIndex: active === id ? 0 : -1,
      onKeyDown: (e) => {
        const last = ids.length - 1;
        const next = e.key === 'ArrowRight' ? (index === last ? 0 : index + 1)
          : e.key === 'ArrowLeft' ? (index === 0 ? last : index - 1)
            : e.key === 'Home' ? 0 : e.key === 'End' ? last : null;
        if (next == null) return;
        e.preventDefault();
        refs.current.get(ids[next])?.focus();
      },
    }),
    panelProps: { id: panelId, role: 'tabpanel', 'aria-labelledby': tabId(active) },
  };
}
