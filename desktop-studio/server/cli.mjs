#!/usr/bin/env node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const BASE = process.env.JARVIS_STUDIO_URL || 'http://127.0.0.1:4242';

function runProcess(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: opts.stdio || 'ignore' });
    child.on('error', reject);
    child.on('exit', (code) => resolve(code ?? 0));
  });
}

async function speakIfEnabled(text) {
  try {
    const cfg = await fetch(`${BASE}/api/config`).then((r) => r.json());
    if (!cfg.ttsEnabled || !cfg.hasFishApiKey) return;
    await fetch(`${BASE}/api/esp32/cmd`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ line: 'J:STATE speaking' }),
    }).catch(() => {});
    const res = await fetch(`${BASE}/api/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    if (!res.ok) return;
    const buf = Buffer.from(await res.arrayBuffer());
    const tmp = path.join(os.tmpdir(), `jarvis-tts-${Date.now()}.mp3`);
    await fs.writeFile(tmp, buf);
    await runProcess('ffplay', ['-nodisp', '-autoexit', '-loglevel', 'quiet', tmp]).catch(() => {});
    await fs.unlink(tmp).catch(() => {});
    await fetch(`${BASE}/api/esp32/cmd`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ line: 'J:AUTO' }),
    }).catch(() => {});
  } catch {
    // ignore TTS errors in CLI
  }
}

async function sendChat(message) {
  const res = await fetch(`${BASE}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message }),
  });
  const data = await res.json();
  if (Array.isArray(data.toolCalls)) {
    for (const tc of data.toolCalls) {
      console.log(`[${tc.target.toUpperCase()}] ${tc.name}(${JSON.stringify(tc.args)}) -> ${tc.result}`);
    }
  }
  console.log(`\nJarvis: ${data.reply || '(no reply)'}`);
  if (data.reply) {
    runProcess('notify-send', ['-a', 'Jarvis', 'Jarvis', String(data.reply).slice(0, 280)]).catch(() => {});
  }
  if (data.ok && data.reply) {
    await speakIfEnabled(data.reply);
  }
}

async function listenAndChat(seconds = 5) {
  const wav = path.join(os.tmpdir(), `jarvis-stt-${Date.now()}.wav`);
  await fetch(`${BASE}/api/esp32/cmd`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ line: 'J:STATE listening' }),
  }).catch(() => {});

  console.log(`Listening for ${seconds}s...`);
  await new Promise((resolve) => {
    const rec = spawn('pw-record', ['--rate', '16000', '--channels', '1', wav], { stdio: 'ignore' });
    const timer = setTimeout(() => {
      rec.kill('SIGINT');
    }, seconds * 1000);
    rec.on('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    rec.on('error', () => {
      clearTimeout(timer);
      resolve();
    });
  });

  const buf = await fs.readFile(wav);
  await fs.unlink(wav).catch(() => {});
  const res = await fetch(`${BASE}/api/stt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ audioBase64: buf.toString('base64'), mimeType: 'audio/wav' }),
  });
  const stt = await res.json();
  if (!stt.ok || !stt.text) {
    console.error('Could not transcribe audio:', stt.error || 'empty');
    return;
  }
  console.log(`You: ${stt.text}`);
  await sendChat(stt.text);
}

const args = process.argv.slice(2);
if (args.length === 0 || args[0] === '-h' || args[0] === '--help') {
  console.log(`Usage:
  jarvis-esp32 "<message>"         Chat with Jarvis & control ESP32 + PC
  jarvis-esp32 --listen [sec]      Headless voice input (STT -> Jarvis -> Fish TTS)
  jarvis-esp32 --eye <state>       Set ESP32 eye state (happy|thinking|alert|sleep|...)
  jarvis-esp32 --blink | --wink    Trigger ESP32 blink or wink
  jarvis-esp32 --bt                List Bluetooth headphones & audio status
  jarvis-esp32 --bt-connect [name] Connect Bluetooth headphones + route mic
  jarvis-esp32 --status            Show live ESP32 + PC status`);
  process.exit(0);
}

try {
  if (args[0] === '--status') {
    const [esp, pc] = await Promise.all([
      fetch(`${BASE}/api/esp32/status`).then((r) => r.json()),
      fetch(`${BASE}/api/pc/stats`).then((r) => r.json()),
    ]);
    console.log('ESP32:', JSON.stringify(esp, null, 2));
    console.log('PC:   ', JSON.stringify(pc, null, 2));
  } else if (args[0] === '--eye' && args[1]) {
    const r = await fetch(`${BASE}/api/esp32/cmd`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ line: `J:STATE ${args[1]}` }),
    }).then((x) => x.json());
    console.log(r);
  } else if (args[0] === '--blink' || args[0] === '--wink' || args[0] === '--auto') {
    const cmd = args[0] === '--blink' ? 'J:BLINK' : args[0] === '--wink' ? 'J:WINK' : 'J:AUTO';
    const r = await fetch(`${BASE}/api/esp32/cmd`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ line: cmd }),
    }).then((x) => x.json());
    console.log(r);
  } else if (args[0] === '--bt') {
    const r = await fetch(`${BASE}/api/bt/devices`).then((x) => x.json());
    console.log(JSON.stringify(r, null, 2));
  } else if (args[0] === '--bt-connect') {
    const r = await fetch(`${BASE}/api/bt/connect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: args.slice(1).join(' '), profile: 'headset' }),
    }).then((x) => x.json());
    console.log(r);
  } else if (args[0] === '--listen') {
    const secs = Number(args[1] || 5);
    await listenAndChat(Number.isFinite(secs) && secs > 0 ? secs : 5);
  } else {
    await sendChat(args.join(' '));
  }
} catch (err) {
  console.error(`Could not reach Jarvis daemon at ${BASE}: ${err.message}`);
  console.error('Start it with: systemctl --user start jarvis-esp32');
  process.exit(1);
}
