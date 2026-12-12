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
      <svg width={180} height={148} viewBox="0 0 220 180">
        <g transform={`translate(${gx}, ${bounce + gy})`}>
          {/* Subtle monochrome ground shadow */}
          <ellipse cx={104} cy={164} rx={52} ry={9} fill="#ffffff" opacity={0.08} />

          {/* Back angled origami diamond ear */}
          <g transform={`rotate(${earRotBack} 114 78)`}>
            <polygon
              points="108,82 118,44 156,18 144,58"
              fill="#d4d4d4"
              stroke="#080808"
              strokeWidth={4}
              strokeLinejoin="round"
            />
          </g>

          {/* 3D Isometric Origami Cube Head (pure monochrome 3-facet shading) */}
          <polygon
            points="46,96 98,66 150,94 98,122"
            fill="#ffffff"
            stroke="#080808"
            strokeWidth={3}
            strokeLinejoin="round"
          />
          <polygon
            points="46,96 98,122 98,158 46,132"
            fill="#d4d4d4"
            stroke="#080808"
            strokeWidth={3}
            strokeLinejoin="round"
          />
          <polygon
            points="98,122 150,94 150,130 98,158"
            fill="#9a9a9a"
            stroke="#080808"
            strokeWidth={3}
            strokeLinejoin="round"
          />

          {/* Front angled origami diamond ear */}
          <g transform={`rotate(${earRotFront} 134 94)`}>
            <polygon
              points="132,96 146,56 188,30 172,74"
              fill="#ffffff"
              stroke="#080808"
              strokeWidth={4}
              strokeLinejoin="round"
            />
          </g>

          {/* Minimal front-left isometric face */}
          {blinking || isSleep ? (
            <>
              <line x1={55} y1={116} x2={64} y2={120} stroke="#080808" strokeWidth={3.5} strokeLinecap="round" />
              <line x1={80} y1={129} x2={89} y2={133} stroke="#080808" strokeWidth={3.5} strokeLinecap="round" />
            </>
          ) : isHappy ? (
            <>
              <path d="M55 119 L60 113 L65 121" stroke="#080808" strokeWidth={3.2} strokeLinecap="round" fill="none" />
              <path d="M80 132 L85 126 L90 134" stroke="#080808" strokeWidth={3.2} strokeLinecap="round" fill="none" />
            </>
          ) : (
            <>
              <circle cx={59} cy={117} r={isListen ? 4.8 : 3.8} fill="#080808" />
              <circle cx={85} cy={130} r={isListen ? 4.8 : 3.8} fill="#080808" />
              {isAngry && (
                <>
                  <line x1={54} y1={109} x2={65} y2={114} stroke="#080808" strokeWidth={3} strokeLinecap="round" />
                  <line x1={91} y1={126} x2={80} y2={124} stroke="#080808" strokeWidth={3} strokeLinecap="round" />
                </>
              )}
            </>
          )}

          {/* Tiny 'x' nose/mouth (animates to 'o' when speaking) */}
          {isSpeak && Math.floor(phase * 9) % 2 === 0 ? (
            <circle cx={72} cy={126} r={4.2} fill="#080808" />
          ) : (
            <>
              <line x1={68} y1={122} x2={75} y2={130} stroke="#080808" strokeWidth={2.8} strokeLinecap="round" />
              <line x1={75} y1={123} x2={68} y2={129} stroke="#080808" strokeWidth={2.8} strokeLinecap="round" />
            </>
          )}
        </g>
      </svg>
    </div>
  );
}
