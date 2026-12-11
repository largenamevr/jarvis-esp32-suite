import React, { useEffect, useRef } from 'react';

/**
 * Zero-latency 60 FPS 128x64 blue Anki Cozmo OLED renderer.
 * Mirrors the exact ESP32 Cozmo eye geometry & expressions locally in real time
 * with zero HTTP polling lag, while staying locked to the active eye state & gaze.
 */
function getTargets(stateName, gazeDx, gazeDy, t) {
  const bxL = 43, bxR = 85, by = 40;
  let dx = gazeDx || 0;
  let dy = gazeDy || 0;
  const hasGaze = Math.abs(dx) > 0.1 || Math.abs(dy) > 0.1;
  let l = { cx: bxL, cy: by, w: 34, h: 30, r: 8, happy: 0, topLid: 0, slope: 0 };
  let r = { cx: bxR, cy: by, w: 34, h: 30, r: 8, happy: 0, topLid: 0, slope: 0 };

  const st = String(stateName || 'idle').toLowerCase();
  if (st === 'listening' || st === 'surprised' || st === 'awe') {
    const p = Math.sin(t * 4.5) * 1.4;
    if (!hasGaze) dy = -1;
    l.w = r.w = 38 + p * 0.5;
    l.h = r.h = 37 + p;
    l.r = r.r = 12;
  } else if (st === 'thinking' || st === 'skeptic') {
    if (!hasGaze) {
      dx = Math.sin(t * 2.0) * 9;
      dy = -2 + Math.cos(t * 1.5);
    }
    l.h = 32;
    r.h = 26;
    r.r = 7;
    r.topLid = 0.18;
    r.slope = -0.35;
  } else if (st === 'speaking') {
    const beat = Math.abs(Math.sin(t * 9.0));
    if (!hasGaze) {
      dy = -beat * 2;
      dx = Math.sin(t * 1.8) * 3;
    }
    l.w = r.w = 34 + beat * 2;
    l.h = r.h = 28 + beat * 4;
    l.happy = r.happy = 0.25 * beat;
  } else if (st === 'tool' || st === 'focused' || st === 'squint') {
    if (!hasGaze) dx = Math.sin(t * 3.6) * 8;
    l.w = r.w = 37;
    l.h = r.h = 14;
    l.r = r.r = 4;
  } else if (st === 'happy' || st === 'glee') {
    const bounce = Math.abs(Math.sin(t * 5.5)) * 2;
    if (!hasGaze) dy = -2 - bounce;
    l.w = r.w = 36;
    l.h = r.h = 22;
    l.r = r.r = 9;
    l.happy = r.happy = 1;
  } else if (st === 'concerned' || st === 'sad' || st === 'worried') {
    if (!hasGaze) dy = 4;
    l.h = r.h = 24;
    l.r = r.r = 7;
    l.slope = r.slope = 0.85;
  } else if (st === 'angry' || st === 'furious') {
    if (!hasGaze) dy = 2;
    l.w = r.w = 36;
    l.h = r.h = 24;
    l.r = r.r = 6;
    l.slope = r.slope = -0.95;
  } else if (st === 'scared') {
    if (!hasGaze) dx = Math.sin(t * 18) * 1.2;
    l.w = r.w = 28;
    l.h = r.h = 34;
    l.slope = r.slope = 0.25;
  } else if (st === 'curious' || st === 'suspicious') {
    if (!hasGaze) dx = 5;
    l.h = 22; l.r = 6; l.topLid = 0.15;
    r.h = 18; r.r = 5; r.topLid = 0.25;
  } else if (st === 'alert') {
    const p = Math.sin(t * 10) > 0 ? 4 : 0;
    l.w = r.w = 36 + p;
    l.h = r.h = 34 + p;
    l.r = r.r = 11;
  } else if (st === 'sleep' || st === 'sleepy' || st === 'bored') {
    if (!hasGaze) dy = 3;
    l.w = r.w = 36;
    l.h = 22; r.h = 20;
    l.r = r.r = 6;
    l.topLid = 0.55;
    r.topLid = 0.68;
  } else if (!hasGaze) {
    // Subtle organic idle breathing
    dy = Math.sin(t * 1.3) * 0.8;
  }

  l.cx = bxL + dx; l.cy = by + dy;
  r.cx = bxR + dx; r.cy = by + dy;
  return { l, r };
}

function lerp(a, b, s) {
  return a + (b - a) * s;
}

function lerpEye(cur, tgt, s) {
  cur.cx = lerp(cur.cx, tgt.cx, s);
  cur.cy = lerp(cur.cy, tgt.cy, s);
  cur.w = lerp(cur.w, tgt.w, s);
  cur.h = lerp(cur.h, tgt.h, s);
  cur.r = lerp(cur.r, tgt.r, s);
  cur.happy = lerp(cur.happy, tgt.happy, s);
  cur.topLid = lerp(cur.topLid, tgt.topLid, s);
  cur.slope = lerp(cur.slope, tgt.slope, s);
}

export default function OledMirror({ state = 'idle', gazeX = 0, gazeY = 0, blinkSeq = 0, winkSeq = 0 }) {
  const canvasRef = useRef(null);
  const propsRef = useRef({ state, gazeX, gazeY });
  propsRef.current = { state, gazeX, gazeY };
  const animRef = useRef({ blinkUntil: 0, winkRight: false, nextBlink: performance.now() + 2600 });

  useEffect(() => {
    if (blinkSeq > 0) {
      animRef.current.blinkUntil = performance.now() + 140;
      animRef.current.winkRight = false;
    }
  }, [blinkSeq]);

  useEffect(() => {
    if (winkSeq > 0) {
      animRef.current.blinkUntil = performance.now() + 180;
      animRef.current.winkRight = true;
    }
  }, [winkSeq]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(128, 64);
    const fb = new Uint8Array(128 * 64);

    const curL = { cx: 43, cy: 40, w: 34, h: 30, r: 8, happy: 0, topLid: 0, slope: 0 };
    const curR = { cx: 85, cy: 40, w: 34, h: 30, r: 8, happy: 0, topLid: 0, slope: 0 };

    const setPx = (x, y, on) => {
      if (x < 0 || x >= 128 || y < 16 || y >= 64) return;
      fb[y * 128 + x] = on ? 1 : 0;
    };

    const drawEye = (e, isRight) => {
      const w = Math.max(2, Math.round(e.w));
      const h = Math.max(2, Math.round(e.h));
      const x0 = Math.round(e.cx - w * 0.5);
      const y0 = Math.round(e.cy - h * 0.5);
      const rr = Math.max(0, Math.min(Math.round(e.r), Math.floor(w / 2), Math.floor(h / 2)));

      for (let py = 0; py < h; py++) {
        for (let px = 0; px < w; px++) {
          let inside = true;
          if (px < rr && py < rr) inside = (rr - 1 - px) ** 2 + (rr - 1 - py) ** 2 <= rr * rr;
          else if (px >= w - rr && py < rr) inside = (px - (w - rr)) ** 2 + (rr - 1 - py) ** 2 <= rr * rr;
          else if (px < rr && py >= h - rr) inside = (rr - 1 - px) ** 2 + (py - (h - rr)) ** 2 <= rr * rr;
          else if (px >= w - rr && py >= h - rr) inside = (px - (w - rr)) ** 2 + (py - (h - rr)) ** 2 <= rr * rr;
          if (inside) setPx(x0 + px, y0 + py, true);
        }
      }

      if (e.topLid > 0.02 || Math.abs(e.slope) > 0.02) {
        const denom = Math.max(1, w - 1);
        for (let px = 0; px < w; px++) {
          const u = isRight ? px / denom : 1 - px / denom;
          const sf = e.slope >= 0 ? e.slope * 0.58 * u : -e.slope * 0.58 * (1 - u);
          const cut = Math.min(h - 3, Math.round(h * (e.topLid + sf)));
          for (let py = 0; py < cut; py++) setPx(x0 + px, y0 + py, false);
        }
      }

      if (e.happy > 0.04) {
        const cutH = Math.round(h * 0.62 * e.happy);
        const hw = w * 0.5;
        for (let px = 0; px < w; px++) {
          const nx = (px - hw) / Math.max(1, hw);
          const colCut = Math.round(cutH * (1 - nx * nx));
          for (let py = h - colCut; py <= h; py++) setPx(x0 + px, y0 + py, false);
        }
      }
    };

    let rafId = 0;
    const render = (now) => {
      const { state: st, gazeX: gx, gazeY: gy } = propsRef.current;
      const a = animRef.current;
      if (now >= a.nextBlink && st !== 'sleep' && st !== 'sleepy') {
        a.blinkUntil = now + 130;
        a.winkRight = false;
        a.nextBlink = now + 2400 + Math.random() * 2800;
      }
      const blinking = now < a.blinkUntil;
      const { l, r } = getTargets(st, gx, gy, now * 0.001);
      const speed = blinking ? 0.55 : 0.24;
      if (blinking) {
        if (!a.winkRight) { l.h = 2; l.w += 4; l.happy = 0; l.topLid = 0; l.slope = 0; }
        r.h = 2; r.w += 4; r.happy = 0; r.topLid = 0; r.slope = 0;
      }

      lerpEye(curL, l, speed);
      lerpEye(curR, r, speed);

      fb.fill(0);
      if (blinking && !a.winkRight && curL.h < 6 && curR.h < 6) {
        const x0 = Math.round(curL.cx - curL.w * 0.5) - 2;
        const x1 = Math.round(curR.cx + curR.w * 0.5) + 2;
        const cy = Math.round((curL.cy + curR.cy) * 0.5);
        for (let px = x0; px <= x1; px++) {
          setPx(px, cy, true);
          setPx(px, cy + 1, true);
        }
      } else {
        drawEye(curL, false);
        drawEye(curR, true);
      }

      const d = img.data;
      for (let i = 0; i < 128 * 64; i++) {
        const on = fb[i] === 1;
        const p = i * 4;
        d[p] = on ? 40 : 2;
        d[p + 1] = on ? 195 : 10;
        d[p + 2] = on ? 255 : 16;
        d[p + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, []);

  return <canvas ref={canvasRef} width={128} height={64} className="oled-canvas" />;
}
