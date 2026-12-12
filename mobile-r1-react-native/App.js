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

const STORAGE_KEY = 'jarvis_r1_mobile_cfg_v1';
const CARD_TITLES = ['JARVIS R1', 'VOICE // AI', 'AGENTS HUB', 'SYSTEM'];
const MOODS = [
  { id: 'happy', label: 'Happy', color: COLORS.amber },
  { id: 'listening', label: 'Listen', color: COLORS.cyan },
  { id: 'thinking', label: 'Think', color: COLORS.purple },
  { id: 'speaking', label: 'Speak', color: COLORS.green },
  { id: 'sleep', label: 'Sleep', color: '#64748B' },
  { id: 'angry', label: 'Angry', color: COLORS.red },
  { id: 'idle', label: 'Auto', color: COLORS.orange },
];

export default function App() {
  const [card, setCard] = useState(0);
  const [clockStr, setClockStr] = useState('12:00');
  const [buddy, setBuddy] = useState('rabbit');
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
  const [flashOn, setFlashOn] = useState(false);

  // Chat state
  const [messages, setMessages] = useState([
    {
      role: 'assistant',
      content: 'Jarvis R1 Mobile online! Tap the rabbit to pet, or switch between Gemini, OpenClaw, Hermes, and Local AI.',
    },
  ]);
  const [chatInput, setChatInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [oledText, setOledText] = useState('');
  const [toast, setToast] = useState('');
  const chatScrollRef = useRef(null);

  const activeAgent = AGENTS.find((a) => a.id === backend) || AGENTS[0];

  // Live clock (Rabbit R1 lockscreen style)
  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      const h = String(now.getHours()).padStart(2, '0');
      const m = String(now.getMinutes()).padStart(2, '0');
      setClockStr(`${h}:${m}`);
    };
    updateClock();
    const id = setInterval(updateClock, 15000);
    return () => clearInterval(id);
  }, []);

  // Load saved config
  useEffect(() => {
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (!raw) return;
        const cfg = JSON.parse(raw);
        if (cfg.esp32Url) setEsp32Url(cfg.esp32Url);
        if (cfg.backend) setBackend(cfg.backend);
        if (cfg.apiUrl) setApiUrl(cfg.apiUrl);
        if (cfg.model) setModel(cfg.model);
        if (cfg.apiKey) setApiKey(cfg.apiKey);
        if (typeof cfg.useEsp32Device === 'boolean') setUseEsp32Device(cfg.useEsp32Device);
        if (cfg.buddy) setBuddy(cfg.buddy);
      } catch {}
    })();
  }, []);

  // Poll ESP32 status & listen for native Android Bluetooth SPP + USB OTG events
  useEffect(() => {
    setBtState(btGetStatus());
    setBtPaired(btListPaired());
    setUsbState(usbGetStatus());
    setUsbDevices(usbListDevices());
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
        else if (safe.connected) showToast(`USB OTG Connected: ${safe.name || 'UART'}`);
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
      ...next,
    };
    try {
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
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
      showToast('Perked ears!');
    } else if (next === 4) {
      await selectMood('thinking');
      showToast('Curious...');
    } else {
      await selectMood('angry');
      showToast('Hey, stop poking me!');
    }
  }

  async function switchBuddy(nextBuddy) {
    setBuddy(nextBuddy);
    await persistConfig({ buddy: nextBuddy });
    await esp32Cmd(esp32Url, `J:BUDDY ${nextBuddy}`);
    showToast(`Buddy: ${nextBuddy.toUpperCase()}`);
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
    showToast(`Switched to ${agent.name}`);
  }

  async function handleSendChat() {
    const text = chatInput.trim();
    if (!text || busy) return;
    setChatInput('');
    const nextMsgs = [...messages, { role: 'user', content: text }];
    setMessages(nextMsgs);
    setBusy(true);
    setMood('thinking');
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
      setTimeout(() => setMood('idle'), 4000);
    } catch (err) {
      setMessages((prev) => [...prev, { role: 'assistant', content: `Error: ${err.message}` }]);
      setMood('concerned');
    } finally {
      setBusy(false);
    }
  }

  function prevCard() {
    const next = (card + CARD_TITLES.length - 1) % CARD_TITLES.length;
    setCard(next);
    esp32Cmd(esp32Url, `J:CARD ${next}`);
  }

  function nextCard() {
    const next = (card + 1) % CARD_TITLES.length;
    setCard(next);
    esp32Cmd(esp32Url, `J:CARD ${next}`);
  }

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" />

      {!!toast && (
        <View style={[styles.toast, { borderColor: activeAgent.color }]}>
          <Text style={styles.toastText}>{toast}</Text>
        </View>
      )}

      {/* Main Card Body */}
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {card === 0 && (
          <ScrollView contentContainerStyle={styles.cardPad}>
            <View style={[styles.heroCard, { borderColor: activeAgent.color }]}>
              <View style={styles.badgeRow}>
                <View style={[styles.agentPill, { backgroundColor: activeAgent.color }]}>
                  <Text style={styles.agentPillText}>{activeAgent.name}</Text>
                </View>
                <View style={styles.buddySwitch}>
                  <Pressable
                    onPress={() => switchBuddy('rabbit')}
                    style={[styles.miniBtn, buddy === 'rabbit' && styles.miniBtnActive]}
                  >
                    <Text style={styles.miniBtnText}>R1</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => switchBuddy('cozmo')}
                    style={[styles.miniBtn, buddy === 'cozmo' && styles.miniBtnActive]}
                  >
                    <Text style={styles.miniBtnText}>COZMO</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setBuddy('mirror')}
                    style={[styles.miniBtn, buddy === 'mirror' && styles.miniBtnActive]}
                  >
                    <Text style={styles.miniBtnText}>OLED</Text>
                  </Pressable>
                </View>
              </View>

              {buddy === 'mirror' ? (
                <OledMirror esp32Url={esp32Url} accentColor={activeAgent.color} />
              ) : (
                <RabbitBuddy
                  buddy={buddy}
                  mood={mood}
                  accentColor={activeAgent.color}
                  onPet={handlePet}
                />
              )}
            </View>

            <Text style={styles.sectionLabel}>EXPRESSIONS</Text>
            <View style={styles.moodGrid}>
              {MOODS.map((m) => (
                <Pressable
                  key={m.id}
                  onPress={() => selectMood(m.id)}
                  style={[
                    styles.moodBtn,
                    mood === m.id && { backgroundColor: m.color, borderColor: m.color },
                  ]}
                >
                  <Text style={[styles.moodText, mood === m.id && { color: '#0B0C10' }]}>
                    {m.label}
                  </Text>
                </Pressable>
              ))}
            </View>

            <View style={styles.rowGap}>
              <Pressable style={styles.actionBtn} onPress={() => esp32Cmd(esp32Url, 'J:BLINK')}>
                <Text style={styles.actionBtnText}>BLINK</Text>
              </Pressable>
              <Pressable style={styles.actionBtn} onPress={() => esp32Cmd(esp32Url, 'J:WINK')}>
                <Text style={styles.actionBtnText}>WINK</Text>
              </Pressable>
              <Pressable
                style={[styles.actionBtn, { borderColor: btState.connected ? COLORS.green : COLORS.orange }]}
                onPress={() => {
                  if (btState.connected) {
                    btDisconnect();
                  } else {
                    const list = btListPaired();
                    setBtPaired(list);
                    const jarvis = list.find((d) => /jarvis|esp32/i.test(d.name || ''));
                    if (jarvis) {
                      btConnect(jarvis.mac);
                      showToast(`Connecting ${jarvis.name}...`);
                    } else {
                      setCard(3);
                      showToast('Pair JARVIS-R1 in Android Bluetooth, then tap it here');
                    }
                  }
                }}
              >
                <Text style={[styles.actionBtnText, { color: btState.connected ? COLORS.green : COLORS.orange }]}>
                  {btState.connected ? 'BT ON' : 'BT LINK'}
                </Text>
              </Pressable>
              <Pressable
                style={[styles.actionBtn, { borderColor: usbState.connected ? COLORS.amber : COLORS.border }]}
                onPress={() => {
                  if (usbState.connected) {
                    usbDisconnect();
                    showToast('USB OTG disconnected');
                  } else {
                    const devs = usbListDevices();
                    setUsbDevices(devs);
                    if (devs.length > 0) {
                      usbConnect(devs[0].id);
                      showToast(`Connecting ${devs[0].name}...`);
                    } else {
                      setCard(3);
                      showToast('Plug ESP32 via USB OTG cable, then tap Connect');
                    }
                  }
                }}
              >
                <Text style={[styles.actionBtnText, { color: usbState.connected ? COLORS.amber : COLORS.text }]}>
                  {usbState.connected ? 'USB ON' : 'USB OTG'}
                </Text>
              </Pressable>
            </View>
          </ScrollView>
        )}

        {card === 1 && (
          <View style={{ flex: 1, paddingHorizontal: 14, paddingTop: 8 }}>
            <View style={styles.chatHeaderBar}>
              <Text style={[styles.badgeText, { color: activeAgent.color }]}>
                {useEsp32Device ? 'ESP32 ON-DEVICE AI' : `${activeAgent.name} • ${model}`}
              </Text>
              {busy && <ActivityIndicator size="small" color={COLORS.orange} />}
            </View>

            <ScrollView
              ref={chatScrollRef}
              style={{ flex: 1 }}
              contentContainerStyle={{ paddingBottom: 14 }}
              onContentSizeChange={() => chatScrollRef.current?.scrollToEnd({ animated: true })}
            >
              {messages.map((m, idx) => (
                <View
                  key={idx}
                  style={[
                    styles.bubble,
                    m.role === 'user' ? styles.userBubble : [styles.botBubble, { borderLeftColor: activeAgent.color }],
                  ]}
                >
                  <Text style={styles.bubbleText}>{m.content}</Text>
                </View>
              ))}
            </ScrollView>

            <View style={styles.inputRow}>
              <TextInput
                style={styles.chatInput}
                value={chatInput}
                onChangeText={setChatInput}
                placeholder={`Ask ${activeAgent.name}...`}
                placeholderTextColor={COLORS.muted}
                onSubmitEditing={handleSendChat}
              />
              <Pressable style={styles.sendBtn} onPress={handleSendChat} disabled={busy}>
                <Text style={styles.sendBtnText}>SEND</Text>
              </Pressable>
            </View>
          </View>
        )}

        {card === 2 && (
          <ScrollView contentContainerStyle={styles.cardPad}>
            <Text style={styles.sectionLabel}>SELECT AI AGENT</Text>
            {AGENTS.map((a) => {
              const active = backend === a.id;
              return (
                <Pressable
                  key={a.id}
                  onPress={() => switchAgent(a)}
                  style={[
                    styles.agentCard,
                    { borderColor: active ? a.color : COLORS.border },
                    active && { backgroundColor: '#191D29' },
                  ]}
                >
                  <View style={[styles.colorStripe, { backgroundColor: a.color }]} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.agentTitle}>{a.name}</Text>
                    <Text style={styles.agentSub}>{a.subtitle}</Text>
                  </View>
                  {active && (
                    <View style={[styles.activeTag, { backgroundColor: a.color }]}>
                      <Text style={styles.activeTagText}>ACTIVE</Text>
                    </View>
                  )}
                </Pressable>
              );
            })}

            <Text style={[styles.sectionLabel, { marginTop: 14 }]}>CONNECTION &amp; API KEYS</Text>
            <View style={styles.formCard}>
              <Text style={styles.fieldLabel}>ESP32 Wi-Fi URL</Text>
              <TextInput
                style={styles.fieldInput}
                value={esp32Url}
                onChangeText={setEsp32Url}
                placeholder="http://192.168.0.205"
                placeholderTextColor={COLORS.muted}
                autoCapitalize="none"
              />

              <Text style={styles.fieldLabel}>Gateway / API Endpoint</Text>
              <TextInput
                style={styles.fieldInput}
                value={apiUrl}
                onChangeText={setApiUrl}
                placeholder="OpenAI-compatible /v1/chat/completions"
                placeholderTextColor={COLORS.muted}
                autoCapitalize="none"
              />

              <Text style={styles.fieldLabel}>Model</Text>
              <TextInput
                style={styles.fieldInput}
                value={model}
                onChangeText={setModel}
                placeholder="gemini-3.5-flash-lite / openclaw:main / hermes-agent"
                placeholderTextColor={COLORS.muted}
                autoCapitalize="none"
              />

              <Text style={styles.fieldLabel}>API Key / Gateway Token</Text>
              <TextInput
                style={styles.fieldInput}
                value={apiKey}
                onChangeText={setApiKey}
                placeholder="Paste API key or token"
                placeholderTextColor={COLORS.muted}
                secureTextEntry
                autoCapitalize="none"
              />

              <View style={styles.switchRow}>
                <Text style={styles.fieldLabel}>Route Chat Through ESP32 Hardware</Text>
                <Switch
                  value={useEsp32Device}
                  onValueChange={setUseEsp32Device}
                  trackColor={{ false: COLORS.border, true: COLORS.orange }}
                />
              </View>

              <Pressable
                style={styles.saveBtn}
                onPress={async () => {
                  await persistConfig();
                  await esp32SetBackend(esp32Url, backend, apiUrl, model, apiKey);
                  showToast('Saved & synced to ESP32!');
                }}
              >
                <Text style={styles.saveBtnText}>SAVE &amp; SYNC TO ESP32</Text>
              </Pressable>
              <Pressable
                style={[styles.actionBtn, { borderColor: usbState.connected ? COLORS.amber : COLORS.border }]}
                onPress={() => {
                  if (usbState.connected) {
                    usbDisconnect();
                    showToast('USB OTG disconnected');
                  } else {
                    const devs = usbListDevices();
                    setUsbDevices(devs);
                    if (devs.length > 0) {
                      usbConnect(devs[0].id);
                      showToast(`Connecting ${devs[0].name}...`);
                    } else {
                      setCard(3);
                      showToast('Plug ESP32 via USB OTG cable, then tap Connect');
                    }
                  }
                }}
              >
                <Text style={[styles.actionBtnText, { color: usbState.connected ? COLORS.amber : COLORS.text }]}>
                  {usbState.connected ? 'USB ON' : 'USB OTG'}
                </Text>
              </Pressable>
            </View>
          </ScrollView>
        )}

        {card === 3 && (
          <ScrollView contentContainerStyle={styles.cardPad}>
            <Text style={styles.sectionLabel}>USB OTG UART (NO BLUETOOTH)</Text>
            <View style={[styles.formCard, { marginBottom: 14 }]}>
              <Text style={styles.teleLine}>
                USB LINK: {usbState.connected ? `CONNECTED (${usbState.name || '115200 8N1'})` : 'DISCONNECTED'}
              </Text>
              <View style={[styles.rowGap, { marginTop: 6, marginBottom: 8 }]}>
                <Pressable
                  style={styles.actionBtn}
                  onPress={() => {
                    const devs = usbListDevices();
                    setUsbDevices(devs);
                    showToast(`Found ${devs.length} USB OTG device(s)`);
                  }}
                >
                  <Text style={styles.actionBtnText}>SCAN USB</Text>
                </Pressable>
                {usbState.connected ? (
                  <Pressable
                    style={[styles.actionBtn, { borderColor: COLORS.red }]}
                    onPress={() => usbDisconnect()}
                  >
                    <Text style={[styles.actionBtnText, { color: COLORS.red }]}>DISCONNECT</Text>
                  </Pressable>
                ) : (
                  <Pressable
                    style={[styles.actionBtn, { borderColor: COLORS.amber }]}
                    onPress={() => {
                      usbConnect(0);
                      showToast('Requesting USB OTG permission...');
                    }}
                  >
                    <Text style={[styles.actionBtnText, { color: COLORS.amber }]}>CONNECT OTG</Text>
                  </Pressable>
                )}
              </View>
              {usbDevices.map((d) => (
                <Pressable
                  key={d.id}
                  style={[styles.moodBtn, { marginBottom: 6 }]}
                  onPress={() => {
                    usbConnect(d.id);
                    showToast(`Connecting ${d.name}...`);
                  }}
                >
                  <Text style={styles.moodText}>
                    {d.name} [{d.chip} {d.vid}:{d.pid}]
                  </Text>
                </Pressable>
              ))}
              {usbDevices.length === 0 && (
                <Text style={styles.agentSub}>Plug ESP32 into phone with a USB-C OTG cable (CP2102 / CH340 / FTDI / CDC).</Text>
              )}
            </View>

            <Text style={styles.sectionLabel}>BLUETOOTH ESP32 CONTROL (SPP)</Text>
            <View style={styles.formCard}>
              <Text style={styles.teleLine}>
                BT LINK: {btState.connected ? `CONNECTED (${btState.name || btState.mac})` : 'DISCONNECTED'}
              </Text>
              <View style={[styles.rowGap, { marginTop: 6, marginBottom: 8 }]}>
                <Pressable
                  style={styles.actionBtn}
                  onPress={() => {
                    const list = btListPaired();
                    setBtPaired(list);
                    showToast(`Found ${list.length} paired BT devices`);
                  }}
                >
                  <Text style={styles.actionBtnText}>REFRESH PAIRED</Text>
                </Pressable>
                {btState.connected && (
                  <Pressable
                    style={[styles.actionBtn, { borderColor: COLORS.red }]}
                    onPress={() => btDisconnect()}
                  >
                    <Text style={[styles.actionBtnText, { color: COLORS.red }]}>DISCONNECT</Text>
                  </Pressable>
                )}
              </View>
              {btPaired.map((d) => (
                <Pressable
                  key={d.mac}
                  style={[styles.moodBtn, { marginBottom: 6 }]}
                  onPress={() => {
                    btConnect(d.mac);
                    showToast(`Connecting ${d.name}...`);
                  }}
                >
                  <Text style={styles.moodText}>
                    {d.name} ({d.mac})
                  </Text>
                </Pressable>
              ))}
              {btPaired.length === 0 && (
                <Text style={styles.agentSub}>Pair "JARVIS-R1" in Android Bluetooth Settings, then tap Refresh.</Text>
              )}
            </View>

            <Text style={[styles.sectionLabel, { marginTop: 14 }]}>PHONE CONTROL (LITELLM TOOLS)</Text>
            <View style={styles.moodGrid}>
              <Pressable
                style={[styles.moodBtn, flashOn && { borderColor: COLORS.amber }]}
                onPress={() => {
                  try {
                    const next = !flashOn;
                    setFlashOn(next);
                    const res =
                      window.JarvisPhone && typeof window.JarvisPhone.setFlashlight === 'function'
                        ? window.JarvisPhone.setFlashlight(next)
                        : 'Android APK only';
                    showToast(res);
                  } catch (e) {
                    showToast(e?.message || 'Flashlight error');
                  }
                }}
              >
                <Text style={styles.moodText}>{flashOn ? 'Flashlight OFF' : 'Flashlight ON'}</Text>
              </Pressable>
              <Pressable
                style={styles.moodBtn}
                onPress={() => {
                  try {
                    const res =
                      window.JarvisPhone && typeof window.JarvisPhone.mediaToggle === 'function'
                        ? window.JarvisPhone.mediaToggle()
                        : 'Android APK only';
                    showToast(res);
                  } catch (e) {
                    showToast(e?.message || 'Media error');
                  }
                }}
              >
                <Text style={styles.moodText}>Media Play/Pause</Text>
              </Pressable>
              <Pressable
                style={styles.moodBtn}
                onPress={() => {
                  try {
                    const res =
                      window.JarvisPhone && typeof window.JarvisPhone.getPhoneInfo === 'function'
                        ? window.JarvisPhone.getPhoneInfo()
                        : 'Android APK only';
                    showToast(res);
                  } catch (e) {
                    showToast(e?.message || 'Phone info error');
                  }
                }}
              >
                <Text style={styles.moodText}>Phone Info</Text>
              </Pressable>
            </View>

            <Text style={[styles.sectionLabel, { marginTop: 14 }]}>ESP32 TELEMETRY</Text>
            <View style={styles.formCard}>
              <Text style={styles.teleLine}>STATUS: {status.connected ? 'CONNECTED' : 'OFFLINE'}</Text>
              <Text style={styles.teleLine}>IP: {status.ip || esp32Url}</Text>
              <Text style={styles.teleLine}>WIFI RSSI: {status.rssi ?? '--'} dBm</Text>
              <Text style={styles.teleLine}>
                FREE RAM: {status.heap_free ? `${Math.round(status.heap_free / 1024)} KB` : '--'}
              </Text>
              <Text style={styles.teleLine}>ACTIVE AGENT: {backend.toUpperCase()}</Text>
            </View>

            <Text style={[styles.sectionLabel, { marginTop: 14 }]}>REMOTE ESP32 CARD</Text>
            <View style={styles.moodGrid}>
              {CARD_TITLES.map((t, idx) => (
                <Pressable
                  key={t}
                  style={styles.moodBtn}
                  onPress={() => {
                    esp32Cmd(esp32Url, `J:CARD ${idx}`);
                    showToast(`ESP32 -> ${t}`);
                  }}
                >
                  <Text style={styles.moodText}>{t}</Text>
                </Pressable>
              ))}
            </View>

            <Text style={[styles.sectionLabel, { marginTop: 14 }]}>PUSH TEXT TO ESP32 OLED</Text>
            <View style={styles.inputRow}>
              <TextInput
                style={styles.chatInput}
                value={oledText}
                onChangeText={setOledText}
                placeholder="Type message for OLED..."
                placeholderTextColor={COLORS.muted}
              />
              <Pressable
                style={styles.sendBtn}
                onPress={async () => {
                  if (!oledText.trim()) return;
                  await esp32Cmd(esp32Url, `J:TEXT ${oledText.trim()}`);
                  setOledText('');
                  showToast('Sent to OLED!');
                }}
              >
                <Text style={styles.sendBtnText}>PUSH</Text>
              </Pressable>
              <Pressable
                style={[styles.actionBtn, { borderColor: usbState.connected ? COLORS.amber : COLORS.border }]}
                onPress={() => {
                  if (usbState.connected) {
                    usbDisconnect();
                    showToast('USB OTG disconnected');
                  } else {
                    const devs = usbListDevices();
                    setUsbDevices(devs);
                    if (devs.length > 0) {
                      usbConnect(devs[0].id);
                      showToast(`Connecting ${devs[0].name}...`);
                    } else {
                      setCard(3);
                      showToast('Plug ESP32 via USB OTG cable, then tap Connect');
                    }
                  }
                }}
              >
                <Text style={[styles.actionBtnText, { color: usbState.connected ? COLORS.amber : COLORS.text }]}>
                  {usbState.connected ? 'USB ON' : 'USB OTG'}
                </Text>
              </Pressable>
            </View>
          </ScrollView>
        )}
      </KeyboardAvoidingView>

      {/* Floating Rounded Pill Bottom Navigation Dock */}
      <View style={styles.dockWrap}>
        <View style={styles.dock}>
          <Pressable
            style={({ pressed }) => [styles.dockBtn, pressed && styles.pressed]}
            onPress={prevCard}
          >
            <Text style={styles.dockBtnText}>◀ LEFT</Text>
          </Pressable>
          <Pressable
            style={({ pressed }) => [styles.pttBtn, pressed && styles.pressed]}
            onPress={() => {
              if (card !== 1) setCard(1);
              else handlePet();
            }}
          >
            <Text style={styles.pttText}>◉ R1</Text>
          </Pressable>
          <Pressable
            style={({ pressed }) => [styles.dockBtn, pressed && styles.pressed]}
            onPress={nextCard}
          >
            <Text style={styles.dockBtnText}>RIGHT ▶</Text>
          </Pressable>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  bezelHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 2,
    borderBottomColor: COLORS.orange,
    backgroundColor: '#11131A',
  },
  cardTitle: {
    color: COLORS.amber,
    fontSize: 16,
    fontWeight: '900',
    letterSpacing: 1.5,
  },
  subStatus: {
    color: COLORS.muted,
    fontSize: 10,
    fontWeight: '700',
    marginTop: 2,
  },
  headerRight: {
    alignItems: 'flex-end',
  },
  clock: {
    color: COLORS.text,
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: 1,
  },
  dots: {
    flexDirection: 'row',
    gap: 5,
    marginTop: 4,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  toast: {
    alignSelf: 'center',
    backgroundColor: COLORS.surfaceAlt,
    borderWidth: 1.5,
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: 999,
    marginTop: 10,
  },
  toastText: {
    color: COLORS.text,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  cardPad: {
    padding: 16,
    paddingBottom: 28,
  },
  heroCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 34,
    borderWidth: 1.5,
    padding: 18,
    marginBottom: 16,
  },
  badgeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  agentPill: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
  },
  agentPillText: {
    color: '#000000',
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 1,
  },
  buddySwitch: {
    flexDirection: 'row',
    gap: 6,
    backgroundColor: '#000000',
    padding: 4,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  miniBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'transparent',
  },
  miniBtnActive: {
    backgroundColor: COLORS.orange,
  },
  miniBtnText: {
    color: COLORS.text,
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.6,
  },
  sectionLabel: {
    color: COLORS.muted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.5,
    marginBottom: 10,
    marginLeft: 6,
  },
  moodGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 9,
    marginBottom: 14,
  },
  moodBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  moodText: {
    color: COLORS.text,
    fontSize: 12,
    fontWeight: '800',
  },
  rowGap: {
    flexDirection: 'row',
    gap: 10,
  },
  actionBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 14,
    borderRadius: 999,
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  actionBtnText: {
    color: COLORS.text,
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 1,
  },
  chatHeaderBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 10,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 1,
  },
  bubble: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 24,
    marginBottom: 10,
    maxWidth: '88%',
  },
  userBubble: {
    alignSelf: 'flex-end',
    backgroundColor: COLORS.orange,
    borderBottomRightRadius: 8,
  },
  botBubble: {
    alignSelf: 'flex-start',
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderLeftWidth: 3.5,
    borderBottomLeftRadius: 8,
  },
  bubbleText: {
    color: COLORS.text,
    fontSize: 14,
    lineHeight: 20,
  },
  inputRow: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 8,
  },
  chatInput: {
    flex: 1,
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 12,
    color: COLORS.text,
    fontSize: 14,
  },
  sendBtn: {
    backgroundColor: COLORS.orange,
    borderRadius: 999,
    paddingHorizontal: 22,
    justifyContent: 'center',
  },
  sendBtnText: {
    color: '#000000',
    fontWeight: '900',
    fontSize: 13,
    letterSpacing: 0.6,
  },
  agentCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderRadius: 26,
    borderWidth: 1.5,
    padding: 15,
    marginBottom: 10,
    gap: 14,
  },
  colorStripe: {
    width: 12,
    height: 12,
    borderRadius: 999,
  },
  agentTitle: {
    color: COLORS.text,
    fontSize: 15,
    fontWeight: '900',
    letterSpacing: 0.4,
  },
  agentSub: {
    color: COLORS.muted,
    fontSize: 12,
    marginTop: 2,
  },
  activeTag: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
  },
  activeTagText: {
    color: '#000000',
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  formCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 28,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    padding: 16,
  },
  fieldLabel: {
    color: COLORS.muted,
    fontSize: 11,
    fontWeight: '800',
    marginBottom: 6,
    marginTop: 10,
    marginLeft: 6,
  },
  fieldInput: {
    backgroundColor: COLORS.bg,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 11,
    color: COLORS.text,
    fontSize: 13,
  },
  switchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 12,
    paddingHorizontal: 4,
  },
  saveBtn: {
    backgroundColor: COLORS.orange,
    borderRadius: 999,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 16,
  },
  saveBtnText: {
    color: '#000000',
    fontWeight: '900',
    letterSpacing: 1,
  },
  teleLine: {
    color: COLORS.text,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    fontSize: 13,
    marginBottom: 6,
  },
  dockWrap: {
    paddingHorizontal: 14,
    paddingBottom: 12,
    paddingTop: 6,
    backgroundColor: COLORS.bg,
  },
  dock: {
    flexDirection: 'row',
    gap: 8,
    padding: 7,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
  },
  dockBtn: {
    flex: 1,
    backgroundColor: COLORS.surfaceAlt,
    borderRadius: 999,
    paddingVertical: 13,
    alignItems: 'center',
  },
  dockBtnText: {
    color: COLORS.text,
    fontWeight: '800',
    fontSize: 12,
    letterSpacing: 0.6,
  },
  pttBtn: {
    width: 102,
    backgroundColor: COLORS.orange,
    borderRadius: 999,
    paddingVertical: 13,
    alignItems: 'center',
  },
  pttText: {
    color: '#000000',
    fontWeight: '900',
    fontSize: 14,
    letterSpacing: 1,
  },
  pressed: {
    opacity: 0.78,
    transform: [{ scale: 0.96 }],
  },
});
