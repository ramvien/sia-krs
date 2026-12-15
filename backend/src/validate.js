// Validasi input di backend. Semua query tetap memakai prepared statement;
// validasi ini lapisan pertahanan tambahan (defense in depth).
class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code || 'ERROR';
  }
}

const PRODI = ['Informatika', 'Sistem Informasi', 'Teknologi Informasi', 'Data Science',
  'Rekayasa Perangkat Lunak'];
const HURUF = ['A', 'AB', 'B', 'C', 'D', 'E'];
const STATUS_KRS = ['AKTIF', 'LULUS', 'TIDAK_LULUS', 'BATAL'];
const STATUS_MHS = ['AKTIF', 'CUTI', 'LULUS', 'DO'];

const RE = {
  nim: /^[0-9]{10}$/,
  nik: /^[0-9]{16}$/,
  hp: /^08[0-9]{8,11}$/,
  kodeMk: /^MK[0-9]{3,6}$/,
  semester: /^[0-9]{4}\/[0-9]{4} (Ganjil|Genap)$/,
  tanggal: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
  // huruf, spasi, titik, koma, apostrof, strip -- cukup untuk nama orang/MK
  nama: /^[\p{L} .,'-]+$/u,
  username: /^[A-Za-z0-9_.]{3,30}$/,
};

function str(v, field, { required = false, max = 100, re } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) throw new HttpError(400, `${field} wajib diisi`, 'VALIDASI');
    return null;
  }
  if (typeof v !== 'string') throw new HttpError(400, `${field} harus berupa teks`, 'VALIDASI');
  const s = v.trim();
  if (s.length > max) throw new HttpError(400, `${field} maksimal ${max} karakter`, 'VALIDASI');
  if (re && !re.test(s)) throw new HttpError(400, `${field} tidak valid`, 'VALIDASI');
  return s;
}

function int(v, field, { required = false, min = -2147483648, max = 2147483647 } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) throw new HttpError(400, `${field} wajib diisi`, 'VALIDASI');
    return null;
  }
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new HttpError(400, `${field} harus bilangan bulat ${min}..${max}`, 'VALIDASI');
  }
  return n;
}

function num(v, field, { required = false, min, max } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) throw new HttpError(400, `${field} wajib diisi`, 'VALIDASI');
    return null;
  }
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new HttpError(400, `${field} harus angka ${min}..${max}`, 'VALIDASI');
  }
  return n;
}

function oneOf(v, field, list, { required = false } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) throw new HttpError(400, `${field} wajib diisi`, 'VALIDASI');
    return null;
  }
  if (!list.includes(v)) throw new HttpError(400, `${field} harus salah satu dari: ${list.join(', ')}`, 'VALIDASI');
  return v;
}

module.exports = { HttpError, str, int, num, oneOf, RE, PRODI, HURUF, STATUS_KRS, STATUS_MHS };
