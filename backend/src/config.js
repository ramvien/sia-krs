// Semua konfigurasi & rahasia dibaca dari environment variable (lihat .env.example).
// Tidak ada password atau kunci yang ditulis di kode.
function wajib(name) {
  const v = process.env[name];
  if (!v) {
    console.error(`ERROR: environment variable ${name} belum di-set`);
    process.exit(1);
  }
  return v;
}

function kunci32(name) {
  const buf = Buffer.from(wajib(name), 'base64');
  if (buf.length !== 32) {
    console.error(`ERROR: ${name} harus 32 byte (base64)`);
    process.exit(1);
  }
  return buf;
}

module.exports = {
  port: Number(process.env.PORT || 3000),
  db: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.APP_DB_USER || 'app_sia',          // BUKAN root (least privilege)
    password: wajib('APP_DB_PASSWORD'),
    database: process.env.DB_NAME || 'sia',
    poolSize: Number(process.env.DB_POOL_SIZE || 10),
  },
  jwtSecret: wajib('JWT_SECRET'),
  jwtExpires: process.env.JWT_EXPIRES || '2h',
  dataKey: kunci32('DATA_ENC_KEY'),
  bidxKey: kunci32('BIDX_KEY'),
  semesterPendaftaran: process.env.SEMESTER_PENDAFTARAN || '2026/2027 Genap',
  semesterBerjalan: process.env.SEMESTER_BERJALAN || '2026/2027 Ganjil',
  maxSks: Number(process.env.MAX_SKS || 24),
  reportCacheSeconds: Number(process.env.REPORT_CACHE_SECONDS || 0),  // 0 = tanpa cache
  searchDeferredJoin: (process.env.SEARCH_DEFERRED_JOIN ?? 'true') !== 'false', // false = query versi awal (pembanding)
  enableVulnDemo: process.env.ENABLE_VULN_DEMO === 'true',
  serveFrontend: process.env.SERVE_FRONTEND !== 'false',
};
