# JARVIS // ESP32 Suite

Complete firmware, desktop studio, ChromeOS single-file web app, Android app, and MCP server for an **ESP32-WROOM-32** AI companion with **0.96" blue Anki Cozmo OLED eyes**, on-device Gemini AI, local offline `llama.cpp` + `whisper.cpp` support, replicated Jarvis memory with laptop backups, and a sandboxed `unkernel` WASM Linux VM viewer.

## Repository Layout

| Folder | Description |
|---|---|
| `firmware/esp32-oled-eyes/` | **ESP-IDF v5.4** firmware for classic ESP32-WROOM-32 (4 MB flash, no PSRAM) + 0.96" 128×64 SSD1306 OLED (`D21=SDA`, `D22=SCL`, `3V3`, `GND`). Features blue-zone Anki Cozmo eyes, Jarvis-Orb Web UI, on-device Gemini AI, Wi-Fi + USB Serial memory bridge, offline `llama.cpp` fallback, and BOOT/D18 button (short press = voice ask, hold ≥ 0.6s = OLED Stats HUD). |
| `desktop-studio/` | **Cross-platform Electron + React + Node.js Studio** (Linux, macOS, Windows). Includes 60 FPS zero-latency Cozmo eye mirror, local offline AI (`llama.cpp`), local offline STT (`whisper.cpp`), Fish Audio + local offline TTS fallback, mic volume/gain adjuster, replicated Jarvis memory & timestamped backups (`~/Jarvis/ESP32-Memory/`), offline `/orb` broadcast + hotspot mode, universal HID, Bluetooth headset routing, and embedded `unkernel` WASM VM viewer. |
| `chromeos/` | **Standalone single-file ChromeOS HTML edition** (`jarvis-studio-chromeos.html`). Zero server, zero install, cloud AI + ESP32 on-device AI only (local AI removed), ChromeOS Web Serial USB + Wi-Fi, 60 FPS Cozmo eyes, mic gain, Web Speech STT, Fish/browser TTS, local memory export/import, and `unkernel` WASM VM loader. |
| `android-app/` | Native Android app (`MainActivity.java` + `build.sh`) supporting Wi-Fi HTTP + USB OTG CP2102 Serial, 3-way assistant mode (`ESP32 AI` / `Phone Gemini` / `Phone API`), and one-tap Jarvis-Orb Web UI. |
| `mcp-server/` | Zero-dependency **Model Context Protocol (MCP)** server (`server.mjs`, stdio & HTTP) exposing 22 tools for ESP32 eyes, on-device AI, PC HID, Bluetooth, and Jarvis Memory to any MCP-compatible AI or agent. |
| `web-flasher/` | **ESP Web Tools** browser flasher (`index.html` + `manifest.json` + clean public `.bin` images). Flash your ESP32 directly from Chrome, Edge, or ChromeOS over USB Web Serial — zero install. Live at https://largenamevr.github.io/jarvis-esp32-suite/web-flasher/ |

## Quick Setup

> **Note:** All personal API keys and Wi-Fi credentials have been replaced with placeholders (`YOUR_WIFI_SSID`, `YOUR_WIFI_PASSWORD`, `YOUR_GEMINI_API_KEY`). Fill in your own values before building/running.

### 1. ESP32 Firmware
Edit `firmware/esp32-oled-eyes/main/eyes_config.h` with your Wi-Fi SSID, password, and Gemini API key, then build & flash with ESP-IDF v5.4:
```bash
cd firmware/esp32-oled-eyes
idf.py -D IDF_TARGET=esp32 build flash
```

### 2. Desktop Studio (Linux / macOS / Windows)
```bash
cd desktop-studio
npm install
npm run build
npm run electron
```

### 3. ChromeOS Edition
Open `chromeos/jarvis-studio-chromeos.html` directly in Chrome on ChromeOS and enter your Gemini API key in **Settings**.

### 4. MCP Server
```json
{
  "mcpServers": {
    "jarvis-esp32": {
      "command": "node",
      "args": ["/path/to/mcp-server/server.mjs"]
    }
  }
}
```
