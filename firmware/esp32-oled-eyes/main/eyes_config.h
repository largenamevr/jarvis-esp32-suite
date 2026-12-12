#pragma once

// ============================================================
// ESP32 0.91" OLED Eyes Configuration
// ============================================================

// I2C Wiring (3V3 -> VCC, GND -> GND, D21 -> SDA, D22 -> SCL)
#define OLED_I2C_PORT           I2C_NUM_0
#define OLED_SDA_GPIO           21
#define OLED_SCL_GPIO           22
#define OLED_I2C_FREQ_HZ        800000

// Display geometry (0.96" SSD1306 128x64)
#define OLED_WIDTH              128
#define OLED_HEIGHT             64
#define OLED_CONTRAST           0xFF    // Max brightness (0x00..0xFF)
#define OLED_FLIP_180           0       // Set to 1 to rotate display 180 degrees
#define OLED_INVERT_DISPLAY     0       // Set to 1 to invert lit/unlit pixels

// Eye shape: 0 = Cozmo rounded squircle (using EYE_CORNER_RADIUS), 1 = full circle
#define EYE_SHAPE_ROUND         0

// Eye color configuration (solid all-the-way blue)
// On a 0.96" dual-color SSD1306 (rows 0..15 yellow, rows 16..63 blue),
// OLED_BLUE_ZONE_ONLY=1 keeps the eyes strictly in rows 16..63 so they stay 100% blue.
#define EYE_COLOR_NAME          "blue"
#define EYE_COLOR_HEX           0x0000FF
#define EYE_COLOR_RGB565        0x001F
#define EYE_FILLED              1       // 1 = solid filled eye, 0 = outline
#define OLED_BLUE_ZONE_ONLY     1       // 1 = keep eyes strictly in rows 16..63 (blue band)
#define OLED_BLUE_ZONE_TOP_Y    16

// Eye base geometry (Anki Cozmo style, centered in the 48px blue zone y=16..63)
#define EYE_LEFT_X              43.0f
#define EYE_RIGHT_X             85.0f
#if OLED_BLUE_ZONE_ONLY
#define EYE_CENTER_Y            40.0f
#define EYE_BASE_WIDTH          34.0f
#define EYE_BASE_HEIGHT         30.0f
#else
#define EYE_CENTER_Y            32.0f
#define EYE_BASE_WIDTH          38.0f
#define EYE_BASE_HEIGHT         34.0f
#endif

#if EYE_SHAPE_ROUND
#define EYE_CORNER_RADIUS       (EYE_BASE_HEIGHT * 0.5f)
#else
#define EYE_CORNER_RADIUS       8.0f
#endif

// Animation timing (~60 FPS buttery smooth)
#define EYE_FRAME_DELAY_MS      16      // ~60 FPS with vTaskDelayUntil
#define EYE_LERP_SPEED          0.18f
#define EYE_BLINK_SPEED         0.45f
#define EYE_BLINK_DURATION_MS   120

// Jarvis USB-Serial bridge (newline-delimited commands prefixed with "J:")
// Commands: J:PING, J:STATE <idle|listening|thinking|speaking|tool|happy|concerned|alert|sleep>,
//           J:GAZE <dx> <dy>, J:BLINK, J:WINK, J:AUTO
#define JARVIS_SERIAL_ENABLE    1
#define JARVIS_UART_PORT        UART_NUM_0
#define JARVIS_UART_BAUD        115200
#define JARVIS_STATE_TIMEOUT_MS 20000   // Return to autonomous idle if host goes quiet

// Push button on D18 (GPIO 18 -> button -> GND, uses internal pull-up)
// Emits "J:BTN down", "J:BTN press" (short press), "J:BTN hold" (long press), "J:BTN up"
#define BUTTON_ENABLE           1
#define BUTTON_GPIO             18
#define BUTTON_ACTIVE_LOW       1       // 1 = wired to GND with pull-up, 0 = wired to 3V3 with pull-down
#define BUTTON_DEBOUNCE_MS      40
#define BUTTON_LONG_PRESS_MS    600

// Two Navigation Buttons for R1 Card Stack (wired to GND with internal pull-up)
// Left: D27 (GPIO 27) = Previous Card | Right: D32 (GPIO 32) = Next Card
#define NAV_BUTTONS_ENABLE      1
#define NAV_LEFT_GPIO           27
#define NAV_RIGHT_GPIO          32
#define NAV_DEBOUNCE_MS         15
#define NAV_HOLD_MS             550

// Capacitive Touch Reaction on D4 (GPIO 4 = TOUCH_PAD_NUM0)
// Tap D4 to pet/poke the R1 Rabbit Buddy; hold D4 (0.65s) to flip R1 OS cards!
#define TOUCH_ENABLE            1
#define TOUCH_PAD_CHANNEL       TOUCH_PAD_NUM0
#define TOUCH_TRIGGER_RATIO     0.82f   // Trigger when capacitance drops reading below 82% of baseline
#define TOUCH_RELEASE_RATIO     0.90f   // Release hysteresis above 90% of baseline
#define TOUCH_DEBOUNCE_MS       45
#define TOUCH_HOLD_MS           650
#define TOUCH_REACTION_MS       3200    // Return smoothly to idle after touch reaction

// Wi-Fi HTTP Bridge & Jarvis-Orb Web UI (works alongside USB Serial)
#define WIFI_BRIDGE_ENABLE      1
#define WIFI_BRIDGE_SSID        "YOUR_WIFI_SSID"
#define WIFI_BRIDGE_PASS        "YOUR_WIFI_PASSWORD"
#define WIFI_BRIDGE_HTTP_PORT   80

// On-device AI Agent (OpenAI-compatible endpoint: Gemini, OpenClaw, Hermes, or Local llama.cpp)
#define AI_AGENT_ENABLE         1
#define AI_DEFAULT_BACKEND      "gemini"
#define AI_DEFAULT_API_URL      "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"
#define AI_DEFAULT_MODEL        "gemini-3.5-flash-lite"
#define AI_DEFAULT_API_KEY      "YOUR_GEMINI_API_KEY"
#define AI_ANTIGRAVITY_URL      "http://192.168.0.108:4242/v1/chat/completions"
#define AI_ANTIGRAVITY_MODEL    "antigravity"
#define AI_OPENCLAW_URL         "http://192.168.0.108:18789/v1/chat/completions"
#define AI_OPENCLAW_MODEL       "openclaw:main"
#define AI_HERMES_URL           "http://192.168.0.108:8642/v1/chat/completions"
#define AI_HERMES_MODEL         "hermes-agent"
#define AI_LOCAL_URL            "http://192.168.0.108:8085/v1/chat/completions"
#define AI_LOCAL_MODEL          "local-llama"
#define AI_DEFAULT_MEMORY_URL   "http://192.168.0.108:4242"
#define AI_MAX_TOOL_ROUNDS      5
