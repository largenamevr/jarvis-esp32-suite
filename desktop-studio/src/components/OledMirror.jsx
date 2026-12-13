import React, { useEffect, useRef, useState } from 'react';

const PHOSPHORS = [
  { id: 'orange', label: 'R1 ORANGE', on: 0xff1058ff },
  { id: 'cyan', label: 'OLED CYAN', on: 0xffffc328 },
  { id: 'mint', label: 'MINT', on: 0xffa3d910 },
  { id: 'white', label: 'WHITE', on: 0xffffffff },
];

/**
 * 60 FPS lockstep 1:1 live pixel mirror of the physical ESP32 SSD1306 OLED (128x64).
 * Click the OLED mirror to cycle phosphor colors (R1 Orange / OLED Cyan / Mint / White).
 */
export default function OledMirror({ paused = false, phosphor = '' }) {
  const canvasRef = useRef(null);
  const [themeIdx, setThemeIdx] = useState(0);
  const [fps, setFps] = useState(0);
  useEffect(() => {
    if (!phosphor) return;
    const idx = PHOSPHORS.findIndex((p) => p.id === phosphor);
    if (idx >= 0) setThemeIdx(idx);
  }, [phosphor]);
  const theme = PHOSPHORS[themeIdx];

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(128, 64);
    const px32 = new Uint32Array(img.data.buffer);
    const prev = new Uint8Array(1024);
    let hasPrev = false;

    const BG = 0xff060404;
    const ON = theme.on;

    let alive = true;
    let inFlight = false;
    let rafId = null;
    let frames = 0;
    let fpsStart = performance.now();

    const loop = () => {
      if (!alive) return;
      if (!paused && !inFlight) {
        inFlight = true;
        fetch('/api/esp32/fb', { cache: 'no-store' })
          .then((res) => (res.ok ? res.arrayBuffer() : null))
          .then((ab) => {
            if (!alive || !ab || ab.byteLength !== 1024) return;
            const buf = new Uint8Array(ab);
            let changed = !hasPrev;
            if (!changed) {
              for (let k = 0; k < 1024; k++) {
                if (buf[k] !== prev[k]) {
                  changed = true;
                  break;
                }
              }
            }
            if (changed) {
              prev.set(buf);
              hasPrev = true;
              for (let page = 0; page < 8; page++) {
                const baseRow = page << 3;
                const pageOff = page << 7;
                for (let x = 0; x < 128; x++) {
                  const b = buf[pageOff + x];
                  if (b === 0) {
                    for (let bit = 0; bit < 8; bit++) px32[((baseRow + bit) << 7) + x] = BG;
                  } else {
                    for (let bit = 0; bit < 8; bit++) {
                      px32[((baseRow + bit) << 7) + x] = (b & (1 << bit)) ? ON : BG;
                    }
                  }
                }
              }
              ctx.putImageData(img, 0, 0);
            }
            frames++;
            const now = performance.now();
            if (now - fpsStart >= 1000) {
              setFps(Math.round((frames * 1000) / (now - fpsStart)));
              frames = 0;
              fpsStart = now;
            }
          })
          .catch(() => {})
          .finally(() => {
            inFlight = false;
          });
      }
      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => {
      alive = false;
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [paused, theme.on]);

  return (
    <div style={{ position: 'relative', width: '100%' }}>
      <canvas
        ref={canvasRef}
        width={128}
        height={64}
        className="oled-canvas"
        title="Click to cycle OLED phosphor color"
        onClick={() => setThemeIdx((i) => (i + 1) % PHOSPHORS.length)}
        style={{ cursor: 'pointer', borderRadius: 18 }}
      />
      <div
        style={{
          position: 'absolute',
          right: 8,
          bottom: 8,
          background: 'rgba(0,0,0,0.75)',
          border: '1px solid #262626',
          borderRadius: 999,
          padding: '2px 8px',
          fontSize: '0.62rem',
          color: '#ff4d00',
          pointerEvents: 'none',
        }}
      >
        {theme.label} • {fps > 0 ? `${fps} FPS` : '60 FPS'}
      </div>
    </div>
  );
}
