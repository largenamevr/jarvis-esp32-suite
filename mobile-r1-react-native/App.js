import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { StatusBar } from 'expo-status-bar';
import RabbitBuddy from './src/components/RabbitBuddy';
import OledMirror from './src/components/OledMirror';
import { AGENTS, COLORS } from './src/theme';
import {
  btConnect,
  btDisconnect,
  btGetStatus,
  btListPaired,
  esp32Cmd,
  esp32SetBackend,
  esp32Status,
  sendAgentChat,
  usbConnect,
  usbDisconnect,
  usbGetStatus,
  usbListDevices,
} from './src/services/jarvisApi';

const STORAGE_KEY = 'openrabbit_mobile_cfg_v2';
const PREFS_KEY = 'openrabbit_mobile_prefs_v1';
const BURROW_KEY = 'openrabbit_burrow_v2';
const HISTORY_KEY = 'openrabbit_history_v2';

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
  { id: 'amoled', label: 'AMOLED', bg: '#08080A', surface: '#141418', ink: '#26272E' },
  { id: 'midnight', label: 'Midnight', bg: '#090E1A', surface: '#111829', ink: '#1D2942' },
  { id: 'charcoal', label: 'Charcoal', bg: '#121010', surface: '#1B1818', ink: '#2A2525' },
  { id: 'slate', label: 'Slate', bg: '#0E1419', surface: '#151E26', ink: '#212E3A' },
];

const DEFAULT_PREFS = {
  userName: 'Aiden',
  accent: '#FF4D00',
  bgTheme: 'amoled',
  radius: 26,
  oledPhosphor: 'orange',
  quickPrompts: ['Plan my morning', 'Summarize today’s emails', 'Translate this menu'],
  widgets: { weather: true, music: true, esp32: true, torch: true, timer: true, translate: true },
};

const QUICK_PROMPTS = [
  'Plan my morning',
  'Summarize today’s emails',
  'Translate this menu',
];

const MOODS = [
  { id: 'happy', label: 'Happy', color: COLORS.gold },
  { id: 'listening', label: 'Listen', color: COLORS.carrot },
  { id: 'thinking', label: 'Digging', color: COLORS.violet },
  { id: 'speaking', label: 'Speak', color: COLORS.mint },
  { id: 'sleep', label: 'Sleep', color: COLORS.muted },
  { id: 'angry', label: 'Angry', color: COLORS.rose },
  { id: 'idle', label: 'Auto', color: COLORS.apricot },
];

const BURROW_COLORS = [COLORS.apricot, COLORS.violet, COLORS.mint, COLORS.blue, COLORS.gold, COLORS.rose];

function greetingForHour(name = 'Aiden') {
  const h = new Date().getHours();
  if (h < 12) return `Good morning, ${name}`;
  if (h < 18) return `Good afternoon, ${name}`;
  return `Good evening, ${name}`;
}

function nowTimeLabel() {
  const d = new Date();
  let h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, '0');
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${m} ${ampm}`;
}

function ListeningWaveform({ color = COLORS.carrot }) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 85);
    return () => clearInterval(id);
  }, []);
  const env = [0.32, 0.56, 0.8, 0.96, 1.0, 0.96, 0.8, 0.56, 0.32];
  return (
    <View style={styles.waveWrap}>
      {env.map((e, i) => {
        const wave = 0.35 + 0.65 * Math.abs(Math.sin(tick * 0.45 + i * 0.72));
        const h = Math.round(18 + wave * e * 96);
        return <View key={i} style={[styles.waveBar, { height: h, backgroundColor: color }]} />;
      })}
    </View>
  );
}

export default function App() {
  // 4 OpenRabbit Tabs: 0 = Ask, 1 = History, 2 = Burrow, 3 = Settings
  const [tab, setTab] = useState(0);
  // Ask sub-mode: 'home' | 'listening' | 'chat'
  const [askView, setAskView] = useState('home');

  const [buddy, setBuddy] = useState('rabbit'); // 'rabbit' | 'cozmo' | 'mirror'
  const [mood, setMood] = useState('idle');
  const [petStreak, setPetStreak] = useState(0);

  // Settings (persisted)
  const [esp32Url, setEsp32Url] = useState('http://192.168.0.205');
  const [backend, setBackend] = useState('gemini');
  const [apiUrl, setApiUrl] = useState(AGENTS[0].defaultUrl);
  const [model, setModel] = useState(AGENTS[0].defaultModel);
  const [apiKey, setApiKey] = useState('');
  const [useEsp32Device, setUseEsp32Device] = useState(false);

  // Live ESP32, Bluetooth & USB OTG status
  const [status, setStatus] = useState({ connected: false });
  const [btState, setBtState] = useState({ available: false, connected: false, name: '', mac: '' });
  const [btPaired, setBtPaired] = useState([]);
  const [usbState, setUsbState] = useState({ available: false, connected: false, name: '' });
  const [usbDevices, setUsbDevices] = useState([]);
  const [phoneInfo, setPhoneInfo] = useState(null);
  const [flashOn, setFlashOn] = useState(false);

  // Settings expandable sections
  const [openSection, setOpenSection] = useState(''); // '' | 'custom' | 'usb' | 'bt' | 'wifi' | 'rabbithole' | 'esp32'
  const [prefs, setPrefs] = useState(DEFAULT_PREFS);

  const bgObj = BG_THEMES.find((t) => t.id === prefs.bgTheme) || BG_THEMES[0];
  const accent = prefs.accent || COLORS.carrot;
  const cardRadius = prefs.radius ?? 26;

  async function updatePrefs(patch) {
    setPrefs((prev) => {
      const next = {
        ...prev,
        ...patch,
        widgets: patch.widgets ? { ...prev.widgets, ...patch.widgets } : prev.widgets,
      };
      AsyncStorage.setItem(PREFS_KEY, JSON.stringify(next)).catch(() => {});
      return next;
    });
  }

  // Conversation, History & Burrow
  const [messages, setMessages] = useState([]);
  const [chatInput, setChatInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [oledText, setOledText] = useState('');
  const [toast, setToast] = useState('');
  const [burrowFilter, setBurrowFilter] = useState('all'); // 'all' | 'saved' | 'recent'
  const [savedCards, setSavedCards] = useState([]);
  const [historyList, setHistoryList] = useState([
    { id: 'h1', title: 'ESP32 R1 Buddy', sub: 'USB 60 FPS & BT SPP linked', time: 'Today' },
  ]);
  const [memories, setMemories] = useState('OpenRabbit · ESP32-WROOM-32 · LiteLLM ready');
  const [timerSec, setTimerSec] = useState(0);
  const chatScrollRef = useRef(null);

  const activeAgent = AGENTS.find((a) => a.id === backend) || AGENTS[0];

  // Timer countdown for Burrow timer widget
  useEffect(() => {
    if (timerSec <= 0) return;
    const id = setInterval(() => {
      setTimerSec((s) => (s > 1 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(id);
  }, [timerSec]);

  // Load saved config, Burrow cards & History
  useEffect(() => {
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (raw) {
          const cfg = JSON.parse(raw);
          if (cfg.esp32Url) setEsp32Url(cfg.esp32Url);
          if (cfg.backend) setBackend(cfg.backend);
          if (cfg.apiUrl) setApiUrl(cfg.apiUrl);
          if (cfg.model) setModel(cfg.model);
          if (cfg.apiKey) setApiKey(cfg.apiKey);
          if (typeof cfg.useEsp32Device === 'boolean') setUseEsp32Device(cfg.useEsp32Device);
          if (cfg.buddy) setBuddy(cfg.buddy);
          if (cfg.memories) setMemories(cfg.memories);
        }
        const rawP = await AsyncStorage.getItem(PREFS_KEY);
        if (rawP) {
          const parsedP = JSON.parse(rawP);
          if (parsedP && typeof parsedP === 'object') {
            setPrefs((prev) => ({
              ...prev,
              ...parsedP,
              widgets: { ...DEFAULT_PREFS.widgets, ...(parsedP.widgets || {}) },
            }));
          }
        }
        const rawB = await AsyncStorage.getItem(BURROW_KEY);
        if (rawB) {
          const parsedB = JSON.parse(rawB);
          if (Array.isArray(parsedB)) setSavedCards(parsedB);
        }
        const rawH = await AsyncStorage.getItem(HISTORY_KEY);
        if (rawH) {
          const parsedH = JSON.parse(rawH);
          if (Array.isArray(parsedH) && parsedH.length > 0) setHistoryList(parsedH);
        }
      } catch {}
    })();
  }, []);

  // Poll ESP32 status & listen for native Android Bluetooth SPP + USB OTG events
  useEffect(() => {
    setBtState(btGetStatus());
    setBtPaired(btListPaired());
    setUsbState(usbGetStatus());
    setUsbDevices(usbListDevices());
    try {
      if (typeof window !== 'undefined' && window.JarvisPhone?.getPhoneInfo) {
        setPhoneInfo(JSON.parse(window.JarvisPhone.getPhoneInfo()));
      }
    } catch {}
    if (typeof window !== 'undefined') {
      window.__onJarvisBtStatus = (st) => {
        const safe = st && typeof st === 'object' ? st : { available: true, connected: false, name: '', mac: '' };
        setBtState(safe);
        if (safe.error) showToast(safe.error);
        else if (safe.connected) showToast(`BT Connected: ${safe.name || safe.mac}`);
      };
      window.__onJarvisUsbStatus = (st) => {
        const safe = st && typeof st === 'object' ? st : { available: true, connected: false, name: '' };
        setUsbState(safe);
        if (safe.error) showToast(safe.error);
        else if (safe.connected) showToast(`USB OTG 60 FPS: ${safe.name || 'UART'}`);
      };
    }
    let alive = true;
    const poll = async () => {
      const st = await esp32Status(esp32Url);
      if (alive) setStatus(st);
    };
    poll();
    const id = setInterval(poll, 5000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [esp32Url]);

  function showToast(msg) {
    setToast(String(msg || ''));
    setTimeout(() => setToast(''), 2200);
  }

  async function persistConfig(next = {}) {
    const merged = {
      esp32Url,
      backend,
      apiUrl,
      model,
      apiKey,
      useEsp32Device,
      buddy,
      memories,
      ...next,
    };
    try {
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
    } catch {}
  }

  async function saveToBurrow(title, value, sub = 'Saved answer') {
    const item = {
      id: `b_${Date.now()}`,
      kicker: String(title || 'SAVED').toUpperCase().slice(0, 14),
      value: String(value || '').slice(0, 42),
      sub: String(sub || ''),
      color: BURROW_COLORS[savedCards.length % BURROW_COLORS.length],
      saved: true,
    };
    const next = [item, ...savedCards].slice(0, 20);
    setSavedCards(next);
    try {
      await AsyncStorage.setItem(BURROW_KEY, JSON.stringify(next));
    } catch {}
    showToast('Saved to Burrow!');
  }

  async function recordHistory(prompt, reply) {
    const entry = {
      id: `h_${Date.now()}`,
      title: String(prompt || '').slice(0, 34),
      sub: `${String(reply || '').slice(0, 36)} · ${nowTimeLabel()}`,
      prompt,
      reply,
    };
    const next = [entry, ...historyList].slice(0, 25);
    setHistoryList(next);
    try {
      await AsyncStorage.setItem(HISTORY_KEY, JSON.stringify(next));
    } catch {}
  }

  async function selectMood(m) {
    setMood(m);
    const cmd = m === 'idle' ? 'J:AUTO' : `J:STATE ${m}`;
    await esp32Cmd(esp32Url, cmd);
  }

  async function handlePet() {
    const next = (petStreak + 1) % 5;
    setPetStreak(next);
    if (next === 1) {
      await selectMood('happy');
      showToast('Happy rabbit!');
    } else if (next === 2) {
      await selectMood('happy');
      await esp32Cmd(esp32Url, 'J:WINK');
      showToast('Wink!');
    } else if (next === 3) {
      await selectMood('listening');
      showToast('Ears up!');
    } else if (next === 4) {
      await selectMood('thinking');
      showToast('Digging...');
    } else {
      await selectMood('angry');
      showToast('Hey, easy!');
    }
  }

  async function switchBuddy(nextBuddy) {
    setBuddy(nextBuddy);
    await persistConfig({ buddy: nextBuddy });
    if (nextBuddy !== 'mirror') {
      await esp32Cmd(esp32Url, `J:BUDDY ${nextBuddy}`);
    }
    showToast(nextBuddy === 'mirror' ? '60 FPS OLED Mirror' : `Buddy: ${nextBuddy.toUpperCase()}`);
  }

  async function switchAgent(agent) {
    setBackend(agent.id);
    setApiUrl(agent.defaultUrl);
    setModel(agent.defaultModel);
    await persistConfig({
      backend: agent.id,
      apiUrl: agent.defaultUrl,
      model: agent.defaultModel,
    });
    await esp32Cmd(esp32Url, `J:BACKEND ${agent.id}`);
    await esp32SetBackend(esp32Url, agent.id, agent.defaultUrl, agent.defaultModel, apiKey);
    showToast(`Rabbit Hole → ${agent.name}`);
  }

  async function handleSendChat(overridePrompt) {
    const text = String(overridePrompt ?? chatInput).trim();
    if (!text || busy) return;
    setChatInput('');
    setTab(0);
    setAskView('chat');
    const nextMsgs = [...messages, { role: 'user', content: text }];
    setMessages(nextMsgs);
    setBusy(true);
    setMood('thinking');
    esp32Cmd(esp32Url, 'J:CARD 1');
    esp32Cmd(esp32Url, 'J:STATE thinking');

    try {
      const reply = await sendAgentChat({
        esp32Url,
        apiUrl,
        model,
        apiKey,
        messages: nextMsgs,
        useEsp32Device,
      });
      setMessages((prev) => [...prev, { role: 'assistant', content: reply }]);
      setMood('speaking');
      esp32Cmd(esp32Url, `J:TEXT ${reply.slice(0, 180)}`);
      recordHistory(text, reply);
      setTimeout(() => setMood('idle'), 3500);
    } catch (err) {
      setMessages((prev) => [...prev, { role: 'assistant', content: `Couldn't reach ${activeAgent.name}: ${err.message}` }]);
      setMood('sleep');
    } finally {
      setBusy(false);
    }
  }

  function toggleListeningMode() {
    if (askView === 'listening') {
      setAskView(messages.length > 0 ? 'chat' : 'home');
      esp32Cmd(esp32Url, 'J:AUTO');
      setMood('idle');
    } else {
      setTab(0);
      setAskView('listening');
      setMood('listening');
      esp32Cmd(esp32Url, 'J:CARD 1');
      esp32Cmd(esp32Url, 'J:STATE listening');
    }
  }

  const linkLabel = usbState.connected
    ? 'USB 60 FPS'
    : btState.connected
    ? 'BT SPP'
    : status.connected
    ? 'Wi-Fi'
    : 'Offline';

  const linkColor = usbState.connected
    ? COLORS.apricot
    : btState.connected
    ? COLORS.mint
    : status.connected
    ? COLORS.blue
    : COLORS.muted;

  const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant');
  const lastUser = [...messages].reverse().find((m) => m.role === 'user');

  const timerLabel =
    timerSec > 0
      ? `${String(Math.floor(timerSec / 60)).padStart(2, '0')}:${String(timerSec % 60).padStart(2, '0')}`
      : '05:00';

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: bgObj.bg }]}>
      <StatusBar style="light" />

      {!!toast && (
        <View style={[styles.toast, { borderColor: accent }]}>
          <Text style={styles.toastText}>{toast}</Text>
        </View>
      )}

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {/* ==================== TAB 0: ASK (Home / Listening / Conversation) ==================== */}
        {tab === 0 && askView === 'home' && (
          <View style={{ flex: 1 }}>
            <ScrollView contentContainerStyle={styles.screenPad}>
              <View style={styles.topMetaRow}>
                <View style={styles.linkPill}>
                  <View style={[styles.statusDot, { backgroundColor: linkColor }]} />
                  <Text style={styles.linkPillText}>{linkLabel}</Text>
                </View>
                <View style={styles.buddySwitch}>
                  {[
                    { id: 'rabbit', label: 'R1' },
                    { id: 'cozmo', label: 'COZMO' },
                    { id: 'mirror', label: 'OLED' },
                  ].map((item) => (
                    <Pressable
                      key={item.id}
                      onPress={() => switchBuddy(item.id)}
                      style={[styles.miniBtn, buddy === item.id && { backgroundColor: accent }]}
                    >
                      <Text style={styles.miniBtnText}>{item.label}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>

              <Text style={styles.greeting}>{greetingForHour(prefs.userName || 'Aiden')}</Text>
              <Text style={styles.subGreeting}>What can I help with?</Text>

              <View style={[styles.buddyStage, { backgroundColor: bgObj.surface, borderRadius: cardRadius }]}>
                {buddy === 'mirror' ? (
                  <OledMirror esp32Url={esp32Url} accentColor={accent} phosphor={prefs.oledPhosphor} />
                ) : (
                  <RabbitBuddy
                    buddy={buddy}
                    mood={mood}
                    accentColor={accent}
                    onPet={handlePet}
                  />
                )}
              </View>

              <View style={styles.promptStack}>
                {(prefs.quickPrompts || QUICK_PROMPTS).map((q) => (
                  <Pressable
                    key={q}
                    style={({ pressed }) => [styles.promptChip, { backgroundColor: bgObj.surface }, pressed && styles.pressed]}
                    onPress={() => handleSendChat(q)}
                  >
                    <Text style={styles.promptChipText}>{q}</Text>
                  </Pressable>
                ))}
              </View>
            </ScrollView>

            <View style={styles.askInputBar}>
              <TextInput
                style={[styles.askInput, { backgroundColor: bgObj.ink }]}
                value={chatInput}
                onChangeText={setChatInput}
                placeholder="Hold to talk, or type"
                placeholderTextColor={COLORS.muted}
                onSubmitEditing={() => handleSendChat()}
              />
              <Pressable
                style={({ pressed }) => [styles.carrotCircleBtn, { backgroundColor: accent }, pressed && styles.pressed]}
                onPress={() => (chatInput.trim() ? handleSendChat() : toggleListeningMode())}
              >
                <Text style={styles.carrotBtnText}>{chatInput.trim() ? '↑' : '◉'}</Text>
              </Pressable>
            </View>
          </View>
        )}

        {tab === 0 && askView === 'listening' && (
          <View style={styles.listenScreen}>
            <Text style={[styles.listenTitle, { color: accent }]}>Listening</Text>
            <ListeningWaveform color={accent} />
            <Text style={styles.listenPrompt}>
              {chatInput.trim() ? `“${chatInput.trim()}”` : '“What’s the best way to get to the airport?”'}
            </Text>

            <View style={styles.listenActions}>
              <TextInput
                style={styles.askInput}
                value={chatInput}
                onChangeText={setChatInput}
                placeholder="Type or dictate your ask..."
                placeholderTextColor={COLORS.muted}
                onSubmitEditing={() => handleSendChat()}
              />
              <Pressable
                style={({ pressed }) => [styles.carrotPillBtn, pressed && styles.pressed]}
                onPress={() => (chatInput.trim() ? handleSendChat() : toggleListeningMode())}
              >
                <Text style={styles.carrotPillText}>{chatInput.trim() ? 'Send' : 'Done'}</Text>
              </Pressable>
            </View>
          </View>
        )}

        {tab === 0 && askView === 'chat' && (
          <View style={{ flex: 1, paddingHorizontal: 16, paddingTop: 10 }}>
            <View style={styles.chatTopRow}>
              <Pressable
                style={styles.backPill}
                onPress={() => setAskView('home')}
              >
                <Text style={styles.backPillText}>← Ask</Text>
              </Pressable>
              <View style={styles.linkPill}>
                <View style={[styles.statusDot, { backgroundColor: activeAgent.color }]} />
                <Text style={styles.linkPillText}>{activeAgent.name}</Text>
              </View>
              {busy && <ActivityIndicator size="small" color={COLORS.carrot} />}
            </View>

            <ScrollView
              ref={chatScrollRef}
              style={{ flex: 1 }}
              contentContainerStyle={{ paddingBottom: 16, paddingTop: 6 }}
              onContentSizeChange={() => chatScrollRef.current?.scrollToEnd({ animated: true })}
            >
              {messages.map((m, idx) => (
                <View
                  key={idx}
                  style={[
                    styles.bubble,
                    m.role === 'user' ? styles.userBubble : styles.botBubble,
                  ]}
                >
                  <Text style={styles.bubbleText}>{m.content}</Text>
                </View>
              ))}

              {/* OpenRabbit Mint Result Card & Action Chips (Canva Slide 3 & 4) */}
              {lastAssistant && !busy && (
                <View style={styles.resultCardWrap}>
                  <View style={styles.mintResultCard}>
                    <Text style={styles.mintKicker}>OPENRABBIT · {activeAgent.name}</Text>
                    <Text style={styles.mintHeadline} numberOfLines={2}>
                      {lastUser?.content || 'Latest reply'}
                    </Text>
                    <Text style={styles.mintSub} numberOfLines={2}>
                      {lastAssistant.content}
                    </Text>
                  </View>
                  <View style={styles.actionChipRow}>
                    <Pressable
                      style={({ pressed }) => [styles.carrotChip, pressed && styles.pressed]}
                      onPress={() => saveToBurrow(lastUser?.content || activeAgent.name, lastAssistant.content, activeAgent.name)}
                    >
                      <Text style={styles.carrotChipText}>Save to Burrow</Text>
                    </Pressable>
                    <Pressable
                      style={({ pressed }) => [styles.darkChip, pressed && styles.pressed]}
                      onPress={() => {
                        esp32Cmd(esp32Url, `J:TEXT ${lastAssistant.content.slice(0, 180)}`);
                        showToast('Pushed to OLED!');
                      }}
                    >
                      <Text style={styles.darkChipText}>OLED</Text>
                    </Pressable>
                    <Pressable
                      style={({ pressed }) => [styles.darkChip, pressed && styles.pressed]}
                      onPress={() => {
                        setMessages([]);
                        setAskView('home');
                      }}
                    >
                      <Text style={styles.darkChipText}>New</Text>
                    </Pressable>
                  </View>
                </View>
              )}
            </ScrollView>

            <View style={styles.askInputBar}>
              <TextInput
                style={styles.askInput}
                value={chatInput}
                onChangeText={setChatInput}
                placeholder="Hold to talk, or type"
                placeholderTextColor={COLORS.muted}
                onSubmitEditing={() => handleSendChat()}
              />
              <Pressable
                style={({ pressed }) => [styles.carrotCircleBtn, pressed && styles.pressed]}
                onPress={() => (chatInput.trim() ? handleSendChat() : toggleListeningMode())}
                disabled={busy}
              >
                <Text style={styles.carrotBtnText}>{chatInput.trim() ? '↑' : '◉'}</Text>
              </Pressable>
            </View>
          </View>
        )}

        {/* ==================== TAB 1: HISTORY (Canva Slide 4) ==================== */}
        {tab === 1 && (
          <ScrollView contentContainerStyle={styles.screenPad}>
            <Text style={styles.pageTitle}>History</Text>
            {historyList.map((h) => (
              <Pressable
                key={h.id}
                style={({ pressed }) => [styles.historyRow, pressed && styles.pressed]}
                onPress={() => {
                  if (h.prompt && h.reply) {
                    setMessages([
                      { role: 'user', content: h.prompt },
                      { role: 'assistant', content: h.reply },
                    ]);
                    setTab(0);
                    setAskView('chat');
                  } else {
                    setTab(0);
                  }
                }}
              >
                <Text style={styles.historyTitle} numberOfLines={1}>{h.title}</Text>
                <Text style={styles.historySub} numberOfLines={1}>{h.sub}</Text>
              </Pressable>
            ))}

            {/* Warm brown Remembers pill (exact Canva Slide 4!) */}
            <View style={styles.rememberBox}>
              <Text style={styles.rememberLabel}>Remembers: {memories}</Text>
            </View>
          </ScrollView>
        )}

        {/* ==================== TAB 2: BURROW (Canva Slide 5) ==================== */}
        {tab === 2 && (
          <ScrollView contentContainerStyle={styles.screenPad}>
            <Text style={styles.pageTitle}>Burrow</Text>

            <View style={styles.filterRow}>
              {['all', 'saved', 'recent'].map((f) => (
                <Pressable
                  key={f}
                  onPress={() => setBurrowFilter(f)}
                  style={[styles.filterPill, burrowFilter === f && styles.filterPillActive]}
                >
                  <Text style={[styles.filterPillText, burrowFilter === f && { color: '#08080A' }]}>
                    {f[0].toUpperCase() + f.slice(1)}
                  </Text>
                </Pressable>
              ))}
            </View>

            {/* 2-Column Vibrant OpenRabbit Widget Grid */}
            {burrowFilter !== 'saved' && (
              <View style={styles.burrowGrid}>
                {prefs.widgets.weather && (
                  <Pressable
                    style={({ pressed }) => [styles.burrowCard, { backgroundColor: COLORS.apricot, borderRadius: cardRadius }, pressed && styles.pressed]}
                    onPress={() => handleSendChat('What is the weather like today?')}
                  >
                    <Text style={styles.burrowKickerDark}>WEATHER</Text>
                    <Text style={styles.burrowBigDark}>54°</Text>
                  </Pressable>
                )}

                {prefs.widgets.music && (
                  <Pressable
                    style={({ pressed }) => [styles.burrowCard, { backgroundColor: COLORS.violet, borderRadius: cardRadius }, pressed && styles.pressed]}
                    onPress={() => {
                      const res = window.JarvisPhone?.mediaToggle?.() || 'Media toggled';
                      showToast(res);
                    }}
                  >
                    <Text style={styles.burrowKickerLight}>MUSIC</Text>
                    <Text style={styles.burrowBigLight}>Play / Pause</Text>
                  </Pressable>
                )}

                {prefs.widgets.esp32 && (
                  <Pressable
                    style={({ pressed }) => [styles.burrowCard, { backgroundColor: COLORS.mint, borderRadius: cardRadius }, pressed && styles.pressed]}
                    onPress={() => {
                      setBuddy('mirror');
                      setTab(0);
                      setAskView('home');
                    }}
                  >
                    <Text style={styles.burrowKickerDark}>ESP32 OLED</Text>
                    <Text style={styles.burrowBigDark}>{linkLabel}</Text>
                  </Pressable>
                )}

                {prefs.widgets.torch && (
                  <Pressable
                    style={({ pressed }) => [styles.burrowCard, { backgroundColor: COLORS.blue, borderRadius: cardRadius }, pressed && styles.pressed]}
                    onPress={() => {
                      const next = !flashOn;
                      setFlashOn(next);
                      const res = window.JarvisPhone?.setFlashlight?.(next) || (next ? 'Torch ON' : 'Torch OFF');
                      showToast(res);
                    }}
                  >
                    <Text style={styles.burrowKickerLight}>TORCH</Text>
                    <Text style={styles.burrowBigLight}>{flashOn ? 'On' : 'Off'}</Text>
                  </Pressable>
                )}

                {prefs.widgets.timer && (
                  <Pressable
                    style={({ pressed }) => [styles.burrowCard, { backgroundColor: COLORS.gold, borderRadius: cardRadius }, pressed && styles.pressed]}
                    onPress={() => {
                      setTimerSec(timerSec > 0 ? 0 : 300);
                      showToast(timerSec > 0 ? 'Timer cleared' : '5 min timer started');
                    }}
                  >
                    <Text style={styles.burrowKickerDark}>TIMER</Text>
                    <Text style={styles.burrowBigDark}>{timerLabel}</Text>
                  </Pressable>
                )}

                {prefs.widgets.translate && (
                  <Pressable
                    style={({ pressed }) => [styles.burrowCard, { backgroundColor: COLORS.rose, borderRadius: cardRadius }, pressed && styles.pressed]}
                    onPress={() => handleSendChat('Translate "Check, please" into Spanish')}
                  >
                    <Text style={styles.burrowKickerDark}>TRANSLATE</Text>
                    <Text style={styles.burrowBigDark}>Hola</Text>
                  </Pressable>
                )}
              </View>
            )}

            {/* User-saved Burrow cards */}
            {savedCards.length > 0 && (
              <>
                <Text style={styles.sectionLabel}>SAVED CARDS</Text>
                <View style={styles.burrowGrid}>
                  {savedCards.map((c) => (
                    <Pressable
                      key={c.id}
                      style={[styles.burrowCard, { backgroundColor: c.color }]}
                      onPress={() => showToast(c.value)}
                    >
                      <Text style={styles.burrowKickerDark} numberOfLines={1}>{c.kicker}</Text>
                      <Text style={styles.burrowSavedVal} numberOfLines={2}>{c.value}</Text>
                    </Pressable>
                  ))}
                </View>
              </>
            )}
          </ScrollView>
        )}

        {/* ==================== TAB 3: SETTINGS (Canva Slide 4 + Full Customization) ==================== */}
        {tab === 3 && (
          <ScrollView contentContainerStyle={styles.screenPad}>
            <Text style={styles.pageTitle}>Settings</Text>

            {/* Customize Everything Row */}
            <Pressable
              style={[styles.settingRow, { backgroundColor: bgObj.surface, borderRadius: cardRadius }]}
              onPress={() => setOpenSection(openSection === 'custom' ? '' : 'custom')}
            >
              <Text style={styles.settingName}>Customize Everything</Text>
              <Text style={[styles.settingVal, { color: accent }]}>{bgObj.label} · {cardRadius}px</Text>
            </Pressable>
            {openSection === 'custom' && (
              <View style={[styles.expandBox, { borderRadius: cardRadius }]}>
                <Text style={styles.fieldLabel}>Your Name (Greeting)</Text>
                <TextInput
                  style={styles.fieldInput}
                  value={prefs.userName}
                  onChangeText={(v) => updatePrefs({ userName: v })}
                  placeholder="Aiden"
                  placeholderTextColor={COLORS.muted}
                />

                <Text style={styles.fieldLabel}>Accent Color</Text>
                <View style={styles.moodGrid}>
                  {ACCENT_SWATCHES.map((s) => (
                    <Pressable
                      key={s.id}
                      onPress={() => updatePrefs({ accent: s.hex })}
                      style={[
                        styles.darkChip,
                        { backgroundColor: s.hex, borderColor: prefs.accent === s.hex ? '#FFFFFF' : s.hex },
                      ]}
                    >
                      <Text style={[styles.darkChipText, { color: '#08080A' }]}>{s.label}</Text>
                    </Pressable>
                  ))}
                </View>

                <Text style={styles.fieldLabel}>Background Theme</Text>
                <View style={styles.moodGrid}>
                  {BG_THEMES.map((t) => (
                    <Pressable
                      key={t.id}
                      onPress={() => updatePrefs({ bgTheme: t.id })}
                      style={[
                        styles.darkChip,
                        prefs.bgTheme === t.id && { backgroundColor: accent, borderColor: accent },
                      ]}
                    >
                      <Text style={[styles.darkChipText, prefs.bgTheme === t.id && { color: '#08080A' }]}>
                        {t.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>

                <Text style={styles.fieldLabel}>Corner Roundness</Text>
                <View style={styles.moodGrid}>
                  {[
                    { r: 10, l: 'Sharp' },
                    { r: 20, l: 'Soft' },
                    { r: 26, l: 'Pillowy' },
                    { r: 34, l: 'Ultra' },
                  ].map((opt) => (
                    <Pressable
                      key={opt.r}
                      onPress={() => updatePrefs({ radius: opt.r })}
                      style={[
                        styles.darkChip,
                        cardRadius === opt.r && { backgroundColor: accent, borderColor: accent },
                      ]}
                    >
                      <Text style={[styles.darkChipText, cardRadius === opt.r && { color: '#08080A' }]}>
                        {opt.l}
                      </Text>
                    </Pressable>
                  ))}
                </View>

                <Text style={styles.fieldLabel}>OLED Mirror Phosphor</Text>
                <View style={styles.moodGrid}>
                  {[
                    { id: 'orange', l: 'Orange' },
                    { id: 'cyan', l: 'Cyan' },
                    { id: 'mint', l: 'Mint' },
                    { id: 'white', l: 'White' },
                  ].map((p) => (
                    <Pressable
                      key={p.id}
                      onPress={() => updatePrefs({ oledPhosphor: p.id })}
                      style={[
                        styles.darkChip,
                        prefs.oledPhosphor === p.id && { backgroundColor: accent, borderColor: accent },
                      ]}
                    >
                      <Text style={[styles.darkChipText, prefs.oledPhosphor === p.id && { color: '#08080A' }]}>
                        {p.l}
                      </Text>
                    </Pressable>
                  ))}
                </View>

                <Text style={styles.fieldLabel}>Burrow Widgets</Text>
                <View style={styles.moodGrid}>
                  {[
                    { k: 'weather', l: 'Weather' },
                    { k: 'music', l: 'Music' },
                    { k: 'esp32', l: 'ESP32' },
                    { k: 'torch', l: 'Torch' },
                    { k: 'timer', l: 'Timer' },
                    { k: 'translate', l: 'Translate' },
                  ].map((w) => (
                    <Pressable
                      key={w.k}
                      onPress={() => updatePrefs({ widgets: { [w.k]: !prefs.widgets[w.k] } })}
                      style={[
                        styles.darkChip,
                        prefs.widgets[w.k] && { backgroundColor: accent, borderColor: accent },
                      ]}
                    >
                      <Text style={[styles.darkChipText, prefs.widgets[w.k] && { color: '#08080A' }]}>
                        {w.l}
                      </Text>
                    </Pressable>
                  ))}
                </View>

                <Text style={styles.fieldLabel}>Quick Prompts (comma separated)</Text>
                <TextInput
                  style={styles.fieldInput}
                  value={(prefs.quickPrompts || []).join(', ')}
                  onChangeText={(v) =>
                    updatePrefs({
                      quickPrompts: v
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean),
                    })
                  }
                  placeholder="Plan my morning, Summarize emails..."
                  placeholderTextColor={COLORS.muted}
                />

                <Pressable
                  style={[styles.darkChip, { alignSelf: 'flex-start', marginTop: 12, borderColor: COLORS.rose }]}
                  onPress={() => {
                    setPrefs(DEFAULT_PREFS);
                    AsyncStorage.removeItem(PREFS_KEY).catch(() => {});
                    showToast('Reset customizations to defaults');
                  }}
                >
                  <Text style={[styles.darkChipText, { color: COLORS.rose }]}>Reset Defaults</Text>
                </Pressable>
              </View>
            )}

            {/* USB OTG Row */}
            <Pressable
              style={styles.settingRow}
              onPress={() => {
                setUsbDevices(usbListDevices());
                setOpenSection(openSection === 'usb' ? '' : 'usb');
              }}
            >
              <Text style={styles.settingName}>USB OTG</Text>
              <Text style={[styles.settingVal, usbState.connected && { color: COLORS.apricot }]}>
                {usbState.connected ? '60 FPS Linked' : 'Tap to connect'}
              </Text>
            </Pressable>
            {openSection === 'usb' && (
              <View style={styles.expandBox}>
                <View style={styles.rowGap}>
                  <Pressable
                    style={styles.darkChip}
                    onPress={() => {
                      const devs = usbListDevices();
                      setUsbDevices(devs);
                      showToast(`Found ${devs.length} USB device(s)`);
                    }}
                  >
                    <Text style={styles.darkChipText}>Scan USB</Text>
                  </Pressable>
                  {usbState.connected ? (
                    <Pressable style={[styles.darkChip, { borderColor: COLORS.rose }]} onPress={() => usbDisconnect()}>
                      <Text style={[styles.darkChipText, { color: COLORS.rose }]}>Disconnect</Text>
                    </Pressable>
                  ) : (
                    <Pressable
                      style={styles.carrotChip}
                      onPress={() => {
                        usbConnect(0);
                        showToast('Connecting USB OTG (921600 baud)...');
                      }}
                    >
                      <Text style={styles.carrotChipText}>Connect OTG</Text>
                    </Pressable>
                  )}
                </View>
                {usbDevices.map((d) => (
                  <Pressable key={d.id} style={styles.subItemBtn} onPress={() => usbConnect(d.id)}>
                    <Text style={styles.subItemText}>{d.name} [{d.chip} {d.vid}:{d.pid}]</Text>
                  </Pressable>
                ))}
              </View>
            )}

            {/* Bluetooth Row */}
            <Pressable
              style={styles.settingRow}
              onPress={() => {
                setBtPaired(btListPaired());
                setOpenSection(openSection === 'bt' ? '' : 'bt');
              }}
            >
              <Text style={styles.settingName}>Bluetooth</Text>
              <Text style={[styles.settingVal, btState.connected && { color: COLORS.mint }]}>
                {btState.connected ? btState.name || 'On' : 'Off'}
              </Text>
            </Pressable>
            {openSection === 'bt' && (
              <View style={styles.expandBox}>
                <View style={styles.rowGap}>
                  <Pressable
                    style={styles.darkChip}
                    onPress={() => {
                      const list = btListPaired();
                      setBtPaired(list);
                      showToast(`Found ${list.length} paired device(s)`);
                    }}
                  >
                    <Text style={styles.darkChipText}>Refresh Paired</Text>
                  </Pressable>
                  {btState.connected && (
                    <Pressable style={[styles.darkChip, { borderColor: COLORS.rose }]} onPress={() => btDisconnect()}>
                      <Text style={[styles.darkChipText, { color: COLORS.rose }]}>Disconnect</Text>
                    </Pressable>
                  )}
                </View>
                {btPaired.map((d) => (
                  <Pressable
                    key={d.mac}
                    style={styles.subItemBtn}
                    onPress={() => {
                      btConnect(d.mac);
                      showToast(`Connecting ${d.name}...`);
                    }}
                  >
                    <Text style={styles.subItemText}>{d.name} ({d.mac})</Text>
                  </Pressable>
                ))}
              </View>
            )}

            {/* Wi-Fi Row */}
            <Pressable
              style={styles.settingRow}
              onPress={() => setOpenSection(openSection === 'wifi' ? '' : 'wifi')}
            >
              <Text style={styles.settingName}>Wi-Fi</Text>
              <Text style={styles.settingVal}>{status.connected ? status.ip || 'Connected' : esp32Url.replace(/^https?:\/\//, '')}</Text>
            </Pressable>
            {openSection === 'wifi' && (
              <View style={styles.expandBox}>
                <Text style={styles.fieldLabel}>ESP32 Wi-Fi URL</Text>
                <TextInput
                  style={styles.fieldInput}
                  value={esp32Url}
                  onChangeText={setEsp32Url}
                  placeholder="http://192.168.0.205"
                  placeholderTextColor={COLORS.muted}
                  autoCapitalize="none"
                />
                <Pressable
                  style={[styles.carrotChip, { alignSelf: 'flex-start', marginTop: 10 }]}
                  onPress={async () => {
                    await persistConfig();
                    showToast('Wi-Fi URL saved');
                  }}
                >
                  <Text style={styles.carrotChipText}>Save Wi-Fi</Text>
                </Pressable>
              </View>
            )}

            {/* Rabbit Hole Row (Exact Accent-highlighted row from Canva Slide 4!) */}
            <Pressable
              style={[styles.settingRow, { backgroundColor: accent, borderRadius: cardRadius }]}
              onPress={() => setOpenSection(openSection === 'rabbithole' ? '' : 'rabbithole')}
            >
              <Text style={styles.rabbitHoleName}>Rabbit hole</Text>
              <Text style={styles.rabbitHoleVal}>{activeAgent.name} · Linked</Text>
            </Pressable>
            {openSection === 'rabbithole' && (
              <View style={styles.expandBox}>
                <View style={styles.moodGrid}>
                  {AGENTS.map((a) => (
                    <Pressable
                      key={a.id}
                      onPress={() => switchAgent(a)}
                      style={[
                        styles.darkChip,
                        backend === a.id && { backgroundColor: a.color, borderColor: a.color },
                      ]}
                    >
                      <Text style={[styles.darkChipText, backend === a.id && { color: '#08080A' }]}>
                        {a.name}
                      </Text>
                    </Pressable>
                  ))}
                </View>

                <Text style={styles.fieldLabel}>Endpoint URL</Text>
                <TextInput
                  style={styles.fieldInput}
                  value={apiUrl}
                  onChangeText={setApiUrl}
                  autoCapitalize="none"
                  placeholderTextColor={COLORS.muted}
                />
                <Text style={styles.fieldLabel}>Model</Text>
                <TextInput
                  style={styles.fieldInput}
                  value={model}
                  onChangeText={setModel}
                  autoCapitalize="none"
                  placeholderTextColor={COLORS.muted}
                />
                <Text style={styles.fieldLabel}>API Key / Token</Text>
                <TextInput
                  style={styles.fieldInput}
                  value={apiKey}
                  onChangeText={setApiKey}
                  secureTextEntry
                  autoCapitalize="none"
                  placeholder="Paste API key or LiteLLM key"
                  placeholderTextColor={COLORS.muted}
                />
                <View style={styles.switchRow}>
                  <Text style={styles.fieldLabel}>Route via ESP32 Hardware</Text>
                  <Switch
                    value={useEsp32Device}
                    onValueChange={setUseEsp32Device}
                    trackColor={{ false: COLORS.ink, true: COLORS.carrot }}
                  />
                </View>
                <Pressable
                  style={[styles.carrotChip, { alignItems: 'center', marginTop: 12 }]}
                  onPress={async () => {
                    await persistConfig();
                    await esp32SetBackend(esp32Url, backend, apiUrl, model, apiKey);
                    showToast('Synced to OpenRabbit!');
                  }}
                >
                  <Text style={styles.carrotChipText}>Save & Sync to ESP32</Text>
                </Pressable>
              </View>
            )}

            {/* ESP32 Controls & Expressions Row */}
            <Pressable
              style={styles.settingRow}
              onPress={() => setOpenSection(openSection === 'esp32' ? '' : 'esp32')}
            >
              <Text style={styles.settingName}>ESP32 Controls</Text>
              <Text style={styles.settingVal}>{mood.toUpperCase()}</Text>
            </Pressable>
            {openSection === 'esp32' && (
              <View style={styles.expandBox}>
                <View style={styles.moodGrid}>
                  {MOODS.map((m) => (
                    <Pressable
                      key={m.id}
                      onPress={() => selectMood(m.id)}
                      style={[
                        styles.darkChip,
                        mood === m.id && { backgroundColor: m.color, borderColor: m.color },
                      ]}
                    >
                      <Text style={[styles.darkChipText, mood === m.id && { color: '#08080A' }]}>
                        {m.label}
                      </Text>
                    </Pressable>
                  ))}
                  <Pressable style={styles.darkChip} onPress={() => esp32Cmd(esp32Url, 'J:BLINK')}>
                    <Text style={styles.darkChipText}>Blink</Text>
                  </Pressable>
                  <Pressable style={styles.darkChip} onPress={() => esp32Cmd(esp32Url, 'J:WINK')}>
                    <Text style={styles.darkChipText}>Wink</Text>
                  </Pressable>
                </View>
                <View style={[styles.rowGap, { marginTop: 10 }]}>
                  <TextInput
                    style={[styles.fieldInput, { flex: 1 }]}
                    value={oledText}
                    onChangeText={setOledText}
                    placeholder="Push text to OLED..."
                    placeholderTextColor={COLORS.muted}
                  />
                  <Pressable
                    style={styles.carrotChip}
                    onPress={async () => {
                      if (!oledText.trim()) return;
                      await esp32Cmd(esp32Url, `J:TEXT ${oledText.trim()}`);
                      setOledText('');
                      showToast('Sent to OLED');
                    }}
                  >
                    <Text style={styles.carrotChipText}>Push</Text>
                  </Pressable>
                </View>
              </View>
            )}

            {/* Battery Row */}
            <Pressable
              style={styles.settingRow}
              onPress={() => {
                try {
                  if (window.JarvisPhone?.getPhoneInfo) {
                    const info = JSON.parse(window.JarvisPhone.getPhoneInfo());
                    setPhoneInfo(info);
                    showToast(`Battery ${info.batteryPct}% · Vol ${info.volumePct}%`);
                  }
                } catch {}
              }}
            >
              <Text style={styles.settingName}>Battery</Text>
              <Text style={styles.settingVal}>
                {phoneInfo?.batteryPct >= 0 ? `${phoneInfo.batteryPct}%` : 'Ready'}
              </Text>
            </Pressable>
          </ScrollView>
        )}
      </KeyboardAvoidingView>

      {/* ==================== OPENRABBIT 4-TAB BOTTOM BAR (Canva Slide 4 & 5) ==================== */}
      <View style={styles.bottomBar}>
        {[
          { id: 0, label: 'Ask' },
          { id: 1, label: 'History' },
          { id: 2, label: 'Burrow' },
          { id: 3, label: 'Settings' },
        ].map((item) => {
          const active = tab === item.id;
          return (
            <Pressable
              key={item.id}
              style={styles.tabItem}
              onPress={() => {
                if (item.id === 0 && tab === 0 && askView !== 'home') {
                  setAskView('home');
                }
                setTab(item.id);
              }}
            >
              <View style={[styles.tabDot, active && { backgroundColor: accent, width: 12, height: 12 }]} />
              <Text style={[styles.tabLabel, active && { color: accent, fontWeight: '900' }]}>{item.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  screenPad: {
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 24,
  },
  toast: {
    alignSelf: 'center',
    backgroundColor: COLORS.ink,
    borderWidth: 1,
    borderColor: COLORS.carrot,
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: 999,
    marginTop: 8,
  },
  toastText: {
    color: COLORS.text,
    fontSize: 12,
    fontWeight: '800',
  },
  topMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  linkPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.surface,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 999,
  },
  linkPillText: {
    color: COLORS.text,
    fontSize: 11,
    fontWeight: '800',
  },
  buddySwitch: {
    flexDirection: 'row',
    gap: 4,
    backgroundColor: COLORS.surface,
    padding: 3,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  miniBtn: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
  },
  miniBtnActive: {
    backgroundColor: COLORS.carrot,
  },
  miniBtnText: {
    color: COLORS.text,
    fontSize: 10,
    fontWeight: '900',
  },
  greeting: {
    color: COLORS.text,
    fontSize: 26,
    fontWeight: '800',
    textAlign: 'center',
    letterSpacing: -0.4,
  },
  subGreeting: {
    color: COLORS.muted,
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
    marginTop: 4,
    marginBottom: 8,
  },
  buddyStage: {
    backgroundColor: COLORS.surface,
    borderRadius: 32,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 12,
    marginVertical: 10,
  },
  promptStack: {
    gap: 9,
    marginTop: 6,
  },
  promptChip: {
    backgroundColor: COLORS.surface,
    borderRadius: 999,
    paddingVertical: 14,
    paddingHorizontal: 20,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  promptChipText: {
    color: COLORS.text,
    fontSize: 14,
    fontWeight: '600',
  },
  askInputBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  askInput: {
    flex: 1,
    backgroundColor: COLORS.ink,
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 13,
    color: COLORS.text,
    fontSize: 14,
  },
  carrotCircleBtn: {
    width: 46,
    height: 46,
    borderRadius: 999,
    backgroundColor: COLORS.carrot,
    alignItems: 'center',
    justifyContent: 'center',
  },
  carrotBtnText: {
    color: '#08080A',
    fontSize: 18,
    fontWeight: '900',
  },
  listenScreen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 32,
    paddingHorizontal: 20,
  },
  listenTitle: {
    color: COLORS.carrot,
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  waveWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    height: 140,
  },
  waveBar: {
    width: 10,
    borderRadius: 999,
    backgroundColor: COLORS.carrot,
  },
  listenPrompt: {
    color: COLORS.text,
    fontSize: 20,
    fontWeight: '700',
    textAlign: 'center',
    lineHeight: 28,
  },
  listenActions: {
    flexDirection: 'row',
    gap: 8,
    width: '100%',
    alignItems: 'center',
  },
  carrotPillBtn: {
    backgroundColor: COLORS.carrot,
    borderRadius: 999,
    paddingHorizontal: 20,
    paddingVertical: 13,
  },
  carrotPillText: {
    color: '#08080A',
    fontWeight: '900',
    fontSize: 14,
  },
  chatTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  backPill: {
    backgroundColor: COLORS.surface,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  backPillText: {
    color: COLORS.text,
    fontSize: 12,
    fontWeight: '800',
  },
  bubble: {
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderRadius: 24,
    marginBottom: 10,
    maxWidth: '88%',
  },
  userBubble: {
    alignSelf: 'flex-end',
    backgroundColor: COLORS.ink,
  },
  botBubble: {
    alignSelf: 'flex-start',
    backgroundColor: COLORS.surface,
  },
  bubbleText: {
    color: COLORS.text,
    fontSize: 15,
    lineHeight: 21,
  },
  resultCardWrap: {
    marginTop: 6,
    marginBottom: 10,
  },
  mintResultCard: {
    backgroundColor: COLORS.mint,
    borderRadius: 26,
    padding: 18,
  },
  mintKicker: {
    color: '#08080A',
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 1,
    opacity: 0.75,
  },
  mintHeadline: {
    color: '#08080A',
    fontSize: 22,
    fontWeight: '900',
    marginTop: 6,
  },
  mintSub: {
    color: '#08080A',
    fontSize: 13,
    fontWeight: '600',
    marginTop: 6,
    opacity: 0.85,
  },
  actionChipRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
  },
  carrotChip: {
    backgroundColor: COLORS.carrot,
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 11,
  },
  carrotChipText: {
    color: '#08080A',
    fontWeight: '900',
    fontSize: 13,
  },
  darkChip: {
    backgroundColor: COLORS.ink,
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  darkChipText: {
    color: COLORS.text,
    fontWeight: '800',
    fontSize: 13,
  },
  pageTitle: {
    color: COLORS.text,
    fontSize: 30,
    fontWeight: '900',
    letterSpacing: -0.5,
    marginBottom: 16,
  },
  historyRow: {
    backgroundColor: COLORS.surface,
    borderRadius: 20,
    paddingHorizontal: 18,
    paddingVertical: 15,
    marginBottom: 10,
  },
  historyTitle: {
    color: COLORS.text,
    fontSize: 15,
    fontWeight: '800',
  },
  historySub: {
    color: COLORS.muted,
    fontSize: 12,
    marginTop: 4,
  },
  rememberBox: {
    backgroundColor: COLORS.brown,
    borderRadius: 20,
    paddingHorizontal: 18,
    paddingVertical: 15,
    marginTop: 8,
  },
  rememberLabel: {
    color: COLORS.apricot,
    fontSize: 13,
    fontWeight: '700',
  },
  filterRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 16,
  },
  filterPill: {
    backgroundColor: COLORS.ink,
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 9,
  },
  filterPillActive: {
    backgroundColor: COLORS.carrot,
  },
  filterPillText: {
    color: COLORS.text,
    fontSize: 13,
    fontWeight: '800',
  },
  burrowGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 16,
  },
  burrowCard: {
    width: '48%',
    borderRadius: 24,
    padding: 16,
    minHeight: 106,
    justifyContent: 'space-between',
  },
  burrowKickerDark: {
    color: '#08080A',
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 1,
    opacity: 0.75,
  },
  burrowBigDark: {
    color: '#08080A',
    fontSize: 24,
    fontWeight: '900',
    marginTop: 8,
  },
  burrowKickerLight: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 1,
    opacity: 0.85,
  },
  burrowBigLight: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '900',
    marginTop: 8,
  },
  burrowSavedVal: {
    color: '#08080A',
    fontSize: 14,
    fontWeight: '800',
    marginTop: 6,
  },
  sectionLabel: {
    color: COLORS.muted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.4,
    marginBottom: 10,
  },
  settingRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderRadius: 20,
    paddingHorizontal: 18,
    paddingVertical: 16,
    marginBottom: 10,
  },
  settingName: {
    color: COLORS.text,
    fontSize: 15,
    fontWeight: '800',
  },
  settingVal: {
    color: COLORS.muted,
    fontSize: 14,
    fontWeight: '700',
  },
  rabbitHoleRow: {
    backgroundColor: COLORS.carrot,
  },
  rabbitHoleName: {
    color: '#08080A',
    fontSize: 15,
    fontWeight: '900',
  },
  rabbitHoleVal: {
    color: '#08080A',
    fontSize: 14,
    fontWeight: '800',
  },
  expandBox: {
    backgroundColor: '#101014',
    borderRadius: 22,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  rowGap: {
    flexDirection: 'row',
    gap: 8,
    flexWrap: 'wrap',
  },
  subItemBtn: {
    backgroundColor: COLORS.surface,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginTop: 8,
  },
  subItemText: {
    color: COLORS.text,
    fontSize: 12,
    fontWeight: '700',
  },
  moodGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  fieldLabel: {
    color: COLORS.muted,
    fontSize: 11,
    fontWeight: '800',
    marginTop: 10,
    marginBottom: 4,
    marginLeft: 6,
  },
  fieldInput: {
    backgroundColor: COLORS.bg,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 16,
    paddingVertical: 10,
    color: COLORS.text,
    fontSize: 13,
  },
  switchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 10,
  },
  bottomBar: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderTopWidth: 1,
    borderTopColor: '#18181F',
    backgroundColor: COLORS.bg,
  },
  tabItem: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
    paddingHorizontal: 16,
  },
  tabDot: {
    width: 10,
    height: 10,
    borderRadius: 999,
    backgroundColor: '#52525E',
    marginBottom: 5,
  },
  tabDotActive: {
    backgroundColor: COLORS.carrot,
    width: 12,
    height: 12,
  },
  tabLabel: {
    color: COLORS.muted,
    fontSize: 11,
    fontWeight: '700',
  },
  tabLabelActive: {
    color: COLORS.carrot,
    fontWeight: '900',
  },
  pressed: {
    opacity: 0.78,
    transform: [{ scale: 0.97 }],
  },
});
