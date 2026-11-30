import { useEffect, useRef, useState } from 'react';
import { Modal } from './Modal';
import { CONFIRM_DWELL_MS } from './motion';
import { btnStyle, FONT_MONO } from '../styles/constants';
import './headerControl.css';

async function copyText(text: string): Promise<boolean> {
  try {
    if (!navigator.clipboard) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch { return false; }
}

const COPIED = 'Link copied to the clipboard.';
const COPY_BY_HAND = 'Select the link above and copy it.';

/** How long the button says "Link copied" before it reads "Share analysis" again. */
const COPIED_MS = CONFIRM_DWELL_MS;

/**
 * The address bar is always current; this makes its analysis contract
 * explicit. Pressing Share copies the link (the one thing the press is for)
 * and says so on the button itself, without covering the work. The dialog,
 * with the link to copy by hand, opens only when the clipboard refuses; what
 * the link restores is in the button's description.
 */
export function ShareAnalysisButton() {
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [status, setStatusText] = useState('');
  // Each answer re-enters, so copying twice visibly answers twice.
  const [nonce, setNonce] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const setStatus = (text: string) => { setStatusText(text); if (text) setNonce((n) => n + 1); };
  const open = () => {
    const href = window.location.href;
    void copyText(href).then((ok) => {
      if (ok) {
        setCopied(true);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => { timer.current = null; setCopied(false); }, COPIED_MS);
        return;
      }
      setLink(href);
      setStatus(COPY_BY_HAND);
    });
  };
  return <>
    <button type="button" className="header-control" onClick={open}
      title="Copy a link that restores this study selection, its filters and analysis settings. For a fixed scientific record, keep the data export with it.">
      <span className="motion-swap">
        <span data-on={!copied || undefined} aria-hidden={copied || undefined}>Share analysis</span>
        <span data-on={copied || undefined} aria-hidden={!copied || undefined}>✓ Link copied</span>
      </span>
    </button>
    {/* Announced once per copy, for a reader who cannot see the label change. */}
    <span role="status" className="visually-hidden">{copied ? 'Link copied to the clipboard.' : ''}</span>
    {link && <Modal title="Share analysis" onClose={() => setLink(null)} width="600px" height="auto"
      initialFocusSelector="[data-share-copy]">
      <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12, color: 'var(--text-primary)', fontSize: 13, lineHeight: 1.6 }}>
      <p style={{ margin: 0 }}>The link restores your study selection, filters and analysis settings using the data in the version of HypoExplorer the recipient opens.</p>
      <p style={{ margin: 0, color: 'var(--text-muted)' }}>For a fixed scientific record, keep the data export and its provenance alongside this link.</p>
      <label style={{ fontSize: 12, fontWeight: 600 }}>Analysis link
        <input readOnly value={link} onFocus={(event) => event.target.select()}
          style={{ display: 'block', width: '100%', marginTop: 6, padding: 8, fontFamily: FONT_MONO, fontSize: 12, fontWeight: 400, color: 'var(--text-primary)', background: 'var(--bg-panel)', border: '1px solid var(--border-dark)', borderRadius: 4 }} />
      </label>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <button type="button" data-share-copy="" className="btn" style={{ ...btnStyle, padding: '8px 14px', minHeight: 36, fontSize: 12 }}
          onClick={async () => setStatus((await copyText(link)) ? COPIED : COPY_BY_HAND)}>Copy link</button>
        <p role="status" style={{ margin: 0, minHeight: 20, color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          {status && <span key={nonce} className="motion-notice">{status === COPIED ? '✓ ' : ''}{status}</span>}
        </p>
      </div>
      </div>
    </Modal>}
  </>;
}
