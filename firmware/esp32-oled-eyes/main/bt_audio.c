#include "bt_audio.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "esp_a2dp_api.h"
#include "esp_bt.h"
#include "esp_bt_defs.h"
#include "esp_bt_device.h"
#include "esp_bt_main.h"
#include "esp_gap_bt_api.h"
#include "esp_spp_api.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include "nvs.h"

static const char *TAG = "bt_audio";

static SemaphoreHandle_t s_bt_lock = NULL;
static bt_audio_status_t s_st;
static bt_cmd_cb_t s_bt_cmd_cb = NULL;
static uint32_t s_spp_handle = 0;
static char s_spp_rx_buf[384];
static size_t s_spp_rx_len = 0;
static uint8_t s_target_bda[6] = {0};
static bool s_has_saved_bda = false;
static uint8_t s_saved_bda[6] = {0};

// Simple 44.1 kHz stereo sine chime synthesizer + 16 kHz mono PCM ring buffer for TTS streaming
static volatile int s_tone_samples_left = 0;
static volatile float s_tone_freq = 660.0f;
static float s_tone_phase = 0.0f;

#define PCM_RING_SAMPLES  16384 // 32 KB = ~1.02s of 16 kHz mono TTS audio
#define PCM_PREFILL_SAMPS 4096  // 256 ms jitter pre-buffer so Wi-Fi/BT coexistence never stutters
static int16_t s_pcm_ring[PCM_RING_SAMPLES];
static volatile uint32_t s_pcm_head = 0;
static volatile uint32_t s_pcm_tail = 0;
static volatile bool s_pcm_playing = false;
static volatile bool s_pcm_eof = false;
static float s_resample_acc = 0.0f;
static int16_t s_prev_sample = 0;
static int16_t s_curr_sample = 0;
static uint8_t s_odd_byte = 0;
static bool s_has_odd_byte = false;

static void bda_to_str(const uint8_t bda[6], char out[18])
{
    snprintf(out, 18, "%02X:%02X:%02X:%02X:%02X:%02X",
             bda[0], bda[1], bda[2], bda[3], bda[4], bda[5]);
}

static bool str_to_bda(const char *str, uint8_t out[6])
{
    if (!str) return false;
    unsigned int b[6];
    if (sscanf(str, "%x:%x:%x:%x:%x:%x", &b[0], &b[1], &b[2], &b[3], &b[4], &b[5]) != 6) {
        return false;
    }
    for (int i = 0; i < 6; i++) out[i] = (uint8_t)b[i];
    return true;
}

static void save_headset_nvs(const uint8_t bda[6], const char *name)
{
    nvs_handle_t h;
    if (nvs_open("jarvis_bt", NVS_READWRITE, &h) != ESP_OK) return;
    char mac[18];
    bda_to_str(bda, mac);
    nvs_set_str(h, "mac", mac);
    if (name && name[0]) nvs_set_str(h, "name", name);
    nvs_commit(h);
    nvs_close(h);
}

static void clear_headset_nvs(void)
{
    nvs_handle_t h;
    if (nvs_open("jarvis_bt", NVS_READWRITE, &h) != ESP_OK) return;
    nvs_erase_key(h, "mac");
    nvs_erase_key(h, "name");
    nvs_commit(h);
    nvs_close(h);
}

static void load_headset_nvs(void)
{
    nvs_handle_t h;
    if (nvs_open("jarvis_bt", NVS_READONLY, &h) != ESP_OK) return;
    size_t len = sizeof(s_st.saved_mac);
    if (nvs_get_str(h, "mac", s_st.saved_mac, &len) == ESP_OK && str_to_bda(s_st.saved_mac, s_saved_bda)) {
        s_has_saved_bda = true;
    }
    len = sizeof(s_st.saved_name);
    if (nvs_get_str(h, "name", s_st.saved_name, &len) != ESP_OK || !s_st.saved_name[0]) {
        strncpy(s_st.saved_name, s_st.saved_mac, sizeof(s_st.saved_name) - 1);
    }
    nvs_close(h);
}

static bool extract_eir_name(uint8_t *eir, char *out, size_t out_len)
{
    if (!eir || !out || out_len < 2) return false;
    uint8_t rlen = 0;
    uint8_t *rmt = esp_bt_gap_resolve_eir_data(eir, ESP_BT_EIR_TYPE_CMPL_LOCAL_NAME, &rlen);
    if (!rmt) {
        rmt = esp_bt_gap_resolve_eir_data(eir, ESP_BT_EIR_TYPE_SHORT_LOCAL_NAME, &rlen);
    }
    if (!rmt || rlen == 0) return false;
    size_t copy = (rlen < out_len - 1) ? rlen : (out_len - 1);
    memcpy(out, rmt, copy);
    out[copy] = '\0';
    return true;
}

static void upsert_discovered(const uint8_t bda[6], const char *name, int rssi)
{
    if (!s_bt_lock || xSemaphoreTake(s_bt_lock, pdMS_TO_TICKS(100)) != pdTRUE) return;
    char mac[18];
    bda_to_str(bda, mac);
    for (int i = 0; i < s_st.device_count; i++) {
        if (memcmp(s_st.devices[i].bda, bda, 6) == 0) {
            if (name && name[0]) {
                strncpy(s_st.devices[i].name, name, sizeof(s_st.devices[i].name) - 1);
                s_st.devices[i].name[sizeof(s_st.devices[i].name) - 1] = '\0';
            }
            if (rssi != 0) s_st.devices[i].rssi = rssi;
            xSemaphoreGive(s_bt_lock);
            return;
        }
    }
    if (s_st.device_count < BT_AUDIO_MAX_DEVICES) {
        bt_audio_dev_t *d = &s_st.devices[s_st.device_count++];
        memcpy(d->bda, bda, 6);
        strcpy(d->mac_str, mac);
        if (name && name[0]) {
            strncpy(d->name, name, sizeof(d->name) - 1);
            d->name[sizeof(d->name) - 1] = '\0';
        } else {
            strncpy(d->name, mac, sizeof(d->name) - 1);
            d->name[sizeof(d->name) - 1] = '\0';
        }
        d->rssi = rssi;
    }
    xSemaphoreGive(s_bt_lock);
}

static int32_t a2d_data_cb(uint8_t *data, int32_t len)
{
    if (len <= 0 || !data) return 0;
    int16_t *pcm = (int16_t *)data;
    int frames = len / 4; // 16-bit stereo = 4 bytes per frame

    // Priority 1: Streamed TTS voice audio from 16 kHz mono ring buffer (linear-interpolated to 44.1 kHz stereo)
    uint32_t avail = s_pcm_head - s_pcm_tail;
    if (!s_pcm_playing && (avail >= PCM_PREFILL_SAMPS || (s_pcm_eof && avail > 0))) {
        s_pcm_playing = true;
    }
    if (s_pcm_playing) {
        if (avail == 0) {
            s_pcm_playing = false;
            s_pcm_eof = false;
            memset(data, 0, (size_t)len);
            return len;
        }
        const float ratio = 16000.0f / 44100.0f;
        for (int i = 0; i < frames; i++) {
            s_resample_acc += ratio;
            while (s_resample_acc >= 1.0f && s_pcm_tail != s_pcm_head) {
                s_prev_sample = s_curr_sample;
                s_curr_sample = s_pcm_ring[s_pcm_tail % PCM_RING_SAMPLES];
                s_pcm_tail++;
                s_resample_acc -= 1.0f;
            }
            int16_t s = 0;
            if (s_pcm_tail != s_pcm_head) {
                float frac = s_resample_acc;
                if (frac < 0.0f) frac = 0.0f;
                if (frac > 1.0f) frac = 1.0f;
                s = (int16_t)((float)s_prev_sample + ((float)s_curr_sample - (float)s_prev_sample) * frac);
            }
            pcm[i * 2] = s;
            pcm[i * 2 + 1] = s;
        }
        return len;
    }

    // Priority 2: UI / notification chimes
    if (s_tone_samples_left <= 0) {
        memset(data, 0, (size_t)len);
        return len;
    }
    float step = 2.0f * 3.14159265f * s_tone_freq / 44100.0f;
    for (int i = 0; i < frames; i++) {
        int16_t sample = 0;
        if (s_tone_samples_left > 0) {
            sample = (int16_t)(sinf(s_tone_phase) * 9000.0f);
            s_tone_phase += step;
            if (s_tone_phase > 6.2831853f) s_tone_phase -= 6.2831853f;
            s_tone_samples_left--;
        }
        pcm[i * 2] = sample;
        pcm[i * 2 + 1] = sample;
    }
    return len;
}

static void a2d_event_cb(esp_a2d_cb_event_t event, esp_a2d_cb_param_t *param)
{
    switch (event) {
        case ESP_A2D_CONNECTION_STATE_EVT: {
            esp_a2d_connection_state_t state = param->conn_stat.state;
            if (s_bt_lock && xSemaphoreTake(s_bt_lock, pdMS_TO_TICKS(100)) == pdTRUE) {
                if (state == ESP_A2D_CONNECTION_STATE_CONNECTED) {
                    s_st.connected = true;
                    s_st.connecting = false;
                    bda_to_str(param->conn_stat.remote_bda, s_st.connected_mac);
                    if (!s_st.connected_name[0]) {
                        strncpy(s_st.connected_name, s_st.connected_mac, sizeof(s_st.connected_name) - 1);
                    }
                    memcpy(s_saved_bda, param->conn_stat.remote_bda, 6);
                    s_has_saved_bda = true;
                    strcpy(s_st.saved_mac, s_st.connected_mac);
                    strncpy(s_st.saved_name, s_st.connected_name, sizeof(s_st.saved_name) - 1);
                    save_headset_nvs(param->conn_stat.remote_bda, s_st.connected_name);
                    xSemaphoreGive(s_bt_lock);
                    ESP_LOGI(TAG, "A2DP Headphones connected: %s (%s)", s_st.connected_name, s_st.connected_mac);
                    esp_a2d_media_ctrl(ESP_A2D_MEDIA_CTRL_START);
                    bt_audio_play_chime(880, 180);
                } else if (state == ESP_A2D_CONNECTION_STATE_DISCONNECTED) {
                    s_st.connected = false;
                    s_st.connecting = false;
                    s_st.connected_name[0] = '\0';
                    s_st.connected_mac[0] = '\0';
                    xSemaphoreGive(s_bt_lock);
                    ESP_LOGI(TAG, "A2DP Headphones disconnected");
                } else {
                    s_st.connecting = (state == ESP_A2D_CONNECTION_STATE_CONNECTING);
                    xSemaphoreGive(s_bt_lock);
                }
            }
            break;
        }
        case ESP_A2D_MEDIA_CTRL_ACK_EVT:
            ESP_LOGI(TAG, "A2DP media ctrl ack cmd=%d status=%d", param->media_ctrl_stat.cmd, param->media_ctrl_stat.status);
            break;
        default:
            break;
    }
}

static void gap_event_cb(esp_bt_gap_cb_event_t event, esp_bt_gap_cb_param_t *param)
{
    switch (event) {
        case ESP_BT_GAP_DISC_RES_EVT: {
            char name[32] = {0};
            int rssi = 0;
            uint32_t cod = 0;
            for (int i = 0; i < param->disc_res.num_prop; i++) {
                esp_bt_gap_dev_prop_t *p = &param->disc_res.prop[i];
                if (p->type == ESP_BT_GAP_DEV_PROP_EIR && p->val) {
                    extract_eir_name((uint8_t *)p->val, name, sizeof(name));
                } else if (p->type == ESP_BT_GAP_DEV_PROP_BDNAME && p->val && p->len > 0) {
                    size_t copy = (p->len < (int)sizeof(name) - 1) ? (size_t)p->len : (sizeof(name) - 1);
                    memcpy(name, p->val, copy);
                    name[copy] = '\0';
                } else if (p->type == ESP_BT_GAP_DEV_PROP_RSSI && p->val) {
                    rssi = *(int8_t *)p->val;
                } else if (p->type == ESP_BT_GAP_DEV_PROP_COD && p->val) {
                    cod = *(uint32_t *)p->val;
                }
            }
            // Accept ALL discovered Classic BT devices (some headphones omit EIR name or CoD)
            upsert_discovered(param->disc_res.bda, name, rssi);
            if (!name[0]) {
                esp_bt_gap_read_remote_name(param->disc_res.bda);
            }
            break;
        }
        case ESP_BT_GAP_READ_REMOTE_NAME_EVT:
            if (param->read_rmt_name.stat == ESP_BT_STATUS_SUCCESS && param->read_rmt_name.rmt_name[0]) {
                upsert_discovered(param->read_rmt_name.bda, (const char *)param->read_rmt_name.rmt_name, 0);
            }
            break;
        case ESP_BT_GAP_DISC_STATE_CHANGED_EVT:
            if (s_bt_lock && xSemaphoreTake(s_bt_lock, pdMS_TO_TICKS(100)) == pdTRUE) {
                s_st.scanning = (param->disc_st_chg.state == ESP_BT_GAP_DISCOVERY_STARTED);
                xSemaphoreGive(s_bt_lock);
            }
            break;
        case ESP_BT_GAP_CFM_REQ_EVT:
            // Auto-accept SSP numeric comparison for headless headphone pairing
            esp_bt_gap_ssp_confirm_reply(param->cfm_req.bda, true);
            break;
        case ESP_BT_GAP_PIN_REQ_EVT: {
            esp_bt_pin_code_t pin = {'0', '0', '0', '0'};
            esp_bt_gap_pin_reply(param->pin_req.bda, true, 4, pin);
            break;
        }
        default:
            break;
    }
}

static void spp_event_cb(esp_spp_cb_event_t event, esp_spp_cb_param_t *param)
{
    switch (event) {
        case ESP_SPP_INIT_EVT:
            if (param->init.status == ESP_SPP_SUCCESS) {
                esp_spp_start_srv(ESP_SPP_SEC_NONE, ESP_SPP_ROLE_SLAVE, 0, "JARVIS_R1_SPP");
            }
            break;
        case ESP_SPP_START_EVT:
            ESP_LOGI(TAG, "Bluetooth SPP control server started (JARVIS-R1)");
            break;
        case ESP_SPP_SRV_OPEN_EVT:
            s_spp_handle = param->srv_open.handle;
            s_spp_rx_len = 0;
            ESP_LOGI(TAG, "Phone connected via Bluetooth SPP (handle=%lu)", (unsigned long)s_spp_handle);
            esp_spp_write(s_spp_handle, 20, (uint8_t *)"J:HELLO JARVIS-R1\n");
            break;
        case ESP_SPP_CLOSE_EVT:
            if (s_spp_handle == param->close.handle) {
                s_spp_handle = 0;
                s_spp_rx_len = 0;
            }
            ESP_LOGI(TAG, "Phone disconnected from Bluetooth SPP");
            break;
        case ESP_SPP_DATA_IND_EVT: {
            const uint8_t *d = param->data_ind.data;
            uint16_t len = param->data_ind.len;
            for (uint16_t i = 0; i < len; i++) {
                char c = (char)d[i];
                if (c == '\r' || c == '\n') {
                    if (s_spp_rx_len > 0) {
                        s_spp_rx_buf[s_spp_rx_len] = '\0';
                        static char rep[1536];
                        strcpy(rep, "J:OK\n");
                        if (s_bt_cmd_cb) {
                            s_bt_cmd_cb(s_spp_rx_buf, rep, sizeof(rep));
                        }
                        if (s_spp_handle && rep[0]) {
                            size_t rlen = strlen(rep);
                            if (rep[rlen - 1] != '\n' && rlen + 1 < sizeof(rep)) {
                                rep[rlen++] = '\n';
                                rep[rlen] = '\0';
                            }
                            // Chunk SPP writes to <=512 bytes so Bluedroid RFCOMM MTU never truncates frames
                            size_t off = 0;
                            while (off < rlen) {
                                size_t chunk = (rlen - off > 512) ? 512 : (rlen - off);
                                esp_spp_write(s_spp_handle, (int)chunk, (uint8_t *)(rep + off));
                                off += chunk;
                            }
                        }
                        s_spp_rx_len = 0;
                    }
                } else if (s_spp_rx_len + 1 < sizeof(s_spp_rx_buf)) {
                    s_spp_rx_buf[s_spp_rx_len++] = c;
                } else {
                    s_spp_rx_len = 0;
                }
            }
            break;
        }
        default:
            break;
    }
}

bool bt_spp_is_connected(void)
{
    return s_spp_handle != 0;
}

void bt_audio_init(bt_cmd_cb_t cmd_cb)
{
    s_bt_cmd_cb = cmd_cb;
    memset(&s_st, 0, sizeof(s_st));
    s_bt_lock = xSemaphoreCreateMutex();
    load_headset_nvs();

    // Free BLE controller memory to maximize internal DRAM for Wi-Fi + TLS + Classic BT coexistence
    esp_bt_controller_mem_release(ESP_BT_MODE_BLE);

    esp_bt_controller_config_t bt_cfg = BT_CONTROLLER_INIT_CONFIG_DEFAULT();
    esp_err_t err = esp_bt_controller_init(&bt_cfg);
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "bt_controller_init failed: %s", esp_err_to_name(err));
        return;
    }
    err = esp_bt_controller_enable(ESP_BT_MODE_CLASSIC_BT);
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "bt_controller_enable failed: %s", esp_err_to_name(err));
        return;
    }
    err = esp_bluedroid_init();
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "bluedroid_init failed: %s", esp_err_to_name(err));
        return;
    }
    err = esp_bluedroid_enable();
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "bluedroid_enable failed: %s", esp_err_to_name(err));
        return;
    }

    esp_bt_gap_set_device_name("JARVIS-R1");
    esp_bt_gap_register_callback(gap_event_cb);

    // Enable Secure Simple Pairing (NoInputNoOutput = Just Works for headphones)
    esp_bt_io_cap_t iocap = ESP_BT_IO_CAP_NONE;
    esp_bt_gap_set_security_param(ESP_BT_SP_IOCAP_MODE, &iocap, sizeof(iocap));

    esp_a2d_register_callback(a2d_event_cb);
    esp_a2d_source_register_data_callback(a2d_data_cb);
    esp_a2d_source_init();

    // Also start Classic BT SPP server so the Android JARVIS R1 app can control ESP32 over Bluetooth!
    esp_spp_register_callback(spp_event_cb);
    esp_spp_cfg_t spp_cfg = {
        .mode = ESP_SPP_MODE_CB,
        .enable_l2cap_ertm = true,
        .tx_buffer_size = 0,
    };
    esp_spp_enhanced_init(&spp_cfg);

    esp_bt_gap_set_scan_mode(ESP_BT_CONNECTABLE, ESP_BT_GENERAL_DISCOVERABLE);

    s_st.initialized = true;
    ESP_LOGI(TAG, "Classic BT A2DP Headphones ready (Wi-Fi coexist ON, saved=%s)",
             s_has_saved_bda ? s_st.saved_name : "none");

    if (s_has_saved_bda) {
        bt_audio_connect_saved();
    }
}

bool bt_audio_start_scan(void)
{
    if (!s_st.initialized) return false;
    if (s_bt_lock && xSemaphoreTake(s_bt_lock, pdMS_TO_TICKS(100)) == pdTRUE) {
        s_st.device_count = 0;
        s_st.scanning = true;
        xSemaphoreGive(s_bt_lock);
    }
    return esp_bt_gap_start_discovery(ESP_BT_INQ_MODE_GENERAL_INQUIRY, 10, 0) == ESP_OK;
}

void bt_audio_stop_scan(void)
{
    if (!s_st.initialized) return;
    esp_bt_gap_cancel_discovery();
}

bool bt_audio_connect_mac(const char *mac_str, const char *opt_name)
{
    if (!s_st.initialized || !mac_str) return false;
    uint8_t bda[6];
    if (!str_to_bda(mac_str, bda)) return false;
    esp_bt_gap_cancel_discovery();
    if (s_bt_lock && xSemaphoreTake(s_bt_lock, pdMS_TO_TICKS(100)) == pdTRUE) {
        memcpy(s_target_bda, bda, 6);
        s_st.connecting = true;
        if (opt_name && opt_name[0]) {
            strncpy(s_st.connected_name, opt_name, sizeof(s_st.connected_name) - 1);
            s_st.connected_name[sizeof(s_st.connected_name) - 1] = '\0';
        } else {
            strncpy(s_st.connected_name, mac_str, sizeof(s_st.connected_name) - 1);
            s_st.connected_name[sizeof(s_st.connected_name) - 1] = '\0';
        }
        xSemaphoreGive(s_bt_lock);
    }
    ESP_LOGI(TAG, "Pairing/connecting A2DP headphones %s...", mac_str);
    return esp_a2d_source_connect(bda) == ESP_OK;
}

bool bt_audio_connect_index(int idx)
{
    if (!s_st.initialized || idx < 0) return false;
    char mac[18] = {0};
    char name[32] = {0};
    if (s_bt_lock && xSemaphoreTake(s_bt_lock, pdMS_TO_TICKS(100)) == pdTRUE) {
        if (idx < s_st.device_count) {
            strcpy(mac, s_st.devices[idx].mac_str);
            strcpy(name, s_st.devices[idx].name);
        }
        xSemaphoreGive(s_bt_lock);
    }
    if (!mac[0]) return false;
    return bt_audio_connect_mac(mac, name);
}

bool bt_audio_connect_saved(void)
{
    if (!s_st.initialized || !s_has_saved_bda) return false;
    return bt_audio_connect_mac(s_st.saved_mac, s_st.saved_name);
}

void bt_audio_disconnect(bool forget_saved)
{
    if (!s_st.initialized) return;
    if (s_st.connected || s_st.connecting) {
        esp_a2d_source_disconnect(s_target_bda);
    }
    if (forget_saved) {
        clear_headset_nvs();
        if (s_bt_lock && xSemaphoreTake(s_bt_lock, pdMS_TO_TICKS(100)) == pdTRUE) {
            s_has_saved_bda = false;
            s_st.saved_mac[0] = '\0';
            s_st.saved_name[0] = '\0';
            xSemaphoreGive(s_bt_lock);
        }
    }
}

void bt_audio_play_chime(int freq_hz, int duration_ms)
{
    if (!s_st.connected) return;
    if (freq_hz < 150) freq_hz = 150;
    if (freq_hz > 2400) freq_hz = 2400;
    if (duration_ms < 30) duration_ms = 30;
    if (duration_ms > 1000) duration_ms = 1000;
    s_tone_freq = (float)freq_hz;
    s_tone_samples_left = (44100 * duration_ms) / 1000;
}

bool bt_audio_is_connected(void)
{
    return s_st.connected;
}

void bt_audio_pcm_start(void)
{
    s_pcm_playing = false;
    s_pcm_eof = false;
    s_pcm_tail = s_pcm_head;
    s_resample_acc = 0.0f;
    s_prev_sample = 0;
    s_curr_sample = 0;
    s_has_odd_byte = false;
}

void bt_audio_pcm_finish(void)
{
    s_pcm_eof = true;
}

static void pcm_push_one(int16_t sample)
{
    while (s_st.connected && (s_pcm_head - s_pcm_tail) >= PCM_RING_SAMPLES - 64) {
        vTaskDelay(pdMS_TO_TICKS(10));
    }
    if (!s_st.connected) return;
    s_pcm_ring[s_pcm_head % PCM_RING_SAMPLES] = sample;
    s_pcm_head++;
}

size_t bt_audio_write_pcm16k(const uint8_t *data, size_t len)
{
    if (!s_st.connected || !data || len == 0) return 0;
    size_t pos = 0;

    // Preserve 16-bit S16LE sample alignment across odd-sized TCP recv() chunks!
    if (s_has_odd_byte) {
        int16_t sample = (int16_t)((uint16_t)s_odd_byte | ((uint16_t)data[0] << 8));
        pcm_push_one(sample);
        s_has_odd_byte = false;
        pos = 1;
    }

    while (pos + 1 < len && s_st.connected) {
        int16_t sample = (int16_t)((uint16_t)data[pos] | ((uint16_t)data[pos + 1] << 8));
        pcm_push_one(sample);
        pos += 2;
    }

    if (pos < len) {
        s_odd_byte = data[pos];
        s_has_odd_byte = true;
        pos++;
    }
    return pos;
}

void bt_audio_get_status(bt_audio_status_t *out)
{
    if (!out) return;
    if (s_bt_lock && xSemaphoreTake(s_bt_lock, pdMS_TO_TICKS(100)) == pdTRUE) {
        *out = s_st;
        xSemaphoreGive(s_bt_lock);
    } else {
        memset(out, 0, sizeof(*out));
    }
}
