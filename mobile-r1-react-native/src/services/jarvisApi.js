export function normalizeBaseUrl(raw) {
  let s = String(raw || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  return s;
}

async function fetchWithTimeout(url, opts = {}, ms = 2500) {
  if (typeof AbortController === 'undefined') {
    return fetch(url, opts);
  }
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

export function btGetStatus() {
  try {
    if (typeof window !== 'undefined' && window.JarvisBT && typeof window.JarvisBT.status === 'function') {
      const parsed = JSON.parse(String(window.JarvisBT.status() || '{}'));
      if (parsed && typeof parsed === 'object') {
        return {
          available: Boolean(parsed.available),
          connected: Boolean(parsed.connected),
          name: String(parsed.name || ''),
          mac: String(parsed.mac || ''),
        };
      }
    }
  } catch {}
  return { available: false, connected: false, name: '', mac: '' };
}

export function btListPaired() {
  try {
    if (typeof window !== 'undefined' && window.JarvisBT && typeof window.JarvisBT.listPaired === 'function') {
      const parsed = JSON.parse(String(window.JarvisBT.listPaired() || '[]'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

export function btConnect(mac) {
  try {
    if (typeof window !== 'undefined' && window.JarvisBT && typeof window.JarvisBT.connect === 'function') {
      window.JarvisBT.connect(String(mac || ''));
      return true;
    }
  } catch {}
  return false;
}

export function btDisconnect() {
  try {
    if (typeof window !== 'undefined' && window.JarvisBT && typeof window.JarvisBT.disconnect === 'function') {
      window.JarvisBT.disconnect();
      return true;
    }
  } catch {}
  return false;
}

export function usbGetStatus() {
  try {
    if (typeof window !== 'undefined' && window.JarvisUSB && typeof window.JarvisUSB.status === 'function') {
      const parsed = JSON.parse(String(window.JarvisUSB.status() || '{}'));
      if (parsed && typeof parsed === 'object') {
        return {
          available: Boolean(parsed.available),
          connected: Boolean(parsed.connected),
          name: String(parsed.name || ''),
        };
      }
    }
  } catch {}
  return { available: false, connected: false, name: '' };
}

export function usbListDevices() {
  try {
    if (typeof window !== 'undefined' && window.JarvisUSB && typeof window.JarvisUSB.listDevices === 'function') {
      const parsed = JSON.parse(String(window.JarvisUSB.listDevices() || '[]'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

export function usbConnect(deviceId = 0) {
  try {
    if (typeof window !== 'undefined' && window.JarvisUSB && typeof window.JarvisUSB.connect === 'function') {
      window.JarvisUSB.connect(Number(deviceId || 0));
      return true;
    }
  } catch {}
  return false;
}

export function usbSetStream(on) {
  try {
    if (typeof window !== 'undefined' && window.JarvisUSB && typeof window.JarvisUSB.setStream === 'function') {
      window.JarvisUSB.setStream(Boolean(on));
      return true;
    }
  } catch {}
  return false;
}

export function usbGetFrameSeq() {
  try {
    if (typeof window !== 'undefined' && window.JarvisUSB && typeof window.JarvisUSB.getFrameSeq === 'function') {
      return Number(window.JarvisUSB.getFrameSeq() || 0);
    }
  } catch {}
  return 0;
}

export function usbReadLatestFb() {
  try {
    if (typeof window !== 'undefined' && window.JarvisUSB && typeof window.JarvisUSB.getLastFb === 'function') {
      const raw = String(window.JarvisUSB.getLastFb() || '');
      if (raw.startsWith('B64:')) return decodeBase64Fb(raw.slice(4));
      if (raw.startsWith('RLE:')) return decodeRleFbHex(raw.slice(4));
      return decodeRleFbHex(raw);
    }
  } catch {}
  return null;
}

export function usbDisconnect() {
  try {
    if (typeof window !== 'undefined' && window.JarvisUSB && typeof window.JarvisUSB.disconnect === 'function') {
      window.JarvisUSB.disconnect();
      return true;
    }
  } catch {}
  return false;
}

export async function esp32Cmd(esp32Url, cmd) {
  // 1. Prefer direct USB OTG UART when plugged in (zero Bluetooth, zero Wi-Fi needed!)
  try {
    const ust = usbGetStatus();
    if (ust.connected && window.JarvisUSB && typeof window.JarvisUSB.send === 'function') {
      const ok = window.JarvisUSB.send(String(cmd || ''));
      if (ok) return { ok: true, transport: 'usb' };
    }
  } catch {}

  // 2. Next prefer direct Bluetooth SPP when connected on Android (works 100% offline!)
  try {
    const st = btGetStatus();
    if (st.connected && window.JarvisBT && typeof window.JarvisBT.send === 'function') {
      const ok = window.JarvisBT.send(String(cmd || ''));
      if (ok) return { ok: true, transport: 'bluetooth' };
    }
  } catch {}

  const base = normalizeBaseUrl(esp32Url);
  if (!base) return { ok: false, error: 'No ESP32 USB, BT, or Wi-Fi connection' };
  try {
    const res = await fetchWithTimeout(`${base}/api/cmd`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cmd }),
    }, 2500);
    return await res.json();
  } catch (err) {
    return { ok: false, error: err?.message || 'Timeout' };
  }
}

export function decodeRleFbHex(hex) {
  if (!hex || hex.length < 4) return null;
  const out = new Uint8Array(1024);
  let pos = 0;
  for (let i = 0; i + 3 < hex.length && pos < 1024; i += 4) {
    const run = parseInt(hex.slice(i, i + 2), 16);
    const val = parseInt(hex.slice(i + 2, i + 4), 16);
    if (Number.isNaN(run) || Number.isNaN(val)) break;
    for (let r = 0; r < run && pos < 1024; r++) {
      out[pos++] = val;
    }
  }
  return pos > 0 ? out : null;
}

export function decodeBase64Fb(b64) {
  try {
    const bin = atob(b64);
    if (bin.length !== 1024) return null;
    const out = new Uint8Array(1024);
    for (let i = 0; i < 1024; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

export async function esp32FetchFb(esp32Url) {
  // 1. Prefer USB OTG UART live OLED mirror when plugged in (zero BT/Wi-Fi needed!)
  try {
    const ust = usbGetStatus();
    if (ust.connected && window.JarvisUSB && typeof window.JarvisUSB.send === 'function') {
      window.JarvisUSB.send('J:FB64');
      if (typeof window.JarvisUSB.getLastFb === 'function') {
        const raw = String(window.JarvisUSB.getLastFb() || '');
        let fb = null;
        if (raw.startsWith('B64:')) fb = decodeBase64Fb(raw.slice(4));
        else if (raw.startsWith('RLE:')) fb = decodeRleFbHex(raw.slice(4));
        else fb = decodeRleFbHex(raw);
        if (fb) return { fb, transport: 'usb' };
      }
      return { fb: null, transport: 'usb' };
    }
  } catch {}

  // 2. Prefer Bluetooth SPP live OLED mirror when connected (works 100% offline!)
  try {
    const st = btGetStatus();
    if (st.connected && window.JarvisBT && typeof window.JarvisBT.send === 'function') {
      window.JarvisBT.send('J:FB64');
      if (typeof window.JarvisBT.getLastFb === 'function') {
        const raw = String(window.JarvisBT.getLastFb() || '');
        let fb = null;
        if (raw.startsWith('B64:')) fb = decodeBase64Fb(raw.slice(4));
        else if (raw.startsWith('RLE:')) fb = decodeRleFbHex(raw.slice(4));
        else fb = decodeRleFbHex(raw);
        if (fb) return { fb, transport: 'bluetooth' };
      }
      return { fb: null, transport: 'bluetooth' };
    }
  } catch {}

  // 2. Fallback to Wi-Fi /api/fb raw 1024-byte SSD1306 framebuffer
  const base = normalizeBaseUrl(esp32Url);
  if (!base) return { fb: null, transport: 'offline' };
  try {
    const res = await fetchWithTimeout(`${base}/api/fb`, {}, 1500);
    if (!res.ok) return { fb: null, transport: 'offline' };
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length === 1024) return { fb: buf, transport: 'wifi' };
  } catch {}
  return { fb: null, transport: 'offline' };
}

export async function esp32Status(esp32Url) {
  const usb = usbGetStatus();
  if (usb.connected) {
    return { connected: true, transport: 'usb', ip: `USB OTG: ${usb.name || 'UART 115200'}` };
  }
  const bt = btGetStatus();
  if (bt.connected) {
    return { connected: true, transport: 'bluetooth', ip: `BT: ${bt.name || bt.mac}` };
  }
  const base = normalizeBaseUrl(esp32Url);
  if (!base) return { connected: false };
  try {
    const res = await fetchWithTimeout(`${base}/api/status`, {}, 2500);
    if (!res.ok) return { connected: false };
    const data = await res.json();
    return { connected: true, transport: 'wifi', ...data };
  } catch {
    return { connected: false };
  }
}

export async function esp32SetBackend(esp32Url, backend, apiUrl, model, apiKey) {
  const usb = usbGetStatus();
  try {
    if (usb.connected && window.JarvisUSB && typeof window.JarvisUSB.send === 'function') {
      window.JarvisUSB.send(`J:BACKEND ${backend}`);
    }
  } catch {}
  const bt = btGetStatus();
  try {
    if (bt.connected && window.JarvisBT && typeof window.JarvisBT.send === 'function') {
      window.JarvisBT.send(`J:BACKEND ${backend}`);
    }
  } catch {}
  const localOk = usb.connected || bt.connected;
  const base = normalizeBaseUrl(esp32Url);
  if (!base) return { ok: localOk };
  try {
    const payload = { backend };
    if (apiUrl) payload.api_url = apiUrl;
    if (model) payload.model = model;
    if (apiKey) payload.api_key = apiKey;
    const res = await fetchWithTimeout(`${base}/api/ai/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }, 2500);
    return await res.json();
  } catch (err) {
    return { ok: bt.connected, error: err?.message || 'Timeout' };
  }
}

const PHONE_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'phone_open_app',
      description: 'Open an installed Android app on the user phone by name or package (e.g. youtube, spotify, settings, camera).',
      parameters: { type: 'object', properties: { app: { type: 'string' } }, required: ['app'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'phone_open_url',
      description: 'Open a website URL in the phone browser.',
      parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'phone_set_volume',
      description: 'Set phone media volume percentage (0 to 100).',
      parameters: { type: 'object', properties: { percent: { type: 'integer' } }, required: ['percent'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'phone_media_toggle',
      description: 'Play or pause music/media on the phone.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'phone_flashlight',
      description: 'Turn the phone camera flashlight on or off.',
      parameters: { type: 'object', properties: { on: { type: 'boolean' } }, required: ['on'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'phone_info',
      description: 'Get phone battery percentage, media volume, and Android model.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'esp32_cmd',
      description: 'Send a command to the connected ESP32 R1 Rabbit over Bluetooth or Wi-Fi (e.g. J:STATE happy, J:BUDDY rabbit, J:CARD 0, J:TEXT hi).',
      parameters: { type: 'object', properties: { cmd: { type: 'string' } }, required: ['cmd'] },
    },
  },
];

async function execPhoneTool(name, args, esp32Url) {
  const p = typeof window !== 'undefined' ? window.JarvisPhone : null;
  if (name === 'esp32_cmd') {
    const r = await esp32Cmd(esp32Url, String(args?.cmd || 'J:PING'));
    return JSON.stringify(r);
  }
  if (!p) return 'Phone native bridge unavailable (not running inside Android APK).';
  if (name === 'phone_open_app') return p.openApp(String(args?.app || ''));
  if (name === 'phone_open_url') return p.openUrl(String(args?.url || ''));
  if (name === 'phone_set_volume') return p.setVolume(Number(args?.percent ?? 50));
  if (name === 'phone_media_toggle') return p.mediaToggle();
  if (name === 'phone_flashlight') return p.setFlashlight(Boolean(args?.on));
  if (name === 'phone_info') return p.getPhoneInfo();
  return 'Unknown tool';
}

export async function sendAgentChat({ esp32Url, apiUrl, model, apiKey, messages, useEsp32Device }) {
  if (useEsp32Device) {
    const base = normalizeBaseUrl(esp32Url);
    const last = messages[messages.length - 1]?.content || '';
    const res = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: last }),
    });
    const data = await res.json();
    return data.reply || data.error || 'No reply from ESP32.';
  }

  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const convo = [
    {
      role: 'system',
      content:
        'You are Jarvis R1 running on the user Android phone (powered by LiteLLM / Gemini / OpenClaw / Hermes) and paired over Bluetooth with an ESP32 OLED rabbit buddy. Use your phone_* and esp32_cmd tools whenever the user asks to control their phone or ESP32. Keep replies concise.',
    },
    ...messages.slice(-10),
  ];

  for (let round = 0; round < 4; round++) {
    const res = await fetch(apiUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages: convo,
        tools: PHONE_TOOLS,
        tool_choice: 'auto',
        max_tokens: 300,
      }),
    });

    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${txt.slice(0, 120)}`);
    }
    const data = await res.json();
    const msg = data?.choices?.[0]?.message;
    if (!msg) return 'Empty response.';

    if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
      convo.push(msg);
      for (const tc of msg.tool_calls) {
        let parsedArgs = {};
        try { parsedArgs = JSON.parse(tc.function?.arguments || '{}'); } catch {}
        const result = await execPhoneTool(tc.function?.name, parsedArgs, esp32Url);
        convo.push({
          role: 'tool',
          tool_call_id: tc.id || 'call_1',
          content: String(result),
        });
      }
      continue;
    }
    return msg.content?.trim() || 'Done.';
  }
  return 'Completed actions.';
}
