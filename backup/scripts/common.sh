#!/bin/bash
# Konfigurasi bersama skrip backup. Di Docker, skrip dijalankan DI DALAM container db:
#   docker compose exec -T db bash /backup/scripts/backup_full.sh
set -euo pipefail

BACKUP_DIR=${BACKUP_DIR:-/backup/storage}          # media 1 (disk server / volume)
MEDIA2_DIR=${MEDIA2_DIR:-/backup/media2}            # media 2 (mis. disk eksternal / NAS yang di-mount)
OFFSITE_CMD=${OFFSITE_CMD:-}                        # opsional: perintah salin ke cloud, mis. "rclone copy {} gdrive:sia-backup"
BINLOG_DIR=${BINLOG_DIR:-/var/lib/mysql}
DB_NAME=${DB_NAME:-sia}
RETENTION_DAYS=${RETENTION_DAYS:-14}                # full backup disimpan 14 hari
RETENTION_MEDIA2_DAYS=${RETENTION_MEDIA2_DAYS:-35}  # salinan media 2 disimpan 5 minggu
BACKUP_DB_USER=${BACKUP_DB_USER:-backup_user}
: "${BACKUP_DB_PASSWORD:?BACKUP_DB_PASSWORD belum di-set}"

mkdir -p "$BACKUP_DIR/full" "$BACKUP_DIR/binlog" "$MEDIA2_DIR/full" "$MEDIA2_DIR/binlog"
LOG_CSV="$BACKUP_DIR/backup_log.csv"
[ -f "$LOG_CSV" ] || echo "waktu,jenis,file,ukuran_byte,durasi_detik,sha256,status" > "$LOG_CSV"

# Password tidak ditulis di command line (tidak terlihat di `ps`): pakai file opsi sementara
CNF=$(mktemp)
chmod 600 "$CNF"
printf '[client]\nuser=%s\npassword="%s"\n' "$BACKUP_DB_USER" "$BACKUP_DB_PASSWORD" > "$CNF"
[ -n "${DB_HOST:-}" ] && printf 'host=%s\n' "$DB_HOST" >> "$CNF"
trap 'rm -f "$CNF"' EXIT

COMPRESS=gzip
command -v gzip >/dev/null 2>&1 || COMPRESS=cat

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*"; }

catat() {  # jenis file durasi status
  local f=$2 size sha
  size=$(stat -c %s "$f" 2>/dev/null || echo 0)
  sha=$(sha256sum "$f" | cut -d' ' -f1)
  echo "$(date '+%Y-%m-%d %H:%M:%S'),$1,$(basename "$f"),$size,$3,$sha,$4" >> "$LOG_CSV"
  echo "$sha  $(basename "$f")" > "$f.sha256"
}

salin_media2_offsite() {  # file subdir
  cp -p "$1" "$1.sha256" "$MEDIA2_DIR/$2/" 2>/dev/null || cp -p "$1" "$MEDIA2_DIR/$2/"
  if [ -n "$OFFSITE_CMD" ]; then
    eval "${OFFSITE_CMD//\{\}/$1}" && log "salinan offsite OK"
  fi
}
