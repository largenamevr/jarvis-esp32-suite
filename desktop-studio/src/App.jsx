import React, { useEffect, useRef, useState } from 'react';
import {
  Bluetooth,
  Camera,
  Cpu,
  Ear,
  EarOff,
  Eye,
  Headphones,
  Keyboard,
  Mic,
  MicOff,
  Monitor,
  MousePointer,
  Send,
  Settings,
  Shield,
  ShieldOff,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Volume2,
  VolumeX,
  Wifi,
} from 'lucide-react';
import JarvisOrb from './components/JarvisOrb.jsx';
import RabbitBuddySvg from './components/RabbitBuddySvg.jsx';
import OledMirror from './components/OledMirror.jsx';
import GazePad from './components/GazePad.jsx';
import VideoInput from './components/VideoInput.jsx';
import VirtualDesktop from './components/VirtualDesktop.jsx';

const MODES = [
  { id: 'idle', label: 'Neutral', cmd: 'J:AUTO' },
  { id: 'happy', label: 'Happy / Glee', cmd: 'J:STATE happy' },
  { id: 'listening', label: 'Surprised', cmd: 'J:STATE surprised' },
  { id: 'thinking', label: 'Skeptic', cmd: 'J:STATE skeptic' },
  { id: 'tool', label: 'Focused', cmd: 'J:STATE focused' },
  { id: 'concerned', label: 'Sad / Worried', cmd: 'J:STATE sad' },
  { id: 'angry', label: 'Angry', cmd: 'J:STATE angry' },
  { id: 'scared', label: 'Scared', cmd: 'J:STATE scared' },
  { id: 'sleep', label: 'Sleepy', cmd: 'J:STATE sleepy' },
  { id: 'speaking', label: 'Speaking', cmd: 'J:STATE speaking' },
  { id: 'curious', label: 'Curious', cmd: 'J:STATE curious' },
  { id: 'alert', label: 'Alert', cmd: 'J:STATE alert' },
];

const MODELS = [
  'gemini-3.5-flash-lite',
  'local-llama',
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-4-neon',
];

const QUICK_PROMPTS = [
  'Check both my PC stats and your ESP32 health, then act happy!',
  'What is using the most CPU or RAM on my computer right now?',
  'List the files in my Downloads folder and give me a quick summary.',
  'Open https://youtube.com in my browser and wink at me!',
];

export default function App() {
  const [esp32Url, setEsp32Url] = useState('http://192.168.0.205');
  const [backend, setBackend] = useState('gemini');
  const [apiUrl, setApiUrl] = useState('');
  const [model, setModel] = useState('gemini-3.5-flash-lite');
  const [hasApiKey, setHasApiKey] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [r1Buddy, setR1Buddy] = useState('rabbit');
  const [r1Card, setR1Card] = useState(0);
  const [oledTextInput, setOledTextInput] = useState('');
  const [dlamGoal, setDlamGoal] = useState('');
  const [dlamAgent, setDlamAgent] = useState('build');
  const [dlamEngine, setDlamEngine] = useState({ engine: 'opencode', opencodeServerOnline: false });
  const [dlamBusy, setDlamBusy] = useState(false);
  const [dlamNote, setDlamNote] = useState('');
  const [dlamWorkflows, setDlamWorkflows] = useState([]);
  const [teachName, setTeachName] = useState('');
  const [teachInstructions, setTeachInstructions] = useState('');
  const [computerControl, setComputerControl] = useState(true);
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [hasFishApiKey, setHasFishApiKey] = useState(false);
  const [fishApiKeyInput, setFishApiKeyInput] = useState('');
  const [fishModel, setFishModel] = useState('s2.1-pro');
  const [fishVoiceId, setFishVoiceId] = useState('2680da81de8348a68e1f4dbaa79272f1');
  const [showVoiceSettings, setShowVoiceSettings] = useState(false);
  const [showVirtualDesktop, setShowVirtualDesktop] = useState(false);
  const [micVolume, setMicVolume] = useState(100);
  const [micMuted, setMicMuted] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [wakeEnabled, setWakeEnabled] = useState(false);
  const [wakeStatus, setWakeStatus] = useState('off'); // off | listening | armed | checking
  const [voiceNote, setVoiceNote] = useState('');
  const [espStatus, setEspStatus] = useState({ connected: false, state: 'idle' });
  const [pcStats, setPcStats] = useState(null);
  const [btInfo, setBtInfo] = useState({ devices: [], activeProfile: '' });
  const [btBusy, setBtBusy] = useState(false);
  const [memInfo, setMemInfo] = useState({ facts: [], factCount: 0, openCommitmentCount: 0 });
  const [newFact, setNewFact] = useState('');
  const [memNote, setMemNote] = useState('');
  const [netInfo, setNetInfo] = useState({ online: true, hotspotActive: false, hostname: '', urls: [] });
  const [llamaOk, setLlamaOk] = useState(false);
  const [gaze, setGaze] = useState({ dx: 0, dy: 0 });
  const [blinkSeq, setBlinkSeq] = useState(0);
  const [winkSeq, setWinkSeq] = useState(0);
  const [localEyeState, setLocalEyeState] = useState('idle');
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState([
    {
      role: 'assistant',
      text: 'OpenRabbit Studio online. Connected to your ESP32-WROOM-32 (60 FPS USB OLED mirror), Burrow Memory, OpenCode DLAM, and Rabbit Hole agents (Gemini, Antigravity, OpenClaw, Hermes, LiteLLM, Local AI).',
    },
  ]);

  const chatEndRef = useRef(null);
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const audioRef = useRef(null);
  const videoInputRef = useRef(null);
  const stateFlagsRef = useRef({ busy: false, speaking: false, recording: false });
  stateFlagsRef.current = { busy, speaking, recording };
  const handleSubmitRef = useRef(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, busy]);

  useEffect(() => {
    fetch('/api/config')
      .then((r) => r.json())
      .then((cfg) => {
        if (cfg.esp32Url) setEsp32Url(cfg.esp32Url);
        if (cfg.backend) setBackend(cfg.backend);
        if (cfg.apiUrl) setApiUrl(cfg.apiUrl);
        if (cfg.model) setModel(cfg.model);
        if (typeof cfg.hasApiKey === 'boolean') setHasApiKey(cfg.hasApiKey);
        if (typeof cfg.computerControl === 'boolean') setComputerControl(cfg.computerControl);
        if (typeof cfg.ttsEnabled === 'boolean') setTtsEnabled(cfg.ttsEnabled);
        if (typeof cfg.hasFishApiKey === 'boolean') setHasFishApiKey(cfg.hasFishApiKey);
        if (cfg.fishModel) setFishModel(cfg.fishModel);
        if (cfg.fishVoiceId) setFishVoiceId(cfg.fishVoiceId);
      })
      .catch(() => {});
    fetch('/api/audio/mic')
      .then((r) => r.json())
      .then((m) => {
        if (typeof m.volume === 'number') setMicVolume(m.volume);
        if (typeof m.muted === 'boolean') setMicMuted(m.muted);
      })
      .catch(() => {});
    fetch('/api/dlam/workflows')
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d.workflows)) setDlamWorkflows(d.workflows);
      })
      .catch(() => {});
    fetch('/api/dlam/status')
      .then((r) => r.json())
      .then((s) => {
        if (s?.ok) setDlamEngine(s);
      })
      .catch(() => {});
  }, []);

  async function updateMicVolume(vol, muted = micMuted) {
    const clamped = Math.max(0, Math.min(150, Math.round(Number(vol))));
    setMicVolume(clamped);
    setMicMuted(muted);
    try {
      await fetch('/api/audio/mic', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ volume: clamped, muted }),
      });
    } catch {}
  }

  useEffect(() => {
    let alive = true;
    let slowTick = 0;
    const poll = async () => {
      if (!alive || busy) return;
      try {
        const es = await fetch('/api/esp32/status').then((r) => r.json());
        if (alive) {
          setEspStatus(es);
          if (es?.state) setLocalEyeState(es.state);
        }
        if (slowTick % 4 === 0) {
          const [pc, bt, mem, net, ll] = await Promise.all([
            fetch('/api/pc/stats').then((r) => r.json()).catch(() => null),
            fetch('/api/bt/devices').then((r) => r.json()).catch(() => ({ devices: [], activeProfile: '' })),
            fetch('/api/memory').then((r) => r.json()).catch(() => ({ facts: [], factCount: 0, openCommitmentCount: 0 })),
            fetch('/api/network/status').then((r) => r.json()).catch(() => ({ online: true, hotspotActive: false, urls: [] })),
            fetch('/api/local-ai/status').then((r) => r.json()).catch(() => ({ ok: false })),
          ]);
          if (alive) {
            if (pc) setPcStats(pc);
            setBtInfo(bt);
            setMemInfo(mem);
            setNetInfo(net);
            setLlamaOk(Boolean(ll?.ok));
          }
        }
        slowTick++;
      } catch {
        // ignore transient errors
      }
    };
    poll();
    const id = setInterval(poll, 3000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [busy]);

  async function saveConfigPatch(patch) {
    const res = await fetch('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const j = await res.json();
    if (j.esp32Url) setEsp32Url(j.esp32Url);
    if (j.backend) setBackend(j.backend);
    if (j.apiUrl) setApiUrl(j.apiUrl);
    if (j.model) setModel(j.model);
    if (typeof j.hasApiKey === 'boolean') setHasApiKey(j.hasApiKey);
    if (typeof j.computerControl === 'boolean') setComputerControl(j.computerControl);
    if (typeof j.ttsEnabled === 'boolean') setTtsEnabled(j.ttsEnabled);
    if (typeof j.hasFishApiKey === 'boolean') setHasFishApiKey(j.hasFishApiKey);
    if (j.fishModel) setFishModel(j.fishModel);
    if (j.fishVoiceId) setFishVoiceId(j.fishVoiceId);
  }

  function playWakeChime() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      const ctx = new AC();
      const now = ctx.currentTime;
      [587.33, 880].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + i * 0.09);
        gain.gain.setValueAtTime(0.001, now + i * 0.09);
        gain.gain.exponentialRampToValueAtTime(0.14, now + i * 0.09 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.09 + 0.22);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + i * 0.09);
        osc.stop(now + i * 0.09 + 0.24);
      });
      setTimeout(() => ctx.close().catch(() => {}), 500);
    } catch {
      // ignore audio context errors
    }
  }

  async function transcribeBlob(blob, mimeType) {
    const base64 = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(String(reader.result || '').split(',')[1] || '');
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
    const res = await fetch('/api/stt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audioBase64: base64, mimeType }),
    });
    return await res.json();
  }

  // Continuous "Jarvis" wake-word listener using Web Audio VAD + /api/stt
  useEffect(() => {
    if (!wakeEnabled) {
      setWakeStatus('off');
      return;
    }

    let cancelled = false;
    let stream = null;
    let audioCtx = null;
    let activeRec = null;
    let armedUntil = 0;

    async function runLoop() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const AC = window.AudioContext || window.webkitAudioContext;
        audioCtx = new AC();
        const src = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 1024;
        src.connect(analyser);
        const pcm = new Float32Array(analyser.fftSize);
        const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : 'audio/webm';

        let noiseFloor = 0.015;
        let speechActive = false;
        let speechStart = 0;
        let lastVoiceAt = 0;
        let chunks = [];

        setWakeStatus('listening');

        const pollRms = () => {
          if (cancelled) return;
          const { busy: isBusy, speaking: isSpeaking, recording: isManualRec } = stateFlagsRef.current;

          if (isBusy || isSpeaking || isManualRec) {
            if (activeRec && activeRec.state === 'recording') {
              activeRec.onstop = null;
              activeRec.stop();
              activeRec = null;
              speechActive = false;
            }
            setTimeout(pollRms, 200);
            return;
          }

          analyser.getFloatTimeDomainData(pcm);
          let sum = 0;
          for (let i = 0; i < pcm.length; i++) sum += pcm[i] * pcm[i];
          const rms = Math.sqrt(sum / pcm.length);
          const now = Date.now();
          const isArmed = now < armedUntil;

          if (!speechActive) {
            noiseFloor = noiseFloor * 0.96 + rms * 0.04;
            const threshold = Math.max(0.025, noiseFloor * 2.5);
            if (rms > threshold) {
              speechActive = true;
              speechStart = now;
              lastVoiceAt = now;
              chunks = [];
              activeRec = new MediaRecorder(stream, { mimeType });
              activeRec.ondataavailable = (e) => {
                if (e.data.size > 0) chunks.push(e.data);
              };
              activeRec.onstop = async () => {
                const captured = new Blob(chunks, { type: mimeType });
                chunks = [];
                if (cancelled || captured.size < 450) {
                  setWakeStatus(Date.now() < armedUntil ? 'armed' : 'listening');
                  return;
                }
                setWakeStatus('checking');
                try {
                  const stt = await transcribeBlob(captured, mimeType);
                  const transcript = (stt.ok ? stt.text : '').trim();
                  if (!transcript) {
                    setWakeStatus(Date.now() < armedUntil ? 'armed' : 'listening');
                    return;
                  }
                  const wakeMatch = transcript.match(/\b(jarvis|jarvus|jarves|driver's)\b[,:\s-]*(.*)/i);
                  if (Date.now() < armedUntil && !wakeMatch) {
                    // Follow-up command after bare "Jarvis"
                    armedUntil = 0;
                    setWakeStatus('listening');
                    handleSubmitRef.current?.(transcript);
                  } else if (wakeMatch) {
                    playWakeChime();
                    const rest = (wakeMatch[2] || '').trim();
                    if (rest.length >= 2) {
                      armedUntil = 0;
                      setWakeStatus('listening');
                      handleSubmitRef.current?.(rest);
                    } else {
                      // Bare "Jarvis" heard -> arm for follow-up command for 8 seconds
                      armedUntil = Date.now() + 8000;
                      setWakeStatus('armed');
                      sendEspCmd('J:STATE listening');
                      setVoiceNote('Heard "Jarvis" — listening for your command...');
                    }
                  } else {
                    setWakeStatus('listening');
                  }
                } catch {
                  setWakeStatus('listening');
                }
              };
              activeRec.start();
            } else if (!isArmed) {
              setWakeStatus('listening');
            }
          } else {
            const threshold = Math.max(0.02, noiseFloor * 2.0);
            if (rms > threshold) lastVoiceAt = now;
            const silenceMs = isArmed ? 1300 : 950;
            const maxMs = isArmed ? 8000 : 4500;
            if (now - lastVoiceAt > silenceMs || now - speechStart > maxMs) {
              speechActive = false;
              if (activeRec && activeRec.state === 'recording') {
                activeRec.stop();
              }
              activeRec = null;
            }
          }

          setTimeout(pollRms, 70);
        };

        pollRms();
      } catch (err) {
        setVoiceNote(`Wake word mic error: ${err.message}`);
        setWakeEnabled(false);
        setWakeStatus('off');
      }
    }

    runLoop();
    return () => {
      cancelled = true;
      if (activeRec && activeRec.state === 'recording') {
        activeRec.onstop = null;
        activeRec.stop();
      }
      if (stream) stream.getTracks().forEach((t) => t.stop());
      if (audioCtx) audioCtx.close().catch(() => {});
    };
  }, [wakeEnabled]);

  function stopAudio() {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    setSpeaking(false);
  }

  function speakBrowserFallback(text) {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.rate = 1.02;
        u.onend = () => {
          setSpeaking(false);
          sendEspCmd('J:AUTO');
        };
        u.onerror = () => {
          setSpeaking(false);
          sendEspCmd('J:AUTO');
        };
        window.speechSynthesis.speak(u);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  async function speakText(text, forceLocal = false) {
    if (!text) return;
    stopAudio();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeaking(true);
    setVoiceNote('');
    sendEspCmd('J:STATE speaking');
    try {
      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, forceLocal }),
      });
      if (!res.ok) {
        if (speakBrowserFallback(text)) {
          setVoiceNote('Using local browser voice fallback');
          return;
        }
        const err = await res.json().catch(() => ({}));
        setVoiceNote(err.error || `TTS error (${res.status})`);
        setSpeaking(false);
        return;
      }
      const engine = res.headers.get('X-TTS-Engine') || '';
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onended = () => {
        URL.revokeObjectURL(url);
        audioRef.current = null;
        setSpeaking(false);
        sendEspCmd('J:AUTO');
      };
      audio.onerror = () => {
        URL.revokeObjectURL(url);
        audioRef.current = null;
        if (!speakBrowserFallback(text)) setSpeaking(false);
      };
      await audio.play();
      if (engine.startsWith('local-')) {
        setVoiceNote(`Speaking via ${engine} (offline fallback)`);
      }
    } catch (e) {
      if (speakBrowserFallback(text)) {
        setVoiceNote('Using local browser voice fallback');
        return;
      }
      setVoiceNote(e.message);
      setSpeaking(false);
    }
  }

  async function toggleRecording() {
    if (recording) {
      recorderRef.current?.stop();
      setRecording(false);
      return;
    }
    stopAudio();
    setVoiceNote('');
    try {
      const rawStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      let recordStream = rawStream;
      let audioCtx = null;
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) {
          audioCtx = new AC();
          const src = audioCtx.createMediaStreamSource(rawStream);
          const gain = audioCtx.createGain();
          gain.gain.value = micMuted ? 0 : Math.max(0, Math.min(2.0, micVolume / 100));
          const dest = audioCtx.createMediaStreamDestination();
          src.connect(gain);
          gain.connect(dest);
          recordStream = dest.stream;
        }
      } catch {}
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';
      const rec = new MediaRecorder(recordStream, { mimeType });
      chunksRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      rec.onstop = async () => {
        rawStream.getTracks().forEach((t) => t.stop());
        if (audioCtx) audioCtx.close().catch(() => {});
        const blob = new Blob(chunksRef.current, { type: mimeType });
        if (blob.size < 200) return;
        setTranscribing(true);
        try {
          const base64 = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(String(reader.result || '').split(',')[1] || '');
            reader.onerror = reject;
            reader.readAsDataURL(blob);
          });
          const res = await fetch('/api/stt', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ audioBase64: base64, mimeType }),
          });
          const j = await res.json();
          setTranscribing(false);
          if (j.ok && j.text) {
            handleSubmit(j.text);
          } else {
            setVoiceNote(j.error || 'Could not transcribe audio.');
          }
        } catch (e) {
          setTranscribing(false);
          setVoiceNote(e.message);
        }
      };
      recorderRef.current = rec;
      rec.start();
      setRecording(true);
      sendEspCmd('J:STATE listening');
    } catch (e) {
      setVoiceNote(`Mic error: ${e.message}`);
    }
  }

  async function sendEspCmd(line) {
    const clean = String(line || '').trim();
    if (clean === 'J:BLINK') setBlinkSeq((n) => n + 1);
    else if (clean === 'J:WINK') setWinkSeq((n) => n + 1);
    else if (clean === 'J:AUTO') { setLocalEyeState('idle'); setGaze({ dx: 0, dy: 0 }); }
    else if (clean.startsWith('J:STATE ')) setLocalEyeState(clean.slice(8).trim() || 'idle');
    try {
      const r = await fetch('/api/esp32/cmd', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ line }),
      });
      const j = await r.json();
      if (j.state) setEspStatus((prev) => ({ ...prev, state: j.state }));
      return j;
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }

  async function handleSubmit(textOverride, imageOverride = null) {
    const text = (textOverride ?? input).trim();
    if (!text || busy) return;
    if (!textOverride) setInput('');

    // Shortcut: raw J: ESP32 command
    if (text.startsWith('J:')) {
      setMessages((m) => [...m, { role: 'user', text }]);
      const res = await sendEspCmd(text);
      setMessages((m) => [
        ...m,
        {
          role: res.ok ? 'assistant' : 'error',
          text: res.ok ? `ESP32 -> ${res.reply || 'OK'}` : `ESP32 error: ${res.error}`,
        },
      ]);
      return;
    }

    // Shortcut: !cmd direct shell command on PC
    if (text.startsWith('!')) {
      const cmd = text.slice(1).trim();
      setMessages((m) => [...m, { role: 'user', text }]);
      setBusy(true);
      try {
        const r = await fetch('/api/pc/exec', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ command: cmd }),
        });
        const j = await r.json();
        setMessages((m) => [
          ...m,
          {
            role: 'assistant',
            text: j.output || '(no output)',
            toolCalls: [{ name: 'pc_run_command', target: 'pc', args: { command: cmd }, result: j.output }],
          },
        ]);
      } catch (e) {
        setMessages((m) => [...m, { role: 'error', text: e.message }]);
      }
      setBusy(false);
      return;
    }

    // Full Jarvis AI Chat (with ESP32 + PC tools + optional live video frame)
    const imageBase64 = imageOverride || videoInputRef.current?.captureFrame?.() || null;
    setMessages((m) => [...m, { role: 'user', text, imageBase64 }]);
    setBusy(true);
    setEspStatus((prev) => ({ ...prev, state: 'thinking' }));
    try {
      const r = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text, imageBase64 }),
      });
      const j = await r.json();
      setMessages((m) => [
        ...m,
        {
          role: j.ok ? 'assistant' : 'error',
          text: j.reply || '(empty reply)',
          toolCalls: j.toolCalls || [],
          model: j.model,
        },
      ]);
      if (j.ok && j.reply && ttsEnabled) {
        speakText(j.reply);
      }
    } catch (e) {
      setMessages((m) => [...m, { role: 'error', text: e.message }]);
    }
    setBusy(false);
  }
  handleSubmitRef.current = handleSubmit;

  async function clearChat() {
    await fetch('/api/chat/clear', { method: 'POST' }).catch(() => {});
    setMessages([{ role: 'assistant', text: 'Conversation cleared. Ready for your next command.' }]);
  }

  const eyeState = espStatus?.state || 'idle';

  return (
    <div className="studio">
      <header className="topbar">
        <div className="brand">
          <span className={`led ${espStatus.connected ? (busy ? 'warn' : '') : 'off'}`} />
          <div>
            <h1>OPENRABBIT STUDIO</h1>
            <div className="brand-sub">Just ask. Hop to it. · 60 FPS ESP32 Bridge</div>
          </div>
        </div>

        <div className="top-controls">
          <span className="pill">
            <Wifi size={13} /> ESP32 <strong>{espStatus.connected ? espStatus.ip : 'OFFLINE'}</strong>
          </span>

          <input
            className="top-input"
            style={{ width: 175 }}
            value={esp32Url}
            onChange={(e) => setEsp32Url(e.target.value)}
            onBlur={() => saveConfigPatch({ esp32Url })}
            onKeyDown={(e) => e.key === 'Enter' && saveConfigPatch({ esp32Url })}
            placeholder="auto or http://192.168.0.205"
            title="ESP32 IP, URL, or auto (USB)"
          />

          <button
            onClick={() => {
              const url = /^https?:\/\//i.test(esp32Url)
                ? esp32Url
                : (espStatus.ip && /^\d+\.\d+\.\d+\.\d+$/.test(espStatus.ip)
                    ? `http://${espStatus.ip}/`
                    : 'http://192.168.0.205/');
              window.open(url, '_blank', 'noopener,noreferrer');
            }}
            title="Open ESP32 on-device Jarvis-Orb Web UI"
          >
            <Sparkles size={13} /> Orb UI
          </button>

          <select
            className="top-select"
            value={model}
            onChange={(e) => saveConfigPatch({ model: e.target.value })}
            title="AI Model"
          >
            {MODELS.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          <button
            className={wakeEnabled ? 'wake-active' : ''}
            onClick={() => {
              setVoiceNote('');
              setWakeEnabled((v) => !v);
            }}
            title='Hands-free "Jarvis" wake word listener'
          >
            {wakeEnabled ? <Ear size={13} /> : <EarOff size={13} />}
            Wake &quot;Jarvis&quot;: {wakeEnabled ? wakeStatus.toUpperCase() : 'OFF'}
          </button>

          <button
            className={ttsEnabled ? 'toggle-on' : 'toggle-off'}
            onClick={() => {
              if (speaking) stopAudio();
              saveConfigPatch({ ttsEnabled: !ttsEnabled });
            }}
            title="Auto-speak replies with Fish Audio TTS"
          >
            {ttsEnabled ? <Volume2 size={13} /> : <VolumeX size={13} />}
            Fish TTS: {ttsEnabled ? 'ON' : 'OFF'}
          </button>

          <button
            className={showVoiceSettings ? 'active' : (!hasApiKey ? 'warn' : '')}
            onClick={() => setShowVoiceSettings((v) => !v)}
            title="Configure Gemini AI & Fish Audio API Keys"
          >
            <Settings size={13} /> {hasApiKey ? 'API Keys' : 'Set API Key'}
          </button>

          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '4px 8px',
              border: '1px solid var(--line)',
              background: '#040e10',
              fontSize: '0.72rem',
              color: micMuted ? 'var(--bad)' : 'var(--ink-2)',
            }}
            title="Adjust system microphone volume & recording input gain (0%–150%)"
          >
            <button
              style={{ padding: '2px 4px', border: 'none', background: 'transparent' }}
              onClick={(e) => {
                e.preventDefault();
                updateMicVolume(micVolume, !micMuted);
              }}
              title={micMuted ? 'Unmute microphone' : 'Mute microphone'}
            >
              {micMuted ? <MicOff size={13} /> : <Mic size={13} />}
            </button>
            <input
              type="range"
              min={0}
              max={150}
              step={5}
              value={micMuted ? 0 : micVolume}
              onChange={(e) => updateMicVolume(Number(e.target.value), false)}
              style={{ width: 78, accentColor: 'var(--accent)', cursor: 'pointer' }}
            />
            <span style={{ minWidth: 34, textAlign: 'right' }}>{micMuted ? 'MUTE' : `${micVolume}%`}</span>
          </label>

          <button
            className={showVirtualDesktop ? 'toggle-on' : ''}
            onClick={() => setShowVirtualDesktop((v) => !v)}
            title="Toggle Jarvis's isolated Virtual Desktop (:99)"
          >
            <Monitor size={13} /> Virtual Desktop
          </button>

          <button
            className={computerControl ? 'toggle-on' : 'toggle-off'}
            onClick={() => saveConfigPatch({ computerControl: !computerControl })}
            title="Allow Jarvis to run tools on this computer"
          >
            {computerControl ? <Shield size={13} /> : <ShieldOff size={13} />}
            PC Control: {computerControl ? 'ON' : 'OFF'}
          </button>
        </div>
      </header>

      {showVoiceSettings && (
        <div className="voice-drawer">
          <label>
            Gemini API Key:
            <input
              className="top-input"
              type="password"
              style={{ width: 220 }}
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder={hasApiKey ? '•••••••• (saved)' : 'Paste Gemini / AI API key'}
            />
          </label>
          <label>
            API Endpoint:
            <input
              className="top-input"
              style={{ width: 240 }}
              value={apiUrl}
              onChange={(e) => setApiUrl(e.target.value)}
              placeholder="OpenAI-compatible /v1/chat/completions"
            />
          </label>
          <label>
            AI Model:
            <input
              className="top-input"
              style={{ width: 170 }}
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="gemini-3.5-flash-lite"
            />
          </label>
          <label>
            Fish API Key:
            <input
              className="top-input"
              type="password"
              style={{ width: 200 }}
              value={fishApiKeyInput}
              onChange={(e) => setFishApiKeyInput(e.target.value)}
              placeholder={hasFishApiKey ? '•••••••• (saved)' : 'Paste fish.audio API key'}
            />
          </label>
          <label>
            Fish Model:
            <select
              className="top-select"
              value={fishModel}
              onChange={(e) => setFishModel(e.target.value)}
            >
              <option value="s2.1-pro">s2.1-pro</option>
              <option value="drama-3">drama-3</option>
              <option value="s2.1-pro-free">s2.1-pro-free</option>
            </select>
          </label>
          <label>
            Voice ID:
            <input
              className="top-input"
              style={{ width: 220 }}
              value={fishVoiceId}
              onChange={(e) => setFishVoiceId(e.target.value)}
              placeholder="Fish reference_id"
            />
          </label>
          <button
            className="primary"
            onClick={async () => {
              const patch = { model, apiUrl, fishModel, fishVoiceId };
              if (apiKeyInput.trim()) patch.apiKey = apiKeyInput.trim();
              if (fishApiKeyInput.trim()) patch.fishApiKey = fishApiKeyInput.trim();
              await saveConfigPatch(patch);
              setApiKeyInput('');
              setFishApiKeyInput('');
              setVoiceNote('API keys & settings saved.');
            }}
          >
            Save
          </button>
          <button onClick={() => speakText('Jarvis voice link online and ready.')}>Test Voice</button>
          {voiceNote && <span style={{ color: 'var(--warn)' }}>{voiceNote}</span>}
        </div>
      )}

      <main className="workspace">
        <aside className="sidebar">
          <section className="card">
            <div className="card-head">
              <h2>
                <Sparkles size={14} /> OpenRabbit &amp; 60 FPS OLED
              </h2>
              <span>{espStatus.connected ? `${espStatus.rssi ?? '--'} dBm` : 'Disconnected'}</span>
            </div>

            {(recording || speaking || eyeState === 'listening') && (
              <div className="or-wave" aria-label="Listening waveform">
                {[34, 58, 82, 96, 100, 96, 82, 58, 34].map((h, i) => (
                  <span key={i} className="or-wave-bar" style={{ height: `${Math.round(h * 0.34)}px`, animationDelay: `${i * 0.08}s` }} />
                ))}
              </div>
            )}

            <div className="orb-stage">
              {r1Buddy === 'rabbit' ? (
                <RabbitBuddySvg
                  state={eyeState}
                  gazeX={gaze.dx}
                  gazeY={gaze.dy}
                  onPet={() => {
                    sendEspCmd('J:STATE happy');
                    setLocalEyeState('happy');
                  }}
                />
              ) : (
                <JarvisOrb state={eyeState} gazeX={gaze.dx} gazeY={gaze.dy} />
              )}
              <div className="orb-caption">
                <span>{r1Buddy === 'rabbit' ? 'R1 RABBIT' : 'COZMO'} • {eyeState.toUpperCase()}</span>
                <span>AGENT: {backend.toUpperCase()}</span>
              </div>
            </div>

            <OledMirror paused={busy} />
          </section>

          <section className="card">
            <div className="card-head">
              <h2>
                <Sparkles size={14} /> Burrow Quick Actions
              </h2>
              <span>OPENRABBIT</span>
            </div>
            <div className="burrow-mini-grid">
              <button
                className="burrow-tile"
                style={{ background: '#FF9429', color: '#08080A' }}
                onClick={() => handleSubmit('Check my PC stats and ESP32 health, then act happy!')}
              >
                <span className="bt-kicker">SYSTEM</span>
                <span className="bt-val">PC Health</span>
              </button>
              <button
                className="burrow-tile"
                style={{ background: '#8B5CF6', color: '#FFFFFF' }}
                onClick={() => runDlam('media_toggle')}
              >
                <span className="bt-kicker">MUSIC</span>
                <span className="bt-val">Play / Pause</span>
              </button>
              <button
                className="burrow-tile"
                style={{ background: '#10D9A3', color: '#08080A' }}
                onClick={() => runDlam('screen_summary')}
              >
                <span className="bt-kicker">DLAM</span>
                <span className="bt-val">Screen AI</span>
              </button>
              <button
                className="burrow-tile"
                style={{ background: '#FF4B7D', color: '#08080A' }}
                onClick={() => handleSubmit('Translate "Check, please" into Spanish and Japanese')}
              >
                <span className="bt-kicker">TRANSLATE</span>
                <span className="bt-val">Hola</span>
              </button>
            </div>
          </section>

          <section className="card">
            <div className="card-head">
              <h2 style={{ color: '#FF4D00' }}>
                <Sparkles size={14} /> Rabbit Hole &amp; Agents
              </h2>
              <span>{backend.toUpperCase()}</span>
            </div>

            <div className="row" style={{ marginBottom: 6 }}>
              <button
                className={r1Buddy === 'rabbit' ? 'active' : ''}
                onClick={() => {
                  setR1Buddy('rabbit');
                  sendEspCmd('J:BUDDY rabbit');
                }}
              >
                R1 Rabbit
              </button>
              <button
                className={r1Buddy === 'cozmo' ? 'active' : ''}
                onClick={() => {
                  setR1Buddy('cozmo');
                  sendEspCmd('J:BUDDY cozmo');
                }}
              >
                Cozmo Eyes
              </button>
            </div>

            <div className="mode-grid" style={{ marginBottom: 6 }}>
              {[
                { id: 0, label: 'R1 Home' },
                { id: 1, label: 'Voice AI' },
                { id: 2, label: 'DLAM' },
                { id: 3, label: 'Agents' },
                { id: 4, label: 'System' },
              ].map((c) => (
                <button
                  key={c.id}
                  className={r1Card === c.id ? 'active' : ''}
                  onClick={() => {
                    setR1Card(c.id);
                    sendEspCmd(`J:CARD ${c.id}`);
                  }}
                >
                  {c.label}
                </button>
              ))}
            </div>

            <div className="mode-grid" style={{ marginBottom: 6 }}>
              {[
                { id: 'gemini', label: 'Gemini' },
                { id: 'antigravity', label: 'Antigravity' },
                { id: 'openclaw', label: 'OpenClaw' },
                { id: 'hermes', label: 'Hermes' },
                { id: 'litellm', label: 'LiteLLM' },
                { id: 'local', label: 'Local AI' },
              ].map((b) => (
                <button
                  key={b.id}
                  className={backend === b.id ? 'active' : ''}
                  onClick={async () => {
                    await saveConfigPatch({ backend: b.id });
                    sendEspCmd(`J:BACKEND ${b.id}`);
                  }}
                >
                  {b.label}
                </button>
              ))}
            </div>

            <div className="row">
              <input
                className="top-input"
                style={{ flex: 1 }}
                value={oledTextInput}
                onChange={(e) => setOledTextInput(e.target.value)}
                placeholder="Push text to ESP32 OLED..."
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && oledTextInput.trim()) {
                    sendEspCmd(`J:TEXT ${oledTextInput.trim()}`);
                    setR1Card(1);
                    setOledTextInput('');
                  }
                }}
              />
              <button
                className="primary"
                onClick={() => {
                  if (!oledTextInput.trim()) return;
                  sendEspCmd(`J:TEXT ${oledTextInput.trim()}`);
                  setR1Card(1);
                  setOledTextInput('');
                }}
              >
                Send
              </button>
            </div>
          </section>

          <section className="card">
            <div className="card-head">
              <h2>
                <Sparkles size={14} /> DLAM // OpenCode
              </h2>
              <span>
                {dlamBusy
                  ? 'RUNNING...'
                  : dlamEngine.opencodeServerOnline
                    ? 'OPENCODE :4096'
                    : dlamEngine.opencodeInstalled
                      ? 'OPENCODE CLI'
                      : 'READY'}
              </span>
            </div>

            <div className="row" style={{ marginBottom: 6 }}>
              <button
                className={dlamAgent === 'build' ? 'active' : ''}
                onClick={() => setDlamAgent('build')}
              >
                Agent: Build
              </button>
              <button
                className={dlamAgent === 'plan' ? 'active' : ''}
                onClick={() => setDlamAgent('plan')}
              >
                Agent: Plan
              </button>
            </div>

            <div className="row" style={{ marginBottom: 6 }}>
              <input
                className="top-input"
                style={{ flex: 1 }}
                value={dlamGoal}
                onChange={(e) => setDlamGoal(e.target.value)}
                placeholder="LAM goal (e.g. open spotify & check RAM)..."
                onKeyDown={async (e) => {
                  if (e.key === 'Enter' && dlamGoal.trim() && !dlamBusy) {
                    const g = dlamGoal.trim();
                    setDlamGoal('');
                    setDlamBusy(true);
                    setDlamNote('Running LAM...');
                    try {
                      const r = await fetch('/api/dlam/run', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ goal: g, agent: dlamAgent }),
                      }).then((x) => x.json());
                      setDlamNote(r.reply || r.error || 'Done');
                    } catch (err) {
                      setDlamNote(`Error: ${err.message}`);
                    } finally {
                      setDlamBusy(false);
                    }
                  }
                }}
              />
              <button
                className="primary"
                disabled={dlamBusy}
                onClick={async () => {
                  if (!dlamGoal.trim() || dlamBusy) return;
                  const g = dlamGoal.trim();
                  setDlamGoal('');
                  setDlamBusy(true);
                  setDlamNote('Running LAM...');
                  try {
                    const r = await fetch('/api/dlam/run', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ goal: g }),
                    }).then((x) => x.json());
                    setDlamNote(r.reply || r.error || 'Done');
                  } catch (err) {
                    setDlamNote(`Error: ${err.message}`);
                  } finally {
                    setDlamBusy(false);
                  }
                }}
              >
                Run
              </button>
            </div>

            <div className="mode-grid" style={{ marginBottom: 6 }}>
              {[
                { id: 'media_toggle', label: 'Media Play/Pause' },
                { id: 'open_youtube', label: 'Open YouTube' },
                { id: 'screen_summary', label: 'PC Summary' },
                { id: 'run_taught', label: 'Run Taught' },
              ].map((a) => (
                <button
                  key={a.id}
                  disabled={dlamBusy}
                  onClick={async () => {
                    setDlamBusy(true);
                    setDlamNote(`Running ${a.label}...`);
                    try {
                      const r = await fetch('/api/dlam/run', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ actionId: a.id }),
                      }).then((x) => x.json());
                      setDlamNote(r.reply || r.error || 'Done');
                    } catch (err) {
                      setDlamNote(`Error: ${err.message}`);
                    } finally {
                      setDlamBusy(false);
                    }
                  }}
                >
                  {a.label}
                </button>
              ))}
            </div>

            {dlamNote && (
              <div style={{ fontSize: '0.72rem', color: 'var(--warn)', marginBottom: 6 }}>
                {dlamNote}
              </div>
            )}

            <div style={{ fontSize: '0.7rem', color: 'var(--ink-3)', marginBottom: 4 }}>
              TEACH MODE (SAVE REPLAYABLE WORKFLOW FOR ESP32):
            </div>
            <div className="row" style={{ marginBottom: 4 }}>
              <input
                className="top-input"
                style={{ width: 110 }}
                value={teachName}
                onChange={(e) => setTeachName(e.target.value)}
                placeholder="Name"
              />
              <input
                className="top-input"
                style={{ flex: 1 }}
                value={teachInstructions}
                onChange={(e) => setTeachInstructions(e.target.value)}
                placeholder="Steps (e.g. open github & wink)"
              />
              <button
                onClick={async () => {
                  if (!teachName.trim() || !teachInstructions.trim()) return;
                  const r = await fetch('/api/dlam/workflows', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name: teachName.trim(), instructions: teachInstructions.trim() }),
                  }).then((x) => x.json());
                  if (Array.isArray(r.workflows)) setDlamWorkflows(r.workflows);
                  setTeachName('');
                  setTeachInstructions('');
                  setDlamNote(`Taught workflow "${r.workflow?.name}"!`);
                }}
              >
                Teach
              </button>
            </div>
            {dlamWorkflows.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
                {dlamWorkflows.slice(0, 4).map((wf) => (
                  <div key={wf.id} className="row" style={{ justifyContent: 'space-between', fontSize: '0.72rem' }}>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      ▸ {wf.name}
                    </span>
                    <div className="row">
                      <button
                        disabled={dlamBusy}
                        onClick={async () => {
                          setDlamBusy(true);
                          setDlamNote(`Running ${wf.name}...`);
                          try {
                            const r = await fetch('/api/dlam/run', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ actionId: wf.id }),
                            }).then((x) => x.json());
                            setDlamNote(r.reply || r.error || 'Done');
                          } finally {
                            setDlamBusy(false);
                          }
                        }}
                      >
                        Run
                      </button>
                      <button
                        onClick={async () => {
                          const r = await fetch(`/api/dlam/workflows/${encodeURIComponent(wf.id)}`, { method: 'DELETE' }).then((x) => x.json());
                          if (Array.isArray(r.workflows)) setDlamWorkflows(r.workflows);
                        }}
                      >
                        ×
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="card">
            <div className="card-head">
              <h2>
                <Eye size={14} /> Expressions &amp; Gaze
              </h2>
              <span>0.96&quot; Blue OLED</span>
            </div>

            <div className="mode-grid">
              {MODES.map((m) => (
                <button
                  key={m.id}
                  className={eyeState === m.id ? 'active' : ''}
                  onClick={() => sendEspCmd(m.cmd)}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div className="row">
              <button onClick={() => sendEspCmd('J:BLINK')}>Blink</button>
              <button onClick={() => sendEspCmd('J:WINK')}>Wink</button>
              <button onClick={() => sendEspCmd('J:PING')}>Ping</button>
            </div>

            <GazePad
              onGaze={(dx, dy) => {
                setGaze({ dx, dy });
                sendEspCmd(`J:GAZE ${dx} ${dy}`);
              }}
            />
          </section>

          <section className="card">
            <div className="card-head">
              <h2>
                <Headphones size={14} /> Bluetooth Headset &amp; Mic
              </h2>
              <span>{btInfo.activeProfile || 'Idle'}</span>
            </div>
            {btInfo.devices.length === 0 ? (
              <div style={{ fontSize: '0.72rem', color: 'var(--ink-3)' }}>No paired Bluetooth devices found.</div>
            ) : (
              <div style={{ display: 'grid', gap: 6 }}>
                {btInfo.devices.map((d) => (
                  <div
                    key={d.mac}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 6,
                      padding: '6px 8px',
                      border: '1px solid var(--line)',
                      background: '#040e10',
                      fontSize: '0.72rem',
                    }}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      <Bluetooth size={11} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                      {d.name}
                    </span>
                    <button
                      disabled={btBusy}
                      className={d.connected ? 'toggle-on' : ''}
                      style={{ padding: '4px 8px', fontSize: '0.66rem' }}
                      onClick={async () => {
                        setBtBusy(true);
                        await fetch(d.connected ? '/api/bt/disconnect' : '/api/bt/connect', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ mac: d.mac, profile: 'headset' }),
                        }).catch(() => {});
                        const fresh = await fetch('/api/bt/devices').then((r) => r.json()).catch(() => btInfo);
                        setBtInfo(fresh);
                        setBtBusy(false);
                      }}
                    >
                      {d.connected ? 'Disconnect' : 'Connect + Mic'}
                    </button>
                  </div>
                ))}
                {btInfo.devices.some((d) => d.connected) && (
                  <div className="row">
                    <button
                      disabled={btBusy}
                      className={btInfo.activeProfile.includes('headset') ? 'active' : ''}
                      onClick={async () => {
                        const c = btInfo.devices.find((d) => d.connected);
                        if (!c) return;
                        setBtBusy(true);
                        await fetch('/api/bt/profile', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ mac: c.mac, profile: 'headset' }),
                        });
                        setBtInfo(await fetch('/api/bt/devices').then((r) => r.json()));
                        setBtBusy(false);
                      }}
                    >
                      Headset (Mic+Audio)
                    </button>
                    <button
                      disabled={btBusy}
                      className={btInfo.activeProfile.includes('a2dp') ? 'active' : ''}
                      onClick={async () => {
                        const c = btInfo.devices.find((d) => d.connected);
                        if (!c) return;
                        setBtBusy(true);
                        await fetch('/api/bt/profile', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ mac: c.mac, profile: 'a2dp' }),
                        });
                        setBtInfo(await fetch('/api/bt/devices').then((r) => r.json()));
                        setBtBusy(false);
                      }}
                    >
                      Hi-Fi (A2DP)
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>

          <section className="card">
            <div className="card-head">
              <h2>
                <Wifi size={14} /> Offline Broadcast &amp; Local AI
              </h2>
              <span style={{ color: netInfo.online ? 'var(--accent)' : 'var(--warn)' }}>
                {netInfo.online ? 'ONLINE' : 'OFFLINE'} · llama.cpp {llamaOk ? 'ON' : 'OFF'}
              </span>
            </div>
            <div style={{ fontSize: '0.7rem', color: 'var(--ink-2)', wordBreak: 'break-all' }}>
              {(netInfo.urls || []).map((u) => `${u}/orb`).join(' · ') || 'http://localhost:4242/orb'}
            </div>
            <div className="row">
              <button onClick={() => window.open('/orb', '_blank', 'noopener,noreferrer')}>
                Open Offline Orb
              </button>
              <button
                className={model === 'local-llama' ? 'active' : ''}
                onClick={() => saveConfigPatch({ model: model === 'local-llama' ? 'gemini-3.5-flash-lite' : 'local-llama' })}
              >
                {model === 'local-llama' ? 'Using Local AI' : 'Use Local AI'}
              </button>
              <button
                className={netInfo.hotspotActive ? 'active' : ''}
                onClick={async () => {
                  const r = await fetch('/api/network/hotspot', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ enable: !netInfo.hotspotActive }),
                  }).then((x) => x.json());
                  setMemNote(r.msg || r.error || '');
                }}
              >
                {netInfo.hotspotActive ? 'Stop Hotspot' : 'Hotspot'}
              </button>
            </div>
          </section>

          <section className="card">
            <div className="card-head">
              <h2>
                <Cpu size={14} /> Jarvis Memory ({memInfo.factCount || 0})
              </h2>
              <span>~/Jarvis/ESP32-Memory</span>
            </div>
            <div style={{ display: 'flex', gap: 4 }}>
              <input
                className="top-input"
                style={{ flex: 1, fontSize: '0.72rem' }}
                value={newFact}
                onChange={(e) => setNewFact(e.target.value)}
                placeholder="Add a fact to remember..."
                onKeyDown={async (e) => {
                  if (e.key === 'Enter' && newFact.trim()) {
                    const r = await fetch('/api/memory/facts', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ text: newFact.trim() }),
                    }).then((x) => x.json());
                    setNewFact('');
                    setMemNote(r.ok ? 'Fact saved to laptop memory.' : (r.error || 'Rejected'));
                    setMemInfo(await fetch('/api/memory').then((x) => x.json()));
                  }
                }}
              />
              <button
                onClick={async () => {
                  if (!newFact.trim()) return;
                  const r = await fetch('/api/memory/facts', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ text: newFact.trim() }),
                  }).then((x) => x.json());
                  setNewFact('');
                  setMemNote(r.ok ? 'Fact saved.' : (r.error || 'Rejected'));
                  setMemInfo(await fetch('/api/memory').then((x) => x.json()));
                }}
              >
                Save
              </button>
            </div>
            <div style={{ maxHeight: 130, overflowY: 'auto', display: 'grid', gap: 4 }}>
              {(memInfo.facts || []).slice().reverse().map((f) => (
                <div
                  key={f.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 6,
                    padding: '4px 6px',
                    background: '#040e10',
                    border: '1px solid var(--line)',
                    fontSize: '0.68rem',
                  }}
                >
                  <span>{f.text}</span>
                  <button
                    style={{ padding: '1px 5px', fontSize: '0.65rem' }}
                    onClick={async () => {
                      await fetch(`/api/memory/facts/${encodeURIComponent(f.id)}`, { method: 'DELETE' });
                      setMemInfo(await fetch('/api/memory').then((x) => x.json()));
                    }}
                    title="Forget fact"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
            <div className="row">
              <button
                onClick={async () => {
                  const r = await fetch('/api/memory/backup', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ label: 'studio' }),
                  }).then((x) => x.json());
                  setMemNote(r.ok ? `Backed up: ${r.filename}` : (r.error || 'Backup failed'));
                }}
              >
                Backup Now
              </button>
              <button
                onClick={async () => {
                  const r = await fetch('/api/memory/sync-jarvis', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ alsoExportToJarvis: true }),
                  }).then((x) => x.json());
                  setMemNote(r.ok ? `Synced (${r.totalFacts} facts)` : (r.error || 'Sync failed'));
                  setMemInfo(await fetch('/api/memory').then((x) => x.json()));
                }}
              >
                Sync Jarvis
              </button>
            </div>
            {memNote && <div style={{ fontSize: '0.68rem', color: 'var(--warn)' }}>{memNote}</div>}
          </section>

          <section className="card">
            <div className="card-head">
              <h2>
                <Camera size={14} /> Video Input (Vision)
              </h2>
              <span>Auto-attaches to chat</span>
            </div>
            <VideoInput
              ref={videoInputRef}
              onSnap={() => handleSubmit('What do you see right now?')}
            />
          </section>

          <section className="card">
            <div className="card-head">
              <h2>
                <Keyboard size={14} /> Keyboard &amp; Mouse Out
              </h2>
              <span>Universal HID</span>
            </div>
            <div className="row">
              <button
                onClick={() =>
                  fetch('/api/pc/hid', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ op: 'click', button: 'left' }),
                  })
                }
              >
                <MousePointer size={12} /> Click
              </button>
              <button
                onClick={() =>
                  fetch('/api/pc/hid', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ op: 'scroll', amount: -3 }),
                  })
                }
              >
                Scroll ↓
              </button>
              <button
                onClick={() =>
                  fetch('/api/pc/hid', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ op: 'key', combo: 'space' }),
                  })
                }
              >
                Space
              </button>
            </div>
          </section>

          <section className="card">
            <div className="card-head">
              <h2>
                <Monitor size={14} /> This Computer
              </h2>
              <span>{pcStats ? pcStats.hostname : '...'}</span>
            </div>

            <div className="stats">
              <div className="stat">
                <div className="k">CPU Load (1m)</div>
                <div className="v">{pcStats ? `${pcStats.load1m} / ${pcStats.cpus}c` : '--'}</div>
              </div>
              <div className="stat">
                <div className="k">Memory</div>
                <div className="v">
                  {pcStats ? `${pcStats.memUsedGB}/${pcStats.memTotalGB} GB` : '--'}
                </div>
              </div>
              <div className="stat">
                <div className="k">Disk (/)</div>
                <div className="v">{pcStats ? pcStats.disk : '--'}</div>
              </div>
              <div className="stat">
                <div className="k">Uptime</div>
                <div className="v">{pcStats ? `${pcStats.uptimeMin} min` : '--'}</div>
              </div>
            </div>
          </section>
        </aside>

        <section className="chat-panel">
          {showVirtualDesktop && (
            <VirtualDesktop
              onInspectFrame={(base64) => {
                handleSubmit('Look at your Virtual Desktop screen and tell me what is on it.', base64);
              }}
            />
          )}
          <div className="card-head">
            <h2>
              <Terminal size={14} /> Jarvis Command &amp; Chat Window
            </h2>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <span>Prefix J: for ESP32, ! for shell</span>
              <button onClick={clearChat}>
                <Trash2 size={13} /> Clear
              </button>
            </div>
          </div>

          <div className="chat-messages">
            {messages.map((m, idx) => (
              <div key={idx} className={`msg ${m.role}`}>
                <div className="msg-role">
                  <span>
                    {m.role === 'user' ? 'YOU' : m.role === 'error' ? 'ERROR' : `JARVIS // ${m.model || model}`}
                  </span>
                  {m.role === 'assistant' && (
                    <button
                      className="msg-speak-btn"
                      onClick={() => (speaking ? stopAudio() : speakText(m.text))}
                      title="Speak with Fish Audio"
                    >
                      {speaking ? <Square size={10} /> : <Volume2 size={10} />}
                    </button>
                  )}
                </div>

                {Array.isArray(m.toolCalls) && m.toolCalls.length > 0 && (
                  <div className="tool-list">
                    {m.toolCalls.map((tc, tIdx) => (
                      <div key={tIdx} className={`tool-card ${tc.target}`}>
                        <div className="tool-head">
                          {tc.target === 'esp32' ? <Cpu size={12} /> : <Monitor size={12} />}
                          <span className={`tool-badge ${tc.target}`}>{tc.target}</span>
                          <span>
                            {tc.name}({JSON.stringify(tc.args)})
                          </span>
                        </div>
                        <pre className="tool-out">{tc.result}</pre>
                      </div>
                    ))}
                  </div>
                )}

                <div>{m.text}</div>
                {m.imageBase64 && (
                  <img
                    className="msg-thumb"
                    src={`data:image/jpeg;base64,${m.imageBase64}`}
                    alt="Captured video frame"
                  />
                )}
              </div>
            ))}

            {busy && (
              <div className="msg assistant">
                <div className="msg-role">JARVIS // THINKING</div>
                <div>Executing tools &amp; talking to {model}...</div>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          <div className="quick-prompts">
            {QUICK_PROMPTS.map((q) => (
              <button key={q} disabled={busy} onClick={() => handleSubmit(q)}>
                {q}
              </button>
            ))}
          </div>

          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault();
              handleSubmit();
            }}
          >
            <button
              type="button"
              className={recording ? 'recording' : ''}
              disabled={busy || transcribing}
              onClick={toggleRecording}
              title={recording ? 'Stop recording & send' : 'Speak to Jarvis (STT)'}
            >
              {recording ? <MicOff size={15} /> : <Mic size={15} />}
              {recording ? 'Stop' : transcribing ? 'STT...' : 'Talk'}
            </button>
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                recording
                  ? 'Listening... click Stop to transcribe and send'
                  : 'Ask Jarvis to use your computer or control his OLED eyes (or !ls, J:WINK)...'
              }
              disabled={busy || recording || transcribing}
            />
            {speaking && (
              <button type="button" onClick={stopAudio} title="Stop speaking">
                <Square size={14} /> Mute
              </button>
            )}
            <button className="primary" type="submit" disabled={busy || recording || transcribing}>
              <Send size={14} /> {busy ? '...' : 'Send'}
            </button>
          </form>
        </section>
      </main>
    </div>
  );
}
