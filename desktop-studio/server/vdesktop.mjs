/**
 * Jarvis Virtual Desktop Manager (Xvfb :99 + XTest input + ffmpeg x11grab)
 * Gives Jarvis its own 1280x720 sandboxed desktop inside Studio without touching your real screen.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const X11_CTRL = path.join(HERE, 'vdesktop_x11.py');
const DISPLAY = process.env.VDESKTOP_DISPLAY || ':99';
export const VDESKTOP_WIDTH = 1280;
export const VDESKTOP_HEIGHT = 720;

let xvfbProc = null;
let x11Proc = null;
let x11Ready = false;
let x11Buf = '';
let x11Seq = 0;
const x11Pending = new Map();
const launchedApps = new Set();

let frameCache = null;
let frameAt = 0;
let frameInFlight = null;

export function getStatus() {
  return {
    supported: process.platform === 'linux',
    running: Boolean(xvfbProc && !xvfbProc.killed),
    display: DISPLAY,
    width: VDESKTOP_WIDTH,
    height: VDESKTOP_HEIGHT,
    inputReady: x11Ready,
    appsCount: launchedApps.size,
  };
}

function startX11Controller() {
  if (x11Proc && !x11Proc.killed) return;
  x11Ready = false;
  x11Buf = '';
  x11Proc = spawn('python3', [X11_CTRL], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, VDESKTOP_DISPLAY: DISPLAY },
  });
  x11Proc.stdout.on('data', (chunk) => {
    x11Buf += chunk.toString('utf8');
    let nl;
    while ((nl = x11Buf.indexOf('\n')) !== -1) {
      const line = x11Buf.slice(0, nl).trim();
      x11Buf = x11Buf.slice(nl + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.ready !== undefined) {
          x11Ready = Boolean(msg.ready);
          continue;
        }
        const cb = x11Pending.get(msg.id);
        if (cb) {
          x11Pending.delete(msg.id);
          cb(msg);
        }
      } catch {}
    }
  });
  x11Proc.on('exit', () => {
    x11Ready = false;
    x11Proc = null;
    for (const [, cb] of x11Pending) cb({ ok: false, error: 'X11 controller exited' });
    x11Pending.clear();
  });
}

export async function startVirtualDesktop() {
  if (process.platform !== 'linux') {
    return { ok: false, error: 'Virtual Desktop Xvfb currently requires Linux' };
  }
  if (!xvfbProc || xvfbProc.killed) {
    xvfbProc = spawn('Xvfb', [DISPLAY, '-screen', '0', `${VDESKTOP_WIDTH}x${VDESKTOP_HEIGHT}x24`, '-ac', '-nolisten', 'tcp'], {
      stdio: 'ignore',
    });
    xvfbProc.on('exit', () => {
      xvfbProc = null;
      x11Ready = false;
    });
    await new Promise((r) => setTimeout(r, 450));
  }
  startX11Controller();
  const t0 = Date.now();
  while (!x11Ready && Date.now() - t0 < 4000) {
    await new Promise((r) => setTimeout(r, 100));
  }
  return { ok: true, ...getStatus() };
}

export async function stopVirtualDesktop() {
  for (const p of launchedApps) {
    try { p.kill('SIGTERM'); } catch {}
  }
  launchedApps.clear();
  if (x11Proc) { try { x11Proc.kill('SIGTERM'); } catch {} x11Proc = null; }
  if (xvfbProc) { try { xvfbProc.kill('SIGTERM'); } catch {} xvfbProc = null; }
  x11Ready = false;
  frameCache = null;
  return { ok: true, ...getStatus() };
}

export async function sendAction(action) {
  if (!xvfbProc || xvfbProc.killed) {
    const st = await startVirtualDesktop();
    if (!st.ok) return st;
  }
  if (!x11Proc || !x11Ready) return { ok: false, error: 'Virtual desktop input controller not ready' };
  const id = ++x11Seq;
  frameAt = 0; // Invalidate frame cache immediately after action
  return await new Promise((resolve) => {
    const timer = setTimeout(() => {
      x11Pending.delete(id);
      resolve({ ok: false, error: 'Virtual desktop action timed out' });
    }, 5000);
    x11Pending.set(id, (msg) => {
      clearTimeout(timer);
      resolve(msg);
    });
    x11Proc.stdin.write(`${JSON.stringify({ id, ...action })}\n`);
  });
}

export async function launchApp(app, arg = '') {
  if (!xvfbProc || xvfbProc.killed) {
    const st = await startVirtualDesktop();
    if (!st.ok) return st;
  }
  const env = {
    ...process.env,
    DISPLAY,
    QT_QPA_PLATFORM: 'xcb',
    GDK_BACKEND: 'x11',
    MOZ_ENABLE_WAYLAND: '0',
    WAYLAND_DISPLAY: '',
  };
  let child;
  const kind = String(app || 'browser').toLowerCase();
  if (kind === 'browser' || kind === 'firefox') {
    const profileDir = path.join(os.homedir(), 'Jarvis', 'vdesktop-firefox');
    await fs.mkdir(profileDir, { recursive: true });
    const url = arg && /^https?:\/\//i.test(arg) ? arg : (arg ? `https://${arg}` : 'http://127.0.0.1:4242/orb');
    child = spawn('firefox', ['--no-remote', '--profile', profileDir, '--width', String(VDESKTOP_WIDTH), '--height', String(VDESKTOP_HEIGHT), url], {
      env,
      stdio: 'ignore',
    });
  } else if (kind === 'terminal' || kind === 'konsole') {
    child = spawn('konsole', ['--geometry', '1000x620+60+40'], { env, stdio: 'ignore' });
  } else {
    child = spawn('bash', ['-lc', arg ? `${app} ${arg}` : String(app)], { env, stdio: 'ignore' });
  }
  launchedApps.add(child);
  child.on('exit', () => launchedApps.delete(child));
  frameAt = 0;
  return { ok: true, launched: kind, arg, pid: child.pid };
}

export async function captureFrameJpeg() {
  if (!xvfbProc || xvfbProc.killed) return null;
  const now = Date.now();
  if (frameCache && now - frameAt < 120) return frameCache;
  if (frameInFlight) return frameInFlight;

  frameInFlight = new Promise((resolve) => {
    const ff = spawn(
      'ffmpeg',
      [
        '-loglevel', 'error',
        '-f', 'x11grab',
        '-video_size', `${VDESKTOP_WIDTH}x${VDESKTOP_HEIGHT}`,
        '-i', DISPLAY,
        '-frames:v', '1',
        '-q:v', '7',
        '-f', 'image2pipe',
        '-vcodec', 'mjpeg',
        '-',
      ],
      { stdio: ['ignore', 'pipe', 'ignore'] }
    );
    const chunks = [];
    ff.stdout.on('data', (c) => chunks.push(c));
    ff.on('error', () => resolve(frameCache));
    ff.on('close', (code) => {
      if (code === 0 && chunks.length) {
        frameCache = Buffer.concat(chunks);
        frameAt = Date.now();
      }
      resolve(frameCache);
    });
  }).finally(() => {
    frameInFlight = null;
  });
  return frameInFlight;
}
