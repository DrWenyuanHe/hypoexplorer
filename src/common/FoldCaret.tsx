/** The caret of a page's fold: one mark that turns as the fold opens (motion.css .motion-chevron). */
export function FoldCaret({ className = '' }: { className?: string }) {
  return (
    <svg className={`${className} motion-chevron motion-chevron--side`.trim()} aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
  );
}
