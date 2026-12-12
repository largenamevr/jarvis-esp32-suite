package com.jarvis.r1mobile;

import android.Manifest;
import android.app.Activity;
import android.app.PendingIntent;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothSocket;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.hardware.camera2.CameraManager;
import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbEndpoint;
import android.hardware.usb.UsbInterface;
import android.hardware.usb.UsbManager;
import android.media.AudioManager;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Bundle;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.util.Base64;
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
import java.util.HashMap;
import java.util.Set;
import java.util.UUID;

public class MainActivity extends Activity {
    private static final UUID SPP_UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
    private static final String ACTION_USB_PERMISSION = "com.jarvis.r1mobile.USB_PERMISSION";
    private WebView webView;
    private BluetoothSocket btSocket;
    private OutputStream btOut;
    private volatile boolean btConnected = false;
    private volatile String btName = "";
    private volatile String btMac = "";
    private volatile String lastBtFb = "";

    // USB OTG Serial (CP210x / CH340 / FTDI / CDC-ACM)
    private UsbDeviceConnection usbConn;
    private UsbInterface usbIntf;
    private UsbEndpoint usbIn;
    private UsbEndpoint usbOut;
    private volatile boolean usbConnected = false;
    private volatile String usbName = "";
    private volatile int usbVid = 0;
    private volatile int usbPid = 0;
    private volatile String lastUsbFb = "";
    private volatile long usbFrameSeq = 0;
    private boolean usbReceiverRegistered = false;

    private final BroadcastReceiver usbReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            String action = intent.getAction();
            if (ACTION_USB_PERMISSION.equals(action)) {
                UsbDevice dev = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE);
                boolean granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false);
                if (granted && dev != null) {
                    new Thread(() -> openUsbSerialDevice(dev)).start();
                } else {
                    notifyJsUsbStatus("USB permission denied");
                }
            } else if (UsbManager.ACTION_USB_DEVICE_DETACHED.equals(action)) {
                closeUsb();
                notifyJsUsbStatus("USB OTG disconnected");
            }
        }
    };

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
        webView.addJavascriptInterface(new UsbBridge(), "JarvisUSB");
        webView.addJavascriptInterface(new PhoneBridge(), "JarvisPhone");
        webView.setWebViewClient(new WebViewClient());
        webView.setWebChromeClient(new WebChromeClient());
        setContentView(webView);

        try {
            IntentFilter uf = new IntentFilter(ACTION_USB_PERMISSION);
            uf.addAction(UsbManager.ACTION_USB_DEVICE_DETACHED);
            if (Build.VERSION.SDK_INT >= 33) {
                registerReceiver(usbReceiver, uf, Context.RECEIVER_NOT_EXPORTED);
            } else {
                registerReceiver(usbReceiver, uf);
            }
            usbReceiverRegistered = true;
        } catch (Throwable ignored) {}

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

    private void closeUsb() {
        if (usbConnected && usbConn != null && usbOut != null) {
            try {
                byte[] stop = "J:STREAM 0\nJ:BAUD 115200\n".getBytes(StandardCharsets.UTF_8);
                usbConn.bulkTransfer(usbOut, stop, stop.length, 120);
            } catch (Throwable ignored) {}
        }
        usbConnected = false;
        usbName = "";
        usbVid = 0;
        usbPid = 0;
        lastUsbFb = "";
        usbFrameSeq = 0;
        try {
            if (usbConn != null && usbIntf != null) usbConn.releaseInterface(usbIntf);
        } catch (Throwable ignored) {}
        try {
            if (usbConn != null) usbConn.close();
        } catch (Throwable ignored) {}
        usbConn = null;
        usbIntf = null;
        usbIn = null;
        usbOut = null;
    }

    private void notifyJsUsbStatus(final String errMsg) {
        runOnUiThread(() -> {
            try {
                JSONObject o = new JSONObject();
                o.put("available", getSystemService(Context.USB_SERVICE) != null);
                o.put("connected", usbConnected);
                o.put("name", usbName != null ? usbName : "");
                o.put("vid", usbVid);
                o.put("pid", usbPid);
                if (errMsg != null && !errMsg.isEmpty()) o.put("error", errMsg);
                String js = "window.__onJarvisUsbStatus && window.__onJarvisUsbStatus(" + o.toString() + ");";
                webView.evaluateJavascript(js, null);
            } catch (Throwable ignored) {}
        });
    }

    private String usbChipLabel(int vid) {
        if (vid == 0x10C4) return "CP210x";
        if (vid == 0x1A86) return "CH340";
        if (vid == 0x0403) return "FTDI";
        if (vid == 0x303A) return "ESP32-USB";
        return "USB-UART";
    }

    private void configureUsbSerialBaud(UsbDeviceConnection conn, int vid, int intfIdx, int baudRate) {
        byte b0 = (byte) (baudRate & 0xFF);
        byte b1 = (byte) ((baudRate >> 8) & 0xFF);
        byte b2 = (byte) ((baudRate >> 16) & 0xFF);
        byte b3 = (byte) ((baudRate >> 24) & 0xFF);
        if (vid == 0x10C4) {
            // Silicon Labs CP2102 / CP2104 (standard ESP32 DevKit v1)
            conn.controlTransfer(0x41, 0x00, 0x0001, intfIdx, null, 0, 500); // IFC_ENABLE = 1
            byte[] baud = new byte[] { b0, b1, b2, b3 };
            conn.controlTransfer(0x41, 0x1E, 0x0000, intfIdx, baud, 4, 500); // SET_BAUDRATE
            conn.controlTransfer(0x41, 0x03, 0x0800, intfIdx, null, 0, 500); // 8N1
            conn.controlTransfer(0x41, 0x07, 0x0300, intfIdx, null, 0, 500); // DTR=0, RTS=0
        } else if (vid == 0x1A86) {
            // WCH CH340 / CH341
            conn.controlTransfer(0x40, 0xA1, 0x0000, 0x0000, null, 0, 500);
            if (baudRate == 921600) {
                conn.controlTransfer(0x40, 0x9A, 0x1312, 0xF303, null, 0, 500);
                conn.controlTransfer(0x40, 0x9A, 0x0F2C, 0x0007, null, 0, 500);
            } else {
                conn.controlTransfer(0x40, 0x9A, 0x1312, 0xCC03, null, 0, 500);
                conn.controlTransfer(0x40, 0x9A, 0x0F2C, 0x0008, null, 0, 500);
            }
            conn.controlTransfer(0x40, 0x9A, 0x2518, 0x00C3, null, 0, 500);
            conn.controlTransfer(0x40, 0xA4, 0x00FF, 0x0000, null, 0, 500);
        } else if (vid == 0x0403) {
            // FTDI FT232R
            conn.controlTransfer(0x40, 0x00, 0x0000, intfIdx, null, 0, 500);
            if (baudRate == 921600) {
                conn.controlTransfer(0x40, 0x03, 0x8003, intfIdx, null, 0, 500);
            } else {
                conn.controlTransfer(0x40, 0x03, 0x001A, intfIdx, null, 0, 500);
            }
            conn.controlTransfer(0x40, 0x04, 0x0008, intfIdx, null, 0, 500);
        } else {
            // Standard USB CDC-ACM (ESP32-S3 / C3 native USB, etc.)
            byte[] lineCoding = new byte[] { b0, b1, b2, b3, 0x00, 0x00, 0x08 };
            conn.controlTransfer(0x21, 0x20, 0x0000, intfIdx, lineCoding, 7, 500);
            conn.controlTransfer(0x21, 0x22, 0x0000, intfIdx, null, 0, 500);
        }
    }

    private void openUsbSerialDevice(UsbDevice dev) {
        closeUsb();
        try {
            UsbManager mgr = (UsbManager) getSystemService(Context.USB_SERVICE);
            if (mgr == null) {
                notifyJsUsbStatus("USB Host not supported on this phone");
                return;
            }
            UsbDeviceConnection conn = mgr.openDevice(dev);
            if (conn == null) {
                notifyJsUsbStatus("Failed to open USB device");
                return;
            }
            UsbInterface dataIntf = null;
            UsbEndpoint epIn = null;
            UsbEndpoint epOut = null;
            int intfIdx = 0;

            for (int i = 0; i < dev.getInterfaceCount(); i++) {
                UsbInterface intf = dev.getInterface(i);
                UsbEndpoint candIn = null;
                UsbEndpoint candOut = null;
                for (int e = 0; e < intf.getEndpointCount(); e++) {
                    UsbEndpoint ep = intf.getEndpoint(e);
                    if (ep.getType() == UsbConstants.USB_ENDPOINT_XFER_BULK) {
                        if (ep.getDirection() == UsbConstants.USB_DIR_IN) candIn = ep;
                        else candOut = ep;
                    }
                }
                if (candIn != null && candOut != null) {
                    dataIntf = intf;
                    epIn = candIn;
                    epOut = candOut;
                    intfIdx = intf.getId();
                    break;
                }
            }

            if (dataIntf == null || epIn == null || epOut == null) {
                conn.close();
                notifyJsUsbStatus("No USB UART bulk endpoints found");
                return;
            }

            // Claim CDC control interface 0 too if separate
            if (dev.getInterfaceCount() > 1 && dataIntf.getId() != 0) {
                try { conn.claimInterface(dev.getInterface(0), true); } catch (Throwable ignored) {}
            }
            if (!conn.claimInterface(dataIntf, true)) {
                conn.close();
                notifyJsUsbStatus("Failed to claim USB UART interface");
                return;
            }

            // Negotiate 921600 baud (8x faster -> 60 FPS raw binary OLED mirror!)
            configureUsbSerialBaud(conn, dev.getVendorId(), intfIdx, 115200);
            try {
                byte[] upgrade = "J:BAUD 921600\n".getBytes(StandardCharsets.UTF_8);
                conn.bulkTransfer(epOut, upgrade, upgrade.length, 200);
                Thread.sleep(45);
            } catch (Throwable ignored) {}
            configureUsbSerialBaud(conn, dev.getVendorId(), intfIdx, 921600);

            usbConn = conn;
            usbIntf = dataIntf;
            usbIn = epIn;
            usbOut = epOut;
            usbVid = dev.getVendorId();
            usbPid = dev.getProductId();
            String prod = null;
            try { prod = dev.getProductName(); } catch (Throwable ignored) {}
            usbName = (prod != null && !prod.isEmpty()) ? prod : (usbChipLabel(usbVid) + " OTG");
            usbConnected = true;
            lastUsbFb = "";
            usbFrameSeq = 0;
            notifyJsUsbStatus("");

            // High-speed 921600-baud USB bulk-IN reader thread for 60 FPS binary frames (0xAA 0x55 0xF0 0x0F + 1024B)
            final UsbDeviceConnection rConn = conn;
            final UsbEndpoint rIn = epIn;
            new Thread(() -> {
                byte[] buf = new byte[2048];
                byte[] binFrame = new byte[1024];
                final byte[] MAGIC = new byte[] { (byte) 0xAA, (byte) 0x55, (byte) 0xF0, (byte) 0x0F };
                int syncIdx = 0;
                boolean inBin = false;
                int binPos = 0;
                StringBuilder sb = new StringBuilder(1600);
                while (usbConnected) {
                    int n = rConn.bulkTransfer(rIn, buf, buf.length, 40);
                    if (n > 0) {
                        for (int i = 0; i < n; i++) {
                            byte b = buf[i];
                            if (inBin) {
                                binFrame[binPos++] = b;
                                if (binPos == 1024) {
                                    lastUsbFb = "B64:" + Base64.encodeToString(binFrame, Base64.NO_WRAP);
                                    usbFrameSeq++;
                                    inBin = false;
                                    syncIdx = 0;
                                    binPos = 0;
                                }
                                continue;
                            }
                            if (b == MAGIC[syncIdx]) {
                                syncIdx++;
                                if (syncIdx == 4) {
                                    inBin = true;
                                    binPos = 0;
                                    sb.setLength(0);
                                }
                                continue;
                            } else {
                                syncIdx = (b == MAGIC[0]) ? 1 : 0;
                            }
                            char c = (char) (b & 0xFF);
                            if (c == '\n' || c == '\r') {
                                if (sb.length() > 0) {
                                    String line = sb.toString();
                                    sb.setLength(0);
                                    if (line.startsWith("J:FB64 ")) {
                                        lastUsbFb = "B64:" + line.substring(7).trim();
                                        usbFrameSeq++;
                                    } else if (line.startsWith("J:FB ")) {
                                        lastUsbFb = "RLE:" + line.substring(5).trim();
                                        usbFrameSeq++;
                                    }
                                }
                            } else if (sb.length() < 1600) {
                                sb.append(c);
                            } else {
                                sb.setLength(0);
                            }
                        }
                    }
                }
            }).start();
        } catch (Throwable e) {
            closeUsb();
            notifyJsUsbStatus("USB connect failed: " + e.getMessage());
        }
    }

    public class UsbBridge {
        @JavascriptInterface
        public String status() {
            try {
                JSONObject o = new JSONObject();
                o.put("available", getSystemService(Context.USB_SERVICE) != null);
                o.put("connected", usbConnected);
                o.put("name", usbName != null ? usbName : "");
                o.put("vid", usbVid);
                o.put("pid", usbPid);
                return o.toString();
            } catch (Throwable e) {
                return "{\"available\":false,\"connected\":false,\"name\":\"\"}";
            }
        }

        @JavascriptInterface
        public String listDevices() {
            JSONArray arr = new JSONArray();
            try {
                UsbManager mgr = (UsbManager) getSystemService(Context.USB_SERVICE);
                if (mgr != null) {
                    HashMap<String, UsbDevice> map = mgr.getDeviceList();
                    if (map != null) {
                        for (UsbDevice d : map.values()) {
                            JSONObject item = new JSONObject();
                            String prod = null;
                            try { prod = d.getProductName(); } catch (Throwable ignored) {}
                            item.put("id", d.getDeviceId());
                            item.put("name", (prod != null && !prod.isEmpty()) ? prod : usbChipLabel(d.getVendorId()));
                            item.put("chip", usbChipLabel(d.getVendorId()));
                            item.put("vid", String.format("%04X", d.getVendorId()));
                            item.put("pid", String.format("%04X", d.getProductId()));
                            arr.put(item);
                        }
                    }
                }
            } catch (Throwable ignored) {}
            return arr.toString();
        }

        @JavascriptInterface
        public void connect(final int deviceId) {
            try {
                UsbManager mgr = (UsbManager) getSystemService(Context.USB_SERVICE);
                if (mgr == null) {
                    notifyJsUsbStatus("USB OTG Host unavailable");
                    return;
                }
                HashMap<String, UsbDevice> map = mgr.getDeviceList();
                UsbDevice target = null;
                if (map != null) {
                    for (UsbDevice d : map.values()) {
                        if (deviceId <= 0 || d.getDeviceId() == deviceId) {
                            target = d;
                            break;
                        }
                    }
                }
                if (target == null) {
                    notifyJsUsbStatus("No USB OTG ESP32 detected");
                    return;
                }
                final UsbDevice chosen = target;
                if (mgr.hasPermission(chosen)) {
                    new Thread(() -> openUsbSerialDevice(chosen)).start();
                } else {
                    int flags = Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0;
                    Intent piIntent = new Intent(ACTION_USB_PERMISSION);
                    piIntent.setPackage(getPackageName());
                    PendingIntent pi = PendingIntent.getBroadcast(MainActivity.this, 0, piIntent, flags);
                    mgr.requestPermission(chosen, pi);
                }
            } catch (Throwable e) {
                notifyJsUsbStatus("USB error: " + e.getMessage());
            }
        }

        @JavascriptInterface
        public void disconnect() {
            closeUsb();
            notifyJsUsbStatus("");
        }

        @JavascriptInterface
        public boolean send(final String cmd) {
            if (!usbConnected || usbConn == null || usbOut == null || cmd == null) return false;
            try {
                String line = cmd.endsWith("\n") ? cmd : (cmd + "\n");
                byte[] bytes = line.getBytes(StandardCharsets.UTF_8);
                synchronized (MainActivity.this) {
                    int sent = usbConn.bulkTransfer(usbOut, bytes, bytes.length, 500);
                    return sent >= 0;
                }
            } catch (Throwable e) {
                closeUsb();
                notifyJsUsbStatus("USB OTG link lost");
                return false;
            }
        }

        @JavascriptInterface
        public String getLastFb() {
            return lastUsbFb != null ? lastUsbFb : "";
        }

        @JavascriptInterface
        public long getFrameSeq() {
            return usbFrameSeq;
        }

        @JavascriptInterface
        public void setStream(final boolean on) {
            send(on ? "J:STREAM 1" : "J:STREAM 0");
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
        closeUsb();
        if (usbReceiverRegistered) {
            try { unregisterReceiver(usbReceiver); } catch (Throwable ignored) {}
            usbReceiverRegistered = false;
        }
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
