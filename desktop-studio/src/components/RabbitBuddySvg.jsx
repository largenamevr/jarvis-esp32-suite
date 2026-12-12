import React, { useEffect, useState } from 'react';

export default function RabbitBuddySvg({ state = 'idle', gazeX = 0, gazeY = 0, onPet }) {
  const [blinking, setBlinking] = useState(false);
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const id = setInterval(() => {
      if (state === 'sleep') return;
      setBlinking(true);
      setTimeout(() => setBlinking(false), 130);
    }, 3400);
    return () => clearInterval(id);
  }, [state]);

  useEffect(() => {
    let raf;
    const start = performance.now();
    const tick = (now) => {
      setPhase((now - start) * 0.001);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const isHappy = state === 'happy';
  const isListen = state === 'listening' || state === 'alert';
  const isSleep = state === 'sleep' || state === 'concerned';
  const isAngry = state === 'angry';
  const isSpeak = state === 'speaking';

  const bounce = isHappy
    ? -Math.abs(Math.sin(phase * 7.0)) * 9
    : isSpeak
      ? -Math.abs(Math.sin(phase * 10.0)) * 4.5
      : Math.sin(phase * 2.2) * 3;

  const gx = Math.max(-8, Math.min(8, gazeX * 0.45));
  const gy = Math.max(-4, Math.min(4, gazeY * 0.35));

  const earRotBack = isSleep ? 24 : isListen ? -14 : isHappy ? Math.sin(phase * 12) * 6 : 0;
  const earRotFront = isSleep ? 28 : isListen ? -12 : isHappy ? -Math.sin(phase * 12) * 6 : 0;

  return (
    <div
      onClick={onPet}
      title="Click to pet R1 Rabbit"
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        cursor: 'pointer',
        userSelect: 'none',
      }}
    >
      <svg width={186} height={152} viewBox="0 0 220 180">
        <g transform={`translate(${gx}, ${bounce + gy})`}>
          {/* Subtle monochrome ground shadow */}
          <ellipse cx={100} cy={164} rx={50} ry={8} fill="#ffffff" opacity={0.07} />

          {/* Back softly rounded origami ear */}
          <g transform={`rotate(${earRotBack} 112 80)`}>
            <path
              d="M 108 82 Q 112 52 126 36 Q 144 20 156 18 Q 154 38 144 58 Q 132 76 108 82 Z"
              fill="#e6e6e6"
              stroke="#080808"
              strokeWidth={4.5}
              strokeLinejoin="round"
            />
          </g>

          {/* Chubby softly rounded pillowy head (matching the ESP32 OLED silhouette!) */}
          <path
            d="
              M 44 106
              C 44 86, 62 72, 92 70
              C 122 68, 148 82, 150 104
              C 152 128, 138 148, 108 156
              C 80 162, 50 148, 45 128
              C 43 120, 44 113, 44 106 Z
            "
            fill="#f5f5f5"
            stroke="#080808"
            strokeWidth={3.5}
            strokeLinejoin="round"
          />

          {/* Front softly rounded origami ear (overlaps head with crisp dark outline gap) */}
          <g transform={`rotate(${earRotFront} 132 94)`}>
            <path
              d="M 130 96 Q 136 64 152 46 Q 170 30 184 28 Q 180 50 168 72 Q 154 90 130 96 Z"
              fill="#ffffff"
              stroke="#080808"
              strokeWidth={5}
              strokeLinejoin="round"
            />
          </g>

          {/* Minimal front-left face (exact ESP32 placement: left eye, 'x' nose, right eye) */}
          {blinking || isSleep ? (
            <>
              <line x1={48} y1={122} x2={57} y2={125} stroke="#080808" strokeWidth={3.5} strokeLinecap="round" />
              <line x1={77} y1={134} x2={86} y2={136} stroke="#080808" strokeWidth={3.5} strokeLinecap="round" />
            </>
          ) : isHappy ? (
            <>
              <path d="M 48 124 L 53 118 L 58 125" stroke="#080808" strokeWidth={3.2} strokeLinecap="round" fill="none" />
              <path d="M 77 135 L 82 129 L 87 136" stroke="#080808" strokeWidth={3.2} strokeLinecap="round" fill="none" />
            </>
          ) : (
            <>
              <circle cx={52} cy={123} r={isListen ? 4.8 : 3.8} fill="#080808" />
              <circle cx={82} cy={135} r={isListen ? 4.8 : 3.8} fill="#080808" />
              {isAngry && (
                <>
                  <line x1={47} y1={114} x2={58} y2={119} stroke="#080808" strokeWidth={3} strokeLinecap="round" />
                  <line x1={88} y1={130} x2={77} y2={128} stroke="#080808" strokeWidth={3} strokeLinecap="round" />
                </>
              )}
            </>
          )}

          {/* Cute tiny 'x' nose/mouth (animates to 'o' when speaking) */}
          {isSpeak && Math.floor(phase * 9) % 2 === 0 ? (
            <circle cx={67} cy={131} r={4.2} fill="#080808" />
          ) : (
            <>
              <line x1={63} y1={127} x2={70} y2={135} stroke="#080808" strokeWidth={2.8} strokeLinecap="round" />
              <line x1={70} y1={128} x2={63} y2={134} stroke="#080808" strokeWidth={2.8} strokeLinecap="round" />
            </>
          )}
        </g>
      </svg>
    </div>
  );
}
