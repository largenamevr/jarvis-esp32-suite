#include <math.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "driver/gpio.h"
#include "driver/i2c_master.h"
#include "driver/uart.h"
#include "esp_err.h"
#include "esp_log.h"
#include "esp_random.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "freertos/task.h"

#include "eyes_config.h"
#if TOUCH_ENABLE
#include "driver/touch_pad.h"
#endif
#include "font5x7.h"
#include "r1_os.h"
#include "bt_audio.h"
#if WIFI_BRIDGE_ENABLE
#include "ai_agent.h"
#include "web_server.h"
#endif

static const char *TAG = "oled_eyes";

#define OLED_PAGES         (OLED_HEIGHT / 8)
#define OLED_BUF_SIZE      (OLED_WIDTH * OLED_PAGES)

static i2c_master_bus_handle_t s_i2c_bus = NULL;
static i2c_master_dev_handle_t s_oled_dev = NULL;
static uint8_t s_fb[OLED_BUF_SIZE];
static volatile bool s_usb_fb_stream = false;
static uint8_t s_tx_buf[OLED_BUF_SIZE + 1];

static esp_err_t ssd1306_write_cmds(const uint8_t *cmds, size_t len)
{
    uint8_t buf[32];
    if (len + 1 > sizeof(buf)) {
        return ESP_ERR_INVALID_SIZE;
    }
    buf[0] = 0x00; // Co = 0, D/C# = 0 (command stream)
    memcpy(&buf[1], cmds, len);
    return i2c_master_transmit(s_oled_dev, buf, len + 1, 100);
}

static esp_err_t ssd1306_init(uint8_t addr)
{
    if (s_oled_dev == NULL) {
        i2c_device_config_t dev_cfg = {
            .dev_addr_length = I2C_ADDR_BIT_LEN_7,
            .device_address = addr,
            .scl_speed_hz = OLED_I2C_FREQ_HZ,
        };
        esp_err_t err = i2c_master_bus_add_device(s_i2c_bus, &dev_cfg, &s_oled_dev);
        if (err != ESP_OK) {
            return err;
        }
    }

    static const uint8_t init_seq[] = {
        0xAE,       // Display OFF
        0xD5, 0x80, // Display clock divide ratio / oscillator freq
        0xA8, (uint8_t)(OLED_HEIGHT - 1), // Multiplex ratio (0x3F for 128x64, 0x1F for 128x32)
        0xD3, 0x00, // Display offset = 0
        0x40,       // Display start line = 0
        0x8D, 0x14, // Enable charge pump
        0x20, 0x00, // Horizontal addressing mode
#if OLED_FLIP_180
        0xA0,       // Segment remap normal (flipped 180)
        0xC0,       // COM scan normal (flipped 180)
#else
        0xA1,       // Segment remap (col 127 mapped to SEG0)
        0xC8,       // COM output scan direction remapped
#endif
        0xDA, (OLED_HEIGHT == 64 ? 0x12 : 0x02), // COM pins config (0x12 for 128x64, 0x02 for 128x32)
        0x81, OLED_CONTRAST, // Contrast (max for vivid blue)
        0xD9, 0xF1, // Pre-charge period
        0xDB, 0x40, // VCOMH deselect level
        0xA4,       // Entire display ON resumes RAM content
#if OLED_INVERT_DISPLAY
        0xA7,       // Inverted display
#else
        0xA6,       // Normal display (not inverted)
#endif
        0x2E,       // Deactivate scroll
        0xAF,       // Display ON
    };

    return ssd1306_write_cmds(init_seq, sizeof(init_seq));
}

static esp_err_t ssd1306_flush(void)
{
    static const uint8_t addr_cmds[] = {
        0x21, 0x00, OLED_WIDTH - 1, // Column address 0..127
        0x22, 0x00, OLED_PAGES - 1, // Page address 0..3
    };
    esp_err_t err = ssd1306_write_cmds(addr_cmds, sizeof(addr_cmds));
    if (err != ESP_OK) {
        return err;
    }

    s_tx_buf[0] = 0x40; // Co = 0, D/C# = 1 (data stream)
    memcpy(&s_tx_buf[1], s_fb, OLED_BUF_SIZE);
    return i2c_master_transmit(s_oled_dev, s_tx_buf, sizeof(s_tx_buf), 100);
}

static inline void fb_clear(void)
{
    memset(s_fb, 0, sizeof(s_fb));
}

static inline void fb_set_pixel_raw(int x, int y, bool on)
{
    if (x < 0 || x >= OLED_WIDTH || y < 0 || y >= OLED_HEIGHT) {
        return;
    }
    int idx = x + (y >> 3) * OLED_WIDTH;
    uint8_t mask = (uint8_t)(1U << (y & 7));
    if (on) {
        s_fb[idx] |= mask;
    } else {
        s_fb[idx] &= (uint8_t)~mask;
    }
}

static void fb_draw_char(int x, int y, char c)
{
    if (c >= 'a' && c <= 'z') c = (char)(c - 'a' + 'A');
    if (c < 32 || c > 95) c = ' ';
    const uint8_t *glyph = FONT5X7[c - 32];
    for (int col = 0; col < 5; col++) {
        uint8_t bits = glyph[col];
        for (int row = 0; row < 7; row++) {
            if (bits & (1U << row)) {
                fb_set_pixel_raw(x + col, y + row, true);
            }
        }
    }
}

static void fb_draw_text(int x, int y, const char *str)
{
    while (*str && x + 5 <= OLED_WIDTH) {
        fb_draw_char(x, y, *str++);
        x += 6;
    }
}

static void draw_stats_hud(uint8_t oled_addr)
{
    char line[64];
    // Top header (rows 0..15)
    fb_draw_text(2, 4, "JARVIS // STATS");
    for (int x = 0; x < OLED_WIDTH; x++) {
        fb_set_pixel_raw(x, 14, true);
    }

    // Blue zone rows 16..63 (4 clean rows)
#if WIFI_BRIDGE_ENABLE
    snprintf(line, sizeof(line), "IP: %s", web_ui_get_ip());
#else
    snprintf(line, sizeof(line), "IP: USB ONLY");
#endif
    fb_draw_text(2, 18, line);

    bool rssi_ok = false;
    int rssi = 0;
#if WIFI_BRIDGE_ENABLE
    rssi = web_ui_get_rssi(&rssi_ok);
#endif
    unsigned long heap_kb = (unsigned long)(esp_get_free_heap_size() / 1024);
    if (rssi_ok) {
        snprintf(line, sizeof(line), "RAM:%luK WIFI:%ddB", heap_kb, rssi);
    } else {
        snprintf(line, sizeof(line), "RAM:%luK WIFI:--", heap_kb);
    }
    fb_draw_text(2, 30, line);

    int64_t up_s = esp_timer_get_time() / 1000000;
    snprintf(line, sizeof(line), "UP:%lldM%02lldS I2C:%02X",
             (long long)(up_s / 60), (long long)(up_s % 60), (unsigned)oled_addr);
    fb_draw_text(2, 42, line);

#if WIFI_BRIDGE_ENABLE
    snprintf(line, sizeof(line), "AI:%s", ai_agent_get_model());
#else
    snprintf(line, sizeof(line), "OLED:%dx%d WIFI+USB", OLED_WIDTH, OLED_HEIGHT);
#endif
    fb_draw_text(2, 54, line);
}

static inline void fb_set_pixel(int x, int y, bool on)
{
    if (x < 0 || x >= OLED_WIDTH || y < 0 || y >= OLED_HEIGHT) {
        return;
    }
#if OLED_BLUE_ZONE_ONLY
    if (on && y < OLED_BLUE_ZONE_TOP_Y) {
        return; // Keep all lit pixels strictly inside the blue band
    }
#endif
    int idx = x + (y >> 3) * OLED_WIDTH;
    uint8_t mask = (uint8_t)(1U << (y & 7));
    if (on) {
        s_fb[idx] |= mask;
    } else {
        s_fb[idx] &= (uint8_t)~mask;
    }
}

static void fb_fill_rounded_rect(int x, int y, int w, int h, int r, bool on)
{
    if (w <= 0 || h <= 0) {
        return;
    }
    if (r < 0) {
        r = 0;
    }
    if (r * 2 > w) {
        r = w / 2;
    }
    if (r * 2 > h) {
        r = h / 2;
    }

    for (int py = 0; py < h; py++) {
        for (int px = 0; px < w; px++) {
            bool inside = true;
            int dx = 0;
            int dy = 0;
            if (px < r && py < r) {
                dx = r - 1 - px;
                dy = r - 1 - py;
                inside = (dx * dx + dy * dy) <= (r * r);
            } else if (px >= w - r && py < r) {
                dx = px - (w - r);
                dy = r - 1 - py;
                inside = (dx * dx + dy * dy) <= (r * r);
            } else if (px < r && py >= h - r) {
                dx = r - 1 - px;
                dy = py - (h - r);
                inside = (dx * dx + dy * dy) <= (r * r);
            } else if (px >= w - r && py >= h - r) {
                dx = px - (w - r);
                dy = py - (h - r);
                inside = (dx * dx + dy * dy) <= (r * r);
            }

            if (inside) {
                fb_set_pixel(x + px, y + py, on);
            }
        }
    }
}

typedef struct {
    float cx;         // Center X
    float cy;         // Center Y
    float w;          // Width
    float h;          // Height
    float radius;     // Corner radius (Cozmo squircle ~8px, Surprised ~12px)
    float happy;      // 0.0 .. 1.0 (bottom concave arch for Happy / Glee)
    float top_lid;    // 0.0 .. 0.90 (flat top eyelid cut for Focused / Bored / Sleepy)
    float bot_lid;    // 0.0 .. 0.60 (flat bottom eyelid cut)
    float top_slope;  // -1.0 .. +1.0 (+ = Sad/Worried outer droop, - = Angry/Furious inner V)
} eye_state_t;

static float lerpf(float a, float b, float t)
{
    return a + (b - a) * t;
}

static void lerp_eye(eye_state_t *cur, const eye_state_t *tgt, float speed)
{
    cur->cx = lerpf(cur->cx, tgt->cx, speed);
    cur->cy = lerpf(cur->cy, tgt->cy, speed);
    cur->w = lerpf(cur->w, tgt->w, speed);
    cur->h = lerpf(cur->h, tgt->h, speed);
    cur->radius = lerpf(cur->radius, tgt->radius, speed);
    cur->happy = lerpf(cur->happy, tgt->happy, speed);
    cur->top_lid = lerpf(cur->top_lid, tgt->top_lid, speed);
    cur->bot_lid = lerpf(cur->bot_lid, tgt->bot_lid, speed);
    cur->top_slope = lerpf(cur->top_slope, tgt->top_slope, speed);
}

static void draw_eye(const eye_state_t *e, bool is_right)
{
    int w = (int)roundf(e->w);
    int h = (int)roundf(e->h);
    if (w < 2) w = 2;
    if (h < 2) h = 2;

    int x = (int)roundf(e->cx - w * 0.5f);
    int y = (int)roundf(e->cy - h * 0.5f);
#if EYE_SHAPE_ROUND
    int r = (w < h ? w : h) / 2;
#else
    int r = (int)roundf(e->radius);
#endif

    fb_fill_rounded_rect(x, y, w, h, r, true);
#if !EYE_FILLED
    if (w > 6 && h > 6) {
        fb_fill_rounded_rect(x + 2, y + 2, w - 4, h - 4, r > 2 ? r - 2 : 0, false);
    }
#endif

    // Cozmo top eyelid + sloped brow mask (Sad/Worried outer drop, Angry/Furious inner V, Bored/Sleepy flat)
    if (e->top_lid > 0.02f || fabsf(e->top_slope) > 0.02f) {
        float denom = (w > 1) ? (float)(w - 1) : 1.0f;
        for (int px = 0; px < w; px++) {
            // u = 0.0 on inner (nose) edge, 1.0 on outer edge
            float u = is_right ? ((float)px / denom) : (1.0f - (float)px / denom);
            float slope_frac = (e->top_slope >= 0.0f)
                ? (e->top_slope * 0.58f * u)
                : ((-e->top_slope) * 0.58f * (1.0f - u));
            int cut = (int)roundf(h * (e->top_lid + slope_frac));
            if (cut > h - 3) cut = h - 3;
            for (int py = 0; py < cut; py++) {
                fb_set_pixel(x + px, y + py, false);
            }
        }
    }

    // Cozmo bottom flat eyelid mask
    if (e->bot_lid > 0.02f) {
        int cut = (int)roundf(h * e->bot_lid);
        if (cut > h - 3) cut = h - 3;
        for (int py = h - cut; py < h; py++) {
            for (int px = 0; px < w; px++) {
                fb_set_pixel(x + px, y + py, false);
            }
        }
    }

    // Cozmo Happy / Glee concave bottom arch cutout
    if (e->happy > 0.04f) {
        int cut_h = (int)roundf(h * 0.62f * e->happy);
        float half_w = w * 0.5f;
        for (int px = 0; px < w; px++) {
            float nx = (px - half_w) / (half_w > 1.0f ? half_w : 1.0f);
            float arch = 1.0f - nx * nx;
            int col_cut = (int)roundf(cut_h * arch);
            for (int py = h - col_cut; py < h + 1; py++) {
                fb_set_pixel(x + px, y + py, false);
            }
        }
    }
}

static void draw_cozmo_blink_line(const eye_state_t *l, const eye_state_t *r)
{
    int x0 = (int)roundf(l->cx - l->w * 0.5f) - 2;
    int x1 = (int)roundf(r->cx + r->w * 0.5f) + 2;
    int cy = (int)roundf((l->cy + r->cy) * 0.5f);
    for (int px = x0; px <= x1; px++) {
        fb_set_pixel(px, cy, true);
        fb_set_pixel(px, cy + 1, true);
    }
}

static uint32_t rand_range(uint32_t min_val, uint32_t max_val)
{
    if (max_val <= min_val) {
        return min_val;
    }
    return min_val + (esp_random() % (max_val - min_val + 1));
}

static uint8_t i2c_init_and_find_oled(void)
{
    i2c_master_bus_config_t bus_cfg = {
        .clk_source = I2C_CLK_SRC_DEFAULT,
        .i2c_port = OLED_I2C_PORT,
        .scl_io_num = OLED_SCL_GPIO,
        .sda_io_num = OLED_SDA_GPIO,
        .glitch_ignore_cnt = 7,
        .flags.enable_internal_pullup = true,
    };
    ESP_ERROR_CHECK(i2c_new_master_bus(&bus_cfg, &s_i2c_bus));

    // Scan common OLED addresses first (0x3C, then 0x3D)
    const uint8_t preferred[] = {0x3C, 0x3D};
    for (size_t i = 0; i < sizeof(preferred); i++) {
        if (i2c_master_probe(s_i2c_bus, preferred[i], 50) == ESP_OK) {
            ESP_LOGI(TAG, "Found SSD1306 OLED at I2C address 0x%02X", preferred[i]);
            return preferred[i];
        }
    }

    // Full bus scan for diagnostics if not found at 0x3C/0x3D
    ESP_LOGW(TAG, "No OLED found at 0x3C or 0x3D; scanning I2C bus (SDA=%d, SCL=%d)...",
             OLED_SDA_GPIO, OLED_SCL_GPIO);
    for (uint8_t addr = 0x08; addr < 0x78; addr++) {
        if (i2c_master_probe(s_i2c_bus, addr, 25) == ESP_OK) {
            ESP_LOGI(TAG, "Found I2C device at 0x%02X", addr);
        }
    }

    // Default to 0x3C anyway so it works immediately once plugged in
    return 0x3C;
}

typedef enum {
    EYE_MODE_IDLE = 0,
    EYE_MODE_LISTENING,
    EYE_MODE_THINKING,
    EYE_MODE_SPEAKING,
    EYE_MODE_TOOL,
    EYE_MODE_HAPPY,
    EYE_MODE_CONCERNED,
    EYE_MODE_ALERT,
    EYE_MODE_SLEEP,
    EYE_MODE_ANGRY,
    EYE_MODE_SCARED,
    EYE_MODE_CURIOUS,
} jarvis_eye_mode_t;

typedef struct {
    jarvis_eye_mode_t mode;
    int64_t mode_since_ms;
    int64_t last_rx_ms;
    bool has_gaze_override;
    float gaze_dx;
    float gaze_dy;
    bool trigger_blink;
    bool trigger_wink;
} jarvis_ctrl_t;

static float clampf(float v, float lo, float hi)
{
    if (v < lo) return lo;
    if (v > hi) return hi;
    return v;
}

#if JARVIS_SERIAL_ENABLE
static char s_rx_line[768];
static size_t s_rx_len = 0;

static void jarvis_uart_init(void)
{
    const uart_config_t cfg = {
        .baud_rate = JARVIS_UART_BAUD,
        .data_bits = UART_DATA_8_BITS,
        .parity = UART_PARITY_DISABLE,
        .stop_bits = UART_STOP_BITS_1,
        .flow_ctrl = UART_HW_FLOWCTRL_DISABLE,
        .source_clk = UART_SCLK_DEFAULT,
    };
    if (!uart_is_driver_installed(JARVIS_UART_PORT)) {
        // 2048-byte TX ring buffer so J:FB never blocks the 60 FPS animation loop!
        ESP_ERROR_CHECK(uart_driver_install(JARVIS_UART_PORT, 1024, 2048, 0, NULL, 0));
    }
    ESP_ERROR_CHECK(uart_param_config(JARVIS_UART_PORT, &cfg));
}

static void jarvis_uart_reply(const char *msg)
{
    uart_write_bytes(JARVIS_UART_PORT, msg, strlen(msg));
}

static jarvis_eye_mode_t parse_eye_mode(const char *name)
{
    if (strcmp(name, "listening") == 0 || strcmp(name, "surprised") == 0 || strcmp(name, "awe") == 0) return EYE_MODE_LISTENING;
    if (strcmp(name, "thinking") == 0 || strcmp(name, "skeptic") == 0) return EYE_MODE_THINKING;
    if (strcmp(name, "speaking") == 0) return EYE_MODE_SPEAKING;
    if (strcmp(name, "tool") == 0 || strcmp(name, "focused") == 0 || strcmp(name, "squint") == 0 || strcmp(name, "determined") == 0) return EYE_MODE_TOOL;
    if (strcmp(name, "happy") == 0 || strcmp(name, "glee") == 0 || strcmp(name, "hype") == 0) return EYE_MODE_HAPPY;
    if (strcmp(name, "concerned") == 0 || strcmp(name, "sad") == 0 || strcmp(name, "worried") == 0 || strcmp(name, "error") == 0 || strcmp(name, "upset") == 0) return EYE_MODE_CONCERNED;
    if (strcmp(name, "angry") == 0 || strcmp(name, "furious") == 0) return EYE_MODE_ANGRY;
    if (strcmp(name, "scared") == 0) return EYE_MODE_SCARED;
    if (strcmp(name, "curious") == 0 || strcmp(name, "suspicious") == 0) return EYE_MODE_CURIOUS;
    if (strcmp(name, "alert") == 0 || strcmp(name, "remind") == 0) return EYE_MODE_ALERT;
    if (strcmp(name, "sleep") == 0 || strcmp(name, "sleepy") == 0 || strcmp(name, "bored") == 0 || strcmp(name, "annoyed") == 0 || strcmp(name, "unimpressed") == 0 || strcmp(name, "off") == 0) return EYE_MODE_SLEEP;
    return EYE_MODE_IDLE;
}

static const char *eye_mode_name(jarvis_eye_mode_t mode)
{
    switch (mode) {
        case EYE_MODE_LISTENING: return "listening";
        case EYE_MODE_THINKING:  return "thinking";
        case EYE_MODE_SPEAKING:  return "speaking";
        case EYE_MODE_TOOL:      return "tool";
        case EYE_MODE_HAPPY:     return "happy";
        case EYE_MODE_CONCERNED: return "concerned";
        case EYE_MODE_ANGRY:     return "angry";
        case EYE_MODE_SCARED:    return "scared";
        case EYE_MODE_CURIOUS:   return "curious";
        case EYE_MODE_ALERT:     return "alert";
        case EYE_MODE_SLEEP:     return "sleep";
        case EYE_MODE_IDLE:
        default:                 return "idle";
    }
}

static void jarvis_handle_line_reply(char *line, jarvis_ctrl_t *ctrl, int64_t now_ms,
                                     char *reply_buf, size_t reply_len)
{
    // Strip trailing CR/LF/spaces
    size_t n = strlen(line);
    while (n > 0 && (line[n - 1] == '\r' || line[n - 1] == '\n' || line[n - 1] == ' ' || line[n - 1] == '\t')) {
        line[--n] = '\0';
    }
    if (strncmp(line, "J:", 2) != 0) {
        if (reply_buf && reply_len > 0) snprintf(reply_buf, reply_len, "J:ERR expected J: prefix");
        return;
    }

    const char *cmd = line + 2;
    ctrl->last_rx_ms = now_ms;

    if (strcmp(cmd, "PING") == 0) {
        if (reply_buf && reply_len > 0) snprintf(reply_buf, reply_len, "J:PONG esp32-oled-eyes\n");
    } else if (strncmp(cmd, "BAUD ", 5) == 0) {
        int baud = atoi(cmd + 5);
        if (baud == 115200 || baud == 460800 || baud == 921600) {
#if JARVIS_SERIAL_ENABLE
            uart_wait_tx_done(JARVIS_UART_PORT, pdMS_TO_TICKS(50));
            uart_set_baudrate(JARVIS_UART_PORT, (uint32_t)baud);
#endif
            if (reply_buf && reply_len > 0) snprintf(reply_buf, reply_len, "J:OK baud=%d\n", baud);
        }
    } else if (strncmp(cmd, "STREAM ", 7) == 0) {
        s_usb_fb_stream = (atoi(cmd + 7) != 0);
        if (reply_buf && reply_len > 0) snprintf(reply_buf, reply_len, "J:OK stream=%d\n", s_usb_fb_stream ? 1 : 0);
    } else if (strcmp(cmd, "FB") == 0) {
        // Fast RLE-hex dump of the exact 1024-byte physical OLED framebuffer (heap-allocated, 0 static DRAM)
        static const char HEX[] = "0123456789ABCDEF";
        char *line_out = (char *)malloc(4128);
        if (line_out) {
            size_t pos = 0;
            line_out[pos++] = 'J'; line_out[pos++] = ':'; line_out[pos++] = 'F'; line_out[pos++] = 'B'; line_out[pos++] = ' ';
            size_t i = 0;
            while (i < OLED_BUF_SIZE && pos + 6 < 4128) {
                uint8_t val = s_fb[i];
                uint8_t run = 1;
                while (i + run < OLED_BUF_SIZE && s_fb[i + run] == val && run < 255) run++;
                line_out[pos++] = HEX[(run >> 4) & 0xF];
                line_out[pos++] = HEX[run & 0xF];
                line_out[pos++] = HEX[(val >> 4) & 0xF];
                line_out[pos++] = HEX[val & 0xF];
                i += run;
            }
            line_out[pos++] = '\n';
            if (reply_buf && reply_len > 0) {
                size_t copy = (pos < reply_len - 1) ? pos : (reply_len - 1);
                memcpy(reply_buf, line_out, copy);
                reply_buf[copy] = '\0';
            } else {
#if JARVIS_SERIAL_ENABLE
                uart_write_bytes(JARVIS_UART_PORT, line_out, pos);
#endif
            }
            free(line_out);
        }
    } else if (strcmp(cmd, "FB64") == 0) {
        // Fixed 1368-char Base64 dump (fits inside 2048B UART TX buffer AND BT SPP, zero truncation!)
        static const char B64[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        char *dst = (reply_buf && reply_len >= 1380) ? reply_buf : (char *)malloc(1400);
        if (dst) {
            size_t pos = 0;
            memcpy(dst, "J:FB64 ", 7);
            pos = 7;
            for (size_t i = 0; i < OLED_BUF_SIZE; i += 3) {
                uint32_t a = s_fb[i];
                uint32_t b = (i + 1 < OLED_BUF_SIZE) ? s_fb[i + 1] : 0;
                uint32_t c = (i + 2 < OLED_BUF_SIZE) ? s_fb[i + 2] : 0;
                uint32_t triple = (a << 16) | (b << 8) | c;
                dst[pos++] = B64[(triple >> 18) & 0x3F];
                dst[pos++] = B64[(triple >> 12) & 0x3F];
                dst[pos++] = (i + 1 < OLED_BUF_SIZE) ? B64[(triple >> 6) & 0x3F] : '=';
                dst[pos++] = (i + 2 < OLED_BUF_SIZE) ? B64[triple & 0x3F] : '=';
            }
            dst[pos++] = '\n';
            dst[pos] = '\0';
            if (dst != reply_buf) {
#if JARVIS_SERIAL_ENABLE
                uart_write_bytes(JARVIS_UART_PORT, dst, pos);
#endif
                free(dst);
            }
        }
    } else if (strncmp(cmd, "MEM_RES ", 8) == 0) {
#if WIFI_BRIDGE_ENABLE
        ai_agent_on_usb_mem_response(cmd + 8);
#endif
    } else if (strncmp(cmd, "AI_RES ", 7) == 0) {
#if WIFI_BRIDGE_ENABLE
        ai_agent_on_usb_ai_response(cmd + 7);
#endif
    } else if (strcmp(cmd, "AUTO") == 0) {
        ctrl->mode = EYE_MODE_IDLE;
        ctrl->has_gaze_override = false;
        ctrl->mode_since_ms = now_ms;
        if (reply_buf && reply_len > 0) snprintf(reply_buf, reply_len, "J:OK idle\n");
    } else if (strcmp(cmd, "BLINK") == 0) {
        ctrl->trigger_blink = true;
        if (reply_buf && reply_len > 0) snprintf(reply_buf, reply_len, "J:OK blink\n");
    } else if (strcmp(cmd, "WINK") == 0) {
        ctrl->trigger_wink = true;
        if (reply_buf && reply_len > 0) snprintf(reply_buf, reply_len, "J:OK wink\n");
    } else if (strncmp(cmd, "STATE ", 6) == 0) {
        const char *state = cmd + 6;
        jarvis_eye_mode_t next = parse_eye_mode(state);
        if (next != ctrl->mode) {
            ctrl->mode = next;
            ctrl->mode_since_ms = now_ms;
        }
        ctrl->has_gaze_override = false;
        if (reply_buf && reply_len > 0) snprintf(reply_buf, reply_len, "J:OK %s\n", eye_mode_name(next));
    } else if (strncmp(cmd, "BACKEND ", 8) == 0) {
#if WIFI_BRIDGE_ENABLE
        ai_agent_set_backend(cmd + 8);
        if (reply_buf && reply_len > 0) snprintf(reply_buf, reply_len, "J:OK backend %s\n", ai_agent_get_backend());
#else
        if (reply_buf && reply_len > 0) snprintf(reply_buf, reply_len, "J:ERR wifi disabled\n");
#endif
    } else if (strncmp(cmd, "BUDDY ", 6) == 0) {
        if (strcmp(cmd + 6, "cozmo") == 0) r1_os_set_buddy(R1_BUDDY_COZMO);
        else r1_os_set_buddy(R1_BUDDY_RABBIT);
        if (reply_buf && reply_len > 0) snprintf(reply_buf, reply_len, "J:OK buddy %s\n", r1_os_get_buddy() == R1_BUDDY_RABBIT ? "rabbit" : "cozmo");
    } else if (strncmp(cmd, "CARD ", 5) == 0) {
        int c = atoi(cmd + 5);
        r1_os_set_card((r1_card_t)c, now_ms);
        if (reply_buf && reply_len > 0) snprintf(reply_buf, reply_len, "J:OK card %d\n", (int)r1_os_get_card());
    } else if (strncmp(cmd, "TEXT ", 5) == 0) {
        r1_os_set_reply(cmd + 5);
        r1_os_set_card(R1_CARD_VOICE_AI, now_ms);
        if (reply_buf && reply_len > 0) snprintf(reply_buf, reply_len, "J:OK text\n");
    } else if (strncmp(cmd, "DLAM_STEP ", 10) == 0) {
        r1_os_dlam_set_status(cmd + 10, true, now_ms);
        ctrl->mode = EYE_MODE_TOOL;
        ctrl->mode_since_ms = now_ms;
        ctrl->last_rx_ms = now_ms;
        if (reply_buf && reply_len > 0) snprintf(reply_buf, reply_len, "J:OK dlam_step\n");
    } else if (strncmp(cmd, "DLAM_DONE ", 10) == 0) {
        r1_os_dlam_set_status(cmd + 10, false, now_ms);
        r1_os_set_reply(cmd + 10);
        ctrl->mode = EYE_MODE_HAPPY;
        ctrl->mode_since_ms = now_ms;
        ctrl->last_rx_ms = now_ms;
        bt_audio_play_chime(988, 160);
        if (reply_buf && reply_len > 0) snprintf(reply_buf, reply_len, "J:OK dlam_done\n");
    } else if (strncmp(cmd, "BT ", 3) == 0) {
        const char *sub = cmd + 3;
        if (strcmp(sub, "scan") == 0) {
            bt_audio_start_scan();
            r1_os_set_card(R1_CARD_BT, now_ms);
        } else if (strncmp(sub, "connect ", 8) == 0) {
            bt_audio_connect_mac(sub + 8, NULL);
        } else if (strcmp(sub, "disconnect") == 0) {
            bt_audio_disconnect(false);
        } else if (strcmp(sub, "forget") == 0) {
            bt_audio_disconnect(true);
        } else if (strcmp(sub, "chime") == 0) {
            bt_audio_play_chime(880, 180);
        }
        if (reply_buf && reply_len > 0) snprintf(reply_buf, reply_len, "J:OK bt\n");
    } else if (strncmp(cmd, "GAZE ", 5) == 0) {
        float dx = 0.0f, dy = 0.0f;
        if (sscanf(cmd + 5, "%f %f", &dx, &dy) == 2) {
            ctrl->gaze_dx = clampf(dx, -14.0f, 14.0f);
            ctrl->gaze_dy = clampf(dy, -5.0f, 5.0f);
            ctrl->has_gaze_override = true;
            if (reply_buf && reply_len > 0) snprintf(reply_buf, reply_len, "J:OK gaze\n");
        } else if (reply_buf && reply_len > 0) {
            snprintf(reply_buf, reply_len, "J:ERR gaze args\n");
        }
    } else if (reply_buf && reply_len > 0) {
        snprintf(reply_buf, reply_len, "J:ERR unknown\n");
    }
}

static void jarvis_handle_line(char *line, jarvis_ctrl_t *ctrl, int64_t now_ms)
{
    char reply[64] = {0};
    jarvis_handle_line_reply(line, ctrl, now_ms, reply, sizeof(reply));
    if (reply[0] != '\0') {
        jarvis_uart_reply(reply);
    }
}

static void jarvis_uart_poll(jarvis_ctrl_t *ctrl, int64_t now_ms)
{
    uint8_t buf[64];
    int len = uart_read_bytes(JARVIS_UART_PORT, buf, sizeof(buf), 0);
    for (int i = 0; i < len; i++) {
        char c = (char)buf[i];
        if (c == '\n' || c == '\r') {
            if (s_rx_len > 0) {
                s_rx_line[s_rx_len] = '\0';
                jarvis_handle_line(s_rx_line, ctrl, now_ms);
                s_rx_len = 0;
            }
        } else if (s_rx_len + 1 < sizeof(s_rx_line)) {
            s_rx_line[s_rx_len++] = c;
        } else {
            // Line overflow: reset buffer cleanly
            s_rx_len = 0;
        }
    }
}
#endif

#if BUTTON_ENABLE
typedef struct {
    bool raw_state;
    bool stable_state;
    bool hold_fired;
    int64_t last_change_ms;
    int64_t press_start_ms;
} button_state_t;

static volatile uint32_t s_button_seq = 0;
static char s_button_last_event[16] = "none";
static int64_t s_stats_until_ms = 0;

static bool button_read_pressed(void)
{
    int level_d18 = gpio_get_level((gpio_num_t)BUTTON_GPIO);
    bool d18_pressed = BUTTON_ACTIVE_LOW ? (level_d18 == 0) : (level_d18 != 0);
    bool boot_pressed = (gpio_get_level(GPIO_NUM_0) == 0);
    return d18_pressed || boot_pressed;
}

static void button_init(button_state_t *btn, int64_t now_ms)
{
    gpio_config_t io_cfg = {
        .pin_bit_mask = (1ULL << BUTTON_GPIO),
        .mode = GPIO_MODE_INPUT,
        .pull_up_en = BUTTON_ACTIVE_LOW ? GPIO_PULLUP_ENABLE : GPIO_PULLUP_DISABLE,
        .pull_down_en = BUTTON_ACTIVE_LOW ? GPIO_PULLDOWN_DISABLE : GPIO_PULLDOWN_ENABLE,
        .intr_type = GPIO_INTR_DISABLE,
    };
    ESP_ERROR_CHECK(gpio_config(&io_cfg));

    // Also enable onboard BOOT button (GPIO 0, active-low with pull-up)
    gpio_config_t boot_cfg = {
        .pin_bit_mask = (1ULL << GPIO_NUM_0),
        .mode = GPIO_MODE_INPUT,
        .pull_up_en = GPIO_PULLUP_ENABLE,
        .pull_down_en = GPIO_PULLDOWN_DISABLE,
        .intr_type = GPIO_INTR_DISABLE,
    };
    ESP_ERROR_CHECK(gpio_config(&boot_cfg));

    bool pressed = button_read_pressed();
    btn->raw_state = pressed;
    btn->stable_state = pressed;
    btn->hold_fired = false;
    btn->last_change_ms = now_ms;
    btn->press_start_ms = now_ms;
}

static void button_emit(const char *ev)
{
    if (strcmp(ev, "press") == 0 || strcmp(ev, "hold") == 0) {
        strncpy(s_button_last_event, ev, sizeof(s_button_last_event) - 1);
        s_button_last_event[sizeof(s_button_last_event) - 1] = '\0';
        s_button_seq++;
    }
    char msg[32];
    int n = snprintf(msg, sizeof(msg), "J:BTN %s\n", ev);
    if (n > 0) {
#if JARVIS_SERIAL_ENABLE
        uart_write_bytes(JARVIS_UART_PORT, msg, (size_t)n);
#endif
    }
}

static void button_poll(button_state_t *btn, jarvis_ctrl_t *ctrl, int64_t now_ms)
{
    bool raw = button_read_pressed();
    if (raw != btn->raw_state) {
        btn->raw_state = raw;
        btn->last_change_ms = now_ms;
    }

    if ((now_ms - btn->last_change_ms) >= BUTTON_DEBOUNCE_MS && raw != btn->stable_state) {
        btn->stable_state = raw;
        if (raw) {
            btn->press_start_ms = now_ms;
            btn->hold_fired = false;
            button_emit("down");
            // Immediate visual feedback: perk eyes up while button is held
            ctrl->last_rx_ms = now_ms;
            if (ctrl->mode == EYE_MODE_IDLE) {
                ctrl->mode = EYE_MODE_LISTENING;
                ctrl->mode_since_ms = now_ms;
            }
        } else {
            if (!btn->hold_fired) {
                r1_card_t cur = r1_os_get_card();
                if (cur == R1_CARD_DLAM) {
                    r1_os_dlam_next_item();
                } else if (cur == R1_CARD_BT) {
                    r1_os_bt_next_item();
                } else {
                    bool consumed = r1_os_on_button_press(now_ms);
                    if (!consumed) {
                        button_emit("press");
                        ctrl->trigger_wink = true;
                    }
                }
            }
            button_emit("up");
        }
    }

    if (btn->stable_state && !btn->hold_fired && (now_ms - btn->press_start_ms) >= BUTTON_LONG_PRESS_MS) {
        btn->hold_fired = true;
        button_emit("hold");
        r1_os_set_card(R1_CARD_SYSTEM, now_ms);
        ctrl->last_rx_ms = now_ms;
    }
}
#endif

#if NAV_BUTTONS_ENABLE
typedef struct {
    gpio_num_t gpio;
    bool raw;
    bool stable;
    bool hold_fired;
    int64_t change_ms;
    int64_t down_ms;
} nav_btn_t;

typedef struct {
    nav_btn_t left;
    nav_btn_t right;
    volatile uint32_t left_clicks;
    volatile uint32_t right_clicks;
    volatile uint32_t left_holds;
    volatile uint32_t right_holds;
} nav_buttons_t;

static nav_buttons_t s_nav_btns;

static void nav_emit(const char *ev)
{
    char msg[32];
    int n = snprintf(msg, sizeof(msg), "J:NAV %s\n", ev);
    if (n > 0) {
#if JARVIS_SERIAL_ENABLE
        uart_write_bytes(JARVIS_UART_PORT, msg, (size_t)n);
#endif
    }
}

static void nav_btn_init_one(nav_btn_t *b, gpio_num_t pin, int64_t now_ms)
{
    // Reset pin out of RTC/touch/analog mux into clean digital GPIO mode first!
    gpio_reset_pin(pin);
    gpio_config_t cfg = {
        .pin_bit_mask = (1ULL << pin),
        .mode = GPIO_MODE_INPUT,
        .pull_up_en = GPIO_PULLUP_ENABLE,
        .pull_down_en = GPIO_PULLDOWN_DISABLE,
        .intr_type = GPIO_INTR_DISABLE,
    };
    ESP_ERROR_CHECK(gpio_config(&cfg));
    vTaskDelay(pdMS_TO_TICKS(5));
    bool pressed = (gpio_get_level(pin) == 0);
    b->gpio = pin;
    b->raw = pressed;
    b->stable = pressed;
    b->hold_fired = false;
    b->change_ms = now_ms;
    b->down_ms = now_ms;
    ESP_LOGI(TAG, "Nav pin GPIO%d initial level=%d (%s)", (int)pin, pressed ? 0 : 1, pressed ? "LOW/SHORTED?" : "HIGH/OK");
}

static void nav_btn_poll_one(nav_btn_t *b, int64_t now_ms, bool *out_click, bool *out_hold)
{
    *out_click = false;
    *out_hold = false;
    bool raw = (gpio_get_level(b->gpio) == 0);
    if (raw != b->raw) {
        b->raw = raw;
        b->change_ms = now_ms;
    }
    if ((now_ms - b->change_ms) >= NAV_DEBOUNCE_MS && raw != b->stable) {
        b->stable = raw;
        if (raw) {
            b->down_ms = now_ms;
            b->hold_fired = false;
        } else if (!b->hold_fired) {
            *out_click = true;
        }
    }
    if (b->stable && !b->hold_fired && (now_ms - b->down_ms) >= NAV_HOLD_MS) {
        b->hold_fired = true;
        *out_hold = true;
    }
}

// Dedicated 10ms FreeRTOS task so fast taps are NEVER missed during OLED I2C flushes!
static void nav_buttons_task(void *arg)
{
    nav_buttons_t *nb = (nav_buttons_t *)arg;
    while (1) {
        int64_t now_ms = esp_timer_get_time() / 1000;
        bool lc = false, lh = false, rc = false, rh = false;
        nav_btn_poll_one(&nb->left, now_ms, &lc, &lh);
        nav_btn_poll_one(&nb->right, now_ms, &rc, &rh);
        if (lc) nb->left_clicks++;
        if (lh) nb->left_holds++;
        if (rc) nb->right_clicks++;
        if (rh) nb->right_holds++;
        vTaskDelay(pdMS_TO_TICKS(10));
    }
}

static void nav_buttons_init(nav_buttons_t *nb, int64_t now_ms)
{
    memset(nb, 0, sizeof(*nb));
    nav_btn_init_one(&nb->left, (gpio_num_t)NAV_LEFT_GPIO, now_ms);
    nav_btn_init_one(&nb->right, (gpio_num_t)NAV_RIGHT_GPIO, now_ms);
    xTaskCreate(nav_buttons_task, "nav_btns", 2048, nb, 6, NULL);
    ESP_LOGI(TAG, "R1 Nav buttons task (10ms) ready: LEFT=GPIO%d (D%d), RIGHT=GPIO%d (D%d)",
             NAV_LEFT_GPIO, NAV_LEFT_GPIO, NAV_RIGHT_GPIO, NAV_RIGHT_GPIO);
}

static void nav_buttons_poll(nav_buttons_t *nb, jarvis_ctrl_t *ctrl, int64_t now_ms)
{
    static uint32_t seen_lc = 0, seen_rc = 0, seen_lh = 0, seen_rh = 0;

    while (seen_lc != nb->left_clicks) {
        seen_lc++;
        nav_emit("left");
        r1_os_prev_card(now_ms);
    }
    while (seen_rc != nb->right_clicks) {
        seen_rc++;
        nav_emit("right");
        r1_os_next_card(now_ms);
    }
    while (seen_lh != nb->left_holds) {
        seen_lh++;
        nav_emit("left_hold");
        r1_os_set_buddy(r1_os_get_buddy() == R1_BUDDY_RABBIT ? R1_BUDDY_COZMO : R1_BUDDY_RABBIT);
        r1_os_set_card(R1_CARD_COMPANION, now_ms);
    }
    while (seen_rh != nb->right_holds) {
        seen_rh++;
        nav_emit("right_hold");
        bool consumed = r1_os_on_button_press(now_ms);
        if (!consumed) {
#if BUTTON_ENABLE
            button_emit("press");
#endif
            ctrl->mode = EYE_MODE_LISTENING;
            ctrl->mode_since_ms = now_ms;
            ctrl->last_rx_ms = now_ms;
        }
    }
}
#endif

#if TOUCH_ENABLE
typedef struct {
    bool ok;
    bool raw_touched;
    bool stable_touched;
    bool hold_fired;
    float baseline;
    uint16_t last_val;
    int64_t last_change_ms;
    int64_t touch_start_ms;
    int64_t last_tap_ms;
    int64_t reaction_until_ms;
    int tap_streak;
} touch_state_t;

static void touch_emit(const char *ev, uint16_t val, float base)
{
    char msg[64];
    int n = snprintf(msg, sizeof(msg), "J:TOUCH %s %u %.0f\n", ev, (unsigned)val, base);
    if (n > 0) {
#if JARVIS_SERIAL_ENABLE
        uart_write_bytes(JARVIS_UART_PORT, msg, (size_t)n);
#endif
    }
}

static void touch_init(touch_state_t *ts, int64_t now_ms)
{
    memset(ts, 0, sizeof(*ts));
    if (touch_pad_init() != ESP_OK) {
        ESP_LOGW(TAG, "touch_pad_init failed");
        return;
    }
    touch_pad_set_voltage(TOUCH_HVOLT_2V7, TOUCH_LVOLT_0V5, TOUCH_HVOLT_ATTEN_1V);
    if (touch_pad_config(TOUCH_PAD_CHANNEL, 0) != ESP_OK) {
        ESP_LOGW(TAG, "touch_pad_config(D4) failed");
        return;
    }
    if (touch_pad_filter_start(10) != ESP_OK) {
        ESP_LOGW(TAG, "touch_pad_filter_start failed");
        return;
    }

    // Calibrate baseline over 12 samples so bare pin, wire, or foil pad all work
    uint32_t sum = 0;
    int samples = 0;
    for (int i = 0; i < 12; i++) {
        uint16_t v = 0;
        vTaskDelay(pdMS_TO_TICKS(10));
        if (touch_pad_read_filtered(TOUCH_PAD_CHANNEL, &v) == ESP_OK && v > 0) {
            sum += v;
            samples++;
        }
    }
    if (samples == 0) {
        ESP_LOGW(TAG, "Capacitive touch on D4 returned 0 samples");
        return;
    }
    ts->baseline = (float)sum / (float)samples;
    ts->last_val = (uint16_t)(ts->baseline + 0.5f);
    ts->last_change_ms = now_ms;
    ts->ok = true;
    ESP_LOGI(TAG, "Capacitive touch ready on GPIO4 (D4 / TOUCH0), baseline=%.0f", ts->baseline);
}

static void touch_poll(touch_state_t *ts, jarvis_ctrl_t *ctrl, int64_t now_ms)
{
    if (!ts->ok) return;

    uint16_t val = 0;
    if (touch_pad_read_filtered(TOUCH_PAD_CHANNEL, &val) != ESP_OK) {
        return;
    }
    ts->last_val = val;

    bool raw = ts->raw_touched;
    if (!raw) {
        if (ts->baseline > 80.0f && (float)val < ts->baseline * TOUCH_TRIGGER_RATIO) {
            raw = true;
        }
    } else {
        if ((float)val > ts->baseline * TOUCH_RELEASE_RATIO) {
            raw = false;
        }
    }

    // Gently track ambient capacitance drift when untouched
    if (!raw && !ts->stable_touched && val > 50) {
        ts->baseline = ts->baseline * 0.995f + (float)val * 0.005f;
    }

    if (raw != ts->raw_touched) {
        ts->raw_touched = raw;
        ts->last_change_ms = now_ms;
    }

    if ((now_ms - ts->last_change_ms) >= TOUCH_DEBOUNCE_MS && raw != ts->stable_touched) {
        ts->stable_touched = raw;
        if (raw) {
            ts->touch_start_ms = now_ms;
            ts->hold_fired = false;
            if (now_ms - ts->last_tap_ms < 2500) {
                ts->tap_streak++;
            } else {
                ts->tap_streak = 1;
            }
            ts->last_tap_ms = now_ms;
            touch_emit("down", val, ts->baseline);

            if (r1_os_get_card() == R1_CARD_DLAM) {
                // On DLAM card, tapping D4 cycles through executable actions!
                r1_os_dlam_next_item();
            } else if (r1_os_get_card() == R1_CARD_BT) {
                // On BT card, tapping D4 cycles through scan / headphones / chime!
                r1_os_bt_next_item();
            } else {
                bt_audio_play_chime(740, 85);
                // Expressive Cozmo / Rabbit touch reactions!
                if (ts->tap_streak == 1) {
                    ctrl->mode = EYE_MODE_HAPPY;
                } else if (ts->tap_streak == 2) {
                    ctrl->mode = EYE_MODE_HAPPY;
                    ctrl->trigger_wink = true;
                } else if (ts->tap_streak == 3) {
                    ctrl->mode = EYE_MODE_LISTENING; // Surprised / Awe!
                } else if (ts->tap_streak == 4) {
                    ctrl->mode = EYE_MODE_CURIOUS;   // Suspicious / Curious
                } else {
                    ctrl->mode = EYE_MODE_ANGRY;     // Playful "stop poking me!"
                    ts->tap_streak = 0;
                }
                ctrl->mode_since_ms = now_ms;
                ctrl->last_rx_ms = now_ms;
                ctrl->has_gaze_override = false;
                ts->reaction_until_ms = now_ms + TOUCH_REACTION_MS;
            }
        } else {
            if (!ts->hold_fired) {
                touch_emit("tap", val, ts->baseline);
            }
            touch_emit("up", val, ts->baseline);
        }
    }

    // Holding D4 (0.65s) flips to the next R1 OS card!
    if (ts->stable_touched) {
        if (!ts->hold_fired && (now_ms - ts->touch_start_ms) >= TOUCH_HOLD_MS) {
            ts->hold_fired = true;
            touch_emit("hold", val, ts->baseline);
            r1_os_next_card(now_ms);
            ctrl->mode = EYE_MODE_IDLE;
            ctrl->mode_since_ms = now_ms;
        }
    } else if (ts->reaction_until_ms > 0 && now_ms >= ts->reaction_until_ms) {
        ts->reaction_until_ms = 0;
        // Return smoothly to idle if no newer host command took over
        if (ctrl->last_rx_ms <= ts->last_tap_ms + TOUCH_HOLD_MS + 200) {
            ctrl->mode = EYE_MODE_IDLE;
            ctrl->mode_since_ms = now_ms;
        }
    }
}
#endif

static void compute_jarvis_targets(const jarvis_ctrl_t *ctrl, int64_t now_ms,
                                   float base_left_x, float base_right_x, float base_y,
                                   float base_w, float base_h, float base_r,
                                   eye_state_t *left_tgt, eye_state_t *right_tgt)
{
    float t = (float)(now_ms - ctrl->mode_since_ms) * 0.001f;
    float dx = ctrl->has_gaze_override ? ctrl->gaze_dx : 0.0f;
    float dy = ctrl->has_gaze_override ? ctrl->gaze_dy : 0.0f;
    float w_l = base_w, h_l = base_h, r_l = base_r;
    float w_r = base_w, h_r = base_h, r_r = base_r;
    float happy_l = 0.0f, happy_r = 0.0f;
    float top_l = 0.0f, top_r = 0.0f;
    float bot_l = 0.0f, bot_r = 0.0f;
    float slope_l = 0.0f, slope_r = 0.0f;

    switch (ctrl->mode) {
        case EYE_MODE_LISTENING: { // Cozmo Surprised / Awe (big wide rounded squircles)
            float pulse = sinf(t * 4.5f) * 1.4f;
            if (!ctrl->has_gaze_override) dy = -1.0f;
            w_l = base_w + 4.0f + pulse * 0.5f;
            h_l = base_h + 7.0f + pulse;
            r_l = 12.0f;
            w_r = w_l; h_r = h_l; r_r = r_l;
            break;
        }
        case EYE_MODE_THINKING: { // Cozmo Skeptic (left tall, right narrowed + angled brow)
            if (!ctrl->has_gaze_override) {
                dx = sinf(t * 2.0f) * 9.0f;
                dy = -2.0f + cosf(t * 1.5f) * 1.0f;
            }
            w_l = base_w;      h_l = base_h + 2.0f; r_l = 8.0f;
            w_r = base_w;      h_r = base_h - 4.0f; r_r = 7.0f;
            top_r = 0.18f;
            slope_r = -0.35f;
            break;
        }
        case EYE_MODE_SPEAKING: { // Lively Cozmo speaking
            float beat = fabsf(sinf(t * 9.0f));
            if (!ctrl->has_gaze_override) {
                dy = -beat * 2.0f;
                dx = sinf(t * 1.8f) * 3.0f;
            }
            w_l = base_w + beat * 2.0f;
            h_l = base_h - 2.0f + beat * 4.0f;
            w_r = w_l; h_r = h_l;
            happy_l = 0.25f * beat;
            happy_r = happy_l;
            break;
        }
        case EYE_MODE_TOOL: { // Cozmo Focused / Determined / Squint (crisp flat slits)
            if (!ctrl->has_gaze_override) {
                dx = sinf(t * 3.6f) * 8.0f;
            }
            w_l = base_w + 3.0f; h_l = 14.0f; r_l = 4.0f;
            w_r = base_w + 3.0f; h_r = 14.0f; r_r = 4.0f;
            break;
        }
        case EYE_MODE_HAPPY: { // Cozmo Happy / Glee (arched smiling crescents)
            float bounce = fabsf(sinf(t * 5.5f)) * 2.0f;
            if (!ctrl->has_gaze_override) dy = -2.0f - bounce;
            w_l = base_w + 2.0f; h_l = 22.0f; r_l = 9.0f;
            w_r = w_l;           h_r = h_l;   r_r = r_l;
            happy_l = 1.0f; happy_r = 1.0f;
            break;
        }
        case EYE_MODE_CONCERNED: { // Cozmo Sad / Worried (outer-drooping angled top brows)
            if (!ctrl->has_gaze_override) dy = 4.0f;
            w_l = base_w; h_l = 24.0f; r_l = 7.0f;
            w_r = base_w; h_r = 24.0f; r_r = 7.0f;
            slope_l = 0.85f;
            slope_r = 0.85f;
            break;
        }
        case EYE_MODE_ANGRY: { // Cozmo Angry / Furious (sharp inward V-shaped top brows)
            if (!ctrl->has_gaze_override) dy = 2.0f;
            w_l = base_w + 2.0f; h_l = 24.0f; r_l = 6.0f;
            w_r = base_w + 2.0f; h_r = 24.0f; r_r = 6.0f;
            slope_l = -0.95f;
            slope_r = -0.95f;
            break;
        }
        case EYE_MODE_SCARED: { // Cozmo Scared (tall narrow eyes, subtle outer tilt)
            float jitter = sinf(t * 18.0f) * 1.2f;
            if (!ctrl->has_gaze_override) dx = jitter;
            w_l = 28.0f; h_l = 34.0f; r_l = 8.0f;
            w_r = 28.0f; h_r = 34.0f; r_r = 8.0f;
            slope_l = 0.25f;
            slope_r = 0.25f;
            break;
        }
        case EYE_MODE_CURIOUS: { // Cozmo Suspicious / Curious
            if (!ctrl->has_gaze_override) dx = 5.0f;
            w_l = base_w; h_l = 22.0f; r_l = 6.0f;
            w_r = base_w; h_r = 18.0f; r_r = 5.0f;
            top_l = 0.15f;
            top_r = 0.25f;
            break;
        }
        case EYE_MODE_ALERT: { // Cozmo Alert (pulsing wide eyes)
            float pulse = (sinf(t * 10.0f) > 0.0f) ? 4.0f : 0.0f;
            w_l = base_w + 2.0f + pulse;
            h_l = base_h + 4.0f + pulse;
            r_l = 11.0f;
            w_r = w_l; h_r = h_l; r_r = r_l;
            break;
        }
        case EYE_MODE_SLEEP: { // Cozmo Sleepy / Bored / Unimpressed (heavy top lids)
            if (!ctrl->has_gaze_override) dy = 3.0f;
            w_l = base_w + 2.0f; h_l = 22.0f; r_l = 6.0f;
            w_r = base_w + 2.0f; h_r = 20.0f; r_r = 6.0f;
            top_l = 0.55f;
            top_r = 0.68f;
            break;
        }
        case EYE_MODE_IDLE:
        default:
            break;
    }

    *left_tgt  = (eye_state_t){base_left_x + dx,  base_y + dy, w_l, h_l, r_l, happy_l, top_l, bot_l, slope_l};
    *right_tgt = (eye_state_t){base_right_x + dx, base_y + dy, w_r, h_r, r_r, happy_r, top_r, bot_r, slope_r};
}

#if WIFI_BRIDGE_ENABLE
static SemaphoreHandle_t s_web_lock = NULL;
static jarvis_ctrl_t *s_shared_jarvis = NULL;
static volatile bool s_shared_oled_ok = false;
static volatile uint8_t s_shared_oled_addr = 0x3C;

static void web_cmd_callback(const char *line, char *reply_buf, size_t reply_len)
{
    if (!s_web_lock || !s_shared_jarvis) return;
    char tmp[128] = {0};
    strncpy(tmp, line, sizeof(tmp) - 1);
    int64_t now_ms = esp_timer_get_time() / 1000;
    if (xSemaphoreTake(s_web_lock, pdMS_TO_TICKS(100)) == pdTRUE) {
        jarvis_handle_line_reply(tmp, s_shared_jarvis, now_ms, reply_buf, reply_len);
        xSemaphoreGive(s_web_lock);
    }
}

static void web_snapshot_callback(web_ui_snapshot_t *out)
{
    if (!out) return;
    int64_t now_ms = esp_timer_get_time() / 1000;
    if (s_web_lock && s_shared_jarvis && xSemaphoreTake(s_web_lock, pdMS_TO_TICKS(100)) == pdTRUE) {
        out->state_name = eye_mode_name(s_shared_jarvis->mode);
        out->mode_age_ms = now_ms - s_shared_jarvis->mode_since_ms;
        out->has_gaze_override = s_shared_jarvis->has_gaze_override;
        out->gaze_dx = s_shared_jarvis->gaze_dx;
        out->gaze_dy = s_shared_jarvis->gaze_dy;
        xSemaphoreGive(s_web_lock);
    } else {
        out->state_name = "idle";
    }
    out->oled_ok = s_shared_oled_ok;
    out->oled_addr = s_shared_oled_addr;
#if BUTTON_ENABLE
    out->button_seq = s_button_seq;
    out->button_event = s_button_last_event;
#else
    out->button_seq = 0;
    out->button_event = "none";
#endif
}

static void web_fb_callback(uint8_t *dst, size_t len)
{
    if (!dst || len < OLED_BUF_SIZE) return;
    if (s_web_lock && xSemaphoreTake(s_web_lock, pdMS_TO_TICKS(50)) == pdTRUE) {
        memcpy(dst, s_fb, OLED_BUF_SIZE);
        xSemaphoreGive(s_web_lock);
    }
}
#endif

static void r1_action_handler(const char *action, const char *arg)
{
    if (!action) return;
    if (strcmp(action, "dlam") == 0 && arg) {
        char msg[64];
        int n = snprintf(msg, sizeof(msg), "J:DLAM run %s\n", arg);
        if (n > 0) {
#if JARVIS_SERIAL_ENABLE
            uart_write_bytes(JARVIS_UART_PORT, msg, (size_t)n);
#endif
        }
        return;
    }
#if WIFI_BRIDGE_ENABLE
    if (strcmp(action, "backend") == 0 && arg) {
        ai_agent_set_backend(arg);
    }
#endif
}

static void oled_main_task(void *arg)
{
    (void)arg;
    ESP_LOGI(TAG, "Starting ESP32 0.96\" OLED Eyes on Core %d (%dx%d, shape=%s, color=%s, SDA=GPIO%d, SCL=GPIO%d)",
             xPortGetCoreID(), OLED_WIDTH, OLED_HEIGHT,
             EYE_SHAPE_ROUND ? "round" : "square", EYE_COLOR_NAME,
             OLED_SDA_GPIO, OLED_SCL_GPIO);

#if JARVIS_SERIAL_ENABLE
    jarvis_uart_init();
    ESP_LOGI(TAG, "Jarvis serial bridge ready on UART%d @ %d baud", JARVIS_UART_PORT, JARVIS_UART_BAUD);
#endif

    uint8_t oled_addr = i2c_init_and_find_oled();
    esp_err_t err = ssd1306_init(oled_addr);
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "Initial SSD1306 init at 0x%02X returned %s (check wiring: 3V3, GND, D21=SDA, D22=SCL)",
                 oled_addr, esp_err_to_name(err));
    } else {
        ESP_LOGI(TAG, "SSD1306 %dx%d OLED initialized at 0x%02X", OLED_WIDTH, OLED_HEIGHT, oled_addr);
    }

    // Base eye geometry from eyes_config.h
    const float base_left_x = EYE_LEFT_X;
    const float base_right_x = EYE_RIGHT_X;
    const float base_y = EYE_CENTER_Y;
    const float base_w = EYE_BASE_WIDTH;
    const float base_h = EYE_BASE_HEIGHT;
    const float base_r = EYE_CORNER_RADIUS;

    eye_state_t left_cur = {base_left_x, base_y, base_w, base_h, base_r, 0.0f, 0.0f, 0.0f, 0.0f};
    eye_state_t right_cur = {base_right_x, base_y, base_w, base_h, base_r, 0.0f, 0.0f, 0.0f, 0.0f};
    eye_state_t left_tgt = left_cur;
    eye_state_t right_tgt = right_cur;

    int64_t now_ms = esp_timer_get_time() / 1000;
    int64_t next_blink_ms = now_ms + rand_range(2000, 4500);
    int64_t next_action_ms = now_ms + rand_range(2500, 5000);
    int64_t blink_end_ms = 0;
    int64_t reinit_ms = now_ms + 3000;
    bool blinking = false;
    bool double_blink_pending = false;
    bool wink_right = false;
    bool display_ok = (err == ESP_OK);

    jarvis_ctrl_t jarvis = {
        .mode = EYE_MODE_IDLE,
        .mode_since_ms = now_ms,
        .last_rx_ms = 0,
        .has_gaze_override = false,
        .gaze_dx = 0.0f,
        .gaze_dy = 0.0f,
        .trigger_blink = false,
        .trigger_wink = false,
    };

#if WIFI_BRIDGE_ENABLE
    s_web_lock = xSemaphoreCreateMutex();
    s_shared_jarvis = &jarvis;
    s_shared_oled_ok = display_ok;
    s_shared_oled_addr = oled_addr;
    web_ui_start(web_cmd_callback, web_snapshot_callback, web_fb_callback);
#endif

    // Initialize Classic Bluetooth (A2DP Headphones + SPP Phone Control) alongside Wi-Fi
    bt_audio_init(web_cmd_callback);

#if BUTTON_ENABLE
    button_state_t button;
    button_init(&button, now_ms);
    ESP_LOGI(TAG, "Button ready on GPIO%d (D%d, active_%s)", BUTTON_GPIO, BUTTON_GPIO, BUTTON_ACTIVE_LOW ? "low" : "high");
#endif

#if TOUCH_ENABLE
    touch_state_t touch;
    touch_init(&touch, now_ms);
#endif

#if NAV_BUTTONS_ENABLE
    nav_buttons_init(&s_nav_btns, now_ms);
#endif

    r1_os_init(r1_action_handler);

    TickType_t last_wake = xTaskGetTickCount();
    while (1) {
        now_ms = esp_timer_get_time() / 1000;

#if BUTTON_ENABLE
        button_poll(&button, &jarvis, now_ms);
#endif

#if NAV_BUTTONS_ENABLE
        nav_buttons_poll(&s_nav_btns, &jarvis, now_ms);
#endif

#if TOUCH_ENABLE
        touch_poll(&touch, &jarvis, now_ms);
#endif

#if JARVIS_SERIAL_ENABLE
        jarvis_uart_poll(&jarvis, now_ms);
        // If Jarvis goes quiet while holding a non-idle state, smoothly return to autonomous idle.
        if ((jarvis.mode != EYE_MODE_IDLE || jarvis.has_gaze_override) &&
            jarvis.last_rx_ms > 0 && (now_ms - jarvis.last_rx_ms) > JARVIS_STATE_TIMEOUT_MS) {
            jarvis.mode = EYE_MODE_IDLE;
            jarvis.has_gaze_override = false;
            jarvis.mode_since_ms = now_ms;
            next_action_ms = now_ms;
        }
#endif

        // Trigger host-requested or autonomous blink / wink
        if (jarvis.trigger_blink || jarvis.trigger_wink) {
            blinking = true;
            wink_right = jarvis.trigger_wink;
            double_blink_pending = false;
            blink_end_ms = now_ms + EYE_BLINK_DURATION_MS;
            jarvis.trigger_blink = false;
            jarvis.trigger_wink = false;
        } else if (!blinking && now_ms >= next_blink_ms && jarvis.mode != EYE_MODE_SLEEP) {
            blinking = true;
            wink_right = (jarvis.mode == EYE_MODE_IDLE && rand_range(0, 7) == 0);
            double_blink_pending = (!wink_right && rand_range(0, 4) == 0);
            blink_end_ms = now_ms + EYE_BLINK_DURATION_MS;
        }

        if (blinking && now_ms >= blink_end_ms) {
            blinking = false;
            wink_right = false;
            if (double_blink_pending) {
                double_blink_pending = false;
                next_blink_ms = now_ms + 140;
            } else {
                next_blink_ms = now_ms + rand_range(2200, 5200);
            }
        }

        if (jarvis.mode != EYE_MODE_IDLE || jarvis.has_gaze_override) {
            compute_jarvis_targets(&jarvis, now_ms,
                                   base_left_x, base_right_x, base_y,
                                   base_w, base_h, base_r,
                                   &left_tgt, &right_tgt);
        } else if (now_ms >= next_action_ms) {
            // Autonomous Cozmo idle moods & saccades
            uint32_t action = rand_range(0, 10);
            float dx = 0.0f;
            float dy = 0.0f;
            float w_l = base_w, h_l = base_h, r_l = base_r;
            float w_r = base_w, h_r = base_h, r_r = base_r;
            float happy_l = 0.0f, happy_r = 0.0f;
            float top_l = 0.0f, top_r = 0.0f;
            float bot_l = 0.0f, bot_r = 0.0f;
            float slope_l = 0.0f, slope_r = 0.0f;

            switch (action) {
                case 0: // Cozmo Neutral
                case 1:
                    break;
                case 2: // Look left (slight perspective shrink on left eye)
                    dx = -11.0f;
                    dy = (float)((int)rand_range(0, 4) - 2);
                    w_l = base_w - 4.0f; h_l = base_h - 3.0f;
                    w_r = base_w + 1.0f; h_r = base_h + 1.0f;
                    break;
                case 3: // Look right (slight perspective shrink on right eye)
                    dx = 11.0f;
                    dy = (float)((int)rand_range(0, 4) - 2);
                    w_l = base_w + 1.0f; h_l = base_h + 1.0f;
                    w_r = base_w - 4.0f; h_r = base_h - 3.0f;
                    break;
                case 4: // Look up (Awe / curious)
                    dy = -3.0f;
                    w_l = base_w + 2.0f; h_l = base_h + 4.0f; r_l = 10.0f;
                    w_r = base_w + 2.0f; h_r = base_h + 4.0f; r_r = 10.0f;
                    break;
                case 5: // Look down
                    dy = 4.0f;
                    h_l = base_h - 4.0f;
                    h_r = base_h - 4.0f;
                    break;
                case 6: // Cozmo Happy / Glee
                case 7:
                    dy = -2.0f;
                    happy_l = 1.0f; happy_r = 1.0f;
                    w_l = base_w + 2.0f; h_l = 22.0f; r_l = 9.0f;
                    w_r = base_w + 2.0f; h_r = 22.0f; r_r = 9.0f;
                    break;
                case 8: // Cozmo Skeptic (asymmetric brow)
                    dx = (rand_range(0, 1) == 0) ? -5.0f : 5.0f;
                    w_l = base_w; h_l = base_h + 2.0f;
                    w_r = base_w; h_r = base_h - 5.0f;
                    top_r = 0.20f;
                    slope_r = -0.35f;
                    break;
                case 9: // Cozmo Focused / Squint
                    w_l = base_w + 3.0f; h_l = 15.0f; r_l = 4.0f;
                    w_r = base_w + 3.0f; h_r = 15.0f; r_r = 4.0f;
                    break;
                case 10: // Cozmo Sleepy / Relaxed
                    dy = 3.0f;
                    w_l = base_w + 1.0f; h_l = 22.0f; r_l = 6.0f;
                    w_r = base_w + 1.0f; h_r = 20.0f; r_r = 6.0f;
                    top_l = 0.48f;
                    top_r = 0.58f;
                    break;
            }

            left_tgt  = (eye_state_t){base_left_x + dx,  base_y + dy, w_l, h_l, r_l, happy_l, top_l, bot_l, slope_l};
            right_tgt = (eye_state_t){base_right_x + dx, base_y + dy, w_r, h_r, r_r, happy_r, top_r, bot_r, slope_r};
            next_action_ms = now_ms + rand_range(1800, 4200);
        }

        // Smooth interpolation
        eye_state_t l_goal = left_tgt;
        eye_state_t r_goal = right_tgt;
        float speed = EYE_LERP_SPEED;

        if (blinking) {
            speed = EYE_BLINK_SPEED;
            if (!wink_right) {
                l_goal.h = 2.0f;
                l_goal.w = left_tgt.w + 4.0f;
                l_goal.happy = 0.0f;
                l_goal.top_lid = 0.0f;
                l_goal.bot_lid = 0.0f;
                l_goal.top_slope = 0.0f;
            }
            r_goal.h = 2.0f;
            r_goal.w = right_tgt.w + 4.0f;
            r_goal.happy = 0.0f;
            r_goal.top_lid = 0.0f;
            r_goal.bot_lid = 0.0f;
            r_goal.top_slope = 0.0f;
        }

        lerp_eye(&left_cur, &l_goal, speed);
        lerp_eye(&right_cur, &r_goal, speed);

#if WIFI_BRIDGE_ENABLE
        if (s_web_lock) xSemaphoreTake(s_web_lock, pdMS_TO_TICKS(20));
#endif
        fb_clear();
        r1_frame_ctx_t r1_ctx = {
            .eye_state = eye_mode_name(jarvis.mode),
#if WIFI_BRIDGE_ENABLE
            .backend_name = ai_agent_get_backend(),
            .ip_str = web_ui_get_ip(),
#else
            .backend_name = "usb",
            .ip_str = "USB ONLY",
#endif
            .rssi = 0,
            .rssi_ok = false,
            .blinking = blinking,
            .wink_right = wink_right,
            .gaze_dx = jarvis.has_gaze_override ? jarvis.gaze_dx : (left_cur.cx - base_left_x),
            .gaze_dy = jarvis.has_gaze_override ? jarvis.gaze_dy : (left_cur.cy - base_y),
#if TOUCH_ENABLE
            .touch_val = touch.last_val,
            .touch_base = touch.baseline,
            .touch_active = touch.stable_touched,
#else
            .touch_val = 0,
            .touch_base = 0.0f,
            .touch_active = false,
#endif
        };
#if WIFI_BRIDGE_ENABLE
        r1_ctx.rssi = web_ui_get_rssi(&r1_ctx.rssi_ok);
#endif
        if (!r1_os_render(s_fb, now_ms, &r1_ctx)) {
            if (blinking && !wink_right && left_cur.h < 6.0f && right_cur.h < 6.0f) {
                draw_cozmo_blink_line(&left_cur, &right_cur);
            } else {
                draw_eye(&left_cur, false);
                draw_eye(&right_cur, true);
            }
        }
#if WIFI_BRIDGE_ENABLE
        if (s_web_lock) xSemaphoreGive(s_web_lock);
#endif

        err = ssd1306_flush();
        if (err == ESP_OK) {
            display_ok = true;
#if WIFI_BRIDGE_ENABLE
            s_shared_oled_ok = true;
#endif
        }
#if JARVIS_SERIAL_ENABLE
        if (s_usb_fb_stream) {
            size_t free_tx = 0;
            uart_get_tx_buffer_free_size(JARVIS_UART_PORT, &free_tx);
            if (free_tx >= (6 + OLED_BUF_SIZE)) {
                static const uint8_t magic[4] = {0xAA, 0x55, 0xF0, 0x0F};
                static const uint8_t tail[2]  = {0x0F, 0xF0};
                uart_write_bytes(JARVIS_UART_PORT, (const char *)magic, 4);
                uart_write_bytes(JARVIS_UART_PORT, (const char *)s_fb, OLED_BUF_SIZE);
                uart_write_bytes(JARVIS_UART_PORT, (const char *)tail, 2);
            }
        }
#endif
        if (err != ESP_OK && !display_ok && now_ms >= reinit_ms) {
            // If user plugs in the OLED after boot, auto-initialize it!
            reinit_ms = now_ms + 3000;
            if (i2c_master_probe(s_i2c_bus, oled_addr, 30) == ESP_OK) {
                ESP_LOGI(TAG, "OLED detected at 0x%02X, initializing...", oled_addr);
                if (ssd1306_init(oled_addr) == ESP_OK) {
                    display_ok = true;
                }
            }
        }

        vTaskDelayUntil(&last_wake, pdMS_TO_TICKS(EYE_FRAME_DELAY_MS)); // Rock-steady ~60 FPS on Core 1
    }
}

void app_main(void)
{
    // Pin OLED 60 FPS animation loop to Core 1 so Core 0 Wi-Fi + Classic BT A2DP never lag the display!
    xTaskCreatePinnedToCore(oled_main_task, "oled_core1", 8192, NULL, 5, NULL, 1);
}
