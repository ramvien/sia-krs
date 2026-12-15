const fs = require('fs');
const mysql = require('mysql2/promise');
const config = require('./config');

// Koneksi ke MySQL dienkripsi TLS. Bila DB_SSL_CA diisi (path ca.pem), sertifikat server juga diverifikasi.
function sslOptions() {
  if (process.env.DB_SSL === 'false') return undefined;
  if (process.env.DB_SSL_CA) return { ca: fs.readFileSync(process.env.DB_SSL_CA), rejectUnauthorized: true };
  return { rejectUnauthorized: false };
}

// Pool koneksi: ukurannya diatur lewat DB_POOL_SIZE (dicatat di laporan Tahap 4)
const pool = mysql.createPool({
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  database: config.db.database,
  ssl: sslOptions(),
  connectionLimit: config.db.poolSize,
  waitForConnections: true,   // request menunggu di antrean bila pool penuh
  queueLimit: 0,
  enableKeepAlive: true,
  timezone: '+07:00',
  dateStrings: true,
  decimalNumbers: true,
  multipleStatements: false,  // mencegah stacked query (SQL Injection)
});

const ER_LOCK_DEADLOCK = 1213;
const ER_LOCK_WAIT_TIMEOUT = 1205;

/**
 * Menjalankan fn(conn) di dalam satu transaksi.
 * - @app_user di-set agar trigger audit tahu siapa pengguna aplikasinya
 * - otomatis ROLLBACK bila terjadi error
 * - diulang maksimal 3x bila terkena deadlock
 */
async function withTx(appUser, fn, { retries = 3 } = {}) {
  for (let attempt = 1; ; attempt++) {
    const conn = await pool.getConnection();
    try {
      await conn.query('SET @app_user = ?', [appUser]);
      await conn.beginTransaction();
      const result = await fn(conn);
      await conn.commit();
      return result;
    } catch (err) {
      try { await conn.rollback(); } catch (_) { /* abaikan */ }
      const retryable = err.errno === ER_LOCK_DEADLOCK || err.errno === ER_LOCK_WAIT_TIMEOUT;
      if (retryable && attempt < retries) continue;
      throw err;
    } finally {
      try { await conn.query('SET @app_user = NULL'); } catch (_) { /* abaikan */ }
      conn.release();
    }
  }
}

function poolStats() {
  const p = pool.pool;
  return {
    limit: config.db.poolSize,
    total: p._allConnections.length,
    free: p._freeConnections.length,
    queued: p._connectionQueue.length,
  };
}

module.exports = { pool, withTx, poolStats };
