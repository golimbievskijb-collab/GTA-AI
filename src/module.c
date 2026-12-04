#include <stddef.h>
#include <stdint.h>
#include <sys/ppu_thread.h>
#include <sys/timer.h>
extern int gta_ai_poll(void);
static sys_ppu_thread_t worker;
static int running;
static int worker_created;
static void loop(uint64_t arg) {
    (void)arg;
    while (__atomic_load_n(&running, __ATOMIC_ACQUIRE)) {
        gta_ai_poll();
        sys_timer_usleep(250000);
    }
    sys_ppu_thread_exit(0);
}
int module_start(size_t n, void *p) {
    (void)n; (void)p;
    if (__atomic_exchange_n(&running, 1, __ATOMIC_ACQ_REL)) return 1;
    if (sys_ppu_thread_create(&worker, loop, 0, 1500, 65536,
                              SYS_PPU_THREAD_CREATE_JOINABLE, "gta_ai") != 0) {
        __atomic_store_n(&running, 0, __ATOMIC_RELEASE);
        return 1;
    }
    __atomic_store_n(&worker_created, 1, __ATOMIC_RELEASE);
    return 0;
}
int module_stop(size_t n, void *p) {
    uint64_t result;
    (void)n; (void)p;
    __atomic_store_n(&running, 0, __ATOMIC_RELEASE);
    if (!__atomic_exchange_n(&worker_created, 0, __ATOMIC_ACQ_REL)) return 0;
    return sys_ppu_thread_join(worker, &result) == 0 ? 0 : 1;
}
