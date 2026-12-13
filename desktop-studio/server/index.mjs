import http from 'node:http';
import fs from 'node:fs/promises';
import { createReadStream, existsSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exec, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import * as mem from './memory.mjs';
import * as vdesktop from './vdesktop.mjs';
import { OFFLINE_ORB_HTML } from './orb_ui.mjs';

let activeSession = null;
let netOnline = true;
let hotspotActive = false;

function getLocalUrls() {
  const urls = [`http://${os.hostname()}.local:${activePort}`];
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const iface of list || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        urls.push(`http://${iface.address}:${activePort}`);
      }
    }
  }
  return [...new Set(urls)];
}

async function checkInternetAndBroadcast() {
  try {
    await fetch('https://generativelanguage.googleapis.com/', { method: 'HEAD', signal: AbortSignal.timeout(2500) });
    netOnline = true;
  } catch {
    netOnline = false;
  }
  try {
    const { stdout } = await execAsync('nmcli -t -f NAME,TYPE,DEVICE con show --active 2>/dev/null || true', { timeout: 2000 });
    hotspotActive = /Jarvis-Offline|Hotspot/i.test(stdout);
  } catch {
    hotspotActive = false;
  }
}

async function toggleOfflineHotspot(enable, ssid = 'Jarvis-Offline', password = 'jarvis1234') {
  try {
    if (process.platform === 'linux') {
      if (enable) {
        await execAsync(
          `nmcli dev wifi hotspot ifname wlp2s0 con-name "Jarvis-Offline" ssid "${ssid.replace(/"/g, '')}" password "${password.replace(/"/g, '')}"`,
          { timeout: 15000 }
        );
        hotspotActive = true;
        return { ok: true, hotspotActive: true, ssid, url: `http://10.42.0.1:${PORT}/orb`, msg: `Hotspot "${ssid}" active! Connect and open http://10.42.0.1:${PORT}/orb or http://${os.hostname()}.local:${PORT}/orb` };
      }
      await execAsync('nmcli con down "Jarvis-Offline" 2>/dev/null || nmcli con down Hotspot 2>/dev/null || true', { timeout: 8000 });
      hotspotActive = false;
      return { ok: true, hotspotActive: false, msg: 'Offline hotspot stopped.' };
    }
    if (process.platform === 'win32') {
      if (enable) {
        await execAsync(`netsh wlan set hostednetwork mode=allow ssid="${ssid.replace(/"/g, '')}" key="${password.replace(/"/g, '')}" && netsh wlan start hostednetwork`, { timeout: 15000 });
        hotspotActive = true;
        return { ok: true, hotspotActive: true, ssid, msg: `Windows hostednetwork "${ssid}" started! Open http://${os.hostname()}.local:${PORT}/orb` };
      }
      await execAsync('netsh wlan stop hostednetwork', { timeout: 8000 });
      hotspotActive = false;
      return { ok: true, hotspotActive: false, msg: 'Windows hotspot stopped.' };
    }
    return { ok: true, hotspotActive: false, msg: `On macOS, enable System Settings > General > Sharing > Internet Sharing, then open http://${os.hostname()}.local:${PORT}/orb` };
  } catch (err) {
    return { ok: false, error: err.stderr?.trim() || err.message };
  }
}

const execAsync = promisify(exec);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
function getConfigPath() {
  if (process.env.JARVIS_CONFIG_DIR) {
    return path.join(process.env.JARVIS_CONFIG_DIR, 'config.json');
  }
  if (ROOT.includes('.asar')) {
    const base = process.platform === 'win32'
      ? (process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'))
      : process.platform === 'darwin'
        ? path.join(os.homedir(), 'Library', 'Application Support')
        : (process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'));
    return path.join(base, 'Jarvis-ESP32-Studio', 'config.json');
  }
  return path.join(ROOT, 'config.json');
}
const DIST_DIR = path.join(ROOT, 'dist');
const HID_SCRIPT = path.join(HERE, 'uinput_hid.py');
const PORT = Number(process.env.PORT || 4242);
let activePort = PORT;
const HOST = process.env.HOST || '0.0.0.0';
const LOCAL_LLAMA_URL = process.env.LOCAL_LLAMA_URL || 'http://127.0.0.1:8085/v1/chat/completions';

async function askLocalLlama(userMessage) {
  const memoryBlock = mem.buildMemoryPromptBlock(userMessage);
  const sys =
    'You are Jarvis, an offline local AI running on Aiden’s laptop via llama.cpp and connected to an ESP32 with blue Anki Cozmo OLED eyes. ' +
    'Keep replies concise (1-3 sentences), helpful, and friendly.' +
    (memoryBlock ? `\n\n${memoryBlock}` : '');
  const res = await fetch(LOCAL_LLAMA_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'local-llama',
      messages: [
        { role: 'system', content: sys },
        { role: 'user', content: String(userMessage || '') },
      ],
      max_tokens: 220,
      temperature: 0.7,
    }),
    signal: AbortSignal.timeout(35000),
  });
  if (!res.ok) throw new Error(`llama.cpp HTTP ${res.status}`);
  const data = await res.json();
  return String(data?.choices?.[0]?.message?.content || '(Empty local reply)').trim();
}

// Persistent /dev/uinput virtual keyboard & mouse worker
let hidProc = null;
let hidReady = false;
let hidQueue = [];
let hidBuf = '';

function ensureHidWorker() {
  if (process.platform !== 'linux') return; // uinput HID is Linux-only; safe no-op on macOS/Windows
  if (hidProc && !hidProc.killed) return;
  hidReady = false;
  hidBuf = '';
  hidProc = spawn('python3', [HID_SCRIPT], { stdio: ['pipe', 'pipe', 'pipe'] });
  hidProc.stdout.on('data', (chunk) => {
    hidBuf += chunk.toString('utf8');
    let nl;
    while ((nl = hidBuf.indexOf('\n')) !== -1) {
      const line = hidBuf.slice(0, nl).trim();
      hidBuf = hidBuf.slice(nl + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (typeof msg.ready === 'boolean') {
          hidReady = msg.ready;
          if (!hidReady) console.error('uinput HID unavailable:', msg.error);
          continue;
        }
        const pending = hidQueue.shift();
        if (pending) pending.resolve(msg);
      } catch {
        // ignore parse errors
      }
    }
  });
  hidProc.on('exit', () => {
    hidReady = false;
    hidProc = null;
    while (hidQueue.length) hidQueue.shift().resolve({ ok: false, error: 'HID worker exited' });
  });
}

function sendHidCommand(cmdObj) {
  ensureHidWorker();
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ ok: false, error: 'HID command timeout' }), 4000);
    hidQueue.push({
      resolve: (res) => {
        clearTimeout(timer);
        resolve(res);
      },
    });
    try {
      hidProc.stdin.write(JSON.stringify(cmdObj) + '\n');
    } catch (err) {
      clearTimeout(timer);
      hidQueue.pop();
      resolve({ ok: false, error: err.message });
    }
  });
}

const DEFAULT_CONFIG = {
  esp32Url: 'auto', // "auto" or "/dev/ttyUSB0" for USB serial, or "http://..." for Wi-Fi
  backend: 'gemini',
  apiUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
  model: 'gemini-3.5-flash-lite',
  apiKey: '',
  computerControl: true,
  ttsEnabled: true,
  wakeword: 'hey rabbit',
  fishApiKey: process.env.FISH_API_KEY || '',
  fishModel: 's2.1-pro-free',
  fishVoiceId: '2680da81de8348a68e1f4dbaa79272f1',
};

let config = { ...DEFAULT_CONFIG };
let history = [];
const MAX_HISTORY = 16;

async function lookupFishKeyFromKeyring() {
  if (process.platform !== 'linux') return '';
  try {
    const { stdout } = await execAsync(
      'secret-tool lookup service com.erictech.jarvis account fish-audio',
      { timeout: 3000 }
    );
    return stdout.trim();
  } catch {
    return '';
  }
}

async function loadConfig() {
  const cfgPath = getConfigPath();
  try {
    if (existsSync(cfgPath)) {
      const raw = JSON.parse(await fs.readFile(cfgPath, 'utf8'));
      config = { ...DEFAULT_CONFIG, ...raw };
    }
  } catch (err) {
    console.error('Failed to load config.json:', err.message);
  }
  if (!config.fishApiKey) {
    const keyringKey = await lookupFishKeyFromKeyring();
    if (keyringKey) {
      config.fishApiKey = keyringKey;
      console.log('Loaded Fish Audio API key from system keyring.');
    }
  }
}

async function saveConfig() {
  const cfgPath = getConfigPath();
  const toSave = { ...config };
  await fs.mkdir(path.dirname(cfgPath), { recursive: true });
  await fs.writeFile(cfgPath, JSON.stringify(toSave, null, 2), 'utf8');
}

function normalizeUrl(url) {
  let s = String(url || '').trim().replace(/\/+$/, '');
  if (!s || s.toLowerCase() === 'auto') return 'auto';
  if (s.startsWith('/dev/') || /^COM\d+$/i.test(s)) return s;
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  return s;
}

// ---------- USB Serial ESP32 Bridge ----------
let usbPortPath = null;
let usbFd = null;
let usbReader = null;
let usbConnected = false;
let usbState = 'idle';
let usbRxBuf = '';
let usbLastPong = 0;
let usbFbWaiter = null;
let usbLatestFb = null;
let usbLatestFbAt = 0;

function decodeRleHexFb(hexStr) {
  const out = Buffer.alloc(1024, 0);
  const s = String(hexStr || '').trim();
  let o = 0;
  for (let i = 0; i + 3 < s.length && o < 1024; i += 4) {
    const run = parseInt(s.slice(i, i + 2), 16);
    const val = parseInt(s.slice(i + 2, i + 4), 16);
    if (!Number.isFinite(run) || !Number.isFinite(val)) break;
    const end = Math.min(1024, o + run);
    out.fill(val, o, end);
    o = end;
  }
  return o > 0 ? out : null;
}

async function fetchUsbFramebuffer() {
  const ok = await ensureUsbSerial();
  if (!ok || !usbFd) return null;
  if (usbLatestFb && Date.now() - usbLatestFbAt < 1200) {
    return usbLatestFb;
  }
  return await new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (usbFbWaiter) usbFbWaiter = null;
      resolve(usbLatestFb || null);
    }, 180);
    usbFbWaiter = (buf) => {
      clearTimeout(timer);
      usbFbWaiter = null;
      resolve(buf);
    };
    usbFd.write('J:FB64\n').catch(() => {
      clearTimeout(timer);
      usbFbWaiter = null;
      resolve(null);
    });
  });
}

async function detectUsbPort() {
  if (config.esp32Url && (config.esp32Url.startsWith('/dev/') || /^COM\d+$/i.test(config.esp32Url))) {
    if (process.platform === 'win32') return config.esp32Url.toUpperCase();
    return existsSync(config.esp32Url) ? config.esp32Url : null;
  }
  try {
    if (process.platform === 'win32') {
      const { stdout } = await execAsync(
        'powershell -NoProfile -Command "Get-CimInstance Win32_SerialPort | Select-Object DeviceID,Description | ConvertTo-Json -Compress"',
        { timeout: 3000 }
      );
      const raw = JSON.parse(stdout || '[]');
      const list = Array.isArray(raw) ? raw : [raw];
      const pref = list.find((p) => /CP210|CH340|USB|UART|FTDI|Silicon/i.test(p?.Description || ''));
      return (pref || list[0])?.DeviceID || null;
    }
    const entries = await fs.readdir('/dev');
    const pat = process.platform === 'darwin'
      ? /^cu\.(SLAB_USBtoUART|usbserial|usbmodem)/i
      : /^(ttyUSB|ttyACM)\d+$/;
    const found = entries.filter((e) => pat.test(e)).sort()[0];
    return found ? `/dev/${found}` : null;
  } catch {
    return null;
  }
}

function triggerButtonAsk() {
  if (buttonAskRunning) return;
  buttonAskRunning = true;
  const CLI_SCRIPT = path.join(HERE, 'cli.mjs');
  console.log('ESP32 USB button (press) detected! Starting voice ask...');
  const child = spawn(process.execPath, [CLI_SCRIPT, '--listen', '5'], {
    stdio: 'inherit',
    env: { ...process.env, JARVIS_STUDIO_URL: `http://127.0.0.1:${PORT}` },
  });
  child.on('exit', () => {
    buttonAskRunning = false;
  });
  child.on('error', () => {
    buttonAskRunning = false;
  });
}

async function ensureUsbSerial() {
  if (activePort !== 4242) return false; // Background daemon on 4242 exclusively owns USB serial!
  if (config.esp32Url && /^https?:\/\//i.test(config.esp32Url)) return false;
  if (usbConnected && usbFd && usbPortPath && existsSync(usbPortPath)) return true;

  const port = await detectUsbPort();
  if (!port) {
    usbConnected = false;
    usbPortPath = null;
    return false;
  }

  try {
    let openPath = port;
    if (process.platform === 'win32') {
      await execAsync(`mode ${port} BAUD=115200 PARITY=n DATA=8 STOP=1`, { timeout: 2000 }).catch(() => {});
      openPath = `\\\\.\\${port}`;
    } else if (process.platform === 'darwin') {
      await execAsync(`stty -f ${port} 115200 cs8 -cstopb -parenb raw -echo -hupcl -ixon -ixoff -icrnl -inlcr -igncr -opost`, { timeout: 2000 });
    } else {
      await execAsync(`stty -F ${port} 115200 cs8 -cstopb -parenb raw -echo -hupcl -ixon -ixoff -icrnl -inlcr -igncr -opost`, { timeout: 2000 });
    }
    const openFlags = process.platform === 'win32'
      ? (fs.constants?.O_RDWR ?? 2)
      : ((fs.constants?.O_RDWR ?? 2) | (fs.constants?.O_NOCTTY ?? 0));
    const fh = await fs.open(openPath, openFlags);
    usbFd = fh;
    usbPortPath = port;
    usbConnected = true;
    usbRxBuf = '';
    usbLatestFb = null;
    usbLatestFbAt = 0;

    // Negotiate 921600 baud + 60 FPS lockstep binary OLED stream
    try {
      await fh.write('J:BAUD 921600\n');
      await new Promise((r) => setTimeout(r, 45));
      if (process.platform === 'win32') {
        await execAsync(`mode ${port} BAUD=921600 PARITY=n DATA=8 STOP=1`, { timeout: 2000 }).catch(() => {});
      } else if (process.platform === 'darwin') {
        await execAsync(`stty -f ${port} 921600 cs8 -cstopb -parenb raw -echo -hupcl -ixon -ixoff -icrnl -inlcr -igncr -opost`, { timeout: 2000 }).catch(() => {});
      } else {
        await execAsync(`stty -F ${port} 921600 cs8 -cstopb -parenb raw -echo -hupcl -ixon -ixoff -icrnl -inlcr -igncr -opost`, { timeout: 2000 }).catch(() => {});
      }
      await fh.write('J:STREAM 1\n');
    } catch {}
    console.log(`Connected to ESP32 over USB serial (921600 baud 60 FPS stream): ${port}`);

    const MAGIC = [0xaa, 0x55, 0xf0, 0x0f];
    let syncIdx = 0;
    let inBin = false;
    let binPos = 0;
    const binFrame = Buffer.allocUnsafe(1026);

    const handleUsbLine = (line) => {
      if (line.startsWith('J:PONG')) {
        usbLastPong = Date.now();
      } else if (line.startsWith('J:FB64 ')) {
        try {
          const decoded = Buffer.from(line.slice(7).trim(), 'base64');
          if (decoded.length === 1024) {
            usbLatestFb = decoded;
            usbLatestFbAt = Date.now();
            if (usbFbWaiter) usbFbWaiter(decoded);
          }
        } catch {}
      } else if (line.startsWith('J:FB ')) {
        const decoded = decodeRleHexFb(line.slice(5));
        if (decoded) {
          usbLatestFb = decoded;
          usbLatestFbAt = Date.now();
          if (usbFbWaiter) usbFbWaiter(decoded);
        }
      } else if (line === 'J:BTN press') {
        triggerButtonAsk();
      } else if (line === 'J:MEM_GET') {
        const summary = mem.getMemorySummary();
        const compact = (summary.facts || [])
          .slice(-15)
          .map((f) => `[${f.text}]`)
          .join(' ')
          .replace(/[\r\n]+/g, ' ')
          .slice(0, 700);
        usbFd?.write(`J:MEM_RES Facts: ${compact || '(none)'}\n`).catch(() => {});
      } else if (line.startsWith('J:MEM_SAVE ')) {
        const text = line.slice(11).trim();
        mem.addFact(text).then((saved) => {
          const msg = saved
            ? `Saved fact to laptop via USB (${saved.id}): ${saved.text}`
            : 'Fact rejected (too short or secret-like)';
          usbFd?.write(`J:MEM_RES ${msg.replace(/[\r\n]+/g, ' ')}\n`).catch(() => {});
        }).catch((e) => {
          usbFd?.write(`J:MEM_RES Error: ${String(e.message).replace(/[\r\n]+/g, ' ')}\n`).catch(() => {});
        });
      } else if (line === 'J:MEM_BACKUP' || line.startsWith('J:MEM_BACKUP ')) {
        const label = line.slice(12).trim() || 'esp32-usb';
        mem.createBackup(label).then((b) => {
          const msg = `Laptop backup via USB: ${b.filename} (${b.facts} facts)`;
          usbFd?.write(`J:MEM_RES ${msg}\n`).catch(() => {});
        }).catch((e) => {
          usbFd?.write(`J:MEM_RES Error: ${String(e.message).replace(/[\r\n]+/g, ' ')}\n`).catch(() => {});
        });
      } else if (line.startsWith('J:DLAM run ')) {
        const actionId = line.slice(11).trim();
        runDlamAction({ actionId }).catch((e) => {
          esp32SendCmd(`J:DLAM_DONE ERR: ${String(e.message).slice(0, 60)}`).catch(() => {});
        });
      } else if (line.startsWith('J:AI_ASK ')) {
        const prompt = line.slice(9).trim();
        askLocalLlama(prompt).then((reply) => {
          const clean = reply.replace(/[\r\n]+/g, ' ').slice(0, 700);
          usbFd?.write(`J:AI_RES ${clean}\n`).catch(() => {});
        }).catch((e) => {
          usbFd?.write(`J:AI_RES Local llama.cpp error: ${String(e.message).replace(/[\r\n]+/g, ' ')}\n`).catch(() => {});
        });
      }
    };

    usbReader = fh.createReadStream({ autoClose: false });
    usbReader.on('data', (chunk) => {
      for (let i = 0; i < chunk.length; i++) {
        const b = chunk[i];
        if (inBin) {
          binFrame[binPos++] = b;
          if (binPos === 1026) {
            if (binFrame[1024] === 0x0f && binFrame[1025] === 0xf0) {
              const copy = Buffer.from(binFrame.subarray(0, 1024));
              usbLatestFb = copy;
              usbLatestFbAt = Date.now();
              if (usbFbWaiter) usbFbWaiter(copy);
            }
            inBin = false;
            syncIdx = 0;
            binPos = 0;
          }
          continue;
        }
        if (b === MAGIC[syncIdx]) {
          syncIdx++;
          if (syncIdx === 4) {
            inBin = true;
            binPos = 0;
            usbRxBuf = '';
          }
          continue;
        } else {
          syncIdx = b === MAGIC[0] ? 1 : 0;
        }
        if (b === 10 || b === 13) {
          if (usbRxBuf.length > 0) {
            const line = usbRxBuf.trim();
            usbRxBuf = '';
            if (line) handleUsbLine(line);
          }
        } else if (b >= 32 && b <= 126 && usbRxBuf.length < 1800) {
          usbRxBuf += String.fromCharCode(b);
        }
      }
    });
    usbReader.on('error', () => {
      usbConnected = false;
      usbFd?.close().catch(() => {});
      usbFd = null;
    });
    usbReader.on('close', () => {
      usbConnected = false;
      usbFd = null;
    });
    return true;
  } catch (err) {
    usbConnected = false;
    usbFd = null;
    return false;
  }
}

const DEFAULT_WIFI_FALLBACK = process.env.ESP32_WIFI_FALLBACK || 'http://192.168.0.205';

async function esp32SendCmd(line) {
  const target = normalizeUrl(config.esp32Url);
  const clean = String(line || '').trim();
  if (clean.startsWith('J:STATE ')) usbState = clean.slice(8).trim() || 'idle';
  else if (clean === 'J:AUTO') usbState = 'idle';
  fbCacheAt = 0; // Invalidate OLED mirror cache immediately on eye change!

  // When running as Electron on port 4245, forward ESP32 commands to the 4242 daemon that owns USB
  if (activePort !== 4242) {
    try {
      const r = await fetch('http://127.0.0.1:4242/api/esp32/cmd', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ line: clean }),
        signal: AbortSignal.timeout(2000),
      });
      if (r.ok) return await r.json();
    } catch {}
  }

  const sendHttp = async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/cmd`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ line: clean }),
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    return await res.json();
  };

  if (/^https?:\/\//i.test(target)) {
    try {
      return await sendHttp(target);
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  const ok = await ensureUsbSerial();
  if (ok && usbFd) {
    try {
      await usbFd.write(`${clean}\n`);
      return { ok: true, reply: `USB ${clean}`, state: usbState };
    } catch (err) {
      usbConnected = false;
      usbFd?.close().catch(() => {});
      usbFd = null;
    }
  }

  // Fallback to Wi-Fi when ESP32 is unplugged from USB
  try {
    return await sendHttp(DEFAULT_WIFI_FALLBACK);
  } catch (err) {
    return { ok: false, error: `ESP32 offline (USB & ${DEFAULT_WIFI_FALLBACK}): ${err.message}` };
  }
}

async function esp32GetStatus() {
  if (activePort !== 4242) {
    try {
      const r = await fetch('http://127.0.0.1:4242/api/esp32/status', { signal: AbortSignal.timeout(1500) });
      if (r.ok) return await r.json();
    } catch {}
  }
  const target = normalizeUrl(config.esp32Url);
  const fetchHttpStatus = async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/status`, {
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) return { connected: false, error: `HTTP ${res.status}` };
    const data = await res.json();
    return { connected: true, mode: 'wifi', ...data };
  };

  if (/^https?:\/\//i.test(target)) {
    try {
      return await fetchHttpStatus(target);
    } catch (err) {
      return { connected: false, error: err.message };
    }
  }

  const ok = await ensureUsbSerial();
  if (ok) {
    return {
      connected: true,
      mode: 'usb',
      ip: `USB (${usbPortPath})`,
      port: usbPortPath,
      state: usbState,
      oled_ok: true,
      oled_addr: 0x3C,
      button_gpio: 18,
      firmware: 'esp32-oled-eyes-ai-wifi-usb',
    };
  }

  // Fallback to Wi-Fi when ESP32 is unplugged from USB
  try {
    return await fetchHttpStatus(DEFAULT_WIFI_FALLBACK);
  } catch (err) {
    return { connected: false, mode: 'auto', error: 'No ESP32 on USB or Wi-Fi' };
  }
}

async function getPcStats() {
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = totalMem - freeMem;
  const load = os.loadavg();
  let disk = '';
  try {
    const { stdout } = await execAsync("df -h / | awk 'NR==2{print $3\" / \"$2\" (\"$5\")\"}'");
    disk = stdout.trim();
  } catch {
    disk = 'n/a';
  }
  return {
    hostname: os.hostname(),
    user: os.userInfo().username,
    platform: `${os.type()} ${os.release()}`,
    cpus: os.cpus().length,
    load1m: Number(load[0].toFixed(2)),
    memUsedGB: Number((usedMem / 1073741824).toFixed(1)),
    memTotalGB: Number((totalMem / 1073741824).toFixed(1)),
    memPct: Math.round((usedMem / totalMem) * 100),
    uptimeMin: Math.round(os.uptime() / 60),
    disk,
    cwd: os.homedir(),
  };
}

const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'esp32_set_eyes',
      description:
        'Control the physical ESP32 0.96 inch blue OLED eyes. Pass state (idle|listening|thinking|speaking|tool|happy|concerned|alert|sleep), action (blink|wink|auto), or gaze dx (-14..14) and dy (-5..5).',
      parameters: {
        type: 'object',
        properties: {
          state: { type: 'string' },
          action: { type: 'string' },
          dx: { type: 'number' },
          dy: { type: 'number' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'esp32_health',
      description: 'Read live ESP32 hardware telemetry: IP, RSSI, free heap, uptime, OLED status, and current eye state.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'pc_system_info',
      description: 'Get live stats for the user’s Linux computer: hostname, CPU count & load, RAM usage, disk usage, and uptime.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'pc_run_command',
      description:
        'Run a bash shell command on the user’s Linux computer and return stdout/stderr. Use for checking processes, git status, files, launching apps, or running scripts.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Bash command to execute' },
          cwd: { type: 'string', description: 'Optional working directory (defaults to home directory)' },
        },
        required: ['command'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'pc_open_url',
      description: 'Open a website URL or local file/folder in the user’s default desktop browser or application.',
      parameters: {
        type: 'object',
        properties: {
          target: { type: 'string', description: 'URL (https://...) or local file/directory path' },
        },
        required: ['target'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'pc_list_dir',
      description: 'List files and folders inside a directory on the user’s computer.',
      parameters: {
        type: 'object',
        properties: {
          dir: { type: 'string', description: 'Directory path (defaults to home directory)' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'pc_read_file',
      description: 'Read a text file from the user’s computer (up to 4000 characters).',
      parameters: {
        type: 'object',
        properties: {
          filePath: { type: 'string' },
        },
        required: ['filePath'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'pc_write_file',
      description: 'Write or create a text file on the user’s computer.',
      parameters: {
        type: 'object',
        properties: {
          filePath: { type: 'string' },
          content: { type: 'string' },
        },
        required: ['filePath', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'pc_volume',
      description: 'Control system audio volume on the user’s Linux computer: get, set (0-100), or toggle_mute.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['get', 'set', 'toggle_mute'] },
          level: { type: 'number', description: 'Volume percent 0..100 when action=set' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'pc_keyboard_type',
      description: 'Type text on the user’s physical keyboard via virtual HID input (works on Wayland & X11).',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'Text to type' },
          enter: { type: 'boolean', description: 'Press Enter after typing' },
        },
        required: ['text'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'pc_keyboard_key',
      description: 'Press a keyboard key or shortcut combo, e.g. "enter", "escape", "space", "ctrl+c", "ctrl+v", "ctrl+l", "alt+tab", "super", "up", "down", "left", "right".',
      parameters: {
        type: 'object',
        properties: {
          combo: { type: 'string' },
        },
        required: ['combo'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'pc_mouse_move',
      description: 'Move the mouse cursor relative to its current position by (dx, dy) pixels.',
      parameters: {
        type: 'object',
        properties: {
          dx: { type: 'number', description: 'Horizontal pixels (+right, -left)' },
          dy: { type: 'number', description: 'Vertical pixels (+down, -up)' },
        },
        required: ['dx', 'dy'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'pc_mouse_click',
      description: 'Click a mouse button (left, right, or middle).',
      parameters: {
        type: 'object',
        properties: {
          button: { type: 'string', enum: ['left', 'right', 'middle'] },
          double_click: { type: 'boolean' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'pc_mouse_scroll',
      description: 'Scroll the mouse wheel vertically (positive = scroll up, negative = scroll down).',
      parameters: {
        type: 'object',
        properties: {
          amount: { type: 'number' },
        },
        required: ['amount'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'pc_bluetooth',
      description:
        'Manage Bluetooth headphones with microphone on the user’s computer: list paired devices, connect (and route mic + audio), disconnect, or switch profile between "headset" (mic + audio HFP) and "a2dp" (high-quality audio).',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'connect', 'disconnect', 'profile'] },
          target: { type: 'string', description: 'Device MAC address or partial name (e.g. "JLab")' },
          profile: { type: 'string', enum: ['headset', 'a2dp'], description: 'Audio profile (default headset for mic + headphones)' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'vdesktop_launch',
      description: 'Launch an app inside Jarvis’s own isolated 1280x720 Virtual Desktop (never touches the user’s real screen). Pass app: "browser" (with optional arg URL), "terminal", or any command.',
      parameters: {
        type: 'object',
        properties: {
          app: { type: 'string', description: 'App to launch: "browser", "terminal", or shell command' },
          arg: { type: 'string', description: 'Optional URL (for browser) or arguments' },
        },
        required: ['app'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'vdesktop_click',
      description: 'Click at (x, y) inside the 1280x720 Virtual Desktop.',
      parameters: {
        type: 'object',
        properties: {
          x: { type: 'integer' },
          y: { type: 'integer' },
          button: { type: 'string', enum: ['left', 'right', 'middle'] },
          double: { type: 'boolean' },
        },
        required: ['x', 'y'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'vdesktop_type',
      description: 'Type text inside the Virtual Desktop (and optionally press Enter).',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          enter: { type: 'boolean' },
        },
        required: ['text'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'vdesktop_key',
      description: 'Press a key or shortcut combo inside the Virtual Desktop (e.g. "ctrl+l", "Return", "Escape", "Tab").',
      parameters: {
        type: 'object',
        properties: {
          combo: { type: 'string' },
        },
        required: ['combo'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'vdesktop_scroll',
      description: 'Scroll inside the Virtual Desktop (positive = up, negative = down).',
      parameters: {
        type: 'object',
        properties: {
          amount: { type: 'integer' },
        },
        required: ['amount'],
      },
    },
  },
];

let btCache = null;
let btCacheAt = 0;

async function listBluetoothDevices(force = false) {
  if (!force && btCache && Date.now() - btCacheAt < 15000) return btCache;
  let pairedOut = '';
  let connOut = '';
  try {
    pairedOut = (await execAsync('bluetoothctl devices', { timeout: 4000 })).stdout;
    connOut = (await execAsync('bluetoothctl devices Connected', { timeout: 4000 })).stdout;
  } catch {
    return { devices: [], defaultSink: '', defaultSource: '', btCard: null, activeProfile: '' };
  }
  const connSet = new Set(
    connOut
      .split('\n')
      .map((l) => l.match(/^Device\s+([0-9A-Fa-f:]{17})/)?.[1])
      .filter(Boolean)
  );
  const devices = pairedOut
    .split('\n')
    .map((l) => l.match(/^Device\s+([0-9A-Fa-f:]{17})\s+(.+)$/))
    .filter(Boolean)
    .map((m) => ({ mac: m[1], name: m[2].trim(), connected: connSet.has(m[1]) }));

  let defaultSink = '';
  let defaultSource = '';
  let btCard = null;
  let activeProfile = '';
  try {
    defaultSink = (await execAsync('pactl get-default-sink', { timeout: 2000 })).stdout.trim();
    defaultSource = (await execAsync('pactl get-default-source', { timeout: 2000 })).stdout.trim();
    const cards = (await execAsync('pactl list cards', { timeout: 3000 })).stdout;
    const blocks = cards.split(/Card #\d+/);
    for (const b of blocks) {
      const nameMatch = b.match(/Name:\s+(bluez_card\.\S+)/);
      if (nameMatch) {
        btCard = nameMatch[1];
        activeProfile = b.match(/Active Profile:\s+(\S+)/)?.[1] || '';
        break;
      }
    }
  } catch {
    // ignore pactl errors if unavailable
  }

  const result = { devices, defaultSink, defaultSource, btCard, activeProfile };
  btCache = result;
  btCacheAt = Date.now();
  return result;
}

async function setBluetoothAudioProfile(mac, mode = 'headset') {
  const cardName = `bluez_card.${mac.replace(/:/g, '_')}`;
  const profiles =
    mode === 'a2dp'
      ? ['a2dp-sink', 'a2dp-sink-sbc_xq', 'a2dp-sink-sbc', 'a2dp-sink-aac']
      : ['headset-head-unit', 'headset-head-unit-msbc', 'headset-head-unit-cvsd'];

  let applied = null;
  for (const prof of profiles) {
    try {
      await execAsync(`pactl set-card-profile ${cardName} ${prof}`, { timeout: 4000 });
      applied = prof;
      break;
    } catch {
      // try next profile variant
    }
  }

  await new Promise((r) => setTimeout(r, 400));
  const macUnder = mac.replace(/:/g, '_');
  try {
    const sinks = (await execAsync('pactl list short sinks', { timeout: 2000 })).stdout;
    const btSink = sinks
      .split('\n')
      .map((l) => l.split('\t')[1])
      .find((s) => s && s.includes(macUnder));
    if (btSink) await execAsync(`pactl set-default-sink ${btSink}`, { timeout: 2000 });

    const sources = (await execAsync('pactl list short sources', { timeout: 2000 })).stdout;
    const btSource = sources
      .split('\n')
      .map((l) => l.split('\t')[1])
      .find((s) => s && s.includes(macUnder) && !s.endsWith('.monitor'));
    if (btSource) await execAsync(`pactl set-default-source ${btSource}`, { timeout: 2000 });
  } catch {
    // ignore routing errors
  }

  return applied;
}

async function resolveBtDevice(target) {
  const info = await listBluetoothDevices();
  if (!target) {
    return info.devices.find((d) => /head|bud|pod|anc|audio|jlab|sony|bose/i.test(d.name)) || info.devices[0] || null;
  }
  const q = target.toLowerCase();
  return info.devices.find((d) => d.mac.toLowerCase() === q || d.name.toLowerCase().includes(q)) || null;
}

async function connectBluetoothHeadset(target, profile = 'headset') {
  const dev = await resolveBtDevice(target);
  if (!dev) return { ok: false, error: 'No matching paired Bluetooth device found.' };
  try {
    await execAsync(`bluetoothctl connect ${dev.mac}`, { timeout: 12000 });
    await new Promise((r) => setTimeout(r, 1200));
    const applied = await setBluetoothAudioProfile(dev.mac, profile);
    return {
      ok: true,
      device: dev,
      profile: applied || profile,
      msg: `Connected ${dev.name} (${dev.mac}) with ${applied || profile} profile (headphones + mic routed).`,
    };
  } catch (err) {
    return { ok: false, error: `Failed to connect ${dev.name}: ${err.message}` };
  }
}

async function disconnectBluetoothHeadset(target) {
  const dev = await resolveBtDevice(target);
  if (!dev) return { ok: false, error: 'No matching Bluetooth device found.' };
  try {
    await execAsync(`bluetoothctl disconnect ${dev.mac}`, { timeout: 8000 });
    return { ok: true, msg: `Disconnected ${dev.name} (${dev.mac}).` };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function expandHome(p) {
  if (!p) return os.homedir();
  if (p === '~') return os.homedir();
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

async function executeTool(name, args) {
  const isPcTool = name.startsWith('pc_');
  if (isPcTool && !config.computerControl) {
    return { target: 'pc', result: 'Computer control is currently paused in Studio settings.' };
  }

  try {
    switch (name) {
      case 'esp32_set_eyes': {
        let line = 'J:AUTO';
        if (args?.state) line = `J:STATE ${args.state}`;
        else if (args?.action === 'blink') line = 'J:BLINK';
        else if (args?.action === 'wink') line = 'J:WINK';
        else if (args?.action === 'auto') line = 'J:AUTO';
        else if (typeof args?.dx === 'number' && typeof args?.dy === 'number') {
          line = `J:GAZE ${Math.round(args.dx)} ${Math.round(args.dy)}`;
        }
        const r = await esp32SendCmd(line);
        return { target: 'esp32', result: r.ok ? `${line} -> ${r.reply || 'OK'}` : `ESP32 error: ${r.error}` };
      }

      case 'esp32_health': {
        const s = await esp32GetStatus();
        return { target: 'esp32', result: JSON.stringify(s) };
      }

      case 'pc_system_info': {
        const stats = await getPcStats();
        return { target: 'pc', result: JSON.stringify(stats) };
      }

      case 'pc_run_command': {
        const cmd = String(args?.command || '').trim();
        if (!cmd) return { target: 'pc', result: 'No command provided.' };
        const cwd = expandHome(args?.cwd);
        const { stdout, stderr } = await execAsync(cmd, {
          cwd,
          timeout: 15000,
          maxBuffer: 512 * 1024,
          shell: '/bin/bash',
        });
        const out = [stdout, stderr].filter(Boolean).join('\n').trim();
        return { target: 'pc', result: (out || '(completed with no output)').slice(0, 3500) };
      }

      case 'pc_open_url': {
        const target = expandHome(String(args?.target || '').trim());
        if (!target) return { target: 'pc', result: 'No target provided.' };
        const child = spawn('xdg-open', [target], { detached: true, stdio: 'ignore' });
        child.unref();
        return { target: 'pc', result: `Opened ${target}` };
      }

      case 'pc_list_dir': {
        const dir = expandHome(args?.dir);
        const entries = await fs.readdir(dir, { withFileTypes: true });
        const list = entries
          .slice(0, 80)
          .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))
          .join('\n');
        return { target: 'pc', result: `${dir}:\n${list || '(empty)'}` };
      }

      case 'pc_read_file': {
        const fp = expandHome(args?.filePath);
        const text = await fs.readFile(fp, 'utf8');
        return { target: 'pc', result: text.slice(0, 4000) };
      }

      case 'pc_write_file': {
        const fp = expandHome(args?.filePath);
        await fs.mkdir(path.dirname(fp), { recursive: true });
        await fs.writeFile(fp, String(args?.content ?? ''), 'utf8');
        return { target: 'pc', result: `Wrote ${String(args?.content ?? '').length} bytes to ${fp}` };
      }

      case 'pc_volume': {
        const act = args?.action;
        if (act === 'get') {
          const { stdout } = await execAsync('wpctl get-volume @DEFAULT_AUDIO_SINK@ 2>/dev/null || pactl get-sink-volume @DEFAULT_SINK@');
          return { target: 'pc', result: stdout.trim() };
        }
        if (act === 'set') {
          const pct = Math.max(0, Math.min(100, Math.round(Number(args?.level ?? 50))));
          await execAsync(`wpctl set-volume @DEFAULT_AUDIO_SINK@ ${(pct / 100).toFixed(2)} 2>/dev/null || pactl set-sink-volume @DEFAULT_SINK@ ${pct}%`);
          return { target: 'pc', result: `Volume set to ${pct}%` };
        }
        if (act === 'toggle_mute') {
          await execAsync('wpctl set-mute @DEFAULT_AUDIO_SINK@ toggle 2>/dev/null || pactl set-sink-mute @DEFAULT_SINK@ toggle');
          return { target: 'pc', result: 'Toggled mute' };
        }
        return { target: 'pc', result: 'Unknown volume action' };
      }

      case 'pc_keyboard_type': {
        const r = await sendHidCommand({ op: 'type', text: String(args?.text || ''), enter: Boolean(args?.enter) });
        return { target: 'pc', result: r.ok ? r.msg : `HID error: ${r.error}` };
      }

      case 'pc_keyboard_key': {
        const r = await sendHidCommand({ op: 'key', combo: String(args?.combo || '') });
        return { target: 'pc', result: r.ok ? r.msg : `HID error: ${r.error}` };
      }

      case 'pc_mouse_move': {
        const r = await sendHidCommand({ op: 'move', dx: Number(args?.dx || 0), dy: Number(args?.dy || 0) });
        return { target: 'pc', result: r.ok ? r.msg : `HID error: ${r.error}` };
      }

      case 'pc_mouse_click': {
        const r = await sendHidCommand({
          op: 'click',
          button: String(args?.button || 'left'),
          double: Boolean(args?.double_click),
        });
        return { target: 'pc', result: r.ok ? r.msg : `HID error: ${r.error}` };
      }

      case 'pc_mouse_scroll': {
        const r = await sendHidCommand({ op: 'scroll', amount: Number(args?.amount || 0) });
        return { target: 'pc', result: r.ok ? r.msg : `HID error: ${r.error}` };
      }

      case 'pc_bluetooth': {
        const act = args?.action || 'list';
        if (act === 'list') {
          return { target: 'pc', result: JSON.stringify(await listBluetoothDevices()) };
        }
        if (act === 'connect') {
          const r = await connectBluetoothHeadset(args?.target, args?.profile || 'headset');
          return { target: 'pc', result: r.ok ? r.msg : r.error };
        }
        if (act === 'disconnect') {
          const r = await disconnectBluetoothHeadset(args?.target);
          return { target: 'pc', result: r.ok ? r.msg : r.error };
        }
        if (act === 'profile') {
          const dev = await resolveBtDevice(args?.target);
          if (!dev) return { target: 'pc', result: 'No Bluetooth device found.' };
          const applied = await setBluetoothAudioProfile(dev.mac, args?.profile || 'headset');
          return { target: 'pc', result: applied ? `Switched ${dev.name} to ${applied}` : 'Could not switch profile' };
        }
        return { target: 'pc', result: 'Unknown bluetooth action' };
      }

      case 'vdesktop_launch': {
        const r = await vdesktop.launchApp(args?.app || 'browser', args?.arg || '');
        return { target: 'vdesktop', result: r.ok ? `Launched ${r.launched} ${r.arg || ''} inside Virtual Desktop` : r.error };
      }
      case 'vdesktop_click': {
        const r = await vdesktop.sendAction({ op: 'click', x: args?.x ?? 640, y: args?.y ?? 360, button: args?.button || 'left', double: Boolean(args?.double) });
        return { target: 'vdesktop', result: r.ok ? r.msg : r.error };
      }
      case 'vdesktop_type': {
        const r = await vdesktop.sendAction({ op: 'type', text: String(args?.text || ''), enter: Boolean(args?.enter) });
        return { target: 'vdesktop', result: r.ok ? r.msg : r.error };
      }
      case 'vdesktop_key': {
        const r = await vdesktop.sendAction({ op: 'key', combo: String(args?.combo || '') });
        return { target: 'vdesktop', result: r.ok ? r.msg : r.error };
      }
      case 'vdesktop_scroll': {
        const r = await vdesktop.sendAction({ op: 'scroll', amount: Number(args?.amount || 0) });
        return { target: 'vdesktop', result: r.ok ? r.msg : r.error };
      }

      default:
        return { target: 'pc', result: `Unknown tool: ${name}` };
    }
  } catch (err) {
    return { target: isPcTool ? 'pc' : 'esp32', result: `Error: ${err.message}` };
  }
}

async function handleChat(userMessage, imageBase64 = null) {
  const toolCalls = [];
  let eyeSetExplicitly = false;
  const isGoogle = config.apiUrl.includes('generativelanguage.googleapis.com');

  await esp32SendCmd('J:STATE thinking');

  const userContent = imageBase64
    ? [
        { type: 'text', text: userMessage },
        { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${imageBase64}` } },
      ]
    : userMessage;

  if (config.model === 'local-llama' || config.model === 'local-usb' || !netOnline) {
    const reply = await askLocalLlama(userMessage);
    history.push({ role: 'user', content: userMessage });
    history.push({ role: 'assistant', content: reply });
    while (history.length > MAX_HISTORY) history.shift();
    await esp32SendCmd('J:STATE speaking');
    return { ok: true, reply, toolCalls: [], model: netOnline ? 'llama.cpp (local)' : 'llama.cpp (offline fallback)' };
  }

  const memoryBlock = mem.buildMemoryPromptBlock(userMessage);
  const messages = [
    {
      role: 'system',
      content:
        'You are Jarvis, an AI companion embodied in an ESP32-WROOM with a 0.96-inch blue OLED eye display, bridged to the user’s Linux computer. ' +
        'You can see through the user’s webcam or screen when an image is attached, control your own ESP32 OLED eyes (esp32_set_eyes, esp32_health), AND control the user’s computer (pc_system_info, pc_run_command, pc_open_url, pc_list_dir, pc_read_file, pc_write_file, pc_volume, pc_keyboard_type, pc_keyboard_key, pc_mouse_move, pc_mouse_click, pc_mouse_scroll). ' +
        'Be concise, helpful, and expressive with your eyes when appropriate.' +
        (memoryBlock ? `\n\n${memoryBlock}` : ''),
    },
    ...history,
    { role: 'user', content: userContent },
  ];

  for (let round = 0; round < 5; round++) {
    const res = await fetch(config.apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        messages,
        tools: TOOLS,
        max_completion_tokens: 1024,
      }),
      signal: AbortSignal.timeout(30000),
    });

    if (!res.ok) {
      const errText = await res.text();
      await esp32SendCmd('J:STATE concerned');
      return {
        ok: false,
        reply: `LLM API error (HTTP ${res.status}): ${errText.slice(0, 220)}`,
        toolCalls,
        model: config.model,
      };
    }

    const data = await res.json();
    const msg = data?.choices?.[0]?.message;
    if (!msg) {
      await esp32SendCmd('J:STATE concerned');
      return { ok: false, reply: 'Invalid response from LLM.', toolCalls, model: config.model };
    }

    if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
      await esp32SendCmd('J:STATE tool');
      const assistantToolMsg = {
        role: 'assistant',
        content: msg.content ?? null,
        tool_calls: msg.tool_calls.map((tc) => ({
          id: tc.id,
          type: 'function',
          ...(isGoogle
            ? {
                extra_content: {
                  google: {
                    thought_signature:
                      tc?.extra_content?.google?.thought_signature || 'skip_thought_signature_validator',
                  },
                },
              }
            : {}),
          function: tc.function,
        })),
      };
      messages.push(assistantToolMsg);

      for (const tc of msg.tool_calls) {
        const fnName = tc?.function?.name || '';
        let parsedArgs = {};
        try {
          parsedArgs = JSON.parse(tc?.function?.arguments || '{}');
        } catch {
          parsedArgs = {};
        }
        if (fnName === 'esp32_set_eyes') eyeSetExplicitly = true;
        const execRes = await executeTool(fnName, parsedArgs);
        toolCalls.push({
          name: fnName,
          target: execRes.target,
          args: parsedArgs,
          result: execRes.result,
        });
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: execRes.result,
        });
      }
      continue;
    }

    const reply = msg.content || '(Empty reply)';
    history.push({ role: 'user', content: userMessage });
    history.push({ role: 'assistant', content: reply });
    while (history.length > MAX_HISTORY) history.shift();

    // Persist session transcript & run background Jarvis memory extraction pass
    if (!activeSession) activeSession = mem.newSession('gemini', config.model);
    activeSession.messages.push({ role: 'user', content: userMessage, at: Date.now() });
    activeSession.messages.push({ role: 'assistant', content: reply, at: Date.now() });
    mem.saveSession(activeSession).catch(() => {});
    mem.runMemoryPass({
      messages: history.slice(-6),
      apiUrl: config.apiUrl,
      apiKey: config.apiKey,
      model: config.model,
    }).catch(() => {});

    if (!eyeSetExplicitly) {
      await esp32SendCmd('J:STATE speaking');
    }
    return { ok: true, reply, toolCalls, model: config.model };
  }

  return { ok: false, reply: 'Stopped after max tool rounds.', toolCalls, model: config.model };
}

function stripForSpeech(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' code block ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_#>-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1500);
}

async function synthesizeFishTts(rawText) {
  const text = stripForSpeech(rawText);
  if (!text) return { ok: false, status: 400, error: 'Nothing to speak' };
  if (!config.fishApiKey) {
    return { ok: false, status: 400, error: 'Fish Audio API key not set. Open Voice settings to add your key.' };
  }

  const preferred = config.fishModel || 's2.1-pro';
  const candidates = [preferred, 's2.1-pro', 'drama-3', 's2.1-pro-free'].filter(
    (m, i, arr) => m && arr.indexOf(m) === i
  );

  let lastErr = 'Fish Audio request failed';
  for (const fishModel of candidates) {
    try {
      const payload = {
        text,
        format: 'mp3',
        latency: 'balanced',
        normalize: true,
      };
      if (config.fishVoiceId && config.fishVoiceId.trim()) {
        payload.reference_id = config.fishVoiceId.trim();
      }
      const res = await fetch('https://api.fish.audio/v1/tts', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.fishApiKey}`,
          'Content-Type': 'application/json',
          model: fishModel,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(25000),
      });
      if (res.ok) {
        const audio = Buffer.from(await res.arrayBuffer());
        return { ok: true, audio, contentType: res.headers.get('content-type') || 'audio/mpeg', model: fishModel };
      }
      const errBody = await res.text().catch(() => '');
      lastErr = `Fish HTTP ${res.status} (${fishModel}): ${errBody.slice(0, 180)}`;
      if (res.status === 401 || res.status === 403) break;
    } catch (err) {
      lastErr = err.message;
    }
  }
  return { ok: false, status: 502, error: lastErr };
}

// ---------- Cross-Platform Local Offline STT (whisper.cpp + ffmpeg) ----------
function findWhisperBin() {
  const home = os.homedir();
  const exe = process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli';
  const candidates = [
    process.env.WHISPER_BIN,
    path.join(home, '.local', 'bin', exe),
    path.join(home, 'Downloads', 'whisper-cpp', 'build', 'bin', exe),
    path.join(home, 'Downloads', 'whisper-cpp', 'build', 'bin', 'Release', exe),
    exe,
  ].filter(Boolean);
  for (const c of candidates) {
    if (!c.includes(path.sep) || existsSync(c)) return c;
  }
  return exe;
}

function findWhisperModel() {
  const home = os.homedir();
  const candidates = [
    process.env.WHISPER_MODEL,
    path.join(home, 'Jarvis', 'Models', 'ggml-base.en.bin'),
    path.join(home, 'Jarvis', 'Models', 'ggml-tiny.en.bin'),
  ].filter(Boolean);
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return null;
}

async function transcribeLocal(audioBase64, mimeType = 'audio/webm') {
  if (!audioBase64) return { ok: false, error: 'No audio data received' };
  const modelPath = findWhisperModel();
  if (!modelPath) return { ok: false, error: 'Local whisper model not found in ~/Jarvis/Models/' };
  const whisperBin = findWhisperBin();
  const ext = String(mimeType).includes('wav') ? '.wav' : String(mimeType).includes('ogg') ? '.ogg' : '.webm';
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const tmpIn = path.join(os.tmpdir(), `jarvis-stt-in-${id}${ext}`);
  const tmpWav = path.join(os.tmpdir(), `jarvis-stt-16k-${id}.wav`);
  try {
    await fs.writeFile(tmpIn, Buffer.from(audioBase64, 'base64'));
    await new Promise((resolve, reject) => {
      const ff = spawn('ffmpeg', ['-y', '-i', tmpIn, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', tmpWav], {
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      ff.on('error', reject);
      ff.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exit ${code}`))));
    });
    const text = await new Promise((resolve, reject) => {
      const w = spawn(whisperBin, ['-m', modelPath, '-f', tmpWav, '-nt', '-np', '-t', '6'], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      let errOut = '';
      w.stdout.on('data', (c) => { out += c.toString('utf8'); });
      w.stderr.on('data', (c) => { errOut += c.toString('utf8'); });
      w.on('error', reject);
      w.on('close', (code) => (code === 0 ? resolve(out.trim()) : reject(new Error(errOut.trim() || `whisper-cli exit ${code}`))));
    });
    const clean = text.replace(/\[BLANK_AUDIO\]/gi, '').replace(/\s+/g, ' ').trim();
    return { ok: true, text: clean, engine: `local-whisper.cpp (${path.basename(modelPath)})` };
  } catch (err) {
    return { ok: false, error: `Local STT failed: ${err.message}` };
  } finally {
    await fs.unlink(tmpIn).catch(() => {});
    await fs.unlink(tmpWav).catch(() => {});
  }
}

async function transcribeWithGemini(audioBase64, mimeType = 'audio/webm') {
  if (!audioBase64) return { ok: false, error: 'No audio data received' };
  const cleanMime = String(mimeType || 'audio/webm').split(';')[0].trim();
  const sttModel = 'gemini-3.5-flash-lite';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${sttModel}:generateContent?key=${encodeURIComponent(config.apiKey)}`;
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: 'Transcribe this spoken audio accurately. Output ONLY the plain transcribed text with no extra commentary.' },
              { inline_data: { mime_type: cleanMime, data: audioBase64 } },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return { ok: false, error: `STT HTTP ${res.status}: ${errText.slice(0, 180)}` };
    }
    const data = await res.json();
    const transcript = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim() || '';
    return { ok: true, text: transcript, engine: 'gemini' };
  } catch (err) {
    return { ok: false, error: `Gemini STT fetch failed: ${err.message}` };
  }
}

async function transcribeWithFallback(audioBase64, mimeType = 'audio/webm') {
  const local = await transcribeLocal(audioBase64, mimeType);
  if (local.ok) return local;
  if (netOnline && config.apiKey) {
    const gem = await transcribeWithGemini(audioBase64, mimeType);
    if (gem.ok) return gem;
    return { ok: false, error: `${local.error}; ${gem.error}` };
  }
  return local;
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 8 * 1024 * 1024) reject(new Error('Body too large'));
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(obj));
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
};

// Single-flight framebuffer cache + Cozmo fallback renderer (fast 10+ FPS, zero stalls!)
let fbCacheBuf = null;
let fbCacheAt = 0;
let fbInFlight = null;
let fbWifiFailUntil = 0;

function renderFallbackCozmoFb(stateName = 'idle') {
  const buf = Buffer.alloc(1024, 0);
  const setPx = (x, y, on) => {
    if (x < 0 || x >= 128 || y < 16 || y >= 64) return;
    const idx = x + (y >> 3) * 128;
    const mask = 1 << (y & 7);
    if (on) buf[idx] |= mask;
    else buf[idx] &= ~mask;
  };
  const drawEye = (cx, cy, w, h, r, { happy = 0, topLid = 0, slope = 0, isRight = false } = {}) => {
    const x0 = Math.round(cx - w / 2), y0 = Math.round(cy - h / 2);
    const rr = Math.min(r, Math.floor(w / 2), Math.floor(h / 2));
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
    if (topLid > 0.02 || Math.abs(slope) > 0.02) {
      const denom = Math.max(1, w - 1);
      for (let px = 0; px < w; px++) {
        const u = isRight ? px / denom : 1 - px / denom;
        const sf = slope >= 0 ? slope * 0.58 * u : -slope * 0.58 * (1 - u);
        const cut = Math.min(h - 3, Math.round(h * (topLid + sf)));
        for (let py = 0; py < cut; py++) setPx(x0 + px, y0 + py, false);
      }
    }
    if (happy > 0.04) {
      const cutH = Math.round(h * 0.62 * happy);
      const hw = w / 2;
      for (let px = 0; px < w; px++) {
        const nx = (px - hw) / Math.max(1, hw);
        const colCut = Math.round(cutH * (1 - nx * nx));
        for (let py = h - colCut; py <= h; py++) setPx(x0 + px, y0 + py, false);
      }
    }
  };
  const st = String(stateName || 'idle').toLowerCase();
  if (st === 'happy' || st === 'glee') {
    drawEye(43, 38, 36, 22, 9, { happy: 1 });
    drawEye(85, 38, 36, 22, 9, { happy: 1, isRight: true });
  } else if (st === 'listening' || st === 'surprised' || st === 'awe') {
    drawEye(43, 39, 38, 37, 12);
    drawEye(85, 39, 38, 37, 12, { isRight: true });
  } else if (st === 'thinking' || st === 'skeptic') {
    drawEye(43, 38, 34, 32, 8);
    drawEye(85, 38, 34, 26, 7, { topLid: 0.18, slope: -0.35, isRight: true });
  } else if (st === 'tool' || st === 'focused' || st === 'squint') {
    drawEye(43, 40, 37, 14, 4);
    drawEye(85, 40, 37, 14, 4, { isRight: true });
  } else if (st === 'concerned' || st === 'sad' || st === 'worried') {
    drawEye(43, 44, 34, 24, 7, { slope: 0.85 });
    drawEye(85, 44, 34, 24, 7, { slope: 0.85, isRight: true });
  } else if (st === 'angry' || st === 'furious') {
    drawEye(43, 42, 36, 24, 6, { slope: -0.95 });
    drawEye(85, 42, 36, 24, 6, { slope: -0.95, isRight: true });
  } else if (st === 'scared') {
    drawEye(43, 40, 28, 34, 8, { slope: 0.25 });
    drawEye(85, 40, 28, 34, 8, { slope: 0.25, isRight: true });
  } else if (st === 'sleep' || st === 'sleepy' || st === 'bored') {
    drawEye(43, 43, 36, 22, 6, { topLid: 0.55 });
    drawEye(85, 43, 36, 20, 6, { topLid: 0.68, isRight: true });
  } else {
    drawEye(43, 40, 34, 30, 8);
    drawEye(85, 40, 34, 30, 8, { isRight: true });
  }
  return buf;
}

async function getEsp32Framebuffer() {
  const now = Date.now();
  if (fbCacheBuf && now - fbCacheAt < 15) return fbCacheBuf;
  if (fbInFlight) return fbInFlight;
  const target = normalizeUrl(config.esp32Url);
  const base = /^https?:\/\//i.test(target) ? target : DEFAULT_WIFI_FALLBACK;
  fbInFlight = (async () => {
    // 0. If running as Electron desktop app on another port (e.g. 4245), share the background daemon's fast USB stream!
    if (activePort !== 4242) {
      try {
        const r = await fetch('http://127.0.0.1:4242/api/esp32/fb', { signal: AbortSignal.timeout(200) });
        if (r.ok) {
          const buf = Buffer.from(await r.arrayBuffer());
          if (buf.length === 1024) {
            fbCacheBuf = buf;
            fbCacheAt = Date.now();
            return buf;
          }
        }
      } catch {}
    }
    // 1. Prefer fast USB Serial RLE framebuffer (~45ms, never stall into Wi-Fi when USB is connected!)
    if (!/^https?:\/\//i.test(target)) {
      const usbBuf = await fetchUsbFramebuffer();
      if (usbBuf && usbBuf.length === 1024) {
        fbCacheBuf = usbBuf;
        fbCacheAt = Date.now();
        return usbBuf;
      }
      if (usbConnected && fbCacheBuf) {
        return fbCacheBuf; // Skip 900ms Wi-Fi stall on a single dropped USB frame
      }
    }
    // 2. Wi-Fi HTTP fallback only when unplugged from USB
    if (now >= fbWifiFailUntil || !fbCacheBuf) {
      try {
        const r = await fetch(`${base}/api/fb`, {
          headers: { Connection: 'close' },
          signal: AbortSignal.timeout(600),
        });
        if (r.ok) {
          const buf = Buffer.from(await r.arrayBuffer());
          if (buf.length === 1024) {
            fbCacheBuf = buf;
            fbCacheAt = Date.now();
            fbWifiFailUntil = 0;
            return buf;
          }
        }
      } catch {
        fbWifiFailUntil = Date.now() + 800;
      }
    }
    return fbCacheBuf || null;
  })().finally(() => {
    fbInFlight = null;
  });
  return fbInFlight;
}

async function synthesizeLocalTts(rawText) {
  const clean = stripForSpeech(rawText);
  if (!clean) return { ok: false, status: 400, error: 'Nothing to speak' };
  const tmpWav = path.join(os.tmpdir(), `jarvis-tts-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.wav`);
  try {
    if (process.platform === 'linux') {
      try {
        const audio = await new Promise((resolve, reject) => {
          const p = spawn('espeak-ng', ['--stdout', '-v', 'en-gb', '-s', '165', '-p', '42', clean]);
          const chunks = [];
          p.stdout.on('data', (c) => chunks.push(c));
          p.on('error', reject);
          p.on('close', (code) => (code === 0 && chunks.length ? resolve(Buffer.concat(chunks)) : reject(new Error(`espeak-ng exit ${code}`))));
        });
        return { ok: true, audio, contentType: 'audio/wav', model: 'local-espeak-ng' };
      } catch {
        await execAsync(`flite -t ${JSON.stringify(clean)} -o ${JSON.stringify(tmpWav)}`, { timeout: 10000 });
        const audio = await fs.readFile(tmpWav);
        return { ok: true, audio, contentType: 'audio/wav', model: 'local-flite' };
      }
    }
    if (process.platform === 'darwin') {
      const tmpAiff = `${tmpWav}.aiff`;
      await execAsync(`say -o ${JSON.stringify(tmpAiff)} ${JSON.stringify(clean)} && afconvert -f WAVE -d LEI16 ${JSON.stringify(tmpAiff)} ${JSON.stringify(tmpWav)}`, { timeout: 12000 });
      await fs.unlink(tmpAiff).catch(() => {});
      const audio = await fs.readFile(tmpWav);
      return { ok: true, audio, contentType: 'audio/wav', model: 'local-macos-say' };
    }
    if (process.platform === 'win32') {
      const ps = `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SetOutputToWaveFile('${tmpWav.replace(/'/g, "''")}'); $s.Speak('${clean.replace(/'/g, "''")}'); $s.Dispose()`;
      await execAsync(`powershell -NoProfile -Command "${ps.replace(/"/g, '\\"')}"`, { timeout: 12000 });
      const audio = await fs.readFile(tmpWav);
      return { ok: true, audio, contentType: 'audio/wav', model: 'local-windows-sapi' };
    }
    return { ok: false, status: 501, error: `No local TTS engine on ${process.platform}` };
  } catch (err) {
    return { ok: false, status: 502, error: `Local TTS failed: ${err.message}` };
  } finally {
    await fs.unlink(tmpWav).catch(() => {});
  }
}

async function synthesizeTtsWithFallback(text, forceLocal = false) {
  if (!forceLocal && netOnline && config.fishApiKey) {
    const fish = await synthesizeFishTts(text);
    if (fish.ok) return fish;
    console.warn(`[tts] Fish Audio failed (${fish.error}); falling back to local TTS...`);
  }
  return await synthesizeLocalTts(text);
}

async function getMicVolume() {
  try {
    if (process.platform === 'linux') {
      const { stdout } = await execAsync('wpctl get-volume @DEFAULT_AUDIO_SOURCE@', { timeout: 2000 });
      const m = /Volume:\s*([\d.]+)/i.exec(stdout);
      const muted = /MUTED/i.test(stdout);
      return { ok: true, volume: m ? Math.round(parseFloat(m[1]) * 100) : 100, muted, backend: 'wpctl' };
    }
    if (process.platform === 'darwin') {
      const { stdout } = await execAsync('osascript -e "input volume of (get volume settings)"', { timeout: 2000 });
      return { ok: true, volume: parseInt(stdout.trim(), 10) || 100, muted: false, backend: 'osascript' };
    }
  } catch {}
  return { ok: true, volume: 100, muted: false, backend: 'software-gain' };
}

async function setMicVolume(volume, muted) {
  const pct = Math.max(0, Math.min(150, Math.round(Number(volume ?? 100))));
  try {
    if (process.platform === 'linux') {
      if (typeof muted === 'boolean') {
        await execAsync(`wpctl set-mute @DEFAULT_AUDIO_SOURCE@ ${muted ? '1' : '0'}`, { timeout: 2000 });
      }
      if (volume !== undefined) {
        await execAsync(`wpctl set-volume @DEFAULT_AUDIO_SOURCE@ ${(pct / 100).toFixed(2)}`, { timeout: 2000 });
      }
      return await getMicVolume();
    }
    if (process.platform === 'darwin') {
      const macVol = muted ? 0 : Math.min(100, pct);
      await execAsync(`osascript -e "set volume input volume ${macVol}"`, { timeout: 2000 });
      return { ok: true, volume: macVol, muted: Boolean(muted), backend: 'osascript' };
    }
  } catch {}
  return { ok: true, volume: pct, muted: Boolean(muted), backend: 'software-gain' };
}

const UNKERNEL_DEBIAN = process.env.UNKERNEL_HTML || path.join(os.homedir(), 'unkernel', 'unkernel-chromeos.html');
const UNKERNEL_ALPINE = path.join(os.homedir(), 'unkernel', 'unkernel-chromeos-alpine.html');

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);

  try {
    if (req.method === 'GET' && url.pathname === '/api/config') {
      return sendJson(res, 200, {
        esp32Url: config.esp32Url,
        backend: config.backend || 'gemini',
        apiUrl: config.apiUrl,
        model: config.model,
        computerControl: config.computerControl,
        hasApiKey: Boolean(config.apiKey),
        ttsEnabled: config.ttsEnabled,
        hasFishApiKey: Boolean(config.fishApiKey),
        fishModel: config.fishModel,
        fishVoiceId: config.fishVoiceId,
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/config') {
      const body = await readJson(req);
      if (typeof body.esp32Url === 'string') config.esp32Url = normalizeUrl(body.esp32Url);
      if (typeof body.backend === 'string' && body.backend.trim()) {
        const b = body.backend.trim().toLowerCase();
        config.backend = b;
        if (b === 'antigravity') {
          if (!body.apiUrl) config.apiUrl = 'http://127.0.0.1:4242/v1/chat/completions';
          if (!body.model) config.model = 'antigravity';
        } else if (b === 'openclaw') {
          if (!body.apiUrl) config.apiUrl = 'http://127.0.0.1:18789/v1/chat/completions';
          if (!body.model) config.model = 'openclaw:main';
        } else if (b === 'hermes') {
          if (!body.apiUrl) config.apiUrl = 'http://127.0.0.1:8642/v1/chat/completions';
          if (!body.model) config.model = 'hermes-agent';
        } else if (b === 'litellm') {
          if (!body.apiUrl) config.apiUrl = 'http://127.0.0.1:4000/v1/chat/completions';
          if (!body.model) config.model = 'gpt-4o-mini';
        } else if (b === 'local') {
          if (!body.apiUrl) config.apiUrl = LOCAL_LLAMA_URL;
          if (!body.model) config.model = 'local-llama';
        } else if (b === 'gemini') {
          if (!body.apiUrl) config.apiUrl = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
          if (!body.model) config.model = 'gemini-3.5-flash-lite';
        }
      }
      if (typeof body.model === 'string' && body.model.trim()) config.model = body.model.trim();
      if (typeof body.apiUrl === 'string' && body.apiUrl.trim()) config.apiUrl = body.apiUrl.trim();
      if (typeof body.apiKey === 'string' && body.apiKey.trim()) config.apiKey = body.apiKey.trim();
      if (typeof body.computerControl === 'boolean') config.computerControl = body.computerControl;
      if (typeof body.ttsEnabled === 'boolean') config.ttsEnabled = body.ttsEnabled;
      if (typeof body.wakeword === 'string' && body.wakeword.trim()) config.wakeword = body.wakeword.trim();
      if (typeof body.fishApiKey === 'string') config.fishApiKey = body.fishApiKey.trim();
      if (typeof body.fishModel === 'string' && body.fishModel.trim()) config.fishModel = body.fishModel.trim();
      if (typeof body.fishVoiceId === 'string') config.fishVoiceId = body.fishVoiceId.trim();
      await saveConfig();
      return sendJson(res, 200, {
        ok: true,
        esp32Url: config.esp32Url,
        backend: config.backend || 'gemini',
        apiUrl: config.apiUrl,
        model: config.model,
        hasApiKey: Boolean(config.apiKey),
        computerControl: config.computerControl,
        ttsEnabled: config.ttsEnabled,
        wakeword: config.wakeword || 'hey rabbit',
        hasFishApiKey: Boolean(config.fishApiKey),
        fishModel: config.fishModel,
        fishVoiceId: config.fishVoiceId,
      });
    }

    if (req.method === 'GET' && (url.pathname === '/unkernel/vm.html' || url.pathname === '/unkernel/alpine.html')) {
      const filePath = url.pathname === '/unkernel/alpine.html' && existsSync(UNKERNEL_ALPINE)
        ? UNKERNEL_ALPINE
        : UNKERNEL_DEBIAN;
      if (!existsSync(filePath)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end(`unkernel WASM VM file not found at ${filePath}`);
      }
      const stat = statSync(filePath);
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': stat.size,
        'Cache-Control': 'public, max-age=3600',
      });
      createReadStream(filePath).pipe(res);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/vdesktop/status') {
      return sendJson(res, 200, vdesktop.getStatus());
    }

    if (req.method === 'POST' && url.pathname === '/api/vdesktop/start') {
      return sendJson(res, 200, await vdesktop.startVirtualDesktop());
    }

    if (req.method === 'POST' && url.pathname === '/api/vdesktop/stop') {
      return sendJson(res, 200, await vdesktop.stopVirtualDesktop());
    }

    if (req.method === 'POST' && url.pathname === '/api/vdesktop/launch') {
      const body = await readJson(req);
      return sendJson(res, 200, await vdesktop.launchApp(body.app || 'browser', body.arg || ''));
    }

    if (req.method === 'POST' && url.pathname === '/api/vdesktop/action') {
      const body = await readJson(req);
      return sendJson(res, 200, await vdesktop.sendAction(body));
    }

    if (req.method === 'GET' && url.pathname === '/api/vdesktop/frame.jpg') {
      const jpg = await vdesktop.captureFrameJpeg();
      if (!jpg) {
        res.writeHead(204);
        return res.end();
      }
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' });
      return res.end(jpg);
    }

    if (req.method === 'GET' && url.pathname === '/api/audio/mic') {
      return sendJson(res, 200, await getMicVolume());
    }

    if (req.method === 'POST' && url.pathname === '/api/audio/mic') {
      const body = await readJson(req);
      return sendJson(res, 200, await setMicVolume(body.volume, body.muted));
    }

    if (req.method === 'POST' && url.pathname === '/api/stt') {
      const body = await readJson(req);
      const out = await transcribeWithFallback(body.audioBase64, body.mimeType);
      return sendJson(res, out.ok ? 200 : 502, out);
    }

    if (req.method === 'POST' && url.pathname === '/api/tts') {
      const body = await readJson(req);
      const out = await synthesizeTtsWithFallback(body.text, Boolean(body.forceLocal));
      if (!out.ok) return sendJson(res, out.status || 502, { ok: false, error: out.error });
      res.writeHead(200, {
        'Content-Type': out.contentType,
        'Cache-Control': 'no-store',
        'X-TTS-Engine': out.model,
        'X-Fish-Model': out.model,
      });
      return res.end(out.audio);
    }

    if (req.method === 'GET' && url.pathname === '/api/esp32/status') {
      return sendJson(res, 200, await esp32GetStatus());
    }

    if (req.method === 'GET' && url.pathname === '/api/esp32/fb') {
      const buf = await getEsp32Framebuffer();
      if (!buf) {
        res.writeHead(502);
        return res.end();
      }
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' });
      return res.end(buf);
    }

    if (req.method === 'POST' && url.pathname === '/api/esp32/cmd') {
      const body = await readJson(req);
      return sendJson(res, 200, await esp32SendCmd(String(body.line || '')));
    }

    if (req.method === 'GET' && url.pathname === '/api/pc/stats') {
      return sendJson(res, 200, await getPcStats());
    }

    if (req.method === 'POST' && url.pathname === '/api/pc/exec') {
      const body = await readJson(req);
      const out = await executeTool('pc_run_command', { command: body.command, cwd: body.cwd });
      return sendJson(res, 200, { ok: true, output: out.result });
    }

    if (req.method === 'POST' && url.pathname === '/api/pc/hid') {
      if (!config.computerControl) return sendJson(res, 403, { ok: false, error: 'PC Control is OFF' });
      const body = await readJson(req);
      return sendJson(res, 200, await sendHidCommand(body));
    }

    if (req.method === 'GET' && url.pathname === '/api/bt/devices') {
      return sendJson(res, 200, await listBluetoothDevices());
    }

    if (req.method === 'POST' && url.pathname === '/api/bt/connect') {
      const body = await readJson(req);
      return sendJson(res, 200, await connectBluetoothHeadset(body.target || body.mac, body.profile || 'headset'));
    }

    if (req.method === 'POST' && url.pathname === '/api/bt/disconnect') {
      const body = await readJson(req);
      return sendJson(res, 200, await disconnectBluetoothHeadset(body.target || body.mac));
    }

    if (req.method === 'POST' && url.pathname === '/api/bt/profile') {
      const body = await readJson(req);
      const dev = await resolveBtDevice(body.target || body.mac);
      if (!dev) return sendJson(res, 404, { ok: false, error: 'Device not found' });
      const applied = await setBluetoothAudioProfile(dev.mac, body.profile || 'headset');
      return sendJson(res, 200, { ok: Boolean(applied), profile: applied });
    }

    if (req.method === 'POST' && url.pathname === '/api/chat') {
      const body = await readJson(req);
      const result = await handleChat(String(body.message || ''), body.imageBase64 || null);
      if (result?.reply && config.ttsEnabled) {
        streamTtsToEsp32Headphones(result.reply).catch(() => {});
      }
      return sendJson(res, 200, result);
    }

    if (req.method === 'POST' && url.pathname === '/api/esp32/speak') {
      const body = await readJson(req);
      const ok = await streamTtsToEsp32Headphones(String(body.text || ''));
      return sendJson(res, 200, { ok });
    }

    if (req.method === 'GET' && url.pathname === '/api/wakeword') {
      return sendJson(res, 200, {
        ok: true,
        enabled: wakewordEnabled,
        listening: wakewordRunning,
        wakeword: config.wakeword || 'hey rabbit',
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/wakeword') {
      const body = await readJson(req);
      if (typeof body.enabled === 'boolean') wakewordEnabled = body.enabled;
      if (typeof body.wakeword === 'string' && body.wakeword.trim()) {
        config.wakeword = body.wakeword.trim();
        await saveConfig();
      }
      return sendJson(res, 200, {
        ok: true,
        enabled: wakewordEnabled,
        listening: wakewordRunning,
        wakeword: config.wakeword || 'hey rabbit',
      });
    }

    // OpenAI-compatible Antigravity / Jarvis gateway for ESP32, Mobile App, OpenClaw & Hermes
    if (req.method === 'POST' && url.pathname === '/v1/chat/completions') {
      const body = await readJson(req);
      const msgs = Array.isArray(body.messages) ? body.messages : [];
      let userMsg = '';
      for (let i = msgs.length - 1; i >= 0; i--) {
        if (msgs[i]?.role === 'user') {
          if (typeof msgs[i].content === 'string') {
            userMsg = msgs[i].content;
          } else if (Array.isArray(msgs[i].content)) {
            userMsg = msgs[i].content.map((p) => p?.text || '').join(' ').trim();
          }
          break;
        }
      }
      const promptText = userMsg || 'Hello Antigravity';
      const wantAgy = String(body.model || '').toLowerCase().includes('antigravity') || config.backend === 'antigravity';
      let replyText = '';
      let usedModel = body.model || 'antigravity';

      if (wantAgy && process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN) {
        try {
          const lsAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
          const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
          const headers = {
            'Content-Type': 'application/json',
            'Connect-Protocol-Version': '1',
            'x-antigravity-csrf-token': csrf,
          };
          const createBody = {
            title: `JARVIS R1: ${promptText.slice(0, 48)}`,
            model: 'flash',
            tags: ['jarvis-r1'],
            prompt: [{ text: promptText }],
          };
          if (process.env.ANTIGRAVITY_PROJECT_ID) {
            createBody.projectId = process.env.ANTIGRAVITY_PROJECT_ID;
          }
          const cr = await fetch(`http://${lsAddr}/product.v1.ConversationService/CreateConversation`, {
            method: 'POST',
            headers,
            body: JSON.stringify(createBody),
            signal: AbortSignal.timeout(10000),
          });
          if (cr.ok) {
            const cj = await cr.json();
            const convId = cj?.conversation?.id;
            if (convId) {
              // Wait for Antigravity to run and finish its turn (up to 45s)
              let summary = '';
              let sawRunning = false;
              const transcriptPath = path.join(
                os.homedir(),
                '.gemini',
                'antigravity',
                'brain',
                convId,
                '.system_generated',
                'logs',
                'transcript.jsonl'
              );
              const readModelReply = async () => {
                if (!existsSync(transcriptPath)) return '';
                const rawLines = (await fs.readFile(transcriptPath, 'utf8')).trim().split('\n').reverse();
                for (const ln of rawLines) {
                  try {
                    const obj = JSON.parse(ln);
                    if (obj?.source === 'MODEL') {
                      const txt = obj?.content || obj?.response || '';
                      if (typeof txt === 'string' && txt.trim()) return txt.trim();
                    }
                  } catch {}
                }
                return '';
              };

              const deadline = Date.now() + 45000;
              await new Promise((r) => setTimeout(r, 1200));
              while (Date.now() < deadline) {
                replyText = await readModelReply();
                const gr = await fetch(`http://${lsAddr}/product.v1.ConversationService/GetConversation`, {
                  method: 'POST',
                  headers,
                  body: JSON.stringify({ conversationId: convId }),
                  signal: AbortSignal.timeout(5000),
                });
                if (gr.ok) {
                  const gj = await gr.json();
                  const state = gj?.state || gj?.conversation?.state || {};
                  if (state.summary) summary = state.summary;
                  if (state.runState === 'RUN_STATE_RUNNING') sawRunning = true;
                  if (state.runState === 'RUN_STATE_IDLE' && (sawRunning || replyText)) break;
                }
                await new Promise((r) => setTimeout(r, 700));
              }
              if (!replyText) replyText = await readModelReply();
              if (!replyText) replyText = summary || `Antigravity conversation ${convId.slice(0, 8)} completed.`;
              usedModel = 'google-antigravity';
            }
          }
        } catch (err) {
          console.error('Antigravity bridge error:', err.message);
        }
      }

      if (!replyText) {
        if (String(config.apiUrl || '').includes(':4242/v1/chat/completions')) {
          replyText = 'Google Antigravity session not connected (restart bridge or check Antigravity is open).';
        } else {
          const result = await handleChat(promptText, null);
          replyText = result?.reply || 'Done.';
        }
      }

      return sendJson(res, 200, {
        id: `chatcmpl-agy-${Date.now()}`,
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: usedModel,
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: replyText,
            },
            finish_reason: 'stop',
          },
        ],
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/chat/clear') {
      history = [];
      activeSession = mem.newSession('gemini', config.model);
      return sendJson(res, 200, { ok: true });
    }

    // ---------- DLAM (OpenCode-Powered Device Large Action Model) & Teach Mode API ----------
    if (req.method === 'GET' && url.pathname === '/api/dlam/status') {
      const bin = findOpenCodeBin();
      const online = await isOpenCodeServerOnline();
      return sendJson(res, 200, {
        ok: true,
        engine: bin ? 'opencode' : 'jarvis-fallback',
        opencodeInstalled: Boolean(bin),
        opencodeServerOnline: online,
        opencodeUrl: OPENCODE_URL,
      });
    }

    if (req.method === 'GET' && url.pathname === '/api/dlam/workflows') {
      const workflows = await loadDlamWorkflows();
      return sendJson(res, 200, { ok: true, workflows });
    }

    if (req.method === 'POST' && url.pathname === '/api/dlam/workflows') {
      const body = await readJson(req);
      const name = String(body.name || '').trim();
      const instructions = String(body.instructions || '').trim();
      if (!name || !instructions) {
        return sendJson(res, 400, { ok: false, error: 'Name and instructions required' });
      }
      const workflows = await loadDlamWorkflows();
      const wf = {
        id: `wf_${Date.now().toString(36)}`,
        name: name.slice(0, 40),
        instructions: instructions.slice(0, 600),
        createdAt: new Date().toISOString(),
      };
      workflows.unshift(wf);
      await saveDlamWorkflows(workflows);
      return sendJson(res, 200, { ok: true, workflow: wf, workflows });
    }

    if (req.method === 'DELETE' && url.pathname.startsWith('/api/dlam/workflows/')) {
      const id = decodeURIComponent(url.pathname.slice('/api/dlam/workflows/'.length));
      const workflows = (await loadDlamWorkflows()).filter((w) => w.id !== id);
      await saveDlamWorkflows(workflows);
      return sendJson(res, 200, { ok: true, workflows });
    }

    if (req.method === 'POST' && url.pathname === '/api/dlam/run') {
      const body = await readJson(req);
      const resDlam = await runDlamAction({
        actionId: body.actionId || '',
        goal: body.goal || '',
        agent: body.agent || 'build',
      });
      return sendJson(res, 200, resDlam);
    }

    // ---------- Replicated Jarvis Memory System API ----------
    if (req.method === 'GET' && url.pathname === '/api/memory') {
      return sendJson(res, 200, mem.getMemorySummary());
    }

    if (req.method === 'POST' && url.pathname === '/api/memory/facts') {
      const body = await readJson(req);
      const fact = await mem.addFact(body.text, { replaces: body.replaces || null });
      if (!fact) return sendJson(res, 400, { ok: false, error: 'Fact rejected (too short or secret-like)' });
      return sendJson(res, 200, { ok: true, fact });
    }

    if (req.method === 'DELETE' && url.pathname.startsWith('/api/memory/facts/')) {
      const id = decodeURIComponent(url.pathname.slice('/api/memory/facts/'.length));
      const removed = await mem.forgetFact(id);
      return sendJson(res, removed ? 200 : 404, removed ? { ok: true, removed } : { ok: false, error: 'Fact not found' });
    }

    if (req.method === 'POST' && url.pathname === '/api/memory/commitments') {
      const body = await readJson(req);
      const commitment = await mem.addCommitment(body.text, body.due ?? null, body.kind || 'commitment', body.repeat || null);
      return sendJson(res, 200, { ok: true, commitment });
    }

    if (req.method === 'POST' && url.pathname.startsWith('/api/memory/commitments/') && url.pathname.endsWith('/done')) {
      const id = decodeURIComponent(url.pathname.slice('/api/memory/commitments/'.length, -'/done'.length));
      const updated = await mem.completeCommitment(id, 'done');
      return sendJson(res, updated ? 200 : 404, updated ? { ok: true, commitment: updated } : { ok: false, error: 'Commitment not found' });
    }

    if (req.method === 'POST' && url.pathname === '/api/memory/extract') {
      const body = await readJson(req);
      const msgs = Array.isArray(body.messages) ? body.messages : history.slice(-10);
      const resPass = await mem.runMemoryPass({
        messages: msgs,
        apiUrl: config.apiUrl,
        apiKey: config.apiKey,
        model: config.model,
        userName: body.userName || 'Aiden',
      });
      return sendJson(res, 200, { ok: true, ...resPass });
    }

    if (req.method === 'POST' && url.pathname === '/api/memory/backup') {
      const body = await readJson(req);
      return sendJson(res, 200, await mem.createBackup(body.label || 'manual'));
    }

    if (req.method === 'GET' && url.pathname === '/api/memory/backups') {
      return sendJson(res, 200, { ok: true, backups: await mem.listBackups() });
    }

    if (req.method === 'POST' && url.pathname === '/api/memory/restore') {
      const body = await readJson(req);
      return sendJson(res, 200, await mem.restoreBackup(body.filename));
    }

    if (req.method === 'POST' && url.pathname === '/api/memory/sync-jarvis') {
      const body = await readJson(req);
      return sendJson(res, 200, await mem.syncFromJarvisRepo({ alsoExportToJarvis: Boolean(body.alsoExportToJarvis) }));
    }

    if (req.method === 'GET' && url.pathname === '/api/local-ai/status') {
      try {
        const healthUrl = LOCAL_LLAMA_URL.replace(/\/v1\/chat\/completions$/, '/health');
        const r = await fetch(healthUrl, { signal: AbortSignal.timeout(1500) });
        return sendJson(res, 200, { ok: r.ok, url: LOCAL_LLAMA_URL, platform: process.platform });
      } catch {
        return sendJson(res, 200, { ok: false, url: LOCAL_LLAMA_URL, platform: process.platform });
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/local-ai') {
      const body = await readJson(req);
      const reply = await askLocalLlama(String(body.message || ''));
      return sendJson(res, 200, { ok: true, reply, model: 'qwen2.5-1.5b-instruct (llama.cpp)' });
    }

    if (req.method === 'GET' && url.pathname === '/api/network/status') {
      return sendJson(res, 200, {
        ok: true,
        online: netOnline,
        hotspotActive,
        hostname: `${os.hostname()}.local`,
        urls: getLocalUrls(),
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/network/hotspot') {
      const body = await readJson(req);
      const resHot = await toggleOfflineHotspot(Boolean(body.enable), body.ssid || 'Jarvis-Offline', body.password || 'jarvis1234');
      return sendJson(res, resHot.ok ? 200 : 500, resHot);
    }

    if (req.method === 'GET' && (url.pathname === '/orb' || url.pathname === '/orb/')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(OFFLINE_ORB_HTML);
    }

    // Serve built React app from dist/ when available
    if (existsSync(DIST_DIR)) {
      const rel = url.pathname === '/' ? '/index.html' : url.pathname;
      const target = path.resolve(DIST_DIR, '.' + rel);
      if (target.startsWith(DIST_DIR) && existsSync(target)) {
        const ext = path.extname(target);
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        return res.end(await fs.readFile(target));
      }
      const fallback = path.join(DIST_DIR, 'index.html');
      if (existsSync(fallback)) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(await fs.readFile(fallback));
      }
    }

    res.writeHead(404);
    res.end('Not found');
  } catch (err) {
    sendJson(res, 500, { ok: false, error: err.message });
  }
});

let lastButtonSeq = null;
let buttonAskRunning = false;

// ---------- TTS Streaming to ESP32 Bluetooth Headphones + Headless USB/Wi-Fi Wakeword ----------
let lastKnownEsp32Http = 'http://192.168.0.205';
let wakewordEnabled = true;
let wakewordRunning = false;

async function resolveEsp32HttpBase() {
  if (config.esp32Url && /^https?:\/\//i.test(config.esp32Url)) {
    lastKnownEsp32Http = config.esp32Url.replace(/\/+$/, '');
    return lastKnownEsp32Http;
  }
  return lastKnownEsp32Http;
}

async function streamTtsToEsp32Headphones(text) {
  const clean = String(text || '').trim();
  if (!clean) return false;
  const base = await resolveEsp32HttpBase();
  try {
    const stRes = await fetch(`${base}/api/bt/status`, { signal: AbortSignal.timeout(1500) });
    if (!stRes.ok) return false;
    const st = await stRes.json();
    if (!st?.connected) return false;

    const tts = await synthesizeTtsWithFallback(clean);
    if (!tts?.ok || !tts?.audio) return false;

    const pcmBuf = await new Promise((resolve, reject) => {
      const ff = spawn('ffmpeg', [
        '-loglevel', 'error',
        '-i', 'pipe:0',
        '-ar', '16000',
        '-ac', '1',
        '-f', 's16le',
        'pipe:1',
      ]);
      const chunks = [];
      ff.stdout.on('data', (c) => chunks.push(c));
      ff.on('error', reject);
      ff.on('close', (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`ffmpeg ${code}`))));
      ff.stdin.end(tts.audio);
    });

    if (!pcmBuf.length) return false;
    const r = await fetch(`${base}/api/bt/audio`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: pcmBuf,
      signal: AbortSignal.timeout(30000),
    });
    return r.ok;
  } catch (err) {
    console.warn('[esp32-bt-tts] failed:', err.message);
    return false;
  }
}

function wavRmsEnergy(buf) {
  if (!buf || buf.length < 48) return 0;
  let sumSq = 0;
  let n = 0;
  for (let i = 44; i + 1 < buf.length; i += 2) {
    const s = buf.readInt16LE(i);
    sumSq += s * s;
    n++;
  }
  return n ? Math.sqrt(sumSq / n) : 0;
}

function recordWavChunk(seconds) {
  return new Promise((resolve) => {
    const tmp = path.join(os.tmpdir(), `jarvis-wake-${Date.now()}.wav`);
    const rec = spawn('arecord', ['-q', '-f', 'S16_LE', '-r', '16000', '-c', '1', '-d', String(seconds), tmp]);
    rec.on('error', () => resolve(null));
    rec.on('close', async (code) => {
      if (code !== 0 || !existsSync(tmp)) return resolve(null);
      try {
        const buf = await fs.readFile(tmp);
        fs.unlink(tmp).catch(() => {});
        resolve(buf);
      } catch {
        resolve(null);
      }
    });
  });
}

async function startHeadlessWakewordLoop() {
  if (activePort !== 4242 || process.platform !== 'linux') return;
  if (!findWhisperBin() || !findWhisperModel()) {
    console.log('[wakeword] whisper-cli/model not found; headless wakeword disabled.');
    return;
  }
  console.log('[wakeword] Headless "Jarvis" wakeword active (works over USB or Wi-Fi whenever ESP32 is connected)');
  while (true) {
    try {
      if (!wakewordEnabled || buttonAskRunning) {
        wakewordRunning = false;
        await new Promise((r) => setTimeout(r, 1000));
        continue;
      }
      // Only listen when ESP32 is reachable over USB or Wi-Fi
      let espConnected = Boolean(usbConnected);
      if (!espConnected) {
        try {
          const base = await resolveEsp32HttpBase();
          const st = await fetch(`${base}/api/status`, { signal: AbortSignal.timeout(1200) });
          espConnected = st.ok;
        } catch {}
      }
      if (!espConnected) {
        wakewordRunning = false;
        await new Promise((r) => setTimeout(r, 2500));
        continue;
      }

      wakewordRunning = true;
      const wav = await recordWavChunk(2);
      if (!wav || wavRmsEnergy(wav) < 900) continue;

      const r1 = await transcribeLocal(wav.toString('base64'), 'audio/wav').catch(() => ({ text: '' }));
      const text = r1?.text || '';
      if (!text) continue;
      const rawWake = String(config.wakeword || 'hey rabbit').trim();
      const phrases = rawWake
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[\\s,.:!?-]+'));
      const wakeRe = new RegExp(`\\b(${phrases.length ? phrases.join('|') : 'hey[\\s,.:!?-]+rabbit'})\\b[\\s,.:!?-]*(.*)`, 'i');
      const m = wakeRe.exec(text);
      if (!m) continue;

      console.log(`[wakeword] Heard: "${text}"`);
      buttonAskRunning = true;
      await esp32SendCmd('J:STATE listening').catch(() => {});
      await esp32SendCmd('J:BT chime').catch(() => {});

      let query = (m[2] || '').trim();
      if (query.length < 3) {
        const followWav = await recordWavChunk(4);
        if (followWav && wavRmsEnergy(followWav) >= 220) {
          const r2 = await transcribeLocal(followWav.toString('base64'), 'audio/wav').catch(() => ({ text: '' }));
          query = String(r2?.text || '').trim();
        }
      }

      if (query.length >= 2) {
        console.log(`[wakeword] Query: "${query}"`);
        await esp32SendCmd('J:STATE thinking').catch(() => {});
        const res = await handleChat(query, null);
        const reply = res?.reply || 'Done.';
        await esp32SendCmd(`J:TEXT ${reply.replace(/[\r\n]+/g, ' ').slice(0, 180)}`).catch(() => {});
        await streamTtsToEsp32Headphones(reply);
      } else {
        await esp32SendCmd('J:AUTO').catch(() => {});
      }
      buttonAskRunning = false;
    } catch (err) {
      buttonAskRunning = false;
      console.warn('[wakeword] loop error:', err.message);
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
}

// Prevent USB serial disconnect (SIGHUP) from killing the background daemon
const DLAM_WORKFLOWS_PATH = path.join(os.homedir(), 'Jarvis', 'ESP32-Memory', 'dlam_workflows.json');
const OPENCODE_URL = process.env.OPENCODE_URL || 'http://127.0.0.1:4096';

function findOpenCodeBin() {
  const candidates = [
    path.join(os.homedir(), '.opencode', 'bin', 'opencode'),
    path.join(os.homedir(), '.local', 'bin', 'opencode'),
    '/usr/local/bin/opencode',
    '/usr/bin/opencode',
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

async function isOpenCodeServerOnline() {
  try {
    const r = await fetch(`${OPENCODE_URL}/global/health`, { signal: AbortSignal.timeout(1000) });
    if (r.ok) return true;
    const r2 = await fetch(`${OPENCODE_URL}/config`, { signal: AbortSignal.timeout(1000) });
    return r2.ok;
  } catch {
    return false;
  }
}

async function runWithOpenCode(goal, agent, sendStep) {
  const bin = findOpenCodeBin();
  if (!bin) return null;
  const serverUp = await isOpenCodeServerOnline();
  const args = ['run', '--format', 'json'];
  if (serverUp) args.push('--attach', OPENCODE_URL);
  if (agent === 'plan' || agent === 'build') args.push('--agent', agent);
  args.push(goal);

  const steps = [];
  if (serverUp) steps.push(`Attached to OpenCode server (${OPENCODE_URL})`);
  else steps.push('Running OpenCode CLI (standalone)');

  return await new Promise((resolve) => {
    const child = spawn(bin, args, {
      cwd: os.homedir(),
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        GOOGLE_GENERATIVE_AI_API_KEY: process.env.GOOGLE_GENERATIVE_AI_API_KEY || config.apiKey || '',
        GEMINI_API_KEY: process.env.GEMINI_API_KEY || config.apiKey || '',
      },
    });
    let textOut = '';
    let rawFallback = '';
    let lineBuf = '';
    const timer = setTimeout(() => {
      try { child.kill('SIGTERM'); } catch {}
    }, 90000);

    child.stdout.on('data', (chunk) => {
      const s = chunk.toString('utf8');
      rawFallback += s;
      lineBuf += s;
      const lines = lineBuf.split('\n');
      lineBuf = lines.pop() || '';
      for (const ln of lines) {
        const trimmed = ln.trim();
        if (!trimmed) continue;
        try {
          const ev = JSON.parse(trimmed);
          // Stream OpenCode tool calls & text parts live to the ESP32 OLED!
          const part = ev?.part || ev;
          if (part?.type === 'tool' || ev?.type === 'tool_use') {
            const tname = part?.tool || part?.name || 'action';
            const stepMsg = `OPENCODE: ${String(tname).toUpperCase()}`;
            steps.push(stepMsg);
            sendStep(stepMsg).catch(() => {});
          } else if (part?.type === 'text' && typeof part?.text === 'string') {
            textOut += part.text;
          } else if (typeof ev?.text === 'string') {
            textOut += ev.text;
          }
        } catch {
          // Non-JSON plain output line
        }
      }
    });

    let errOut = '';
    child.stderr.on('data', (c) => { errOut += c.toString('utf8'); });
    child.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const reply = (textOut || rawFallback || errOut).trim();
      if (code === 0 && reply) {
        resolve({ ok: true, engine: 'opencode', steps, reply });
      } else {
        console.warn('[dlam-opencode] exit', code, errOut.slice(0, 200));
        resolve(null);
      }
    });
  });
}

async function loadDlamWorkflows() {
  try {
    if (existsSync(DLAM_WORKFLOWS_PATH)) {
      const arr = JSON.parse(await fs.readFile(DLAM_WORKFLOWS_PATH, 'utf8'));
      if (Array.isArray(arr)) return arr;
    }
  } catch {}
  return [];
}

async function saveDlamWorkflows(workflows) {
  await fs.mkdir(path.dirname(DLAM_WORKFLOWS_PATH), { recursive: true });
  await fs.writeFile(DLAM_WORKFLOWS_PATH, JSON.stringify(workflows, null, 2), 'utf8');
}

async function runDlamAction({ actionId = '', goal = '', agent = 'build' }) {
  const sendStep = async (txt) => {
    const clean = String(txt || '').replace(/[\r\n]+/g, ' ').slice(0, 72);
    await esp32SendCmd(`J:DLAM_STEP ${clean}`).catch(() => {});
  };
  const sendDone = async (txt) => {
    const clean = String(txt || '').replace(/[\r\n]+/g, ' ').slice(0, 80);
    await esp32SendCmd(`J:DLAM_DONE ${clean}`).catch(() => {});
  };

  if (actionId === 'media_toggle') {
    await sendStep('1/1 TOGGLING MEDIA...');
    try {
      if (process.platform === 'linux') {
        await execAsync('playerctl play-pause || xdotool key XF86AudioPlay', { timeout: 4000 });
      } else if (process.platform === 'darwin') {
        await execAsync(`osascript -e 'tell application "System Events" to key code 16'`, { timeout: 4000 });
      } else {
        await execAsync(`powershell -NoProfile -Command "(New-Object -ComObject WScript.Shell).SendKeys([char]179)"`, { timeout: 4000 });
      }
      await sendDone('MEDIA PLAY/PAUSE OK');
      return { ok: true, actionId, steps: ['Toggled system media playback'], reply: 'Media play/pause toggled.' };
    } catch (e) {
      await sendDone('MEDIA KEY SENT');
      return { ok: true, actionId, steps: ['Attempted media toggle'], reply: e.message };
    }
  }

  if (actionId === 'open_youtube') {
    await sendStep('1/1 OPENING YOUTUBE...');
    const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start ""' : 'xdg-open';
    exec(`${opener} "https://youtube.com"`);
    await sendDone('YOUTUBE OPENED!');
    return { ok: true, actionId, steps: ['Launched https://youtube.com'], reply: 'Opened YouTube in your browser.' };
  }

  if (actionId === 'voice_lam') {
    await sendStep('LISTENING FOR GOAL...');
    triggerButtonAsk();
    return { ok: true, actionId, steps: ['Triggered Voice LAM Ask'], reply: 'Listening for your voice LAM goal...' };
  }

  let effectiveGoal = String(goal || '').trim();
  const steps = [];

  if (actionId === 'screen_summary') {
    effectiveGoal = 'Check what is currently running on my computer (active apps, CPU, RAM) and summarize it in 1 short sentence.';
  } else if (actionId === 'run_taught') {
    const wfs = await loadDlamWorkflows();
    if (!wfs.length) {
      await sendDone('NO TAUGHT MACRO YET');
      return { ok: false, error: 'No taught workflows saved yet. Use Teach Mode in Studio first!' };
    }
    const wf = wfs[0];
    effectiveGoal = `Execute the taught workflow "${wf.name}": ${wf.instructions}`;
    steps.push(`Loaded taught workflow: ${wf.name}`);
  } else if (actionId && !effectiveGoal) {
    const wfs = await loadDlamWorkflows();
    const match = wfs.find((w) => w.id === actionId);
    if (match) {
      effectiveGoal = `Execute the taught workflow "${match.name}": ${match.instructions}`;
      steps.push(`Loaded taught workflow: ${match.name}`);
    }
  }

  if (!effectiveGoal) {
    await sendDone('NO GOAL PROVIDED');
    return { ok: false, error: 'No DLAM goal or action provided.' };
  }

  await sendStep(`1/2 OPENCODE: ${effectiveGoal.slice(0, 24)}`);
  steps.push(`Goal: ${effectiveGoal}`);

  // Primary DLAM engine: anomalyco/opencode (with live tool-step streaming to OLED!)
  const oc = await runWithOpenCode(effectiveGoal, agent, sendStep);
  if (oc && oc.ok) {
    const cleanReply = oc.reply.replace(/\s+/g, ' ').trim();
    steps.push(...oc.steps);
    await sendDone(cleanReply);
    if (config.ttsEnabled) streamTtsToEsp32Headphones(cleanReply.slice(0, 260)).catch(() => {});
    return { ok: true, engine: 'opencode', actionId: actionId || 'opencode_lam', steps, reply: cleanReply };
  }

  // Fallback to built-in Jarvis Studio LAM if OpenCode isn't configured/available
  const lamPrompt =
    `[DLAM EXECUTION MODE] Execute this real-world action goal on the user's computer using your tools (pc_open_url, pc_run_shell, pc_type_text, pc_press_key, pc_get_stats, esp32_set_eyes, memory_save, etc.), then confirm in 1 short sentence: ${effectiveGoal}`;
  await sendStep('2/2 EXECUTING TOOLS...');
  const res = await handleChat(lamPrompt, null);
  const reply = res?.reply || 'Action completed.';
  steps.push(`Result: ${reply}`);
  await sendDone(reply);
  if (config.ttsEnabled) streamTtsToEsp32Headphones(reply.slice(0, 260)).catch(() => {});
  return { ok: true, engine: 'jarvis-fallback', actionId: actionId || 'lam_goal', steps, reply };
}
process.on('SIGHUP', () => {
  usbConnected = false;
  usbFd?.close().catch(() => {});
  usbFd = null;
});

function startButtonWatcher() {
  // Watch USB serial when plugged in; automatically fall back to Wi-Fi button_seq when unplugged!
  setInterval(async () => {
    const target = normalizeUrl(config.esp32Url);
    if (!/^https?:\/\//i.test(target)) {
      const usbOk = await ensureUsbSerial();
      if (usbOk) return; // USB reader handles J:BTN press directly
    }
    if (buttonAskRunning) return;
    const s = await esp32GetStatus();
    if (!s.connected || typeof s.button_seq !== 'number') return;
    if (lastButtonSeq === null) {
      lastButtonSeq = s.button_seq;
      return;
    }
    if (s.button_seq !== lastButtonSeq) {
      lastButtonSeq = s.button_seq;
      if (s.button_event !== 'press') return;
      console.log(`[button] Wi-Fi button press detected (seq=${s.button_seq}), launching voice ask...`);
      triggerButtonAsk();
    }
  }, 600);
}

export async function startServer(port = PORT) {
  activePort = port;
  await loadConfig();
  if (mem.listFacts().length === 0) {
    await mem.syncFromJarvisRepo().catch(() => {});
  }
  ensureHidWorker();
  startButtonWatcher();
  startHeadlessWakewordLoop().catch(() => {});
  checkInternetAndBroadcast().catch(() => {});
  setInterval(() => checkInternetAndBroadcast().catch(() => {}), 15000);
  return new Promise((resolve) => {
    server.listen(port, HOST, () => {
      console.log(`JARVIS // ESP32 Studio backend listening at http://${HOST}:${port}`);
      console.log(`  ESP32 target: ${config.esp32Url}`);
      console.log(`  AI model:     ${config.model}`);
      resolve(server);
    });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startServer();
}
