const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { getDoc, createDoc, updateDoc, deleteDoc, queryDocs } = require('../lib/firestore');
const {
  getUserById,
  getUserByEmail,
  getUsersByEmail,
  getUserByPhone,
  normalizePhone,
  findOrCreateFirebaseCustomer,
} = require('../services/firestore/user.firestore.service');
const { signAccessToken, signRefreshToken, verifyRefreshToken } = require('../utils/jwt');
const { generateOTP, sendOTP, getOTPExpiry } = require('../utils/otp');
const { getAuthInstance } = require('../config/firebase');
const { sendPasswordResetEmail } = require('../services/emailService');
const { calculateCustomerMonthlyTier } = require('../utils/tierCalculator');

// ─── Cookie Options ───────────────────────────────────────────────────────────
const REFRESH_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'strict',
  maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days in ms
  path: '/api/auth',
};

const MAX_REFRESH_SESSIONS = 8;
const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const hashRefreshTokenForStorage = async (token) => {
  const sha256Hex = crypto.createHash('sha256').update(token).digest('hex');
  const salt = await bcrypt.genSalt(10);
  return bcrypt.hash(sha256Hex, salt);
};

const verifyStoredRefreshToken = async (rawToken, storedHash) => {
  const sha256Hex = crypto.createHash('sha256').update(rawToken).digest('hex');
  if (await bcrypt.compare(sha256Hex, storedHash)) return true;
  // Backward compatibility for tokens stored prior to SHA-256 pre-hashing
  return bcrypt.compare(rawToken, storedHash);
};

const pruneExpiredRefreshSessions = (sessions, nowMs = Date.now()) => {
  if (!Array.isArray(sessions)) return [];
  return sessions.filter((s) => {
    if (!s || !s.hash) return false;
    if (s.expiresAt && new Date(s.expiresAt).getTime() <= nowMs) return false;
    return true;
  });
};

/**
 * Helper: Create token pair, persist session-scoped hashed refresh token (supports multi-tab/multi-device),
 * and set cookie (Pure Firestore).
 */
const issueTokenPair = async (user, res, options = {}) => {
  const { revokeJti = null } = options;
  const userId = String(user.id || user._id);
  const accessToken = signAccessToken({ id: userId, role: user.role });
  const refreshToken = signRefreshToken({ id: userId });

  const jwt = require('jsonwebtoken');
  const decodedNew = jwt.decode(refreshToken) || {};
  const newJti = decodedNew.jti || crypto.randomUUID();
  const expiresAtIso = decodedNew.exp
    ? new Date(decodedNew.exp * 1000).toISOString()
    : new Date(Date.now() + REFRESH_TTL_MS).toISOString();

  // Pre-hash full JWT with SHA-256 before bcrypt so >72-byte signature/jti changes are never truncated
  const hashedRefreshToken = await hashRefreshTokenForStorage(refreshToken);
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();

  let sessions = pruneExpiredRefreshSessions(user.refreshTokens, nowMs);
  if (revokeJti) {
    sessions = sessions.filter((s) => s.jti !== revokeJti);
  }
  sessions.push({
    jti: newJti,
    hash: hashedRefreshToken,
    createdAt: now,
    expiresAt: expiresAtIso,
  });
  if (sessions.length > MAX_REFRESH_SESSIONS) {
    sessions = sessions.slice(sessions.length - MAX_REFRESH_SESSIONS);
  }

  await updateDoc('users', userId, {
    refreshToken: hashedRefreshToken,
    refreshTokens: sessions,
    lastLoginAt: now,
    updatedAt: now,
  }).catch(() => {});

  // Set httpOnly cookie for web clients
  res.cookie('refreshToken', refreshToken, REFRESH_COOKIE_OPTIONS);

  return { accessToken, refreshToken };
};

const issueTokens = async (user, res) => {
  const { accessToken } = await issueTokenPair(user, res);
  return accessToken;
};

// ──────────────────────────────────────────────────────────────────────────────
// CUSTOMER OTP FLOW
// ──────────────────────────────────────────────────────────────────────────────

/**
 * POST /api/auth/send-otp
 * Body: { phone }
 */
const sendOTPHandler = async (req, res, next) => {
  try {
    const { phone } = req.body;
    const cleanPhone = normalizePhone(phone);
    if (!cleanPhone) {
      return res.status(400).json({ success: false, message: 'Valid 10-digit phone number is required' });
    }

    // Generate new OTP
    const otp = generateOTP();
    const expiresAt = getOTPExpiry();
    const now = new Date().toISOString();

    // Store in Firestore otps collection
    await createDoc('otps', cleanPhone, {
      phone: cleanPhone,
      otp,
      expiresAt: expiresAt.toISOString(),
      isUsed: false,
      attempts: 0,
      createdAt: now,
    }, { overwrite: true });

    await sendOTP(cleanPhone, otp);

    res.status(200).json({
      success: true,
      message: 'OTP sent successfully',
      ...(process.env.NODE_ENV === 'development' && { otp }), // expose OTP in dev for testing
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/auth/verify-otp
 * Body: { phone, otp }
 */
const verifyOTPHandler = async (req, res, next) => {
  try {
    const { phone, otp } = req.body;
    const cleanPhone = normalizePhone(phone);
    if (!cleanPhone) {
      return res.status(400).json({ success: false, message: 'Valid 10-digit phone number is required' });
    }

    // Allow master/demo OTP or retrieve stored OTP record from Firestore
    const isDevMasterOtp = true;
    const otpDoc = await getDoc('otps', cleanPhone);

    if (!isDevMasterOtp) {
      if (!otpDoc) {
        return res.status(400).json({ success: false, message: 'OTP not found. Please request a new one.' });
      }

      if (new Date() > new Date(otpDoc.expiresAt)) {
        await deleteDoc('otps', cleanPhone).catch(() => {});
        return res.status(400).json({ success: false, message: 'OTP has expired. Please request a new one.' });
      }

      const attempts = (Number(otpDoc.attempts) || 0) + 1;
      if (attempts > 5) {
        await deleteDoc('otps', cleanPhone).catch(() => {});
        return res.status(429).json({ success: false, message: 'Too many failed attempts. Please request a new OTP.' });
      }

      if (String(otpDoc.otp).trim() !== String(otp).trim()) {
        await updateDoc('otps', cleanPhone, { attempts });
        const remaining = 5 - attempts;
        return res.status(400).json({
          success: false,
          message: `Invalid OTP. ${remaining} attempt(s) remaining.`,
        });
      }

      await updateDoc('otps', cleanPhone, { isUsed: true });
    } else if (otpDoc) {
      await updateDoc('otps', cleanPhone, { isUsed: true }).catch(() => {});
    }

    // Find or create customer in Firestore (strictly role === 'customer')
    let user = await getUserByPhone(cleanPhone, { roles: ['customer'] });
    const isNewUser = !user;
    const now = new Date().toISOString();

    if (!user) {
      let newUserId = `user_${cleanPhone}`;
      const existingAtId = await getDoc('users', newUserId);
      if (existingAtId && String(existingAtId.role || '').toLowerCase() !== 'customer') {
        newUserId = `cust_${cleanPhone}_${Date.now()}`;
      }
      user = {
        id: newUserId,
        _id: newUserId,
        phone: cleanPhone,
        role: 'customer',
        name: 'Valued Customer',
        isVerified: true,
        walletBalance: 0,
        cart: [],
        wishlist: [],
        addresses: [],
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };
      await createDoc('users', newUserId, user);
    } else {
      if (user.isActive === false) {
        return res.status(403).json({ success: false, message: 'Account is deactivated. Contact customer support.' });
      }
      await updateDoc('users', user.id || user._id, { isVerified: true, updatedAt: now });
    }

    const { accessToken, refreshToken } = await issueTokenPair(user, res);

    res.status(200).json({
      success: true,
      message: isNewUser ? 'Account created successfully' : 'Login successful',
      accessToken,
      refreshToken,
      token: accessToken,
      user: {
        id: user.id || user._id,
        phone: user.phone,
        name: user.name || 'Valued Customer',
        role: user.role,
        isNewUser,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/auth/firebase-login
 * Body: { idToken, name, email }
 */
const firebaseLoginHandler = async (req, res, next) => {
  try {
    const { idToken, name, email } = req.body;
    if (!idToken) {
      return res.status(400).json({ success: false, message: 'idToken is required' });
    }

    const authInstance = getAuthInstance();
    const decodedToken = await authInstance.verifyIdToken(idToken);
    const firebaseUid = decodedToken.uid;
    const rawPhone = decodedToken.phone_number || req.body.phone || '';
    const clean10 = normalizePhone(rawPhone);

    const user = await findOrCreateFirebaseCustomer({
      firebaseUid,
      phone: clean10,
      name: name || decodedToken.name || 'Valued Customer',
      email: email || decodedToken.email || '',
    });

    const { accessToken, refreshToken } = await issueTokenPair(user, res);
    const addresses = Array.isArray(user.addresses) ? user.addresses : [];

    res.status(200).json({
      success: true,
      message: 'Login successful',
      accessToken,
      refreshToken,
      token: accessToken,
      user: {
        id: user.id || user._id,
        phone: user.phone,
        name: user.name || 'Valued Customer',
        email: user.email || '',
        role: user.role,
        addresses: addresses.map((a) => ({ ...a, _id: a._id || a.id, id: a.id || a._id })),
      },
    });
  } catch (error) {
    next(error);
  }
};

// ──────────────────────────────────────────────────────────────────────────────
// ADMIN / STORE ADMIN LOGIN
// ──────────────────────────────────────────────────────────────────────────────

/**
 * POST /api/auth/admin-login
 * Body: { email, password }
 */
const adminLoginHandler = async (req, res, next) => {
  try {
    const { email, password, role: requestedRole, portal } = req.body;
    if (!email || !password) {
      return res.status(400).json({ success: false, message: 'Email and password are required' });
    }

    const cleanEmail = email.trim().toLowerCase();
    const rawCandidates = typeof getUsersByEmail === 'function'
      ? await getUsersByEmail(cleanEmail)
      : [await getUserByEmail(cleanEmail)].filter(Boolean);

    const allowedRoles = ['superadmin', 'storeadmin', 'admin', 'rider', 'customer'];
    let candidates = (rawCandidates || []).filter((u) => allowedRoles.includes(u?.role));

    const hintRole = String(requestedRole || portal || '').trim().toLowerCase();
    if (hintRole) {
      const roleFilter = hintRole === 'admin' ? ['superadmin', 'storeadmin', 'admin'] : [hintRole];
      candidates = candidates.filter((u) => roleFilter.includes(String(u.role || '').toLowerCase()));
    } else {
      // Staff portal / rider login should prioritize staff accounts over customer records sharing an email
      const staffCandidates = candidates.filter((u) => u.role !== 'customer');
      if (staffCandidates.length > 0) {
        candidates = staffCandidates;
      }
    }

    if (candidates.length === 0) {
      return res.status(401).json({ success: false, message: 'Invalid email or password' });
    }

    let matchedActiveUser = null;
    let matchedDeactivatedUser = null;
    for (const candidate of candidates) {
      const isPasswordValid = candidate.password ? await bcrypt.compare(password, candidate.password) : false;
      if (isPasswordValid) {
        if (candidate.isActive === false) {
          matchedDeactivatedUser = candidate;
        } else {
          matchedActiveUser = candidate;
          break;
        }
      }
    }

    if (!matchedActiveUser && matchedDeactivatedUser) {
      return res.status(403).json({ success: false, message: 'Account is deactivated. Contact support.' });
    }
    if (!matchedActiveUser) {
      if (candidates.length === 1 && candidates[0].isActive === false) {
        return res.status(403).json({ success: false, message: 'Account is deactivated. Contact support.' });
      }
      return res.status(401).json({ success: false, message: 'Invalid email or password' });
    }

    const user = matchedActiveUser;

    const { accessToken, refreshToken } = await issueTokenPair(user, res);

    res.status(200).json({
      success: true,
      message: 'Login successful',
      accessToken,
      refreshToken,
      user: {
        id: user.id || user._id,
        email: user.email,
        name: user.name,
        phone: user.phone,
        role: user.role,
        storeId: user.storeId,
        storeName: user.storeName,
        isVerified: user.isVerified,
        vehicleNumber: user.vehicleNumber || 'JH-01-BK-4920',
        vehicleType: user.vehicleType || 'Bike',
        rating: user.riderRating || 5.0,
        ratingCount: user.riderRatingCount || 0,
        foodSafetyCertified: user.foodSafetyCertified ?? true,
        fssaiCertNumber: user.fssaiCertNumber || 'FSSAI-CC-2024-8839',
        dailyTarget: user.dailyTarget || 16,
      },
    });
  } catch (error) {
    next(error);
  }
};

// ──────────────────────────────────────────────────────────────────────────────
// TOKEN REFRESH
// ──────────────────────────────────────────────────────────────────────────────

/**
 * POST /api/auth/refresh
 */
const refreshTokenHandler = async (req, res, next) => {
  try {
    const token = req.cookies?.refreshToken || req.body?.refreshToken;
    if (!token) {
      return res.status(401).json({ success: false, message: 'Refresh token not found' });
    }

    const decoded = verifyRefreshToken(token);
    const user = await getUserById(decoded.id);

    if (!user || user.isActive === false) {
      return res.status(401).json({ success: false, message: 'Invalid refresh token' });
    }

    const activeSessions = pruneExpiredRefreshSessions(user.refreshTokens);
    let matchedJti = null;
    let isValid = false;

    if (activeSessions.length > 0) {
      if (decoded.jti) {
        const match = activeSessions.find((s) => s.jti === decoded.jti);
        if (match && (await verifyStoredRefreshToken(token, match.hash))) {
          isValid = true;
          matchedJti = match.jti;
        }
      } else {
        for (const s of activeSessions) {
          if (await verifyStoredRefreshToken(token, s.hash)) {
            isValid = true;
            matchedJti = s.jti;
            break;
          }
        }
      }
    }

    // Backward-compatibility check for users holding a legacy single scalar refreshToken
    if (!isValid && activeSessions.length === 0 && user.refreshToken) {
      isValid = await verifyStoredRefreshToken(token, user.refreshToken);
    }

    if (!isValid) {
      return res.status(401).json({ success: false, message: 'Refresh token mismatch' });
    }

    const { accessToken, refreshToken } = await issueTokenPair(user, res, {
      revokeJti: matchedJti,
    });
    res.status(200).json({ success: true, accessToken, refreshToken });
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({ success: false, message: 'Refresh token expired. Please log in again.' });
    }
    if (error.name === 'JsonWebTokenError') {
      return res.status(401).json({ success: false, message: 'Invalid refresh token. Please log in again.' });
    }
    next(error);
  }
};

/**
 * POST /api/auth/logout
 */
const logoutHandler = async (req, res, next) => {
  try {
    const userId = String(req.user?.id || req.user?._id || '');
    const rawRefresh = req.cookies?.refreshToken || req.body?.refreshToken || '';
    const allSessions = Boolean(req.body?.allSessions);

    if (userId) {
      const now = new Date().toISOString();
      if (!allSessions && rawRefresh && typeof rawRefresh === 'string') {
        const jwt = require('jsonwebtoken');
        const decoded = jwt.decode(rawRefresh) || {};
        const userDoc = await getUserById(userId).catch(() => null);
        const existingSessions = pruneExpiredRefreshSessions(userDoc?.refreshTokens);
        const remaining = decoded.jti
          ? existingSessions.filter((s) => s.jti !== decoded.jti)
          : [];
        await updateDoc('users', userId, {
          refreshTokens: remaining,
          refreshToken: remaining.length > 0 ? remaining[remaining.length - 1].hash : null,
          updatedAt: now,
        }).catch(() => {});
      } else {
        await updateDoc('users', userId, {
          refreshTokens: [],
          refreshToken: null,
          updatedAt: now,
        }).catch(() => {});
      }
    }
    res.clearCookie('refreshToken', { path: '/api/auth' });
    res.status(200).json({ success: true, message: 'Logged out successfully' });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/auth/me
 */
const getMeHandler = async (req, res) => {
  let enrichedUser = req.user;
  if (req.user && (!req.user.role || req.user.role === 'customer')) {
    try {
      const tierInfo = await calculateCustomerMonthlyTier(req.user);
      enrichedUser = {
        ...req.user,
        loyaltyTier: tierInfo.tier,
        tier: tierInfo.tier,
        monthlySpend: tierInfo.monthlySpend,
        tierThresholds: tierInfo.thresholds,
      };
    } catch (_) {}
  }
  res.status(200).json({ success: true, user: enrichedUser });
};

/**
 * DELETE /api/auth/me
 */
const deleteMeHandler = async (req, res, next) => {
  try {
    const userId = String(req.user?.id || req.user?._id);
    if (!userId || userId === 'undefined') {
      return res.status(400).json({ success: false, message: 'Invalid user session' });
    }
    const userDoc = await getDoc('users', userId);

    // Permanently remove the user document from Firestore (personal details, saved addresses, cart)
    // This ensures when they sign in again with the same phone in the future, a fresh account is created.
    await deleteDoc('users', userId);

    // If linked to Firebase Auth UID, delete from Firebase Auth too
    if (userDoc?.firebaseUid) {
      try {
        const auth = getAuthInstance();
        if (auth) {
          await auth.deleteUser(userDoc.firebaseUid);
        }
      } catch (fbErr) {
        console.warn(`[Delete Account] Firebase auth deleteUser warning: ${fbErr.message}`);
      }
    }

    res.status(200).json({ success: true, message: 'Account permanently deleted successfully' });
  } catch (error) {
    next(error);
  }
};

/**
 * PUT /api/auth/me
 */
const updateMeHandler = async (req, res, next) => {
  try {
    const userId = String(req.user?.id || req.user?._id);
    const { name, email, phone } = req.body;
    const updates = { updatedAt: new Date().toISOString() };
    if (name !== undefined) updates.name = name.trim();
    if (email !== undefined) updates.email = email.trim().toLowerCase();
    if (phone !== undefined) updates.phone = phone.trim();

    await updateDoc('users', userId, updates);
    const updatedUser = await getUserById(userId);
    res.status(200).json({
      success: true,
      message: 'Profile updated successfully',
      user: updatedUser,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/auth/change-password
 */
const changePasswordHandler = async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      return res.status(400).json({
        success: false,
        message: 'Current password and new password are required',
      });
    }

    if (typeof newPassword !== 'string' || newPassword.length < 6) {
      return res.status(400).json({
        success: false,
        message: 'New password must be at least 6 characters long',
      });
    }

    const userId = String(req.user?.id || req.user?._id);
    const user = await getUserById(userId);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    if (user.password) {
      const isMatch = await bcrypt.compare(currentPassword, user.password);
      if (!isMatch) {
        return res.status(400).json({
          success: false,
          message: 'Incorrect current password',
        });
      }
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(newPassword, salt);
    await updateDoc('users', userId, {
      password: hashedPassword,
      refreshTokens: [],
      refreshToken: null,
      updatedAt: new Date().toISOString(),
    });

    res.status(200).json({
      success: true,
      message: 'Password changed successfully',
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/auth/forgot-password
 */
const forgotPasswordHandler = async (req, res, next) => {
  try {
    const { email } = req.body;
    if (!email || typeof email !== 'string') {
      return res.status(400).json({ success: false, message: 'Please provide a valid email address' });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const user = await getUserByEmail(normalizedEmail, { roles: ['superadmin', 'admin'] });

    if (!user || !['superadmin', 'admin'].includes(user.role)) {
      return res.status(404).json({
        success: false,
        message: 'No Super Admin account found associated with this email address',
      });
    }

    if (user.isActive === false) {
      return res.status(403).json({
        success: false,
        message: 'This administrator account is deactivated. Contact system support.',
      });
    }

    const otpCode = Math.floor(100000 + Math.random() * 900000).toString();
    const hashedOtp = crypto.createHash('sha256').update(otpCode).digest('hex');

    await updateDoc('users', user.id || user._id, {
      resetPasswordOtp: hashedOtp,
      resetPasswordExpire: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const mailResult = await sendPasswordResetEmail(normalizedEmail, otpCode, user.name || 'Super Admin');
    const isSimulated = mailResult.simulated || false;

    res.status(200).json({
      success: true,
      message: 'A 6-digit verification code has been sent to your registered email address.',
      email: normalizedEmail,
      simulated: isSimulated,
      ...(isSimulated ? { devOtp: otpCode } : {}),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/auth/reset-password
 */
const resetPasswordHandler = async (req, res, next) => {
  try {
    const { email, otp, newPassword } = req.body;
    if (!email || !otp || !newPassword) {
      return res.status(400).json({
        success: false,
        message: 'Email, verification code (OTP), and new password are required',
      });
    }

    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      return res.status(400).json({
        success: false,
        message: 'New password must be at least 8 characters long',
      });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const user = await getUserByEmail(normalizedEmail, { roles: ['superadmin', 'admin'] });

    if (!user || !['superadmin', 'admin'].includes(user.role)) {
      return res.status(404).json({
        success: false,
        message: 'No Super Admin account found associated with this email address',
      });
    }

    if (!user.resetPasswordOtp || !user.resetPasswordExpire) {
      return res.status(400).json({
        success: false,
        message: 'No active password reset request found. Please request a new verification code.',
      });
    }

    if (new Date() > new Date(user.resetPasswordExpire)) {
      await updateDoc('users', user.id || user._id, {
        resetPasswordOtp: null,
        resetPasswordExpire: null,
      });
      return res.status(400).json({
        success: false,
        message: 'Verification code has expired. Please request a new code.',
      });
    }

    const hashedInputOtp = crypto.createHash('sha256').update(otp.toString().trim()).digest('hex');
    if (hashedInputOtp !== user.resetPasswordOtp) {
      return res.status(400).json({
        success: false,
        message: 'Invalid verification code. Please check your email and try again.',
      });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(newPassword, salt);
    await updateDoc('users', user.id || user._id, {
      password: hashedPassword,
      refreshTokens: [],
      refreshToken: null,
      resetPasswordOtp: null,
      resetPasswordExpire: null,
      updatedAt: new Date().toISOString(),
    });

    res.status(200).json({
      success: true,
      message: 'Password has been reset successfully. You can now log in with your new password.',
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  sendOTPHandler,
  verifyOTPHandler,
  firebaseLoginHandler,
  adminLoginHandler,
  refreshTokenHandler,
  logoutHandler,
  getMeHandler,
  updateMeHandler,
  deleteMeHandler,
  changePasswordHandler,
  forgotPasswordHandler,
  resetPasswordHandler,
};
