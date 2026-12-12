#include "r1_os.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "esp_system.h"
#include "esp_timer.h"

#include "eyes_config.h"
#include "font5x7.h"

// ---------- Framebuffer drawing primitives (128x64 SSD1306) ----------
static inline void px(uint8_t *fb, int x, int y, bool on)
{
    if (x < 0 || x >= OLED_WIDTH || y < 0 || y >= OLED_HEIGHT) return;
    int idx = x + (y >> 3) * OLED_WIDTH;
    uint8_t mask = (uint8_t)(1U << (y & 7));
    if (on) fb[idx] |= mask;
    else fb[idx] &= (uint8_t)~mask;
}

static void fill_rect(uint8_t *fb, int x, int y, int w, int h, bool on)
{
    for (int yy = y; yy < y + h; yy++) {
        for (int xx = x; xx < x + w; xx++) {
            px(fb, xx, yy, on);
        }
    }
}

static void draw_rect(uint8_t *fb, int x, int y, int w, int h, bool on)
{
    for (int xx = x; xx < x + w; xx++) {
        px(fb, xx, y, on);
        px(fb, xx, y + h - 1, on);
    }
    for (int yy = y; yy < y + h; yy++) {
        px(fb, x, yy, on);
        px(fb, x + w - 1, yy, on);
    }
}

static void fill_round_rect(uint8_t *fb, int x, int y, int w, int h, int r, bool on)
{
    if (w <= 0 || h <= 0) return;
    if (r * 2 > w) r = w / 2;
    if (r * 2 > h) r = h / 2;
    int r2 = r * r;
    for (int yy = y; yy < y + h; yy++) {
        for (int xx = x; xx < x + w; xx++) {
            int dx = 0, dy = 0;
            if (xx < x + r) dx = (x + r) - xx;
            else if (xx >= x + w - r) dx = xx - (x + w - r - 1);
            if (yy < y + r) dy = (y + r) - yy;
            else if (yy >= y + h - r) dy = yy - (y + h - r - 1);
            if (dx * dx + dy * dy <= r2) {
                px(fb, xx, yy, on);
            }
        }
    }
}

static void fill_ellipse(uint8_t *fb, float cx, float cy, float rx, float ry, bool on)
{
    int x0 = (int)floorf(cx - rx - 1.0f);
    int x1 = (int)ceilf(cx + rx + 1.0f);
    int y0 = (int)floorf(cy - ry - 1.0f);
    int y1 = (int)ceilf(cy + ry + 1.0f);
    float inv_rx2 = 1.0f / (rx * rx + 0.001f);
    float inv_ry2 = 1.0f / (ry * ry + 0.001f);
    for (int y = y0; y <= y1; y++) {
        if (y < 16 || y >= OLED_HEIGHT) continue;
        float dy = (float)y - cy;
        float dy2 = dy * dy * inv_ry2;
        if (dy2 > 1.0f) continue;
        for (int x = x0; x <= x1; x++) {
            float dx = (float)x - cx;
            if (dx * dx * inv_rx2 + dy2 <= 1.0f) {
                px(fb, x, y, on);
            }
        }
    }
}

static void fill_ear(uint8_t *fb, float bx, float by, float tx, float ty, float radius, bool on)
{
    float min_x = fminf(bx, tx) - radius - 1.0f;
    float max_x = fmaxf(bx, tx) + radius + 1.0f;
    float min_y = fminf(by, ty) - radius - 1.0f;
    float max_y = fmaxf(by, ty) + radius + 1.0f;
    float vx = tx - bx;
    float vy = ty - by;
    float len2 = vx * vx + vy * vy + 0.001f;
    float r2 = radius * radius;
    for (int y = (int)floorf(min_y); y <= (int)ceilf(max_y); y++) {
        if (y < 16 || y >= OLED_HEIGHT) continue;
        for (int x = (int)floorf(min_x); x <= (int)ceilf(max_x); x++) {
            float wx = (float)x - bx;
            float wy = (float)y - by;
            float t = (wx * vx + wy * vy) / len2;
            if (t < 0.0f) t = 0.0f;
            if (t > 1.0f) t = 1.0f;
            float px_c = bx + vx * t;
            float py_c = by + vy * t;
            float dx = (float)x - px_c;
            float dy = (float)y - py_c;
            if (dx * dx + dy * dy <= r2) {
                px(fb, x, y, on);
            }
        }
    }
}

static void draw_char(uint8_t *fb, int x, int y, char c, bool on)
{
    if (c >= 'a' && c <= 'z') c = (char)(c - 'a' + 'A');
    if (c < 32 || c > 95) c = ' ';
    const uint8_t *glyph = FONT5X7[c - 32];
    for (int col = 0; col < 5; col++) {
        uint8_t bits = glyph[col];
        for (int row = 0; row < 7; row++) {
            if (bits & (1U << row)) {
                px(fb, x + col, y + row, on);
            }
        }
    }
}

static void draw_text(uint8_t *fb, int x, int y, const char *str, bool on)
{
    while (*str && x + 5 <= OLED_WIDTH) {
        draw_char(fb, x, y, *str++, on);
        x += 6;
    }
}

// ---------- R1 OS State ----------
static r1_card_t s_card = R1_CARD_COMPANION;
static r1_buddy_t s_buddy = R1_BUDDY_RABBIT;
static r1_action_cb_t s_action_cb = NULL;
static int64_t s_reply_set_ms = 0;
static int s_backend_cycle = 0;

static char s_last_reply[512] = "PRESS PTT TO TALK TO GEMINI, OPENCLAW, OR HERMES. HOLD D4 TO FLIP CARDS.";

void r1_os_init(r1_action_cb_t action_cb)
{
    s_action_cb = action_cb;
    s_card = R1_CARD_COMPANION;
    s_buddy = R1_BUDDY_RABBIT;
    s_reply_set_ms = esp_timer_get_time() / 1000;
}

void r1_os_set_card(r1_card_t card, int64_t now_ms)
{
    if (card >= R1_CARD_COUNT) card = R1_CARD_COMPANION;
    s_card = card;
    if (card == R1_CARD_VOICE_AI) s_reply_set_ms = now_ms;
}

void r1_os_next_card(int64_t now_ms)
{
    r1_os_set_card((r1_card_t)(((int)s_card + 1) % R1_CARD_COUNT), now_ms);
}

r1_card_t r1_os_get_card(void) { return s_card; }
void r1_os_set_buddy(r1_buddy_t buddy) { s_buddy = buddy; }
r1_buddy_t r1_os_get_buddy(void) { return s_buddy; }

void r1_os_set_reply(const char *text)
{
    if (!text || !text[0]) return;
    size_t j = 0;
    for (size_t i = 0; text[i] && j + 1 < sizeof(s_last_reply); i++) {
        char c = text[i];
        if (c == '\r' || c == '\n' || c == '\t') c = ' ';
        if (c >= 32 && c <= 126) {
            s_last_reply[j++] = c;
        }
    }
    s_last_reply[j] = '\0';
    s_reply_set_ms = esp_timer_get_time() / 1000;
}

bool r1_os_on_button_press(int64_t now_ms)
{
    if (s_card == R1_CARD_AGENTS) {
        // Short press BOOT/D18 on AGENTS HUB cycles: GEMINI -> OPENCLAW -> HERMES -> LOCAL
        static const char *bnames[4] = {"gemini", "openclaw", "hermes", "local"};
        s_backend_cycle = (s_backend_cycle + 1) % 4;
        if (s_action_cb) s_action_cb("backend", bnames[s_backend_cycle]);
        return true; // Consumed locally (don't trigger PTT)
    }
    if (s_card == R1_CARD_SYSTEM) {
        r1_os_set_card(R1_CARD_COMPANION, now_ms);
        return true;
    }
    // On Companion or Voice card, switch to Voice card and let PTT fire!
    r1_os_set_card(R1_CARD_VOICE_AI, now_ms);
    return false;
}

// ---------- Yellow Header Bar (y=0..15) ----------
static void draw_r1_header(uint8_t *fb, const char *title, r1_card_t active_card)
{
    draw_text(fb, 2, 3, title, true);

    // 4-dot Rabbit OS card stack indicator
    int start_x = 128 - (R1_CARD_COUNT * 8) - 1;
    for (int i = 0; i < R1_CARD_COUNT; i++) {
        int cx = start_x + i * 8;
        if (i == (int)active_card) {
            fill_rect(fb, cx, 4, 5, 5, true);
        } else {
            draw_rect(fb, cx + 1, 5, 3, 3, true);
        }
    }

    for (int x = 0; x < OLED_WIDTH; x++) {
        px(fb, x, 13, true);
    }
}

// ---------- Animated R1 Rabbit Buddy (y=16..63) ----------
static void draw_rabbit_buddy(uint8_t *fb, int64_t now_ms, const r1_frame_ctx_t *ctx)
{
    float t = (float)now_ms * 0.001f;
    const char *st = ctx->eye_state ? ctx->eye_state : "idle";

    bool is_happy  = (strcmp(st, "happy") == 0);
    bool is_listen = (strcmp(st, "listening") == 0 || strcmp(st, "alert") == 0);
    bool is_think  = (strcmp(st, "thinking") == 0 || strcmp(st, "curious") == 0);
    bool is_speak  = (strcmp(st, "speaking") == 0);
    bool is_sleep  = (strcmp(st, "sleep") == 0 || strcmp(st, "concerned") == 0);
    bool is_angry  = (strcmp(st, "angry") == 0);
    bool is_tool   = (strcmp(st, "tool") == 0);

    // Gentle breathing + emotional bounce
    float bounce = sinf(t * 2.4f) * 0.9f;
    if (is_happy) bounce = -fabsf(sinf(t * 7.0f)) * 3.5f;
    else if (is_speak) bounce = -fabsf(sinf(t * 10.0f)) * 1.8f;
    else if (is_sleep) bounce = 2.5f + sinf(t * 1.2f) * 0.6f;

    float gx = ctx->gaze_dx * 0.45f;
    float gy = ctx->gaze_dy * 0.35f;
    float cx = 64.0f + gx;
    float cy = 48.0f + bounce + gy;

    // Periodic cute ear twitch
    float ear_twitch = 0.0f;
    int twitch_phase = (int)(now_ms % 4200);
    if (twitch_phase < 160) {
        ear_twitch = sinf((float)twitch_phase * 0.039f) * 4.5f;
    }

    float l_base_x = cx - 9.0f, l_base_y = cy - 10.0f;
    float r_base_x = cx + 9.0f, r_base_y = cy - 10.0f;
    float l_tip_x = l_base_x - 3.5f + gx * 0.35f;
    float l_tip_y = l_base_y - 16.0f;
    float r_tip_x = r_base_x + 3.5f + gx * 0.35f + ear_twitch;
    float r_tip_y = r_base_y - 16.0f + fabsf(ear_twitch) * 0.4f;

    if (is_listen) {
        l_tip_x = l_base_x - 2.0f; l_tip_y = l_base_y - 19.0f;
        r_tip_x = r_base_x + 2.0f; r_tip_y = r_base_y - 19.0f;
    } else if (is_happy) {
        float flap = sinf(t * 14.0f) * 3.5f;
        l_tip_x = l_base_x - 7.0f - flap; l_tip_y = l_base_y - 15.0f;
        r_tip_x = r_base_x + 7.0f + flap; r_tip_y = r_base_y - 15.0f;
    } else if (is_think) {
        l_tip_x = l_base_x - 13.0f; l_tip_y = l_base_y - 9.0f;
        r_tip_x = r_base_x + 2.0f;  r_tip_y = r_base_y - 18.0f;
    } else if (is_sleep) {
        l_tip_x = l_base_x - 15.0f; l_tip_y = l_base_y + 2.0f;
        r_tip_x = r_base_x + 15.0f; r_tip_y = r_base_y + 2.0f;
    } else if (is_angry) {
        l_tip_x = l_base_x - 14.0f; l_tip_y = l_base_y - 6.0f;
        r_tip_x = r_base_x + 14.0f; r_tip_y = r_base_y - 6.0f;
    } else if (is_speak) {
        float bob = sinf(t * 12.0f) * 2.5f;
        l_tip_x = l_base_x - 4.0f - bob; l_tip_y = l_base_y - 16.0f;
        r_tip_x = r_base_x + 4.0f + bob; r_tip_y = r_base_y - 16.0f;
    }

    // Outer ears + dark inner cutouts
    fill_ear(fb, l_base_x, l_base_y, l_tip_x, l_tip_y, 4.4f, true);
    fill_ear(fb, r_base_x, r_base_y, r_tip_x, r_tip_y, 4.4f, true);
    fill_ear(fb, l_base_x + (l_tip_x - l_base_x) * 0.25f, l_base_y + (l_tip_y - l_base_y) * 0.25f,
                 l_base_x + (l_tip_x - l_base_x) * 0.80f, l_base_y + (l_tip_y - l_base_y) * 0.80f, 1.7f, false);
    fill_ear(fb, r_base_x + (r_tip_x - r_base_x) * 0.25f, r_base_y + (r_tip_y - r_base_y) * 0.25f,
                 r_base_x + (r_tip_x - r_base_x) * 0.80f, r_base_y + (r_tip_y - r_base_y) * 0.80f, 1.7f, false);

    // Rounded rabbit head + cute cheeks
    fill_ellipse(fb, cx, cy, 19.5f, 13.5f, true);
    fill_ellipse(fb, cx - 10.0f, cy + 4.0f, 10.5f, 8.5f, true);
    fill_ellipse(fb, cx + 10.0f, cy + 4.0f, 10.5f, 8.5f, true);

    // Face features (dark cutouts inside bright silhouette)
    float fx = cx + gx * 0.55f;
    float fy = cy + gy * 0.45f;
    int el_x = (int)(fx - 7.5f);
    int er_x = (int)(fx + 7.5f);
    int ey   = (int)(fy - 1.0f);

    if (ctx->blinking) {
        if (!ctx->wink_right) fill_rect(fb, el_x - 3, ey, 7, 2, false);
        else fill_ellipse(fb, (float)el_x, (float)ey, 3.0f, 3.6f, false);
        fill_rect(fb, er_x - 3, ey, 7, 2, false);
    } else if (is_happy) {
        for (int dx = -3; dx <= 3; dx++) {
            int arc = (dx * dx) / 3;
            px(fb, el_x + dx, ey - 2 + arc, false);
            px(fb, el_x + dx, ey - 1 + arc, false);
            px(fb, er_x + dx, ey - 2 + arc, false);
            px(fb, er_x + dx, ey - 1 + arc, false);
        }
    } else if (is_listen) {
        fill_ellipse(fb, (float)el_x, (float)ey, 3.6f, 4.4f, false);
        fill_ellipse(fb, (float)er_x, (float)ey, 3.6f, 4.4f, false);
        px(fb, el_x - 1, ey - 2, true);
        px(fb, er_x - 1, ey - 2, true);
    } else if (is_sleep) {
        for (int dx = -3; dx <= 3; dx++) {
            int arc = (dx * dx) / 4;
            px(fb, el_x + dx, ey + 1 - arc, false);
            px(fb, er_x + dx, ey + 1 - arc, false);
        }
    } else if (is_tool) {
        fill_rect(fb, el_x - 3, ey - 1, 7, 2, false);
        fill_rect(fb, er_x - 3, ey - 1, 7, 2, false);
    } else if (is_angry) {
        fill_ellipse(fb, (float)el_x, (float)ey + 1.0f, 3.0f, 2.8f, false);
        fill_ellipse(fb, (float)er_x, (float)ey + 1.0f, 3.0f, 2.8f, false);
        for (int dx = -3; dx <= 3; dx++) {
            px(fb, el_x + dx, ey - 3 + (dx + 3) / 2, true);
            px(fb, el_x + dx, ey - 2 + (dx + 3) / 2, true);
            px(fb, er_x + dx, ey - 3 + (3 - dx) / 2, true);
            px(fb, er_x + dx, ey - 2 + (3 - dx) / 2, true);
        }
    } else {
        fill_ellipse(fb, (float)el_x, (float)ey, 2.9f, 3.7f, false);
        fill_ellipse(fb, (float)er_x, (float)ey, 2.9f, 3.7f, false);
        px(fb, el_x - 1, ey - 1, true);
        px(fb, er_x - 1, ey - 1, true);
    }

    // Cute twitching nose & mouth
    int nx = (int)fx;
    int ny = (int)(fy + 4.0f);
    px(fb, nx - 1, ny, false);
    px(fb, nx,     ny, false);
    px(fb, nx + 1, ny, false);
    px(fb, nx,     ny + 1, false);

    if (is_speak && ((now_ms / 110) & 1)) {
        fill_rect(fb, nx - 2, ny + 3, 5, 2, false);
    } else if (is_happy) {
        px(fb, nx - 2, ny + 2, false);
        px(fb, nx - 1, ny + 3, false);
        px(fb, nx + 1, ny + 3, false);
        px(fb, nx + 2, ny + 2, false);
    }

    // Active agent badge in bottom-left corner
    const char *b = ctx->backend_name ? ctx->backend_name : "gemini";
    char tag[8] = "GEM";
    if (strcmp(b, "openclaw") == 0) strcpy(tag, "CLAW");
    else if (strcmp(b, "hermes") == 0) strcpy(tag, "HERM");
    else if (strcmp(b, "local") == 0) strcpy(tag, "LOC");
    draw_text(fb, 2, 55, tag, true);

    if (ctx->touch_active) {
        draw_text(fb, 102, 55, "PET!", true);
    }
}

// ---------- Card 2: VOICE // AI ----------
static void draw_voice_ai_card(uint8_t *fb, int64_t now_ms, const r1_frame_ctx_t *ctx)
{
    const char *st = ctx->eye_state ? ctx->eye_state : "idle";
    bool active_voice = (strcmp(st, "listening") == 0 || strcmp(st, "speaking") == 0 || strcmp(st, "thinking") == 0);

    if (active_voice) {
        float t = (float)now_ms * 0.008f;
        for (int i = 0; i < 16; i++) {
            float wave = fabsf(sinf(t + i * 0.65f)) * 0.7f + fabsf(cosf(t * 1.4f - i * 0.35f)) * 0.3f;
            int h = 4 + (int)(wave * 24.0f);
            int x = 16 + i * 6;
            int y = 36 - h / 2;
            fill_rect(fb, x, y, 4, h, true);
        }
        const char *label = (strcmp(st, "listening") == 0) ? "LISTENING..." :
                            (strcmp(st, "thinking") == 0)  ? "THINKING..."  : "SPEAKING...";
        draw_text(fb, 28, 54, label, true);
        return;
    }

    // Word-wrap s_last_reply into lines of up to 20 chars + gentle auto-scroll if > 4 lines
    char lines[18][22];
    int n_lines = 0;
    const char *p = s_last_reply;
    while (*p && n_lines < 18) {
        while (*p == ' ') p++;
        if (!*p) break;
        int len = 0;
        int last_space = -1;
        while (p[len] && len < 20) {
            if (p[len] == ' ') last_space = len;
            len++;
        }
        if (p[len] != '\0' && last_space > 4) len = last_space;
        memcpy(lines[n_lines], p, (size_t)len);
        lines[n_lines][len] = '\0';
        n_lines++;
        p += len;
    }

    int scroll = 0;
    if (n_lines > 4) {
        int max_scroll = n_lines - 4;
        int elapsed = (int)((now_ms - s_reply_set_ms) / 2200);
        scroll = elapsed % (max_scroll + 2);
        if (scroll > max_scroll) scroll = 0;
    }

    for (int i = 0; i < 4 && (scroll + i) < n_lines; i++) {
        draw_text(fb, 3, 18 + i * 10, lines[scroll + i], true);
    }

    if (n_lines > 4) {
        int bar_h = 40 * 4 / n_lines;
        if (bar_h < 6) bar_h = 6;
        int bar_y = 18 + (40 - bar_h) * scroll / (n_lines - 4);
        fill_rect(fb, 125, bar_y, 2, bar_h, true);
    }
    draw_text(fb, 2, 57, "PTT:TALK  HOLD D4:->", true);
}

// ---------- Card 3: AGENTS HUB (OpenClaw / Hermes / Gemini / Local) ----------
static void draw_agents_card(uint8_t *fb, const r1_frame_ctx_t *ctx)
{
    const char *b = ctx->backend_name ? ctx->backend_name : "gemini";
    static const char *names[4] = {"GEMINI", "OPENCLAW", "HERMES", "LOCAL"};
    static const char *keys[4]  = {"gemini", "openclaw", "hermes", "local"};

    for (int i = 0; i < 4; i++) {
        int y = 17 + i * 10;
        bool active = (strcmp(b, keys[i]) == 0);
        if (active) {
            fill_round_rect(fb, 3, y - 1, 122, 9, 2, true);
            draw_text(fb, 7, y, "*", false);
            draw_text(fb, 16, y, names[i], false);
            draw_text(fb, 84, y, "ACTIVE", false);
        } else {
            draw_text(fb, 16, y, names[i], true);
        }
    }
    draw_text(fb, 2, 57, "BTN:NEXT  HOLD D4:->", true);
}

// ---------- Card 4: SYSTEM TELEMETRY ----------
static void draw_system_card(uint8_t *fb, const r1_frame_ctx_t *ctx)
{
    char line[32];
    snprintf(line, sizeof(line), "IP:%s", ctx->ip_str ? ctx->ip_str : "USB ONLY");
    draw_text(fb, 2, 18, line, true);

    unsigned long heap_kb = (unsigned long)(esp_get_free_heap_size() / 1024);
    if (ctx->rssi_ok) {
        snprintf(line, sizeof(line), "RAM:%luK WIFI:%ddB", heap_kb, ctx->rssi);
    } else {
        snprintf(line, sizeof(line), "RAM:%luK WIFI:--", heap_kb);
    }
    draw_text(fb, 2, 29, line, true);

    unsigned long up = (unsigned long)(esp_timer_get_time() / 1000000);
    snprintf(line, sizeof(line), "AI:%s UP:%lum", ctx->backend_name ? ctx->backend_name : "gem", up / 60);
    draw_text(fb, 2, 40, line, true);

    // Live D4 Touch meter bar
    draw_text(fb, 2, 52, "D4:", true);
    draw_rect(fb, 22, 52, 102, 7, true);
    int pct = 0;
    if (ctx->touch_base > 50.0f && ctx->touch_val < (uint16_t)ctx->touch_base) {
        pct = (int)(((ctx->touch_base - (float)ctx->touch_val) / (ctx->touch_base * 0.45f)) * 98.0f);
        if (pct < 0) pct = 0;
        if (pct > 98) pct = 98;
    }
    if (pct > 0) fill_rect(fb, 24, 54, pct, 3, true);
}

bool r1_os_render(uint8_t *fb, int64_t now_ms, const r1_frame_ctx_t *ctx)
{
    static const char *titles[R1_CARD_COUNT] = {
        "JARVIS R1",
        "VOICE // AI",
        "AGENTS HUB",
        "SYSTEM",
    };

    draw_r1_header(fb, titles[s_card], s_card);

    switch (s_card) {
        case R1_CARD_COMPANION:
            if (s_buddy == R1_BUDDY_RABBIT) {
                draw_rabbit_buddy(fb, now_ms, ctx);
                return true;
            }
            return false;

        case R1_CARD_VOICE_AI:
            draw_voice_ai_card(fb, now_ms, ctx);
            return true;

        case R1_CARD_AGENTS:
            draw_agents_card(fb, ctx);
            return true;

        case R1_CARD_SYSTEM:
            draw_system_card(fb, ctx);
            return true;

        default:
            return true;
    }
}
