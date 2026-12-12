#include "web_server.h"
#include "ai_agent.h"
#include "bt_audio.h"
#include "eyes_config.h"
#include "web_ui_html.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "cJSON.h"
#include "esp_event.h"
#include "esp_http_server.h"
#include "esp_log.h"
#include "esp_netif.h"
#include "esp_system.h"
#include "esp_timer.h"
#include "esp_wifi.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "nvs_flash.h"

static const char *TAG = "wifi_api";

static web_ui_cmd_cb_t s_cmd_cb = NULL;
static web_ui_snapshot_cb_t s_snap_cb = NULL;
static web_ui_fb_cb_t s_fb_cb = NULL;
static httpd_handle_t s_httpd = NULL;
static char s_ip_str[20] = "connecting";
static bool s_wifi_connected = false;

const char *web_ui_get_ip(void)
{
    return s_ip_str;
}

int web_ui_get_rssi(bool *ok_out)
{
    if (s_wifi_connected) {
        wifi_ap_record_t ap = {0};
        if (esp_wifi_sta_get_ap_info(&ap) == ESP_OK) {
            if (ok_out) *ok_out = true;
            return ap.rssi;
        }
    }
    if (ok_out) *ok_out = false;
    return 0;
}

static void add_cors_headers(httpd_req_t *req)
{
    httpd_resp_set_hdr(req, "Access-Control-Allow-Origin", "*");
    httpd_resp_set_hdr(req, "Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    httpd_resp_set_hdr(req, "Access-Control-Allow-Headers", "Content-Type");
}

static esp_err_t handle_options(httpd_req_t *req)
{
    add_cors_headers(req);
    httpd_resp_send(req, NULL, 0);
    return ESP_OK;
}

static esp_err_t handle_root(httpd_req_t *req)
{
    httpd_resp_set_type(req, "text/html; charset=utf-8");
    return httpd_resp_send(req, JARVIS_ORB_WEB_UI_HTML, HTTPD_RESP_USE_STRLEN);
}

static esp_err_t handle_status(httpd_req_t *req)
{
    add_cors_headers(req);
    httpd_resp_set_type(req, "application/json");

    web_ui_snapshot_t snap = {
        .state_name = "idle",
        .oled_addr = 0x3C,
        .button_event = "none",
    };
    if (s_snap_cb) s_snap_cb(&snap);

    bool has_rssi = false;
    int rssi = web_ui_get_rssi(&has_rssi);
    int64_t uptime_s = esp_timer_get_time() / 1000000;

    char buf[540];
    int n;
    if (has_rssi) {
        n = snprintf(
            buf, sizeof(buf),
            "{\"state\":\"%s\",\"mode_age_ms\":%lld,\"has_gaze_override\":%s,"
            "\"gaze_dx\":%.1f,\"gaze_dy\":%.1f,\"oled_ok\":%s,\"oled_addr\":%u,"
            "\"heap_free\":%lu,\"heap_min\":%lu,\"uptime_s\":%lld,"
            "\"ip\":\"%s\",\"rssi\":%d,\"button_gpio\":%d,\"button_seq\":%lu,\"button_event\":\"%s\","
            "\"model\":\"%s\",\"firmware\":\"esp32-oled-eyes-ai-wifi-usb\"}",
            snap.state_name ? snap.state_name : "idle",
            (long long)snap.mode_age_ms,
            snap.has_gaze_override ? "true" : "false",
            snap.gaze_dx,
            snap.gaze_dy,
            snap.oled_ok ? "true" : "false",
            (unsigned)snap.oled_addr,
            (unsigned long)esp_get_free_heap_size(),
            (unsigned long)esp_get_minimum_free_heap_size(),
            (long long)uptime_s,
            s_ip_str,
            rssi,
            BUTTON_GPIO,
            (unsigned long)snap.button_seq,
            snap.button_event ? snap.button_event : "none",
            ai_agent_get_model()
        );
    } else {
        n = snprintf(
            buf, sizeof(buf),
            "{\"state\":\"%s\",\"mode_age_ms\":%lld,\"has_gaze_override\":%s,"
            "\"gaze_dx\":%.1f,\"gaze_dy\":%.1f,\"oled_ok\":%s,\"oled_addr\":%u,"
            "\"heap_free\":%lu,\"heap_min\":%lu,\"uptime_s\":%lld,"
            "\"ip\":\"%s\",\"rssi\":null,\"button_gpio\":%d,\"button_seq\":%lu,\"button_event\":\"%s\","
            "\"model\":\"%s\",\"firmware\":\"esp32-oled-eyes-ai-wifi-usb\"}",
            snap.state_name ? snap.state_name : "idle",
            (long long)snap.mode_age_ms,
            snap.has_gaze_override ? "true" : "false",
            snap.gaze_dx,
            snap.gaze_dy,
            snap.oled_ok ? "true" : "false",
            (unsigned)snap.oled_addr,
            (unsigned long)esp_get_free_heap_size(),
            (unsigned long)esp_get_minimum_free_heap_size(),
            (long long)uptime_s,
            s_ip_str,
            BUTTON_GPIO,
            (unsigned long)snap.button_seq,
            snap.button_event ? snap.button_event : "none",
            ai_agent_get_model()
        );
    }
    return httpd_resp_send(req, buf, n);
}

static esp_err_t handle_fb(httpd_req_t *req)
{
    add_cors_headers(req);
    httpd_resp_set_type(req, "application/octet-stream");
    httpd_resp_set_hdr(req, "Cache-Control", "no-store");

    uint8_t fb[OLED_WIDTH * (OLED_HEIGHT / 8)];
    memset(fb, 0, sizeof(fb));
    if (s_fb_cb) s_fb_cb(fb, sizeof(fb));
    return httpd_resp_send(req, (const char *)fb, sizeof(fb));
}

static esp_err_t handle_cmd_or_eye(httpd_req_t *req)
{
    add_cors_headers(req);
    httpd_resp_set_type(req, "application/json");

    char body[256] = {0};
    int total = req->content_len;
    if (total <= 0 || total >= (int)sizeof(body)) {
        httpd_resp_set_status(req, "400 Bad Request");
        return httpd_resp_sendstr(req, "{\"ok\":false,\"error\":\"invalid body\"}");
    }
    int received = 0;
    while (received < total) {
        int r = httpd_req_recv(req, body + received, total - received);
        if (r <= 0) return ESP_FAIL;
        received += r;
    }
    body[received] = '\0';

    char cmd_line[128] = {0};
    cJSON *root = cJSON_Parse(body);
    if (root) {
        cJSON *line_item = cJSON_GetObjectItem(root, "line");
        cJSON *state_item = cJSON_GetObjectItem(root, "state");
        if (cJSON_IsString(line_item) && line_item->valuestring[0]) {
            strncpy(cmd_line, line_item->valuestring, sizeof(cmd_line) - 1);
        } else if (cJSON_IsString(state_item) && state_item->valuestring[0]) {
            snprintf(cmd_line, sizeof(cmd_line), "J:STATE %s", state_item->valuestring);
        }
        cJSON_Delete(root);
    } else {
        strncpy(cmd_line, body, sizeof(cmd_line) - 1);
    }

    char reply[96] = "OK";
    if (s_cmd_cb && cmd_line[0]) {
        s_cmd_cb(cmd_line, reply, sizeof(reply));
    }
    size_t rlen = strlen(reply);
    while (rlen > 0 && (reply[rlen - 1] == '\n' || reply[rlen - 1] == '\r')) reply[--rlen] = '\0';

    web_ui_snapshot_t snap = {.state_name = "idle"};
    if (s_snap_cb) s_snap_cb(&snap);

    char out[224];
    int n = snprintf(out, sizeof(out), "{\"ok\":true,\"reply\":\"%s\",\"state\":\"%s\"}",
                     reply, snap.state_name ? snap.state_name : "idle");
    return httpd_resp_send(req, out, n);
}

static esp_err_t handle_chat(httpd_req_t *req)
{
    add_cors_headers(req);
    httpd_resp_set_type(req, "application/json");

    char body[512] = {0};
    int total = req->content_len;
    if (total <= 0 || total >= (int)sizeof(body)) {
        httpd_resp_set_status(req, "400 Bad Request");
        return httpd_resp_sendstr(req, "{\"ok\":false,\"error\":\"invalid body\"}");
    }
    int received = 0;
    while (received < total) {
        int r = httpd_req_recv(req, body + received, total - received);
        if (r <= 0) return ESP_FAIL;
        received += r;
    }
    body[received] = '\0';

    char user_msg[384] = {0};
    cJSON *root = cJSON_Parse(body);
    if (root) {
        cJSON *m = cJSON_GetObjectItem(root, "message");
        if (cJSON_IsString(m)) strncpy(user_msg, m->valuestring, sizeof(user_msg) - 1);
        cJSON_Delete(root);
    }

    ai_chat_result_t *res = calloc(1, sizeof(ai_chat_result_t));
    if (!res) {
        httpd_resp_set_status(req, "500 Internal Server Error");
        return httpd_resp_sendstr(req, "{\"ok\":false,\"reply\":\"OOM\"}");
    }

    ai_agent_chat(user_msg, res);

    cJSON *out = cJSON_CreateObject();
    cJSON_AddBoolToObject(out, "ok", res->ok);
    cJSON_AddStringToObject(out, "reply", res->reply);
    cJSON_AddNumberToObject(out, "tool_calls", res->tool_calls);
    cJSON_AddStringToObject(out, "tool_log", res->tool_log);
    cJSON_AddStringToObject(out, "model", ai_agent_get_model());
    char *json_str = cJSON_PrintUnformatted(out);
    cJSON_Delete(out);
    free(res);

    esp_err_t err = httpd_resp_sendstr(req, json_str ? json_str : "{\"ok\":false}");
    free(json_str);
    return err;
}

static esp_err_t handle_chat_clear(httpd_req_t *req)
{
    add_cors_headers(req);
    httpd_resp_set_type(req, "application/json");
    ai_agent_clear_history();
    return httpd_resp_sendstr(req, "{\"ok\":true}");
}

static esp_err_t handle_ai_config(httpd_req_t *req)
{
    add_cors_headers(req);
    httpd_resp_set_type(req, "application/json");

    char body[512] = {0};
    int total = req->content_len;
    if (total <= 0 || total >= (int)sizeof(body)) {
        httpd_resp_set_status(req, "400 Bad Request");
        return httpd_resp_sendstr(req, "{\"ok\":false}");
    }
    int received = 0;
    while (received < total) {
        int r = httpd_req_recv(req, body + received, total - received);
        if (r <= 0) return ESP_FAIL;
        received += r;
    }
    body[received] = '\0';

    cJSON *root = cJSON_Parse(body);
    if (root) {
        cJSON *b = cJSON_GetObjectItem(root, "backend");
        if (cJSON_IsString(b) && b->valuestring[0]) {
            ai_agent_set_backend(b->valuestring);
        }
        cJSON *m = cJSON_GetObjectItem(root, "model");
        cJSON *u = cJSON_GetObjectItem(root, "api_url");
        cJSON *k = cJSON_GetObjectItem(root, "api_key");
        cJSON *memu = cJSON_GetObjectItem(root, "memory_url");
        ai_agent_set_config(
            cJSON_IsString(m) ? m->valuestring : NULL,
            cJSON_IsString(u) ? u->valuestring : NULL,
            cJSON_IsString(k) ? k->valuestring : NULL
        );
        if (cJSON_IsString(memu)) {
            ai_agent_set_memory_url(memu->valuestring);
        }
        cJSON_Delete(root);
    }

    char out[384];
    int n = snprintf(out, sizeof(out), "{\"ok\":true,\"backend\":\"%s\",\"model\":\"%s\",\"api_url\":\"%s\",\"memory_url\":\"%s\"}",
                     ai_agent_get_backend(), ai_agent_get_model(), ai_agent_get_api_url(), ai_agent_get_memory_url());
    return httpd_resp_send(req, out, n);
}

static void reboot_task(void *arg)
{
    (void)arg;
    vTaskDelay(pdMS_TO_TICKS(300));
    esp_restart();
}

static esp_err_t handle_reboot(httpd_req_t *req)
{
    add_cors_headers(req);
    httpd_resp_set_type(req, "application/json");
    httpd_resp_sendstr(req, "{\"ok\":true,\"rebooting\":true}");
    xTaskCreate(reboot_task, "reboot", 2048, NULL, 5, NULL);
    return ESP_OK;
}

static esp_err_t handle_bt_status(httpd_req_t *req)
{
    add_cors_headers(req);
    httpd_resp_set_type(req, "application/json");
    bt_audio_status_t bst;
    bt_audio_get_status(&bst);
    cJSON *root = cJSON_CreateObject();
    cJSON_AddBoolToObject(root, "ok", true);
    cJSON_AddBoolToObject(root, "initialized", bst.initialized);
    cJSON_AddBoolToObject(root, "scanning", bst.scanning);
    cJSON_AddBoolToObject(root, "connected", bst.connected);
    cJSON_AddBoolToObject(root, "connecting", bst.connecting);
    cJSON_AddStringToObject(root, "connected_name", bst.connected_name);
    cJSON_AddStringToObject(root, "connected_mac", bst.connected_mac);
    cJSON_AddStringToObject(root, "saved_name", bst.saved_name);
    cJSON_AddStringToObject(root, "saved_mac", bst.saved_mac);
    cJSON *devs = cJSON_AddArrayToObject(root, "devices");
    for (int i = 0; i < bst.device_count; i++) {
        cJSON *d = cJSON_CreateObject();
        cJSON_AddStringToObject(d, "name", bst.devices[i].name);
        cJSON_AddStringToObject(d, "mac", bst.devices[i].mac_str);
        cJSON_AddNumberToObject(d, "rssi", bst.devices[i].rssi);
        cJSON_AddItemToArray(devs, d);
    }
    char *js = cJSON_PrintUnformatted(root);
    cJSON_Delete(root);
    esp_err_t err = httpd_resp_sendstr(req, js ? js : "{\"ok\":false}");
    free(js);
    return err;
}

static esp_err_t handle_bt_scan(httpd_req_t *req)
{
    add_cors_headers(req);
    httpd_resp_set_type(req, "application/json");
    bool ok = bt_audio_start_scan();
    return httpd_resp_sendstr(req, ok ? "{\"ok\":true,\"scanning\":true}" : "{\"ok\":false}");
}

static esp_err_t handle_bt_connect(httpd_req_t *req)
{
    add_cors_headers(req);
    httpd_resp_set_type(req, "application/json");
    char body[256] = {0};
    int total = req->content_len;
    if (total > 0 && total < (int)sizeof(body)) {
        int rec = 0;
        while (rec < total) {
            int r = httpd_req_recv(req, body + rec, total - rec);
            if (r <= 0) break;
            rec += r;
        }
        body[rec] = '\0';
    }
    cJSON *root = cJSON_Parse(body);
    bool ok = false;
    if (root) {
        cJSON *mac = cJSON_GetObjectItem(root, "mac");
        cJSON *name = cJSON_GetObjectItem(root, "name");
        if (cJSON_IsString(mac) && mac->valuestring[0]) {
            ok = bt_audio_connect_mac(mac->valuestring, cJSON_IsString(name) ? name->valuestring : NULL);
        }
        cJSON_Delete(root);
    }
    return httpd_resp_sendstr(req, ok ? "{\"ok\":true,\"connecting\":true}" : "{\"ok\":false,\"error\":\"mac required\"}");
}

static esp_err_t handle_bt_disconnect(httpd_req_t *req)
{
    add_cors_headers(req);
    httpd_resp_set_type(req, "application/json");
    char body[128] = {0};
    int total = req->content_len;
    bool forget = false;
    if (total > 0 && total < (int)sizeof(body)) {
        int rec = httpd_req_recv(req, body, total);
        if (rec > 0) {
            body[rec] = '\0';
            cJSON *root = cJSON_Parse(body);
            if (root) {
                cJSON *f = cJSON_GetObjectItem(root, "forget");
                if (cJSON_IsBool(f)) forget = cJSON_IsTrue(f);
                cJSON_Delete(root);
            }
        }
    }
    bt_audio_disconnect(forget);
    return httpd_resp_sendstr(req, "{\"ok\":true}");
}

static esp_err_t handle_bt_chime(httpd_req_t *req)
{
    add_cors_headers(req);
    httpd_resp_set_type(req, "application/json");
    bt_audio_play_chime(880, 180);
    return httpd_resp_sendstr(req, "{\"ok\":true}");
}

static esp_err_t handle_bt_audio(httpd_req_t *req)
{
    add_cors_headers(req);
    httpd_resp_set_type(req, "application/json");
    if (!bt_audio_is_connected()) {
        return httpd_resp_sendstr(req, "{\"ok\":false,\"error\":\"no headphones connected\"}");
    }
    if (s_cmd_cb) {
        char rep[32];
        s_cmd_cb("J:STATE speaking", rep, sizeof(rep));
    }
    bt_audio_pcm_start();
    uint8_t buf[2048];
    int remaining = req->content_len;
    size_t total_written = 0;
    while (remaining > 0) {
        int to_read = remaining > (int)sizeof(buf) ? (int)sizeof(buf) : remaining;
        int r = httpd_req_recv(req, (char *)buf, to_read);
        if (r <= 0) {
            if (r == HTTPD_SOCK_ERR_TIMEOUT) continue;
            break;
        }
        total_written += bt_audio_write_pcm16k(buf, (size_t)r);
        remaining -= r;
    }
    bt_audio_pcm_finish();
    if (s_cmd_cb) {
        char rep[32];
        s_cmd_cb("J:AUTO", rep, sizeof(rep));
    }
    char out[96];
    int n = snprintf(out, sizeof(out), "{\"ok\":true,\"bytes\":%u}", (unsigned)total_written);
    return httpd_resp_send(req, out, n);
}

static void start_http_server(void)
{
    if (s_httpd != NULL) return;
    httpd_config_t cfg = HTTPD_DEFAULT_CONFIG();
    cfg.server_port = WIFI_BRIDGE_HTTP_PORT;
    cfg.max_uri_handlers = 20;
    cfg.max_open_sockets = 5;
    cfg.lru_purge_enable = true;
    cfg.stack_size = 10240;

    if (httpd_start(&s_httpd, &cfg) != ESP_OK) {
        ESP_LOGE(TAG, "Failed to start HTTP server");
        return;
    }

    const httpd_uri_t uris[] = {
        {.uri = "/",                  .method = HTTP_GET,     .handler = handle_root},
        {.uri = "/api/status",        .method = HTTP_GET,     .handler = handle_status},
        {.uri = "/api/fb",            .method = HTTP_GET,     .handler = handle_fb},
        {.uri = "/api/cmd",           .method = HTTP_POST,    .handler = handle_cmd_or_eye},
        {.uri = "/eye",               .method = HTTP_POST,    .handler = handle_cmd_or_eye},
        {.uri = "/api/chat",          .method = HTTP_POST,    .handler = handle_chat},
        {.uri = "/api/chat/clear",    .method = HTTP_POST,    .handler = handle_chat_clear},
        {.uri = "/api/ai/config",     .method = HTTP_POST,    .handler = handle_ai_config},
        {.uri = "/api/bt/status",     .method = HTTP_GET,     .handler = handle_bt_status},
        {.uri = "/api/bt/scan",       .method = HTTP_POST,    .handler = handle_bt_scan},
        {.uri = "/api/bt/connect",    .method = HTTP_POST,    .handler = handle_bt_connect},
        {.uri = "/api/bt/disconnect", .method = HTTP_POST,    .handler = handle_bt_disconnect},
        {.uri = "/api/bt/chime",      .method = HTTP_POST,    .handler = handle_bt_chime},
        {.uri = "/api/bt/audio",      .method = HTTP_POST,    .handler = handle_bt_audio},
        {.uri = "/api/reboot",        .method = HTTP_POST,    .handler = handle_reboot},
        {.uri = "/api/cmd",           .method = HTTP_OPTIONS, .handler = handle_options},
        {.uri = "/eye",               .method = HTTP_OPTIONS, .handler = handle_options},
        {.uri = "/api/chat",          .method = HTTP_OPTIONS, .handler = handle_options},
    };
    for (size_t i = 0; i < sizeof(uris) / sizeof(uris[0]); i++) {
        httpd_register_uri_handler(s_httpd, &uris[i]);
    }
    ESP_LOGI(TAG, "Jarvis-Orb AI Web UI ready at http://%s", s_ip_str);
}

static void wifi_event_handler(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    (void)arg;
    if (base == WIFI_EVENT && id == WIFI_EVENT_STA_START) {
        esp_wifi_connect();
    } else if (base == WIFI_EVENT && id == WIFI_EVENT_STA_DISCONNECTED) {
        s_wifi_connected = false;
        strncpy(s_ip_str, "reconnecting", sizeof(s_ip_str) - 1);
        esp_wifi_connect();
    } else if (base == IP_EVENT && id == IP_EVENT_STA_GOT_IP) {
        ip_event_got_ip_t *ev = (ip_event_got_ip_t *)data;
        snprintf(s_ip_str, sizeof(s_ip_str), IPSTR, IP2STR(&ev->ip_info.ip));
        s_wifi_connected = true;
        ESP_LOGI(TAG, "Wi-Fi connected! IP: %s", s_ip_str);
        start_http_server();
    }
}

void web_ui_start(web_ui_cmd_cb_t cmd_cb, web_ui_snapshot_cb_t snap_cb, web_ui_fb_cb_t fb_cb)
{
    s_cmd_cb = cmd_cb;
    s_snap_cb = snap_cb;
    s_fb_cb = fb_cb;

    esp_err_t ret = nvs_flash_init();
    if (ret == ESP_ERR_NVS_NO_FREE_PAGES || ret == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        ESP_ERROR_CHECK(nvs_flash_erase());
        ret = nvs_flash_init();
    }
    ESP_ERROR_CHECK(ret);

    ai_agent_init(cmd_cb, snap_cb);

    ESP_ERROR_CHECK(esp_netif_init());
    ESP_ERROR_CHECK(esp_event_loop_create_default());
    esp_netif_create_default_wifi_sta();

    wifi_init_config_t cfg = WIFI_INIT_CONFIG_DEFAULT();
    ESP_ERROR_CHECK(esp_wifi_init(&cfg));

    ESP_ERROR_CHECK(esp_event_handler_instance_register(WIFI_EVENT, ESP_EVENT_ANY_ID, &wifi_event_handler, NULL, NULL));
    ESP_ERROR_CHECK(esp_event_handler_instance_register(IP_EVENT, IP_EVENT_STA_GOT_IP, &wifi_event_handler, NULL, NULL));

    wifi_config_t wifi_cfg = {0};
    strncpy((char *)wifi_cfg.sta.ssid, WIFI_BRIDGE_SSID, sizeof(wifi_cfg.sta.ssid) - 1);
    strncpy((char *)wifi_cfg.sta.password, WIFI_BRIDGE_PASS, sizeof(wifi_cfg.sta.password) - 1);
    wifi_cfg.sta.threshold.authmode = WIFI_AUTH_WPA2_PSK;

    ESP_ERROR_CHECK(esp_wifi_set_mode(WIFI_MODE_STA));
    ESP_ERROR_CHECK(esp_wifi_set_config(WIFI_IF_STA, &wifi_cfg));
    ESP_ERROR_CHECK(esp_wifi_start());
    esp_wifi_set_max_tx_power(74);
    // WIFI_PS_MIN_MODEM is required for ESP32 Wi-Fi + Classic BT radio coexistence!
    esp_wifi_set_ps(WIFI_PS_MIN_MODEM);

    ESP_LOGI(TAG, "Connecting to Wi-Fi \"%s\"...", WIFI_BRIDGE_SSID);
}
