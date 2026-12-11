#!/usr/bin/env node
/**
 * JARVIS // ESP32 MCP Server (Zero-Dependency ESM, Node 18+)
 *
 * Exposes ESP32 OLED eyes, on-device Gemini AI, and Jarvis Studio PC/HID/TTS/BT
 * functions over the Model Context Protocol (MCP) JSON-RPC 2.0.
 *
 * Transports:
 *   - stdio (default):  jarvis-esp32-mcp
 *   - HTTP  (--http):   jarvis-esp32-mcp --http 4343
 *
 * Env vars:
 *   ESP32_URL   (default: http://192.168.0.205)
 *   STUDIO_URL  (default: http://127.0.0.1:4242)
 */

import http from 'node:http';
import readline from 'node:readline';

const ESP32_URL = (process.env.ESP32_URL || 'http://192.168.0.205').replace(/\/+$/, '');
const STUDIO_URL = (process.env.STUDIO_URL || 'http://127.0.0.1:4242').replace(/\/+$/, '');

const SERVER_INFO = {
  name: 'jarvis-esp32-mcp',
  version: '1.0.0',
};

const SUPPORTED_PROTOCOLS = ['2025-03-26', '2024-11-05'];

// ---------- HTTP Helpers ----------

async function fetchJson(url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });
    const text = await res.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${url}: ${typeof data === 'object' ? JSON.stringify(data) : text}`);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

async function esp32Cmd(line) {
  try {
    return await fetchJson(
      `${ESP32_URL}/api/cmd`,
      { method: 'POST', body: JSON.stringify({ line }) },
      4000
    );
  } catch {
    return await fetchJson(
      `${STUDIO_URL}/api/esp32/cmd`,
      { method: 'POST', body: JSON.stringify({ line }) },
      4000
    );
  }
}

async function esp32Status() {
  try {
    const data = await fetchJson(`${ESP32_URL}/api/status`, {}, 3500);
    return { transport: 'wifi', url: ESP32_URL, ...data };
  } catch {
    const data = await fetchJson(`${STUDIO_URL}/api/esp32/status`, {}, 3500);
    return { transport: 'studio-bridge', url: STUDIO_URL, ...data };
  }
}

// ---------- Tool Definitions ----------

const TOOLS = [
  {
    name: 'esp32_status',
    description: 'Get live status and telemetry from the ESP32 (OLED connection, eye state, Wi-Fi IP, RSSI, free heap, uptime, active AI model, button events).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'esp32_set_eyes',
    description: 'Set the ESP32 0.96-inch blue OLED eye expression or animation.',
    inputSchema: {
      type: 'object',
      properties: {
        state: {
          type: 'string',
          enum: ['idle', 'happy', 'thinking', 'listening', 'speaking', 'tool', 'concerned', 'curious', 'sleep', 'blink', 'wink', 'auto'],
          description: 'Eye expression or action to display on the OLED.',
        },
      },
      required: ['state'],
      additionalProperties: false,
    },
  },
  {
    name: 'esp32_set_gaze',
    description: 'Move the ESP32 OLED eyes to look at a specific 2D offset, or reset to automatic gaze.',
    inputSchema: {
      type: 'object',
      properties: {
        dx: { type: 'number', minimum: -12, maximum: 12, description: 'Horizontal gaze offset (-12 left to +12 right).' },
        dy: { type: 'number', minimum: -8, maximum: 8, description: 'Vertical gaze offset (-8 up to +8 down).' },
        auto: { type: 'boolean', description: 'If true, release manual gaze override and return to autonomous eye movement.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'esp32_send_cmd',
    description: 'Send a raw J: protocol command to the ESP32 (e.g. "J:STATE happy", "J:BLINK", "J:WINK", "J:GAZE 8 -2", "J:AUTO").',
    inputSchema: {
      type: 'object',
      properties: {
        line: { type: 'string', description: 'Raw J: command string.' },
      },
      required: ['line'],
      additionalProperties: false,
    },
  },
  {
    name: 'esp32_ai_chat',
    description: 'Send a prompt to the ESP32 on-device Gemini AI agent (runs directly on the ESP32 and can call hardware tools like set_eyes, get_health, gpio_write, gpio_read).',
    inputSchema: {
      type: 'object',
      properties: {
        message: { type: 'string', description: 'Message or instruction for the on-device ESP32 AI agent.' },
      },
      required: ['message'],
      additionalProperties: false,
    },
  },
  {
    name: 'esp32_ai_clear',
    description: 'Clear the ESP32 on-device AI conversation history.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'esp32_ai_config',
    description: 'Update the ESP32 on-device AI configuration (persisted in ESP32 NVS).',
    inputSchema: {
      type: 'object',
      properties: {
        model: { type: 'string', description: 'Gemini model name (e.g. "gemini-3.5-flash-lite", "gemini-4-hydrogen").' },
        api_url: { type: 'string', description: 'Optional OpenAI-compatible chat completions URL.' },
        api_key: { type: 'string', description: 'Optional API key.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'esp32_reboot',
    description: 'Reboot the ESP32 board.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'pc_stats',
    description: 'Get local computer CPU, memory, and uptime stats via Jarvis Studio daemon.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'pc_type',
    description: 'Type text on the host computer using the universal virtual keyboard (uinput).',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Text to type.' },
        enter: { type: 'boolean', description: 'Press Enter after typing.' },
      },
      required: ['text'],
      additionalProperties: false,
    },
  },
  {
    name: 'pc_key',
    description: 'Press a keyboard key or shortcut combo on the host computer (e.g. "ctrl+c", "alt+tab", "super", "enter").',
    inputSchema: {
      type: 'object',
      properties: {
        combo: { type: 'string', description: 'Key or shortcut combination.' },
      },
      required: ['combo'],
      additionalProperties: false,
    },
  },
  {
    name: 'pc_mouse_move',
    description: 'Move the host computer mouse cursor relatively by (dx, dy) pixels.',
    inputSchema: {
      type: 'object',
      properties: {
        dx: { type: 'number', description: 'Horizontal delta pixels.' },
        dy: { type: 'number', description: 'Vertical delta pixels.' },
      },
      required: ['dx', 'dy'],
      additionalProperties: false,
    },
  },
  {
    name: 'pc_mouse_click',
    description: 'Click a mouse button on the host computer.',
    inputSchema: {
      type: 'object',
      properties: {
        button: { type: 'string', enum: ['left', 'right', 'middle'], default: 'left' },
        double: { type: 'boolean', default: false },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'pc_mouse_scroll',
    description: 'Scroll the mouse wheel on the host computer (positive = up, negative = down).',
    inputSchema: {
      type: 'object',
      properties: {
        amount: { type: 'number', description: 'Scroll ticks (e.g. 3 or -3).' },
      },
      required: ['amount'],
      additionalProperties: false,
    },
  },
  {
    name: 'bt_devices',
    description: 'List paired/available Bluetooth audio headsets and mics on the host computer.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'bt_connect',
    description: 'Connect a Bluetooth headset/mic on the host computer.',
    inputSchema: {
      type: 'object',
      properties: {
        target: { type: 'string', description: 'Device name or MAC address.' },
        profile: { type: 'string', enum: ['headset', 'a2dp'], default: 'headset' },
      },
      required: ['target'],
      additionalProperties: false,
    },
  },
  {
    name: 'memory_list',
    description: 'List all saved Jarvis long-term memory facts and open commitments backed up on the laptop (~/Jarvis/ESP32-Memory/memory.json).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'memory_add_fact',
    description: 'Save a lasting fact about the user into the replicated Jarvis memory store on the laptop (automatically deduplicated and secret-filtered).',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Short factual sentence to remember (under 240 chars, no secrets).' },
        replaces: { type: 'string', description: 'Optional existing fact id (e.g. "fc5cb33") to replace.' },
      },
      required: ['text'],
      additionalProperties: false,
    },
  },
  {
    name: 'memory_forget_fact',
    description: 'Delete a saved fact from Jarvis memory by its id.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Fact id to remove.' },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'memory_add_commitment',
    description: 'Save a commitment or reminder into Jarvis memory on the laptop.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Commitment or reminder text.' },
        due: { type: 'string', description: 'Optional due time (e.g. "in 2h", "2026-12-12", or ISO timestamp).' },
        kind: { type: 'string', enum: ['commitment', 'reminder'], default: 'commitment' },
        repeat: { type: 'string', description: 'Optional repeat rule (e.g. "daily", "weekdays", "weekly").' },
      },
      required: ['text'],
      additionalProperties: false,
    },
  },
  {
    name: 'memory_backup',
    description: 'Create a timestamped JSON backup snapshot of Jarvis memory on the laptop (~/Jarvis/ESP32-Memory/backups/).',
    inputSchema: {
      type: 'object',
      properties: {
        label: { type: 'string', description: 'Optional short label for the backup file (default: "manual").' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'memory_sync_jarvis',
    description: 'Sync and back up memory from the main ~/Jarvis/Data/memory.json repo into ~/Jarvis/ESP32-Memory/ (optionally exporting back).',
    inputSchema: {
      type: 'object',
      properties: {
        alsoExportToJarvis: { type: 'boolean', default: false, description: 'If true, also write merged memory back to ~/Jarvis/Data/memory.json.' },
      },
      additionalProperties: false,
    },
  },
];

// ---------- Tool Dispatcher ----------

async function callTool(name, args = {}) {
  switch (name) {
    case 'esp32_status':
      return await esp32Status();

    case 'esp32_set_eyes': {
      const st = String(args.state || 'idle').toLowerCase();
      if (st === 'blink') return await esp32Cmd('J:BLINK');
      if (st === 'wink') return await esp32Cmd('J:WINK');
      if (st === 'auto') return await esp32Cmd('J:AUTO');
      return await esp32Cmd(`J:STATE ${st}`);
    }

    case 'esp32_set_gaze': {
      if (args.auto) return await esp32Cmd('J:AUTO');
      const dx = Math.max(-12, Math.min(12, Math.round(Number(args.dx || 0))));
      const dy = Math.max(-8, Math.min(8, Math.round(Number(args.dy || 0))));
      return await esp32Cmd(`J:GAZE ${dx} ${dy}`);
    }

    case 'esp32_send_cmd':
      return await esp32Cmd(String(args.line || ''));

    case 'esp32_ai_chat':
      return await fetchJson(
        `${ESP32_URL}/api/chat`,
        { method: 'POST', body: JSON.stringify({ message: String(args.message || '') }) },
        45000
      );

    case 'esp32_ai_clear':
      return await fetchJson(`${ESP32_URL}/api/chat/clear`, { method: 'POST' }, 5000);

    case 'esp32_ai_config':
      return await fetchJson(
        `${ESP32_URL}/api/ai/config`,
        { method: 'POST', body: JSON.stringify(args) },
        5000
      );

    case 'esp32_reboot':
      return await fetchJson(`${ESP32_URL}/api/reboot`, { method: 'POST' }, 5000);

    case 'pc_stats':
      return await fetchJson(`${STUDIO_URL}/api/pc/stats`, {}, 5000);

    case 'pc_type':
      return await fetchJson(
        `${STUDIO_URL}/api/pc/hid`,
        { method: 'POST', body: JSON.stringify({ op: 'type', text: String(args.text || ''), enter: Boolean(args.enter) }) },
        5000
      );

    case 'pc_key':
      return await fetchJson(
        `${STUDIO_URL}/api/pc/hid`,
        { method: 'POST', body: JSON.stringify({ op: 'key', combo: String(args.combo || '') }) },
        5000
      );

    case 'pc_mouse_move':
      return await fetchJson(
        `${STUDIO_URL}/api/pc/hid`,
        { method: 'POST', body: JSON.stringify({ op: 'move', dx: Number(args.dx || 0), dy: Number(args.dy || 0) }) },
        5000
      );

    case 'pc_mouse_click':
      return await fetchJson(
        `${STUDIO_URL}/api/pc/hid`,
        { method: 'POST', body: JSON.stringify({ op: 'click', button: String(args.button || 'left'), double: Boolean(args.double) }) },
        5000
      );

    case 'pc_mouse_scroll':
      return await fetchJson(
        `${STUDIO_URL}/api/pc/hid`,
        { method: 'POST', body: JSON.stringify({ op: 'scroll', amount: Number(args.amount || 0) }) },
        5000
      );

    case 'bt_devices':
      return await fetchJson(`${STUDIO_URL}/api/bt/devices`, {}, 8000);

    case 'bt_connect':
      return await fetchJson(
        `${STUDIO_URL}/api/bt/connect`,
        { method: 'POST', body: JSON.stringify({ target: String(args.target || ''), profile: String(args.profile || 'headset') }) },
        15000
      );

    case 'memory_list':
      return await fetchJson(`${STUDIO_URL}/api/memory`, {}, 5000);

    case 'memory_add_fact':
      return await fetchJson(
        `${STUDIO_URL}/api/memory/facts`,
        { method: 'POST', body: JSON.stringify({ text: String(args.text || ''), replaces: args.replaces || null }) },
        5000
      );

    case 'memory_forget_fact':
      return await fetchJson(
        `${STUDIO_URL}/api/memory/facts/${encodeURIComponent(String(args.id || ''))}`,
        { method: 'DELETE' },
        5000
      );

    case 'memory_add_commitment':
      return await fetchJson(
        `${STUDIO_URL}/api/memory/commitments`,
        { method: 'POST', body: JSON.stringify(args) },
        5000
      );

    case 'memory_backup':
      return await fetchJson(
        `${STUDIO_URL}/api/memory/backup`,
        { method: 'POST', body: JSON.stringify({ label: String(args.label || 'manual') }) },
        5000
      );

    case 'memory_sync_jarvis':
      return await fetchJson(
        `${STUDIO_URL}/api/memory/sync-jarvis`,
        { method: 'POST', body: JSON.stringify({ alsoExportToJarvis: Boolean(args.alsoExportToJarvis) }) },
        5000
      );

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

// ---------- JSON-RPC 2.0 MCP Handler ----------

async function handleRpc(msg) {
  const { id, method, params } = msg || {};

  // Notifications (no id) -> no response
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
    return null;
  }

  try {
    switch (method) {
      case 'initialize': {
        const requested = params?.protocolVersion;
        const protocolVersion = SUPPORTED_PROTOCOLS.includes(requested)
          ? requested
          : SUPPORTED_PROTOCOLS[0];
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion,
            capabilities: {
              tools: { listChanged: false },
              resources: { subscribe: false, listChanged: false },
            },
            serverInfo: SERVER_INFO,
            instructions:
              'Control the ESP32 0.96-inch blue OLED eyes, chat with the on-device Gemini AI agent, and control the local host PC (universal keyboard/mouse HID, stats, Bluetooth headset).',
          },
        };
      }

      case 'ping':
        return { jsonrpc: '2.0', id, result: {} };

      case 'tools/list':
        return { jsonrpc: '2.0', id, result: { tools: TOOLS } };

      case 'tools/call': {
        const toolName = params?.name;
        const toolArgs = params?.arguments || {};
        try {
          const data = await callTool(toolName, toolArgs);
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
              isError: false,
            },
          };
        } catch (err) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: `Error executing ${toolName}: ${err.message}` }],
              isError: true,
            },
          };
        }
      }

      case 'resources/list':
        return {
          jsonrpc: '2.0',
          id,
          result: {
            resources: [
              {
                uri: 'esp32://status',
                name: 'ESP32 Live Status',
                description: 'Real-time ESP32 telemetry, OLED eye state, Wi-Fi IP, heap, and AI model.',
                mimeType: 'application/json',
              },
            ],
          },
        };

      case 'resources/read': {
        const uri = params?.uri;
        if (uri === 'esp32://status') {
          const status = await esp32Status();
          return {
            jsonrpc: '2.0',
            id,
            result: {
              contents: [
                {
                  uri,
                  mimeType: 'application/json',
                  text: JSON.stringify(status, null, 2),
                },
              ],
            },
          };
        }
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: `Unknown resource URI: ${uri}` },
        };
      }

      default:
        if (id === undefined) return null;
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Method not found: ${method}` },
        };
    }
  } catch (err) {
    if (id === undefined) return null;
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32603, message: err.message || 'Internal error' },
    };
  }
}

// ---------- Transport Selection ----------

const httpFlagIdx = process.argv.indexOf('--http');
if (httpFlagIdx !== -1) {
  const port = Number(process.argv[httpFlagIdx + 1]) || 4343;
  const host = process.env.MCP_HOST || '127.0.0.1';

  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept, Mcp-Session-Id');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }

    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, server: SERVER_INFO, esp32Url: ESP32_URL, studioUrl: STUDIO_URL, tools: TOOLS.length }));
    }

    if (req.method === 'POST' && (req.url === '/mcp' || req.url === '/')) {
      let body = '';
      for await (const chunk of req) body += chunk;
      try {
        const parsed = JSON.parse(body);
        if (Array.isArray(parsed)) {
          const out = (await Promise.all(parsed.map(handleRpc))).filter(Boolean);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify(out));
        }
        const resp = await handleRpc(parsed);
        if (resp === null) {
          res.writeHead(202);
          return res.end();
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(resp));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: `Parse error: ${err.message}` } }));
      }
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Use POST /mcp or GET /health' }));
  });

  server.listen(port, host, () => {
    console.error(`[jarvis-esp32-mcp] HTTP MCP server listening on http://${host}:${port}/mcp (ESP32=${ESP32_URL}, STUDIO=${STUDIO_URL})`);
  });
} else {
  // Standard MCP stdio transport
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const msg = JSON.parse(trimmed);
      const resp = await handleRpc(msg);
      if (resp !== null) {
        process.stdout.write(`${JSON.stringify(resp)}\n`);
      }
    } catch (err) {
      process.stdout.write(
        `${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: `Parse error: ${err.message}` } })}\n`
      );
    }
  });
}
