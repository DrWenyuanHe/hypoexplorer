import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ErrorBoundary } from '../ErrorBoundary';

const checkForNewerDeploy = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('../pwa/versionWatch', () => ({ checkForNewerDeploy }));

// A child that throws based on a mutable flag, so a test can flip it between the
// boundary's resets and observe remount behaviour.
function Boom({ flag, message = 'kaboom' }: { flag: { throw: boolean }; message?: string }) {
  if (flag.throw) throw new Error(message);
  return <div>child ok</div>;
}

describe('ErrorBoundary', () => {
  let errSpy: { mockRestore: () => void };
  // React logs caught render errors via console.error; silence to keep output clean.
  beforeEach(() => {
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    checkForNewerDeploy.mockClear();
  });
  afterEach(() => { errSpy.mockRestore(); });

  it('catches a child crash and says what stopped, with Try again and the raw message behind Details', () => {
    render(<ErrorBoundary><Boom flag={{ throw: true }} /></ErrorBoundary>);
    expect(screen.getByText('This view stopped working')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('Could not display this view. Try again, or choose another track.');
    const retry = screen.getByRole('button', { name: 'Try again' });
    expect(retry.className).toBe('btn btn--primary');
    // The raw message is in a disclosure with the shared turning chevron.
    const details = screen.getByText('kaboom').closest('details')!;
    expect(details.open).toBe(false);
    expect(details.querySelector('summary')!.className).toBe('disclosure-summary');
    expect(details.querySelector('summary .motion-chevron')).toBeTruthy();
    // An ordinary crash is not a reason to reload or to ask for a newer build.
    expect(screen.queryByRole('button', { name: 'Reload the page' })).toBeNull();
    expect(checkForNewerDeploy).not.toHaveBeenCalled();
  });

  it('says so when the error carries no message', () => {
    render(<ErrorBoundary><Boom flag={{ throw: true }} message="" /></ErrorBoundary>);
    expect(screen.getByText('No further detail is available.')).toBeTruthy();
  });

  it('reset() truly remounts the subtree — a child that stops throwing recovers', () => {
    const flag = { throw: true };
    render(<ErrorBoundary><Boom flag={flag} /></ErrorBoundary>);
    flag.throw = false; // the remounted child will render cleanly
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByText('child ok')).toBeTruthy();
    expect(screen.queryByText(/stopped working/i)).toBeNull();
  });

  it('stops offering Try again after MAX_RESETS failed attempts (no infinite loop)', () => {
    render(<ErrorBoundary><Boom flag={{ throw: true }} /></ErrorBoundary>); // never recovers
    // Three resets, each re-throwing on remount, exhausts the retry budget.
    for (let i = 0; i < 3; i++) {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    }
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.getByText('This view failed 3 times. Choose another track, or reload the page.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reload the page' })).toBeTruthy();
  });

  it('a page offers Return home from the first failure, beside one primary action', () => {
    const onHome = vi.fn();
    render(<ErrorBoundary scope="page" onHome={onHome}><Boom flag={{ throw: true }} /></ErrorBoundary>);
    expect(screen.getByText('This page stopped working')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' }).className).toBe('btn btn--primary');
    const home = screen.getByRole('button', { name: 'Return home' });
    expect(home.className).toBe('btn');
    fireEvent.click(home);
    expect(onHome).toHaveBeenCalledOnce();
  });

  it('a failed chunk download checks for a newer build at once and offers a real reload', () => {
    render(
      <ErrorBoundary>
        <Boom flag={{ throw: true }} message="Failed to fetch dynamically imported module: /assets/QCTab-abc.js" />
      </ErrorBoundary>,
    );
    expect(checkForNewerDeploy).toHaveBeenCalledOnce();
    expect(screen.getByRole('alert').textContent).toMatch(/^Could not load part of the app\./);
    // Reload is the primary action there; Try again stays, as the quiet one.
    expect(screen.getByRole('button', { name: 'Reload the page' }).className).toBe('btn btn--primary');
    expect(screen.getByRole('button', { name: 'Try again' }).className).toBe('btn');
  });

  it('offline, a failed chunk says so and offers Try again, never a reload that would lose the app', () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    try {
      const flag = { throw: true };
      render(
        <ErrorBoundary scope="page" onHome={vi.fn()}>
          <Boom flag={flag} message="Failed to fetch dynamically imported module: /assets/MethodologyView-abc.js" />
        </ErrorBoundary>,
      );
      // Four tries, one more than the limit for a crash that keeps coming back.
      for (let i = 0; i < 4; i++) {
        expect(screen.getByRole('alert').textContent).toBe(
          'Your device appears to be offline, so this page could not finish loading. Try again when the connection is back, or return home.',
        );
        expect(screen.queryByRole('button', { name: 'Reload the page' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Try again' }).className).toBe('btn btn--primary');
        if (i === 3) { online.mockReturnValue(true); flag.throw = false; }
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      }
      expect(screen.getByText('child ok')).toBeTruthy();
    } finally {
      online.mockRestore();
    }
  });
});
