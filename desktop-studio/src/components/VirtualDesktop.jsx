import React, { useRef, useState } from 'react';
import { Monitor, Play, Square, RotateCcw, Maximize2, Eye } from 'lucide-react';

/**
 * Sandboxed WebAssembly Linux VM (unkernel ChromeOS desktop) embedded inside Jarvis Studio.
 * Works universally on Linux (Wayland & X11), macOS, and Windows with zero host interference.
 */
export default function VirtualDesktop({ onInspectFrame }) {
  const [running, setRunning] = useState(true);
  const [image, setImage] = useState('debian'); // 'debian' | 'alpine'
  const [bootKey, setBootKey] = useState(1);
  const [tall, setTall] = useState(false);
  const [note, setNote] = useState('');
  const iframeRef = useRef(null);

  const vmSrc = image === 'alpine'
    ? '/unkernel/alpine.html?worker=0&cpus=1'
    : '/unkernel/vm.html?worker=0&cpus=1';

  function captureVmCanvas() {
    if (!onInspectFrame) return;
    try {
      const doc = iframeRef.current?.contentDocument;
      if (!doc) {
        setNote('VM is still booting — wait a moment then try Jarvis Look.');
        return;
      }
      const canvases = Array.from(doc.querySelectorAll('canvas'));
      const big = canvases
        .filter((c) => c.width > 100 && c.height > 80)
        .sort((a, b) => b.width * b.height - a.width * a.height)[0];
      if (!big) {
        setNote('No rendered VM canvas found yet (open Terminal or Display inside VM).');
        return;
      }
      const dataUrl = big.toDataURL('image/jpeg', 0.82);
      const base64 = dataUrl.split(',')[1] || '';
      if (base64) {
        setNote('');
        onInspectFrame(base64);
      }
    } catch (e) {
      setNote(`Capture note: ${e.message}`);
    }
  }

  return (
    <section className="card" style={{ marginBottom: 10 }}>
      <div className="card-head">
        <h2>
          <Monitor size={14} /> Sandboxed WASM Linux VM (unkernel)
        </h2>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <select
            className="top-select"
            style={{ fontSize: '0.72rem', padding: '3px 6px' }}
            value={image}
            onChange={(e) => {
              setImage(e.target.value);
              setBootKey((k) => k + 1);
              setRunning(true);
            }}
            title="Select unkernel WASM Linux image"
          >
            <option value="debian">Debian Full (unkernel-chromeos.html)</option>
            <option value="alpine">Alpine Fast (15 MB)</option>
          </select>

          {!running ? (
            <button className="primary" onClick={() => { setRunning(true); setBootKey((k) => k + 1); }}>
              <Play size={12} /> Boot VM
            </button>
          ) : (
            <>
              <button onClick={() => setBootKey((k) => k + 1)} title="Reboot WASM VM">
                <RotateCcw size={12} /> Reboot
              </button>
              <button onClick={captureVmCanvas} title="Send VM screen to Jarvis Vision">
                <Eye size={12} /> Jarvis Look
              </button>
              <button onClick={() => setTall((v) => !v)} title="Toggle tall viewport">
                <Maximize2 size={12} /> {tall ? 'Compact' : 'Expand'}
              </button>
              <button onClick={() => window.open(vmSrc, '_blank', 'noopener,noreferrer')} title="Pop out VM in full tab">
                Pop Out
              </button>
              <button onClick={() => setRunning(false)}>
                <Square size={12} /> Power Off
              </button>
            </>
          )}
        </div>
      </div>

      {note && <div style={{ fontSize: '0.7rem', color: 'var(--warn)' }}>{note}</div>}

      {running ? (
        <div
          style={{
            position: 'relative',
            width: '100%',
            height: tall ? '72vh' : '460px',
            background: '#000',
            border: '1px solid var(--line-hi)',
            borderRadius: 6,
            overflow: 'hidden',
          }}
        >
          <iframe
            key={`${image}-${bootKey}`}
            ref={iframeRef}
            src={vmSrc}
            title="unkernel Sandboxed WASM Linux VM"
            allow="cross-origin-isolated; clipboard-read; clipboard-write"
            style={{ width: '100%', height: '100%', border: 'none', display: 'block' }}
          />
        </div>
      ) : (
        <div style={{ padding: 20, textAlign: 'center', color: 'var(--ink-3)', fontSize: '0.78rem' }}>
          Sandboxed WASM VM is powered off. Click <strong>Boot VM</strong> to start Linux in WebAssembly.
        </div>
      )}
    </section>
  );
}
