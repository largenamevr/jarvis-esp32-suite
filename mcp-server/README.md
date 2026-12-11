# JARVIS // ESP32 MCP Server

A zero-dependency **Model Context Protocol (MCP)** server that exposes your ESP32 OLED eyes, on-device Gemini AI agent, and Jarvis Studio PC/HID/Bluetooth functions to **any** MCP-compatible AI or agent (Claude Desktop, Cursor, Gemini CLI, Windsurf, Antigravity, Codex, OpenClaw, or custom HTTP agents).

## Quick Config (stdio — works with almost every AI client)

Add this to your client's `mcpServers` config:

```json
{
  "mcpServers": {
    "jarvis-esp32": {
      "command": "node",
      "args": ["/home/aiden/Downloads/jarvis-esp32-mcp/server.mjs"],
      "env": {
        "ESP32_URL": "http://192.168.0.205",
        "STUDIO_URL": "http://127.0.0.1:4242"
      }
    }
  }
}
```

Or using the installed binary in `~/.local/bin`:

```json
{
  "mcpServers": {
    "jarvis-esp32": {
      "command": "jarvis-esp32-mcp"
    }
  }
}
```

## Optional HTTP Mode (for remote / web / custom agents)

```bash
jarvis-esp32-mcp --http 4343
```
- Endpoint: `POST http://127.0.0.1:4343/mcp`
- Health: `GET http://127.0.0.1:4343/health`
- Set `MCP_HOST=0.0.0.0` to expose on LAN.

## Exposed Tools (16)

| Category | Tool | Description |
|---|---|---|
| **ESP32** | `esp32_status` | Live OLED, eye state, Wi-Fi IP, RSSI, heap, uptime, active model |
| **ESP32** | `esp32_set_eyes` | Set expression (`idle`, `happy`, `thinking`, `listening`, `speaking`, `tool`, `concerned`, `curious`, `sleep`, `blink`, `wink`, `auto`) |
| **ESP32** | `esp32_set_gaze` | Move 2D eye gaze (`dx` `-12..12`, `dy` `-8..8`, or `auto: true`) |
| **ESP32** | `esp32_send_cmd` | Send any raw `J:` command |
| **ESP32 AI** | `esp32_ai_chat` | Chat with the ESP32's on-device Gemini agent (+ hardware tool calls) |
| **ESP32 AI** | `esp32_ai_clear` | Clear ESP32 on-device AI conversation history |
| **ESP32 AI** | `esp32_ai_config` | Update on-device model / API URL / key (saved in NVS) |
| **ESP32** | `esp32_reboot` | Reboot the ESP32 |
| **PC / HID** | `pc_stats` | Host CPU, RAM, uptime |
| **PC / HID** | `pc_type` | Type text via universal uinput virtual keyboard |
| **PC / HID** | `pc_key` | Press key / shortcut combo (`ctrl+c`, `super`, `alt+tab`, etc.) |
| **PC / HID** | `pc_mouse_move` | Relative mouse move `(dx, dy)` |
| **PC / HID** | `pc_mouse_click` | Mouse click (`left`, `right`, `middle`, optional `double`) |
| **PC / HID** | `pc_mouse_scroll` | Mouse wheel scroll |
| **Audio** | `bt_devices` | List Bluetooth headsets/mics |
| **Audio** | `bt_connect` | Connect Bluetooth headset (`headset` or `a2dp`) |

## Exposed Resources
- `esp32://status` — Live JSON telemetry from the ESP32.
