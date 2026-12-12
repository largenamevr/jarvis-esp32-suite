#pragma once

#include <stdbool.h>
#include <stdint.h>

typedef enum {
    GAME_SCREEN_NONE = 0,
    GAME_SCREEN_MENU,
    GAME_SCREEN_SNAKE,
    GAME_SCREEN_PONG,
    GAME_SCREEN_DODGER,
} game_screen_t;

void games_init(int64_t now_ms);

// Poll joystick hardware & advance active game logic (~40 Hz).
// Returns true if the arcade menu or a game is currently active (should take over OLED).
bool games_poll(int64_t now_ms, float *out_joy_x, float *out_joy_y, bool *out_joy_connected);

// Render the active menu or game into the 128x64 SSD1306 framebuffer.
void games_render(uint8_t *fb, int64_t now_ms);

// Programmatic control (e.g. from J:GAME <menu|snake|pong|dodge|exit>).
void games_open(game_screen_t screen, int64_t now_ms);

bool games_is_active(void);
const char *games_active_name(void);
