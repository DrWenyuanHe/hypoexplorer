import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { HelpTip } from '../common/HelpTip';
import { HOVER_CLOSE_MS } from '../common/hoverIntent';

// A (?) whose panel holds a link, as the Visium tile's credit does: the link must be usable from the
// keyboard although the panel is drawn at the end of the page.

const panel = () => screen.queryByRole('tooltip');
/** Shown and not on its way out: the exit keeps the panel mounted for a moment. */
const shown = () => panel() !== null && !panel()?.hasAttribute('data-closing');

describe('HelpTip with a link in its panel', () => {
  beforeEach(() => {
    render(
      <>
        <HelpTip label="About the values"><p>Words, <a href="https://example.org/">Data</a></p></HelpTip>
        <button type="button">After</button>
      </>,
    );
  });
  const help = () => screen.getByRole('button', { name: 'About the values' });
  const link = () => screen.getByRole('link', { name: 'Data' });

  it('stays open while focus moves onto the link, and closes when it moves past', () => {
    fireEvent.focus(help());
    expect(shown()).toBe(true);
    fireEvent.blur(help(), { relatedTarget: link() });
    expect(shown()).toBe(true);
    fireEvent.blur(link(), { relatedTarget: screen.getByRole('button', { name: 'After' }) });
    expect(shown()).toBe(false);
  });

  it('closes when focus leaves the button for another control', () => {
    fireEvent.focus(help());
    fireEvent.blur(help(), { relatedTarget: screen.getByRole('button', { name: 'After' }) });
    expect(shown()).toBe(false);
  });

  it('keeps a pinned panel open until Escape, which takes focus back from the link to the button', () => {
    fireEvent.click(help());
    fireEvent.blur(help(), { relatedTarget: screen.getByRole('button', { name: 'After' }) });
    expect(shown()).toBe(true);
    link().focus();
    fireEvent.keyDown(link(), { key: 'Escape' });
    expect(shown()).toBe(false);
    expect(document.activeElement).toBe(help());
  });

  it('closes when the pointer leaves, and stays while a link in it has keyboard focus', async () => {
    const rest = () => new Promise((resolve) => setTimeout(resolve, HOVER_CLOSE_MS + 50));
    fireEvent.click(help());
    fireEvent.click(help());
    expect(shown()).toBe(false);
    fireEvent.focus(help());
    link().focus();
    fireEvent.mouseLeave(panel() as HTMLElement);
    await rest();
    expect(shown()).toBe(true);
    link().blur();
    fireEvent.mouseLeave(panel() as HTMLElement);
    await rest();
    expect(shown()).toBe(false);
  });
});
