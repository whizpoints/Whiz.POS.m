import { useEffect, useRef, useState } from 'react';

export function CameraScanner({
  title,
  onClose,
  onScan,
}: {
  title?: string;
  onClose: () => void;
  onScan: (value: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(true);
  const [manual, setManual] = useState('');

  useEffect(() => {
    let stopped = false;
    let controls: any = null;
    (async () => {
      try {
        const { BrowserMultiFormatReader } = await import('@zxing/browser');
        const reader = new BrowserMultiFormatReader();
        controls = await reader.decodeFromVideoDevice(undefined, videoRef.current!, (result) => {
          if (result && !stopped) {
            stopped = true;
            const text = result.getText();
            try {
              controls?.stop();
            } catch {}
            onScan(text);
          }
        });
        if (!stopped) setStarting(false);
      } catch (err: any) {
        setStarting(false);
        setError(
          err?.message?.includes('Permission')
            ? 'Camera permission was denied. Allow camera access in Windows settings or type the code below.'
            : 'No camera was found. You can still type or paste the barcode below.',
        );
      }
    })();
    return () => {
      stopped = true;
      try {
        controls?.stop();
      } catch {}
    };
  }, []);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal wide">
        <div className="modal-head">
          <h2>{title || 'Scan barcode'}</h2>
          <button className="btn btn-sm btn-ghost" onClick={onClose}>
            Close
          </button>
        </div>
        <div className="modal-body" style={{ display: 'grid', gap: 12 }}>
          <div className="camera-box">
            <video ref={videoRef} muted playsInline />
            <div className="camera-overlay">
              <div className="camera-frame" />
            </div>
            {starting ? (
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  display: 'grid',
                  placeItems: 'center',
                  color: '#93c5fd',
                }}
              >
                Starting camera…
              </div>
            ) : null}
          </div>
          {error ? <div className="error-box">{error}</div> : null}
          <div className="row">
            <input
              className="input"
              placeholder="Or type / paste the barcode and press Enter"
              value={manual}
              onChange={(event) => setManual(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && manual.trim()) {
                  event.preventDefault();
                  onScan(manual.trim());
                }
              }}
            />
            <button
              className="btn btn-primary"
              disabled={!manual.trim()}
              onClick={() => onScan(manual.trim())}
            >
              Use code
            </button>
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            Point the camera at the barcode. Hold it steady inside the frame. This works with a
            laptop webcam or a phone camera in Windows.
          </p>
        </div>
      </div>
    </div>
  );
}
