package com.jarvis.bt;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbEndpoint;
import android.hardware.usb.UsbInterface;
import android.hardware.usb.UsbManager;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends Activity {

    private static final String ACTION_USB_PERM = "com.jarvis.bt.USB_PERMISSION";
    private static final int REQ_PERMS = 1001;

    private static final int BG = Color.parseColor("#051214");
    private static final int PANEL = Color.parseColor("#071A1C");
    private static final int PANEL2 = Color.parseColor("#0A2225");
    private static final int INK = Color.parseColor("#E8FFFA");
    private static final int INK_DIM = Color.parseColor("#8AB8B0");
    private static final int ACCENT = Color.parseColor("#78FFE2");
    private static final int ACCENT_INK = Color.parseColor("#032722");
    private static final int LINE = Color.parseColor("#1D4A48");
    private static final int WARN = Color.parseColor("#FFD166");
    private static final int DANGER = Color.parseColor("#FFB4A8");

    private static final String DEFAULT_ESP_URL = "http://192.168.0.205";
    private static final String DEFAULT_GEMINI_KEY = "YOUR_GEMINI_API_KEY";
    private static final String DEFAULT_MODEL = "gemini-3.5-flash-lite";
    private static final String DEFAULT_FISH_VOICE = "2680da81de8348a68e1f4dbaa79272f1";

    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newCachedThreadPool();

    private UsbManager usbManager;
    private UsbDeviceConnection usbConn;
    private UsbInterface usbIntf;
    private UsbEndpoint usbIn;
    private UsbEndpoint usbOut;
    private volatile boolean usbConnected = false;

    private volatile boolean wifiConnected = false;
    private volatile boolean destroyed = false;
    private long lastButtonSeq = -1;

    // Transport: true = Wi-Fi HTTP, false = USB OTG Serial
    private boolean useWifi = true;
    // Assistant mode: 0 = Phone Gemini app, 1 = ESP32 On-Device AI, 2 = Phone API
    private static final int MODE_PHONE = 0;
    private static final int MODE_ESP32 = 1;
    private static final int MODE_API = 2;
    private int aiMode = MODE_ESP32;

    private TextView statusLabel;
    private Button transportBtn;
    private Button connectBtn;
    private Button talkBtn;
    private Button modeBtn;
    private LinearLayout chatContainer;
    private ScrollView chatScroll;
    private EditText inputField;

    private SpeechRecognizer recognizer;
    private TextToSpeech androidTts;
    private MediaPlayer mediaPlayer;
    private boolean listening = false;
    private boolean busy = false;

    private final List<JSONObject> history = new ArrayList<>();
    private SharedPreferences prefs;

    private final BroadcastReceiver usbPermReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (!ACTION_USB_PERM.equals(intent.getAction())) return;
            UsbDevice dev = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE);
            if (intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false) && dev != null) {
                openUsbDevice(dev);
            } else {
                appendBubble("USB", "USB permission denied.", false);
            }
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences("jarvis_esp32", MODE_PRIVATE);
        useWifi = prefs.getBoolean("use_wifi", true);
        aiMode = prefs.getInt("ai_mode", MODE_ESP32);
        usbManager = (UsbManager) getSystemService(Context.USB_SERVICE);

        IntentFilter filter = new IntentFilter(ACTION_USB_PERM);
        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(usbPermReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(usbPermReceiver, filter);
        }

        androidTts = new TextToSpeech(this, status -> {
            if (status == TextToSpeech.SUCCESS) {
                androidTts.setLanguage(Locale.US);
            }
        });

        buildUi();
        requestAppPermissions();
        startWifiPoller();
        appendBubble("JARVIS", "Wi-Fi + USB OTG + On-Device ESP32 AI ready! Tap Mode to switch between ESP32 AI, Phone Gemini, or Phone API. Tap Orb UI to open the Jarvis-Orb Web UI.", false);
    }

    private void buildUi() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(BG);
        root.setPadding(dp(12), dp(14), dp(12), dp(12));

        // Top Bar
        LinearLayout top = new LinearLayout(this);
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.setPadding(dp(10), dp(10), dp(10), dp(10));
        top.setBackground(boxBg(PANEL, LINE, 8));

        LinearLayout titleCol = new LinearLayout(this);
        titleCol.setOrientation(LinearLayout.VERTICAL);
        TextView title = new TextView(this);
        title.setText("JARVIS // ESP32");
        title.setTextColor(ACCENT);
        title.setTextSize(15);
        title.setTypeface(Typeface.MONOSPACE, Typeface.BOLD);
        statusLabel = new TextView(this);
        statusLabel.setText(useWifi ? "WIFI: CONNECTING..." : "USB: DISCONNECTED");
        statusLabel.setTextColor(WARN);
        statusLabel.setTextSize(10);
        statusLabel.setTypeface(Typeface.MONOSPACE);
        titleCol.addView(title);
        titleCol.addView(statusLabel);
        top.addView(titleCol, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        transportBtn = makeBtn(useWifi ? "Wi-Fi" : "USB", false);
        transportBtn.setOnClickListener(v -> {
            useWifi = !useWifi;
            prefs.edit().putBoolean("use_wifi", useWifi).apply();
            transportBtn.setText(useWifi ? "Wi-Fi" : "USB");
            connectBtn.setText(useWifi ? "IP" : (usbConnected ? "Unplug" : "USB"));
            if (useWifi) {
                closeUsb();
                setStatus("WIFI: " + getEspUrl(), WARN);
            } else {
                setStatus(usbConnected ? "USB: CONNECTED" : "USB: TAP USB", usbConnected ? ACCENT : DANGER);
            }
        });
        top.addView(transportBtn, marginParams(dp(4), 0, 0, 0));

        connectBtn = makeBtn(useWifi ? "IP" : "USB", true);
        connectBtn.setOnClickListener(v -> {
            if (useWifi) showSettingsDialog();
            else if (usbConnected) closeUsb();
            else connectUsb();
        });
        top.addView(connectBtn, marginParams(dp(4), 0, 0, 0));

        modeBtn = makeBtn(modeLabel(), false);
        modeBtn.setOnClickListener(v -> {
            aiMode = (aiMode + 1) % 3;
            prefs.edit().putInt("ai_mode", aiMode).apply();
            modeBtn.setText(modeLabel());
            talkBtn.setText(talkLabel());
            if (aiMode == MODE_ESP32) {
                appendBubble("MODE", "On-Device ESP32 AI (" + getEspUrl() + "/api/chat).", false);
            } else if (aiMode == MODE_PHONE) {
                appendBubble("MODE", "Phone Gemini app (launches Gemini on your phone).", false);
            } else {
                appendBubble("MODE", "Phone Gemini API (works over USB OTG too).", false);
            }
        });
        top.addView(modeBtn, marginParams(dp(4), 0, 0, 0));

        root.addView(top);

        // Quick Eye Controls Row 1
        LinearLayout row1 = new LinearLayout(this);
        row1.setOrientation(LinearLayout.HORIZONTAL);
        addEyeBtn(row1, "Idle", "J:AUTO");
        addEyeBtn(row1, "Happy", "J:STATE happy");
        addEyeBtn(row1, "Think", "J:STATE thinking");
        addEyeBtn(row1, "Orb UI", "__OPEN_WEB_UI__");
        root.addView(row1, marginParams(0, dp(8), 0, 0));

        // Quick Eye Controls Row 2
        LinearLayout row2 = new LinearLayout(this);
        row2.setOrientation(LinearLayout.HORIZONTAL);
        addEyeBtn(row2, "Blink", "J:BLINK");
        addEyeBtn(row2, "Wink", "J:WINK");
        addEyeBtn(row2, "Left", "J:GAZE -10 0");
        addEyeBtn(row2, "Clear", "__CLEAR_CHAT__");
        root.addView(row2, marginParams(0, dp(6), 0, dp(8)));

        // Chat Window
        chatScroll = new ScrollView(this);
        chatScroll.setBackground(boxBg(Color.parseColor("#040E10"), LINE, 8));
        chatScroll.setPadding(dp(8), dp(8), dp(8), dp(8));
        chatContainer = new LinearLayout(this);
        chatContainer.setOrientation(LinearLayout.VERTICAL);
        chatScroll.addView(chatContainer);
        root.addView(chatScroll, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        // Bottom Composer
        LinearLayout composer = new LinearLayout(this);
        composer.setOrientation(LinearLayout.HORIZONTAL);
        composer.setGravity(Gravity.CENTER_VERTICAL);

        talkBtn = makeBtn(talkLabel(), true);
        talkBtn.setOnClickListener(v -> triggerAssistant());
        composer.addView(talkBtn, marginParams(0, 0, dp(6), 0));

        inputField = new EditText(this);
        inputField.setHint("Ask Jarvis or send J:...");
        inputField.setHintTextColor(INK_DIM);
        inputField.setTextColor(INK);
        inputField.setTextSize(13);
        inputField.setTypeface(Typeface.MONOSPACE);
        inputField.setBackground(boxBg(PANEL2, LINE, 6));
        inputField.setPadding(dp(10), dp(10), dp(10), dp(10));
        composer.addView(inputField, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        Button sendBtn = makeBtn("Send", true);
        sendBtn.setOnClickListener(v -> {
            String text = inputField.getText().toString().trim();
            if (!text.isEmpty()) {
                inputField.setText("");
                handleUserInput(text);
            }
        });
        composer.addView(sendBtn, marginParams(dp(6), 0, 0, 0));

        root.addView(composer, marginParams(0, dp(8), 0, 0));
        setContentView(root);
    }

    private String modeLabel() {
        if (aiMode == MODE_ESP32) return "ESP";
        if (aiMode == MODE_PHONE) return "Phone";
        return "API";
    }

    private String talkLabel() {
        return aiMode == MODE_PHONE ? "Gemini" : "Talk";
    }

    private void addEyeBtn(LinearLayout row, String label, String cmd) {
        Button b = makeBtn(label, "__OPEN_WEB_UI__".equals(cmd));
        b.setOnClickListener(v -> {
            if ("__OPEN_WEB_UI__".equals(cmd)) {
                openWebUi();
            } else if ("__CLEAR_CHAT__".equals(cmd)) {
                clearChatHistory();
            } else {
                sendEspCmd(cmd);
            }
        });
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        lp.setMargins(dp(3), 0, dp(3), 0);
        row.addView(b, lp);
    }

    private void openWebUi() {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(getEspUrl() + "/"));
            startActivity(i);
        } catch (Exception e) {
            appendBubble("ERROR", "Could not open Web UI: " + e.getMessage(), false);
        }
    }

    private void clearChatHistory() {
        history.clear();
        chatContainer.removeAllViews();
        appendBubble("SYSTEM", "Chat history cleared.", false);
        if (useWifi) {
            io.execute(() -> {
                try {
                    HttpURLConnection conn = (HttpURLConnection) new URL(getEspUrl() + "/api/chat/clear").openConnection();
                    conn.setRequestMethod("POST");
                    conn.setConnectTimeout(3000);
                    conn.setReadTimeout(3000);
                    conn.getResponseCode();
                    conn.disconnect();
                } catch (Exception ignored) {}
            });
        }
    }

    private Button makeBtn(String text, boolean primary) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(true);
        b.setTextSize(11);
        b.setTypeface(Typeface.MONOSPACE, Typeface.BOLD);
        b.setTextColor(primary ? ACCENT_INK : INK);
        b.setBackground(boxBg(primary ? ACCENT : PANEL2, primary ? ACCENT : LINE, 6));
        b.setPadding(dp(9), dp(8), dp(9), dp(8));
        b.setMinimumHeight(dp(38));
        b.setMinimumWidth(0);
        return b;
    }

    private GradientDrawable boxBg(int fill, int stroke, int radiusDp) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(fill);
        d.setStroke(dp(1), stroke);
        d.setCornerRadius(dp(radiusDp));
        return d;
    }

    private LinearLayout.LayoutParams marginParams(int l, int t, int r, int b) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.setMargins(l, t, r, b);
        return lp;
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    private String getEspUrl() {
        String u = prefs.getString("esp_url", DEFAULT_ESP_URL).trim();
        if (u.isEmpty()) u = DEFAULT_ESP_URL;
        if (!u.startsWith("http://") && !u.startsWith("https://")) u = "http://" + u;
        while (u.endsWith("/")) u = u.substring(0, u.length() - 1);
        return u;
    }

    private void appendBubble(String role, String text, boolean isUser) {
        ui.post(() -> {
            LinearLayout card = new LinearLayout(this);
            card.setOrientation(LinearLayout.VERTICAL);
            card.setPadding(dp(10), dp(8), dp(10), dp(8));
            card.setBackground(boxBg(isUser ? PANEL2 : PANEL, isUser ? ACCENT : LINE, 6));

            TextView rView = new TextView(this);
            rView.setText(role);
            rView.setTextColor(isUser ? ACCENT : INK_DIM);
            rView.setTextSize(10);
            rView.setTypeface(Typeface.MONOSPACE, Typeface.BOLD);

            TextView tView = new TextView(this);
            tView.setText(text);
            tView.setTextColor(INK);
            tView.setTextSize(13);
            tView.setTypeface(Typeface.MONOSPACE);

            card.addView(rView);
            card.addView(tView);

            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.setMargins(isUser ? dp(28) : 0, dp(4), isUser ? 0 : dp(28), dp(4));
            chatContainer.addView(card, lp);
            chatScroll.post(() -> chatScroll.fullScroll(View.FOCUS_DOWN));
        });
    }

    private void setStatus(String text, int color) {
        ui.post(() -> {
            statusLabel.setText(text);
            statusLabel.setTextColor(color);
        });
    }

    private void requestAppPermissions() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] { Manifest.permission.RECORD_AUDIO }, REQ_PERMS);
        }
    }

    // ---------- Wi-Fi HTTP Poller (live status + BOOT button trigger) ----------
    private void startWifiPoller() {
        io.execute(() -> {
            while (!destroyed) {
                if (useWifi && !busy) {
                    try {
                        HttpURLConnection conn = (HttpURLConnection) new URL(getEspUrl() + "/api/status").openConnection();
                        conn.setConnectTimeout(1500);
                        conn.setReadTimeout(1500);
                        if (conn.getResponseCode() == 200) {
                            StringBuilder sb = new StringBuilder();
                            try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                                String l;
                                while ((l = br.readLine()) != null) sb.append(l);
                            }
                            JSONObject s = new JSONObject(sb.toString());
                            wifiConnected = true;
                            String ip = s.optString("ip", "");
                            String st = s.optString("state", "idle");
                            String m = s.optString("model", "");
                            setStatus("WIFI OK: " + ip + " (" + st + ")" + (m.isEmpty() ? "" : " · " + m), ACCENT);

                            long seq = s.optLong("button_seq", 0);
                            String ev = s.optString("button_event", "none");
                            if (lastButtonSeq == -1) {
                                lastButtonSeq = seq;
                            } else if (seq != lastButtonSeq) {
                                lastButtonSeq = seq;
                                if ("press".equals(ev)) {
                                    ui.post(() -> {
                                        appendBubble("ESP32", "BOOT pressed (Wi-Fi) -> launching " + (aiMode == MODE_PHONE ? "Phone Gemini" : "Voice STT"), false);
                                        triggerAssistant();
                                    });
                                }
                            }
                        } else {
                            wifiConnected = false;
                            setStatus("WIFI: OFFLINE (" + getEspUrl() + ")", DANGER);
                        }
                        conn.disconnect();
                    } catch (Exception e) {
                        wifiConnected = false;
                        setStatus("WIFI: OFFLINE (" + getEspUrl() + ")", DANGER);
                    }
                }
                try { Thread.sleep(600); } catch (InterruptedException ignored) { break; }
            }
        });
    }

    // ---------- USB OTG Serial (CP2102 115200 8N1) ----------
    private void connectUsb() {
        if (usbManager == null) {
            appendBubble("USB", "USB Host not supported on this phone.", false);
            return;
        }
        HashMap<String, UsbDevice> map = usbManager.getDeviceList();
        if (map == null || map.isEmpty()) {
            appendBubble("USB", "No USB device found. Plug ESP32 into phone via USB-C OTG cable.", false);
            return;
        }
        UsbDevice chosen = null;
        for (UsbDevice d : map.values()) {
            chosen = d;
            if (d.getVendorId() == 0x10C4 || d.getVendorId() == 0x1A86 || d.getVendorId() == 0x0403) {
                break; // CP2102 / CH340 / FTDI
            }
        }
        if (chosen == null) return;
        if (!usbManager.hasPermission(chosen)) {
            int flags = Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0;
            PendingIntent pi = PendingIntent.getBroadcast(this, 0, new Intent(ACTION_USB_PERM), flags);
            usbManager.requestPermission(chosen, pi);
        } else {
            openUsbDevice(chosen);
        }
    }

    private void openUsbDevice(UsbDevice device) {
        io.execute(() -> {
            try {
                UsbInterface intf = device.getInterface(0);
                UsbEndpoint epIn = null, epOut = null;
                for (int i = 0; i < intf.getEndpointCount(); i++) {
                    UsbEndpoint ep = intf.getEndpoint(i);
                    if (ep.getType() == UsbConstants.USB_ENDPOINT_XFER_BULK) {
                        if (ep.getDirection() == UsbConstants.USB_DIR_IN) epIn = ep;
                        else epOut = ep;
                    }
                }
                if (epIn == null || epOut == null) {
                    appendBubble("USB", "No bulk serial endpoints found on device.", false);
                    return;
                }
                UsbDeviceConnection conn = usbManager.openDevice(device);
                if (conn == null || !conn.claimInterface(intf, true)) {
                    appendBubble("USB", "Could not open/claim USB interface.", false);
                    return;
                }

                // Configure CP2102 UART: enable + 115200 8N1
                if (device.getVendorId() == 0x10C4) {
                    conn.controlTransfer(0x41, 0x00, 0x0001, 0, null, 0, 500); // IFC_ENABLE
                    byte[] baud = new byte[] { (byte) 0x00, (byte) 0xC2, (byte) 0x01, (byte) 0x00 }; // 115200 LE
                    conn.controlTransfer(0x41, 0x1E, 0, 0, baud, 4, 500);      // SET_BAUDRATE
                    conn.controlTransfer(0x41, 0x03, 0x0800, 0, null, 0, 500); // 8N1
                }

                usbConn = conn;
                usbIntf = intf;
                usbIn = epIn;
                usbOut = epOut;
                usbConnected = true;
                setStatus("USB OK: " + device.getDeviceName(), ACCENT);
                ui.post(() -> connectBtn.setText("Unplug"));
                appendBubble("USB", "Connected to ESP32 over USB OTG @ 115200!", false);
                sendEspCmd("J:PING");

                byte[] buf = new byte[256];
                StringBuilder lineBuf = new StringBuilder();
                while (usbConnected && !destroyed) {
                    int n = conn.bulkTransfer(epIn, buf, buf.length, 300);
                    if (n > 0) {
                        String chunk = new String(buf, 0, n, StandardCharsets.UTF_8);
                        for (int i = 0; i < chunk.length(); i++) {
                            char c = chunk.charAt(i);
                            if (c == '\n' || c == '\r') {
                                String line = lineBuf.toString().trim();
                                lineBuf.setLength(0);
                                if (line.equals("J:BTN press")) {
                                    ui.post(() -> {
                                        appendBubble("ESP32", "BOOT pressed (USB) -> launching " + (aiMode == MODE_PHONE ? "Phone Gemini" : "Voice STT"), false);
                                        triggerAssistant();
                                    });
                                } else if (line.startsWith("J:")) {
                                    appendBubble("ESP32", line, false);
                                }
                            } else if (lineBuf.length() < 128) {
                                lineBuf.append(c);
                            }
                        }
                    }
                }
            } catch (Exception e) {
                appendBubble("USB ERR", e.getMessage(), false);
            } finally {
                closeUsb();
            }
        });
    }

    private void closeUsb() {
        usbConnected = false;
        try {
            if (usbConn != null && usbIntf != null) usbConn.releaseInterface(usbIntf);
            if (usbConn != null) usbConn.close();
        } catch (Exception ignored) {}
        usbConn = null;
        usbIntf = null;
        usbIn = null;
        usbOut = null;
        if (!useWifi) {
            setStatus("USB: DISCONNECTED", DANGER);
            ui.post(() -> connectBtn.setText("USB"));
        }
    }

    // ---------- Unified Command Sender (Wi-Fi HTTP or USB OTG) ----------
    private void sendEspCmd(String cmd) {
        io.execute(() -> {
            if (!useWifi) {
                if (!usbConnected || usbConn == null || usbOut == null) return;
                byte[] data = (cmd + "\n").getBytes(StandardCharsets.UTF_8);
                usbConn.bulkTransfer(usbOut, data, data.length, 500);
                return;
            }
            try {
                HttpURLConnection conn = (HttpURLConnection) new URL(getEspUrl() + "/api/cmd").openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(2000);
                conn.setReadTimeout(2000);
                conn.setRequestProperty("Content-Type", "application/json");
                conn.setDoOutput(true);
                JSONObject body = new JSONObject().put("line", cmd);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(body.toString().getBytes(StandardCharsets.UTF_8));
                }
                conn.getResponseCode();
                conn.disconnect();
            } catch (Exception ignored) {}
        });
    }

    // ---------- Assistant (ESP32 On-Device AI / Phone Gemini / Phone API) ----------
    private void triggerAssistant() {
        if (aiMode == MODE_PHONE) launchPhoneGemini();
        else startVoiceInput();
    }

    private void launchPhoneGemini() {
        sendEspCmd("J:STATE listening");
        Intent[] intents = new Intent[] {
            new Intent(Intent.ACTION_VOICE_COMMAND).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            new Intent(Intent.ACTION_ASSIST).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            getPackageManager().getLaunchIntentForPackage("com.google.android.apps.bard"),
            getPackageManager().getLaunchIntentForPackage("com.google.android.googlequicksearchbox")
        };
        for (Intent intent : intents) {
            if (intent == null) continue;
            try {
                startActivity(intent);
                ui.postDelayed(() -> sendEspCmd("J:AUTO"), 12000);
                return;
            } catch (Exception ignored) {}
        }
        appendBubble("ERROR", "Could not launch Gemini on this phone. Make sure Google Gemini is installed.", false);
        sendEspCmd("J:STATE concerned");
    }

    private void startVoiceInput() {
        if (listening || busy) return;
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestAppPermissions();
            return;
        }
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            appendBubble("VOICE", "Speech recognition not available on this device.", false);
            return;
        }
        listening = true;
        talkBtn.setText("...");
        sendEspCmd("J:STATE listening");

        if (recognizer == null) {
            recognizer = SpeechRecognizer.createSpeechRecognizer(this);
            recognizer.setRecognitionListener(new RecognitionListener() {
                @Override public void onReadyForSpeech(Bundle params) {}
                @Override public void onBeginningOfSpeech() {}
                @Override public void onRmsChanged(float rmsdB) {}
                @Override public void onBufferReceived(byte[] buffer) {}
                @Override public void onEndOfSpeech() {}
                @Override public void onPartialResults(Bundle partialResults) {}
                @Override public void onEvent(int eventType, Bundle params) {}
                @Override public void onError(int error) {
                    listening = false;
                    talkBtn.setText(talkLabel());
                    sendEspCmd("J:AUTO");
                }
                @Override public void onResults(Bundle results) {
                    listening = false;
                    talkBtn.setText(talkLabel());
                    ArrayList<String> matches = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    if (matches != null && !matches.isEmpty()) handleUserInput(matches.get(0));
                    else sendEspCmd("J:AUTO");
                }
            });
        }

        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault());
        recognizer.startListening(intent);
    }

    private void handleUserInput(String text) {
        if (text.startsWith("J:")) {
            appendBubble("CMD", text, true);
            sendEspCmd(text);
            return;
        }
        if ("/clear".equalsIgnoreCase(text)) {
            clearChatHistory();
            return;
        }
        if (busy) return;
        busy = true;
        appendBubble("YOU", text, true);
        if (!(aiMode == MODE_ESP32 && useWifi)) {
            sendEspCmd("J:STATE thinking");
        }

        io.execute(() -> {
            try {
                String reply;
                if (aiMode == MODE_ESP32 && useWifi) {
                    reply = callEsp32Chat(text);
                } else {
                    reply = callGemini(text);
                }
                appendBubble(aiMode == MODE_ESP32 && useWifi ? "ESP32 AI" : "JARVIS", reply, false);
                speakReply(reply);
            } catch (Exception e) {
                sendEspCmd("J:STATE concerned");
                appendBubble("ERROR", e.getMessage(), false);
            } finally {
                busy = false;
            }
        });
    }

    private String callEsp32Chat(String userText) throws Exception {
        JSONObject body = new JSONObject().put("message", userText);
        HttpURLConnection conn = (HttpURLConnection) new URL(getEspUrl() + "/api/chat").openConnection();
        conn.setRequestMethod("POST");
        conn.setConnectTimeout(8000);
        conn.setReadTimeout(35000);
        conn.setRequestProperty("Content-Type", "application/json");
        conn.setDoOutput(true);
        try (OutputStream os = conn.getOutputStream()) {
            os.write(body.toString().getBytes(StandardCharsets.UTF_8));
        }

        int code = conn.getResponseCode();
        InputStream is = (code >= 200 && code < 300) ? conn.getInputStream() : conn.getErrorStream();
        StringBuilder sb = new StringBuilder();
        if (is != null) {
            try (BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
                String l;
                while ((l = br.readLine()) != null) sb.append(l);
            }
        }
        conn.disconnect();
        if (code != 200) throw new Exception("ESP32 AI HTTP " + code);

        JSONObject resp = new JSONObject(sb.toString());
        String toolLog = resp.optString("tool_log", "").trim();
        if (!toolLog.isEmpty()) {
            appendBubble("ESP32 TOOLS", toolLog, false);
        }
        String reply = resp.optString("reply", "").trim();
        if (reply.isEmpty()) {
            if (!resp.optBoolean("ok", false)) {
                throw new Exception(resp.optString("error", "ESP32 AI returned empty reply"));
            }
            reply = "(Done)";
        }
        return reply;
    }

    private String callGemini(String userText) throws Exception {
        String apiKey = prefs.getString("gemini_key", DEFAULT_GEMINI_KEY);
        String model = prefs.getString("model", DEFAULT_MODEL);

        JSONArray msgs = new JSONArray();
        msgs.put(new JSONObject()
            .put("role", "system")
            .put("content", "You are Jarvis, connected to an ESP32 with 0.96 inch blue OLED eyes. " +
                "Keep replies concise. To change expression, start with [EYE:happy] or [EYE:wink] etc."));
        for (JSONObject h : history) msgs.put(h);
        msgs.put(new JSONObject().put("role", "user").put("content", userText));

        JSONObject body = new JSONObject()
            .put("model", model)
            .put("messages", msgs)
            .put("max_completion_tokens", 300);

        HttpURLConnection conn = (HttpURLConnection) new URL("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions").openConnection();
        conn.setRequestMethod("POST");
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(25000);
        conn.setRequestProperty("Content-Type", "application/json");
        conn.setRequestProperty("Authorization", "Bearer " + apiKey);
        conn.setDoOutput(true);
        try (OutputStream os = conn.getOutputStream()) {
            os.write(body.toString().getBytes(StandardCharsets.UTF_8));
        }

        int code = conn.getResponseCode();
        InputStream is = (code >= 200 && code < 300) ? conn.getInputStream() : conn.getErrorStream();
        StringBuilder sb = new StringBuilder();
        try (BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
            String l;
            while ((l = br.readLine()) != null) sb.append(l);
        }
        if (code != 200) throw new Exception("Gemini HTTP " + code);

        JSONObject resp = new JSONObject(sb.toString());
        String content = resp.getJSONArray("choices").getJSONObject(0).getJSONObject("message").optString("content", "");
        if (content.startsWith("[EYE:")) {
            int end = content.indexOf(']');
            if (end > 5) {
                String eye = content.substring(5, end).trim().toLowerCase(Locale.US);
                if (eye.equals("blink")) sendEspCmd("J:BLINK");
                else if (eye.equals("wink")) sendEspCmd("J:WINK");
                else sendEspCmd("J:STATE " + eye);
                content = content.substring(end + 1).trim();
            }
        } else {
            sendEspCmd("J:STATE speaking");
        }

        history.add(new JSONObject().put("role", "user").put("content", userText));
        history.add(new JSONObject().put("role", "assistant").put("content", content));
        while (history.size() > 10) history.remove(0);
        return content;
    }

    private void speakReply(String text) {
        String fishKey = prefs.getString("fish_key", "").trim();
        if (!fishKey.isEmpty()) {
            try {
                JSONObject body = new JSONObject()
                    .put("text", text)
                    .put("reference_id", prefs.getString("fish_voice", DEFAULT_FISH_VOICE))
                    .put("format", "mp3")
                    .put("latency", "balanced");
                HttpURLConnection conn = (HttpURLConnection) new URL("https://api.fish.audio/v1/tts").openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(25000);
                conn.setRequestProperty("Authorization", "Bearer " + fishKey);
                conn.setRequestProperty("Content-Type", "application/json");
                conn.setRequestProperty("model", prefs.getString("fish_model", "s2.1-pro-free"));
                conn.setDoOutput(true);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(body.toString().getBytes(StandardCharsets.UTF_8));
                }
                if (conn.getResponseCode() == 200) {
                    File tmp = new File(getCacheDir(), "jarvis_tts.mp3");
                    try (InputStream in = conn.getInputStream(); FileOutputStream fos = new FileOutputStream(tmp)) {
                        byte[] buf = new byte[4096];
                        int n;
                        while ((n = in.read(buf)) > 0) fos.write(buf, 0, n);
                    }
                    ui.post(() -> playMp3(tmp));
                    return;
                }
            } catch (Exception ignored) {}
        }
        if (androidTts != null) {
            androidTts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "jarvis");
        }
    }

    private void playMp3(File f) {
        try {
            if (mediaPlayer != null) { mediaPlayer.release(); mediaPlayer = null; }
            mediaPlayer = new MediaPlayer();
            mediaPlayer.setDataSource(f.getAbsolutePath());
            mediaPlayer.setOnCompletionListener(mp -> sendEspCmd("J:AUTO"));
            mediaPlayer.prepare();
            mediaPlayer.start();
        } catch (Exception ignored) {}
    }

    private void showSettingsDialog() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(18), dp(12), dp(18), dp(8));

        EditText espIp = new EditText(this);
        espIp.setHint("ESP32 Wi-Fi URL (e.g. http://192.168.0.202)");
        espIp.setText(getEspUrl());

        EditText gemKey = new EditText(this);
        gemKey.setHint("Google AI API Key");
        gemKey.setText(prefs.getString("gemini_key", DEFAULT_GEMINI_KEY));

        EditText mod = new EditText(this);
        mod.setHint("Model (e.g. gemini-3.5-flash-lite)");
        mod.setText(prefs.getString("model", DEFAULT_MODEL));

        EditText fishKey = new EditText(this);
        fishKey.setHint("Fish Audio API Key (optional)");
        fishKey.setText(prefs.getString("fish_key", ""));

        box.addView(espIp);
        box.addView(gemKey);
        box.addView(mod);
        box.addView(fishKey);

        new AlertDialog.Builder(this)
            .setTitle("Jarvis ESP32 Settings")
            .setView(box)
            .setPositiveButton("Save", (d, w) -> {
                String newUrl = espIp.getText().toString().trim();
                String newKey = gemKey.getText().toString().trim();
                String newModel = mod.getText().toString().trim();
                prefs.edit()
                    .putString("esp_url", newUrl)
                    .putString("gemini_key", newKey)
                    .putString("model", newModel)
                    .putString("fish_key", fishKey.getText().toString().trim())
                    .apply();
                lastButtonSeq = -1;
                appendBubble("SYSTEM", "Saved ESP32 URL: " + getEspUrl() + " (" + newModel + ")", false);
                if (useWifi && !newModel.isEmpty()) {
                    io.execute(() -> {
                        try {
                            HttpURLConnection conn = (HttpURLConnection) new URL(getEspUrl() + "/api/ai/config").openConnection();
                            conn.setRequestMethod("POST");
                            conn.setConnectTimeout(3000);
                            conn.setReadTimeout(3000);
                            conn.setRequestProperty("Content-Type", "application/json");
                            conn.setDoOutput(true);
                            JSONObject cfg = new JSONObject().put("model", newModel);
                            if (!newKey.isEmpty()) cfg.put("api_key", newKey);
                            try (OutputStream os = conn.getOutputStream()) {
                                os.write(cfg.toString().getBytes(StandardCharsets.UTF_8));
                            }
                            conn.getResponseCode();
                            conn.disconnect();
                        } catch (Exception ignored) {}
                    });
                }
            })
            .setNegativeButton("Cancel", null)
            .show();
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        destroyed = true;
        try { unregisterReceiver(usbPermReceiver); } catch (Exception ignored) {}
        closeUsb();
        if (recognizer != null) recognizer.destroy();
        if (androidTts != null) androidTts.shutdown();
        if (mediaPlayer != null) mediaPlayer.release();
        io.shutdownNow();
    }
}
