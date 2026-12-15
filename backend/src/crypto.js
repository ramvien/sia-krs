// Enkripsi kolom sensitif (NIK, nomor HP) dengan AES-256-GCM di backend.
// Format tersimpan (VARBINARY): iv(12 byte) | ciphertext | auth tag(16 byte)
// Kunci diambil dari environment variable DATA_ENC_KEY, bukan dari kode.
const crypto = require('crypto');
const config = require('./config');

function encrypt(text) {
  if (text == null || text === '') return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', config.dataKey, iv);
  const ct = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, ct, cipher.getAuthTag()]);
}

function decrypt(buf) {
  if (!buf) return null;
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(buf.length - 16);
  const ct = buf.subarray(12, buf.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', config.dataKey, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
}

// Blind index: HMAC-SHA256 agar NIK bisa dicek UNIQUE / dicari tanpa didekripsi
function blindIndex(text) {
  return crypto.createHmac('sha256', config.bidxKey).update(String(text)).digest();
}

function mask(text, visible = 4) {
  if (!text) return text;
  return '*'.repeat(Math.max(0, text.length - visible)) + text.slice(-visible);
}

module.exports = { encrypt, decrypt, blindIndex, mask };
