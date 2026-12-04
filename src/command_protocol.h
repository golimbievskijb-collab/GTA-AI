#ifndef GTA_AI_COMMAND_PROTOCOL_H
#define GTA_AI_COMMAND_PROTOCOL_H
#include <string.h>
/* Transport-independent diagnostic protocol; no game memory writes. */
static inline const char *gta_ai_reply(const char *command) {
    if (!command) return "ERR INVALID";
    if (strcmp(command, "PING") == 0) return "PONG";
    if (strcmp(command, "STATUS") == 0) return "OK GTA_AI_DIAGNOSTIC";
    if (strcmp(command, "VERSION") == 0) return "GTA_AI 0.2";
    return "ERR UNSUPPORTED";
}
#endif
