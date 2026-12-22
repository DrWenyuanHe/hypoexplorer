import { fireEvent, within } from '@testing-library/react';

/**
 * The text behind a (?) (src/common/HelpTip.tsx). Its panel exists only while
 * open, in a portal, so it is opened with a click, read through the button's
 * aria-controls, and closed again with a second click. It throws when the tip
 * does not open, so an assertion that the text lacks something cannot pass on
 * a tip that was never read.
 */
export function tipText(scope: HTMLElement, name: string | RegExp): string {
  const button = within(scope).getByRole('button', { name });
  if (button.getAttribute('aria-expanded') === 'true') throw new Error(`The "${String(name)}" tip is already open.`);
  fireEvent.click(button);
  const panel = document.getElementById(button.getAttribute('aria-controls') ?? '');
  if (button.getAttribute('aria-expanded') !== 'true' || !panel) throw new Error(`The "${String(name)}" tip did not open.`);
  const text = panel.textContent ?? '';
  fireEvent.click(button);
  if (button.getAttribute('aria-expanded') === 'true') throw new Error(`The "${String(name)}" tip did not close.`);
  return text;
}
