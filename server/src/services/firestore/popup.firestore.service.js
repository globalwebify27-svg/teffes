/**
 * Promotional Pop-ups & Announcements Firestore Service
 * Cloud Firestore only. Zero MongoDB dependency.
 */

const { getDb } = require('../../lib/firestore');

const POPUPS_COLLECTION = 'promotional_popups';

/**
 * Parses a popup schedule timestamp; assumes IST (+05:30) if no timezone offset is present.
 */
function parsePopupTimestamp(val) {
  if (!val) return null;
  if (typeof val?.toDate === 'function') {
    try { return val.toDate(); } catch (_) {}
  }
  const str = String(val).trim();
  if (!str) return null;
  const hasExplicitTz = /([zZ]|[+\-]\d{2}:?\d{2})$/.test(str);
  const normalized = !hasExplicitTz && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(str)
    ? `${str}+05:30`
    : str;
  const parsed = new Date(normalized);
  return isNaN(parsed.getTime()) ? null : parsed;
}

const VALID_AUDIENCES = new Set(['ALL', 'GUEST', 'LOGGED_IN', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM']);
const TIER_AUDIENCES = new Set(['BRONZE', 'SILVER', 'GOLD', 'PLATINUM']);

/**
 * Normalizes single string, comma-separated string, or array of audiences into a clean deduplicated array.
 */
function normalizeTargetAudiences(targetAudiences, targetAudience) {
  const rawList = Array.isArray(targetAudiences) && targetAudiences.length > 0
    ? targetAudiences
    : typeof targetAudience === 'string' && targetAudience.trim()
      ? targetAudience.split(',')
      : [];

  const cleaned = Array.from(
    new Set(
      rawList
        .map((v) => String(v || '').trim().toUpperCase())
        .filter((v) => VALID_AUDIENCES.has(v))
    )
  );

  if (cleaned.length === 0 || cleaned.includes('ALL')) {
    return ['ALL'];
  }
  return cleaned;
}

/**
 * Evaluates whether a visitor/customer matches any of a pop-up's target audiences.
 */
function isPopupEligibleForUser(audiences = ['ALL'], { userTier = 'BRONZE', isLoggedIn = false } = {}) {
  const list = Array.isArray(audiences) && audiences.length > 0 ? audiences : ['ALL'];
  if (list.includes('ALL')) return true;

  const upperTier = String(userTier || 'BRONZE').trim().toUpperCase();
  return list.some((aud) => {
    if (aud === 'GUEST') return !isLoggedIn;
    if (aud === 'LOGGED_IN') return isLoggedIn;
    if (TIER_AUDIENCES.has(aud)) return isLoggedIn && upperTier === aud;
    return false;
  });
}

/**
 * Normalizes a pop-up document from Firestore.
 */
function normalizePopup(doc) {
  if (!doc || !doc.exists) return null;
  const data = doc.data();
  const targetAudiences = normalizeTargetAudiences(data.targetAudiences, data.targetAudience);
  return {
    id: doc.id,
    _id: doc.id,
    title: data.title || '',
    subtitle: data.subtitle || '',
    message: data.message || '',
    imageUrl: data.imageUrl || '',
    ctaText: data.ctaText || 'Shop Now',
    ctaLink: data.ctaLink || '/category',
    couponCode: data.couponCode || '',
    targetAudiences,
    targetAudience: targetAudiences.join(','), // Backwards-compatible string representation
    startDate: data.startDate || null,
    endDate: data.endDate || null,
    frequency: data.frequency || 'ONCE_PER_DAY', // 'ONCE_PER_DAY' | 'ONCE_PER_SESSION' | 'ALWAYS'
    priority: typeof data.priority === 'number' ? data.priority : 1,
    isActive: Boolean(data.isActive),
    createdAt: data.createdAt ? (data.createdAt.toDate ? data.createdAt.toDate().toISOString() : data.createdAt) : new Date().toISOString(),
    updatedAt: data.updatedAt ? (data.updatedAt.toDate ? data.updatedAt.toDate().toISOString() : data.updatedAt) : new Date().toISOString(),
  };
}

/**
 * Fetch all pop-ups (Super Admin view, sorted by priority and createdAt)
 */
async function getAllPopups() {
  const db = getDb();
  const snapshot = await db.collection(POPUPS_COLLECTION).get();
  const popups = [];
  snapshot.forEach((doc) => {
    const p = normalizePopup(doc);
    if (p) popups.push(p);
  });

  // Sort descending by priority, then created date
  popups.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });

  return popups;
}

/**
 * Fetch active pop-ups currently valid for customers
 * @param {Object} options - { userTier, isLoggedIn }
 */
async function getActivePopups(options = {}) {
  const { userTier = 'BRONZE', isLoggedIn = false } = options;
  const now = new Date();
  const db = getDb();

  const snapshot = await db.collection(POPUPS_COLLECTION).where('isActive', '==', true).get();
  const validPopups = [];

  snapshot.forEach((doc) => {
    const p = normalizePopup(doc);
    if (!p) return;

    // Check date range (timezone-less datetime strings default to IST +05:30)
    if (p.startDate) {
      const start = parsePopupTimestamp(p.startDate);
      if (start && now < start) return;
    }
    if (p.endDate) {
      const end = parsePopupTimestamp(p.endDate);
      if (end && now > end) return;
    }

    // Check multi-select / backwards-compatible audience targeting
    if (!isPopupEligibleForUser(p.targetAudiences, { userTier, isLoggedIn })) {
      return;
    }

    validPopups.push(p);
  });

  // Sort by highest priority
  validPopups.sort((a, b) => (b.priority || 1) - (a.priority || 1));

  return validPopups;
}

/**
 * Get single pop-up by ID
 */
async function getPopupById(id) {
  if (!id) return null;
  const db = getDb();
  const doc = await db.collection(POPUPS_COLLECTION).doc(id).get();
  return normalizePopup(doc);
}

/**
 * Create a new pop-up
 */
async function createPopup(data) {
  const db = getDb();
  const docRef = db.collection(POPUPS_COLLECTION).doc();
  const now = new Date().toISOString();

  const normalizedAudiences = normalizeTargetAudiences(data.targetAudiences, data.targetAudience);
  const payload = {
    title: (data.title || '').trim(),
    subtitle: (data.subtitle || '').trim(),
    message: (data.message || '').trim(),
    imageUrl: (data.imageUrl || '').trim(),
    ctaText: (data.ctaText || 'Shop Now').trim(),
    ctaLink: (data.ctaLink || '/category').trim(),
    couponCode: (data.couponCode || '').trim().toUpperCase(),
    targetAudiences: normalizedAudiences,
    targetAudience: normalizedAudiences.join(','),
    startDate: data.startDate || null,
    endDate: data.endDate || null,
    frequency: data.frequency || 'ONCE_PER_DAY',
    priority: typeof data.priority === 'number' ? data.priority : 1,
    isActive: data.isActive !== undefined ? Boolean(data.isActive) : true,
    createdAt: now,
    updatedAt: now,
  };

  await docRef.set(payload);
  const created = await docRef.get();
  return normalizePopup(created);
}

/**
 * Update an existing pop-up
 */
async function updatePopup(id, updates) {
  if (!id) throw new Error('Popup ID is required');
  const db = getDb();
  const docRef = db.collection(POPUPS_COLLECTION).doc(id);
  const existing = await docRef.get();
  if (!existing.exists) {
    throw new Error('Popup not found');
  }

  const payload = {
    updatedAt: new Date().toISOString(),
  };

  if (updates.title !== undefined) payload.title = String(updates.title).trim();
  if (updates.subtitle !== undefined) payload.subtitle = String(updates.subtitle).trim();
  if (updates.message !== undefined) payload.message = String(updates.message).trim();
  if (updates.imageUrl !== undefined) payload.imageUrl = String(updates.imageUrl).trim();
  if (updates.ctaText !== undefined) payload.ctaText = String(updates.ctaText).trim();
  if (updates.ctaLink !== undefined) payload.ctaLink = String(updates.ctaLink).trim();
  if (updates.couponCode !== undefined) payload.couponCode = String(updates.couponCode).trim().toUpperCase();
  if (updates.targetAudiences !== undefined || updates.targetAudience !== undefined) {
    const normalizedAudiences = normalizeTargetAudiences(updates.targetAudiences, updates.targetAudience);
    payload.targetAudiences = normalizedAudiences;
    payload.targetAudience = normalizedAudiences.join(',');
  }
  if (updates.startDate !== undefined) payload.startDate = updates.startDate;
  if (updates.endDate !== undefined) payload.endDate = updates.endDate;
  if (updates.frequency !== undefined) payload.frequency = updates.frequency;
  if (updates.priority !== undefined) payload.priority = Number(updates.priority) || 1;
  if (updates.isActive !== undefined) payload.isActive = Boolean(updates.isActive);

  await docRef.update(payload);
  const updated = await docRef.get();
  return normalizePopup(updated);
}

/**
 * Delete a pop-up
 */
async function deletePopup(id) {
  if (!id) throw new Error('Popup ID is required');
  const db = getDb();
  const docRef = db.collection(POPUPS_COLLECTION).doc(id);
  const existing = await docRef.get();
  if (!existing.exists) {
    throw new Error('Popup not found');
  }
  await docRef.delete();
  return { success: true, id };
}

module.exports = {
  parsePopupTimestamp,
  normalizeTargetAudiences,
  isPopupEligibleForUser,
  getAllPopups,
  getActivePopups,
  getPopupById,
  createPopup,
  updatePopup,
  deletePopup,
};
