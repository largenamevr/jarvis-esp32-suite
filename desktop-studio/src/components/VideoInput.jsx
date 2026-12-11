import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Camera, Monitor, VideoOff } from 'lucide-react';

const VideoInput = React.forwardRef(function VideoInput({ onSnap }, ref) {
  const [mode, setMode] = useState('off'); // off | webcam | screen
  const [error, setError] = useState('');
  const videoRef = useRef(null);
  const streamRef = useRef(null);

  const stopStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  useEffect(() => {
    return () => stopStream();
  }, []);

  async function startMode(nextMode) {
    setError('');
    stopStream();
    if (nextMode === 'off') {
      setMode('off');
      return;
    }
    try {
      const stream =
        nextMode === 'webcam'
          ? await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 360 } })
          : await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      streamRef.current = stream;
      setMode(nextMode);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      });
    } catch (e) {
      setError(e.message || 'Video permission denied');
      setMode('off');
    }
  }

  function captureFrame() {
    const v = videoRef.current;
    if (mode === 'off' || !v || !v.videoWidth || !v.videoHeight) return null;
    const canvas = document.createElement('canvas');
    const maxW = 640;
    const scale = Math.min(1, maxW / v.videoWidth);
    canvas.width = Math.round(v.videoWidth * scale);
    canvas.height = Math.round(v.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
    return dataUrl.split(',')[1] || null;
  }

  useImperativeHandle(ref, () => ({
    captureFrame,
    isActive: () => mode !== 'off',
    mode,
  }));

  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div className="row">
        <button className={mode === 'webcam' ? 'active' : ''} onClick={() => startMode(mode === 'webcam' ? 'off' : 'webcam')}>
          <Camera size={13} /> Webcam
        </button>
        <button className={mode === 'screen' ? 'active' : ''} onClick={() => startMode(mode === 'screen' ? 'off' : 'screen')}>
          <Monitor size={13} /> Screen
        </button>
        {mode !== 'off' && (
          <button onClick={() => startMode('off')} title="Turn off video">
            <VideoOff size={13} />
          </button>
        )}
      </div>

      {mode !== 'off' && (
        <>
          <video ref={videoRef} autoPlay muted playsInline className="video-preview" />
          <button
            className="primary"
            onClick={() => {
              const frame = captureFrame();
              if (frame && onSnap) onSnap(frame);
            }}
          >
            Snap &amp; Ask Jarvis
          </button>
        </>
      )}

      {error && <div style={{ fontSize: '0.7rem', color: 'var(--danger)' }}>{error}</div>}
    </div>
  );
});

export default VideoInput;
