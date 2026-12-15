// =====================================================================
//  DEMO SQL INJECTION (Tahap 6 no. 8) -- HANYA UNTUK LINGKUNGAN LOKAL
//  Aktif hanya jika ENABLE_VULN_DEMO=true. Jangan pernah dinyalakan di server publik.
// =====================================================================
const express = require('express');
const { pool } = require('../db');
const { str, RE } = require('../validate');
const ah = require('../asyncHandler');

const router = express.Router();

// ---------------------------------------------------------------------
// VERSI RENTAN: input pengguna digabung langsung ke string SQL
//   Serangan: nama = x' UNION SELECT username, password_hash, role, id_user FROM app_user WHERE role='admin' --
// ---------------------------------------------------------------------
router.get('/rentan/mahasiswa', ah(async (req, res) => {
  const nama = req.query.nama || '';
  const sql = "SELECT nim, nama, prodi, angkatan FROM mahasiswa WHERE nama LIKE '%" + nama + "%' LIMIT 20";
  try {
    const [rows] = await pool.query(sql);           // <-- query string mentah
    res.json({ ok: true, versi: 'RENTAN', sql_dijalankan: sql, jumlah: rows.length, data: rows });
  } catch (err) {
    res.status(500).json({ ok: false, versi: 'RENTAN', sql_dijalankan: sql, error: err.message });
  }
}));

// ---------------------------------------------------------------------
// VERSI AMAN: validasi input + prepared statement (placeholder ?)
// ---------------------------------------------------------------------
router.get('/aman/mahasiswa', ah(async (req, res) => {
  const nama = str(req.query.nama, 'nama', { required: true, max: 60, re: RE.nama }); // tolak karakter aneh
  const sql = "SELECT nim, nama, prodi, angkatan FROM mahasiswa WHERE nama LIKE CONCAT('%', ?, '%') LIMIT 20";
  const [rows] = await pool.execute(sql, [nama]);   // <-- nilai dikirim terpisah dari SQL
  res.json({ ok: true, versi: 'AMAN', sql_dijalankan: sql, parameter: [nama], jumlah: rows.length, data: rows });
}));

// Versi aman TANPA validasi regex -- membuktikan prepared statement saja sudah menetralkan serangan
router.get('/aman-tanpa-validasi/mahasiswa', ah(async (req, res) => {
  const nama = String(req.query.nama || '').slice(0, 200);
  const sql = "SELECT nim, nama, prodi, angkatan FROM mahasiswa WHERE nama LIKE CONCAT('%', ?, '%') LIMIT 20";
  const [rows] = await pool.execute(sql, [nama]);
  res.json({ ok: true, versi: 'AMAN (prepared statement saja)', sql_dijalankan: sql, parameter: [nama],
    jumlah: rows.length, data: rows });
}));

module.exports = router;
