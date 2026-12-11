/**
 * Self-contained Offline Jarvis-Orb Web UI served directly from the laptop
 * at http://fedora.local:4242/orb (and http://<lan-or-hotspot-ip>:4242/orb).
 *
 * Works 100% without internet (zero external fonts/CDNs), controls the ESP32
 * over USB Serial or Wi-Fi, chats via local llama.cpp when offline (or Gemini
 * when online), and triggers laptop memory backups.
 */

export const OFFLINE_ORB_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>JARVIS // Offline Orb Broadcast</title>
<style>
  :root{--bg:#051214;--panel:#071a1c;--panel2:#0a2225;--ink:#e8fffa;--dim:#8ab8b0;--acc:#78ffe2;--line:#1d4a48;--warn:#ffd166;--bad:#ffb4a8}
  *{box-sizing:border-box}
  body{margin:0;background:radial-gradient(circle at 50% 0%,#0b2b2e 0%,var(--bg) 65%);color:var(--ink);font:13px/1.45 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;min-height:100vh}
  .wrap{max-width:980px;margin:0 auto;padding:14px;display:grid;gap:12px}
  .bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:10px 14px}
  .title{font-size:15px;font-weight:700;color:var(--acc);letter-spacing:.08em}
  .pills{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
  .pill{padding:3px 9px;border-radius:999px;border:1px solid var(--line);background:var(--panel2);font-size:11px;color:var(--dim)}
  .pill.ok{border-color:var(--acc);color:var(--acc)}
  .pill.warn{border-color:var(--warn);color:var(--warn)}
  .grid{display:grid;grid-template-columns:300px 1fr;gap:12px}
  @media(max-width:760px){.grid{grid-template-columns:1fr}}
  .card{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:10px}
  .card h2{margin:0;font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:var(--acc);display:flex;justify-content:space-between;align-items:center}
  .orb-box{display:flex;flex-direction:column;align-items:center;gap:8px}
  .orb{width:136px;height:136px;border-radius:50%;background:radial-gradient(circle at 38% 35%,#b8fff0 0%,#28d7b8 42%,#073a38 78%,#041416 100%);box-shadow:0 0 28px rgba(120,255,226,.35),inset 0 0 20px rgba(255,255,255,.25);transition:transform .25s ease,box-shadow .25s ease}
  .orb.thinking{animation:pulse 1.1s infinite ease-in-out;box-shadow:0 0 38px rgba(255,209,102,.55)}
  .orb.speaking{animation:pulse .45s infinite ease-in-out;box-shadow:0 0 42px rgba(120,255,226,.65)}
  @keyframes pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.06)}}
  .btns{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}
  button{cursor:pointer;background:var(--panel2);color:var(--ink);border:1px solid var(--line);border-radius:7px;padding:7px 8px;font:inherit;font-size:11px;font-weight:700;text-transform:uppercase}
  button:hover{border-color:var(--acc);color:var(--acc)}
  button.primary{background:var(--acc);color:#032722;border-color:var(--acc)}
  .chat{flex:1;min-height:280px;max-height:460px;overflow:auto;background:#040e10;border:1px solid var(--line);border-radius:8px;padding:10px;display:flex;flex-direction:column;gap:8px}
  .msg{padding:8px 10px;border-radius:8px;max-width:88%;white-space:pre-wrap;word-break:break-word}
  .msg.u{align-self:flex-end;background:#0c2d31;border:1px solid #246662}
  .msg.a{align-self:flex-start;background:var(--panel2);border:1px solid var(--line)}
  .msg small{display:block;font-size:10px;color:var(--acc);margin-bottom:2px}
  .composer{display:flex;gap:6px}
  input,select{background:#040e10;color:var(--ink);border:1px solid var(--line);border-radius:7px;padding:8px 10px;font:inherit}
  input{flex:1}
  .meta{font-size:11px;color:var(--dim)}
</style>
</head>
<body>
<div class="wrap">
  <div class="bar">
    <div>
      <div class="title">JARVIS // LAPTOP BROADCAST ORB</div>
      <div class="meta" id="urls">Checking broadcast URLs...</div>
    </div>
    <div class="pills">
      <span class="pill" id="net-pill">NET: ...</span>
      <span class="pill" id="esp-pill">ESP32: ...</span>
      <button id="btn-backup">Backup Mem</button>
      <button id="btn-hotspot">Hotspot</button>
    </div>
  </div>

  <div class="grid">
    <div class="card">
      <h2>Cozmo Eyes <span id="eye-state" class="meta">idle</span></h2>
      <div class="orb-box">
        <div id="orb" class="orb"></div>
      </div>
      <div class="btns">
        <button onclick="eye('J:AUTO')">Neutral</button>
        <button onclick="eye('J:STATE happy')">Happy</button>
        <button onclick="eye('J:STATE surprised')">Surprised</button>
        <button onclick="eye('J:STATE skeptic')">Skeptic</button>
        <button onclick="eye('J:STATE focused')">Focused</button>
        <button onclick="eye('J:STATE sad')">Sad</button>
        <button onclick="eye('J:STATE angry')">Angry</button>
        <button onclick="eye('J:STATE scared')">Scared</button>
        <button onclick="eye('J:STATE sleepy')">Sleepy</button>
        <button onclick="eye('J:BLINK')">Blink</button>
        <button onclick="eye('J:WINK')">Wink</button>
        <button onclick="eye('J:GAZE 0 0')">Center</button>
      </div>
      <div class="meta" id="mem-info">Memory: loading...</div>
    </div>

    <div class="card">
      <h2>
        <span>AI Chat</span>
        <select id="mode">
          <option value="auto">Auto (Gemini online / llama.cpp offline)</option>
          <option value="local">Force Offline llama.cpp</option>
        </select>
      </h2>
      <div id="chat" class="chat"></div>
      <div class="composer">
        <input id="inp" placeholder="Ask Jarvis (works 100% offline via llama.cpp)..." autocomplete="off">
        <button id="send" class="primary">Send</button>
      </div>
    </div>
  </div>
</div>
<script>
const $ = (id) => document.getElementById(id);
const addMsg = (who, text, cls) => {
  const d = document.createElement('div');
  d.className = 'msg ' + cls;
  d.innerHTML = '<small>' + who + '</small>' + text.replace(/[<>&]/g, c => ({'<':'&lt;','>':'&gt;','&':'&amp;'}[c]));
  $('chat').appendChild(d);
  $('chat').scrollTop = $('chat').scrollHeight;
};

async function eye(line) {
  await fetch('/api/esp32/cmd', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ line }) }).catch(()=>{});
  refresh();
}

async function refresh() {
  try {
    const [net, esp, mem] = await Promise.all([
      fetch('/api/network/status').then(r => r.json()),
      fetch('/api/esp32/status').then(r => r.json()),
      fetch('/api/memory').then(r => r.json()),
    ]);
    $('net-pill').textContent = net.online ? 'ONLINE' : 'OFFLINE (LOCAL LLAMA)';
    $('net-pill').className = 'pill ' + (net.online ? 'ok' : 'warn');
    $('urls').textContent = 'Broadcast: ' + (net.urls || []).map(u => u + '/orb').join('  |  ');
    $('btn-hotspot').textContent = net.hotspotActive ? 'Hotspot: ON' : 'Hotspot: OFF';
    $('esp-pill').textContent = esp.connected ? ('ESP32: ' + (esp.mode || 'ok').toUpperCase()) : 'ESP32: OFFLINE';
    $('esp-pill').className = 'pill ' + (esp.connected ? 'ok' : 'warn');
    $('eye-state').textContent = esp.state || 'idle';
    $('mem-info').textContent = 'Memory: ' + (mem.factCount || 0) + ' facts, ' + (mem.openCommitmentCount || 0) + ' commitments (~/Jarvis/ESP32-Memory)';
  } catch {}
}

async function sendChat() {
  const txt = $('inp').value.trim();
  if (!txt) return;
  $('inp').value = '';
  addMsg('YOU', txt, 'u');
  $('orb').className = 'orb thinking';
  try {
    const forceLocal = $('mode').value === 'local';
    const ep = forceLocal ? '/api/local-ai' : '/api/chat';
    const r = await fetch(ep, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ message: txt }) });
    const j = await r.json();
    $('orb').className = 'orb speaking';
    addMsg('JARVIS · ' + (j.model || 'local'), j.reply || j.error || '(empty)', 'a');
    setTimeout(() => $('orb').className = 'orb', 1800);
  } catch (e) {
    $('orb').className = 'orb';
    addMsg('ERROR', e.message, 'a');
  }
}

$('send').onclick = sendChat;
$('inp').onkeydown = (e) => { if (e.key === 'Enter') sendChat(); };
$('btn-backup').onclick = async () => {
  const r = await fetch('/api/memory/backup', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ label: 'orb-ui' }) }).then(x => x.json());
  addMsg('MEMORY', 'Backup saved: ' + (r.filename || r.error), 'a');
};
$('btn-hotspot').onclick = async () => {
  const cur = $('btn-hotspot').textContent.includes('ON');
  addMsg('NETWORK', cur ? 'Stopping offline hotspot...' : 'Starting offline Wi-Fi hotspot (SSID: Jarvis-Offline / Pass: jarvis1234)...', 'a');
  const r = await fetch('/api/network/hotspot', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ enable: !cur }) }).then(x => x.json());
  addMsg('NETWORK', r.msg || r.error || JSON.stringify(r), 'a');
  refresh();
};

addMsg('JARVIS', 'Offline Laptop Broadcast Orb ready! Works with zero internet via local llama.cpp + USB/Wi-Fi ESP32.', 'a');
refresh();
setInterval(refresh, 5000);
</script>
</body>
</html>`;
