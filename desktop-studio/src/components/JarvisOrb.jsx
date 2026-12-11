import React, { useEffect, useRef } from 'react';

const PALETTE = {
  idle: [120, 255, 226],
  listening: [80, 220, 255],
  thinking: [255, 209, 102],
  speaking: [130, 255, 210],
  tool: [90, 180, 255],
  happy: [110, 255, 180],
  concerned: [255, 175, 110],
  alert: [255, 120, 110],
  sleep: [70, 130, 140],
};

export default function JarvisOrb({ state = 'idle', gazeX = 0, gazeY = 0 }) {
  const canvasRef = useRef(null);
  const propsRef = useRef({ state, gazeX, gazeY });
  propsRef.current = { state, gazeX, gazeY };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    let rafId = 0;

    const draw = (ts) => {
      const { state: st, gazeX: gx, gazeY: gy } = propsRef.current;
      const t = ts * 0.001;
      const w = canvas.width;
      const h = canvas.height;
      const cx = w / 2;
      const cy = h / 2;
      const [r, g, b] = PALETTE[st] || PALETTE.idle;
      const spd =
        st === 'thinking' ? 2.6 : st === 'speaking' ? 3.4 : st === 'alert' ? 4.5 : st === 'sleep' ? 0.4 : 1.1;

      ctx.clearRect(0, 0, w, h);

      const pulse = 1 + Math.sin(t * spd * 2.2) * 0.055;
      const aura = ctx.createRadialGradient(cx, cy, 14, cx, cy, 86 * pulse);
      aura.addColorStop(0, `rgba(${r},${g},${b},0.42)`);
      aura.addColorStop(0.55, `rgba(${r},${g},${b},0.12)`);
      aura.addColorStop(1, 'rgba(5,18,20,0)');
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(cx, cy, 90, 0, Math.PI * 2);
      ctx.fill();

      for (let k = 0; k < 3; k++) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(t * (k % 2 ? -0.6 : 0.85) * spd + k * 1.2);
        ctx.strokeStyle = `rgba(${r},${g},${b},${0.25 + k * 0.18})`;
        ctx.lineWidth = k === 1 ? 2 : 1.2;
        ctx.setLineDash(k === 0 ? [14, 8, 4, 8] : k === 1 ? [28, 12] : [5, 7]);
        ctx.beginPath();
        ctx.arc(0, 0, 44 + k * 14, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      const ox = cx + gx * 1.1;
      const oy = cy + gy * 1.6;
      const core = ctx.createRadialGradient(ox - 8, oy - 8, 5, cx, cy, 42 * pulse);
      core.addColorStop(0, 'rgba(240,255,252,0.95)');
      core.addColorStop(0.38, `rgba(${r},${g},${b},0.88)`);
      core.addColorStop(0.85, `rgba(${r},${g},${b},0.22)`);
      core.addColorStop(1, `rgba(${r},${g},${b},0)`);
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.arc(cx, cy, 44 * pulse, 0, Math.PI * 2);
      ctx.fill();

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, []);

  return <canvas ref={canvasRef} width={190} height={190} style={{ width: 190, height: 190, display: 'block' }} />;
}
