const jwt = require('jsonwebtoken');
const config = require('./config');
const { HttpError } = require('./validate');

function signToken(user) {
  return jwt.sign(
    { sub: user.username, role: user.role, nim: user.nim || null, id_dosen: user.id_dosen || null },
    config.jwtSecret,
    { expiresIn: config.jwtExpires },
  );
}

// Middleware: token dikirim di header "Authorization: Bearer <token>"
function requireAuth(req, _res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return next(new HttpError(401, 'Silakan login terlebih dahulu', 'UNAUTHORIZED'));
  try {
    req.user = jwt.verify(token, config.jwtSecret);
    return next();
  } catch (_) {
    return next(new HttpError(401, 'Sesi tidak valid atau kedaluwarsa', 'UNAUTHORIZED'));
  }
}

// Middleware RBAC tingkat aplikasi
function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return next(new HttpError(403, 'Anda tidak memiliki hak akses untuk fitur ini', 'FORBIDDEN'));
    }
    return next();
  };
}

module.exports = { signToken, requireAuth, requireRole };
