const express = require('express');
const bcrypt = require('bcrypt');
const { pool, withTx } = require('../db');
const { signToken, requireAuth } = require('../auth');
const { HttpError, str, RE } = require('../validate');
const ah = require('../asyncHandler');

const router = express.Router();

// Hash palsu untuk menyamakan waktu respons bila username tidak ada (cegah user enumeration)
const DUMMY_HASH = bcrypt.hashSync('tidak-dipakai-' + Date.now(), 10);

router.post('/login', ah(async (req, res) => {
  const username = str(req.body.username, 'username', { required: true, re: RE.username });
  const password = str(req.body.password, 'password', { required: true, max: 72 });

  // Prepared statement: input TIDAK digabung ke string SQL
  const [rows] = await pool.execute(
    `SELECT u.id_user, u.username, u.password_hash, u.role, u.nim, u.id_dosen, u.aktif,
            COALESCE(m.nama, d.nama, u.username) AS nama
       FROM app_user u
       LEFT JOIN mahasiswa m ON m.nim = u.nim
       LEFT JOIN dosen d     ON d.id_dosen = u.id_dosen
      WHERE u.username = ?`, [username]);
  const user = rows[0];
  const ok = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
  if (!user || !ok || !user.aktif) {
    throw new HttpError(401, 'Username atau password salah', 'LOGIN_GAGAL');
  }
  await pool.execute('UPDATE app_user SET last_login = NOW() WHERE id_user = ?', [user.id_user]);
  res.json({
    ok: true,
    token: signToken(user),
    user: { username: user.username, role: user.role, nama: user.nama, nim: user.nim, id_dosen: user.id_dosen },
  });
}));

router.get('/me', requireAuth, ah(async (req, res) => {
  res.json({ ok: true, user: req.user });
}));

router.post('/ganti-password', requireAuth, ah(async (req, res) => {
  const lama = str(req.body.password_lama, 'password_lama', { required: true, max: 72 });
  const baru = str(req.body.password_baru, 'password_baru', { required: true, max: 72 });
  if (baru.length < 8) throw new HttpError(400, 'Password baru minimal 8 karakter', 'VALIDASI');
  const [rows] = await pool.execute('SELECT password_hash FROM app_user WHERE username = ?', [req.user.sub]);
  if (!rows[0] || !(await bcrypt.compare(lama, rows[0].password_hash))) {
    throw new HttpError(400, 'Password lama salah', 'VALIDASI');
  }
  const hash = await bcrypt.hash(baru, 10);
  await withTx(req.user.sub, (conn) =>
    conn.execute('UPDATE app_user SET password_hash = ? WHERE username = ?', [hash, req.user.sub]));
  res.json({ ok: true, message: 'Password berhasil diganti' });
}));

module.exports = router;
