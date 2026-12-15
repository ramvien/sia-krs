const path = require('path');
const express = require('express');
const helmet = require('helmet');
const config = require('./config');
const { pool, poolStats } = require('./db');
const { requireAuth, requireRole } = require('./auth');
const { HttpError } = require('./validate');
const ah = require('./asyncHandler');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: { directives: { 'script-src': ["'self'"] } } }));
app.use(express.json({ limit: '20kb' }));

// ---- endpoint publik ----
app.get('/api/health', ah(async (_req, res) => {
  const [[r]] = await pool.query('SELECT 1 AS ok');
  res.json({ ok: r.ok === 1, pool: poolStats(), uptime_s: Math.round(process.uptime()) });
}));
app.use('/api/auth', require('./routes/auth'));

// ---- endpoint yang butuh login ----
app.use('/api', requireAuth);
app.get('/api/dosen', ah(async (_req, res) => {
  const [rows] = await pool.execute('SELECT id_dosen, nidn, nama, prodi FROM dosen ORDER BY nama');
  res.json({ ok: true, data: rows });
}));
app.get('/api/info', (_req, res) => res.json({
  ok: true, semester_pendaftaran: config.semesterPendaftaran, semester_berjalan: config.semesterBerjalan,
  max_sks: config.maxSks, demo_sqli: config.enableVulnDemo,
}));
app.use('/api/mahasiswa', require('./routes/mahasiswa'));
app.use('/api/matakuliah', require('./routes/matakuliah'));
app.use('/api/kelas', require('./routes/kelas'));
app.use('/api/krs', require('./routes/krs'));
app.use('/api/laporan', requireRole('admin', 'pimpinan'), require('./routes/laporan'));
app.use('/api/audit', requireRole('admin'), require('./routes/audit'));
if (config.enableVulnDemo) {
  console.warn('PERINGATAN: endpoint demo SQL Injection AKTIF (/api/demo). Jangan dipakai di produksi!');
  app.use('/api/demo', requireRole('admin'), require('./routes/demo_sqli'));
}
app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Endpoint tidak ditemukan', 'NOT_FOUND')));

// ---- frontend statis (mode tanpa nginx) ----
if (config.serveFrontend) {
  app.use(express.static(path.join(__dirname, '..', '..', 'frontend')));
}

// ---- penanganan error terpusat: pesan error MySQL tidak dibocorkan ke klien ----
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, _next) => {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ ok: false, code: err.code, message: err.message });
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ ok: false, code: 'VALIDASI', message: 'Body JSON tidak valid' });
  }
  const map = {
    ER_DUP_ENTRY: [409, 'Data sudah ada (duplikat)'],
    ER_ROW_IS_REFERENCED_2: [409, 'Data masih dipakai oleh data lain, tidak bisa dihapus'],
    ER_NO_REFERENCED_ROW_2: [409, 'Data rujukan tidak ditemukan'],
    ER_CHECK_CONSTRAINT_VIOLATED: [409, 'Data melanggar aturan (CHECK constraint)'],
    ER_LOCK_DEADLOCK: [503, 'Server sibuk, silakan ulangi'],
    ER_LOCK_WAIT_TIMEOUT: [503, 'Server sibuk, silakan ulangi'],
  };
  if (map[err.code]) {
    return res.status(map[err.code][0]).json({ ok: false, code: err.code, message: map[err.code][1] });
  }
  console.error(new Date().toISOString(), req.method, req.originalUrl, err.code || '', err.message);
  return res.status(500).json({ ok: false, code: 'SERVER_ERROR', message: 'Terjadi kesalahan pada server' });
});

app.listen(config.port, () => {
  console.log(`SIA-KRS backend berjalan di port ${config.port} | DB user=${config.db.user} pool=${config.db.poolSize}`);
});
