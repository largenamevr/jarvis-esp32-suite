#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

typedef struct {
    const char *state_name;
    int64_t mode_age_ms;
    bool has_gaze_override;
    float gaze_dx;
    float gaze_dy;
    bool oled_ok;
    uint8_t oled_addr;
    uint32_t button_seq;
    const char *button_event;
} web_ui_snapshot_t;

typedef void (*web_ui_cmd_cb_t)(const char *line, char *reply_buf, size_t reply_len);
typedef void (*web_ui_snapshot_cb_t)(web_ui_snapshot_t *out);
typedef void (*web_ui_fb_cb_t)(uint8_t *dst, size_t len);

void web_ui_start(web_ui_cmd_cb_t cmd_cb, web_ui_snapshot_cb_t snap_cb, web_ui_fb_cb_t fb_cb);
const char *web_ui_get_ip(void);
int web_ui_get_rssi(bool *ok_out);
