#include "games.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "driver/gpio.h"
#include "esp_adc/adc_oneshot.h"
#include "esp_log.h"
#include "esp_random.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

#include "eyes_config.h"
#include "font5x7.h"

#if JOYSTICK_ENABLE

static const char *TAG = "jarvis_games";

// ---------- Framebuffer drawing helpers (128x64 SSD1306) ----------
static inline void gfx_pixel(uint8_t *fb, int x, int y, bool on)
{
    if (x < 0 || x >= OLED_WIDTH || y < 0 || y >= OLED_HEIGHT) return;
    int idx = x + (y >> 3) * OLED_WIDTH;
    uint8_t mask = (uint8_t)(1U << (y & 7));
    if (on) fb[idx] |= mask;
    else fb[idx] &= (uint8_t)~mask;
}

static void gfx_fill_rect(uint8_t *fb, int x, int y, int w, int h, bool on)
{
    for (int yy = y; yy < y + h; yy++) {
        for (int xx = x; xx < x + w; xx++) {
            gfx_pixel(fb, xx, yy, on);
        }
    }
}

static void gfx_rect_outline(uint8_t *fb, int x, int y, int w, int h, bool on)
{
    for (int xx = x; xx < x + w; xx++) {
        gfx_pixel(fb, xx, y, on);
        gfx_pixel(fb, xx, y + h - 1, on);
    }
    for (int yy = y; yy < y + h; yy++) {
        gfx_pixel(fb, x, yy, on);
        gfx_pixel(fb, x + w - 1, yy, on);
    }
}

static void gfx_char(uint8_t *fb, int x, int y, char c, bool on)
{
    if (c >= 'a' && c <= 'z') c = (char)(c - 'a' + 'A');
    if (c < 32 || c > 95) c = ' ';
    const uint8_t *glyph = FONT5X7[c - 32];
    for (int col = 0; col < 5; col++) {
        uint8_t bits = glyph[col];
        for (int row = 0; row < 7; row++) {
            if (bits & (1U << row)) {
                gfx_pixel(fb, x + col, y + row, on);
            }
        }
    }
}

static void gfx_text(uint8_t *fb, int x, int y, const char *str, bool on)
{
    while (*str && x + 5 <= OLED_WIDTH) {
        gfx_char(fb, x, y, *str++, on);
        x += 6;
    }
}

static void gfx_hud_divider(uint8_t *fb)
{
    for (int x = 0; x < OLED_WIDTH; x++) {
        gfx_pixel(fb, x, 14, true);
    }
}

static uint32_t game_rand(uint32_t min_v, uint32_t max_v)
{
    if (max_v <= min_v) return min_v;
    return min_v + (esp_random() % (max_v - min_v + 1));
}

// ---------- Joystick hardware state ----------
static adc_oneshot_unit_handle_t s_adc = NULL;
static bool s_joy_ready = false;
static bool s_joy_connected = false;
static float s_center_x = 2048.0f;
static float s_center_y = 2048.0f;
static float s_joy_x = 0.0f;
static float s_joy_y = 0.0f;

static bool s_sw_raw = false;
static bool s_sw_stable = false;
static bool s_sw_hold_fired = false;
static int64_t s_sw_change_ms = 0;
static int64_t s_sw_down_ms = 0;

// ---------- Arcade screen & menu state ----------
static game_screen_t s_screen = GAME_SCREEN_NONE;
static int s_menu_idx = 0;
static int64_t s_menu_nav_ms = 0;

// ---------- Game 1: SNAKE ----------
#define SNAKE_CELL      4
#define SNAKE_COLS      (OLED_WIDTH / SNAKE_CELL)            // 32
#define SNAKE_ROWS      ((OLED_HEIGHT - 16) / SNAKE_CELL)    // 12 (y=16..63)
#define SNAKE_MAX_LEN   160

typedef struct { int8_t x, y; } pt_t;
static pt_t s_snake[SNAKE_MAX_LEN];
static int s_snake_len = 0;
static int8_t s_snake_dx = 1, s_snake_dy = 0;
static int8_t s_snake_next_dx = 1, s_snake_next_dy = 0;
static pt_t s_food = {10, 5};
static int s_snake_score = 0;
static int s_snake_hi = 0;
static bool s_snake_over = false;
static int64_t s_snake_step_ms = 0;

static void snake_spawn_food(void)
{
    for (int tries = 0; tries < 64; tries++) {
        int8_t fx = (int8_t)game_rand(0, SNAKE_COLS - 1);
        int8_t fy = (int8_t)game_rand(0, SNAKE_ROWS - 1);
        bool hit = false;
        for (int i = 0; i < s_snake_len; i++) {
            if (s_snake[i].x == fx && s_snake[i].y == fy) {
                hit = true;
                break;
            }
        }
        if (!hit) {
            s_food.x = fx;
            s_food.y = fy;
            return;
        }
    }
    s_food.x = 0;
    s_food.y = 0;
}

static void snake_reset(int64_t now_ms)
{
    s_snake_len = 4;
    for (int i = 0; i < s_snake_len; i++) {
        s_snake[i].x = (int8_t)(12 - i);
        s_snake[i].y = 6;
    }
    s_snake_dx = 1; s_snake_dy = 0;
    s_snake_next_dx = 1; s_snake_next_dy = 0;
    s_snake_score = 0;
    s_snake_over = false;
    s_snake_step_ms = now_ms + 140;
    snake_spawn_food();
}

static void snake_update(int64_t now_ms, bool clicked)
{
    if (s_snake_over) {
        if (clicked) snake_reset(now_ms);
        return;
    }

    // 4-way steering with dominant axis (prevent 180-degree reversal)
    if (fabsf(s_joy_x) > fabsf(s_joy_y)) {
        if (s_joy_x < -0.40f && s_snake_dx != 1) { s_snake_next_dx = -1; s_snake_next_dy = 0; }
        else if (s_joy_x > 0.40f && s_snake_dx != -1) { s_snake_next_dx = 1; s_snake_next_dy = 0; }
    } else {
        if (s_joy_y < -0.40f && s_snake_dy != 1) { s_snake_next_dx = 0; s_snake_next_dy = -1; }
        else if (s_joy_y > 0.40f && s_snake_dy != -1) { s_snake_next_dx = 0; s_snake_next_dy = 1; }
    }

    int step_interval = 140 - s_snake_score * 3;
    if (step_interval < 65) step_interval = 65;
    if (now_ms < s_snake_step_ms) return;
    s_snake_step_ms = now_ms + step_interval;

    s_snake_dx = s_snake_next_dx;
    s_snake_dy = s_snake_next_dy;
    int8_t nx = (int8_t)(s_snake[0].x + s_snake_dx);
    int8_t ny = (int8_t)(s_snake[0].y + s_snake_dy);

    if (nx < 0 || nx >= SNAKE_COLS || ny < 0 || ny >= SNAKE_ROWS) {
        s_snake_over = true;
        return;
    }
    for (int i = 0; i < s_snake_len - 1; i++) {
        if (s_snake[i].x == nx && s_snake[i].y == ny) {
            s_snake_over = true;
            return;
        }
    }

    bool ate = (nx == s_food.x && ny == s_food.y);
    if (ate && s_snake_len < SNAKE_MAX_LEN) {
        s_snake_len++;
    }
    for (int i = s_snake_len - 1; i > 0; i--) {
        s_snake[i] = s_snake[i - 1];
    }
    s_snake[0].x = nx;
    s_snake[0].y = ny;

    if (ate) {
        s_snake_score++;
        if (s_snake_score > s_snake_hi) s_snake_hi = s_snake_score;
        snake_spawn_food();
    }
}

static void snake_render(uint8_t *fb, int64_t now_ms)
{
    char hud[32];
    snprintf(hud, sizeof(hud), "SNAKE  S:%d HI:%d", s_snake_score, s_snake_hi);
    gfx_text(fb, 2, 3, hud, true);
    gfx_hud_divider(fb);

    // Draw food (pulsing 4x4 diamond/square)
    int fx = s_food.x * SNAKE_CELL;
    int fy = 16 + s_food.y * SNAKE_CELL;
    if (((now_ms / 180) & 1) == 0) {
        gfx_fill_rect(fb, fx, fy, 4, 4, true);
    } else {
        gfx_fill_rect(fb, fx + 1, fy, 2, 4, true);
        gfx_fill_rect(fb, fx, fy + 1, 4, 2, true);
    }

    // Draw snake
    for (int i = 0; i < s_snake_len; i++) {
        int sx = s_snake[i].x * SNAKE_CELL;
        int sy = 16 + s_snake[i].y * SNAKE_CELL;
        if (i == 0) {
            gfx_fill_rect(fb, sx, sy, 4, 4, true);
        } else {
            gfx_fill_rect(fb, sx, sy, 3, 3, true);
        }
    }

    if (s_snake_over) {
        gfx_fill_rect(fb, 18, 25, 92, 26, false);
        gfx_rect_outline(fb, 18, 25, 92, 26, true);
        gfx_text(fb, 34, 29, "GAME OVER!", true);
        gfx_text(fb, 25, 40, "SW:RETRY HOLD:X", true);
    }
}

// ---------- Game 2: PONG ----------
#define PONG_PADDLE_H   12
#define PONG_TOP        16
#define PONG_BOT        63

static float s_p_user_y = 34.0f;
static float s_p_ai_y = 34.0f;
static float s_ball_x = 64.0f, s_ball_y = 40.0f;
static float s_ball_vx = 1.8f, s_ball_vy = 1.1f;
static int s_p_user_score = 0, s_p_ai_score = 0;
static bool s_pong_over = false;

static void pong_serve(int dir)
{
    s_ball_x = 64.0f;
    s_ball_y = 40.0f;
    s_ball_vx = dir * 1.9f;
    s_ball_vy = ((float)game_rand(0, 100) / 100.0f - 0.5f) * 2.2f;
    if (fabsf(s_ball_vy) < 0.5f) s_ball_vy = (s_ball_vy >= 0 ? 0.8f : -0.8f);
}

static void pong_reset(void)
{
    s_p_user_y = 34.0f;
    s_p_ai_y = 34.0f;
    s_p_user_score = 0;
    s_p_ai_score = 0;
    s_pong_over = false;
    pong_serve(1);
}

static void pong_update(bool clicked)
{
    if (s_pong_over) {
        if (clicked) pong_reset();
        return;
    }

    // Player paddle moves smoothly with joystick Y
    s_p_user_y += s_joy_y * 2.8f;
    if (s_p_user_y < PONG_TOP) s_p_user_y = PONG_TOP;
    if (s_p_user_y > PONG_BOT - PONG_PADDLE_H) s_p_user_y = PONG_BOT - PONG_PADDLE_H;

    // Smart-but-beatable AI paddle
    float ai_center = s_p_ai_y + PONG_PADDLE_H * 0.5f;
    float diff = s_ball_y - ai_center;
    float ai_speed = (s_ball_vx > 0) ? 1.55f : 0.7f;
    if (diff > 1.5f) s_p_ai_y += ai_speed;
    else if (diff < -1.5f) s_p_ai_y -= ai_speed;
    if (s_p_ai_y < PONG_TOP) s_p_ai_y = PONG_TOP;
    if (s_p_ai_y > PONG_BOT - PONG_PADDLE_H) s_p_ai_y = PONG_BOT - PONG_PADDLE_H;

    // Move ball
    s_ball_x += s_ball_vx;
    s_ball_y += s_ball_vy;

    if (s_ball_y <= PONG_TOP + 1) {
        s_ball_y = PONG_TOP + 1;
        s_ball_vy = fabsf(s_ball_vy);
    } else if (s_ball_y >= PONG_BOT - 2) {
        s_ball_y = PONG_BOT - 2;
        s_ball_vy = -fabsf(s_ball_vy);
    }

    // Left paddle collision (x = 4..6)
    if (s_ball_vx < 0 && s_ball_x <= 7.0f && s_ball_x >= 3.0f &&
        s_ball_y >= s_p_user_y - 2.0f && s_ball_y <= s_p_user_y + PONG_PADDLE_H + 1.0f) {
        float rel = ((s_ball_y - (s_p_user_y + PONG_PADDLE_H * 0.5f)) / (PONG_PADDLE_H * 0.5f));
        s_ball_vx = fminf(3.6f, fabsf(s_ball_vx) * 1.06f);
        s_ball_vy = rel * 2.4f;
        s_ball_x = 7.0f;
    }

    // Right paddle collision (x = 121..123)
    if (s_ball_vx > 0 && s_ball_x >= 119.0f && s_ball_x <= 123.0f &&
        s_ball_y >= s_p_ai_y - 2.0f && s_ball_y <= s_p_ai_y + PONG_PADDLE_H + 1.0f) {
        float rel = ((s_ball_y - (s_p_ai_y + PONG_PADDLE_H * 0.5f)) / (PONG_PADDLE_H * 0.5f));
        s_ball_vx = -fminf(3.6f, fabsf(s_ball_vx) * 1.06f);
        s_ball_vy = rel * 2.4f;
        s_ball_x = 119.0f;
    }

    // Scoring
    if (s_ball_x < 0) {
        s_p_ai_score++;
        if (s_p_ai_score >= 5) s_pong_over = true;
        else pong_serve(-1);
    } else if (s_ball_x > OLED_WIDTH - 1) {
        s_p_user_score++;
        if (s_p_user_score >= 5) s_pong_over = true;
        else pong_serve(1);
    }
}

static void pong_render(uint8_t *fb)
{
    char hud[32];
    snprintf(hud, sizeof(hud), "PONG  YOU:%d AI:%d", s_p_user_score, s_p_ai_score);
    gfx_text(fb, 2, 3, hud, true);
    gfx_hud_divider(fb);

    // Center dashed line
    for (int y = PONG_TOP; y <= PONG_BOT; y += 4) {
        gfx_pixel(fb, 64, y, true);
        gfx_pixel(fb, 64, y + 1, true);
    }

    // Paddles
    gfx_fill_rect(fb, 4, (int)s_p_user_y, 3, PONG_PADDLE_H, true);
    gfx_fill_rect(fb, 121, (int)s_p_ai_y, 3, PONG_PADDLE_H, true);

    // Ball
    gfx_fill_rect(fb, (int)s_ball_x - 1, (int)s_ball_y - 1, 3, 3, true);

    if (s_pong_over) {
        gfx_fill_rect(fb, 16, 25, 96, 26, false);
        gfx_rect_outline(fb, 16, 25, 96, 26, true);
        gfx_text(fb, 34, 29, (s_p_user_score > s_p_ai_score) ? "YOU WIN!" : "AI WINS!", true);
        gfx_text(fb, 23, 40, "SW:AGAIN HOLD:X", true);
    }
}

// ---------- Game 3: SPACE DODGER / SHOOTER ----------
#define MAX_ROCKS   10
#define MAX_BULLETS 4

typedef struct { float x, y, vx; int r; bool active; } rock_t;
typedef struct { float x, y; bool active; } bullet_t;

static float s_ship_x = 14.0f, s_ship_y = 40.0f;
static int s_dodge_hp = 3;
static int s_dodge_score = 0;
static int s_dodge_hi = 0;
static bool s_dodge_over = false;
static int64_t s_dodge_spawn_ms = 0;
static int64_t s_dodge_invuln_ms = 0;
static rock_t s_rocks[MAX_ROCKS];
static bullet_t s_bullets[MAX_BULLETS];

static void dodger_reset(int64_t now_ms)
{
    s_ship_x = 14.0f;
    s_ship_y = 40.0f;
    s_dodge_hp = 3;
    s_dodge_score = 0;
    s_dodge_over = false;
    s_dodge_spawn_ms = now_ms + 400;
    s_dodge_invuln_ms = 0;
    memset(s_rocks, 0, sizeof(s_rocks));
    memset(s_bullets, 0, sizeof(s_bullets));
}

static void dodger_update(int64_t now_ms, bool clicked)
{
    if (s_dodge_over) {
        if (clicked) dodger_reset(now_ms);
        return;
    }

    // 2D ship movement
    s_ship_x += s_joy_x * 2.4f;
    s_ship_y += s_joy_y * 2.4f;
    if (s_ship_x < 4.0f) s_ship_x = 4.0f;
    if (s_ship_x > 80.0f) s_ship_x = 80.0f;
    if (s_ship_y < 19.0f) s_ship_y = 19.0f;
    if (s_ship_y > 60.0f) s_ship_y = 60.0f;

    // Click SW to fire laser!
    if (clicked) {
        for (int i = 0; i < MAX_BULLETS; i++) {
            if (!s_bullets[i].active) {
                s_bullets[i].active = true;
                s_bullets[i].x = s_ship_x + 6.0f;
                s_bullets[i].y = s_ship_y;
                break;
            }
        }
    }

    // Spawn incoming asteroids
    int spawn_gap = 650 - s_dodge_score * 3;
    if (spawn_gap < 220) spawn_gap = 220;
    if (now_ms >= s_dodge_spawn_ms) {
        s_dodge_spawn_ms = now_ms + spawn_gap;
        for (int i = 0; i < MAX_ROCKS; i++) {
            if (!s_rocks[i].active) {
                s_rocks[i].active = true;
                s_rocks[i].x = 127.0f;
                s_rocks[i].y = (float)game_rand(19, 59);
                s_rocks[i].r = (int)game_rand(2, 4);
                s_rocks[i].vx = -(1.3f + (float)game_rand(0, 12) * 0.1f + fminf(1.5f, s_dodge_score * 0.015f));
                break;
            }
        }
    }

    // Update bullets
    for (int i = 0; i < MAX_BULLETS; i++) {
        if (!s_bullets[i].active) continue;
        s_bullets[i].x += 4.2f;
        if (s_bullets[i].x > OLED_WIDTH) s_bullets[i].active = false;
    }

    // Update rocks + collisions
    for (int i = 0; i < MAX_ROCKS; i++) {
        if (!s_rocks[i].active) continue;
        s_rocks[i].x += s_rocks[i].vx;
        if (s_rocks[i].x < -5.0f) {
            s_rocks[i].active = false;
            s_dodge_score++;
            if (s_dodge_score > s_dodge_hi) s_dodge_hi = s_dodge_score;
            continue;
        }

        // Bullet hit rock?
        for (int b = 0; b < MAX_BULLETS; b++) {
            if (!s_bullets[b].active) continue;
            if (fabsf(s_bullets[b].x - s_rocks[i].x) <= (float)(s_rocks[i].r + 2) &&
                fabsf(s_bullets[b].y - s_rocks[i].y) <= (float)(s_rocks[i].r + 1)) {
                s_bullets[b].active = false;
                s_rocks[i].active = false;
                s_dodge_score += 5;
                if (s_dodge_score > s_dodge_hi) s_dodge_hi = s_dodge_score;
                break;
            }
        }
        if (!s_rocks[i].active) continue;

        // Rock hit ship?
        if (now_ms >= s_dodge_invuln_ms &&
            fabsf(s_ship_x - s_rocks[i].x) <= (float)(s_rocks[i].r + 3) &&
            fabsf(s_ship_y - s_rocks[i].y) <= (float)(s_rocks[i].r + 2)) {
            s_rocks[i].active = false;
            s_dodge_hp--;
            s_dodge_invuln_ms = now_ms + 900;
            if (s_dodge_hp <= 0) {
                s_dodge_over = true;
            }
        }
    }
}

static void dodger_render(uint8_t *fb, int64_t now_ms)
{
    char hud[32];
    snprintf(hud, sizeof(hud), "DODGE S:%d HP:%d", s_dodge_score, s_dodge_hp);
    gfx_text(fb, 2, 3, hud, true);
    gfx_hud_divider(fb);

    // Draw ship (blinks when invulnerable)
    if (now_ms >= s_dodge_invuln_ms || ((now_ms / 80) & 1) == 0) {
        int sx = (int)s_ship_x;
        int sy = (int)s_ship_y;
        gfx_pixel(fb, sx + 4, sy, true);
        gfx_fill_rect(fb, sx + 1, sy - 1, 3, 3, true);
        gfx_fill_rect(fb, sx - 2, sy - 2, 3, 5, true);
    }

    // Draw lasers
    for (int i = 0; i < MAX_BULLETS; i++) {
        if (!s_bullets[i].active) continue;
        gfx_fill_rect(fb, (int)s_bullets[i].x, (int)s_bullets[i].y, 4, 1, true);
    }

    // Draw asteroids
    for (int i = 0; i < MAX_ROCKS; i++) {
        if (!s_rocks[i].active) continue;
        int rx = (int)s_rocks[i].x;
        int ry = (int)s_rocks[i].y;
        int r = s_rocks[i].r;
        gfx_rect_outline(fb, rx - r, ry - r, r * 2 + 1, r * 2 + 1, true);
        if (r >= 3) gfx_pixel(fb, rx, ry, true);
    }

    if (s_dodge_over) {
        gfx_fill_rect(fb, 14, 24, 100, 28, false);
        gfx_rect_outline(fb, 14, 24, 100, 28, true);
        char msg[24];
        snprintf(msg, sizeof(msg), "GAME OVER HI:%d", s_dodge_hi);
        gfx_text(fb, 18, 28, msg, true);
        gfx_text(fb, 20, 40, "SW:RETRY HOLD:X", true);
    }
}

// ---------- Menu render ----------
static void menu_render(uint8_t *fb)
{
    gfx_text(fb, 2, 3, "ARCADE  [SW:GO]", true);
    gfx_hud_divider(fb);

    static const char *items[4] = {
        "SNAKE",
        "PONG",
        "SPACE DODGER",
        "EXIT TO EYES",
    };

    for (int i = 0; i < 4; i++) {
        int y = 18 + i * 11;
        if (i == s_menu_idx) {
            gfx_fill_rect(fb, 2, y - 1, 124, 9, true);
            gfx_text(fb, 6, y, ">", false);
            gfx_text(fb, 14, y, items[i], false);
        } else {
            gfx_text(fb, 14, y, items[i], true);
        }
    }
}

// ---------- Public API ----------
void games_init(int64_t now_ms)
{
    // Configure SW pushbutton on D32 (GPIO 32, active-low with internal pull-up)
    gpio_config_t sw_cfg = {
        .pin_bit_mask = (1ULL << JOYSTICK_SW_GPIO),
        .mode = GPIO_MODE_INPUT,
        .pull_up_en = GPIO_PULLUP_ENABLE,
        .pull_down_en = GPIO_PULLDOWN_DISABLE,
        .intr_type = GPIO_INTR_DISABLE,
    };
    if (gpio_config(&sw_cfg) != ESP_OK) {
        ESP_LOGW(TAG, "Failed to configure joystick SW on GPIO%d", JOYSTICK_SW_GPIO);
        return;
    }

    // Configure ADC1 for VRX (GPIO35 = CH7) and VRY (GPIO34 = CH6)
    adc_oneshot_unit_init_cfg_t unit_cfg = {
        .unit_id = ADC_UNIT_1,
    };
    if (adc_oneshot_new_unit(&unit_cfg, &s_adc) != ESP_OK) {
        ESP_LOGW(TAG, "adc_oneshot_new_unit failed");
        return;
    }
    adc_oneshot_chan_cfg_t chan_cfg = {
        .bitwidth = ADC_BITWIDTH_DEFAULT,
        .atten = ADC_ATTEN_DB_12,
    };
    adc_oneshot_config_channel(s_adc, JOYSTICK_VRX_CHANNEL, &chan_cfg);
    adc_oneshot_config_channel(s_adc, JOYSTICK_VRY_CHANNEL, &chan_cfg);

    // Calibrate center position over 8 samples
    int sum_x = 0, sum_y = 0, samples = 0;
    for (int i = 0; i < 8; i++) {
        int rx = 2048, ry = 2048;
        if (adc_oneshot_read(s_adc, JOYSTICK_VRX_CHANNEL, &rx) == ESP_OK &&
            adc_oneshot_read(s_adc, JOYSTICK_VRY_CHANNEL, &ry) == ESP_OK) {
            sum_x += rx;
            sum_y += ry;
            samples++;
        }
        vTaskDelay(pdMS_TO_TICKS(5));
    }
    if (samples > 0) {
        s_center_x = (float)sum_x / (float)samples;
        s_center_y = (float)sum_y / (float)samples;
    }
    // Heuristic: connected 3.3V analog joystick rests near mid-rail (~1200..2900)
    s_joy_connected = (s_center_x > 900.0f && s_center_x < 3200.0f &&
                       s_center_y > 900.0f && s_center_y < 3200.0f);
    s_sw_raw = (gpio_get_level((gpio_num_t)JOYSTICK_SW_GPIO) == 0);
    s_sw_stable = s_sw_raw;
    s_sw_change_ms = now_ms;
    s_joy_ready = true;
    ESP_LOGI(TAG, "Joystick ready (SW=GPIO%d, VRX=CH%d, VRY=CH%d, center=%.0f,%.0f, attached=%d)",
             JOYSTICK_SW_GPIO, JOYSTICK_VRX_CHANNEL, JOYSTICK_VRY_CHANNEL,
             s_center_x, s_center_y, s_joy_connected ? 1 : 0);
}

void games_open(game_screen_t screen, int64_t now_ms)
{
    s_screen = screen;
    s_menu_nav_ms = now_ms + 200;
    if (screen == GAME_SCREEN_SNAKE) snake_reset(now_ms);
    else if (screen == GAME_SCREEN_PONG) pong_reset();
    else if (screen == GAME_SCREEN_DODGER) dodger_reset(now_ms);
}

bool games_is_active(void)
{
    return s_screen != GAME_SCREEN_NONE;
}

const char *games_active_name(void)
{
    switch (s_screen) {
        case GAME_SCREEN_MENU:   return "menu";
        case GAME_SCREEN_SNAKE:  return "snake";
        case GAME_SCREEN_PONG:   return "pong";
        case GAME_SCREEN_DODGER: return "dodger";
        default:                 return "none";
    }
}

bool games_poll(int64_t now_ms, float *out_joy_x, float *out_joy_y, bool *out_joy_connected)
{
    if (!s_joy_ready) {
        if (out_joy_x) *out_joy_x = 0.0f;
        if (out_joy_y) *out_joy_y = 0.0f;
        if (out_joy_connected) *out_joy_connected = false;
        return s_screen != GAME_SCREEN_NONE;
    }

    int raw_x = (int)s_center_x, raw_y = (int)s_center_y;
    adc_oneshot_read(s_adc, JOYSTICK_VRX_CHANNEL, &raw_x);
    adc_oneshot_read(s_adc, JOYSTICK_VRY_CHANNEL, &raw_y);

    float nx = ((float)raw_x - s_center_x) / 1800.0f;
    float ny = ((float)raw_y - s_center_y) / 1800.0f;
    if (nx < -1.0f) nx = -1.0f;
    if (nx > 1.0f) nx = 1.0f;
    if (ny < -1.0f) ny = -1.0f;
    if (ny > 1.0f) ny = 1.0f;
#if JOYSTICK_INVERT_X
    nx = -nx;
#endif
#if JOYSTICK_INVERT_Y
    ny = -ny;
#endif
    if (fabsf(nx) < JOYSTICK_DEADZONE) nx = 0.0f;
    if (fabsf(ny) < JOYSTICK_DEADZONE) ny = 0.0f;
    s_joy_x = nx;
    s_joy_y = ny;

    if (out_joy_x) *out_joy_x = nx;
    if (out_joy_y) *out_joy_y = ny;
    if (out_joy_connected) *out_joy_connected = s_joy_connected;

    // Debounce SW click & hold
    bool sw = (gpio_get_level((gpio_num_t)JOYSTICK_SW_GPIO) == 0);
    if (sw != s_sw_raw) {
        s_sw_raw = sw;
        s_sw_change_ms = now_ms;
    }

    bool clicked = false;
    bool held = false;
    if ((now_ms - s_sw_change_ms) >= 35 && sw != s_sw_stable) {
        s_sw_stable = sw;
        if (sw) {
            s_sw_down_ms = now_ms;
            s_sw_hold_fired = false;
        } else if (!s_sw_hold_fired) {
            clicked = true;
        }
    }
    if (s_sw_stable && !s_sw_hold_fired && (now_ms - s_sw_down_ms) >= JOYSTICK_HOLD_EXIT_MS) {
        s_sw_hold_fired = true;
        held = true;
    }

    // Hold SW anywhere inside arcade -> return to menu (or eyes if already in menu)
    if (held && s_screen != GAME_SCREEN_NONE) {
        if (s_screen == GAME_SCREEN_MENU) {
            s_screen = GAME_SCREEN_NONE;
        } else {
            s_screen = GAME_SCREEN_MENU;
            s_menu_nav_ms = now_ms + 250;
        }
        return s_screen != GAME_SCREEN_NONE;
    }

    // Click SW in Eyes mode -> open Arcade Menu!
    if (s_screen == GAME_SCREEN_NONE) {
        if (clicked) {
            s_screen = GAME_SCREEN_MENU;
            s_menu_idx = 0;
            s_menu_nav_ms = now_ms + 220;
        }
        return s_screen != GAME_SCREEN_NONE;
    }

    // Menu navigation
    if (s_screen == GAME_SCREEN_MENU) {
        if (now_ms >= s_menu_nav_ms) {
            if (s_joy_y > 0.45f) {
                s_menu_idx = (s_menu_idx + 1) % 4;
                s_menu_nav_ms = now_ms + 200;
            } else if (s_joy_y < -0.45f) {
                s_menu_idx = (s_menu_idx + 3) % 4;
                s_menu_nav_ms = now_ms + 200;
            }
        }
        if (clicked) {
            if (s_menu_idx == 0) games_open(GAME_SCREEN_SNAKE, now_ms);
            else if (s_menu_idx == 1) games_open(GAME_SCREEN_PONG, now_ms);
            else if (s_menu_idx == 2) games_open(GAME_SCREEN_DODGER, now_ms);
            else s_screen = GAME_SCREEN_NONE;
        }
        return s_screen != GAME_SCREEN_NONE;
    }

    // Active game tick
    if (s_screen == GAME_SCREEN_SNAKE) snake_update(now_ms, clicked);
    else if (s_screen == GAME_SCREEN_PONG) pong_update(clicked);
    else if (s_screen == GAME_SCREEN_DODGER) dodger_update(now_ms, clicked);

    return true;
}

void games_render(uint8_t *fb, int64_t now_ms)
{
    switch (s_screen) {
        case GAME_SCREEN_MENU:
            menu_render(fb);
            break;
        case GAME_SCREEN_SNAKE:
            snake_render(fb, now_ms);
            break;
        case GAME_SCREEN_PONG:
            pong_render(fb);
            break;
        case GAME_SCREEN_DODGER:
            dodger_render(fb, now_ms);
            break;
        default:
            break;
    }
}

#else

void games_init(int64_t now_ms) { (void)now_ms; }
bool games_poll(int64_t now_ms, float *out_joy_x, float *out_joy_y, bool *out_joy_connected) {
    (void)now_ms;
    if (out_joy_x) *out_joy_x = 0.0f;
    if (out_joy_y) *out_joy_y = 0.0f;
    if (out_joy_connected) *out_joy_connected = false;
    return false;
}
void games_render(uint8_t *fb, int64_t now_ms) { (void)fb; (void)now_ms; }
void games_open(game_screen_t screen, int64_t now_ms) { (void)screen; (void)now_ms; }
bool games_is_active(void) { return false; }
const char *games_active_name(void) { return "none"; }

#endif
