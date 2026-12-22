import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// jsdom applies no stylesheet, so what the shared sheets promise is read from
// their text: a rule that is missing passes every other test and shows on
// paper, in Windows High Contrast or in Safari only.

const src = join(process.cwd(), 'src');
const html = readFileSync(join(process.cwd(), 'index.html'), 'utf8');
const sheet = (path: string) => readFileSync(join(src, path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const sheets = (readdirSync(src, { recursive: true }) as string[]).filter((f) => f.endsWith('.css'));

/** The text between a query's braces. */
function block(css: string, query: string): string {
  const start = css.indexOf('{', css.indexOf(query)) + 1;
  let depth = 1;
  let end = start;
  while (depth > 0) { const c = css[end++]; if (c === '{') depth++; else if (c === '}') depth--; }
  return css.slice(start, end - 1);
}

describe('print.css', () => {
  const print = block(sheet('styles/print.css'), '@media print');
  const [frames, released] = /([^{}]+)\{([^{}]*max-height: none[^{}]*)\}/.exec(print)?.slice(1) ?? ['', ''];

  it('lets every table frame that is capped to the window print all of its rows', () => {
    const capped = new Set<string>();
    for (const file of sheets) {
      for (const [, selector, body] of sheet(file).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (!/max-height:[^;]*80dvh/.test(body)) continue;
        for (const one of selector.split(',')) capped.add(/\.[\w-]+(?=[^.]*$)/.exec(one.trim())?.[0] ?? one.trim());
      }
    }
    expect(capped.size).toBeGreaterThanOrEqual(8);
    for (const frame of capped) expect(frames, `${frame} is capped on screen`).toMatch(new RegExp(`\\${frame}(?![\\w-])`));
    // The frames that are capped inline: the rhythm table, the summaries.
    expect(frames).toContain('[style*="max-height"]:has(> table)');
    expect(released).toContain('overflow: var(--frame-overflow, visible) !important');
    // The one-window layout of a landscape page keeps its rows in their frame.
    expect(block(print, '@media (min-width: 901px)')).toMatch(/\.explorer-shell, \.page-shell--fill \{ --frame-overflow: hidden; \}/);
  });

  it('holds no heading lower than its own frame, and pads the headings whose button did', () => {
    expect(print).toMatch(/\.sortable-frame th \{ top: 0 !important; \}/);
    expect(print).toMatch(/thead th:has\(> \.sort-th\) \{ padding: var\(--th-pad, [^)]+\) !important; \}/);
    expect(print).toMatch(/\.tracker-root \.tk-table thead th \{ padding: 9px 10px !important; \}/);
  });

  it('leaves out the list beside a view and the button it turns into, which the page count does not agree on', () => {
    expect(block(print, '@media (max-width: 900px)')).toMatch(/\.responsive-sidebar, \.mobile-sidebar-control \{ display: none !important; \}/);
  });

  it('prints the volcano in its own proportions, and the marks that are backgrounds', () => {
    expect(print).toMatch(/\.volcano-canvas \{[^}]*aspect-ratio: var\(--plot-ratio/);
    expect(print).toMatch(/:empty\[style\*="background"\][^{]*\{[^}]*print-color-adjust: exact/);
  });

  it('is loaded with the other shared sheets', () => {
    expect(readFileSync(join(src, 'main.tsx'), 'utf8')).toContain("import './styles/print.css';");
  });
});

describe('responsive.css', () => {
  it('lets a chip of the study record grow with two long group names', () => {
    const chip = /\.study-record-fact \{([^}]*)\}/.exec(sheet('styles/responsive.css'))?.[1] ?? '';
    expect(chip).toMatch(/min-height: 26px/);
    expect(chip).not.toMatch(/(^|[^-])height: 26px/);
  });
});

describe('forcedColors.css', () => {
  const forced = block(sheet('styles/forcedColors.css'), '@media (forced-colors: active)');

  it('keeps the colour of marks, not of fields', () => {
    expect(forced).toMatch(/:empty\[style\*="background"\]:not\(input, select, textarea\)/);
  });

  it('gives the ground under a chart\'s text the page colour whenever it recolours that text', () => {
    expect(forced).toMatch(/:is\(text, tspan\) \{ fill: CanvasText !important; \}/);
    expect(forced).toMatch(/rect\[fill="var\(--bg-panel\)"\]:has\(\+ :is\(text, g\)\) \{ fill: Canvas !important; \}/);
  });
});

describe('index.html', () => {
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const page = /--bg-app: (#[0-9a-f]{6})/i.exec(html)?.[1] ?? '';

  it('writes the data origin\'s state at 4.5:1 or better on the page', () => {
    const states = [...html.matchAll(/\.hub-origin\.(ok|down|warn) \{ color: (#[0-9a-f]{6})/gi)];
    expect(states.map(([, state]) => state)).toEqual(['ok', 'down', 'warn']);
    for (const [, state, hex] of states) {
      expect((luminance(page) + 0.05) / (luminance(hex) + 0.05), state).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('gives every field\'s hint one colour, and no view its own', () => {
    expect(html).toMatch(/^\s*::placeholder \{ color: var\(--text-muted\); opacity: 1; \}/m);
    for (const css of [html.replace(/^\s*::placeholder .*$/m, ''), ...sheets.map(sheet)]) {
      for (const [, body] of css.matchAll(/::placeholder \{([^}]*)\}/g)) expect(body).not.toMatch(/(^|[;\s])(color|opacity):/);
    }
  });

  it('gives a control without a ring of its own the orange one', () => {
    expect(html).toMatch(/:where\(a, button, summary, input\[type="checkbox"\], input\[type="radio"\]\):focus-visible \{ outline: 2px solid var\(--color-selected\)/);
  });
});
