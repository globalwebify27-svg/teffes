const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const resolveAccessExpiresIn = (role) => {
  const cleanRole = String(role || '').toLowerCase();
  if (cleanRole === 'rider') {
    return process.env.JWT_RIDER_ACCESS_EXPIRES || '12h';
  }
  if (cleanRole === 'storeadmin') {
    return process.env.JWT_STOREADMIN_ACCESS_EXPIRES || '12h';
  }
  if (cleanRole === 'superadmin' || cleanRole === 'admin') {
    return process.env.JWT_SUPERADMIN_ACCESS_EXPIRES || '12h';
  }
  return process.env.JWT_ACCESS_EXPIRES || '15m';
};

/**
 * Sign an access token (12h shift lifetime for rider/storeadmin/superadmin, 15m default for customers).
 * @param {object} payload - { id, role }
 */
const signAccessToken = (payload) => {
  const secret = process.env.JWT_ACCESS_SECRET || process.env.JWT_SECRET || 'teffes-default-access-secret-2026';
  const expiresIn = resolveAccessExpiresIn(payload?.role);
  return jwt.sign(payload, secret, {
    expiresIn,
    issuer: 'teffes-api',
    audience: 'teffes-client',
  });
};

/**
 * Sign a long-lived refresh token.
 * @param {object} payload - { id }
 */
const signRefreshToken = (payload) => {
  const secret = process.env.JWT_REFRESH_SECRET || process.env.JWT_SECRET || 'teffes-default-refresh-secret-2026';
  return jwt.sign(payload, secret, {
    expiresIn: process.env.JWT_REFRESH_EXPIRES || '7d',
    issuer: 'teffes-api',
    audience: 'teffes-client',
    jwtid: crypto.randomUUID(),
  });
};

/**
 * Verify an access token.
 * @returns Decoded payload or throws
 */
const verifyAccessToken = (token) => {
  const secret = process.env.JWT_ACCESS_SECRET || process.env.JWT_SECRET || 'teffes-default-access-secret-2026';
  return jwt.verify(token, secret, {
    issuer: 'teffes-api',
    audience: 'teffes-client',
  });
};

/**
 * Verify a refresh token.
 * @returns Decoded payload or throws
 */
const verifyRefreshToken = (token) => {
  const secret = process.env.JWT_REFRESH_SECRET || process.env.JWT_SECRET || 'teffes-default-refresh-secret-2026';
  return jwt.verify(token, secret, {
    issuer: 'teffes-api',
    audience: 'teffes-client',
  });
};

module.exports = { signAccessToken, signRefreshToken, verifyAccessToken, verifyRefreshToken };
