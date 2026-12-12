#pragma once

#include "web_server.h"
#include <stdbool.h>
#include <stddef.h>

typedef struct {
    bool ok;
    int tool_calls;
    char tool_log[512];
    char reply[1024];
} ai_chat_result_t;

void ai_agent_init(web_ui_cmd_cb_t cmd_cb, web_ui_snapshot_cb_t snap_cb);
void ai_agent_chat(const char *user_message, ai_chat_result_t *out);
void ai_agent_clear_history(void);
const char *ai_agent_get_backend(void);
const char *ai_agent_get_model(void);
const char *ai_agent_get_api_url(void);
const char *ai_agent_get_memory_url(void);
bool ai_agent_set_backend(const char *backend);
bool ai_agent_set_config(const char *model, const char *api_url, const char *api_key);
void ai_agent_set_memory_url(const char *memory_url);
void ai_agent_on_usb_mem_response(const char *payload);
void ai_agent_on_usb_ai_response(const char *payload);
