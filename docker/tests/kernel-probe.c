#define _GNU_SOURCE
#include <errno.h>
#include <stdio.h>
#include <sys/prctl.h>
#include <sys/syscall.h>
#include <unistd.h>
int main(void) {
    if (prctl(PR_SET_CHILD_SUBREAPER, 1)) {
        perror("PR_SET_CHILD_SUBREAPER; use a full x86 Linux kernel instead of userspace emulation");
        return 1;
    }
    int fd = (int)syscall(SYS_pidfd_open, getpid(), 0);
    if (fd < 0) { perror("pidfd_open"); return 1; }
    close(fd);
    puts("PASS required native Linux process supervision interfaces");
    return 0;
}
