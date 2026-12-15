// Halaman laporan / agregasi (admin & pimpinan)
const express = require('express');
const { pool } = require('../db');
const config = require('../config');
const { str, RE } = require('../validate');
const ah = require('../asyncHandler');

const router = express.Router();

// Cache sederhana di memori. Default MATI (REPORT_CACHE_SECONDS=0) supaya stress test
// mengukur beban MySQL yang sebenarnya; bisa dinyalakan sebagai eksperimen perbaikan.
const cache = new Map();
async function cached(key, fn) {
  if (config.reportCacheSeconds <= 0) return fn();
  const hit = cache.get(key);
  if (hit && hit.exp > Date.now()) return hit.val;
  const val = await fn();
  cache.set(key, { val, exp: Date.now() + config.reportCacheSeconds * 1000 });
  return val;
}

// Ringkasan satu semester: rekap per prodi, distribusi nilai, top 10 mata kuliah
router.get('/ringkasan', ah(async (req, res) => {
  const semester = str(req.query.semester, 'semester', { re: RE.semester }) || '2025/2026 Genap';
  const t0 = Date.now();
  const data = await cached(`ringkasan:${semester}`, async () => {
    const [perProdi] = await pool.execute(
      `SELECT mk.prodi,
              COUNT(*)                                  AS jumlah_krs,
              COUNT(DISTINCT r.nim)                     AS jumlah_mahasiswa,
              ROUND(AVG(r.nilai_angka), 2)              AS rata_nilai,
              ROUND(100 * SUM(r.status = 'LULUS') / NULLIF(SUM(r.status IN ('LULUS','TIDAK_LULUS')), 0), 1)
                                                        AS persen_lulus
         FROM kelas k
         JOIN krs r          ON r.id_kelas = k.id_kelas
         JOIN mata_kuliah mk ON mk.kode_mk = k.kode_mk
        WHERE k.semester = ? AND r.status <> 'BATAL'
        GROUP BY mk.prodi ORDER BY jumlah_krs DESC`, [semester]);
    const [distribusi] = await pool.execute(
      `SELECT r.nilai_huruf, COUNT(*) AS jumlah
         FROM kelas k JOIN krs r ON r.id_kelas = k.id_kelas
        WHERE k.semester = ? AND r.nilai_huruf IS NOT NULL
        GROUP BY r.nilai_huruf ORDER BY FIELD(r.nilai_huruf, 'A','AB','B','C','D','E')`, [semester]);
    const [top10] = await pool.execute(
      `SELECT k.kode_mk, mk.nama_mk, mk.prodi, COUNT(*) AS peminat, COUNT(DISTINCT k.id_kelas) AS jumlah_kelas
         FROM kelas k
         JOIN krs r          ON r.id_kelas = k.id_kelas
         JOIN mata_kuliah mk ON mk.kode_mk = k.kode_mk
        WHERE k.semester = ? AND r.status <> 'BATAL'
        GROUP BY k.kode_mk, mk.nama_mk, mk.prodi
        ORDER BY peminat DESC LIMIT 10`, [semester]);
    return { per_prodi: perProdi, distribusi_nilai: distribusi, top10 };
  });
  res.json({ ok: true, semester, query_ms: Date.now() - t0, ...data });
}));

// Tren jumlah KRS & rata-rata nilai per semester (seluruh 1 juta baris)
router.get('/tren', ah(async (_req, res) => {
  const t0 = Date.now();
  const data = await cached('tren', async () => {
    const [rows] = await pool.execute(
      `SELECT k.semester, COUNT(*) AS jumlah_krs, ROUND(AVG(r.nilai_angka), 2) AS rata_nilai
         FROM kelas k JOIN krs r ON r.id_kelas = k.id_kelas
        GROUP BY k.semester ORDER BY k.semester`);
    return rows;
  });
  res.json({ ok: true, query_ms: Date.now() - t0, data });
}));

// Keterisian kelas semester pendaftaran (memakai view v_keterisian_kelas)
router.get('/keterisian', ah(async (_req, res) => {
  const [rows] = await pool.execute(
    `SELECT kode_mk, nama_mk, COUNT(*) AS jumlah_kelas, SUM(kuota) AS kuota, SUM(terisi) AS terisi,
            ROUND(100 * SUM(terisi) / SUM(kuota), 1) AS persen
       FROM v_keterisian_kelas WHERE semester = ?
      GROUP BY kode_mk, nama_mk ORDER BY persen DESC LIMIT 15`, [config.semesterPendaftaran]);
  res.json({ ok: true, semester: config.semesterPendaftaran, data: rows });
}));

module.exports = router;
