import React, { useRef, useState } from 'react';

export default function GazePad({ onGaze }) {
  const padRef = useRef(null);
  const lastSentRef = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [dot, setDot] = useState({ x: 50, y: 50, dx: 0, dy: 0 });

  const update = (ev, force = false) => {
    const rect = padRef.current.getBoundingClientRect();
    const nx = Math.max(-1, Math.min(1, ((ev.clientX - rect.left) / rect.width) * 2 - 1));
    const ny = Math.max(-1, Math.min(1, ((ev.clientY - rect.top) / rect.height) * 2 - 1));
    const dx = Math.round(nx * 14);
    const dy = Math.round(ny * 5);
    setDot({ x: (nx + 1) * 50, y: (ny + 1) * 50, dx, dy });

    const now = Date.now();
    if (force || now - lastSentRef.current > 90) {
      lastSentRef.current = now;
      onGaze(dx, dy);
    }
  };

  return (
    <div>
      <div
        ref={padRef}
        className="gaze-pad"
        onPointerDown={(e) => {
          setDragging(true);
          e.currentTarget.setPointerCapture(e.pointerId);
          update(e, true);
        }}
        onPointerMove={(e) => {
          if (dragging) update(e);
        }}
        onPointerUp={() => setDragging(false)}
      >
        <div className="gaze-dot" style={{ left: `${dot.x}%`, top: `${dot.y}%` }} />
      </div>
      <div className="row" style={{ marginTop: 6 }}>
        <button
          onClick={() => {
            setDot({ x: 50, y: 50, dx: 0, dy: 0 });
            onGaze(0, 0);
          }}
        >
          Center ({dot.dx}, {dot.dy})
        </button>
      </div>
    </div>
  );
}
