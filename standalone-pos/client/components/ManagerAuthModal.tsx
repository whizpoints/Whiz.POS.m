import { useEffect, useRef, useState } from 'react';
import { ShieldAlert, ScanLine, Camera, Delete } from 'lucide-react';
import { apiPost } from '../lib/api';
import { CameraScanner } from './CameraScanner';

export type ManagerAuthorization = {
  token: string;
  manager: { id: string; name: string; role: string };
};

const BURST_GAP_MS = 150;

/**
 * Manager override popup ("Remove item from sale", quantity cuts, cart clear).
 * While it is open, two independent inputs are always live — no tab to click:
 *  - typing a PIN on the physical keyboard (or tapping the pad) authorizes at
 *    4 (or 6) digits;
 *  - scanning a staff ID card authorizes immediately. A scanner burst arrives
 *    with <150ms between characters and ends with Enter; the code itself is
 *    never shown anywhere.
 */
export function ManagerAuthModal({
  action,
  title,
  description,
  onClose,
  onAuthorized,
}: {
  action: string;
  title?: string;
  description?: string;
  onClose: () => void;
  onAuthorized: (authorization: ManagerAuthorization) => void;
}) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showCamera, setShowCamera] = useState(false);
  const [cardSeen, setCardSeen] = useState(false);

  const pinRef = useRef('');
  const busyRef = useRef(false);
  const showCameraRef = useRef(false);
  const scanRef = useRef({ buffer: '', last: 0 });
  const lastPinDigitRef = useRef<{ digit: string; at: number }>({ digit: '', at: 0 });
  const lastKeyRef = useRef<{ char: string; at: number }>({ char: '', at: 0 });
  const verifyRef = useRef<(credential: { pin?: string; cardToken?: string }) => void>(() => {});

  useEffect(() => {
    pinRef.current = pin;
  }, [pin]);

  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  useEffect(() => {
    showCameraRef.current = showCamera;
  }, [showCamera]);

  function setPinBoth(value: string) {
    pinRef.current = value;
    setPin(value);
  }

  function maybeAutoVerifyPin(next: string) {
    if (next.length === 4 || next.length === 6) {
      setTimeout(() => {
        if (pinRef.current === next) verifyRef.current({ pin: next });
      }, 30);
    }
  }

  function appendPinDigit(digit: string) {
    const next = (pinRef.current + digit).slice(0, 6);
    setPinBoth(next);
    lastPinDigitRef.current = { digit, at: Date.now() };
    maybeAutoVerifyPin(next);
  }

  // Drives the single keydown listener below (registered once).
  useEffect(() => {
    const submitScannedCard = (code: string) => {
      scanRef.current.buffer = '';
      setCardSeen(false);
      if (code.length >= 6) {
        verifyRef.current({ cardToken: code });
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (busyRef.current || showCameraRef.current || event.repeat) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }
      if (event.ctrlKey || event.altKey || event.metaKey) return;

      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }

      if (event.key === 'Backspace') {
        event.preventDefault();
        if (scanRef.current.buffer) {
          scanRef.current.buffer = scanRef.current.buffer.slice(0, -1);
          if (!scanRef.current.buffer) setCardSeen(false);
        } else {
          setPinBoth(pinRef.current.slice(0, -1));
        }
        return;
      }

      if (event.key === 'Enter') {
        const scanned = scanRef.current.buffer;
        if (scanned.length >= 6) {
          event.preventDefault();
          submitScannedCard(scanned);
          return;
        }
        // Let a focused button activate itself; otherwise Enter authorizes the PIN.
        if (target?.tagName === 'BUTTON') return;
        event.preventDefault();
        if (pinRef.current.length >= 4) verifyRef.current({ pin: pinRef.current });
        return;
      }

      if (event.key.length === 1 && !/\s/.test(event.key)) {
        event.preventDefault();
        const now = Date.now();
        const gap = now - (scanRef.current.last || 0);
        scanRef.current.last = now;
        const previousKey = lastKeyRef.current;
        lastKeyRef.current = { char: event.key, at: now };

        if (gap < BURST_GAP_MS) {
          // Scanner burst: characters land <150ms apart. The first burst
          // character may already have been taken as a PIN digit a moment
          // ago — reclaim it so the card code stays whole, then keep
          // collecting the burst. (Letters/dashes of older long-format
          // cards collect here too; digits typed slowly become PIN.)
          if (!scanRef.current.buffer) {
            const last = lastPinDigitRef.current;
            const pinNow = pinRef.current;
            if (
              last.digit &&
              previousKey.char === last.digit &&
              pinNow.endsWith(last.digit) &&
              now - previousKey.at < 400
            ) {
              scanRef.current.buffer = last.digit;
              setPinBoth(pinNow.slice(0, -1));
            }
            setCardSeen(true);
          }
          scanRef.current.buffer = (scanRef.current.buffer + event.key).slice(0, 24);
          const code = scanRef.current.buffer;
          if (/^\d{7}$/.test(code)) {
            // Scanners without an Enter suffix: a complete 7-digit code that
            // stops arriving is verified on its own.
            setTimeout(() => {
              if (scanRef.current.buffer === code) submitScannedCard(code);
            }, 150);
          }
          return;
        }

        // Human-paced typing: a stale burst buffer dies; digits are PIN,
        // anything else typed slowly is ignored.
        scanRef.current.buffer = '';
        setCardSeen(false);
        if (/^\d$/.test(event.key)) appendPinDigit(event.key);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  async function verify(credential: { pin?: string; cardToken?: string }) {
    if (!credential.pin && !credential.cardToken) return;
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await apiPost('/api/auth/manager-verify', {
        action,
        ...credential,
      });
      onAuthorized({
        token: result.overrideToken,
        manager: result.manager,
      });
    } catch (err: any) {
      setError(err?.message || 'Authorization failed.');
      // Keep typed PIN digits so a 6-digit PIN can be completed after a failed
      // auto-submit at 4 digits. Scanned codes are simply discarded.
      if (credential.cardToken) {
        scanRef.current.buffer = '';
        setCardSeen(false);
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  verifyRef.current = verify;

  function press(key: string) {
    if (key === 'back') {
      setPinBoth(pinRef.current.slice(0, -1));
      return;
    }
    if (key === 'clear') {
      setPinBoth('');
      return;
    }
    appendPinDigit(key);
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className="modal" style={{ maxWidth: 440 }}>
        <div className="modal-head">
          <div className="row" style={{ gap: 10 }}>
            <div
              style={{
                width: 36,
                height: 36,
                borderRadius: 10,
                display: 'grid',
                placeItems: 'center',
                background: 'rgba(245,158,11,.16)',
                color: '#b45309',
              }}
            >
              <ShieldAlert size={19} />
            </div>
            <div>
              <h2 style={{ margin: 0 }}>{title || 'Manager authorization'}</h2>
              <div className="muted small">{description || 'This action needs a manager or supervisor.'}</div>
            </div>
          </div>
          <button className="icon-btn" onClick={onClose} title="Close">
            ✕
          </button>
        </div>

        <div className="modal-body">
          {error ? <div className="error-box" style={{ marginBottom: 12 }}>{error}</div> : null}

          <div className="numpad-display" style={{ textAlign: 'center', letterSpacing: 8 }}>
            {pin ? '•'.repeat(pin.length) : <span className="muted">Enter PIN</span>}
          </div>
          <div className="pin-pad">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((key) => (
              <button key={key} type="button" className="pin-key" onClick={() => press(key)}>
                {key}
              </button>
            ))}
            <button type="button" className="pin-key" onClick={() => press('clear')}>
              <Delete size={18} style={{ margin: 'auto' }} />
            </button>
            <button type="button" className="pin-key" onClick={() => press('0')}>
              0
            </button>
            <button type="button" className="pin-key" onClick={() => press('back')}>
              ⌫
            </button>
          </div>

          <div className="row" style={{ gap: 8, marginTop: 10, alignItems: 'center' }}>
            <ScanLine size={16} color="#2563eb" />
            <span className="muted small" style={{ flex: 1 }}>
              {cardSeen
                ? 'Card detected — verifying…'
                : 'Type your PIN, or scan your staff card — scanning works right away.'}
            </span>
            <button className="icon-btn" title="Scan card with camera" onClick={() => setShowCamera(true)}>
              <Camera size={17} />
            </button>
          </div>

          <button
            className="btn btn-primary btn-block btn-lg"
            style={{ marginTop: 12 }}
            disabled={busy || pin.length < 4}
            onClick={() => verify({ pin })}
          >
            {busy ? 'Checking…' : 'Authorize'}
          </button>

          <p className="muted small" style={{ marginBottom: 0, marginTop: 14, textAlign: 'center' }}>
            Every override is logged with the manager's name and the time.
          </p>
        </div>
      </div>

      {showCamera ? (
        <CameraScanner
          title="Scan manager card"
          onClose={() => setShowCamera(false)}
          onScan={(value) => {
            setShowCamera(false);
            verify({ cardToken: value });
          }}
        />
      ) : null}
    </div>
  );
}
