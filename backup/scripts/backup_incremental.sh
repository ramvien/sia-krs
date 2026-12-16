#!/bin/bash
# =====================================================================
#  BACKUP PERUBAHAN (incremental) via binary log - dijalankan tiap 15 menit
#  1. FLUSH BINARY LOGS -> binlog aktif ditutup, semua perubahan sampai detik ini
#     ada di file yang sudah tertutup
#  2. salin binlog tertutup yang belum pernah disalin ke media 1 & media 2
#  RPO (data maksimal yang bisa hilang bila disk server rusak total) = interval cron
# =====================================================================
source "$(dirname "$0")/common.sh"
T0=$(date +%s)
mysql --defaults-file="$CNF" -e "FLUSH BINARY LOGS"
AKTIF=$(mysql --defaults-file="$CNF" -N -e "SHOW BINARY LOG STATUS" 2>/dev/null | awk '{print $1}' \
        || mysql --defaults-file="$CNF" -N -e "SHOW MASTER STATUS" | awk '{print $1}')
[ -z "$AKTIF" ] && AKTIF=$(mysql --defaults-file="$CNF" -N -e "SHOW MASTER STATUS" | awk '{print $1}')
N=0
for f in $(mysql --defaults-file="$CNF" -N -e "SHOW BINARY LOGS" | awk '{print $1}'); do
  [ "$f" = "$AKTIF" ] && continue                          # binlog yang masih ditulis dilewati
  [ -f "$BACKUP_DIR/binlog/$f" ] && continue                 # sudah pernah disalin
  cp -p "$BINLOG_DIR/$f" "$BACKUP_DIR/binlog/$f"
  catat binlog "$BACKUP_DIR/binlog/$f" 0 OK
  salin_media2_offsite "$BACKUP_DIR/binlog/$f" binlog
  N=$((N + 1))
done
log "Incremental selesai: $N file binlog baru disalin dalam $(( $(date +%s) - T0 ))s (binlog aktif: $AKTIF)"
