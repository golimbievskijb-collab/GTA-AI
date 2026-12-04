#include <stdio.h>
#include <string.h>
#include "command_protocol.h"
int gta_ai_poll(void) {
    char cmd[128];
    FILE *in = fopen("/dev_hdd0/tmp/gta_ai_command.txt", "r");
    if (!in) return 0;
    if (!fgets(cmd, sizeof cmd, in)) { fclose(in); return -1; }
    fclose(in);
    cmd[strcspn(cmd, "\r\n")] = 0;
    FILE *out = fopen("/dev_hdd0/tmp/gta_ai_reply.tmp", "w");
    if (!out) return -1;
    int ok = fprintf(out, "%s\n", gta_ai_reply(cmd)) >= 0;
    if (fclose(out) != 0) ok = 0;
    if (!ok) return -1;
    if (rename("/dev_hdd0/tmp/gta_ai_reply.tmp", "/dev_hdd0/tmp/gta_ai_reply.txt") != 0) return -1;
    remove("/dev_hdd0/tmp/gta_ai_command.txt");
    return 1;
}
