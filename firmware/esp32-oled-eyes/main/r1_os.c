#include "r1_os.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "esp_system.h"
#include "esp_timer.h"

#include "eyes_config.h"
#include "font5x7.h"
#include "bt_audio.h"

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

static void draw_line(uint8_t *fb, int x0, int y0, int x1, int y1, bool on)
{
    int dx = abs(x1 - x0), sx = x0 < x1 ? 1 : -1;
    int dy = -abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
    int err = dx + dy;
    while (1) {
        if (y0 >= 16 && y0 < OLED_HEIGHT) px(fb, x0, y0, on);
        if (x0 == x1 && y0 == y1) break;
        int e2 = 2 * err;
        if (e2 >= dy) { err += dy; x0 += sx; }
        if (e2 <= dx) { err += dx; y0 += sy; }
    }
}

// Crisp scanline polygon filler (clamped to blue band y=16..63)
static void fill_poly(uint8_t *fb, const float *vx, const float *vy, int n, bool on)
{
    if (n < 3) return;
    float min_y = vy[0], max_y = vy[0];
    for (int i = 1; i < n; i++) {
        if (vy[i] < min_y) min_y = vy[i];
        if (vy[i] > max_y) max_y = vy[i];
    }
    int y0 = (int)floorf(min_y);
    int y1 = (int)ceilf(max_y);
    if (y0 < 16) y0 = 16;
    if (y1 >= OLED_HEIGHT) y1 = OLED_HEIGHT - 1;

    float nodes[16];
    for (int y = y0; y <= y1; y++) {
        float fy = (float)y + 0.5f;
        int count = 0;
        for (int i = 0, j = n - 1; i < n; j = i++) {
            if ((vy[i] < fy && vy[j] >= fy) || (vy[j] < fy && vy[i] >= fy)) {
                if (count < 16) {
                    nodes[count++] = vx[i] + (fy - vy[i]) / (vy[j] - vy[i]) * (vx[j] - vx[i]);
                }
            }
        }
        // Sort intersections
        for (int i = 1; i < count; i++) {
            float k = nodes[i];
            int j = i - 1;
            while (j >= 0 && nodes[j] > k) { nodes[j + 1] = nodes[j]; j--; }
            nodes[j + 1] = k;
        }
        for (int i = 0; i + 1 < count; i += 2) {
            int x_start = (int)ceilf(nodes[i]);
            int x_end = (int)floorf(nodes[i + 1]);
            for (int x = x_start; x <= x_end; x++) {
                px(fb, x, y, on);
            }
        }
    }
}

// Draw a 4-point origami diamond/parallelogram ear with a crisp dark outline gap!
static void draw_origami_ear(uint8_t *fb, float bx, float by, float len, float wid, float angle_rad)
{
    float ca = cosf(angle_rad), sa = sinf(angle_rad);
    float px_n = -sa, py_n = ca; // perpendicular unit vector

    // 4 vertices of the iconic angled parallelogram/diamond rabbit r1 ear:
    // base -> upper-left shoulder -> pointed tip -> lower-right shoulder
    float vx[4] = {
        bx,
        bx + ca * (len * 0.42f) + px_n * (wid * 0.55f),
        bx + ca * len,
        bx + ca * (len * 0.58f) - px_n * (wid * 0.55f),
    };
    float vy[4] = {
        by,
        by + sa * (len * 0.42f) + py_n * (wid * 0.55f),
        by + sa * len,
        by + sa * (len * 0.58f) - py_n * (wid * 0.55f),
    };

    // Draw 1px dark border around the ear first so it cleanly separates from the head & other ear
    for (int i = 0; i < 4; i++) {
        int j = (i + 1) % 4;
        draw_line(fb, (int)roundf(vx[i]), (int)roundf(vy[i]), (int)roundf(vx[j]), (int)roundf(vy[j]), false);
    }
    // Slight expanded dark halo along base edge
    draw_line(fb, (int)roundf(vx[0]) - 1, (int)roundf(vy[0]) + 1, (int)roundf(vx[3]) - 1, (int)roundf(vy[3]) + 1, false);
    draw_line(fb, (int)roundf(vx[0]) - 1, (int)roundf(vy[0]), (int)roundf(vx[1]) - 1, (int)roundf(vy[1]), false);

    // Fill bright ear interior
    fill_poly(fb, vx, vy, 4, true);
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
static int s_dlam_idx = 0;
static int s_bt_idx = 0;
static bool s_dlam_running = false;
static int64_t s_dlam_done_until_ms = 0;
static char s_dlam_status[96] = "";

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

void r1_os_prev_card(int64_t now_ms)
{
    r1_os_set_card((r1_card_t)(((int)s_card + R1_CARD_COUNT - 1) % R1_CARD_COUNT), now_ms);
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

void r1_os_dlam_next_item(void)
{
    s_dlam_idx = (s_dlam_idx + 1) % 5;
}

void r1_os_bt_next_item(void)
{
    bt_audio_status_t bst;
    bt_audio_get_status(&bst);
    int total = 3 + (bst.device_count > 3 ? 3 : bst.device_count);
    if (total < 3) total = 3;
    s_bt_idx = (s_bt_idx + 1) % total;
}

void r1_os_dlam_set_status(const char *status, bool active, int64_t now_ms)
{
    s_dlam_running = active;
    if (status && status[0]) {
        size_t j = 0;
        for (size_t i = 0; status[i] && j + 1 < sizeof(s_dlam_status); i++) {
            char c = status[i];
            if (c == '\r' || c == '\n' || c == '\t') c = ' ';
            if (c >= 32 && c <= 126) s_dlam_status[j++] = c;
        }
        s_dlam_status[j] = '\0';
    }
    if (!active) {
        s_dlam_done_until_ms = now_ms + 4000;
    } else {
        s_dlam_done_until_ms = 0;
        s_card = R1_CARD_DLAM;
    }
}

bool r1_os_on_button_press(int64_t now_ms)
{
    if (s_card == R1_CARD_DLAM) {
        static const char *dlam_ids[5] = {
            "media_toggle",
            "open_youtube",
            "screen_summary",
            "run_taught",
            "voice_lam",
        };
        r1_os_dlam_set_status("LAUNCHING DLAM...", true, now_ms);
        if (s_action_cb) s_action_cb("dlam", dlam_ids[s_dlam_idx]);
        return true;
    }
    if (s_card == R1_CARD_BT) {
        if (s_bt_idx == 0) {
            bt_audio_start_scan();
        } else if (s_bt_idx == 1) {
            bt_audio_play_chime(880, 180);
        } else if (s_bt_idx == 2) {
            bt_audio_disconnect(true);
        } else {
            bt_audio_connect_index(s_bt_idx - 3);
        }
        return true;
    }
    if (s_card == R1_CARD_AGENTS) {
        // Cycles: GEMINI -> ANTIGRAVITY -> OPENCLAW -> HERMES -> LOCAL
        static const char *bnames[5] = {"gemini", "antigravity", "openclaw", "hermes", "local"};
        s_backend_cycle = (s_backend_cycle + 1) % 5;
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

// ---------- Animated R1 Origami Rabbit Buddy (y=16..63, matching rabbit r1 mascot) ----------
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

    // Gentle floating bob + emotional bounce
    float bounce = sinf(t * 2.2f) * 1.1f;
    if (is_happy) bounce = -fabsf(sinf(t * 7.5f)) * 3.5f;
    else if (is_speak) bounce = -fabsf(sinf(t * 10.5f)) * 1.8f;
    else if (is_sleep) bounce = 2.5f + sinf(t * 1.2f) * 0.5f;

    float gx = ctx->gaze_dx * 0.35f;
    float gy = ctx->gaze_dy * 0.25f;

    // Head center (slightly left of center so angled-right origami ears balance the frame!)
    float hx = 56.0f + gx;
    float hy = 48.0f + bounce + gy;

    // Periodic cute ear twitch
    float ear_twitch = 0.0f;
    int twitch_phase = (int)(now_ms % 4200);
    if (twitch_phase < 180) {
        ear_twitch = sinf((float)twitch_phase * 0.035f) * 0.22f;
    }

    // Ear angles (default ~ -44 deg = up-and-right like the rabbit r1 logo!)
    float ang_back  = -0.78f;
    float ang_front = -0.74f + ear_twitch;
    float ear_len = 22.0f;
    float ear_wid = 9.5f;

    if (is_listen) {
        ang_back = -1.10f;
        ang_front = -0.96f;
        ear_len = 24.0f;
    } else if (is_happy) {
        float wag = sinf(t * 14.0f) * 0.18f;
        ang_back = -0.82f - wag;
        ang_front = -0.68f + wag;
    } else if (is_think) {
        ang_back = -1.18f;
        ang_front = -0.45f;
    } else if (is_sleep) {
        ang_back = -0.32f;
        ang_front = -0.18f;
    } else if (is_angry) {
        ang_back = -0.20f;
        ang_front = -0.15f;
    } else if (is_speak) {
        float bob = sinf(t * 12.0f) * 0.12f;
        ang_back = -0.80f - bob;
        ang_front = -0.72f + bob;
    }

    // 1) Back origami ear (upper-left of the pair, behind the head)
    draw_origami_ear(fb, hx + 2.0f, hy - 11.0f, ear_len, ear_wid, ang_back);

    // 2) Chubby rounded isometric 3D cube-head (facing down-left, matching the r1 mascot!)
    // Softly chamfered 12-vertex rounded hexagon for that smooth pillowy r1 look
    float head_x[12] = {
        hx - 15.0f, hx - 13.0f, hx - 3.0f,  hx + 2.0f,
        hx + 13.0f, hx + 15.0f, hx + 15.0f, hx + 13.0f,
        hx + 3.0f,  hx - 2.0f,  hx - 13.0f, hx - 15.0f
    };
    float head_y[12] = {
        hy - 3.0f,  hy - 6.5f,  hy - 12.0f, hy - 12.0f,
        hy - 6.5f,  hy - 3.0f,  hy + 4.5f,  hy + 7.5f,
        hy + 12.5f, hy + 12.5f, hy + 7.5f,  hy + 4.5f
    };
    fill_poly(fb, head_x, head_y, 12, true);

    // 3) Front origami ear (lower-right of the pair, overlapping head with crisp dark border!)
    draw_origami_ear(fb, hx + 11.0f, hy - 6.0f, ear_len, ear_wid, ang_front);

    // 4) Minimal front-left isometric face: 2 dark dot eyes + cute 'x' nose/mouth!
    int el_x = (int)roundf(hx - 12.0f + gx * 0.25f);
    int el_y = (int)roundf(hy + 1.5f  + gy * 0.20f);
    int er_x = (int)roundf(hx - 2.0f  + gx * 0.25f);
    int er_y = (int)roundf(hy + 6.0f  + gy * 0.20f);
    int nx   = (int)roundf(hx - 7.5f  + gx * 0.25f);
    int ny   = (int)roundf(hy + 4.5f  + gy * 0.20f);

    if (ctx->blinking) {
        if (!ctx->wink_right) fill_rect(fb, el_x - 1, el_y, 3, 1, false);
        else fill_rect(fb, el_x - 1, el_y - 1, 2, 2, false);
        fill_rect(fb, er_x - 1, er_y, 3, 1, false);
    } else if (is_happy) {
        // Cute ^ ^ eyes
        px(fb, el_x - 1, el_y, false); px(fb, el_x, el_y - 1, false); px(fb, el_x + 1, el_y, false);
        px(fb, er_x - 1, er_y, false); px(fb, er_x, er_y - 1, false); px(fb, er_x + 1, er_y, false);
    } else if (is_listen) {
        // Slightly wider alert eyes
        fill_rect(fb, el_x - 1, el_y - 1, 3, 3, false);
        fill_rect(fb, er_x - 1, er_y - 1, 3, 3, false);
    } else if (is_sleep || is_tool) {
        fill_rect(fb, el_x - 1, el_y, 3, 1, false);
        fill_rect(fb, er_x - 1, er_y, 3, 1, false);
    } else if (is_angry) {
        fill_rect(fb, el_x - 1, el_y, 2, 2, false);
        fill_rect(fb, er_x - 1, er_y, 2, 2, false);
        px(fb, el_x - 1, el_y - 2, false); px(fb, el_x, el_y - 1, false);
        px(fb, er_x + 1, er_y - 2, false); px(fb, er_x, er_y - 1, false);
    } else {
        // Iconic tiny dark dot eyes (exact rabbit r1 look!)
        fill_rect(fb, el_x - 1, el_y - 1, 2, 2, false);
        fill_rect(fb, er_x - 1, er_y - 1, 2, 2, false);
    }

    // Iconic tiny 'x' nose/mouth (animates to 'o' when speaking)
    if (is_speak && ((now_ms / 110) & 1)) {
        draw_rect(fb, nx - 1, ny - 1, 3, 3, false);
    } else {
        px(fb, nx - 1, ny - 1, false);
        px(fb, nx + 1, ny - 1, false);
        px(fb, nx,     ny,     false);
        px(fb, nx - 1, ny + 1, false);
        px(fb, nx + 1, ny + 1, false);
    }

    // Active agent badge in bottom-left corner (OpenRabbit OS)
    const char *b = ctx->backend_name ? ctx->backend_name : "gemini";
    char tag[8] = "GEM";
    if (strcmp(b, "antigravity") == 0) strcpy(tag, "AGY");
    else if (strcmp(b, "openclaw") == 0) strcpy(tag, "CLAW");
    else if (strcmp(b, "hermes") == 0) strcpy(tag, "HERM");
    else if (strcmp(b, "litellm") == 0) strcpy(tag, "LITE");
    else if (strcmp(b, "local") == 0) strcpy(tag, "LOC");
    fill_round_rect(fb, 1, 53, 28, 10, 3, true);
    draw_text(fb, 4, 55, tag, false);
    draw_text(fb, 66, 55, "OPENRABBIT", true);

    if (ctx->touch_active) {
        draw_text(fb, 102, 4, "PET!", true);
    }
}

// ---------- Card 2: OPENRABBIT VOICE (Listen waveform / Wait pulse / Reply card) ----------
static void draw_voice_ai_card(uint8_t *fb, int64_t now_ms, const r1_frame_ctx_t *ctx)
{
    const char *st = ctx->eye_state ? ctx->eye_state : "idle";
    bool is_listen = (strcmp(st, "listening") == 0);
    bool is_wait   = (strcmp(st, "thinking") == 0);
    bool is_speak  = (strcmp(st, "speaking") == 0);

    // STATE 2: LISTEN — OpenRabbit 9-bar rounded vertical waveform (exact Canva Slide 4!)
    if (is_listen || is_speak) {
        draw_text(fb, is_listen ? 37 : 40, 3, is_listen ? "LISTENING" : "SPEAKING", true);
        float t = (float)now_ms * 0.009f;
        static const float env[9] = {0.35f, 0.55f, 0.78f, 0.95f, 1.0f, 0.95f, 0.78f, 0.55f, 0.35f};
        for (int i = 0; i < 9; i++) {
            float wave = 0.42f + 0.58f * fabsf(sinf(t + i * 0.75f));
            int h = 6 + (int)(wave * env[i] * 32.0f);
            int x = 18 + i * 11;
            int y = 34 - h / 2;
            fill_round_rect(fb, x, y, 6, h, 2, true);
        }
        draw_text(fb, 18, 55, "HOP IN  ASK  ACT", true);
        return;
    }

    // STATE 3: WAIT — OpenRabbit spinner-free breathing pulse (exact Canva Slide 8!)
    if (is_wait) {
        float pulse = 0.5f + 0.5f * sinf((float)now_ms * 0.006f);
        int rw = 16 + (int)(pulse * 34.0f);
        int rh = 10 + (int)(pulse * 18.0f);
        fill_round_rect(fb, 64 - rw / 2, 28 - rh / 2, rw, rh, rh / 2, true);
        if (rw > 12 && rh > 8) {
            fill_round_rect(fb, 64 - (rw - 8) / 2, 28 - (rh - 6) / 2, rw - 8, rh - 6, (rh - 6) / 2, false);
        }
        draw_text(fb, 34, 53, "DIGGING...", true);
        return;
    }

    // STATE 4: REPLY — Rounded OpenRabbit reply card drawn locally
    draw_text(fb, 4, 2, "OPENRABBIT REPLY", true);
    draw_rect(fb, 1, 12, 126, 42, true);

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
        draw_text(fb, 4, 15 + i * 9, lines[scroll + i], true);
    }

    if (n_lines > 4) {
        int bar_h = 36 * 4 / n_lines;
        if (bar_h < 6) bar_h = 6;
        int bar_y = 15 + (36 - bar_h) * scroll / (n_lines - 4);
        fill_rect(fb, 124, bar_y, 2, bar_h, true);
    }
    draw_text(fb, 2, 56, "L/R:CARD  PTT:TALK", true);
}

// ---------- Card 3: DLAM (Device Large Action Model) ----------
static void draw_dlam_card(uint8_t *fb, int64_t now_ms)
{
    if (s_dlam_running || (s_dlam_done_until_ms > 0 && now_ms < s_dlam_done_until_ms)) {
        draw_text(fb, 4, 4, s_dlam_running ? "DLAM // RUNNING" : "DLAM // DONE", true);
        // Animated sliding progress bar while executing
        draw_rect(fb, 4, 16, 120, 7, true);
        if (s_dlam_running) {
            int pos = (int)((now_ms / 22) % 88);
            fill_rect(fb, 6 + pos, 18, 28, 3, true);
        } else {
            fill_rect(fb, 6, 18, 116, 3, true);
        }
        // Wrap live step status onto 3 crisp lines
        const char *p = s_dlam_status[0] ? s_dlam_status : "EXECUTING ACTION...";
        for (int row = 0; row < 3 && *p; row++) {
            char line[22];
            int len = 0;
            while (p[len] && len < 20) len++;
            memcpy(line, p, (size_t)len);
            line[len] = '\0';
            draw_text(fb, 4, 28 + row * 10, line, true);
            p += len;
            while (*p == ' ') p++;
        }
        return;
    }

    static const char *labels[5] = {
        "MEDIA PLAY/PAUSE",
        "OPEN YOUTUBE",
        "SCREEN SUMMARY",
        "RUN TAUGHT MACRO",
        "VOICE LAM GOAL",
    };

    for (int i = 0; i < 5; i++) {
        int y = 3 + i * 10;
        if (i == s_dlam_idx) {
            fill_round_rect(fb, 2, y - 1, 124, 9, 2, true);
            draw_text(fb, 6, y, ">", false);
            draw_text(fb, 14, y, labels[i], false);
        } else {
            draw_text(fb, 14, y, labels[i], true);
        }
    }
    draw_text(fb, 2, 56, "BOOT:NEXT HOLD R:RUN", true);
}

// ---------- Card 4: RABBIT HOLE (Agents Hub) ----------
static void draw_agents_card(uint8_t *fb, const r1_frame_ctx_t *ctx)
{
    const char *b = ctx->backend_name ? ctx->backend_name : "gemini";
    static const char *names[6] = {"GEMINI", "ANTIGRAVITY", "OPENCLAW", "HERMES", "LITELLM", "LOCAL"};
    static const char *keys[6]  = {"gemini", "antigravity", "openclaw", "hermes", "litellm", "local"};

    for (int i = 0; i < 6; i++) {
        int y = 2 + i * 9;
        bool active = (strcmp(b, keys[i]) == 0);
        if (active) {
            fill_round_rect(fb, 3, y - 1, 122, 9, 3, true);
            draw_text(fb, 7, y, "*", false);
            draw_text(fb, 16, y, names[i], false);
            draw_text(fb, 92, y, "ON", false);
        } else {
            draw_text(fb, 16, y, names[i], true);
        }
    }
    draw_text(fb, 2, 57, "RABBIT HOLE: HOLD R", true);
}

// ---------- Card 5: BLUETOOTH HEADPHONES PAIRING ----------
static void draw_bt_card(uint8_t *fb)
{
    bt_audio_status_t bst;
    bt_audio_get_status(&bst);

    // Top status line
    char top[24];
    if (bst.connected) {
        snprintf(top, sizeof(top), "BT:%.17s", bst.connected_name);
    } else if (bst.connecting) {
        snprintf(top, sizeof(top), "BT:PAIRING...");
    } else if (bst.scanning) {
        snprintf(top, sizeof(top), "BT:SCANNING (%d)", bst.device_count);
    } else if (bst.saved_name[0]) {
        snprintf(top, sizeof(top), "SAVED:%.14s", bst.saved_name);
    } else {
        snprintf(top, sizeof(top), "BT HEADPHONES");
    }
    draw_text(fb, 2, 2, top, true);

    char labels[6][22];
    int total = 3;
    strcpy(labels[0], bst.scanning ? "SCANNING..." : "SCAN HEADPHONES");
    strcpy(labels[1], "TEST CHIME");
    strcpy(labels[2], "FORGET / DISCONN");
    for (int i = 0; i < bst.device_count && i < 3; i++) {
        snprintf(labels[total++], 22, "PAIR:%.15s", bst.devices[i].name);
    }
    if (s_bt_idx >= total) s_bt_idx = 0;

    int start = (s_bt_idx >= 4) ? (s_bt_idx - 3) : 0;
    for (int row = 0; row < 4 && (start + row) < total; row++) {
        int idx = start + row;
        int y = 14 + row * 10;
        if (idx == s_bt_idx) {
            fill_round_rect(fb, 2, y - 1, 124, 9, 2, true);
            draw_text(fb, 5, y, ">", false);
            draw_text(fb, 13, y, labels[idx], false);
        } else {
            draw_text(fb, 13, y, labels[idx], true);
        }
    }
    draw_text(fb, 2, 56, "BOOT:NEXT  HOLD R:OK", true);
}

// ---------- Card 6: SYSTEM TELEMETRY ----------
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
    (void)draw_r1_header;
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

        case R1_CARD_DLAM:
            draw_dlam_card(fb, now_ms);
            return true;

        case R1_CARD_AGENTS:
            draw_agents_card(fb, ctx);
            return true;

        case R1_CARD_BT:
            draw_bt_card(fb);
            return true;

        case R1_CARD_SYSTEM:
            draw_system_card(fb, ctx);
            return true;

        default:
            return true;
    }
}
