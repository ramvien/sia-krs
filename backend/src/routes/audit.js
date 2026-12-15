// Melihat audit_log (admin). Tabel ini diisi oleh trigger, aplikasi tidak bisa mengubahnya.
const express = require('express');
const { pool } = require('../db');
const { str, int, oneOf } = require('../validate');
const ah = require('../asyncHandler');

const router = express.Router();

router.get('/', ah(async (req, res) => {
  const tabel = oneOf(req.query.tabel, 'tabel', ['krs', 'mahasiswa', 'mata_kuliah', 'app_user', 'pembayaran']);
  const appUser = str(req.query.app_user, 'app_user', { max: 30, re: /^[A-Za-z0-9_.]+$/ });
  const before = int(req.query.before, 'before', { min: 1 });
  const limit = int(req.query.limit, 'limit', { min: 1, max: 100 }) || 25;
  const where = [];
  const params = [];
  if (tabel) { where.push('tabel = ?'); params.push(tabel); }
  if (appUser) { where.push('app_user = ?'); params.push(appUser); }
  if (before) { where.push('id_log < ?'); params.push(before); }
  const [rows] = await pool.execute(
    `SELECT id_log, waktu, db_user, app_user, tabel, aksi, pk, data_lama, data_baru FROM audit_log
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id_log DESC LIMIT ${limit + 1}`, params);
  const data = rows.slice(0, limit);
  res.json({ ok: true, next_before: rows.length > limit ? data[data.length - 1].id_log : null, data });
}));

module.exports = router;
