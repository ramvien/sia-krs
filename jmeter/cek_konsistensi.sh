#!/bin/bash
# Memeriksa integritas data setelah load/stress test (semua kolom "pelanggaran" harus 0).
cd "$(dirname "$0")"
[ -f ../.env ] && set -a && . ../.env && set +a
if docker compose ps db >/dev/null 2>&1; then
  MYSQL=(docker compose exec -T db mysql -uroot "-p${MYSQL_ROOT_PASSWORD}" -t sia)
else
  MYSQL=(mysql -t sia)
fi
SEM=${SEMESTER_PENDAFTARAN:-2026/2027 Genap}
"${MYSQL[@]}" 2>/dev/null <<SQL
SELECT 'kelas: terisi != jumlah KRS aktif' AS pemeriksaan, COUNT(*) AS pelanggaran
  FROM kelas k LEFT JOIN (SELECT id_kelas, COUNT(*) c FROM krs WHERE status <> 'BATAL' GROUP BY id_kelas) x
    ON x.id_kelas = k.id_kelas
 WHERE k.semester = '$SEM' AND k.terisi <> COALESCE(x.c, 0)
UNION ALL
SELECT 'kelas: terisi > kuota atau < 0', COUNT(*) FROM kelas WHERE terisi > kuota OR terisi < 0
UNION ALL
SELECT 'mahasiswa > MAX SKS di semester pendaftaran', COUNT(*) FROM (
  SELECT r.nim FROM krs r JOIN kelas k ON k.id_kelas = r.id_kelas JOIN mata_kuliah mk ON mk.kode_mk = k.kode_mk
   WHERE k.semester = '$SEM' AND r.status <> 'BATAL' GROUP BY r.nim HAVING SUM(mk.sks) > 24) a
UNION ALL
SELECT 'MK sama diambil 2x dalam 1 semester', COUNT(*) FROM (
  SELECT r.nim, k.kode_mk FROM krs r JOIN kelas k ON k.id_kelas = r.id_kelas
   WHERE k.semester = '$SEM' AND r.status <> 'BATAL' GROUP BY r.nim, k.kode_mk HAVING COUNT(*) > 1) b
UNION ALL
SELECT 'KRS oleh mahasiswa yang UKT-nya belum lunas', COUNT(*) FROM krs r
  JOIN kelas k ON k.id_kelas = r.id_kelas
  LEFT JOIN pembayaran p ON p.nim = r.nim AND p.semester = k.semester
 WHERE k.semester = '$SEM' AND r.status <> 'BATAL' AND (p.status IS NULL OR p.status <> 'LUNAS');

SELECT aksi, COUNT(*) AS jumlah_di_audit_log, MIN(waktu) AS pertama, MAX(waktu) AS terakhir
  FROM audit_log WHERE tabel = 'krs' GROUP BY aksi;
SQL
