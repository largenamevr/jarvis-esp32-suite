import React, { useEffect, useRef, useState } from 'react';
import {
  Bluetooth,
  Cpu,
  Ear,
  EarOff,
  Headphones,
  Layers,
  Mic,
  MicOff,
  Monitor,
  Send,
  Settings,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  Wifi,
  Zap,
} from 'lucide-react';
import JarvisOrb from './components/JarvisOrb.jsx';
import RabbitBuddySvg from './components/RabbitBuddySvg.jsx';
import OledMirror from './components/OledMirror.jsx';
import GazePad from './components/GazePad.jsx';
import VideoInput from './components/VideoInput.jsx';
import VirtualDesktop from './components/VirtualDesktop.jsx';

const AGENTS = [
  { id: 'gemini', label: 'Gemini', color: '#2979FF', desc: 'Google AI Cloud' },
  { id: 'antigravity', label: 'Antigravity', color: '#8B5CF6', desc: 'Google Antigravity' },
  { id: 'openclaw', label: 'OpenClaw', color: '#FF4D00', desc: 'OpenClaw Gateway' },
  { id: 'hermes', label: 'Hermes', color: '#FF4B7D', desc: 'Nous Hermes Agent' },
  { id: 'litellm', label: 'LiteLLM', color: '#F4C430', desc: 'LiteLLM Proxy' },
  { id: 'local', label: 'Local AI', color: '#10D9A3', desc: 'Offline llama.cpp' },
];

const MOODS = [
  { id: 'idle', label: 'Auto', cmd: 'J:AUTO' },
  { id: 'happy', label: 'Happy', cmd: 'J:STATE happy' },
  { id: 'listening', label: 'Listen Wave', cmd: 'J:STATE listening' },
  { id: 'thinking', label: 'Digging', cmd: 'J:STATE thinking' },
  { id: 'speaking', label: 'Speaking', cmd: 'J:STATE speaking' },
  { id: 'sleep', label: 'Sleepy', cmd: 'J:STATE sleepy' },
  { id: 'angry', label: 'Angry', cmd: 'J:STATE angry' },
  { id: 'curious', label: 'Curious', cmd: 'J:STATE curious' },
];

const QUICK_PROMPTS = [
  'Check my PC stats and ESP32 health, then act happy!',
  'What is using the most CPU or RAM right now?',
  'Summarize my recent Downloads folder',
  'Translate "Check, please" into Spanish',
];

const ACCENT_SWATCHES = [
  { id: 'carrot', label: 'Carrot', hex: '#FF4D00' },
  { id: 'mint', label: 'Mint', hex: '#10D9A3' },
  { id: 'violet', label: 'Violet', hex: '#8B5CF6' },
  { id: 'blue', label: 'Blue', hex: '#2979FF' },
  { id: 'gold', label: 'Gold', hex: '#F4C430' },
  { id: 'rose', label: 'Rose', hex: '#FF4B7D' },
  { id: 'cyan', label: 'Cyan', hex: '#28C3FF' },
];

const BG_THEMES = [
  { id: 'amoled', label: 'AMOLED', bg: '#08080A', panel: '#141418', panel2: '#1C1D24' },
  { id: 'midnight', label: 'Midnight', bg: '#090E1A', panel: '#111829', panel2: '#1A243B' },
  { id: 'charcoal', label: 'Charcoal', bg: '#121010', panel: '#1B1818', panel2: '#252121' },
  { id: 'slate', label: 'Slate', bg: '#0E1419', panel: '#151E26', panel2: '#1E2A35' },
];

const DEFAULT_PREFS = {
  userName: 'Aiden',
  brandName: 'OpenRabbit',
  tagline: 'Just ask. Hop to it.',
  accent: '#FF4D00',
  bgTheme: 'amoled',
  radius: 26,
  scale: 1,
  oledPhosphor: 'orange',
  defaultBuddy: 'rabbit',
  reduceMotion: false,
  quickPrompts: QUICK_PROMPTS,
  showTiles: { pc: true, esp32: true, music: true, localAi: true, memory: true },
};

function greetingForHour(name = 'Aiden') {
  const h = new Date().getHours();
  if (h < 12) return `Good morning, ${name}`;
  if (h < 18) return `Good afternoon, ${name}`;
  return `Good evening, ${name}`;
}

export default function App() {
  // Fluid 5-View Navigation: 'ask' | 'burrow' | 'dlam' | 'devices' | 'settings'
  const [view, setView] = useState('ask');
  const [toast, setToast] = useState('');

  // Full User Customization Preferences (persisted in localStorage)
  const [prefs, setPrefs] = useState(() => {
    try {
      const raw = localStorage.getItem('openrabbit_studio_prefs_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          ...DEFAULT_PREFS,
          ...parsed,
          showTiles: { ...DEFAULT_PREFS.showTiles, ...(parsed.showTiles || {}) },
        };
      }
    } catch {}
    return DEFAULT_PREFS;
  });

  function updatePrefs(patch) {
    setPrefs((prev) => {
      const next = {
        ...prev,
        ...patch,
        showTiles: patch.showTiles ? { ...prev.showTiles, ...patch.showTiles } : prev.showTiles,
      };
      try { localStorage.setItem('openrabbit_studio_prefs_v1', JSON.stringify(next)); } catch {}
      return next;
    });
  }

  // Apply live CSS variables whenever prefs change
  useEffect(() => {
    const root = document.documentElement;
    const bgT = BG_THEMES.find((t) => t.id === prefs.bgTheme) || BG_THEMES[0];
    root.style.setProperty('--carrot', prefs.accent || '#FF4D00');
    root.style.setProperty('--bg', bgT.bg);
    root.style.setProperty('--panel', bgT.panel);
    root.style.setProperty('--panel-2', bgT.panel2);
    root.style.setProperty('--radius-card', `${prefs.radius ?? 26}px`);
    root.style.setProperty('--ui-scale', String(prefs.scale ?? 1));
    root.setAttribute('data-reduce-motion', prefs.reduceMotion ? 'true' : 'false');
    document.title = `${prefs.brandName || 'OpenRabbit'} Studio`;
  }, [prefs]);

  // Core config
  const [esp32Url, setEsp32Url] = useState('auto');
  const [backend, setBackend] = useState('gemini');
  const [apiUrl, setApiUrl] = useState('');
  const [model, setModel] = useState('gemini-3.5-flash-lite');
  const [hasApiKey, setHasApiKey] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [computerControl, setComputerControl] = useState(true);
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [fishApiKeyInput, setFishApiKeyInput] = useState('');
  const [fishModel, setFishModel] = useState('s2.1-pro-free');
  const [fishVoiceId, setFishVoiceId] = useState('');

  // Hardware & Live Telemetry
  const [r1Buddy, setR1Buddy] = useState(() => prefs.defaultBuddy || 'rabbit'); // 'rabbit' | 'cozmo' | 'oled'
  const [espStatus, setEspStatus] = useState({ connected: false, state: 'idle' });
  const [pcStats, setPcStats] = useState(null);
  const [llamaOk, setLlamaOk] = useState(false);
  const [netInfo, setNetInfo] = useState({ online: true, hotspotActive: false, urls: [] });
  const [btInfo, setBtInfo] = useState({ devices: [], activeProfile: '' });
  const [gaze, setGaze] = useState({ dx: 0, dy: 0 });
  const [oledTextInput, setOledTextInput] = useState('');

  // Voice & Audio
  const [recording, setRecording] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [wakeEnabled, setWakeEnabled] = useState(false);
  const [wakeword, setWakeword] = useState('hey rabbit');
  const [micVolume, setMicVolume] = useState(100);
  const [micMuted, setMicMuted] = useState(false);

  // Chat & Burrow
  const [messages, setMessages] = useState([
    {
      role: 'assistant',
      text: 'OpenRabbit Studio online. Connected to your ESP32-WROOM-32 (60 FPS USB OLED mirror), Burrow Memory, OpenCode DLAM, and Rabbit Hole agents.',
    },
  ]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [savedBurrow, setSavedBurrow] = useState(() => {
    try {
      const raw = localStorage.getItem('openrabbit_desktop_burrow_v2');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  // Memory
  const [memInfo, setMemInfo] = useState({ facts: [], factCount: 0 });
  const [newFact, setNewFact] = useState('');

  // DLAM & Virtual Desktop
  const [dlamGoal, setDlamGoal] = useState('');
  const [dlamAgent, setDlamAgent] = useState('build');
  const [dlamEngine, setDlamEngine] = useState({ opencodeServerOnline: false });
  const [dlamBusy, setDlamBusy] = useState(false);
  const [dlamNote, setDlamNote] = useState('');
  const [dlamWorkflows, setDlamWorkflows] = useState([]);
  const [teachName, setTeachName] = useState('');
  const [teachInstructions, setTeachInstructions] = useState('');
  const [showVDesktop, setShowVDesktop] = useState(false);

  const chatEndRef = useRef(null);
  const mediaRecRef = useRef(null);
  const audioRef = useRef(null);

  function notify(msg) {
    setToast(String(msg || ''));
    setTimeout(() => setToast(''), 2400);
  }

  // Initial load + periodic polling
  useEffect(() => {
    fetch('/api/config')
      .then((r) => r.json())
      .then((d) => {
        if (d.esp32Url) setEsp32Url(d.esp32Url);
        if (d.backend) setBackend(d.backend);
        if (d.apiUrl) setApiUrl(d.apiUrl);
        if (d.model) setModel(d.model);
        setHasApiKey(Boolean(d.hasApiKey));
        if (typeof d.computerControl === 'boolean') setComputerControl(d.computerControl);
        if (typeof d.ttsEnabled === 'boolean') setTtsEnabled(d.ttsEnabled);
        if (d.fishModel) setFishModel(d.fishModel);
        if (d.fishVoiceId) setFishVoiceId(d.fishVoiceId);
      })
      .catch(() => {});

    fetch('/api/audio/mic')
      .then((r) => r.json())
      .then((d) => {
        if (typeof d.volume === 'number') setMicVolume(d.volume);
        if (typeof d.muted === 'boolean') setMicMuted(d.muted);
      })
      .catch(() => {});

    fetch('/api/wakeword')
      .then((r) => r.json())
      .then((d) => {
        setWakeEnabled(Boolean(d.enabled));
        if (d.wakeword) setWakeword(d.wakeword);
      })
      .catch(() => {});

    refreshMemory();
    refreshDlam();
    refreshBt();

    const poll = () => {
      fetch('/api/esp32/status').then((r) => r.json()).then(setEspStatus).catch(() => {});
      fetch('/api/pc/stats').then((r) => r.json()).then(setPcStats).catch(() => {});
      fetch('/api/local-ai/status').then((r) => r.json()).then((d) => setLlamaOk(Boolean(d.running || d.online))).catch(() => {});
      fetch('/api/network/status').then((r) => r.json()).then(setNetInfo).catch(() => {});
    };
    poll();
    const id = setInterval(poll, 4000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  async function saveConfigPatch(patch) {
    const res = await fetch('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const d = await res.json();
    if (d.esp32Url !== undefined) setEsp32Url(d.esp32Url);
    if (d.backend) setBackend(d.backend);
    if (d.apiUrl !== undefined) setApiUrl(d.apiUrl);
    if (d.model) setModel(d.model);
    if (typeof d.hasApiKey === 'boolean') setHasApiKey(d.hasApiKey);
    if (typeof d.computerControl === 'boolean') setComputerControl(d.computerControl);
    if (typeof d.ttsEnabled === 'boolean') setTtsEnabled(d.ttsEnabled);
    return d;
  }

  async function sendEspCmd(line) {
    try {
      await fetch('/api/esp32/cmd', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ line }),
      });
    } catch {}
  }

  async function refreshMemory() {
    try {
      const d = await (await fetch('/api/memory')).json();
      setMemInfo(d);
    } catch {}
  }

  async function refreshDlam() {
    try {
      const st = await (await fetch('/api/dlam/status')).json();
      setDlamEngine(st);
      const wf = await (await fetch('/api/dlam/workflows')).json();
      if (Array.isArray(wf.workflows)) setDlamWorkflows(wf.workflows);
    } catch {}
  }

  async function refreshBt() {
    try {
      const d = await (await fetch('/api/bt/devices')).json();
      setBtInfo(d);
    } catch {}
  }

  async function speakText(text) {
    if (!text) return;
    setSpeaking(true);
    try {
      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      if (res.ok) {
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        if (audioRef.current) audioRef.current.pause();
        const a = new Audio(url);
        audioRef.current = a;
        a.onended = () => setSpeaking(false);
        a.onerror = () => setSpeaking(false);
        await a.play();
        return;
      }
    } catch {}
    setSpeaking(false);
  }

  async function handleSubmit(overrideText) {
    const prompt = String(overrideText ?? input).trim();
    if (!prompt || busy) return;
    setInput('');
    setView('ask');
    setMessages((m) => [...m, { role: 'user', text: prompt }]);
    setBusy(true);
    sendEspCmd('J:STATE thinking');

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: prompt }),
      });
      const data = await res.json();
      const reply = data.reply || data.error || 'No response.';
      setMessages((m) => [...m, { role: 'assistant', text: reply, prompt }]);
      if (ttsEnabled) speakText(reply);
    } catch (e) {
      setMessages((m) => [...m, { role: 'assistant', text: `Error: ${e.message}` }]);
    } finally {
      setBusy(false);
    }
  }

  async function toggleMicRecord() {
    if (recording) {
      mediaRecRef.current?.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const chunks = [];
      rec.ondataavailable = (e) => chunks.push(e.data);
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: 'audio/webm' });
        const ab = await blob.arrayBuffer();
        const b64 = btoa(String.fromCharCode(...new Uint8Array(ab)));
        const r = await fetch('/api/stt', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ audioBase64: b64, mimeType: 'audio/webm' }),
        });
        const d = await r.json();
        if (d.text) handleSubmit(d.text);
        else notify('No speech detected');
      };
      mediaRecRef.current = rec;
      rec.start();
      setRecording(true);
      sendEspCmd('J:STATE listening');
    } catch (e) {
      notify(`Mic error: ${e.message}`);
    }
  }

  async function runDlam(actionId, goalText) {
    setDlamBusy(true);
    setDlamNote('Running OpenCode DLAM...');
    try {
      const r = await fetch('/api/dlam/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actionId, goal: goalText, agent: dlamAgent }),
      });
      const d = await r.json();
      setDlamNote(d.result || d.summary || d.error || 'Done!');
      notify('DLAM completed');
    } catch (e) {
      setDlamNote(`Error: ${e.message}`);
    } finally {
      setDlamBusy(false);
    }
  }

  function saveToBurrow(title, body) {
    const colors = ['#FF9429', '#8B5CF6', '#10D9A3', '#2979FF', '#F4C430', '#FF4B7D'];
    const item = {
      id: `b_${Date.now()}`,
      title: String(title || 'Saved').slice(0, 28),
      body: String(body || '').slice(0, 120),
      color: colors[savedBurrow.length % colors.length],
    };
    const next = [item, ...savedBurrow].slice(0, 16);
    setSavedBurrow(next);
    try { localStorage.setItem('openrabbit_desktop_burrow_v2', JSON.stringify(next)); } catch {}
    notify('Saved to Burrow!');
  }

  const eyeState = espStatus?.state || 'idle';
  const activeAgent = AGENTS.find((a) => a.id === backend) || AGENTS[0];

  function renderBuddyGraphic(size = 'sm') {
    if (r1Buddy === 'cozmo') {
      return <JarvisOrb state={eyeState} gazeX={gaze.dx} gazeY={gaze.dy} />;
    }
    return (
      <RabbitBuddySvg
        state={eyeState}
        gazeX={gaze.dx}
        gazeY={gaze.dy}
        onPet={() => {
          sendEspCmd('J:STATE happy');
          notify('Happy rabbit!');
        }}
      />
    );
  }

  return (
    <div className="or-shell chatbot">
      {!!toast && <div className="or-toast">{toast}</div>}

      {/* LEFT CHATBOT SIDEBAR WITH REACTIVE BUDDY LOGO */}
      <aside className="or-sidebar-full">
        <div
          className="or-brand-row"
          onClick={() => {
            setView('ask');
            sendEspCmd('J:WINK');
          }}
          title="Pet / Open Chat"
        >
          <div className="or-logo-buddy">{renderBuddyGraphic('logo')}</div>
          <div className="or-sb-text">
            <div className="or-brand-title">
              {prefs.brandName || 'OpenRabbit'} <span>AI</span>
            </div>
            <div className="or-brand-tag">{eyeState.toUpperCase()} · {activeAgent.label}</div>
          </div>
        </div>

        <button
          className="or-btn primary"
          style={{ width: '100%', justifyContent: 'center' }}
          onClick={async () => {
            await fetch('/api/chat/clear', { method: 'POST' }).catch(() => {});
            setMessages([]);
            setView('ask');
          }}
        >
          <Sparkles size={14} /> <span className="or-sb-text">New Chat</span>
        </button>

        <nav className="or-sb-nav">
          {[
            { id: 'ask', label: 'Chat', Icon: Sparkles },
            { id: 'burrow', label: 'Burrow', Icon: Layers },
            { id: 'dlam', label: 'DLAM', Icon: Zap },
            { id: 'devices', label: 'Devices', Icon: Cpu },
            { id: 'settings', label: 'Settings', Icon: Settings },
          ].map(({ id, label, Icon }) => (
            <button
              key={id}
              className={`or-sb-btn ${view === id ? 'active' : ''}`}
              onClick={() => setView(id)}
            >
              <Icon size={17} />
              <span className="or-sb-text">{label}</span>
            </button>
          ))}
        </nav>

        <div className="or-sb-oled">
          <div className="or-sb-oled-head">
            <span>ESP32 OLED</span>
            <span style={{ color: espStatus.connected ? 'var(--mint)' : 'var(--muted)' }}>
              {espStatus.connected ? '60 FPS' : 'OFFLINE'}
            </span>
          </div>
          <OledMirror paused={false} phosphor={prefs.oledPhosphor} />
          <div className="or-row" style={{ justifyContent: 'space-between' }}>
            <button className="or-btn sm" style={{ flex: 1 }} onClick={() => sendEspCmd('J:BLINK')}>Blink</button>
            <button className="or-btn sm" style={{ flex: 1 }} onClick={() => sendEspCmd('J:WINK')}>Wink</button>
          </div>
        </div>
      </aside>

      {/* MAIN FLUID WORKSPACE */}
      <div className="or-main">
        {/* TOP FLUID STATUS PILL BAR */}
        <header className="or-topbar">
          <div className="or-title-group">
            <h1 className="or-title">
              {prefs.brandName || 'OpenRabbit'} <span>Chat</span>
            </h1>
            <span className="or-subtitle">{prefs.tagline || 'Just ask. Hop to it.'}</span>
          </div>

          <div className="or-pills">
            <button className={`or-pill ${espStatus.connected ? 'on' : ''}`} onClick={() => setView('devices')}>
              <span className={`or-dot ${espStatus.connected ? 'ok' : ''}`} />
              <Wifi size={12} />
              {espStatus.connected ? (espStatus.ip || 'ESP32 USB') : 'ESP32 Offline'}
            </button>

            <button className="or-pill carrot" onClick={() => setView('settings')}>
              <Sparkles size={12} /> {activeAgent.label}
            </button>

            <button
              className={`or-pill ${wakeEnabled ? 'on' : ''}`}
              title={`Wakeword: "${wakeword}"`}
              onClick={async () => {
                const next = !wakeEnabled;
                setWakeEnabled(next);
                await fetch('/api/wakeword', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ enabled: next }),
                }).catch(() => {});
                notify(`Wakeword "${wakeword}" ${next ? 'ON' : 'OFF'}`);
              }}
            >
              {wakeEnabled ? <Ear size={12} /> : <EarOff size={12} />}
              Wake: {wakeword}
            </button>

            <button
              className={`or-pill ${ttsEnabled ? 'on' : ''}`}
              onClick={() => saveConfigPatch({ ttsEnabled: !ttsEnabled })}
            >
              {ttsEnabled ? <Volume2 size={12} /> : <VolumeX size={12} />}
              TTS
            </button>
          </div>
        </header>

        {/* ==================== VIEW 1: CHATBOT (REACTIVE BUDDY PFP) ==================== */}
        {view === 'ask' && (
          <div className="or-chatbot-wrap">
            <div className="or-chatbot-scroll">
              <div className="or-chatbot-inner">
                {/* Empty-state Reactive Buddy Hero */}
                {messages.length <= 1 && (
                  <div className="or-hero-empty">
                    <div
                      className="or-hero-avatar"
                      onClick={() => {
                        sendEspCmd('J:STATE happy');
                        notify('Happy rabbit!');
                      }}
                      title="Tap to pet buddy"
                    >
                      {renderBuddyGraphic('hero')}
                    </div>
                    <h2 className="or-hero-h">{greetingForHour(prefs.userName || 'Aiden')}</h2>
                    <p className="or-hero-sub">
                      What can {prefs.brandName || 'OpenRabbit'} help you with?
                    </p>
                    <div className="or-chip-grid" style={{ justifyContent: 'center', marginTop: 8 }}>
                      {(prefs.quickPrompts || QUICK_PROMPTS).map((q) => (
                        <button key={q} className="or-btn sm" onClick={() => handleSubmit(q)}>
                          {q}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Chat Thread with Reactive Buddy PFP on Every Assistant Reply */}
                {messages.map((m, idx) =>
                  m.role === 'user' ? (
                    <div key={idx} className="or-msg-row user">
                      <div className="or-bubble user">{m.text}</div>
                    </div>
                  ) : (
                    <div key={idx} className="or-msg-row assistant">
                      <div
                        className="or-pfp"
                        title="Reactive Buddy PFP (click to wink)"
                        onClick={() => sendEspCmd('J:WINK')}
                      >
                        {renderBuddyGraphic('pfp')}
                      </div>
                      <div className="or-msg-col">
                        <div className="or-msg-name">
                          {prefs.brandName || 'OpenRabbit'} · {activeAgent.label}
                        </div>
                        <div className="or-bubble assistant" style={{ maxWidth: '100%' }}>
                          {m.text}
                        </div>
                        {m.prompt && (
                          <div className="or-row">
                            <button
                              className="or-btn sm primary"
                              onClick={() => saveToBurrow(m.prompt, m.text)}
                            >
                              Save to Burrow
                            </button>
                            <button
                              className="or-btn sm"
                              onClick={() => {
                                sendEspCmd(`J:TEXT ${m.text.slice(0, 180)}`);
                                notify('Pushed to ESP32 OLED!');
                              }}
                            >
                              Push OLED
                            </button>
                            <button
                              className="or-btn sm"
                              onClick={() => {
                                fetch('/api/esp32/speak', {
                                  method: 'POST',
                                  headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify({ text: m.text.slice(0, 220) }),
                                }).catch(() => {});
                                notify('Streaming to ESP32 Headphones...');
                              }}
                            >
                              <Headphones size={12} /> Speak
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )
                )}

                {/* Live Thinking / Listening Indicator with Reactive Buddy PFP */}
                {(busy || recording || speaking) && (
                  <div className="or-msg-row assistant">
                    <div className="or-pfp">{renderBuddyGraphic('pfp')}</div>
                    <div className="or-msg-col">
                      <div className="or-msg-name">
                        {recording ? 'Listening...' : busy ? 'Digging...' : 'Speaking...'}
                      </div>
                      <div className="or-wave" style={{ justifyContent: 'flex-start', height: 34 }}>
                        {[34, 58, 82, 96, 100, 96, 82, 58, 34].map((h, i) => (
                          <span
                            key={i}
                            className="or-wave-bar"
                            style={{ height: `${Math.round(h * 0.28)}px`, animationDelay: `${i * 0.07}s` }}
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                <div ref={chatEndRef} />
              </div>
            </div>

            {/* Centered Floating Chatbot Composer */}
            <div className="or-composer-dock">
              <form
                className="or-composer-pill"
                onSubmit={(e) => {
                  e.preventDefault();
                  handleSubmit();
                }}
              >
                <button
                  type="button"
                  className={`or-btn sm ${recording ? 'primary' : ''}`}
                  onClick={toggleMicRecord}
                  title="Voice Ask"
                >
                  {recording ? <Square size={14} /> : <Mic size={14} />}
                </button>
                <input
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder={`Message ${prefs.brandName || 'OpenRabbit'}...`}
                />
                <button type="submit" className="or-btn primary" disabled={busy || !input.trim()}>
                  <Send size={14} /> {busy ? 'Digging...' : 'Send'}
                </button>
              </form>
            </div>
          </div>
        )}

        {/* ==================== VIEW 2: BURROW (FLUID BENTO DASHBOARD) ==================== */}
        {view === 'burrow' && (
          <div className="or-view">
            <div className="or-bento">
              {prefs.showTiles.pc && (
                <button
                  className="or-tile"
                  style={{ background: '#FF9429', color: '#08080A' }}
                  onClick={() => handleSubmit('Check my PC stats and what is using the most CPU/RAM')}
                >
                  <span className="or-tile-kicker">PC TELEMETRY</span>
                  <span className="or-tile-big">{Math.round(pcStats?.cpuPct ?? 0)}% CPU</span>
                  <span className="or-tile-sub">RAM {Math.round(pcStats?.memPct ?? 0)}% · {pcStats?.hostname || 'Linux'}</span>
                </button>
              )}

              {prefs.showTiles.esp32 && (
                <button
                  className="or-tile"
                  style={{ background: '#10D9A3', color: '#08080A' }}
                  onClick={() => setView('devices')}
                >
                  <span className="or-tile-kicker">ESP32-WROOM-32</span>
                  <span className="or-tile-big">{espStatus.connected ? '60 FPS' : 'Offline'}</span>
                  <span className="or-tile-sub">{espStatus.ip || 'USB 921600 / BT SPP'}</span>
                </button>
              )}

              {prefs.showTiles.music && (
                <button
                  className="or-tile"
                  style={{ background: '#8B5CF6', color: '#FFFFFF' }}
                  onClick={() => runDlam('media_toggle')}
                >
                  <span className="or-tile-kicker">MUSIC · DLAM</span>
                  <span className="or-tile-big">Play / Pause</span>
                  <span className="or-tile-sub">OpenCode {dlamEngine.opencodeServerOnline ? 'Online' : 'Ready'}</span>
                </button>
              )}

              {prefs.showTiles.localAi && (
                <button
                  className="or-tile"
                  style={{ background: '#2979FF', color: '#FFFFFF' }}
                  onClick={async () => {
                    await fetch('/api/network/hotspot', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ enable: !netInfo.hotspotActive }),
                    }).catch(() => {});
                    notify('Toggled Offline Broadcast');
                  }}
                >
                  <span className="or-tile-kicker">LOCAL AI &amp; LAN</span>
                  <span className="or-tile-big">{llamaOk ? 'Llama ON' : 'Offline'}</span>
                  <span className="or-tile-sub">{netInfo.online ? 'Internet OK' : 'Offline Mode'}</span>
                </button>
              )}

              {prefs.showTiles.memory && (
                <button
                  className="or-tile"
                  style={{ background: '#F4C430', color: '#08080A' }}
                  onClick={async () => {
                    await fetch('/api/memory/backup', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ label: 'openrabbit-studio' }),
                    }).catch(() => {});
                    notify('Memory backed up!');
                  }}
                >
                  <span className="or-tile-kicker">BURROW MEMORY</span>
                  <span className="or-tile-big">{memInfo.factCount ?? memInfo.facts?.length ?? 0} Facts</span>
                  <span className="or-tile-sub">Click to backup snapshot</span>
                </button>
              )}
            </div>

            <div className="or-two-col">
              <section className="or-card">
                <div className="or-card-head">
                  <h2 className="carrot">Saved Burrow Cards</h2>
                  <span>{savedBurrow.length}</span>
                </div>
                {savedBurrow.length === 0 ? (
                  <div className="or-remember">Save any reply from Ask to pin it here as a Burrow card.</div>
                ) : (
                  <div className="or-bento" style={{ marginBottom: 0 }}>
                    {savedBurrow.map((c) => (
                      <div key={c.id} className="or-tile" style={{ background: c.color, color: '#08080A', minHeight: 96 }}>
                        <span className="or-tile-kicker">{c.title}</span>
                        <span className="or-tile-sub">{c.body}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="or-card">
                <div className="or-card-head">
                  <h2>Remembers (Local Memory)</h2>
                  <button
                    className="or-btn sm"
                    onClick={async () => {
                      await fetch('/api/memory/sync-jarvis', { method: 'POST' }).catch(() => {});
                      refreshMemory();
                      notify('Synced Jarvis Memory');
                    }}
                  >
                    Sync
                  </button>
                </div>
                <div className="or-row">
                  <input
                    className="or-input"
                    style={{ flex: 1 }}
                    value={newFact}
                    onChange={(e) => setNewFact(e.target.value)}
                    placeholder="Add a memory fact..."
                  />
                  <button
                    className="or-btn primary"
                    onClick={async () => {
                      if (!newFact.trim()) return;
                      await fetch('/api/memory/facts', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ text: newFact.trim() }),
                      });
                      setNewFact('');
                      refreshMemory();
                    }}
                  >
                    Add
                  </button>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 240, overflow: 'auto' }}>
                  {(memInfo.facts || []).slice(-10).reverse().map((f, i) => (
                    <div key={f.id || i} className="or-list-item">
                      <span>{f.text}</span>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          </div>
        )}

        {/* ==================== VIEW 3: DLAM (OPENCODE + TEACH MODE + VDESKTOP) ==================== */}
        {view === 'dlam' && (
          <div className="or-view">
            <div className="or-two-col">
              <section className="or-card">
                <div className="or-card-head">
                  <h2 className="carrot"><Zap size={14} /> OpenCode DLAM Engine</h2>
                  <div className="or-seg">
                    {['build', 'plan'].map((a) => (
                      <button key={a} className={dlamAgent === a ? 'active' : ''} onClick={() => setDlamAgent(a)}>
                        {a.toUpperCase()}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="or-row">
                  <input
                    className="or-input"
                    style={{ flex: 1 }}
                    value={dlamGoal}
                    onChange={(e) => setDlamGoal(e.target.value)}
                    placeholder="Describe any desktop task for OpenCode DLAM..."
                  />
                  <button className="or-btn primary" disabled={dlamBusy} onClick={() => runDlam('goal', dlamGoal)}>
                    {dlamBusy ? 'Running...' : 'Run'}
                  </button>
                </div>
                <div className="or-chip-grid">
                  <button className="or-btn sm" onClick={() => runDlam('media_toggle')}>Media Play/Pause</button>
                  <button className="or-btn sm" onClick={() => runDlam('open_youtube')}>Open YouTube</button>
                  <button className="or-btn sm" onClick={() => runDlam('screen_summary')}>Screen Summary</button>
                  <button className="or-btn sm" onClick={() => setShowVDesktop((v) => !v)}>
                    <Monitor size={13} /> {showVDesktop ? 'Hide' : 'Open'} Virtual Desktop
                  </button>
                </div>
                {!!dlamNote && <div className="or-remember">{dlamNote}</div>}
              </section>

              <section className="or-card">
                <div className="or-card-head">
                  <h2>Teach Mode (Saved Workflows)</h2>
                  <span>{dlamWorkflows.length} saved</span>
                </div>
                <input
                  className="or-input"
                  value={teachName}
                  onChange={(e) => setTeachName(e.target.value)}
                  placeholder="Workflow name (e.g. Morning Workspace)"
                />
                <textarea
                  className="or-textarea"
                  value={teachInstructions}
                  onChange={(e) => setTeachInstructions(e.target.value)}
                  placeholder="Step-by-step instructions..."
                />
                <button
                  className="or-btn primary"
                  onClick={async () => {
                    if (!teachName.trim() || !teachInstructions.trim()) return;
                    await fetch('/api/dlam/workflows', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ name: teachName.trim(), instructions: teachInstructions.trim() }),
                    });
                    setTeachName('');
                    setTeachInstructions('');
                    refreshDlam();
                    notify('Workflow taught!');
                  }}
                >
                  Save Workflow
                </button>
                {dlamWorkflows.map((w) => (
                  <div key={w.id || w.name} className="or-list-item">
                    <span><strong>{w.name}</strong></span>
                    <button className="or-btn sm mint" onClick={() => runDlam(w.id || w.name)}>Run</button>
                  </div>
                ))}
              </section>
            </div>

            {showVDesktop && (
              <div style={{ marginTop: 16 }}>
                <VirtualDesktop />
              </div>
            )}
          </div>
        )}

        {/* ==================== VIEW 4: DEVICES (ESP32, GAZE, BT HEADPHONES, VISION) ==================== */}
        {view === 'devices' && (
          <div className="or-view">
            <div className="or-two-col">
              <section className="or-card">
                <div className="or-card-head">
                  <h2 className="carrot"><Cpu size={14} /> 60 FPS ESP32 OLED &amp; Cards</h2>
                  <span>{espStatus.ip || 'USB'}</span>
                </div>
                <OledMirror paused={false} phosphor={prefs.oledPhosphor} />
                <div className="or-chip-grid">
                  {['Buddy', 'Voice', 'DLAM', 'Agents', 'BT Audio', 'System'].map((label, idx) => (
                    <button key={label} className="or-btn sm" onClick={() => sendEspCmd(`J:CARD ${idx}`)}>
                      {label}
                    </button>
                  ))}
                </div>
                <div className="or-row">
                  <input
                    className="or-input"
                    style={{ flex: 1 }}
                    value={oledTextInput}
                    onChange={(e) => setOledTextInput(e.target.value)}
                    placeholder="Push text directly to ESP32 OLED..."
                  />
                  <button
                    className="or-btn primary"
                    onClick={() => {
                      if (!oledTextInput.trim()) return;
                      sendEspCmd(`J:TEXT ${oledTextInput.trim()}`);
                      setOledTextInput('');
                      notify('Sent to OLED');
                    }}
                  >
                    Push
                  </button>
                </div>
                <GazePad
                  onChange={(dx, dy) => {
                    setGaze({ dx, dy });
                    sendEspCmd(`J:GAZE ${Math.round(dx * 10)} ${Math.round(dy * 10)}`);
                  }}
                />
              </section>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <section className="or-card">
                  <div className="or-card-head">
                    <h2><Bluetooth size={14} /> Bluetooth Audio &amp; Headphones</h2>
                    <button className="or-btn sm" onClick={refreshBt}>Refresh</button>
                  </div>
                  {(btInfo.devices || []).map((d) => (
                    <div key={d.mac} className="or-list-item">
                      <span>{d.name || d.mac}</span>
                      <button
                        className={`or-btn sm ${d.connected ? 'mint' : ''}`}
                        onClick={async () => {
                          await fetch(d.connected ? '/api/bt/disconnect' : '/api/bt/connect', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ mac: d.mac }),
                          });
                          refreshBt();
                        }}
                      >
                        {d.connected ? 'Connected' : 'Connect'}
                      </button>
                    </div>
                  ))}
                </section>

                <section className="or-card">
                  <div className="or-card-head">
                    <h2>Live Camera Vision</h2>
                  </div>
                  <VideoInput onAnalyze={(prompt) => handleSubmit(prompt)} />
                </section>
              </div>
            </div>
          </div>
        )}

        {/* ==================== VIEW 5: RABBIT HOLE & CUSTOMIZATION SETTINGS ==================== */}
        {view === 'settings' && (
          <div className="or-view">
            {/* Full Customization Panel */}
            <section className="or-card" style={{ marginBottom: 16 }}>
              <div className="or-card-head">
                <h2 className="carrot"><Sparkles size={14} /> Customize Everything</h2>
                <button
                  className="or-btn sm"
                  onClick={() => {
                    setPrefs(DEFAULT_PREFS);
                    try { localStorage.removeItem('openrabbit_studio_prefs_v1'); } catch {}
                    notify('Reset all customizations to defaults');
                  }}
                >
                  Reset Defaults
                </button>
              </div>

              <div className="or-two-col">
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div className="or-setting-row">
                    <span>Your Name</span>
                    <input
                      className="or-input"
                      style={{ width: 190 }}
                      value={prefs.userName}
                      onChange={(e) => updatePrefs({ userName: e.target.value })}
                      placeholder="Aiden"
                    />
                  </div>
                  <div className="or-setting-row">
                    <span>App Brand Name</span>
                    <input
                      className="or-input"
                      style={{ width: 190 }}
                      value={prefs.brandName}
                      onChange={(e) => updatePrefs({ brandName: e.target.value })}
                      placeholder="OpenRabbit"
                    />
                  </div>
                  <div className="or-setting-row">
                    <span>Wakeword Phrase</span>
                    <div className="or-row">
                      <input
                        className="or-input"
                        style={{ width: 170 }}
                        value={wakeword}
                        onChange={(e) => setWakeword(e.target.value)}
                        onBlur={() => {
                          if (!wakeword.trim()) return;
                          fetch('/api/wakeword', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ wakeword: wakeword.trim() }),
                          }).catch(() => {});
                          notify(`Wakeword set to "${wakeword.trim()}"`);
                        }}
                        placeholder="hey rabbit"
                      />
                    </div>
                  </div>
                  <div className="or-setting-row">
                    <span>Tagline</span>
                    <input
                      className="or-input"
                      style={{ width: 190 }}
                      value={prefs.tagline}
                      onChange={(e) => updatePrefs({ tagline: e.target.value })}
                      placeholder="Just ask. Hop to it."
                    />
                  </div>
                  <div className="or-setting-row">
                    <span>Accent Color</span>
                    <div className="or-row">
                      {ACCENT_SWATCHES.map((s) => (
                        <button
                          key={s.id}
                          title={s.label}
                          className={`or-swatch ${prefs.accent?.toUpperCase() === s.hex ? 'active' : ''}`}
                          style={{ background: s.hex }}
                          onClick={() => updatePrefs({ accent: s.hex })}
                        />
                      ))}
                      <input
                        type="color"
                        value={prefs.accent}
                        onChange={(e) => updatePrefs({ accent: e.target.value })}
                        title="Custom accent hex"
                        style={{ width: 28, height: 28, border: 'none', background: 'transparent', cursor: 'pointer' }}
                      />
                    </div>
                  </div>
                  <div className="or-setting-row">
                    <span>Background Theme</span>
                    <div className="or-seg">
                      {BG_THEMES.map((t) => (
                        <button
                          key={t.id}
                          className={prefs.bgTheme === t.id ? 'active' : ''}
                          onClick={() => updatePrefs({ bgTheme: t.id })}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div className="or-setting-row">
                    <span>Roundness ({prefs.radius}px)</span>
                    <div className="or-seg">
                      {[
                        { r: 8, l: 'Sharp' },
                        { r: 18, l: 'Soft' },
                        { r: 26, l: 'Pillowy' },
                        { r: 34, l: 'Ultra' },
                      ].map((opt) => (
                        <button
                          key={opt.r}
                          className={prefs.radius === opt.r ? 'active' : ''}
                          onClick={() => updatePrefs({ radius: opt.r })}
                        >
                          {opt.l}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="or-setting-row">
                    <span>OLED Phosphor</span>
                    <div className="or-seg">
                      {[
                        { id: 'orange', l: 'Orange' },
                        { id: 'cyan', l: 'Cyan' },
                        { id: 'mint', l: 'Mint' },
                        { id: 'white', l: 'White' },
                      ].map((p) => (
                        <button
                          key={p.id}
                          className={prefs.oledPhosphor === p.id ? 'active' : ''}
                          onClick={() => updatePrefs({ oledPhosphor: p.id })}
                        >
                          {p.l}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="or-setting-row">
                    <span>Default Stage</span>
                    <div className="or-seg">
                      {['rabbit', 'cozmo', 'oled'].map((b) => (
                        <button
                          key={b}
                          className={prefs.defaultBuddy === b ? 'active' : ''}
                          onClick={() => {
                            updatePrefs({ defaultBuddy: b });
                            setR1Buddy(b);
                          }}
                        >
                          {b.toUpperCase()}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="or-setting-row">
                    <span>Text Scale &amp; Motion</span>
                    <div className="or-row">
                      <div className="or-seg">
                        {[
                          { s: 0.9, l: 'Compact' },
                          { s: 1, l: 'Normal' },
                          { s: 1.12, l: 'Large' },
                        ].map((opt) => (
                          <button
                            key={opt.s}
                            className={prefs.scale === opt.s ? 'active' : ''}
                            onClick={() => updatePrefs({ scale: opt.s })}
                          >
                            {opt.l}
                          </button>
                        ))}
                      </div>
                      <button
                        className={`or-btn sm ${prefs.reduceMotion ? 'active' : ''}`}
                        onClick={() => updatePrefs({ reduceMotion: !prefs.reduceMotion })}
                      >
                        {prefs.reduceMotion ? 'Reduced' : 'Fluid'}
                      </button>
                    </div>
                  </div>
                  <div className="or-setting-row">
                    <span>Burrow Tiles</span>
                    <div className="or-chip-grid">
                      {[
                        { k: 'pc', l: 'PC' },
                        { k: 'esp32', l: 'ESP32' },
                        { k: 'music', l: 'Music' },
                        { k: 'localAi', l: 'Local AI' },
                        { k: 'memory', l: 'Memory' },
                      ].map((t) => (
                        <button
                          key={t.k}
                          className={`or-btn sm ${prefs.showTiles[t.k] ? 'active' : ''}`}
                          onClick={() => updatePrefs({ showTiles: { [t.k]: !prefs.showTiles[t.k] } })}
                        >
                          {t.l}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <textarea
                className="or-textarea"
                value={(prefs.quickPrompts || []).join('\n')}
                onChange={(e) =>
                  updatePrefs({
                    quickPrompts: e.target.value
                      .split('\n')
                      .map((s) => s.trim())
                      .filter(Boolean),
                  })
                }
                placeholder="Custom Quick Prompts (one per line)"
              />
            </section>

            <div className="or-two-col">
              <section className="or-card">
                <div className="or-setting-row carrot">
                  <span>Rabbit hole</span>
                  <span>{activeAgent.label} · Linked</span>
                </div>

                <div className="or-chip-grid">
                  {AGENTS.map((a) => (
                    <button
                      key={a.id}
                      className={`or-btn ${backend === a.id ? 'active' : ''}`}
                      onClick={async () => {
                        await saveConfigPatch({ backend: a.id });
                        sendEspCmd(`J:BACKEND ${a.id}`);
                        notify(`Switched to ${a.label}`);
                      }}
                    >
                      {a.label}
                    </button>
                  ))}
                </div>

                <input className="or-input" value={apiUrl} onChange={(e) => setApiUrl(e.target.value)} placeholder="OpenAI-compatible /v1/chat/completions" />
                <input className="or-input" value={model} onChange={(e) => setModel(e.target.value)} placeholder="Model name" />
                <input
                  className="or-input"
                  type="password"
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  placeholder={hasApiKey ? 'API Key saved (enter new to replace)' : 'Paste API Key / LiteLLM Key'}
                />
                <button
                  className="or-btn primary"
                  onClick={async () => {
                    const patch = { apiUrl, model };
                    if (apiKeyInput.trim()) patch.apiKey = apiKeyInput.trim();
                    await saveConfigPatch(patch);
                    setApiKeyInput('');
                    notify('Rabbit Hole saved!');
                  }}
                >
                  Save Rabbit Hole Settings
                </button>
              </section>

              <section className="or-card">
                <div className="or-card-head">
                  <h2><Sliders size={14} /> ESP32 &amp; Voice Settings</h2>
                </div>
                <div className="or-setting-row">
                  <span>ESP32 Target</span>
                  <input
                    className="or-input"
                    style={{ width: 200 }}
                    value={esp32Url}
                    onChange={(e) => setEsp32Url(e.target.value)}
                    onBlur={() => saveConfigPatch({ esp32Url })}
                    placeholder="auto or http://192.168.0.205"
                  />
                </div>
                <div className="or-setting-row">
                  <span>Computer Control</span>
                  <button
                    className={`or-btn sm ${computerControl ? 'mint' : ''}`}
                    onClick={() => saveConfigPatch({ computerControl: !computerControl })}
                  >
                    {computerControl ? 'Enabled' : 'Disabled'}
                  </button>
                </div>
                <div className="or-setting-row">
                  <span>Mic Volume ({micVolume}%)</span>
                  <div className="or-row">
                    <input
                      type="range"
                      min={0}
                      max={150}
                      value={micVolume}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setMicVolume(v);
                        fetch('/api/audio/mic', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ volume: v }),
                        }).catch(() => {});
                      }}
                    />
                    <button
                      className="or-btn sm"
                      onClick={() => {
                        const next = !micMuted;
                        setMicMuted(next);
                        fetch('/api/audio/mic', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ muted: next }),
                        }).catch(() => {});
                      }}
                    >
                      {micMuted ? <MicOff size={13} /> : <Mic size={13} />}
                    </button>
                  </div>
                </div>
                <input
                  className="or-input"
                  type="password"
                  value={fishApiKeyInput}
                  onChange={(e) => setFishApiKeyInput(e.target.value)}
                  placeholder="Fish Audio API Key (optional)"
                />
                <div className="or-row">
                  <input className="or-input" style={{ flex: 1 }} value={fishModel} onChange={(e) => setFishModel(e.target.value)} placeholder="Fish model" />
                  <input className="or-input" style={{ flex: 1 }} value={fishVoiceId} onChange={(e) => setFishVoiceId(e.target.value)} placeholder="Fish Voice ID" />
                </div>
                <div className="or-row">
                  <button
                    className="or-btn primary"
                    onClick={async () => {
                      const patch = { fishModel, fishVoiceId };
                      if (fishApiKeyInput.trim()) patch.fishApiKey = fishApiKeyInput.trim();
                      await saveConfigPatch(patch);
                      setFishApiKeyInput('');
                      notify('Voice settings saved!');
                    }}
                  >
                    Save Voice
                  </button>
                  <button className="or-btn" onClick={() => speakText('OpenRabbit Studio voice link online and ready.')}>
                    Test Voice
                  </button>
                </div>
              </section>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
