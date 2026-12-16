#!/bin/bash
# =====================================================================
#  SIMULASI BENCANA + POINT-IN-TIME RECOVERY (Tahap 5 no. 5-7)
#  Skenario: operator tidak sengaja menjalankan DROP TABLE krs (1 juta baris)
#            setelah ada transaksi baru yang terjadi SESUDAH full backup terakhir.
#  Pemulihan: full backup terakhir + replay binlog sampai TEPAT sebelum DROP.
#  Semua bukti (waktu, jumlah baris, checksum, posisi binlog, RTO) ditulis ke
#  $BACKUP_DIR/pitr_<waktu>.log
#
#  JANGAN jalankan di server produksi. Di Docker:
#    docker compose exec -T db bash /backup/scripts/pitr_demo.sh
# =====================================================================
source "$(dirname "$0")/common.sh"
: "${MYSQL_ROOT_PASSWORD:?MYSQL_ROOT_PASSWORD belum di-set}"
ROOTCNF=$(mktemp); chmod 600 "$ROOTCNF"
printf '[client]\nuser=root\npassword="%s"\n' "$MYSQL_ROOT_PASSWORD" > "$ROOTCNF"
[ -n "${DB_HOST:-}" ] && printf 'host=%s\n' "$DB_HOST" >> "$ROOTCNF"
trap 'rm -f "$CNF" "$ROOTCNF"' EXIT
SQL() { mysql --defaults-file="$ROOTCNF" "$@"; }
command -v mysqlbinlog >/dev/null || { echo "mysqlbinlog tidak ada, dibatalkan"; exit 1; }
SEM=${SEMESTER_PENDAFTARAN:-2026/2027 Genap}
LOG="$BACKUP_DIR/pitr_$(date +%Y%m%d_%H%M%S).log"
exec > >(tee -a "$LOG") 2>&1

kondisi() {  # label
  echo "--- $1"
  SQL -t "$DB_NAME" -e "
    SELECT (SELECT COUNT(*) FROM krs)        AS jumlah_krs,
           (SELECT MAX(id_krs) FROM krs)     AS id_krs_terakhir,
           (SELECT SUM(terisi) FROM kelas)   AS total_terisi,
           (SELECT COUNT(*) FROM audit_log)  AS jumlah_audit;
    CHECKSUM TABLE krs, kelas;" 2>&1 | sed 's/^/    /'
}

log "===== LANGKAH 1: kondisi awal ====="
kondisi "Kondisi awal"

log "===== LANGKAH 2: full backup ====="
bash "$(dirname "$0")/backup_full.sh"
FULL=$(ls -t "$BACKUP_DIR"/full/${DB_NAME}_full_*.sql* | grep -v sha256 | head -1)
START_FILE=$( ( [[ "$FULL" == *.gz ]] && gzip -dc "$FULL" || cat "$FULL") | head -60 | grep -m1 -oE "(SOURCE|MASTER)_LOG_FILE='[^']*'" | cut -d"'" -f2 || true)
START_POS=$( ( [[ "$FULL" == *.gz ]] && gzip -dc "$FULL" || cat "$FULL") | head -60 | grep -m1 -oE "(SOURCE|MASTER)_LOG_POS=[0-9]+" | cut -d= -f2 || true)
[ -z "$START_FILE" ] || [ -z "$START_POS" ] && { log "Posisi binlog tidak ditemukan di header backup"; exit 1; }
log "Full backup: $(basename "$FULL") | posisi binlog saat backup: $START_FILE:$START_POS"

log "===== LANGKAH 3: aktivitas SETELAH backup (harus ikut terpulihkan) ====="
# 300 pengisian KRS baru (krs + kelas berubah dalam satu transaksi per baris) dan 50 input nilai
SQL "$DB_NAME" -e "
  SET @app_user = 'simulasi_pitr';
  DROP TEMPORARY TABLE IF EXISTS calon;
  -- 300 mahasiswa lunas yang belum isi KRS, disebar ke kelas berbeda (1 mahasiswa per kelas)
  CREATE TEMPORARY TABLE calon AS
    SELECT mm.nim, kk.id_kelas
      FROM (SELECT m.nim, m.prodi, ROW_NUMBER() OVER (PARTITION BY m.prodi ORDER BY m.nim) AS rn
              FROM mahasiswa m
              JOIN pembayaran p ON p.nim = m.nim AND p.semester = '$SEM' AND p.status = 'LUNAS'
             WHERE m.status = 'AKTIF'
               AND NOT EXISTS (SELECT 1 FROM krs r JOIN kelas k2 ON k2.id_kelas = r.id_kelas
                                WHERE r.nim = m.nim AND k2.semester = '$SEM')) mm
      JOIN (SELECT k.id_kelas, mk.prodi,
                   ROW_NUMBER() OVER (PARTITION BY mk.prodi ORDER BY k.id_kelas) AS rn,
                   COUNT(*)     OVER (PARTITION BY mk.prodi)                     AS n
              FROM kelas k JOIN mata_kuliah mk ON mk.kode_mk = k.kode_mk
             WHERE k.semester = '$SEM' AND k.kuota - k.terisi >= 2) kk
        ON kk.prodi = mm.prodi AND kk.rn = (mm.rn % kk.n) + 1
     WHERE mm.rn <= 60
     LIMIT 300;
  START TRANSACTION;
  INSERT INTO krs (nim, id_kelas, status, tanggal_ambil) SELECT nim, id_kelas, 'AKTIF', NOW() FROM calon;
  UPDATE kelas k JOIN (SELECT id_kelas, COUNT(*) c FROM calon GROUP BY id_kelas) x ON x.id_kelas = k.id_kelas
     SET k.terisi = k.terisi + x.c;
  COMMIT;
  -- (UPDATE multi-tabel tidak boleh memakai ORDER BY/LIMIT -> pilih 50 id dulu)
  UPDATE krs SET nilai_angka = 81.5, nilai_huruf = 'AB', status = 'LULUS'
   WHERE id_krs IN (SELECT id_krs FROM (
           SELECT r.id_krs FROM krs r JOIN kelas k ON k.id_kelas = r.id_kelas
            WHERE k.semester = '${SEMESTER_BERJALAN:-2026/2027 Ganjil}' AND r.status = 'AKTIF'
            ORDER BY r.id_krs LIMIT 50) t);"
kondisi "Kondisi TERAKHIR sebelum bencana (target pemulihan)"
TARGET=$(SQL -N "$DB_NAME" -e "SELECT CONCAT((SELECT COUNT(*) FROM krs), '|', (SELECT SUM(terisi) FROM kelas))")
CK_TARGET=$(SQL -N "$DB_NAME" -e "CHECKSUM TABLE krs, kelas" | awk '{print $2}' | tr '\n' ' ')

log "===== LANGKAH 4: BENCANA ====="
T_BENCANA=$(date '+%Y-%m-%d %H:%M:%S')
SQL "$DB_NAME" -e "DROP TABLE krs;"
log "DROP TABLE krs dijalankan pada $T_BENCANA"
SQL -t "$DB_NAME" -e "SELECT COUNT(*) FROM krs;" 2>&1 | sed 's/^/    /' || true

log "===== LANGKAH 5: amankan binlog (backup perubahan) ====="
bash "$(dirname "$0")/backup_incremental.sh"

log "===== LANGKAH 6: PEMULIHAN (point-in-time) ====="
T0=$(date +%s)
# 6a. cari posisi event DROP TABLE di binlog
STOP_FILE=""; STOP_POS=""
for f in $(SQL -N -e "SHOW BINARY LOGS" | awk '{print $1}'); do
  [[ "$f" < "$START_FILE" ]] && continue
  P=$(SQL -N -e "SHOW BINLOG EVENTS IN '$f'" | awk -F'\t' '$6 ~ /DROP TABLE/ && $6 ~ /krs/ {print $2; exit}')
  if [ -n "$P" ]; then STOP_FILE=$f; STOP_POS=$P; break; fi
done
[ -z "$STOP_POS" ] && { log "Posisi DROP tidak ditemukan"; exit 1; }
log "Event DROP TABLE ditemukan di $STOP_FILE posisi $STOP_POS -> replay berhenti tepat sebelum posisi ini"
FILES=$(SQL -N -e "SHOW BINARY LOGS" | awk -v a="$START_FILE" -v b="$STOP_FILE" '$1>=a && $1<=b {print "'"$BACKUP_DIR"'/binlog/"$1}')
for f in $FILES; do [ -f "$f" ] || cp -p "$BINLOG_DIR/$(basename "$f")" "$f"; done   # pakai salinan backup

# 6b. restore full backup (tanpa menulis ke binlog lagi)
log "Restore full backup $(basename "$FULL") ..."
SQL --init-command="SET SESSION sql_log_bin=0" -e "DROP DATABASE $DB_NAME; CREATE DATABASE $DB_NAME
  DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;"
( [[ "$FULL" == *.gz ]] && gzip -dc "$FULL" || cat "$FULL" ) | SQL --init-command="SET SESSION sql_log_bin=0" "$DB_NAME"
T_RESTORE=$(( $(date +%s) - T0 ))
kondisi "Setelah restore full backup saja (transaksi setelah backup BELUM ada)"

# 6c. replay binlog dari posisi backup sampai sebelum DROP
log "Replay binlog: $START_FILE:$START_POS  s/d  $STOP_FILE:$STOP_POS"
mysqlbinlog --database="$DB_NAME" --start-position="$START_POS" --stop-position="$STOP_POS" $FILES \
  | SQL --init-command="SET SESSION sql_log_bin=0"
RTO=$(( $(date +%s) - T0 ))

log "===== LANGKAH 7: VERIFIKASI ====="
kondisi "Setelah PITR"
HASIL=$(SQL -N "$DB_NAME" -e "SELECT CONCAT((SELECT COUNT(*) FROM krs), '|', (SELECT SUM(terisi) FROM kelas))")
CK_HASIL=$(SQL -N "$DB_NAME" -e "CHECKSUM TABLE krs, kelas" | awk '{print $2}' | tr '\n' ' ')
echo
echo "    target (sebelum bencana) : jumlah_krs|total_terisi = $TARGET  checksum = $CK_TARGET"
echo "    hasil pemulihan          : jumlah_krs|total_terisi = $HASIL  checksum = $CK_HASIL"
if [ "$TARGET" = "$HASIL" ] && [ "$CK_TARGET" = "$CK_HASIL" ]; then
  log "BERHASIL: data kembali tepat ke kondisi sesaat sebelum DROP (RPO = 0 transaksi hilang)"
else
  log "PERHATIAN: hasil berbeda dari target"
fi
log "Waktu restore full: ${T_RESTORE}s | RTO total (restore + replay): ${RTO}s"
log "Bukti lengkap: $LOG"
