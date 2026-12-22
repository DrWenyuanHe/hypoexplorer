// Prose primitives and reading chrome for the app's long-form reference pages,
// Methods & statistics (MethodologyView) and Data verification
// (VerificationView). The app has no markdown renderer, so those pages write
// their documentation directly as JSX with these pieces: one page layout with
// its "On this page" contents, one title, one section heading, one paragraph
// measure and the shared table cells.
//
// Variants only one page uses (`Li`, `H3`, `Callout`) stay local to that page:
// hoisting a single-caller style here would make this file look like a design
// system it is not.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { FONT_HEADING, FONT_MONO, FONT_SANS } from '../styles/constants';
import { scrollToSection } from './scrollToSection';
import './prose.css';

/** Line length for running text, inside the 65–75ch range. Tables may be wider. */
export const PROSE_MEASURE = '72ch';

export interface ProseSectionEntry {
  id: string;
  title: string;
}

/** Page title. Matches the other full-page views' titles exactly. */
function PageTitle({ children }: { children: ReactNode }) {
  return (
    <h1 style={{
      fontSize: 22, fontWeight: 600, letterSpacing: '-0.01em', lineHeight: 1.25,
      color: 'var(--text-primary)', fontFamily: FONT_HEADING, margin: '0 0 12px',
    }}>
      {children}
    </h1>
  );
}

/** Section heading for a reference page. */
export function H2({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <h2 id={id} style={{
      fontSize: 16, fontWeight: 600, letterSpacing: '-0.01em', lineHeight: 1.3,
      color: 'var(--text-primary)', fontFamily: FONT_HEADING, margin: '32px 0 10px',
    }}>
      {children}
    </h2>
  );
}

/** Body paragraph. */
export function P({ children }: { children: ReactNode }) {
  return (
    <p style={{
      fontSize: 13, lineHeight: 1.65, color: 'var(--text-primary)',
      fontFamily: FONT_SANS, margin: '0 0 12px', maxWidth: PROSE_MEASURE, overflowWrap: 'break-word',
    }}>
      {children}
    </p>
  );
}

/** Inline monospace span for identifiers, filenames and parameter names. */
export function Mono({ children }: { children: ReactNode }) {
  return (
    <span style={{ fontFamily: FONT_MONO, fontSize: 12, color: 'var(--text-mono)' }}>
      {children}
    </span>
  );
}

/** Table header cell. */
export const thStyle: CSSProperties = {
  padding: '6px 10px', fontSize: 11, fontWeight: 600, textAlign: 'left',
  color: 'var(--text-muted)', whiteSpace: 'nowrap',
  borderBottom: '1px solid var(--border)', fontFamily: FONT_SANS,
};

/** Table data cell (monospace — these tables hold values, not prose). */
export const tdStyle: CSSProperties = {
  padding: '6px 10px', fontSize: 12, color: 'var(--text-primary)',
  borderBottom: '1px solid var(--border)', fontFamily: FONT_MONO,
};

/**
 * A titled section the contents list can jump to. The heading is the region's
 * accessible name.
 */
export function ProseSection({ section, children }: { section: ProseSectionEntry; children: ReactNode }) {
  return (
    <section id={section.id} className="prose-section" aria-labelledby={`${section.id}-h`} tabIndex={-1}>
      <H2 id={`${section.id}-h`}>{section.title}</H2>
      {children}
    </section>
  );
}

/** The sticky site header's height, which covers the top of the scroll area. */
function stickyHeaderHeight(): number {
  const header = document.querySelector('.site-header');
  return header && getComputedStyle(header).position === 'sticky' ? header.getBoundingClientRect().height : 0;
}

// The app routes on the URL hash, so in-page links scroll with scrollIntoView
// instead of writing #id into the location. The page glides there
// (scrollToSection), so the reader sees which way it went.
function jumpToSection(id: string) {
  const target = document.getElementById(id);
  if (!target) return;
  scrollToSection(target);
  target.focus({ preventScroll: true });
}

/** Where the page stands, in pixels from the window's top. */
export interface ReadingPosition {
  /** Each section's top, in page order. */
  tops: readonly number[];
  /** The reading line's usual place: just under the site header. */
  line: number;
  windowHeight: number;
  /** How far the page can still scroll down. */
  remaining: number;
  /** The section last picked in the contents, until the reader moves on from it. */
  picked?: number | null;
}

/**
 * The section the reader is in: the last one whose top has passed the reading
 * line, which sits under the site header. The page's last sections can be too
 * short to scroll up to it, so once the last one that can has passed, the line
 * slides down to the window's bottom edge over the scroll that is left, and
 * each of the others gets its turn. At the very end a section picked in the
 * contents wins, since the page stops at the same place for all of them. Null
 * before the first section comes into the top of the window.
 */
export function sectionBeingRead({ tops, line, windowHeight, remaining, picked }: ReadingPosition): number | null {
  if (remaining <= END_SLACK && picked != null && tops[picked] > line && tops[picked] < windowHeight) return picked;
  // The scroll that is left once the last section able to reach the line has.
  const reaching = tops.filter((top) => top - remaining <= line);
  const tail = reaching.length > 0 ? remaining + line - reaching[reaching.length - 1] : windowHeight - line;
  const slid = remaining <= END_SLACK ? 1 : Math.min(1, Math.max(0, 1 - remaining / tail));
  const at = line + (windowHeight - line) * slid;
  for (let i = tops.length - 1; i >= 0; i--) if (tops[i] <= at) return i;
  return tops.length > 0 && tops[0] < windowHeight * 0.4 ? 0 : null;
}

/** A jump stops a section 24px under the header (8 of page scroll padding, 16 of its own margin); the line is just past that. */
const LINE_BELOW_HEADER = 32;

/** A page is at its end within this many pixels: scroll positions are fractional on some screens. */
const END_SLACK = 2;

/** The section being read, and `pick` for a section chosen in the contents. */
function useCurrentSection(sections: readonly ProseSectionEntry[]): { current: string | null; pick: (id: string) => void } {
  const [current, setCurrent] = useState<string | null>(null);
  const picked = useRef<{ index: number; reached: boolean } | null>(null);
  const read = useCallback(() => {
    const els = sections.map((s) => document.getElementById(s.id));
    if (els.some((el) => !el)) return;
    const { clientHeight, scrollHeight } = document.documentElement;
    const remaining = scrollHeight - clientHeight - window.scrollY;
    // The pick holds from the page's end, where its jump stopped, until the
    // reader scrolls away from there.
    if (picked.current) {
      if (remaining <= END_SLACK) picked.current.reached = true;
      else if (picked.current.reached) picked.current = null;
    }
    const index = sectionBeingRead({
      tops: els.map((el) => el!.getBoundingClientRect().top),
      line: stickyHeaderHeight() + LINE_BELOW_HEADER,
      windowHeight: clientHeight,
      remaining,
      picked: picked.current?.index,
    });
    // Back above the first section it stays the one marked, however fast the page got there.
    setCurrent((now) => (index !== null ? sections[index].id : now && sections[0].id));
  }, [sections]);
  useEffect(() => {
    let frame = 0;
    const onMove = () => { frame ||= requestAnimationFrame(() => { frame = 0; read(); }); };
    onMove();
    window.addEventListener('scroll', onMove, { passive: true });
    window.addEventListener('resize', onMove);
    // Sections that load late move the ones below them without a scroll.
    const resized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(onMove);
    resized?.observe(document.body);
    return () => {
      cancelAnimationFrame(frame);
      resized?.disconnect();
      window.removeEventListener('scroll', onMove);
      window.removeEventListener('resize', onMove);
    };
  }, [read]);
  const pick = useCallback((id: string) => {
    picked.current = { index: sections.findIndex((s) => s.id === id), reached: false };
    // Already at the end, the jump scrolls nothing and no scroll event follows.
    read();
  }, [sections, read]);
  return { current, pick };
}

function ProseContents({ sections }: { sections: readonly ProseSectionEntry[] }) {
  const { current, pick } = useCurrentSection(sections);
  return (
    <nav aria-label="On this page" className="prose-contents">
      <div className="prose-contents__label" aria-hidden="true">On this page</div>
      <ol>
        {sections.map((s) => (
          <li key={s.id}>
            <button type="button" aria-current={s.id === current ? 'location' : undefined}
              onClick={() => { jumpToSection(s.id); pick(s.id); }}>{s.title}</button>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/**
 * The reference-page layout: title and introduction, the contents list built
 * from the page's sections, then the sections themselves (`ProseSection`).
 */
export function ProsePage({ title, intro, sections, children }: {
  title: ReactNode;
  intro: ReactNode;
  sections: readonly ProseSectionEntry[];
  children: ReactNode;
}) {
  return (
    <article className="prose-page">
      <div className="prose-page__head">
        <PageTitle>{title}</PageTitle>
        {intro}
      </div>
      <ProseContents sections={sections} />
      <div className="prose-page__body">{children}</div>
    </article>
  );
}
