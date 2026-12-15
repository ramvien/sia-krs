// Tabel besar krs: pencarian berpaginasi + transaksi pengisian KRS + input nilai
const express = require('express');
const { pool, withTx } = require('../db');
const config = require('../config');
const { requireRole } = require('../auth');
const { HttpError, str, int, num, oneOf, RE, PRODI, HURUF, STATUS_KRS } = require('../validate');
const ah = require('../asyncHandler');

const router = express.Router();

/**
 * GET /api/krs  -- pencarian & filter pada 1 juta baris dengan KEYSET PAGINATION
 *   ?nim= &nama=(awalan) &kode_mk= &semester= &prodi= &nilai_huruf= &status= &before=<id_krs> &limit=
 * Tidak pernah memuat seluruh tabel: maksimal `limit` (<=100) baris per halaman.
 * Pembatasan baris sesuai role: mahasiswa -> NIM sendiri, dosen -> kelas yang diampu.
 */
router.get('/', requireRole('admin', 'dosen', 'mahasiswa', 'pimpinan'), ah(async (req, res) => {
  const f = {
    nim: str(req.query.nim, 'nim', { re: RE.nim }),
    nama: str(req.query.nama, 'nama', { max: 60, re: RE.nama }),
    kode_mk: str(req.query.kode_mk, 'kode_mk', { re: RE.kodeMk }),
    semester: str(req.query.semester, 'semester', { re: RE.semester }),
    prodi: oneOf(req.query.prodi, 'prodi', PRODI),
    nilai_huruf: oneOf(req.query.nilai_huruf, 'nilai_huruf', HURUF),
    status: oneOf(req.query.status, 'status', STATUS_KRS),
  };
  const before = int(req.query.before, 'before', { min: 1 });
  const limit = int(req.query.limit, 'limit', { min: 1, max: 100 }) || 20;

  const where = [];
  const params = [];
  if (req.user.role === 'mahasiswa') { where.push('r.nim = ?'); params.push(req.user.nim); }
  if (req.user.role === 'dosen') { where.push('k.id_dosen = ?'); params.push(req.user.id_dosen); }
  if (f.nim) { where.push('r.nim = ?'); params.push(f.nim); }
  if (f.nama) { where.push('m.nama LIKE ?'); params.push(`${f.nama}%`); }
  if (f.kode_mk) { where.push('k.kode_mk = ?'); params.push(f.kode_mk); }
  if (f.semester) { where.push('k.semester = ?'); params.push(f.semester); }
  if (f.prodi) { where.push('m.prodi = ?'); params.push(f.prodi); }
  if (f.nilai_huruf) { where.push('r.nilai_huruf = ?'); params.push(f.nilai_huruf); }
  if (f.status) { where.push('r.status = ?'); params.push(f.status); }
  if (before) { where.push('r.id_krs < ?'); params.push(before); }

  const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const cols = `r.id_krs, r.nim, m.nama, m.prodi, k.semester, k.kode_mk, mk.nama_mk, mk.sks, k.nama_kelas,
            r.status, r.nilai_angka, r.nilai_huruf, r.tanggal_ambil`;
  let sql;
  if (config.searchDeferredJoin) {
    // DEFERRED JOIN (hasil analisis stress test): pilih dulu (limit+1) id_krs dengan join seminimal
    // mungkin, baru ambil detail mahasiswa & mata kuliah untuk baris-baris itu saja.
    // Contoh filter semester saja: ~83 ribu baris di-sort, tapi lookup mahasiswa/MK hanya 21 kali.
    const butuhMhs = Boolean(f.nama || f.prodi);
    sql = `SELECT ${cols}
       FROM (SELECT r.id_krs FROM krs r
               JOIN kelas k ON k.id_kelas = r.id_kelas
               ${butuhMhs ? 'JOIN mahasiswa m ON m.nim = r.nim' : ''}
              ${whereSql}
              ORDER BY r.id_krs DESC LIMIT ${limit + 1}) pilih
       JOIN krs r          ON r.id_krs = pilih.id_krs
       JOIN kelas k        ON k.id_kelas = r.id_kelas
       JOIN mata_kuliah mk ON mk.kode_mk = k.kode_mk
       JOIN mahasiswa m    ON m.nim = r.nim
      ORDER BY r.id_krs DESC`;
  } else {
    sql = `SELECT ${cols}
       FROM krs r
       JOIN kelas k        ON k.id_kelas = r.id_kelas
       JOIN mata_kuliah mk ON mk.kode_mk = k.kode_mk
       JOIN mahasiswa m    ON m.nim = r.nim
      ${whereSql}
      ORDER BY r.id_krs DESC
      LIMIT ${limit + 1}`;
  }
  const t0 = process.hrtime.bigint();
  const [rows] = await pool.execute(sql, params);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  const data = rows.slice(0, limit);
  res.json({
    ok: true, limit, query_ms: Math.round(ms * 10) / 10,
    next_before: rows.length > limit ? data[data.length - 1].id_krs : null,
    data,
  });
}));

// KRS milik mahasiswa yang login, per semester (default: semester pendaftaran)
router.get('/saya', requireRole('mahasiswa'), ah(async (req, res) => {
  const semester = str(req.query.semester, 'semester', { re: RE.semester }) || config.semesterPendaftaran;
  const [rows] = await pool.execute(
    `SELECT r.id_krs, k.id_kelas, k.kode_mk, mk.nama_mk, mk.sks, k.nama_kelas, d.nama AS dosen, k.hari,
            TIME_FORMAT(k.jam_mulai, '%H:%i') AS jam, k.ruang, r.status, r.nilai_angka, r.nilai_huruf,
            r.tanggal_ambil
       FROM krs r JOIN kelas k ON k.id_kelas = r.id_kelas
       JOIN mata_kuliah mk ON mk.kode_mk = k.kode_mk JOIN dosen d ON d.id_dosen = k.id_dosen
      WHERE r.nim = ? AND k.semester = ?
      ORDER BY k.kode_mk`, [req.user.nim, semester]);
  const [[bayar]] = await pool.execute(
    'SELECT status, nominal, tanggal_bayar FROM pembayaran WHERE nim = ? AND semester = ?', [req.user.nim, semester]);
  const [smt] = await pool.execute(
    `SELECT DISTINCT k.semester FROM krs r JOIN kelas k ON k.id_kelas = r.id_kelas
      WHERE r.nim = ? ORDER BY k.semester DESC`, [req.user.nim]);
  const aktif = rows.filter((r) => r.status !== 'BATAL');
  res.json({
    ok: true, semester, semester_pendaftaran: config.semesterPendaftaran, max_sks: config.maxSks,
    total_sks: aktif.reduce((a, r) => a + r.sks, 0), pembayaran: bayar || null,
    daftar_semester: smt.map((s) => s.semester), data: rows,
  });
}));

/**
 * POST /api/krs  { id_kelas }  -- FITUR TRANSAKSI (mengubah krs + kelas, tercatat di audit_log)
 * Langkah di dalam SATU transaksi:
 *   1. kunci baris mahasiswa (SELECT ... FOR UPDATE) -> request ganda dari mahasiswa yang sama berurutan
 *   2. cek status mahasiswa & pembayaran UKT semester ini LUNAS
 *   3. kunci baris kelas (FOR UPDATE), cek semester & sisa kuota
 *   4. cek mata kuliah belum diambil & total SKS <= MAX_SKS
 *   5. UPDATE kelas SET terisi = terisi + 1  (bersyarat terisi < kuota)
 *   6. INSERT krs
 * Urutan penguncian selalu mahasiswa -> kelas untuk menghindari deadlock.
 */
router.post('/', requireRole('mahasiswa'), ah(async (req, res) => {
  const idKelas = int(req.body.id_kelas, 'id_kelas', { required: true, min: 1 });
  const nim = req.user.nim;
  const semester = config.semesterPendaftaran;

  const hasil = await withTx(nim, async (conn) => {
    const [[m]] = await conn.execute('SELECT status FROM mahasiswa WHERE nim = ? FOR UPDATE', [nim]);
    if (!m || m.status !== 'AKTIF') throw new HttpError(409, 'Status mahasiswa tidak aktif', 'TIDAK_AKTIF');

    const [[b]] = await conn.execute(
      'SELECT status FROM pembayaran WHERE nim = ? AND semester = ?', [nim, semester]);
    if (!b || b.status !== 'LUNAS') throw new HttpError(409, 'UKT semester ini belum lunas', 'UKT_BELUM_LUNAS');

    const [[k]] = await conn.execute(
      `SELECT k.id_kelas, k.kode_mk, k.semester, k.kuota, k.terisi, mk.sks
         FROM kelas k JOIN mata_kuliah mk ON mk.kode_mk = k.kode_mk
        WHERE k.id_kelas = ? FOR UPDATE OF k`, [idKelas]);
    if (!k) throw new HttpError(404, 'Kelas tidak ditemukan', 'NOT_FOUND');
    if (k.semester !== semester) throw new HttpError(409, 'Kelas bukan untuk semester pendaftaran', 'SEMESTER_SALAH');
    if (k.terisi >= k.kuota) throw new HttpError(409, 'Kelas sudah penuh', 'KELAS_PENUH');

    const [[cek]] = await conn.execute(
      `SELECT COALESCE(SUM(mk.sks), 0) AS total_sks, COALESCE(SUM(k.kode_mk = ?), 0) AS sudah_ambil
         FROM krs r JOIN kelas k ON k.id_kelas = r.id_kelas JOIN mata_kuliah mk ON mk.kode_mk = k.kode_mk
        WHERE r.nim = ? AND k.semester = ? AND r.status <> 'BATAL'`, [k.kode_mk, nim, semester]);
    if (Number(cek.sudah_ambil) > 0) throw new HttpError(409, 'Mata kuliah ini sudah diambil', 'SUDAH_DIAMBIL');
    if (Number(cek.total_sks) + k.sks > config.maxSks) {
      throw new HttpError(409, `Melebihi batas ${config.maxSks} SKS`, 'MELEBIHI_SKS');
    }

    const [u] = await conn.execute(
      'UPDATE kelas SET terisi = terisi + 1 WHERE id_kelas = ? AND terisi < kuota', [idKelas]);
    if (u.affectedRows !== 1) throw new HttpError(409, 'Kelas sudah penuh', 'KELAS_PENUH');

    const [ins] = await conn.execute(
      "INSERT INTO krs (nim, id_kelas, status, tanggal_ambil) VALUES (?, ?, 'AKTIF', NOW())", [nim, idKelas]);
    return { id_krs: ins.insertId, id_kelas: idKelas, kode_mk: k.kode_mk, total_sks: Number(cek.total_sks) + k.sks };
  });
  res.status(201).json({ ok: true, message: 'Kelas berhasil diambil', ...hasil });
}));

// DELETE /api/krs/:id  -- batal ambil selama periode pengisian (krs dihapus + kuota dikembalikan)
router.delete('/:id', requireRole('mahasiswa'), ah(async (req, res) => {
  const id = int(req.params.id, 'id_krs', { required: true, min: 1 });
  const nim = req.user.nim;
  await withTx(nim, async (conn) => {
    await conn.execute('SELECT nim FROM mahasiswa WHERE nim = ? FOR UPDATE', [nim]);
    const [[r]] = await conn.execute(
      `SELECT r.id_krs, r.id_kelas, r.status, k.semester FROM krs r JOIN kelas k ON k.id_kelas = r.id_kelas
        WHERE r.id_krs = ? AND r.nim = ? FOR UPDATE`, [id, nim]);
    if (!r) throw new HttpError(404, 'KRS tidak ditemukan', 'NOT_FOUND');
    if (r.semester !== config.semesterPendaftaran || r.status !== 'AKTIF') {
      throw new HttpError(409, 'Hanya KRS semester pendaftaran yang bisa dibatalkan', 'TIDAK_BISA_BATAL');
    }
    await conn.execute('DELETE FROM krs WHERE id_krs = ?', [id]);
    const [u] = await conn.execute('UPDATE kelas SET terisi = terisi - 1 WHERE id_kelas = ? AND terisi > 0', [r.id_kelas]);
    if (u.affectedRows !== 1) throw new HttpError(500, 'Data kuota tidak konsisten', 'INKONSISTEN');
  });
  res.json({ ok: true, message: 'Kelas dibatalkan' });
}));

// PUT /api/krs/:id/nilai  { nilai_angka }  -- dosen pengampu (atau admin), semester berjalan saja
router.put('/:id/nilai', requireRole('dosen', 'admin'), ah(async (req, res) => {
  const id = int(req.params.id, 'id_krs', { required: true, min: 1 });
  const nilai = num(req.body.nilai_angka, 'nilai_angka', { required: true, min: 0, max: 100 });
  const hasil = await withTx(req.user.sub, async (conn) => {
    const [[r]] = await conn.execute(
      `SELECT r.id_krs, r.status, k.id_dosen, k.semester FROM krs r JOIN kelas k ON k.id_kelas = r.id_kelas
        WHERE r.id_krs = ? FOR UPDATE OF r`, [id]);
    if (!r) throw new HttpError(404, 'KRS tidak ditemukan', 'NOT_FOUND');
    if (req.user.role === 'dosen' && r.id_dosen !== req.user.id_dosen) {
      throw new HttpError(403, 'Bukan kelas yang Anda ampu', 'FORBIDDEN');
    }
    if (r.semester !== config.semesterBerjalan || r.status === 'BATAL') {
      throw new HttpError(409, 'Nilai hanya bisa diinput untuk semester berjalan', 'DIKUNCI');
    }
    await conn.execute(
      `UPDATE krs SET nilai_angka = ?, nilai_huruf = fn_nilai_huruf(?),
              status = IF(? >= 55, 'LULUS', 'TIDAK_LULUS') WHERE id_krs = ?`, [nilai, nilai, nilai, id]);
    const [[x]] = await conn.execute('SELECT nilai_angka, nilai_huruf, status FROM krs WHERE id_krs = ?', [id]);
    return x;
  });
  res.json({ ok: true, message: 'Nilai disimpan', data: hasil });
}));

module.exports = router;
