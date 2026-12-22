import { Component, Fragment } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { checkForNewerDeploy } from './pwa/versionWatch';
import { FONT_MONO, FONT_SANS } from './styles/constants';

// After this many failed resets we stop offering "Try again". A crash that
// recurs immediately on remount is almost always a bad prop / persistent state,
// not a transient hiccup — retrying forever just lets the user spin.
const MAX_RESETS = 3;

interface ErrorBoundaryProps {
  children?: ReactNode;
  /**
   * What the boundary wraps, for its copy: an explorer 'tab' (default), shown
   * to the reader as a "view", or a whole 'page', which has no track to switch.
   */
  scope?: 'tab' | 'page';
  /** A page's way out, offered from the first failure on. */
  onHome?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  /** Part of the app did not download because the device was offline. */
  offline: boolean;
  resetCount: number;
}

/**
 * A lazily loaded part of the app that could not be downloaded: the connection
 * dropped, or a deploy replaced the hashed file this tab still asks for. The
 * engines word it differently (Chromium, Firefox, Safari, Vite's CSS preload).
 */
const CHUNK_FAILURE = /dynamically imported module|importing a module script failed|loading chunk|chunkloaderror|unable to preload css/i;

function isChunkFailure(error: Error | null): boolean {
  return error !== null && CHUNK_FAILURE.test(`${error.name} ${error.message}`);
}

// View-level error boundary. Prevents one component crash from white-screening the
// whole app. "Try again" bumps a remount key (resetCount) used to key the
// child subtree below, so a reset truly UNMOUNTS and rebuilds the children rather
// than just re-rendering the same (still-broken) elements. Once MAX_RESETS resets
// have failed, the button is replaced with a terminal message so the user can't
// get stuck in a retry→re-throw loop.
//
// What the reader sees is the app's failed-load voice (LoadFailed): what could
// not be shown and what to do next. The raw error message is for a bug report,
// so it sits behind "Details". A page always offers the way home.
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null, offline: false, resetCount: 0 };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    // Preserve resetCount — getDerivedStateFromError is a partial-state merge, so
    // a recurring crash keeps incrementing toward MAX_RESETS across resets.
    return { hasError: true, error, offline: isChunkFailure(error) && navigator.onLine === false };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error('ErrorBoundary caught:', error, errorInfo);
    // A missing chunk usually means this tab is behind the deployed build. Ask
    // now rather than at the next poll, so the update prompt can take over.
    if (isChunkFailure(error)) void checkForNewerDeploy().catch(() => { /* the Reload button below remains */ });
  }

  // Clear the error AND bump resetCount: the bump both remounts the subtree (via
  // the keyed Fragment in render) and bounds how many times we'll retry.
  reset = (): void =>
    this.setState((s) => ({ hasError: false, error: null, offline: false, resetCount: s.resetCount + 1 }));

  render() {
    if (this.state.hasError) {
      const { offline } = this.state;
      // A press made offline is not a crash coming back: the way on stays open.
      const exhausted = !offline && this.state.resetCount >= MAX_RESETS;
      const page = this.props.scope === 'page';
      const { onHome } = this.props;
      const what = page ? 'page' : 'view';
      const chunk = isChunkFailure(this.state.error);
      // A download that failed is fixed by loading the page again, so that is
      // the main action there; so it is once the retries are spent. Not offline:
      // a reload would swap the app for the browser's own error page.
      const offerReload = !offline && (chunk || exhausted);
      // A page inside a dialog (the hub's changelog) has no way home to offer.
      const orHome = onHome ? ', or return home' : '';
      const body = exhausted
        ? (page
          ? `This page failed ${MAX_RESETS} times. Reload the page${orHome}.`
          : `This view failed ${MAX_RESETS} times. Choose another track, or reload the page.`)
        : offline
          ? `Your device appears to be offline, so this ${what} could not finish loading. Try again when the connection is back${orHome}.`
          : chunk
            ? `Could not load part of the app. It may have been updated since this ${what} was opened. Reload the page to get the current version.`
            : page
              ? `Could not display this page. Try again${orHome}.`
              : 'Could not display this view. Try again, or choose another track.';
      return (
        <div style={{
          flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
          padding: 32, gap: 12, background: 'var(--bg-panel)', fontFamily: FONT_SANS,
        }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-primary)' }}>
            {page ? 'This page stopped working' : 'This view stopped working'}
          </div>
          <div role="alert" style={{ fontSize: 12.5, lineHeight: 1.5, color: 'var(--text-muted)', maxWidth: 520, textAlign: 'center' }}>
            {body}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginTop: 4 }}>
            {offerReload && (
              <button type="button" className="btn btn--primary" onClick={() => window.location.reload()}>Reload the page</button>
            )}
            {!exhausted && (
              <button type="button" className={offerReload ? 'btn' : 'btn btn--primary'} onClick={this.reset}>Try again</button>
            )}
            {page && onHome && <button type="button" className="btn" onClick={onHome}>Return home</button>}
          </div>
          <details style={{ maxWidth: 520, fontSize: 12, color: 'var(--text-muted)', textAlign: 'center' }}>
            <summary className="disclosure-summary">
              <span className="motion-chevron motion-chevron--side" aria-hidden="true">▾</span>Details
            </summary>
            <div style={{ marginTop: 6, fontFamily: FONT_MONO, overflowWrap: 'anywhere' }}>
              {this.state.error?.message || 'No further detail is available.'}
            </div>
          </details>
        </div>
      );
    }
    // Keying the wrapper by resetCount is what makes reset() a true remount: when
    // the count changes, React discards the old subtree and mounts a fresh one.
    return <Fragment key={this.state.resetCount}>{this.props.children}</Fragment>;
  }
}
