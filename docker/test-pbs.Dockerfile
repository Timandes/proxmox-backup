FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
    && curl --fail --silent --show-error https://enterprise.proxmox.com/debian/proxmox-archive-keyring-trixie.gpg \
       --output /usr/share/keyrings/proxmox-archive-keyring.gpg \
    && printf '%s\n' 'deb [signed-by=/usr/share/keyrings/proxmox-archive-keyring.gpg] https://download.proxmox.com/debian/pbs trixie pbs-no-subscription' \
       > /etc/apt/sources.list.d/pbs.list \
    && printf '#!/bin/sh\nexit 101\n' > /usr/sbin/policy-rc.d && chmod 0755 /usr/sbin/policy-rc.d \
    && apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends proxmox-backup-server \
    && rm -rf /var/lib/apt/lists/*
COPY docker/test-pbs-entrypoint.sh /usr/local/bin/test-pbs-entrypoint
ENTRYPOINT ["sh", "/usr/local/bin/test-pbs-entrypoint"]
