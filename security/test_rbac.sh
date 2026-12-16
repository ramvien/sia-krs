#!/bin/bash
# =====================================================================
#  UJI RBAC & HAK AKSES (Tahap 6 no. 1-6, 9)
#  Setiap baris menguji satu aksi dengan akun tertentu:
#    [IZIN]  harus berhasil      [TOLAK] harus gagal dengan error hak akses
#  Hasil PASS berarti perilaku sesuai rancangan.
#  Docker : docker compose exec -T db bash /security/test_rbac.sh
#  Lokal  : MYSQL_ROOT_PASSWORD=... DEMO_DB_PASSWORD=... APP_DB_PASSWORD=... bash security/test_rbac.sh
# =====================================================================
set -uo pipefail
: "${MYSQL_ROOT_PASSWORD:?}"; : "${DEMO_DB_PASSWORD:?}"; : "${APP_DB_PASSWORD:?}"
APP_DB_USER=${APP_DB_USER:-app_sia}
HOST=${DB_HOST:-127.0.0.1}
OUT=${OUT:-/backup/storage/bukti_rbac_$(date +%Y%m%d_%H%M%S).txt}
mkdir -p "$(dirname "$OUT")" 2>/dev/null || OUT=/tmp/bukti_rbac.txt
exec > >(tee "$OUT") 2>&1

cnf() { local f; f=$(mktemp); chmod 600 "$f"; printf '[client]\nuser=%s\npassword="%s"\nhost=%s\n' "$1" "$2" "$HOST" > "$f"; echo "$f"; }
ROOT=$(cnf root "$MYSQL_ROOT_PASSWORD")
trap 'rm -f /tmp/tmp.* 2>/dev/null' EXIT
LULUS=0; GAGAL=0

uji() {  # akun password harapan(IZIN|TOLAK) keterangan sql
  local akun=$1 pw=$2 harap=$3 ket=$4 sql=$5 c out rc
  c=$(cnf "$akun" "$pw")
  # PENGAMAN: pastikan benar-benar login sebagai $akun (bukan root dari file opsi lain).
  # Tanpa ini, perintah uji TOLAK seperti DROP TABLE bisa benar-benar dieksekusi oleh root.
  local siapa; siapa=$(mysql --defaults-file="$c" -N -e "SELECT SUBSTRING_INDEX(CURRENT_USER(),'@',1)" 2>/dev/null)
  if [ "$siapa" != "$akun" ]; then
    rm -f "$c"; echo "BERHENTI: login sebagai '$akun' gagal atau terbaca sebagai '${siapa:-?}'. Uji dibatalkan demi keamanan data."; exit 2
  fi
  out=$(mysql --defaults-file="$c" -N sia -e "$sql" 2>&1); rc=$?
  rm -f "$c"
  local hasil; [ $rc -eq 0 ] && hasil=IZIN || hasil=TOLAK
  if [ "$hasil" = "$harap" ]; then LULUS=$((LULUS+1)); s=PASS; else GAGAL=$((GAGAL+1)); s=FAIL; fi
  printf '%-4s [%-5s] %-14s %s\n' "$s" "$harap" "$akun" "$ket"
  printf '       SQL   : %s\n' "$(echo "$sql" | tr -s ' \n' ' ' | cut -c1-110)"
  printf '       hasil : %s\n' "$(echo "$out" | grep -v '^mysql: \[Warning\]' | head -2 | tr '\n' ' ' | cut -c1-150)"
}

echo "=== UJI RBAC SIA-KRS  $(date '+%Y-%m-%d %H:%M:%S') ==="
echo
echo "--- Persiapan: akun MySQL untuk satu dosen (row-level via view v_krs_dosen)"
NIDN=$(mysql --defaults-file="$ROOT" -N sia -e "SELECT d.nidn FROM dosen d JOIN kelas k ON k.id_dosen=d.id_dosen
        WHERE k.semester='2026/2027 Ganjil' GROUP BY d.nidn ORDER BY COUNT(*) DESC LIMIT 1")
DSN="dsn_$NIDN"
mysql --defaults-file="$ROOT" -e "DROP USER IF EXISTS '$DSN'@'%'; CREATE USER '$DSN'@'%' IDENTIFIED BY '$DEMO_DB_PASSWORD';
  GRANT r_dosen TO '$DSN'@'%'; SET DEFAULT ROLE ALL TO '$DSN'@'%';"
echo "    dibuat: $DSN (role r_dosen)"
P=$DEMO_DB_PASSWORD

echo; echo "=== 1. r_operator (staf BAA): op_jeksen ==="
uji op_jeksen "$P" IZIN  "baca data mahasiswa"                "SELECT COUNT(*) FROM mahasiswa"
uji op_jeksen "$P" IZIN  "ubah mata kuliah (lalu dibatalkan)"  "START TRANSACTION; UPDATE mata_kuliah SET sks=sks WHERE kode_mk='MK001'; ROLLBACK"
uji op_jeksen "$P" TOLAK "hapus mahasiswa (tidak diberi DELETE)" "DELETE FROM mahasiswa WHERE nim='0000000000'"
uji op_jeksen "$P" IZIN  "ubah kolom status pembayaran (izin tingkat kolom)" "START TRANSACTION; UPDATE pembayaran SET status=status WHERE id_pembayaran=1; ROLLBACK"
uji op_jeksen "$P" TOLAK "ubah kolom nominal pembayaran (kolom tidak diizinkan)" "UPDATE pembayaran SET nominal=1 WHERE id_pembayaran=1"
uji op_jeksen "$P" TOLAK "ubah nilai KRS (hanya SELECT)"       "UPDATE krs SET nilai_angka=100 WHERE id_krs=1"
uji op_jeksen "$P" TOLAK "baca audit_log"                      "SELECT COUNT(*) FROM audit_log"

echo; echo "=== 2. r_dosen: $DSN ==="
uji "$DSN" "$P" IZIN  "baca KRS kelas sendiri via view v_krs_dosen" "SELECT COUNT(*) AS baris_terlihat FROM v_krs_dosen"
mysql --defaults-file="$ROOT" -N sia -e "SELECT CONCAT('       pembanding: total krs di tabel = ', COUNT(*)) FROM krs"
uji "$DSN" "$P" IZIN  "baca kolom nim,nama mahasiswa"        "SELECT nim, nama FROM mahasiswa LIMIT 1"
uji "$DSN" "$P" TOLAK "baca kolom NIK terenkripsi (kolom tidak diizinkan)" "SELECT nik_enc FROM mahasiswa LIMIT 1"
uji "$DSN" "$P" TOLAK "baca tabel krs langsung"               "SELECT COUNT(*) FROM krs"
uji "$DSN" "$P" TOLAK "ubah nilai langsung di tabel krs"      "UPDATE krs SET nilai_angka=100 WHERE id_krs=1"

echo; echo "=== 3. r_pimpinan: kaprodi_arvin & dekan_treas ==="
uji kaprodi_arvin "$P" IZIN  "lihat ringkasan v_rekap_nilai_prodi" "SELECT COUNT(*) FROM v_rekap_nilai_prodi"
uji kaprodi_arvin "$P" IZIN  "lihat v_mahasiswa_publik"         "SELECT * FROM v_mahasiswa_publik LIMIT 1"
uji kaprodi_arvin "$P" TOLAK "lihat tabel mahasiswa (ada data sensitif)" "SELECT * FROM mahasiswa LIMIT 1"
uji kaprodi_arvin "$P" TOLAK "lihat data KRS individu"          "SELECT * FROM krs LIMIT 1"
uji kaprodi_arvin "$P" TOLAK "meneruskan hak ke orang lain (tanpa GRANT OPTION)" "GRANT SELECT ON sia.v_rekap_nilai_prodi TO 'auditor_spi'@'%'"
uji dekan_treas   "$P" IZIN  "WITH GRANT OPTION: dekan meneruskan hak lihat rekap ke auditor" "GRANT SELECT ON sia.v_rekap_nilai_prodi TO 'auditor_spi'@'%'"
uji auditor_spi   "$P" IZIN  "auditor kini bisa melihat rekap (hasil pelimpahan dekan)" "SELECT COUNT(*) FROM v_rekap_nilai_prodi"
mysql --defaults-file="$ROOT" -e "REVOKE SELECT ON sia.v_rekap_nilai_prodi FROM 'auditor_spi'@'%'"
echo "       (root mencabut kembali hak auditor atas v_rekap_nilai_prodi)"

echo; echo "=== 4. r_auditor: auditor_spi ==="
uji auditor_spi "$P" IZIN  "baca audit_log"                     "SELECT COUNT(*) FROM audit_log"
uji auditor_spi "$P" TOLAK "hapus jejak audit"                  "DELETE FROM audit_log WHERE id_log=1"

echo; echo "=== 5. r_admin_db: dba_ari (WITH ADMIN OPTION) ==="
uji dba_ari "$P" IZIN  "DBA membuat tabel uji di skema sia"     "CREATE TABLE sia.tmp_uji_dba (x INT); DROP TABLE sia.tmp_uji_dba"
uji dba_ari "$P" IZIN  "DBA memberikan role r_auditor (ADMIN OPTION)" "GRANT r_auditor TO 'op_jeksen'@'%'"
mysql --defaults-file="$ROOT" -e "REVOKE r_auditor FROM 'op_jeksen'@'%'"
echo "       (role r_auditor dicabut kembali dari op_jeksen)"

echo; echo "=== 6. Akun aplikasi $APP_DB_USER (least privilege) ==="
uji "$APP_DB_USER" "$APP_DB_PASSWORD" IZIN  "SELECT tabel besar krs"                 "SELECT COUNT(*) FROM krs WHERE id_krs < 1000"
uji "$APP_DB_USER" "$APP_DB_PASSWORD" IZIN  "UPDATE kelas.terisi (kolom diizinkan)"  "START TRANSACTION; UPDATE kelas SET terisi=terisi WHERE id_kelas=1; ROLLBACK"
uji "$APP_DB_USER" "$APP_DB_PASSWORD" TOLAK "UPDATE kelas.kuota (kolom tidak diizinkan)" "UPDATE kelas SET kuota=999 WHERE id_kelas=1"
uji "$APP_DB_USER" "$APP_DB_PASSWORD" TOLAK "DROP TABLE krs"                         "DROP TABLE krs"
uji "$APP_DB_USER" "$APP_DB_PASSWORD" TOLAK "CREATE TABLE"                           "CREATE TABLE x (a INT)"
uji "$APP_DB_USER" "$APP_DB_PASSWORD" TOLAK "menulis audit_log langsung"             "INSERT INTO audit_log (db_user,tabel,aksi,pk) VALUES ('x','x','INSERT','1')"
uji "$APP_DB_USER" "$APP_DB_PASSWORD" TOLAK "menghapus audit_log"                    "DELETE FROM audit_log"
uji "$APP_DB_USER" "$APP_DB_PASSWORD" TOLAK "UPDATE pembayaran (hanya SELECT)"       "UPDATE pembayaran SET status='LUNAS' WHERE id_pembayaran=1"
uji "$APP_DB_USER" "$APP_DB_PASSWORD" TOLAK "membaca tabel sistem mysql.user"        "SELECT user, authentication_string FROM mysql.user"

echo; echo "=== 7. Skenario REVOKE: semester selesai, operator tidak boleh lagi mengubah status pembayaran ==="
uji op_jeksen "$P" IZIN  "SEBELUM revoke: ubah status pembayaran" "START TRANSACTION; UPDATE pembayaran SET status=status WHERE id_pembayaran=1; ROLLBACK"
mysql --defaults-file="$ROOT" -e "REVOKE UPDATE (status, metode, tanggal_bayar) ON sia.pembayaran FROM r_operator"
echo "       root: REVOKE UPDATE (status, metode, tanggal_bayar) ON sia.pembayaran FROM r_operator"
uji op_jeksen "$P" TOLAK "SESUDAH revoke: ubah status pembayaran" "UPDATE pembayaran SET status=status WHERE id_pembayaran=1"
mysql --defaults-file="$ROOT" -e "GRANT UPDATE (status, metode, tanggal_bayar) ON sia.pembayaran TO r_operator"
echo "       (hak dikembalikan agar skrip bisa diulang)"

echo; echo "=== 8. Data sensitif tersimpan terenkripsi (dilihat oleh root) ==="
mysql --defaults-file="$ROOT" -t sia -e "SELECT nim, nama, LEFT(HEX(nik_enc),40) AS nik_enc_hex, LENGTH(nik_enc) AS panjang_byte,
  LEFT(HEX(no_hp_enc),30) AS no_hp_enc_hex FROM mahasiswa ORDER BY nim LIMIT 3;
  SELECT username, role, LEFT(password_hash, 29) AS awal_hash_bcrypt FROM app_user WHERE username IN ('admin','baa01') ;"

echo; echo "=== RINGKASAN: $LULUS PASS, $GAGAL FAIL ==="
echo "Bukti tersimpan di $OUT"
