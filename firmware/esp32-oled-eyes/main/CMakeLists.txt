idf_component_register(
    SRCS "main.c" "web_server.c" "ai_agent.c" "r1_os.c" "bt_audio.c"
    INCLUDE_DIRS "."
    REQUIRES bt driver esp_driver_gpio esp_driver_i2c esp_driver_uart esp_timer esp_wifi esp_netif esp_event nvs_flash esp_http_server esp_http_client mbedtls json
)
