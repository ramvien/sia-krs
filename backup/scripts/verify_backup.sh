#!/bin/bash
# =====================================================================
#  VERIFIKASI BACKUP (mingguan): checksum + uji restore ke database terpisah
#  Backup yang tidak pernah diuji restore belum tentu bisa dipakai.
#  Butuh akun root (membuat database sementara): MYSQL_ROOT_PASSWORD
# =====================================================================
source "$(dirname "$0")/common.sh"
: "${MYSQL_ROOT_PASSWORD:?MYSQL_ROOT_PASSWORD belum di-set}"
ROOTCNF=$(mktemp); chmod 600 "$ROOTCNF"
printf '[client]\nuser=root\npassword="%s"\n' "$MYSQL_ROOT_PASSWORD" > "$ROOTCNF"
[ -n "${DB_HOST:-}" ] && printf 'host=%s\n' "$DB_HOST" >> "$ROOTCNF"
trap 'rm -f "$CNF" "$ROOTCNF"' EXIT

FILE=${1:-$(ls -t "$BACKUP_DIR"/full/${DB_NAME}_full_*.sql* 2>/dev/null | grep -v sha256 | head -1)}
[ -f "$FILE" ] || { log "Tidak ada file backup"; exit 1; }
log "Verifikasi $FILE"

# 1. checksum
(cd "$(dirname "$FILE")" && sha256sum -c "$(basename "$FILE").sha256") || { log "CHECKSUM TIDAK COCOK"; exit 1; }

# 2. uji restore ke database sia_verifikasi (tidak menyentuh database produksi)
T0=$(date +%s)
mysql --defaults-file="$ROOTCNF" -e "DROP DATABASE IF EXISTS sia_verifikasi; CREATE DATABASE sia_verifikasi"
( [[ "$FILE" == *.gz ]] && gzip -dc "$FILE" || cat "$FILE" ) | \
  mysql --defaults-file="$ROOTCNF" --init-command="SET SESSION sql_log_bin=0" sia_verifikasi
DUR=$(( $(date +%s) - T0 ))

# 3. bandingkan jumlah baris per tabel
printf '  %-12s %12s %12s\n' tabel produksi hasil_restore
for t in mahasiswa dosen mata_kuliah kelas krs pembayaran app_user; do
  a=$(mysql --defaults-file="$ROOTCNF" -N -e "SELECT COUNT(*) FROM $DB_NAME.$t")
  n=$(mysql --defaults-file="$ROOTCNF" -N -e "SELECT COUNT(*) FROM sia_verifikasi.$t")
  printf '  %-12s %12s %12s\n' "$t" "$a" "$n"
done
log "(produksi bisa lebih banyak bila ada transaksi setelah backup dibuat)"
log "Uji restore OK dalam ${DUR}s"
echo "$(date '+%Y-%m-%d %H:%M:%S'),verifikasi,$(basename "$FILE"),0,$DUR,-,OK" >> "$LOG_CSV"
mysql --defaults-file="$ROOTCNF" -e "DROP DATABASE sia_verifikasi"
