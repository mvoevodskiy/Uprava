#!/bin/sh
# Move Docker data-root (images, containers, named volumes, build cache) from the 10 GB root partition
# onto the VM's large data disk. Idempotent: safe to run again; does nothing if data-root is already there.
#
# Usage (as root):
#   ./setup-docker-dataroot.sh /var/lib/uprava            # uprava-core    (.210)
#   ./setup-docker-dataroot.sh /var/lib/uprava-data       # uprava-data    (.211)
#   ./setup-docker-dataroot.sh /var/lib/uprava-observe    # uprava-observe (.214)
#   ./setup-docker-dataroot.sh /var/opt/gitlab            # uprava-git     (.215)
# Options:
#   --dry-run     show what would be done
#   --keep-old    do not rename the old /var/lib/docker after a successful move
set -eu

DRY=0; KEEP=0; DISK=""
for a in "$@"; do
  case "$a" in
    --dry-run) DRY=1 ;;
    --keep-old) KEEP=1 ;;
    -h|--help) sed -n '2,14p' "$0"; exit 0 ;;
    -*) echo "unknown option: $a" >&2; exit 2 ;;
    *) DISK="$a" ;;
  esac
done
[ -n "$DISK" ] || { echo "usage: $0 <large-disk-mount> [--dry-run] [--keep-old]" >&2; exit 2; }
[ "$(id -u)" = 0 ] || { echo "run as root" >&2; exit 1; }

DISK="${DISK%/}"
TARGET="$DISK/docker"
DAEMON=/etc/docker/daemon.json
OLD=/var/lib/docker

run() { if [ "$DRY" = 1 ]; then echo "+ $*"; else "$@"; fi; }
log() { echo "[data-root] $*"; }

# 1. the large disk must be a separate mount point, not part of /
mountpoint -q "$DISK" || { echo "$DISK is not a mount point; mount the large disk first" >&2; exit 1; }
if [ "$(findmnt -no SOURCE "$DISK")" = "$(findmnt -no SOURCE /)" ]; then
  echo "$DISK is on the root filesystem; refusing" >&2; exit 1
fi

current=""
if [ -f "$DAEMON" ] && command -v python3 >/dev/null 2>&1; then
  current="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("data-root",""))' "$DAEMON" 2>/dev/null || true)"
fi
live=""
if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
  live="$(docker info --format '{{.DockerRootDir}}' 2>/dev/null || true)"
fi

# 2. already done?
if [ "$current" = "$TARGET" ] && { [ -z "$live" ] || [ "$live" = "$TARGET" ]; }; then
  log "already configured: data-root=$TARGET"; exit 0
fi

log "moving Docker data-root to $TARGET (configured: '${current:-default}', running: '${live:-not running}')"
run mkdir -p "$TARGET"
run chmod 711 "$TARGET"

# 3. stop Docker, copy existing data preserving owners, xattrs and hard links
had_docker=0
if command -v docker >/dev/null 2>&1; then had_docker=1; fi
if [ "$had_docker" = 1 ]; then
  run systemctl stop docker.socket docker.service 2>/dev/null || run systemctl stop docker || true
fi
if [ -d "$OLD" ] && [ ! -L "$OLD" ] && [ -n "$(ls -A "$OLD" 2>/dev/null)" ]; then
  if command -v rsync >/dev/null 2>&1; then
    run rsync -aHAX --numeric-ids "$OLD/" "$TARGET/"
  else
    run cp -a "$OLD/." "$TARGET/"
  fi
fi

# 4. daemon.json: merge data-root and log rotation without losing other keys
run mkdir -p /etc/docker
if [ "$DRY" = 0 ]; then
  [ -f "$DAEMON" ] && cp -a "$DAEMON" "$DAEMON.bak.$(date +%Y%m%d%H%M%S)"
  python3 - "$DAEMON" "$TARGET" <<'PY'
import json, os, sys
path, target = sys.argv[1], sys.argv[2]
cfg = {}
if os.path.exists(path) and os.path.getsize(path) > 0:
    with open(path) as f:
        cfg = json.load(f)
cfg["data-root"] = target
cfg.setdefault("log-driver", "json-file")
opts = cfg.setdefault("log-opts", {})
opts.setdefault("max-size", "10m")
opts.setdefault("max-file", "5")
tmp = path + ".tmp"
with open(tmp, "w") as f:
    json.dump(cfg, f, indent=2)
    f.write("\n")
os.replace(tmp, path)
PY
else
  echo "+ write $DAEMON with data-root=$TARGET"
fi

# 5. start and verify
if [ "$had_docker" = 1 ]; then
  run systemctl start docker
  if [ "$DRY" = 0 ]; then
    now="$(docker info --format '{{.DockerRootDir}}')"
    if [ "$now" != "$TARGET" ]; then
      echo "Docker reports data-root $now, expected $TARGET; old data left untouched" >&2; exit 1
    fi
    log "Docker is running with data-root=$now"
  fi
fi

# 6. keep the old directory as a backup copy, renamed, unless asked to keep it in place
if [ "$KEEP" = 0 ] && [ -d "$OLD" ] && [ ! -L "$OLD" ]; then
  stamp="$(date +%Y%m%d%H%M%S)"
  run mv "$OLD" "$OLD.moved-$stamp"
  log "old $OLD renamed to $OLD.moved-$stamp; remove it after checking containers: rm -rf $OLD.moved-$stamp"
fi
log "finished"
