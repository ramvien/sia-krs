// CRUD tabel mahasiswa (role admin). Mahasiswa boleh melihat profilnya sendiri.
const express = require('express');
const bcrypt = require('bcrypt');
const { pool, withTx } = require('../db');
const { requireRole } = require('../auth');
const { encrypt, decrypt, blindIndex, mask } = require('../crypto');
const { HttpError, str, int, num, oneOf, RE, PRODI, STATUS_MHS } = require('../validate');
const ah = require('../asyncHandler');

const router = express.Router();

// READ (list + filter + paginasi)
router.get('/', requireRole('admin'), ah(async (req, res) => {
  const q = str(req.query.q, 'q', { max: 60 });
  const prodi = oneOf(req.query.prodi, 'prodi', PRODI);
  const angkatan = int(req.query.angkatan, 'angkatan', { min: 2000, max: 2100 });
  const status = oneOf(req.query.status, 'status', STATUS_MHS);
  const page = int(req.query.page, 'page', { min: 1, max: 100000 }) || 1;
  const limit = int(req.query.limit, 'limit', { min: 1, max: 100 }) || 20;

  const where = [];
  const params = [];
  if (q) {
    if (/^[0-9]+$/.test(q)) { where.push('nim LIKE ?'); params.push(`${q}%`); }
    else { where.push('nama LIKE ?'); params.push(`${q}%`); }
  }
  if (prodi) { where.push('prodi = ?'); params.push(prodi); }
  if (angkatan) { where.push('angkatan = ?'); params.push(angkatan); }
  if (status) { where.push('status = ?'); params.push(status); }
  const sql = `SELECT nim, nama, kota_asal, prodi, angkatan, ipk, status FROM mahasiswa
               ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
               ORDER BY nim LIMIT ${limit + 1} OFFSET ${(page - 1) * limit}`;
  const [rows] = await pool.execute(sql, params);
  res.json({ ok: true, page, limit, has_next: rows.length > limit, data: rows.slice(0, limit) });
}));

// READ satu (admin atau mahasiswa yang bersangkutan) - NIK & HP didekripsi
router.get('/:nim', ah(async (req, res) => {
  const nim = str(req.params.nim, 'nim', { required: true, re: RE.nim });
  if (req.user.role === 'mahasiswa' ? req.user.nim !== nim : req.user.role !== 'admin') {
    throw new HttpError(403, 'Anda tidak memiliki hak akses untuk data ini', 'FORBIDDEN');
  }
  const [rows] = await pool.execute(
    `SELECT nim, nama, email, kota_asal, tanggal_lahir, prodi, angkatan, ipk, status, nik_enc, no_hp_enc
       FROM mahasiswa WHERE nim = ?`, [nim]);
  if (!rows[0]) throw new HttpError(404, 'Mahasiswa tidak ditemukan', 'NOT_FOUND');
  const m = rows[0];
  const nik = decrypt(m.nik_enc);
  const hp = decrypt(m.no_hp_enc);
  delete m.nik_enc; delete m.no_hp_enc;
  // admin melihat NIK tersamar; pemilik data melihat lengkap
  m.nik = req.user.role === 'mahasiswa' ? nik : mask(nik, 4);
  m.no_hp = hp;
  res.json({ ok: true, data: m });
}));

function bacaBody(b, { baru }) {
  return {
    nim: baru ? str(b.nim, 'nim', { required: true, re: RE.nim }) : undefined,
    nama: str(b.nama, 'nama', { required: true, max: 60, re: RE.nama }),
    kota_asal: str(b.kota_asal, 'kota_asal', { required: true, max: 30, re: RE.nama }),
    tanggal_lahir: str(b.tanggal_lahir, 'tanggal_lahir', { required: true, re: RE.tanggal }),
    prodi: oneOf(b.prodi, 'prodi', PRODI, { required: true }),
    angkatan: int(b.angkatan, 'angkatan', { required: true, min: 2000, max: 2100 }),
    status: oneOf(b.status, 'status', STATUS_MHS) || 'AKTIF',
    ipk: num(b.ipk, 'ipk', { min: 0, max: 4 }),
    nik: str(b.nik, 'nik', { required: baru, re: RE.nik }),
    no_hp: str(b.no_hp, 'no_hp', { re: RE.hp }),
  };
}

// CREATE: mahasiswa + akun login (password awal = tanggal lahir ddmmyyyy)
router.post('/', requireRole('admin'), ah(async (req, res) => {
  const m = bacaBody(req.body, { baru: true });
  const [y, mo, d] = m.tanggal_lahir.split('-');
  const hash = await bcrypt.hash(`${d}${mo}${y}`, 10);
  await withTx(req.user.sub, async (conn) => {
    await conn.execute(
      `INSERT INTO mahasiswa (nim, nama, email, kota_asal, tanggal_lahir, prodi, angkatan, ipk, status,
                              nik_enc, nik_bidx, no_hp_enc)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [m.nim, m.nama, `${m.nim}@student.univ-fiktif.ac.id`, m.kota_asal, m.tanggal_lahir, m.prodi, m.angkatan,
        m.ipk, m.status, encrypt(m.nik), blindIndex(m.nik), encrypt(m.no_hp)]);
    await conn.execute(
      `INSERT INTO app_user (username, password_hash, role, nim) VALUES (?, ?, 'mahasiswa', ?)`,
      [m.nim, hash, m.nim]);
  });
  res.status(201).json({ ok: true, message: 'Mahasiswa ditambahkan', nim: m.nim });
}));

// UPDATE
router.put('/:nim', requireRole('admin'), ah(async (req, res) => {
  const nim = str(req.params.nim, 'nim', { required: true, re: RE.nim });
  const m = bacaBody(req.body, { baru: false });
  const sets = ['nama=?', 'kota_asal=?', 'tanggal_lahir=?', 'prodi=?', 'angkatan=?', 'status=?'];
  const params = [m.nama, m.kota_asal, m.tanggal_lahir, m.prodi, m.angkatan, m.status];
  if (m.nik) { sets.push('nik_enc=?', 'nik_bidx=?'); params.push(encrypt(m.nik), blindIndex(m.nik)); }
  if (m.no_hp) { sets.push('no_hp_enc=?'); params.push(encrypt(m.no_hp)); }
  params.push(nim);
  const [r] = await withTx(req.user.sub, (conn) =>
    conn.execute(`UPDATE mahasiswa SET ${sets.join(', ')} WHERE nim = ?`, params));
  if (!r.affectedRows) throw new HttpError(404, 'Mahasiswa tidak ditemukan', 'NOT_FOUND');
  res.json({ ok: true, message: 'Data mahasiswa diperbarui' });
}));

// DELETE (ditolak FK bila mahasiswa sudah punya KRS / pembayaran)
router.delete('/:nim', requireRole('admin'), ah(async (req, res) => {
  const nim = str(req.params.nim, 'nim', { required: true, re: RE.nim });
  const [r] = await withTx(req.user.sub, async (conn) => {
    await conn.execute('DELETE FROM app_user WHERE nim = ?', [nim]);
    return conn.execute('DELETE FROM mahasiswa WHERE nim = ?', [nim]);
  });
  if (!r.affectedRows) throw new HttpError(404, 'Mahasiswa tidak ditemukan', 'NOT_FOUND');
  res.json({ ok: true, message: 'Mahasiswa dihapus' });
}));

module.exports = router;
