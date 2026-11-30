import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ConfirmDialog } from './ConfirmDialog';
import { forceRefresh } from './forceRefresh';
import { subscribe, getSnapshot, applyUpdate } from './updateStore';
import { exportsBusy } from '../utils/exportAction';

// "Updating to the newest version" prompt. Mounted once at the app root. Stays
// invisible (renders null) until a newer deploy is detected — either by the
// service worker parking a freshly built SW in "waiting" (registerUpdates.ts)
// or by the version stamp poll noticing this tab is behind (versionWatch.ts).
// On the Cloudflare deploy the worker is off (VITE_SERVICE_WORKER unset), so
// the version stamp poll is the only trigger.
//
// Update policy: MANDATORY. There is no "Later", no ×, no Escape and no
// backdrop dismissal — once a newer build exists, this tab reloads onto it,
// automatically after AUTO_RELOAD_SECONDS if the user does nothing.
//
// Why an old tab is not allowed to keep running: the deployed data is versioned
// with the app (?v=<version>, and /datasets/** is cached immutable for a year on
// the strength of that), so an old bundle does not merely look out of date — it
// requests data at paths and versions the current deploy may have moved or
// deleted, which surfaces as "Failed to load <track> data" (the v0.4→v0.5
// restructure did exactly this). A prompt that could be dismissed left users in
// that state indefinitely, and every bug report from one of those sessions
// describes a build that is no longer deployed.
//
// The countdown exists so the reload is never a silent surprise: the user sees
// what is about to happen, and can take it immediately with "Reload now".
const AUTO_RELOAD_SECONDS = 10;

// How long "Reloading…" is allowed to run before this dialog admits it did not
// work and hands the user a control again.
//
// Applying an update should navigate the page within a second or two, and the
// two things that can stop it are already handled a layer down: the
// service-worker handover carries its own watchdog and falls back to
// forceRefresh() (registerUpdates.ts), and forceRefresh() caps its cleanup and
// reloads regardless. This is the backstop for a reload prevented outright — a
// blocked navigation, an origin that never answers.
//
// It must sit CLEAR of that automatic recovery, not race it: 8s of watchdog
// plus 4s of capped cleanup means the layer below is still legitimately working
// until ~12s, and two independent forceRefresh() calls landing together help
// nobody. 20s leaves the automatic path a clear run and still resolves the
// spinner while the user is watching it.
//
// It matters more here than it would in an ordinary dialog: this one is
// mandatory, so it swallows Escape and offers no dismissal. Without it, a
// failed update is a spinner the user cannot leave, on top of an app they can
// no longer reach.
const STUCK_AFTER_MS = 20_000;

// Someone in the middle of something is not interrupted: typing (a pasted gene
// list, a search, a filter), a press still held (a drag on a plot, a slider, a
// button about to be released), or a file being written. The prompt waits
// until they pause, let go or the export settles, then appears as usual.
// Still mandatory: the wait is capped, after which the prompt shows anyway.
const TYPING_PAUSE_MS = 4000;
const TYPING_WAIT_CAP_MS = 120_000;
let lastKeyAt = 0;
let pointerDown = false;
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', () => { lastKeyAt = Date.now(); }, true);
  window.addEventListener('pointerdown', () => { pointerDown = true; }, true);
  // A release the page never hears of (outside the window, another app taking
  // over) must not hold the prompt back for the whole cap.
  for (const type of ['pointerup', 'pointercancel', 'blur'] as const) {
    window.addEventListener(type, () => { pointerDown = false; }, true);
  }
}

function isTyping(): boolean {
  const el = typeof document !== 'undefined' ? document.activeElement : null;
  const editing = (el instanceof HTMLInputElement && el.type !== 'checkbox' && el.type !== 'radio' && el.value !== '')
    || (el instanceof HTMLTextAreaElement && el.value !== '')
    || (el instanceof HTMLElement && el.isContentEditable);
  return editing && Date.now() - lastKeyAt < TYPING_PAUSE_MS;
}

/** The reader is mid-action: the prompt would land under their hands. */
function isOccupied(): boolean {
  return isTyping() || pointerDown || exportsBusy() > 0;
}

/** The update signal, held back while the reader is occupied (see above). */
function useSignalWhenFree(signal: number): number {
  const [shown, setShown] = useState(() => (isOccupied() ? 0 : signal));
  useEffect(() => {
    if (signal === 0) { setShown(0); return; }
    if (!isOccupied()) { setShown(signal); return; }
    const started = Date.now();
    const id = setInterval(() => {
      if (!isOccupied() || Date.now() - started > TYPING_WAIT_CAP_MS) {
        clearInterval(id);
        setShown(signal);
      }
    }, 500);
    return () => clearInterval(id);
  }, [signal]);
  return shown;
}

export function UpdateModal() {
  const signal = useSignalWhenFree(useSyncExternalStore(subscribe, getSnapshot, getSnapshot));
  // How many times we have asked this page to reload: 0 before the update is
  // applied, then one per attempt. A COUNT rather than a boolean because the
  // watchdog below has to re-arm for a retry, and a boolean that is already true
  // does not change — an effect that does not re-run is a watchdog that never
  // re-arms, i.e. the same dead spinner one click later.
  const [attempt, setAttempt] = useState(0);
  const pending = attempt > 0;
  // Set when the reload we asked for never arrived. See STUCK_AFTER_MS.
  const [stuck, setStuck] = useState(false);
  // The countdown carries the signal it belongs to. Two states would desync: on
  // the render where a SECOND update bumps the signal, the reset written by the
  // restart effect is not visible to the apply effect yet, so it would read the
  // previous countdown's 0 and fire the new update instantly with no notice.
  const [countdown, setCountdown] = useState({ signal: 0, secondsLeft: AUTO_RELOAD_SECONDS });
  // applyUpdate() must fire exactly once per detected update: the button and the
  // countdown race, and React StrictMode double-invokes effects in dev.
  const applied = useRef(false);

  const open = signal > 0;
  const secondsLeft = countdown.signal === signal ? countdown.secondsLeft : AUTO_RELOAD_SECONDS;

  // Restart the countdown for each newly detected update (a second deploy while
  // the tab is still open bumps the signal again).
  useEffect(() => {
    if (signal === 0) return;
    applied.current = false;
    setStuck(false);
    setAttempt(0);
    setCountdown({ signal, secondsLeft: AUTO_RELOAD_SECONDS });
    const id = setInterval(() => {
      setCountdown((c) =>
        c.signal === signal && c.secondsLeft > 0 ? { signal, secondsLeft: c.secondsLeft - 1 } : c,
      );
    }, 1000);
    return () => clearInterval(id);
  }, [signal]);

  // Reaching zero applies the update exactly as the button does.
  useEffect(() => {
    if (signal === 0 || countdown.signal !== signal || countdown.secondsLeft > 0) return;
    if (applied.current) return;
    applied.current = true;
    setAttempt((n) => n + 1);
    applyUpdate();
  }, [signal, countdown]);

  // Watch the reload we just asked for. Still here after STUCK_AFTER_MS means it
  // is not coming, so stop claiming otherwise and offer the manual remedy.
  useEffect(() => {
    if (attempt === 0) return;
    const id = setTimeout(() => setStuck(true), STUCK_AFTER_MS);
    return () => clearTimeout(id);
  }, [attempt]);

  if (!open) return null;

  // The manual remedy, offered only once the automatic one has visibly failed:
  // unregister every worker, drop the shell caches, reload. Same action the
  // version badge offers, and the same one registerUpdates.ts falls back to.
  const forceNow = () => {
    setStuck(false);
    setAttempt((n) => n + 1); // re-arms the watchdog, so a failed retry is not final
    void forceRefresh();
  };

  const reloadNow = () => {
    if (applied.current) return;
    applied.current = true;
    setAttempt((n) => n + 1);
    // applyUpdate() → the fn registered with the store: SKIP_WAITING + reload
    // for the service-worker path, or a full cache reset + reload for the
    // version-stamp path. The spinner covers the gap until the page navigates.
    applyUpdate();
  };

  return (
    // The shell (backdrop, 420px panel, body-scroll lock) is ConfirmDialog's;
    // `onEscape="swallow"` is what stops the key dismissing a mandatory update.
    <ConfirmDialog
      labelledBy="pwa-update-title"
      describedBy="pwa-update-desc"
      onEscape="swallow"
    >
      <div style={{
        padding: '16px 18px 12px', borderBottom: '1px solid var(--border)',
        display: 'flex', alignItems: 'center', gap: 10,
      }}>
        <span style={{
          width: 30, height: 30, borderRadius: 8, flexShrink: 0,
          background: 'rgba(242, 142, 43, 0.14)',
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <svg width={16} height={16} viewBox="0 0 24 24" fill="none"
            aria-hidden="true" focusable="false"
            stroke="var(--color-selected)" strokeWidth="2.2"
            strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 12a9 9 0 1 1-3-6.7" />
            <path d="M21 3v5h-5" />
          </svg>
        </span>
        <h3 id="pwa-update-title" style={{
          fontSize: 15, fontWeight: 600, margin: 0, color: 'var(--text-primary)',
        }}>
          Updating to the newest version
        </h3>
      </div>

      <div style={{ padding: '14px 18px 6px' }}>
        <p id="pwa-update-desc" style={{
          fontSize: 13, lineHeight: 1.5, color: 'var(--text-mono)', margin: 0,
        }}>
          A new version of HypoExplorer is available. This tab will reload to
          keep the app and its data files up to date.
        </p>
        {/* Tabular figures, so the countdown does not shift the line each second.
            While the reload runs, the button says so; this line says what it is doing. */}
        <p style={{
          fontSize: 13, lineHeight: 1.5, color: 'var(--text-muted)', margin: '8px 0 0',
          fontVariantNumeric: 'tabular-nums',
        }}>
          {stuck
            ? 'The reload has not gone through. Clearing this tab’s cached app files should finish it.'
            : pending
              ? 'Fetching the new version for this tab.'
              : `Reloading automatically in ${secondsLeft} second${secondsLeft === 1 ? '' : 's'}.`}
        </p>
      </div>

      <div style={{
        padding: '12px 18px 16px',
        display: 'flex', justifyContent: 'flex-end', gap: 8,
      }}>
        {/* The shared primary button (index.html .btn--primary); its three
            labels share one cell, so it never changes width (motion.css .motion-swap). */}
        <button
          type="button"
          className="btn btn--primary"
          onClick={stuck ? forceNow : reloadNow}
          disabled={pending && !stuck}
          style={{ padding: '7px 16px', fontSize: 13, fontWeight: 600, borderRadius: 7 }}
        >
          <span className="motion-swap">
            <span data-on={(!pending && !stuck) || undefined} aria-hidden={pending || stuck || undefined}>Reload now</span>
            <span data-on={(pending && !stuck) || undefined} aria-hidden={!pending || stuck || undefined}>
              <svg width={14} height={14} viewBox="0 0 24 24" fill="none"
                aria-hidden="true" focusable="false"
                stroke="#fff" strokeWidth="2.4" strokeLinecap="round"
                className="spin-glyph">
                <path d="M21 12a9 9 0 1 1-6.2-8.5" />
              </svg>
              Reloading…
            </span>
            <span data-on={stuck || undefined} aria-hidden={!stuck || undefined}>Clear cached files and reload</span>
          </span>
        </button>
      </div>
    </ConfirmDialog>
  );
}
