#pragma once

#include <stdbool.h>
#include <stdint.h>

typedef enum {
    R1_CARD_COMPANION = 0, // Animated R1 Origami Rabbit Buddy (or Cozmo Eyes)
    R1_CARD_VOICE_AI  = 1, // Walkie-Talkie PTT + Live Waveform + Auto-Scrolling AI Reply
    R1_CARD_DLAM      = 2, // Device Large Action Model (Executable Actions + Live Step HUD)
    R1_CARD_AGENTS    = 3, // Gemini / Antigravity / OpenClaw / Hermes / Local
    R1_CARD_BT        = 4, // Bluetooth Headphones Pairing & Audio Settings
    R1_CARD_SYSTEM    = 5, // Telemetry: IP, RSSI, RAM, Uptime, D4 Touch Meter
    R1_CARD_COUNT     = 6,
} r1_card_t;

typedef enum {
    R1_BUDDY_RABBIT = 0,
    R1_BUDDY_COZMO  = 1,
} r1_buddy_t;

typedef struct {
    const char *eye_state;     // "idle", "listening", "thinking", "speaking", "happy", etc.
    const char *backend_name;  // "gemini", "openclaw", "hermes", "local"
    const char *ip_str;        // Wi-Fi IP or "USB ONLY"
    int rssi;
    bool rssi_ok;
    bool blinking;
    bool wink_right;
    float gaze_dx;             // -14..14
    float gaze_dy;             // -5..5
    uint16_t touch_val;
    float touch_base;
    bool touch_active;
} r1_frame_ctx_t;

typedef void (*r1_action_cb_t)(const char *action, const char *arg);

void r1_os_init(r1_action_cb_t action_cb);
void r1_os_set_card(r1_card_t card, int64_t now_ms);
void r1_os_next_card(int64_t now_ms);
void r1_os_prev_card(int64_t now_ms);
r1_card_t r1_os_get_card(void);
void r1_os_set_buddy(r1_buddy_t buddy);
r1_buddy_t r1_os_get_buddy(void);
void r1_os_set_reply(const char *text);
void r1_os_dlam_next_item(void);
void r1_os_dlam_set_status(const char *status, bool active, int64_t now_ms);
void r1_os_bt_next_item(void);

// Trigger primary action on the current card (e.g. cycle agent backend on AGENTS card)
bool r1_os_on_button_press(int64_t now_ms);

// Render the active R1 card into the 128x64 SSD1306 framebuffer.
// Returns true if the entire screen was drawn, or false if on Companion card in Cozmo Eyes mode
// (yellow R1 header is drawn, caller renders Cozmo eyes in blue zone).
bool r1_os_render(uint8_t *fb, int64_t now_ms, const r1_frame_ctx_t *ctx);
