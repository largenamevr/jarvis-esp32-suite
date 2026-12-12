package com.jarvis.r1mobile;

import android.Manifest;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothSocket;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.hardware.camera2.CameraManager;
import android.media.AudioManager;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Bundle;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.view.KeyEvent;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import java.util.UUID;

public class MainActivity extends Activity {
    private static final UUID SPP_UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
    private WebView webView;
    private BluetoothSocket btSocket;
    private OutputStream btOut;
    private volatile boolean btConnected = false;
    private volatile String btName = "";
    private volatile String btMac = "";
    private volatile String lastBtFb = "";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Window w = getWindow();
        w.setStatusBarColor(Color.parseColor("#000000"));
        w.setNavigationBarColor(Color.parseColor("#000000"));

        try {
            if (Build.VERSION.SDK_INT >= 31) {
                if (checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
                    requestPermissions(new String[]{
                        Manifest.permission.BLUETOOTH_CONNECT,
                        Manifest.permission.BLUETOOTH_SCAN
                    }, 101);
                }
            }
        } catch (Throwable ignored) {}

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#000000"));

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowFileAccessFromFileURLs(true);
        s.setAllowUniversalAccessFromFileURLs(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);

        webView.addJavascriptInterface(new BtBridge(), "JarvisBT");
        webView.addJavascriptInterface(new PhoneBridge(), "JarvisPhone");
        webView.setWebViewClient(new WebViewClient());
        webView.setWebChromeClient(new WebChromeClient());
        setContentView(webView);

        webView.loadUrl("file:///android_asset/index.html");
    }

    private void closeBt() {
        btConnected = false;
        btName = "";
        btMac = "";
        try { if (btOut != null) btOut.close(); } catch (Exception ignored) {}
        try { if (btSocket != null) btSocket.close(); } catch (Exception ignored) {}
        btOut = null;
        btSocket = null;
    }

    private void notifyJsBtStatus(final String errMsg) {
        runOnUiThread(() -> {
            try {
                JSONObject o = new JSONObject();
                o.put("available", true);
                o.put("connected", btConnected);
                o.put("name", btName);
                o.put("mac", btMac);
                if (errMsg != null && !errMsg.isEmpty()) o.put("error", errMsg);
                String js = "window.__onJarvisBtStatus && window.__onJarvisBtStatus(" + o.toString() + ");";
                webView.evaluateJavascript(js, null);
            } catch (Exception ignored) {}
        });
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == 101) {
            notifyJsBtStatus("");
        }
    }

    private boolean hasBtConnectPermission() {
        if (Build.VERSION.SDK_INT >= 31) {
            return checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
        }
        return true;
    }

    public class BtBridge {
        @JavascriptInterface
        public String status() {
            try {
                JSONObject o = new JSONObject();
                o.put("available", BluetoothAdapter.getDefaultAdapter() != null);
                o.put("connected", btConnected);
                o.put("name", btName != null ? btName : "");
                o.put("mac", btMac != null ? btMac : "");
                return o.toString();
            } catch (Throwable e) {
                return "{\"available\":false,\"connected\":false,\"name\":\"\",\"mac\":\"\"}";
            }
        }

        @JavascriptInterface
        public String listPaired() {
            JSONArray arr = new JSONArray();
            try {
                if (!hasBtConnectPermission()) {
                    if (Build.VERSION.SDK_INT >= 31) {
                        runOnUiThread(() -> {
                            try {
                                requestPermissions(new String[]{
                                    Manifest.permission.BLUETOOTH_CONNECT,
                                    Manifest.permission.BLUETOOTH_SCAN
                                }, 101);
                            } catch (Throwable ignored) {}
                        });
                    }
                    return "[]";
                }
                BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
                if (adapter != null && adapter.isEnabled()) {
                    Set<BluetoothDevice> bonded = adapter.getBondedDevices();
                    if (bonded != null) {
                        for (BluetoothDevice d : bonded) {
                            JSONObject item = new JSONObject();
                            String name = null;
                            try { name = d.getName(); } catch (Throwable ignored) {}
                            item.put("name", (name != null && !name.isEmpty()) ? name : d.getAddress());
                            item.put("mac", d.getAddress());
                            arr.put(item);
                        }
                    }
                }
            } catch (Throwable ignored) {}
            return arr.toString();
        }

        @JavascriptInterface
        public void connect(final String mac) {
            new Thread(() -> {
                closeBt();
                try {
                    BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
                    if (adapter == null || !adapter.isEnabled()) {
                        notifyJsBtStatus("Turn on Bluetooth first");
                        return;
                    }
                    BluetoothDevice dev = adapter.getRemoteDevice(mac);
                    BluetoothSocket sock;
                    try {
                        sock = dev.createRfcommSocketToServiceRecord(SPP_UUID);
                        sock.connect();
                    } catch (Exception firstErr) {
                        sock = dev.createInsecureRfcommSocketToServiceRecord(SPP_UUID);
                        sock.connect();
                    }
                    btSocket = sock;
                    btOut = sock.getOutputStream();
                    btConnected = true;
                    btName = dev.getName() != null ? dev.getName() : mac;
                    btMac = mac;
                    lastBtFb = "";
                    notifyJsBtStatus("");
                    // Background reader thread for J:FB RLE framebuffer frames & replies over SPP
                    final BluetoothSocket readerSock = sock;
                    new Thread(() -> {
                        try {
                            BufferedReader br = new BufferedReader(
                                new InputStreamReader(readerSock.getInputStream(), StandardCharsets.UTF_8)
                            );
                            String line;
                            while (btConnected && (line = br.readLine()) != null) {
                                if (line.startsWith("J:FB64 ")) {
                                    lastBtFb = "B64:" + line.substring(7).trim();
                                } else if (line.startsWith("J:FB ")) {
                                    lastBtFb = "RLE:" + line.substring(5).trim();
                                }
                            }
                        } catch (Throwable ignored) {}
                    }).start();
                } catch (Exception e) {
                    closeBt();
                    notifyJsBtStatus("BT connect failed: " + e.getMessage());
                }
            }).start();
        }

        @JavascriptInterface
        public void disconnect() {
            closeBt();
            notifyJsBtStatus("");
        }

        @JavascriptInterface
        public boolean send(final String cmd) {
            if (!btConnected || btOut == null || cmd == null) return false;
            try {
                String line = cmd.endsWith("\n") ? cmd : (cmd + "\n");
                synchronized (MainActivity.this) {
                    btOut.write(line.getBytes(StandardCharsets.UTF_8));
                    btOut.flush();
                }
                return true;
            } catch (Exception e) {
                closeBt();
                notifyJsBtStatus("BT link lost");
                return false;
            }
        }

        @JavascriptInterface
        public String getLastFb() {
            return lastBtFb != null ? lastBtFb : "";
        }
    }

    public class PhoneBridge {
        @JavascriptInterface
        public String getPhoneInfo() {
            try {
                IntentFilter ifilter = new IntentFilter(Intent.ACTION_BATTERY_CHANGED);
                Intent bs = registerReceiver(null, ifilter);
                int level = bs != null ? bs.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) : -1;
                int scale = bs != null ? bs.getIntExtra(BatteryManager.EXTRA_SCALE, 100) : 100;
                int pct = (level >= 0 && scale > 0) ? (level * 100 / scale) : -1;
                AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
                int vol = am != null ? (am.getStreamVolume(AudioManager.STREAM_MUSIC) * 100 / Math.max(1, am.getStreamMaxVolume(AudioManager.STREAM_MUSIC))) : -1;
                JSONObject o = new JSONObject();
                o.put("model", Build.MODEL);
                o.put("android", Build.VERSION.RELEASE);
                o.put("batteryPct", pct);
                o.put("volumePct", vol);
                return o.toString();
            } catch (Exception e) {
                return "{\"error\":\"" + e.getMessage() + "\"}";
            }
        }

        @JavascriptInterface
        public String openUrl(final String url) {
            try {
                String target = url.startsWith("http://") || url.startsWith("https://") ? url : ("https://" + url);
                Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(target));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
                return "Opened " + target;
            } catch (Exception e) {
                return "Failed: " + e.getMessage();
            }
        }

        @JavascriptInterface
        public String openApp(final String query) {
            try {
                String q = query == null ? "" : query.toLowerCase().trim();
                PackageManager pm = getPackageManager();
                Intent direct = pm.getLaunchIntentForPackage(q);
                if (direct != null) {
                    direct.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(direct);
                    return "Launched " + q;
                }
                for (ApplicationInfo ai : pm.getInstalledApplications(0)) {
                    String label = pm.getApplicationLabel(ai).toString().toLowerCase();
                    if (label.contains(q) || ai.packageName.toLowerCase().contains(q)) {
                        Intent launch = pm.getLaunchIntentForPackage(ai.packageName);
                        if (launch != null) {
                            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(launch);
                            return "Launched " + pm.getApplicationLabel(ai);
                        }
                    }
                }
                return "App not found: " + query;
            } catch (Exception e) {
                return "Failed: " + e.getMessage();
            }
        }

        @JavascriptInterface
        public String setVolume(final int pct) {
            try {
                AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
                int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
                int clamped = Math.max(0, Math.min(100, pct));
                int val = Math.round((clamped / 100.0f) * max);
                am.setStreamVolume(AudioManager.STREAM_MUSIC, val, AudioManager.FLAG_SHOW_UI);
                return "Volume set to " + clamped + "%";
            } catch (Exception e) {
                return "Failed: " + e.getMessage();
            }
        }

        @JavascriptInterface
        public String mediaToggle() {
            try {
                AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
                am.dispatchMediaKeyEvent(new KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE));
                am.dispatchMediaKeyEvent(new KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE));
                return "Toggled phone media playback";
            } catch (Exception e) {
                return "Failed: " + e.getMessage();
            }
        }

        @JavascriptInterface
        public String setFlashlight(final boolean on) {
            try {
                CameraManager cm = (CameraManager) getSystemService(Context.CAMERA_SERVICE);
                String[] ids = cm.getCameraIdList();
                if (ids.length > 0) {
                    cm.setTorchMode(ids[0], on);
                    return on ? "Flashlight ON" : "Flashlight OFF";
                }
                return "No camera flash found";
            } catch (Exception e) {
                return "Failed: " + e.getMessage();
            }
        }

        @JavascriptInterface
        public String vibrate(final int ms) {
            try {
                Vibrator v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
                if (v != null) {
                    int dur = Math.max(20, Math.min(1000, ms));
                    if (Build.VERSION.SDK_INT >= 26) {
                        v.vibrate(VibrationEffect.createOneShot(dur, VibrationEffect.DEFAULT_AMPLITUDE));
                    } else {
                        v.vibrate(dur);
                    }
                }
                return "Vibrated";
            } catch (Exception e) {
                return "Failed: " + e.getMessage();
            }
        }
    }

    @Override
    protected void onDestroy() {
        closeBt();
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
