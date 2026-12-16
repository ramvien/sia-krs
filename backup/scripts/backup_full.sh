#!/bin/bash
# =====================================================================
#  FULL BACKUP harian (logical, mysqldump) - konsisten tanpa mengunci tabel
#  --single-transaction : snapshot InnoDB (aplikasi tetap bisa menulis)
#  --source-data=2      : posisi binlog dicatat sebagai komentar -> titik awal PITR
#  --flush-logs         : binlog baru dimulai tepat saat backup
# =====================================================================
source "$(dirname "$0")/common.sh"
STAMP=$(date +%Y%m%d_%H%M%S)
EXT=$([ "$COMPRESS" = gzip ] && echo sql.gz || echo sql)
FILE="$BACKUP_DIR/full/${DB_NAME}_full_${STAMP}.${EXT}"

log "Mulai full backup -> $FILE"
T0=$(date +%s%N)
if mysqldump --defaults-file="$CNF" --single-transaction --quick --routines --triggers --events \
     --source-data=2 --flush-logs --set-gtid-purged=OFF --no-tablespaces --hex-blob \
     --default-character-set=utf8mb4 "$DB_NAME" | $COMPRESS > "$FILE.part"; then
  mv "$FILE.part" "$FILE"
  MS=$(( ($(date +%s%N) - T0) / 1000000 )); DUR=$(printf '%d.%03d' $((MS / 1000)) $((MS % 1000)))
  catat full "$FILE" "$DUR" OK
  salin_media2_offsite "$FILE" full
  POS=$( ($COMPRESS -d -c "$FILE" 2>/dev/null || cat "$FILE") | head -60 | grep -m1 -oE "(SOURCE|MASTER)_LOG_FILE=.*" || true)
  log "Selesai: $(du -h "$FILE" | cut -f1) dalam ${DUR}s | $POS"
else
  rm -f "$FILE.part"
  echo "$(date '+%Y-%m-%d %H:%M:%S'),full,${DB_NAME}_full_${STAMP},0,0,-,GAGAL" >> "$LOG_CSV"
  log "GAGAL membuat full backup"; exit 1
fi

# Rotasi: hapus full backup lebih tua dari RETENTION_DAYS (media 1) & RETENTION_MEDIA2_DAYS (media 2)
find "$BACKUP_DIR/full"  -name "${DB_NAME}_full_*" -mtime +"$RETENTION_DAYS" -print -delete | sed 's/^/rotasi hapus: /'
find "$MEDIA2_DIR/full"  -name "${DB_NAME}_full_*" -mtime +"$RETENTION_MEDIA2_DAYS" -print -delete | sed 's/^/rotasi hapus: /'
# binlog yang lebih tua dari full backup tertua tidak diperlukan lagi
find "$BACKUP_DIR/binlog" -name "mysql-bin.*" -mtime +"$RETENTION_DAYS" -print -delete | sed 's/^/rotasi hapus: /'
