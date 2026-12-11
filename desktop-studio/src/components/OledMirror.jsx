import React, { useEffect, useRef } from 'react';

/**
 * Smooth ~20-25 FPS true 1:1 live pixel mirror of the physical ESP32 SSD1306 OLED (128x64).
 * Uses Uint32Array pixel writes + frame-change skip for minimal CPU usage in Electron.
 */
export default function OledMirror({ paused = false }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(128, 64);
    const px32 = new Uint32Array(img.data.buffer);
    const prev = new Uint8Array(1024);
    let hasPrev = false;

    // Little-endian ABGR colors
    const BG = 0xff100a02;
    const BLUE = 0xffffc328;
    const YELLOW = 0xff50d2ff;

    let alive = true;
    let timer = null;

    const tick = async () => {
      if (!alive) return;
      if (!paused) {
        try {
          const res = await fetch('/api/esp32/fb', { cache: 'no-store' });
          if (res.ok) {
            const buf = new Uint8Array(await res.arrayBuffer());
            if (buf.length === 1024 && alive) {
              let changed = !hasPrev;
              if (!changed) {
                for (let k = 0; k < 1024; k++) {
                  if (buf[k] !== prev[k]) { changed = true; break; }
                }
              }
              if (changed) {
                prev.set(buf);
                hasPrev = true;
                for (let page = 0; page < 8; page++) {
                  const baseRow = page << 3;
                  const onColor = page < 2 ? YELLOW : BLUE;
                  const pageOff = page << 7;
                  for (let x = 0; x < 128; x++) {
                    const b = buf[pageOff + x];
                    if (b === 0) {
                      for (let bit = 0; bit < 8; bit++) px32[((baseRow + bit) << 7) + x] = BG;
                    } else {
                      for (let bit = 0; bit < 8; bit++) {
                        px32[((baseRow + bit) << 7) + x] = (b & (1 << bit)) ? onColor : BG;
                      }
                    }
                  }
                }
                ctx.putImageData(img, 0, 0);
              }
            }
          }
        } catch {
          // ignore transient errors
        }
      }
      if (alive) {
        timer = setTimeout(tick, 4);
      }
    };

    tick();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [paused]);

  return <canvas ref={canvasRef} width={128} height={64} className="oled-canvas" />;
}
