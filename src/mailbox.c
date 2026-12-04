#include <stdio.h>
#include <string.h>
#include "command_protocol.h"

#ifndef GTA_AI_MAILBOX_DIR
#define GTA_AI_MAILBOX_DIR "/dev_hdd0/tmp"
#endif
#define COMMAND_FILE GTA_AI_MAILBOX_DIR "/gta_ai_command.txt"
#define CLAIM_FILE   GTA_AI_MAILBOX_DIR "/gta_ai_command.processing"
#define REPLY_TMP    GTA_AI_MAILBOX_DIR "/gta_ai_reply.tmp"
#define REPLY_FILE   GTA_AI_MAILBOX_DIR "/gta_ai_reply.txt"

/* Diagnostic mailbox only: no game code or memory writes.
   Failed commands remain in .processing for inspection and recovery. */
int gta_ai_poll(void) {
    char cmd[128];
    size_t len;
    int complete;
    FILE *in;
    FILE *out;
    int ok;

    /* Never overwrite an interrupted command from an earlier poll. */
    in = fopen(CLAIM_FILE, "r");
    if (in) { fclose(in); return -1; }
    if (rename(COMMAND_FILE, CLAIM_FILE) != 0) return 0;
    in = fopen(CLAIM_FILE, "r");
    if (!in) return -1;
    if (!fgets(cmd, sizeof cmd, in)) {
        fclose(in);
        return -1;
    }
    len = strlen(cmd);
    complete = (len > 0 && cmd[len - 1] == '\n');
    if (!complete && !feof(in)) {
        fclose(in);
        return -1; /* reject a truncated prefix */
    }
    if (fclose(in) != 0) return -1;
    cmd[strcspn(cmd, "\r\n")] = '\0';

    out = fopen(REPLY_TMP, "w");
    if (!out) return -1;
    ok = fprintf(out, "%s\n", gta_ai_reply(cmd)) >= 0;
    if (fflush(out) != 0) ok = 0;
    if (fclose(out) != 0) ok = 0;
    if (!ok) { remove(REPLY_TMP); return -1; }
    if (rename(REPLY_TMP, REPLY_FILE) != 0) return -1;
    if (remove(CLAIM_FILE) != 0) return -1;
    return 1;
}
