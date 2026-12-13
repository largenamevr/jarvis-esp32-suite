import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { COLORS } from '../theme';
import {
  esp32FetchFb,
  usbGetFrameSeq,
  usbGetStatus,
  usbReadLatestFb,
  usbSetStream,
} from '../services/jarvisApi';

const THEMES = [
  { id: 'orange', label: 'R1 ORANGE', r: 255, g: 88, b: 16, hex: '#FF5810' },
  { id: 'cyan', label: 'OLED CYAN', r: 40, g: 195, b: 255, hex: '#28C3FF' },
  { id: 'mint', label: 'MINT', r: 16, g: 217, b: 163, hex: '#10D9A3' },
  { id: 'white', label: 'PURE WHITE', r: 255, g: 255, b: 255, hex: '#FFFFFF' },
];

export default function OledMirror({ esp32Url, accentColor = COLORS.orange, phosphor = '' }) {
  const canvasRef = useRef(null);
  const [themeIdx, setThemeIdx] = useState(0);
  const [transport, setTransport] = useState('connecting');
  const [hasFrame, setHasFrame] = useState(false);
  const [fps, setFps] = useState(0);

  useEffect(() => {
    if (!phosphor) return;
    const idx = THEMES.findIndex((t) => t.id === phosphor);
    if (idx >= 0) setThemeIdx(idx);
  }, [phosphor]);

  const theme = THEMES[themeIdx];

  useEffect(() => {
    let alive = true;
    let timer = null;
    let rafId = null;
    let lastSeq = -1;
    let streamEnabled = false;
    let frameCount = 0;
    let fpsStart = performance.now();

    const blit = (fb) => {
      if (!fb || !canvasRef.current) return;
      const ctx = canvasRef.current.getContext('2d');
      if (!ctx) return;
      const img = ctx.createImageData(128, 64);
      const d = img.data;
      const tr = theme.r;
      const tg = theme.g;
      const tb = theme.b;
      for (let y = 0; y < 64; y++) {
        const page = y >> 3;
        const bit = 1 << (y & 7);
        const rowBase = y * 128;
        const pageBase = page * 128;
        for (let x = 0; x < 128; x++) {
          const on = (fb[x + pageBase] & bit) !== 0;
          const idx = (rowBase + x) * 4;
          d[idx] = on ? tr : 4;
          d[idx + 1] = on ? tg : 4;
          d[idx + 2] = on ? tb : 6;
          d[idx + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
      setHasFrame(true);
      frameCount++;
      const now = performance.now();
      if (now - fpsStart >= 1000) {
        setFps(Math.round((frameCount * 1000) / (now - fpsStart)));
        frameCount = 0;
        fpsStart = now;
      }
    };

    // High-speed 60 FPS VSync loop when USB OTG binary stream is active
    const rafLoop = () => {
      if (!alive) return;
      const ust = usbGetStatus();
      if (ust.connected) {
        if (!streamEnabled) {
          streamEnabled = true;
          usbSetStream(true);
          setTransport('usb');
        }
        const seq = usbGetFrameSeq();
        if (seq !== lastSeq && seq > 0) {
          lastSeq = seq;
          const fb = usbReadLatestFb();
          if (fb) blit(fb);
        }
        rafId = requestAnimationFrame(rafLoop);
      } else {
        streamEnabled = false;
        tickFallback();
      }
    };

    // Bluetooth SPP / Wi-Fi fallback polling loop
    const tickFallback = async () => {
      if (!alive) return;
      if (usbGetStatus().connected) {
        rafId = requestAnimationFrame(rafLoop);
        return;
      }
      const { fb, transport: tr } = await esp32FetchFb(esp32Url);
      if (!alive) return;
      setTransport(tr);
      if (fb) blit(fb);
      timer = setTimeout(tickFallback, tr === 'bluetooth' ? 110 : tr === 'wifi' ? 120 : 900);
    };

    if (usbGetStatus().connected) {
      rafId = requestAnimationFrame(rafLoop);
    } else {
      tickFallback();
    }

    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      if (rafId) cancelAnimationFrame(rafId);
      if (streamEnabled) usbSetStream(false);
    };
  }, [esp32Url, theme.r, theme.g, theme.b]);

  return (
    <View style={styles.wrap}>
      <Pressable
        onPress={() => setThemeIdx((i) => (i + 1) % THEMES.length)}
        style={[styles.bezel, { borderColor: hasFrame ? theme.hex : COLORS.border }]}
      >
        <canvas
          ref={canvasRef}
          width={128}
          height={64}
          style={{
            width: '100%',
            height: 'auto',
            aspectRatio: '2 / 1',
            display: 'block',
            borderRadius: 18,
            background: '#040406',
            imageRendering: 'pixelated',
          }}
        />
        {!hasFrame && (
          <View style={styles.overlay}>
            <Text style={styles.overlayTitle}>WAITING FOR ESP32 OLED</Text>
            <Text style={styles.overlaySub}>Connect USB OTG, Bluetooth, or Wi-Fi</Text>
          </View>
        )}
      </Pressable>

      <View style={styles.metaRow}>
        <View style={styles.pill}>
          <View
            style={[
              styles.dot,
              {
                backgroundColor:
                  transport === 'usb'
                    ? COLORS.amber
                    : transport === 'bluetooth'
                    ? COLORS.green
                    : transport === 'wifi'
                    ? COLORS.cyan
                    : COLORS.muted,
              },
            ]}
          />
          <Text style={styles.pillText}>
            {transport === 'usb'
              ? `USB ${fps > 0 ? `${fps} FPS` : '60 FPS'}`
              : transport === 'bluetooth'
              ? 'LIVE BT MIRROR'
              : transport === 'wifi'
              ? 'LIVE WIFI MIRROR'
              : 'OFFLINE'}
          </Text>
        </View>

        <Pressable
          onPress={() => setThemeIdx((i) => (i + 1) % THEMES.length)}
          style={[styles.pill, { borderColor: theme.hex }]}
        >
          <Text style={[styles.pillText, { color: theme.hex }]}>{theme.label}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    width: '100%',
  },
  bezel: {
    width: '100%',
    backgroundColor: '#040406',
    borderRadius: 24,
    borderWidth: 2,
    padding: 8,
    overflow: 'hidden',
    position: 'relative',
  },
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 12,
  },
  overlayTitle: {
    color: COLORS.text,
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 1.2,
  },
  overlaySub: {
    color: COLORS.muted,
    fontSize: 10,
    marginTop: 4,
  },
  metaRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#17171E',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderWidth: 1,
    borderColor: '#24242E',
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 999,
  },
  pillText: {
    color: COLORS.muted,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
  },
});
