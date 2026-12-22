import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { DbPill } from '../common/DbPill';
import { LP_DB_COLOR } from '../styles/constants';

// DbPill replaced five hand-rolled pathway-database badges, four of which read
// LP_DB_COLOR[db] with no fallback, so an unrecognised db rendered from
// `undefined`: an invisible badge. It then printed the name in the database's
// hue on a wash of that hue, which no hue passes at 9 and 10px. These pin both:
// the hue is the dot's alone, and every database has a dot.

const labelOf = (el: HTMLElement) => el.querySelector('span') as HTMLSpanElement;
const dotOf = (el: HTMLElement) => el.querySelector('[aria-hidden="true"]') as HTMLSpanElement;

describe('DbPill', () => {
  it('names a known database in ink, with a dot in its LP_DB_COLOR', () => {
    const { container } = render(<DbPill db="HALLMARK" />);
    expect(labelOf(container).textContent).toBe('Hallmark');
    expect(labelOf(container).style.color).toBe('var(--text-mono)');
    expect(dotOf(container).style.background).toBe('rgb(176, 122, 161)'); // #B07AA1
  });

  it('writes the data key GO_BP as GO:BP, as the study record and the search do', () => {
    expect(labelOf(render(<DbPill db="GO_BP" />).container).textContent).toBe('GO:BP');
  });

  it('gives an unrecognised database a visible grey dot', () => {
    const { container } = render(<DbPill db="WIKIPATHWAYS" />);
    expect(labelOf(container).textContent).toBe('WIKIPATHWAYS');
    expect(dotOf(container).style.background).toBe('rgb(136, 136, 136)'); // #888888
  });

  it('prints no database name in its hue, and has a dot for every LP_DB_COLOR key', () => {
    for (const [db, color] of Object.entries(LP_DB_COLOR)) {
      const { container } = render(<DbPill db={db} />);
      const inked = [...container.querySelectorAll<HTMLElement>('span')].map((el) => el.style.color).filter(Boolean);
      expect(inked).toEqual(['var(--text-mono)']);
      expect(dotOf(container).style.background).not.toBe('rgb(136, 136, 136)');
      expect(color).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
  });

  it('takes its size and display from the caller, and keeps the dot whatever the display', () => {
    const { container } = render(<DbPill db="KEGG" fontSize={9} style={{ display: 'block' }} />);
    expect(labelOf(container).style.fontSize).toBe('9px');
    expect(labelOf(container).style.display).toBe('block');
    expect(dotOf(container).style.background).toBe('rgb(89, 161, 79)'); // #59A14F
  });
});
