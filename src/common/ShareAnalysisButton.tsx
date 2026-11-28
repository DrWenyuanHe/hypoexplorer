import { useState } from 'react';
import { Modal } from './Modal';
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

/**
 * The address bar is always current; this makes its analysis contract
 * explicit. Pressing Share copies the link straight away (the one thing the
 * press is for), and the dialog says what the link does and does not
 * preserve, with the link itself in case the clipboard refused.
 */
export function ShareAnalysisButton() {
  const [link, setLink] = useState<string | null>(null);
  const [status, setStatusText] = useState('');
  // Each answer re-enters, so copying twice visibly answers twice.
  const [nonce, setNonce] = useState(0);
  const setStatus = (text: string) => { setStatusText(text); if (text) setNonce((n) => n + 1); };
  const open = () => {
    const href = window.location.href;
    setLink(href);
    setStatus('');
    void copyText(href).then((ok) => setStatus(ok ? COPIED : COPY_BY_HAND));
  };
  return <>
    <button type="button" className="header-control" onClick={open}>
      Share analysis
    </button>
    {link && <Modal title="Share analysis" onClose={() => setLink(null)} width="600px" height="auto"
      initialFocusSelector="[data-share-copy]">
      <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12, color: 'var(--text-primary)', fontSize: 13, lineHeight: 1.6 }}>
      <p style={{ margin: 0 }}>The link restores your study selection, filters and analysis settings using the data available in the recipient&apos;s deployed release.</p>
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
