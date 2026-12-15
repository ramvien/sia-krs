// CRUD tabel mata_kuliah (tulis: admin; baca: semua role yang login)
const express = require('express');
const { pool, withTx } = require('../db');
const { requireRole } = require('../auth');
const { HttpError, str, int, oneOf, RE, PRODI } = require('../validate');
const ah = require('../asyncHandler');

const router = express.Router();

router.get('/', ah(async (req, res) => {
  const q = str(req.query.q, 'q', { max: 60 });
  const prodi = oneOf(req.query.prodi, 'prodi', PRODI);
  const semester = int(req.query.semester, 'semester', { min: 1, max: 8 });
  const page = int(req.query.page, 'page', { min: 1, max: 10000 }) || 1;
  const limit = int(req.query.limit, 'limit', { min: 1, max: 100 }) || 20;
  const where = [];
  const params = [];
  if (q) { where.push('(mk.kode_mk LIKE ? OR mk.nama_mk LIKE ?)'); params.push(`${q}%`, `%${q}%`); }
  if (prodi) { where.push('mk.prodi = ?'); params.push(prodi); }
  if (semester) { where.push('mk.semester = ?'); params.push(semester); }
  // LIMIT/OFFSET berasal dari angka yang sudah divalidasi, bukan teks mentah pengguna
  const [rows] = await pool.execute(
    `SELECT mk.kode_mk, mk.nama_mk, mk.sks, mk.semester, mk.prodi, mk.id_koordinator, d.nama AS koordinator
       FROM mata_kuliah mk LEFT JOIN dosen d ON d.id_dosen = mk.id_koordinator
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY mk.kode_mk LIMIT ${limit + 1} OFFSET ${(page - 1) * limit}`, params);
  res.json({ ok: true, page, limit, has_next: rows.length > limit, data: rows.slice(0, limit) });
}));

router.get('/:kode', ah(async (req, res) => {
  const kode = str(req.params.kode, 'kode_mk', { required: true, re: RE.kodeMk });
  const [rows] = await pool.execute(
    `SELECT mk.*, d.nama AS koordinator FROM mata_kuliah mk
       LEFT JOIN dosen d ON d.id_dosen = mk.id_koordinator WHERE mk.kode_mk = ?`, [kode]);
  if (!rows[0]) throw new HttpError(404, 'Mata kuliah tidak ditemukan', 'NOT_FOUND');
  res.json({ ok: true, data: rows[0] });
}));

function bacaBody(b) {
  return {
    nama_mk: str(b.nama_mk, 'nama_mk', { required: true, max: 80, re: /^[\p{L}0-9 .,&()'-]+$/u }),
    sks: int(b.sks, 'sks', { required: true, min: 1, max: 6 }),
    semester: int(b.semester, 'semester', { required: true, min: 1, max: 8 }),
    prodi: oneOf(b.prodi, 'prodi', PRODI, { required: true }),
    id_koordinator: int(b.id_koordinator, 'id_koordinator', { min: 1 }),
  };
}

router.post('/', requireRole('admin'), ah(async (req, res) => {
  const kode = str(req.body.kode_mk, 'kode_mk', { required: true, re: RE.kodeMk });
  const m = bacaBody(req.body);
  await withTx(req.user.sub, (conn) => conn.execute(
    'INSERT INTO mata_kuliah (kode_mk, nama_mk, sks, semester, prodi, id_koordinator) VALUES (?,?,?,?,?,?)',
    [kode, m.nama_mk, m.sks, m.semester, m.prodi, m.id_koordinator]));
  res.status(201).json({ ok: true, message: 'Mata kuliah ditambahkan', kode_mk: kode });
}));

router.put('/:kode', requireRole('admin'), ah(async (req, res) => {
  const kode = str(req.params.kode, 'kode_mk', { required: true, re: RE.kodeMk });
  const m = bacaBody(req.body);
  const [r] = await withTx(req.user.sub, (conn) => conn.execute(
    'UPDATE mata_kuliah SET nama_mk=?, sks=?, semester=?, prodi=?, id_koordinator=? WHERE kode_mk=?',
    [m.nama_mk, m.sks, m.semester, m.prodi, m.id_koordinator, kode]));
  if (!r.affectedRows) throw new HttpError(404, 'Mata kuliah tidak ditemukan', 'NOT_FOUND');
  res.json({ ok: true, message: 'Mata kuliah diperbarui' });
}));

router.delete('/:kode', requireRole('admin'), ah(async (req, res) => {
  const kode = str(req.params.kode, 'kode_mk', { required: true, re: RE.kodeMk });
  const [r] = await withTx(req.user.sub, (conn) => conn.execute('DELETE FROM mata_kuliah WHERE kode_mk = ?', [kode]));
  if (!r.affectedRows) throw new HttpError(404, 'Mata kuliah tidak ditemukan', 'NOT_FOUND');
  res.json({ ok: true, message: 'Mata kuliah dihapus' });
}));

module.exports = router;
