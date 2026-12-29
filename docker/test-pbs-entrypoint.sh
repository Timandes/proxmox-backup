#!/bin/sh
# Only for disposable, isolated local acceptance. Never use these test credentials on real PBS.
set -eu
mkdir -p /run/proxmox-backup /run/proxmox-backup/lock /backup
chown backup:backup /run/proxmox-backup /run/proxmox-backup/lock /backup
install -d -o backup -g backup -m 0700 /etc/proxmox-backup
# The fixture starts daemons directly, without the installed system services.
# Create their state/log parents before the unprivileged proxy starts.
install -d -o backup -g backup -m 0755 /var/lib/proxmox-backup \
  /var/lib/proxmox-backup/rrdb /var/lib/proxmox-backup/rrdb/stat /var/log/proxmox-backup
if [ ! -s /etc/proxmox-backup/proxy.pem ] || [ ! -s /etc/proxmox-backup/proxy.key ] || [ ! -f /etc/proxmox-backup/.acceptance-certificate-ready ]; then
  proxmox-backup-manager cert update --force >/dev/null
  touch /etc/proxmox-backup/.acceptance-certificate-ready
fi
mkdir -p /fixture
cp /etc/proxmox-backup/proxy.pem /fixture/proxy.pem
chmod 0644 /fixture/proxy.pem
/usr/lib/x86_64-linux-gnu/proxmox-backup/proxmox-backup-api &
api_pid=$!
runuser -u backup -- /usr/lib/x86_64-linux-gnu/proxmox-backup/proxmox-backup-proxy &
proxy_pid=$!
stop() { kill "$proxy_pid" "$api_pid" 2>/dev/null || true; wait "$proxy_pid" "$api_pid" 2>/dev/null || true; }
trap stop INT TERM EXIT
attempt=0
until curl --fail --silent --cacert /etc/proxmox-backup/proxy.pem https://pbs:8007/ >/dev/null; do
  attempt=$((attempt + 1))
  if [ "$attempt" -ge 60 ]; then
    echo 'Isolated PBS did not become ready; final TLS/HTTP diagnostic:' >&2
    curl --fail --show-error --cacert /etc/proxmox-backup/proxy.pem https://pbs:8007/ >/dev/null || true
    exit 1
  fi
  sleep 1
done
if ! proxmox-backup-manager datastore list --output-format json | grep -q '"name":"acceptance"'; then
  proxmox-backup-manager datastore create acceptance /backup >/dev/null
fi
if ! proxmox-backup-manager user list --output-format json | grep -q '"userid":"acceptance@pbs"'; then
  proxmox-backup-manager user create acceptance@pbs --enable true --password local-isolated-acceptance-password >/dev/null
fi
if ! proxmox-backup-manager user list --output-format json | grep -q '"userid":"reader@pbs"'; then
  proxmox-backup-manager user create reader@pbs --enable true --password local-isolated-reader-password >/dev/null
fi
if ! proxmox-backup-manager user list --output-format json | grep -q '"userid":"backup-only@pbs"'; then
  proxmox-backup-manager user create backup-only@pbs --enable true --password local-isolated-backup-only-password >/dev/null
fi
proxmox-backup-manager acl update /datastore/acceptance DatastoreBackup --auth-id backup-only@pbs >/dev/null
proxmox-backup-manager acl update /datastore/acceptance DatastoreReader --auth-id reader@pbs >/dev/null
proxmox-backup-manager acl update /datastore/acceptance DatastoreAdmin --auth-id acceptance@pbs >/dev/null
touch /run/pb-acceptance-ready
while kill -0 "$api_pid" 2>/dev/null && kill -0 "$proxy_pid" 2>/dev/null; do sleep 1; done
exit 1
