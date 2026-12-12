#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define BT_AUDIO_MAX_DEVICES 8

typedef struct {
    char name[32];
    char mac_str[18];
    uint8_t bda[6];
    int rssi;
} bt_audio_dev_t;

typedef struct {
    bool initialized;
    bool scanning;
    bool connected;
    bool connecting;
    char connected_name[32];
    char connected_mac[18];
    char saved_name[32];
    char saved_mac[18];
    int device_count;
    bt_audio_dev_t devices[BT_AUDIO_MAX_DEVICES];
} bt_audio_status_t;

typedef void (*bt_cmd_cb_t)(const char *line, char *reply_buf, size_t reply_len);

void bt_audio_init(bt_cmd_cb_t cmd_cb);
bool bt_spp_is_connected(void);
bool bt_audio_start_scan(void);
void bt_audio_stop_scan(void);
bool bt_audio_connect_mac(const char *mac_str, const char *opt_name);
bool bt_audio_connect_index(int idx);
bool bt_audio_connect_saved(void);
void bt_audio_disconnect(bool forget_saved);
void bt_audio_play_chime(int freq_hz, int duration_ms);
size_t bt_audio_write_pcm16k(const uint8_t *data, size_t len);
void bt_audio_pcm_start(void);
void bt_audio_pcm_finish(void);
bool bt_audio_is_connected(void);
void bt_audio_get_status(bt_audio_status_t *out);
