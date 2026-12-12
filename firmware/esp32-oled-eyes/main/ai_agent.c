#include "ai_agent.h"
#include "eyes_config.h"
#include "r1_os.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "cJSON.h"
#include "driver/gpio.h"
#include "driver/uart.h"
#include "esp_crt_bundle.h"
#include "esp_http_client.h"
#include "esp_log.h"
#include "esp_system.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "nvs.h"

static const char *TAG = "ai_agent";

#define AI_HISTORY_MAX       6
#define AI_MSG_MAX_LEN       384
#define AI_RESP_BUF_SIZE     8192
#define AI_HTTP_TIMEOUT_MS   25000

typedef struct {
    char role[12];
    char text[AI_MSG_MAX_LEN];
} chat_turn_t;

static SemaphoreHandle_t s_ai_lock = NULL;
static web_ui_cmd_cb_t s_cmd_cb = NULL;
static web_ui_snapshot_cb_t s_snap_cb = NULL;
static chat_turn_t s_history[AI_HISTORY_MAX];
static int s_history_count = 0;

static char s_backend[24] = AI_DEFAULT_BACKEND;
static char s_api_url[192] = AI_DEFAULT_API_URL;
static char s_model[64] = AI_DEFAULT_MODEL;
static char s_api_key[160] = AI_DEFAULT_API_KEY;
static char s_memory_url[128] = AI_DEFAULT_MEMORY_URL;

static SemaphoreHandle_t s_usb_mem_sem = NULL;
static char s_usb_mem_buf[768];
static SemaphoreHandle_t s_usb_ai_sem = NULL;
static char s_usb_ai_buf[768];

void ai_agent_on_usb_mem_response(const char *payload)
{
    if (!payload) return;
    strncpy(s_usb_mem_buf, payload, sizeof(s_usb_mem_buf) - 1);
    s_usb_mem_buf[sizeof(s_usb_mem_buf) - 1] = '\0';
    if (s_usb_mem_sem) xSemaphoreGive(s_usb_mem_sem);
}

void ai_agent_on_usb_ai_response(const char *payload)
{
    if (!payload) return;
    strncpy(s_usb_ai_buf, payload, sizeof(s_usb_ai_buf) - 1);
    s_usb_ai_buf[sizeof(s_usb_ai_buf) - 1] = '\0';
    if (s_usb_ai_sem) xSemaphoreGive(s_usb_ai_sem);
}

static bool local_usb_ai_request(const char *user_message, char *out, size_t out_len)
{
#if JARVIS_SERIAL_ENABLE
    if (!s_usb_ai_sem || !user_message || !user_message[0]) return false;
    xSemaphoreTake(s_usb_ai_sem, 0);
    s_usb_ai_buf[0] = '\0';
    char clean[384];
    size_t n = 0;
    for (size_t i = 0; user_message[i] && n + 1 < sizeof(clean); i++) {
        char c = user_message[i];
        clean[n++] = (c == '\r' || c == '\n') ? ' ' : c;
    }
    clean[n] = '\0';
    uart_write_bytes(JARVIS_UART_PORT, "J:AI_ASK ", 9);
    uart_write_bytes(JARVIS_UART_PORT, clean, n);
    uart_write_bytes(JARVIS_UART_PORT, "\n", 1);
    if (xSemaphoreTake(s_usb_ai_sem, pdMS_TO_TICKS(30000)) == pdTRUE && s_usb_ai_buf[0] != '\0') {
        snprintf(out, out_len, "%.*s", (int)(out_len > 0 ? out_len - 1 : 0), s_usb_ai_buf);
        return true;
    }
#endif
    return false;
}

static bool memory_usb_request(const char *cmd_line, char *out, size_t out_len)
{
#if JARVIS_SERIAL_ENABLE
    if (!s_usb_mem_sem || !cmd_line) return false;
    // Drain any stale semaphore token
    xSemaphoreTake(s_usb_mem_sem, 0);
    s_usb_mem_buf[0] = '\0';
    uart_write_bytes(JARVIS_UART_PORT, cmd_line, strlen(cmd_line));
    uart_write_bytes(JARVIS_UART_PORT, "\n", 1);
    if (xSemaphoreTake(s_usb_mem_sem, pdMS_TO_TICKS(2500)) == pdTRUE && s_usb_mem_buf[0] != '\0') {
        snprintf(out, out_len, "%.*s", (int)(out_len > 0 ? out_len - 1 : 0), s_usb_mem_buf);
        return true;
    }
#endif
    return false;
}

typedef struct {
    char *buf;
    size_t len;
    size_t cap;
} http_buf_t;

static esp_err_t http_ev_handler(esp_http_client_event_t *evt)
{
    http_buf_t *hb = (http_buf_t *)evt->user_data;
    if (evt->event_id == HTTP_EVENT_ON_DATA && hb && evt->data && evt->data_len > 0) {
        size_t avail = (hb->cap > hb->len + 1) ? (hb->cap - hb->len - 1) : 0;
        size_t copy = ((size_t)evt->data_len < avail) ? (size_t)evt->data_len : avail;
        if (copy > 0) {
            memcpy(hb->buf + hb->len, evt->data, copy);
            hb->len += copy;
            hb->buf[hb->len] = '\0';
        }
    }
    return ESP_OK;
}

static void set_eye_cmd(const char *cmd)
{
    if (!s_cmd_cb) return;
    char tmp[64];
    s_cmd_cb(cmd, tmp, sizeof(tmp));
}

static void history_push(const char *role, const char *text)
{
    if (!text || text[0] == '\0') return;
    if (s_history_count >= AI_HISTORY_MAX) {
        memmove(&s_history[0], &s_history[1], sizeof(chat_turn_t) * (AI_HISTORY_MAX - 1));
        s_history_count = AI_HISTORY_MAX - 1;
    }
    strncpy(s_history[s_history_count].role, role, sizeof(s_history[0].role) - 1);
    s_history[s_history_count].role[sizeof(s_history[0].role) - 1] = '\0';
    strncpy(s_history[s_history_count].text, text, sizeof(s_history[0].text) - 1);
    s_history[s_history_count].text[sizeof(s_history[0].text) - 1] = '\0';
    s_history_count++;
}

static bool local_wifi_ai_request(const char *user_message, char *out, size_t out_len)
{
    if (!s_memory_url[0] || !user_message || !user_message[0]) return false;
    cJSON *req = cJSON_CreateObject();
    cJSON_AddStringToObject(req, "message", user_message);
    char *body = cJSON_PrintUnformatted(req);
    cJSON_Delete(req);
    if (!body) return false;

    char url[192];
    snprintf(url, sizeof(url), "%s/api/local-ai", s_memory_url);
    char *resp = malloc(1536);
    if (!resp) {
        free(body);
        return false;
    }
    http_buf_t hb = {.buf = resp, .len = 0, .cap = 1536};
    resp[0] = '\0';

    esp_http_client_config_t cfg = {
        .url = url,
        .event_handler = http_ev_handler,
        .user_data = &hb,
        .timeout_ms = 30000,
        .buffer_size = 1024,
        .buffer_size_tx = 512,
    };
    esp_http_client_handle_t client = esp_http_client_init(&cfg);
    int status = -1;
    if (client) {
        esp_http_client_set_method(client, HTTP_METHOD_POST);
        esp_http_client_set_header(client, "Content-Type", "application/json");
        esp_http_client_set_post_field(client, body, strlen(body));
        esp_err_t err = esp_http_client_perform(client);
        if (err == ESP_OK) status = esp_http_client_get_status_code(client);
        esp_http_client_cleanup(client);
    }
    free(body);

    bool ok = false;
    if (status == 200) {
        cJSON *root = cJSON_Parse(resp);
        cJSON *rep = root ? cJSON_GetObjectItem(root, "reply") : NULL;
        if (cJSON_IsString(rep) && rep->valuestring[0]) {
            snprintf(out, out_len, "%.*s", (int)(out_len > 0 ? out_len - 1 : 0), rep->valuestring);
            ok = true;
        }
        if (root) cJSON_Delete(root);
    }
    free(resp);
    return ok;
}

static bool local_ai_request(const char *user_message, bool prefer_usb, char *out, size_t out_len)
{
    if (prefer_usb) {
        return local_usb_ai_request(user_message, out, out_len) ||
               local_wifi_ai_request(user_message, out, out_len);
    }
    return local_wifi_ai_request(user_message, out, out_len) ||
           local_usb_ai_request(user_message, out, out_len);
}

static int memory_http_request(esp_http_client_method_t method, const char *path_suffix,
                               const char *json_body, char *resp_buf, size_t resp_cap)
{
    if (!s_memory_url[0]) return -1;
    char url[192];
    snprintf(url, sizeof(url), "%s%s", s_memory_url, path_suffix);
    http_buf_t hb = {.buf = resp_buf, .len = 0, .cap = resp_cap};
    resp_buf[0] = '\0';

    esp_http_client_config_t cfg = {
        .url = url,
        .event_handler = http_ev_handler,
        .user_data = &hb,
        .timeout_ms = 2500,
        .buffer_size = 1024,
        .buffer_size_tx = 512,
    };
    esp_http_client_handle_t client = esp_http_client_init(&cfg);
    if (!client) return -1;
    esp_http_client_set_method(client, method);
    if (json_body) {
        esp_http_client_set_header(client, "Content-Type", "application/json");
        esp_http_client_set_post_field(client, json_body, strlen(json_body));
    }
    esp_err_t err = esp_http_client_perform(client);
    int status = (err == ESP_OK) ? esp_http_client_get_status_code(client) : -1;
    esp_http_client_cleanup(client);
    return status;
}

static bool is_safe_gpio(int pin)
{
    if (pin < 0 || pin > 33) return false;
    if (pin >= 6 && pin <= 11) return false;
    if (pin == 1 || pin == 3 || pin == 18 || pin == 21 || pin == 22) return false;
    if (pin == 20 || pin == 24 || pin == 28 || pin == 29 || pin == 30 || pin == 31) return false;
    return true;
}

static void exec_tool(const char *name, const char *args_json, char *out, size_t out_len)
{
    cJSON *args = cJSON_Parse(args_json ? args_json : "{}");
    if (strcmp(name, "get_health") == 0) {
        web_ui_snapshot_t snap = {.state_name = "idle", .oled_addr = 0x3C};
        if (s_snap_cb) s_snap_cb(&snap);
        snprintf(out, out_len,
                 "Health OK | State: %s | OLED: %s (0x%02X) | Free heap: %lu B | Min heap: %lu B | Uptime: %lld s",
                 snap.state_name ? snap.state_name : "idle",
                 snap.oled_ok ? "connected" : "disconnected",
                 (unsigned)snap.oled_addr,
                 (unsigned long)esp_get_free_heap_size(),
                 (unsigned long)esp_get_minimum_free_heap_size(),
                 (long long)(esp_timer_get_time() / 1000000));
    } else if (strcmp(name, "set_eyes") == 0) {
        cJSON *st = args ? cJSON_GetObjectItem(args, "state") : NULL;
        cJSON *act = args ? cJSON_GetObjectItem(args, "action") : NULL;
        cJSON *dx = args ? cJSON_GetObjectItem(args, "dx") : NULL;
        cJSON *dy = args ? cJSON_GetObjectItem(args, "dy") : NULL;
        char cmd[64] = {0};
        char rep[64] = "OK";
        if (cJSON_IsString(st) && st->valuestring[0]) {
            snprintf(cmd, sizeof(cmd), "J:STATE %s", st->valuestring);
        } else if (cJSON_IsString(act) && strcmp(act->valuestring, "blink") == 0) {
            snprintf(cmd, sizeof(cmd), "J:BLINK");
        } else if (cJSON_IsString(act) && strcmp(act->valuestring, "wink") == 0) {
            snprintf(cmd, sizeof(cmd), "J:WINK");
        } else if (cJSON_IsString(act) && strcmp(act->valuestring, "auto") == 0) {
            snprintf(cmd, sizeof(cmd), "J:AUTO");
        } else if (cJSON_IsNumber(dx) && cJSON_IsNumber(dy)) {
            snprintf(cmd, sizeof(cmd), "J:GAZE %.0f %.0f", dx->valuedouble, dy->valuedouble);
        }
        if (cmd[0] && s_cmd_cb) {
            s_cmd_cb(cmd, rep, sizeof(rep));
            snprintf(out, out_len, "Executed %s -> %s", cmd, rep);
        } else {
            snprintf(out, out_len, "No valid eye parameter provided");
        }
    } else if (strcmp(name, "gpio_write") == 0) {
        cJSON *pin_j = args ? cJSON_GetObjectItem(args, "pin") : NULL;
        cJSON *val_j = args ? cJSON_GetObjectItem(args, "value") : NULL;
        int pin = cJSON_IsNumber(pin_j) ? pin_j->valueint : -1;
        int val = cJSON_IsNumber(val_j) ? (val_j->valueint ? 1 : 0) : -1;
        if (!is_safe_gpio(pin) || val < 0) {
            snprintf(out, out_len, "Error: invalid or protected GPIO pin %d", pin);
        } else {
            gpio_reset_pin((gpio_num_t)pin);
            gpio_set_direction((gpio_num_t)pin, GPIO_MODE_OUTPUT);
            gpio_set_level((gpio_num_t)pin, val);
            snprintf(out, out_len, "GPIO %d set to %d", pin, val);
        }
    } else if (strcmp(name, "gpio_read") == 0) {
        cJSON *pin_j = args ? cJSON_GetObjectItem(args, "pin") : NULL;
        int pin = cJSON_IsNumber(pin_j) ? pin_j->valueint : -1;
        if (!is_safe_gpio(pin)) {
            snprintf(out, out_len, "Error: invalid or protected GPIO pin %d", pin);
        } else {
            gpio_set_direction((gpio_num_t)pin, GPIO_MODE_INPUT);
            int val = gpio_get_level((gpio_num_t)pin);
            snprintf(out, out_len, "GPIO %d level is %d", pin, val);
        }
    } else if (strcmp(name, "memory_recall") == 0) {
        char *buf = malloc(3072);
        if (!buf) {
            snprintf(out, out_len, "Out of memory");
        } else {
            int st = memory_http_request(HTTP_METHOD_GET, "/api/memory", NULL, buf, 3072);
            if (st != 200) {
                if (!memory_usb_request("J:MEM_GET", out, out_len)) {
                    snprintf(out, out_len, "Laptop memory unreachable via Wi-Fi (%s) or USB", s_memory_url);
                }
            } else {
                cJSON *root = cJSON_Parse(buf);
                cJSON *facts = root ? cJSON_GetObjectItem(root, "facts") : NULL;
                size_t pos = 0;
                pos += (size_t)snprintf(out + pos, out_len - pos, "Facts:");
                if (facts && cJSON_IsArray(facts)) {
                    int n = cJSON_GetArraySize(facts);
                    for (int i = 0; i < n && pos + 16 < out_len; i++) {
                        cJSON *f = cJSON_GetArrayItem(facts, i);
                        cJSON *txt = f ? cJSON_GetObjectItem(f, "text") : NULL;
                        if (cJSON_IsString(txt)) {
                            pos += (size_t)snprintf(out + pos, out_len - pos, " [%s]", txt->valuestring);
                        }
                    }
                }
                if (root) cJSON_Delete(root);
            }
            free(buf);
        }
    } else if (strcmp(name, "memory_save") == 0) {
        cJSON *txt = args ? cJSON_GetObjectItem(args, "text") : NULL;
        if (!cJSON_IsString(txt) || !txt->valuestring[0]) {
            snprintf(out, out_len, "Error: missing text to save");
        } else {
            cJSON *req = cJSON_CreateObject();
            cJSON_AddStringToObject(req, "text", txt->valuestring);
            char *body = cJSON_PrintUnformatted(req);
            cJSON_Delete(req);
            char resp[256] = {0};
            int st = body ? memory_http_request(HTTP_METHOD_POST, "/api/memory/facts", body, resp, sizeof(resp)) : -1;
            free(body);
            if (st == 200) {
                snprintf(out, out_len, "Saved fact to laptop via Wi-Fi: %s", txt->valuestring);
            } else {
                char usb_cmd[280];
                snprintf(usb_cmd, sizeof(usb_cmd), "J:MEM_SAVE %.240s", txt->valuestring);
                if (!memory_usb_request(usb_cmd, out, out_len)) {
                    snprintf(out, out_len, "Failed to save fact via Wi-Fi (HTTP %d) or USB", st);
                }
            }
        }
    } else if (strcmp(name, "memory_backup") == 0) {
        cJSON *lbl = args ? cJSON_GetObjectItem(args, "label") : NULL;
        const char *label = (cJSON_IsString(lbl) && lbl->valuestring[0]) ? lbl->valuestring : "esp32";
        char body[96];
        snprintf(body, sizeof(body), "{\"label\":\"%.32s\"}", label);
        char resp[256] = {0};
        int st = memory_http_request(HTTP_METHOD_POST, "/api/memory/backup", body, resp, sizeof(resp));
        if (st == 200) {
            snprintf(out, out_len, "Laptop memory backup created via Wi-Fi: %.180s", resp);
        } else {
            char usb_cmd[64];
            snprintf(usb_cmd, sizeof(usb_cmd), "J:MEM_BACKUP %.32s", label);
            if (!memory_usb_request(usb_cmd, out, out_len)) {
                snprintf(out, out_len, "Backup failed via Wi-Fi (HTTP %d) and USB", st);
            }
        }
    } else {
        snprintf(out, out_len, "Unknown tool: %s", name);
    }
    if (args) cJSON_Delete(args);
}

static cJSON *build_tools_array(void)
{
    static const char *TOOLS_JSON =
        "["
        "{\"type\":\"function\",\"function\":{\"name\":\"get_health\",\"description\":\"Read ESP32 heap memory, uptime, OLED status, and current eye state.\",\"parameters\":{\"type\":\"object\",\"properties\":{}}}},"
        "{\"type\":\"function\",\"function\":{\"name\":\"set_eyes\",\"description\":\"Control the ESP32 0.96 inch blue Anki Cozmo OLED eyes. Pass state (idle|listening|surprised|awe|thinking|skeptic|speaking|tool|focused|squint|happy|glee|concerned|sad|worried|angry|furious|scared|curious|sleep|sleepy|bored), action (blink|wink|auto), or gaze dx (-14..14) and dy (-5..5).\",\"parameters\":{\"type\":\"object\",\"properties\":{\"state\":{\"type\":\"string\"},\"action\":{\"type\":\"string\"},\"dx\":{\"type\":\"number\"},\"dy\":{\"type\":\"number\"}}}}},"
        "{\"type\":\"function\",\"function\":{\"name\":\"gpio_write\",\"description\":\"Set a safe ESP32 GPIO output pin high (1) or low (0). Pin 2 is the onboard LED.\",\"parameters\":{\"type\":\"object\",\"properties\":{\"pin\":{\"type\":\"integer\"},\"value\":{\"type\":\"integer\"}},\"required\":[\"pin\",\"value\"]}}},"
        "{\"type\":\"function\",\"function\":{\"name\":\"gpio_read\",\"description\":\"Read a safe ESP32 GPIO pin digital level (0 or 1).\",\"parameters\":{\"type\":\"object\",\"properties\":{\"pin\":{\"type\":\"integer\"}},\"required\":[\"pin\"]}}},"
        "{\"type\":\"function\",\"function\":{\"name\":\"memory_recall\",\"description\":\"Recall saved long-term Jarvis memory facts about Aiden from the laptop memory server.\",\"parameters\":{\"type\":\"object\",\"properties\":{}}}},"
        "{\"type\":\"function\",\"function\":{\"name\":\"memory_save\",\"description\":\"Save a lasting fact about Aiden to the laptop Jarvis memory store (never save passwords or API keys).\",\"parameters\":{\"type\":\"object\",\"properties\":{\"text\":{\"type\":\"string\"}},\"required\":[\"text\"]}}},"
        "{\"type\":\"function\",\"function\":{\"name\":\"memory_backup\",\"description\":\"Create a timestamped backup snapshot of Jarvis memory on Aiden's laptop.\",\"parameters\":{\"type\":\"object\",\"properties\":{\"label\":{\"type\":\"string\"}}}}}"
        "]";
    return cJSON_Parse(TOOLS_JSON);
}

static int send_llm_request(const char *payload, char *resp_buf, size_t resp_cap)
{
    http_buf_t hb = {.buf = resp_buf, .len = 0, .cap = resp_cap};
    resp_buf[0] = '\0';

    esp_http_client_config_t cfg = {
        .url = s_api_url,
        .event_handler = http_ev_handler,
        .user_data = &hb,
        .timeout_ms = AI_HTTP_TIMEOUT_MS,
        .crt_bundle_attach = esp_crt_bundle_attach,
        .buffer_size = 2048,
        .buffer_size_tx = 2048,
    };

    esp_http_client_handle_t client = esp_http_client_init(&cfg);
    if (!client) return -1;

    char auth[200];
    snprintf(auth, sizeof(auth), "Bearer %s", s_api_key);
    esp_http_client_set_method(client, HTTP_METHOD_POST);
    esp_http_client_set_header(client, "Content-Type", "application/json");
    esp_http_client_set_header(client, "Authorization", auth);
    esp_http_client_set_post_field(client, payload, strlen(payload));

    esp_err_t err = esp_http_client_perform(client);
    int status = (err == ESP_OK) ? esp_http_client_get_status_code(client) : -1;
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "HTTP error: %s", esp_err_to_name(err));
    }
    esp_http_client_cleanup(client);
    return status;
}

static void load_nvs_config(void)
{
    nvs_handle_t h;
    if (nvs_open("jarvis_ai", NVS_READONLY, &h) != ESP_OK) return;
    size_t len = sizeof(s_backend);
    nvs_get_str(h, "backend", s_backend, &len);
    len = sizeof(s_model);
    nvs_get_str(h, "model", s_model, &len);
    len = sizeof(s_api_url);
    nvs_get_str(h, "api_url", s_api_url, &len);
    len = sizeof(s_api_key);
    nvs_get_str(h, "api_key", s_api_key, &len);
    len = sizeof(s_memory_url);
    nvs_get_str(h, "memory_url", s_memory_url, &len);
    nvs_close(h);
}

void ai_agent_init(web_ui_cmd_cb_t cmd_cb, web_ui_snapshot_cb_t snap_cb)
{
    s_cmd_cb = cmd_cb;
    s_snap_cb = snap_cb;
    if (!s_ai_lock) s_ai_lock = xSemaphoreCreateMutex();
    if (!s_usb_mem_sem) s_usb_mem_sem = xSemaphoreCreateBinary();
    if (!s_usb_ai_sem) s_usb_ai_sem = xSemaphoreCreateBinary();
    load_nvs_config();
    ESP_LOGI(TAG, "AI agent ready (model=%s)", s_model);
}

void ai_agent_clear_history(void)
{
    if (s_ai_lock && xSemaphoreTake(s_ai_lock, pdMS_TO_TICKS(1000)) == pdTRUE) {
        s_history_count = 0;
        xSemaphoreGive(s_ai_lock);
    }
}

const char *ai_agent_get_backend(void) { return s_backend; }
const char *ai_agent_get_model(void) { return s_model; }
const char *ai_agent_get_api_url(void) { return s_api_url; }
const char *ai_agent_get_memory_url(void) { return s_memory_url; }

bool ai_agent_set_backend(const char *backend)
{
    if (!backend || !backend[0]) return false;
    if (s_ai_lock && xSemaphoreTake(s_ai_lock, pdMS_TO_TICKS(1000)) != pdTRUE) return false;

    if (strcmp(backend, "antigravity") == 0) {
        strcpy(s_backend, "antigravity");
        strncpy(s_api_url, AI_ANTIGRAVITY_URL, sizeof(s_api_url) - 1);
        strncpy(s_model, AI_ANTIGRAVITY_MODEL, sizeof(s_model) - 1);
    } else if (strcmp(backend, "openclaw") == 0) {
        strcpy(s_backend, "openclaw");
        strncpy(s_api_url, AI_OPENCLAW_URL, sizeof(s_api_url) - 1);
        strncpy(s_model, AI_OPENCLAW_MODEL, sizeof(s_model) - 1);
    } else if (strcmp(backend, "hermes") == 0) {
        strcpy(s_backend, "hermes");
        strncpy(s_api_url, AI_HERMES_URL, sizeof(s_api_url) - 1);
        strncpy(s_model, AI_HERMES_MODEL, sizeof(s_model) - 1);
    } else if (strcmp(backend, "local") == 0) {
        strcpy(s_backend, "local");
        strncpy(s_api_url, AI_LOCAL_URL, sizeof(s_api_url) - 1);
        strncpy(s_model, AI_LOCAL_MODEL, sizeof(s_model) - 1);
    } else {
        strcpy(s_backend, "gemini");
        strncpy(s_api_url, AI_DEFAULT_API_URL, sizeof(s_api_url) - 1);
        strncpy(s_model, AI_DEFAULT_MODEL, sizeof(s_model) - 1);
    }
    s_api_url[sizeof(s_api_url) - 1] = '\0';
    s_model[sizeof(s_model) - 1] = '\0';

    nvs_handle_t h;
    if (nvs_open("jarvis_ai", NVS_READWRITE, &h) == ESP_OK) {
        nvs_set_str(h, "backend", s_backend);
        nvs_set_str(h, "api_url", s_api_url);
        nvs_set_str(h, "model", s_model);
        nvs_commit(h);
        nvs_close(h);
    }
    if (s_ai_lock) xSemaphoreGive(s_ai_lock);
    ESP_LOGI(TAG, "Switched AI backend -> %s (%s @ %s)", s_backend, s_model, s_api_url);
    return true;
}

void ai_agent_set_memory_url(const char *memory_url)
{
    if (!memory_url || !memory_url[0]) return;
    if (s_ai_lock && xSemaphoreTake(s_ai_lock, pdMS_TO_TICKS(1000)) != pdTRUE) return;
    strncpy(s_memory_url, memory_url, sizeof(s_memory_url) - 1);
    s_memory_url[sizeof(s_memory_url) - 1] = '\0';
    nvs_handle_t h;
    if (nvs_open("jarvis_ai", NVS_READWRITE, &h) == ESP_OK) {
        nvs_set_str(h, "memory_url", s_memory_url);
        nvs_commit(h);
        nvs_close(h);
    }
    if (s_ai_lock) xSemaphoreGive(s_ai_lock);
}

bool ai_agent_set_config(const char *model, const char *api_url, const char *api_key)
{
    if (s_ai_lock && xSemaphoreTake(s_ai_lock, pdMS_TO_TICKS(1000)) != pdTRUE) return false;
    if (model && model[0]) {
        strncpy(s_model, model, sizeof(s_model) - 1);
        s_model[sizeof(s_model) - 1] = '\0';
    }
    if (api_url && api_url[0]) {
        strncpy(s_api_url, api_url, sizeof(s_api_url) - 1);
        s_api_url[sizeof(s_api_url) - 1] = '\0';
    }
    if (api_key && api_key[0]) {
        strncpy(s_api_key, api_key, sizeof(s_api_key) - 1);
        s_api_key[sizeof(s_api_key) - 1] = '\0';
    }
    nvs_handle_t h;
    if (nvs_open("jarvis_ai", NVS_READWRITE, &h) == ESP_OK) {
        nvs_set_str(h, "model", s_model);
        nvs_set_str(h, "api_url", s_api_url);
        nvs_set_str(h, "api_key", s_api_key);
        nvs_commit(h);
        nvs_close(h);
    }
    if (s_ai_lock) xSemaphoreGive(s_ai_lock);
    return true;
}

void ai_agent_chat(const char *user_message, ai_chat_result_t *out)
{
    memset(out, 0, sizeof(*out));
    if (!user_message || !user_message[0]) {
        snprintf(out->reply, sizeof(out->reply), "Empty message.");
        return;
    }
    if (!s_ai_lock || xSemaphoreTake(s_ai_lock, pdMS_TO_TICKS(500)) != pdTRUE) {
        snprintf(out->reply, sizeof(out->reply), "Agent is busy processing another turn.");
        return;
    }

    char *resp_buf = malloc(AI_RESP_BUF_SIZE);
    if (!resp_buf) {
        snprintf(out->reply, sizeof(out->reply), "Out of memory allocating response buffer.");
        xSemaphoreGive(s_ai_lock);
        return;
    }

    set_eye_cmd("J:STATE thinking");

    // Direct local llama.cpp mode (works over both Wi-Fi LAN and USB Serial, zero internet required!)
    if (strcmp(s_model, "local-usb") == 0 || strcmp(s_model, "local-wifi") == 0 ||
        strcmp(s_model, "local-llama") == 0 || strcmp(s_model, "llama.cpp") == 0) {
        bool prefer_usb = (strcmp(s_model, "local-usb") == 0);
        if (local_ai_request(user_message, prefer_usb, out->reply, sizeof(out->reply))) {
            out->ok = true;
            history_push("user", user_message);
            history_push("assistant", out->reply);
            set_eye_cmd("J:STATE speaking");
        } else {
            snprintf(out->reply, sizeof(out->reply), "Local llama.cpp did not respond via Wi-Fi or USB.");
            set_eye_cmd("J:STATE concerned");
        }
        free(resp_buf);
        xSemaphoreGive(s_ai_lock);
        return;
    }

    cJSON *messages = cJSON_CreateArray();
    cJSON *sys_msg = cJSON_CreateObject();
    cJSON_AddStringToObject(sys_msg, "role", "system");
    cJSON_AddStringToObject(sys_msg, "content",
        "You are Jarvis, an ESPClaw AI agent running natively on an ESP32-WROOM with 0.96 inch blue Anki Cozmo OLED eyes. "
        "Keep answers concise, helpful, and witty. Use your tools (set_eyes, get_health, gpio_write, gpio_read) for hardware/expressions, "
        "and use memory_recall, memory_save, and memory_backup to remember facts about Aiden and back them up to Aiden's laptop.");
    cJSON_AddItemToArray(messages, sys_msg);

    for (int i = 0; i < s_history_count; i++) {
        cJSON *m = cJSON_CreateObject();
        cJSON_AddStringToObject(m, "role", s_history[i].role);
        cJSON_AddStringToObject(m, "content", s_history[i].text);
        cJSON_AddItemToArray(messages, m);
    }

    cJSON *um = cJSON_CreateObject();
    cJSON_AddStringToObject(um, "role", "user");
    cJSON_AddStringToObject(um, "content", user_message);
    cJSON_AddItemToArray(messages, um);

    bool is_google = (strstr(s_api_url, "generativelanguage.googleapis.com") != NULL);
    bool eye_set_by_tool = false;

    for (int round = 0; round < AI_MAX_TOOL_ROUNDS; round++) {
        cJSON *req = cJSON_CreateObject();
        cJSON_AddStringToObject(req, "model", s_model);
        cJSON_AddNumberToObject(req, "max_completion_tokens", 512);
        cJSON_AddItemReferenceToObject(req, "messages", messages);
        cJSON *tools = build_tools_array();
        if (tools) cJSON_AddItemToObject(req, "tools", tools);

        char *payload = cJSON_PrintUnformatted(req);
        cJSON_Delete(req);
        if (!payload) {
            snprintf(out->reply, sizeof(out->reply), "Failed to serialize LLM request.");
            break;
        }

        int status = send_llm_request(payload, resp_buf, AI_RESP_BUF_SIZE);
        free(payload);

        if (status != 200) {
            ESP_LOGW(TAG, "Cloud LLM HTTP %d; trying local llama.cpp (Wi-Fi / USB) fallback...", status);
            if (local_ai_request(user_message, false, out->reply, sizeof(out->reply))) {
                out->ok = true;
                history_push("user", user_message);
                history_push("assistant", out->reply);
                set_eye_cmd("J:STATE speaking");
            } else {
                ESP_LOGE(TAG, "LLM HTTP %d: %.200s", status, resp_buf);
                snprintf(out->reply, sizeof(out->reply), "LLM API error (HTTP %d) & local Wi-Fi/USB offline", status);
                set_eye_cmd("J:STATE concerned");
            }
            break;
        }

        cJSON *parsed = cJSON_Parse(resp_buf);
        cJSON *choices = parsed ? cJSON_GetObjectItem(parsed, "choices") : NULL;
        cJSON *first = (choices && cJSON_IsArray(choices)) ? cJSON_GetArrayItem(choices, 0) : NULL;
        cJSON *msg = first ? cJSON_GetObjectItem(first, "message") : NULL;
        if (!msg) {
            snprintf(out->reply, sizeof(out->reply), "Invalid LLM response.");
            if (parsed) cJSON_Delete(parsed);
            break;
        }

        cJSON *tcs = cJSON_GetObjectItem(msg, "tool_calls");
        if (tcs && cJSON_IsArray(tcs) && cJSON_GetArraySize(tcs) > 0) {
            cJSON *tc = cJSON_GetArrayItem(tcs, 0);
            cJSON *id_j = cJSON_GetObjectItem(tc, "id");
            cJSON *fn_j = cJSON_GetObjectItem(tc, "function");
            cJSON *name_j = fn_j ? cJSON_GetObjectItem(fn_j, "name") : NULL;
            cJSON *args_j = fn_j ? cJSON_GetObjectItem(fn_j, "arguments") : NULL;

            const char *tc_id = cJSON_IsString(id_j) ? id_j->valuestring : "call_1";
            const char *fn_name = cJSON_IsString(name_j) ? name_j->valuestring : "";
            const char *fn_args = cJSON_IsString(args_j) ? args_j->valuestring : "{}";

            set_eye_cmd("J:STATE tool");
            char tool_res[256] = {0};
            exec_tool(fn_name, fn_args, tool_res, sizeof(tool_res));
            if (strcmp(fn_name, "set_eyes") == 0) eye_set_by_tool = true;
            out->tool_calls++;

            size_t cur_len = strlen(out->tool_log);
            if (cur_len + 16 < sizeof(out->tool_log)) {
                snprintf(out->tool_log + cur_len, sizeof(out->tool_log) - cur_len,
                         "%s%s(%s) -> %s", cur_len ? "\n" : "", fn_name, fn_args, tool_res);
            }

            cJSON *am = cJSON_CreateObject();
            cJSON_AddStringToObject(am, "role", "assistant");
            cJSON_AddNullToObject(am, "content");
            cJSON *tc_arr = cJSON_AddArrayToObject(am, "tool_calls");
            cJSON *tc_copy = cJSON_CreateObject();
            cJSON_AddStringToObject(tc_copy, "id", tc_id);
            cJSON_AddStringToObject(tc_copy, "type", "function");
            if (is_google) {
                cJSON *ex = cJSON_AddObjectToObject(tc_copy, "extra_content");
                cJSON *gg = cJSON_AddObjectToObject(ex, "google");
                cJSON_AddStringToObject(gg, "thought_signature", "skip_thought_signature_validator");
            }
            cJSON *fn_copy = cJSON_AddObjectToObject(tc_copy, "function");
            cJSON_AddStringToObject(fn_copy, "name", fn_name);
            cJSON_AddStringToObject(fn_copy, "arguments", fn_args);
            cJSON_AddItemToArray(tc_arr, tc_copy);
            cJSON_AddItemToArray(messages, am);

            cJSON *tm = cJSON_CreateObject();
            cJSON_AddStringToObject(tm, "role", "tool");
            cJSON_AddStringToObject(tm, "tool_call_id", tc_id);
            cJSON_AddStringToObject(tm, "content", tool_res);
            cJSON_AddItemToArray(messages, tm);

            cJSON_Delete(parsed);
            continue;
        }

        cJSON *content = cJSON_GetObjectItem(msg, "content");
        if (cJSON_IsString(content) && content->valuestring[0]) {
            strncpy(out->reply, content->valuestring, sizeof(out->reply) - 1);
            out->ok = true;
            r1_os_set_reply(out->reply);
            history_push("user", user_message);
            history_push("assistant", out->reply);
            if (!eye_set_by_tool) set_eye_cmd("J:STATE speaking");
        } else {
            snprintf(out->reply, sizeof(out->reply), "(Empty reply)");
        }
        cJSON_Delete(parsed);
        break;
    }

    cJSON_Delete(messages);
    free(resp_buf);
    xSemaphoreGive(s_ai_lock);
}
