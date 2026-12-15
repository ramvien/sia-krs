// Kelas (penawaran mata kuliah per semester) dan daftar dosen
const express = require('express');
const { pool, withTx } = require('../db');
const config = require('../config');
const { requireRole } = require('../auth');
const { HttpError, str, int, oneOf, RE, PRODI } = require('../validate');
const ah = require('../asyncHandler');

const router = express.Router();

// Penawaran kelas semester pendaftaran untuk mahasiswa yang login
router.get('/penawaran', requireRole('mahasiswa'), ah(async (req, res) => {
  const nim = req.user.nim;
  const semester = config.semesterPendaftaran;
  const [[mhs]] = await pool.execute('SELECT prodi FROM mahasiswa WHERE nim = ?', [nim]);
  const hanyaTersedia = req.query.tersedia === '1';
  const [rows] = await pool.execute(
    `SELECT k.id_kelas, k.kode_mk, mk.nama_mk, mk.sks, mk.semester AS smt_kurikulum, k.nama_kelas,
            d.nama AS dosen, k.hari, TIME_FORMAT(k.jam_mulai, '%H:%i') AS jam, k.ruang, k.kuota, k.terisi
       FROM kelas k
       JOIN mata_kuliah mk ON mk.kode_mk = k.kode_mk
       JOIN dosen d        ON d.id_dosen = k.id_dosen
      WHERE k.semester = ? AND mk.prodi = ?
        AND k.kode_mk NOT IN (SELECT k2.kode_mk FROM krs r JOIN kelas k2 ON k2.id_kelas = r.id_kelas
                               WHERE r.nim = ? AND k2.semester = ? AND r.status <> 'BATAL')
        ${hanyaTersedia ? 'AND k.terisi < k.kuota' : ''}
      ORDER BY mk.semester, k.kode_mk, k.nama_kelas`,
    [semester, mhs.prodi, nim, semester]);
  res.json({ ok: true, semester, data: rows });
}));

// Kelas yang diampu dosen yang login
router.get('/saya', requireRole('dosen'), ah(async (req, res) => {
  const semester = str(req.query.semester, 'semester', { re: RE.semester }) || config.semesterBerjalan;
  const [rows] = await pool.execute(
    `SELECT k.id_kelas, k.kode_mk, mk.nama_mk, mk.sks, k.nama_kelas, k.hari,
            TIME_FORMAT(k.jam_mulai, '%H:%i') AS jam, k.ruang, k.kuota, k.terisi
       FROM kelas k JOIN mata_kuliah mk ON mk.kode_mk = k.kode_mk
      WHERE k.id_dosen = ? AND k.semester = ?
      ORDER BY k.kode_mk, k.nama_kelas`, [req.user.id_dosen, semester]);
  res.json({ ok: true, semester, semester_berjalan: config.semesterBerjalan, data: rows });
}));

// Peserta satu kelas (dosen pengampu atau admin)
router.get('/:id/peserta', requireRole('dosen', 'admin'), ah(async (req, res) => {
  const id = int(req.params.id, 'id_kelas', { required: true, min: 1 });
  const [[k]] = await pool.execute(
    `SELECT k.*, mk.nama_mk FROM kelas k JOIN mata_kuliah mk ON mk.kode_mk = k.kode_mk WHERE k.id_kelas = ?`, [id]);
  if (!k) throw new HttpError(404, 'Kelas tidak ditemukan', 'NOT_FOUND');
  if (req.user.role === 'dosen' && k.id_dosen !== req.user.id_dosen) {
    throw new HttpError(403, 'Bukan kelas yang Anda ampu', 'FORBIDDEN');
  }
  const [rows] = await pool.execute(
    `SELECT r.id_krs, r.nim, m.nama, r.status, r.nilai_angka, r.nilai_huruf
       FROM krs r JOIN mahasiswa m ON m.nim = r.nim
      WHERE r.id_kelas = ? AND r.status <> 'BATAL' ORDER BY r.nim`, [id]);
  res.json({ ok: true, kelas: k, bisa_input_nilai: k.semester === config.semesterBerjalan, data: rows });
}));

// Daftar kelas (admin/pimpinan) dengan paginasi
router.get('/', requireRole('admin', 'pimpinan'), ah(async (req, res) => {
  const semester = str(req.query.semester, 'semester', { re: RE.semester }) || config.semesterPendaftaran;
  const prodi = oneOf(req.query.prodi, 'prodi', PRODI);
  const kode = str(req.query.kode_mk, 'kode_mk', { re: RE.kodeMk });
  const page = int(req.query.page, 'page', { min: 1, max: 10000 }) || 1;
  const limit = int(req.query.limit, 'limit', { min: 1, max: 100 }) || 20;
  const where = ['k.semester = ?'];
  const params = [semester];
  if (prodi) { where.push('mk.prodi = ?'); params.push(prodi); }
  if (kode) { where.push('k.kode_mk = ?'); params.push(kode); }
  const [rows] = await pool.execute(
    `SELECT k.id_kelas, k.semester, k.kode_mk, mk.nama_mk, k.nama_kelas, d.nama AS dosen, k.hari,
            TIME_FORMAT(k.jam_mulai, '%H:%i') AS jam, k.ruang, k.kuota, k.terisi
       FROM kelas k JOIN mata_kuliah mk ON mk.kode_mk = k.kode_mk JOIN dosen d ON d.id_dosen = k.id_dosen
      WHERE ${where.join(' AND ')}
      ORDER BY k.kode_mk, k.nama_kelas LIMIT ${limit + 1} OFFSET ${(page - 1) * limit}`, params);
  res.json({ ok: true, page, limit, has_next: rows.length > limit, data: rows.slice(0, limit) });
}));

// Tambah kelas baru (admin)
router.post('/', requireRole('admin'), ah(async (req, res) => {
  const kode = str(req.body.kode_mk, 'kode_mk', { required: true, re: RE.kodeMk });
  const semester = str(req.body.semester, 'semester', { required: true, re: RE.semester });
  const nama = str(req.body.nama_kelas, 'nama_kelas', { required: true, re: /^[A-Z][0-9]{0,2}$/ });
  const idDosen = int(req.body.id_dosen, 'id_dosen', { required: true, min: 1 });
  const hari = oneOf(req.body.hari, 'hari', ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'], { required: true });
  const jam = str(req.body.jam_mulai, 'jam_mulai', { required: true, re: /^[0-2][0-9]:[0-5][0-9]$/ });
  const ruang = str(req.body.ruang, 'ruang', { required: true, max: 10, re: /^[A-Z0-9-]+$/ });
  const kuota = int(req.body.kuota, 'kuota', { required: true, min: 1, max: 200 });
  const [r] = await withTx(req.user.sub, (conn) => conn.execute(
    `INSERT INTO kelas (kode_mk, semester, nama_kelas, id_dosen, hari, jam_mulai, ruang, kuota)
     VALUES (?,?,?,?,?,?,?,?)`, [kode, semester, nama, idDosen, hari, jam, ruang, kuota]));
  res.status(201).json({ ok: true, id_kelas: r.insertId });
}));

module.exports = router;
