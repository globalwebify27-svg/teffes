const {
  getDb,
  getDoc,
  createDoc,
  updateDoc,
  deleteDoc,
  queryDocs,
  runTransaction,
} = require('../../lib/firestore');
const { getAuthInstance } = require('../../config/firebase');
const { geocodePincodeOrAddress } = require('../googleMapsService');

const COLLECTION = 'users';

const ALLOWED_ROLES = ['customer', 'rider', 'storeadmin', 'superadmin'];

/**
 * Clean phone number to 10-digit format for consistent queries.
 * E.g. "+919876543210" -> "9876543210"
 */
const normalizePhone = (rawPhone) => {
  if (!rawPhone || typeof rawPhone !== 'string') return '';
  let clean = rawPhone.replace(/\D/g, '');
  if (clean.length > 10 && clean.startsWith('91')) {
    clean = clean.substring(2);
  }
  return clean;
};

const normalizeAddressRecord = (a) => {
  if (!a || typeof a !== 'object') return a;
  const line1 = String(a.line1 || a.street || a.address || '').trim();
  const line2 = String(a.line2 || a.landmark || '').trim();
  const tag = String(a.tag || 'Home').trim() || 'Home';
  const city = String(a.city || '').trim();
  const pincode = String(a.pincode || '').trim();
  const idVal = a._id || a.id || '';
  return {
    ...a,
    _id: idVal,
    id: a.id || idVal,
    tag,
    line1,
    ...(line2 ? { line2 } : {}),
    city,
    pincode,
  };
};

const normalizeUserRecord = (user) => {
  if (!user || typeof user !== 'object') return user;
  if (!Array.isArray(user.addresses)) return user;
  return {
    ...user,
    addresses: user.addresses.map(normalizeAddressRecord),
  };
};

/**
 * Retrieve user by document ID.
 */
const getUserById = async (userId) => {
  if (!userId || typeof userId !== 'string') return null;
  return normalizeUserRecord(await getDoc(COLLECTION, userId.trim()));
};

/**
 * Retrieve user by Firebase UID.
 */
const getUserByFirebaseUid = async (firebaseUid) => {
  if (!firebaseUid || typeof firebaseUid !== 'string') return null;
  const cleanUid = firebaseUid.trim();
  const direct = await getDoc(COLLECTION, cleanUid);
  if (direct) return normalizeUserRecord(direct);
  const users = await queryDocs(COLLECTION, (ref) => ref.where('firebaseUid', '==', cleanUid).limit(1));
  return normalizeUserRecord(users[0] || null);
};

/**
 * Return both 10-digit and +91-prefixed phone formats for reliable cross-role matching.
 */
const getPhoneQueryVariants = (rawPhone) => {
  const clean10 = normalizePhone(rawPhone);
  if (!clean10) return [];
  const variants = [clean10];
  if (/^\d{10}$/.test(clean10)) {
    variants.push(`+91${clean10}`);
  }
  const rawClean = typeof rawPhone === 'string' ? rawPhone.replace(/[\s\-()]/g, '').trim() : '';
  if (rawClean && !variants.includes(rawClean)) {
    variants.push(rawClean);
  }
  return variants;
};

/**
 * Retrieve all user accounts matching an email address (supports multi-role accounts).
 */
const getUsersByEmail = async (email) => {
  if (!email || typeof email !== 'string') return [];
  const clean = email.trim().toLowerCase();
  if (!clean) return [];
  const users = await queryDocs(COLLECTION, (ref) => ref.where('email', '==', clean));
  return (users || []).map(normalizeUserRecord);
};

/**
 * Retrieve user by email address (optionally filtered to specific role(s)).
 */
const getUserByEmail = async (email, { roles = null } = {}) => {
  const users = await getUsersByEmail(email);
  if (!roles || roles.length === 0) {
    return users[0] || null;
  }
  const allowed = new Set(roles.map((r) => String(r).toLowerCase()));
  return users.find((u) => allowed.has(String(u?.role || '').toLowerCase())) || null;
};

/**
 * Retrieve all user accounts matching a phone number (handles 10-digit & +91 variants).
 */
const getUsersByPhone = async (phone) => {
  const variants = getPhoneQueryVariants(phone);
  if (variants.length === 0) return [];
  const results = await Promise.all(
    variants.map((v) => queryDocs(COLLECTION, (ref) => ref.where('phone', '==', v)))
  );
  const byId = new Map();
  for (const list of results) {
    for (const u of list || []) {
      const uid = u.id || u._id;
      if (uid && !byId.has(uid)) {
        byId.set(uid, normalizeUserRecord(u));
      }
    }
  }
  return Array.from(byId.values());
};

/**
 * Retrieve user by phone number (optionally filtered to specific role(s)).
 */
const getUserByPhone = async (phone, { roles = null } = {}) => {
  const users = await getUsersByPhone(phone);
  if (!roles || roles.length === 0) {
    return users[0] || null;
  }
  const allowed = new Set(roles.map((r) => String(r).toLowerCase()));
  return users.find((u) => allowed.has(String(u?.role || '').toLowerCase())) || null;
};

/**
 * Atomically authenticate or register a customer via Firebase UID & Phone.
 *
 * Security & Integrity Guarantees:
 * - Runs in a Firestore transaction to prevent duplicate profiles during concurrent logins.
 * - Always enforces role 'customer' (prevents self-assignment of privileged roles).
 * - Locks financial fields (walletBalance begins at 0 and cannot be manipulated here).
 * - Preserves existing addresses, cart, and wishlist across logins.
 */
const findOrCreateFirebaseCustomer = async ({
  firebaseUid,
  phone,
  name = 'Valued Customer',
  email = '',
}) => {
  if (!firebaseUid || typeof firebaseUid !== 'string' || !firebaseUid.trim()) {
    throw new Error('Valid firebaseUid is required');
  }

  const cleanUid = firebaseUid.trim();
  const cleanPhone = normalizePhone(phone);
  const now = new Date().toISOString();
  const db = getDb();

  return runTransaction(async (transaction) => {
    const userRef = db.collection(COLLECTION).doc(cleanUid);
    const userSnap = await transaction.get(userRef);

    if (userSnap.exists) {
      const existingData = userSnap.data();
      const existingRole = String(existingData.role || 'customer').toLowerCase();

      if (existingRole === 'customer') {
        if (existingData.isActive === false) {
          throw new Error('Account is deactivated. Contact customer support.');
        }

        // Update last login timestamp and optional name/email if not previously set
        const updates = {
          lastLoginAt: now,
          updatedAt: now,
        };
        if (name && (!existingData.name || existingData.name === 'Valued Customer')) {
          updates.name = name.trim();
        }
        if (email && !existingData.email) {
          updates.email = email.trim().toLowerCase();
        }

        transaction.update(userRef, updates);

        return normalizeUserRecord({
          _id: cleanUid,
          id: cleanUid,
          ...existingData,
          ...updates,
          isNewUser: false,
        });
      }
      // If doc ID somehow belongs to a non-customer staff role, fall through to phone/customer lookup
    }

    // Check if a customer record already exists under phone number (strictly role === 'customer')
    let existingByPhoneDoc = null;
    if (cleanPhone) {
      const variants = getPhoneQueryVariants(cleanPhone);
      for (const variant of variants) {
        const phoneQuery = await db.collection(COLLECTION).where('phone', '==', variant).get();
        const match = phoneQuery.docs.find((d) => String(d.data()?.role || '').toLowerCase() === 'customer');
        if (match) {
          existingByPhoneDoc = match;
          break;
        }
      }
    }

    if (existingByPhoneDoc) {
      const existingData = existingByPhoneDoc.data();
      if (existingData.isActive === false) {
        throw new Error('Account is deactivated. Contact customer support.');
      }

      // Link firebaseUid to existing customer record
      const updates = {
        firebaseUid: cleanUid,
        isVerified: true,
        lastLoginAt: now,
        updatedAt: now,
      };
      transaction.update(existingByPhoneDoc.ref, updates);

      return normalizeUserRecord({
        _id: existingByPhoneDoc.id,
        id: existingByPhoneDoc.id,
        ...existingData,
        ...updates,
        isNewUser: false,
      });
    }

    // Check if an existing customer doc is linked by firebaseUid under a separate customer ID
    const fbCustomerQuery = await db.collection(COLLECTION).where('firebaseUid', '==', cleanUid).get();
    const existingFbCust = fbCustomerQuery.docs.find((d) => String(d.data()?.role || '').toLowerCase() === 'customer');
    if (existingFbCust) {
      const existingData = existingFbCust.data();
      if (existingData.isActive === false) {
        throw new Error('Account is deactivated. Contact customer support.');
      }
      const updates = { lastLoginAt: now, updatedAt: now };
      transaction.update(existingFbCust.ref, updates);
      return normalizeUserRecord({
        _id: existingFbCust.id,
        id: existingFbCust.id,
        ...existingData,
        ...updates,
        isNewUser: false,
      });
    }

    // Create fresh customer document (use cust_ prefix if cleanUid doc ID is occupied by a staff role)
    const targetCustDocRef = userSnap.exists
      ? db.collection(COLLECTION).doc(`cust_${cleanUid}`)
      : userRef;

    const newCustomer = {
      firebaseUid: cleanUid,
      phone: cleanPhone,
      name: (name || 'Valued Customer').trim(),
      email: (email || '').trim().toLowerCase(),
      role: 'customer', // strictly forced to customer
      isActive: true,
      isVerified: true,
      walletBalance: 0.0,
      totalSpent: 0.0,
      loyaltyTier: 'Bronze',
      addresses: [],
      cart: [],
      wishlist: [],
      lastLoginAt: now,
      createdAt: now,
      updatedAt: now,
    };

    transaction.set(targetCustDocRef, newCustomer);

    return {
      _id: targetCustDocRef.id,
      id: targetCustDocRef.id,
      ...newCustomer,
      isNewUser: true,
    };
  });
};

/**
 * Create a privileged staff account (Rider, Store Admin, Super Admin).
 * Strictly requires authorized caller role checks before execution.
 */
const createPrivilegedUser = async (data = {}, actor = null) => {
  if (!actor || actor.role !== 'superadmin') {
    throw new Error('Unauthorized: Only Super Admins can provision privileged accounts');
  }

  const role = (data.role || '').trim().toLowerCase();
  if (!['rider', 'storeadmin', 'superadmin'].includes(role)) {
    throw new Error(`Invalid privileged role: ${role}`);
  }

  const userId = (data.id || data.userId || `staff_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`).trim();
  const cleanPhone = normalizePhone(data.phone);

  const existing = await getDoc(COLLECTION, userId);
  if (existing) {
    throw new Error(`User with ID "${userId}" already exists`);
  }

  const now = new Date().toISOString();
  const payload = {
    name: (data.name || '').trim(),
    email: (data.email || '').trim().toLowerCase(),
    phone: cleanPhone,
    role,
    isActive: true,
    isVerified: true,
    storeId: data.storeId ? String(data.storeId).trim() : null,
    storeName: data.storeName ? String(data.storeName).trim() : null,
    vehicleNumber: (data.vehicleNumber || 'JH-01-BK-4920').trim(),
    vehicleType: (data.vehicleType || 'Bike').trim(),
    riderRating: Number(data.riderRating) || 5.0,
    riderRatingCount: Number(data.riderRatingCount) || 0,
    riderStatus: ['Available', 'On Delivery', 'Offline'].includes(data.riderStatus)
      ? data.riderStatus
      : 'Available',
    dailyTarget: Number(data.dailyTarget) || 16,
    cashInHand: 0.0,
    walletBalance: 0.0,
    totalSpent: 0.0,
    loyaltyTier: 'Bronze',
    addresses: [],
    cart: [],
    wishlist: [],
    createdAt: now,
    updatedAt: now,
  };

  return createDoc(COLLECTION, userId, payload, { overwrite: false });
};

/**
 * Safely update user profile properties.
 *
 * Security:
 * - Completely filters out and ignores sensitive fields (role, walletBalance, isVerified, etc.).
 * - Verifies caller owns the profile or is superadmin.
 */
const updateUserProfile = async (userId, updates = {}, requestingUser = null) => {
  if (!userId || typeof userId !== 'string') {
    throw new Error('userId is required');
  }

  const cleanUserId = userId.trim();
  const existing = await getDoc(COLLECTION, cleanUserId);
  if (!existing) {
    throw new Error(`User "${cleanUserId}" not found`);
  }

  if (requestingUser) {
    const isOwner = requestingUser.id === cleanUserId || requestingUser._id === cleanUserId;
    const isSuperAdmin = requestingUser.role === 'superadmin';
    if (!isOwner && !isSuperAdmin) {
      throw new Error('Forbidden: You cannot modify another user profile');
    }
  }

  // Security: only allow safe profile fields to be updated
  const safePayload = {};
  if (updates.name !== undefined) safePayload.name = String(updates.name).trim();
  if (updates.email !== undefined) safePayload.email = String(updates.email).trim().toLowerCase();
  if (updates.avatar !== undefined) safePayload.avatar = String(updates.avatar).trim();

  // Rider-specific safe operational fields
  if (existing.role === 'rider') {
    if (updates.riderStatus && ['Available', 'On Delivery', 'Offline'].includes(updates.riderStatus)) {
      safePayload.riderStatus = updates.riderStatus;
    }
    if (updates.vehicleNumber !== undefined) safePayload.vehicleNumber = String(updates.vehicleNumber).trim();
  }

  return updateDoc(COLLECTION, cleanUserId, safePayload);
};

// ==========================================
// Address Management (Customer)
// ==========================================

const getAddresses = async (userId) => {
  const user = await getUserById(userId);
  const addresses = Array.isArray(user?.addresses) ? user.addresses : [];
  return addresses.map(normalizeAddressRecord);
};

const toValidCoord = (val) => {
  if (val === undefined || val === null || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) && num !== 0 ? num : null;
};

/**
 * Resolves lat/lng coordinates for an address: prefers explicit coordinates,
 * keeps existing ones when address text hasn't changed, and geocodes full
 * street/locality + pincode on create or address edit.
 */
const resolveAddressCoordinates = async (addressData = {}, existingAddress = null) => {
  const explicitLat = toValidCoord(addressData.lat ?? addressData.latitude);
  const explicitLng = toValidCoord(addressData.lng ?? addressData.longitude);
  if (explicitLat !== null && explicitLng !== null && explicitLat >= -90 && explicitLat <= 90 && explicitLng >= -180 && explicitLng <= 180) {
    const explicitApprox = addressData.isApproximate === true || addressData.locationPrecision === 'approximate' || addressData.locationPrecision === 'pincode_cache';
    return {
      lat: explicitLat,
      lng: explicitLng,
      latitude: explicitLat,
      longitude: explicitLng,
      geocodedCity: null,
      locationPrecision: addressData.locationPrecision || (explicitApprox ? 'approximate' : 'exact'),
      isApproximate: explicitApprox,
    };
  }

  const prevLat = existingAddress ? toValidCoord(existingAddress.lat ?? existingAddress.latitude) : null;
  const prevLng = existingAddress ? toValidCoord(existingAddress.lng ?? existingAddress.longitude) : null;

  const norm = (v) => String(v || '').trim().toLowerCase();
  const addressTextChanged = existingAddress
    ? (
        (addressData.line1 !== undefined && norm(addressData.line1) !== norm(existingAddress.line1)) ||
        (addressData.line2 !== undefined && norm(addressData.line2) !== norm(existingAddress.line2)) ||
        (addressData.city !== undefined && norm(addressData.city) !== norm(existingAddress.city)) ||
        (addressData.pincode !== undefined && norm(addressData.pincode) !== norm(existingAddress.pincode))
      )
    : true;

  if (!addressTextChanged && prevLat !== null && prevLng !== null) {
    const prevApprox = existingAddress?.isApproximate === true || existingAddress?.locationPrecision === 'approximate' || existingAddress?.locationPrecision === 'pincode_cache';
    return {
      lat: prevLat,
      lng: prevLng,
      latitude: prevLat,
      longitude: prevLng,
      geocodedCity: null,
      locationPrecision: existingAddress?.locationPrecision || (prevApprox ? 'approximate' : 'exact'),
      isApproximate: prevApprox,
    };
  }

  const effectiveLine1 = (addressData.line1 !== undefined ? addressData.line1 : (addressData.street !== undefined ? addressData.street : (existingAddress?.line1 || existingAddress?.street))) || '';
  const effectiveLine2 = (addressData.line2 !== undefined ? addressData.line2 : (addressData.landmark !== undefined ? addressData.landmark : (existingAddress?.line2 || existingAddress?.landmark))) || '';
  const effectiveCity = (addressData.city !== undefined ? addressData.city : existingAddress?.city) || '';
  const effectivePincode = (addressData.pincode !== undefined ? addressData.pincode : existingAddress?.pincode) || '';
  const streetText = [effectiveLine1, effectiveLine2].map((s) => String(s || '').trim()).filter(Boolean).join(', ');

  if (effectivePincode || streetText) {
    try {
      const geo = await geocodePincodeOrAddress({
        pincode: effectivePincode,
        address: streetText,
        city: effectiveCity,
      });
      if (geo && geo.latitude && geo.longitude) {
        const precision = geo.precision || (geo.isApproximate ? 'approximate' : 'exact');
        const isApproximate = Boolean(geo.isApproximate);
        return {
          lat: geo.latitude,
          lng: geo.longitude,
          latitude: geo.latitude,
          longitude: geo.longitude,
          geocodedCity: geo.city || null,
          locationPrecision: precision,
          isApproximate,
        };
      }
    } catch (_) {}
  }

  return {
    lat: null,
    lng: null,
    latitude: null,
    longitude: null,
    geocodedCity: null,
    locationPrecision: 'failed',
    isApproximate: true,
  };
};

const addAddress = async (userId, addressData = {}) => {
  const user = await getUserById(userId);
  if (!user) throw new Error(`User "${userId}" not found`);

  const addresses = Array.isArray(user.addresses) ? [...user.addresses] : [];
  const addressId = `addr_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
  const isDefault = Boolean(addressData.isDefault) || addresses.length === 0;

  if (isDefault) {
    addresses.forEach((a) => (a.isDefault = false));
  }

  let city = (addressData.city || 'Ranchi').trim();
  const coords = await resolveAddressCoordinates(addressData);
  if (coords.geocodedCity && (!addressData.city || addressData.city.toLowerCase() === 'ranchi')) {
    city = coords.geocodedCity;
  }

  const newAddress = {
    _id: addressId,
    id: addressId,
    tag: (addressData.tag || 'Home').trim(),
    line1: (addressData.line1 || '').trim(),
    line2: (addressData.line2 || '').trim(),
    city,
    pincode: (addressData.pincode || '').trim(),
    landmark: (addressData.landmark || '').trim(),
    lat: coords.lat,
    lng: coords.lng,
    latitude: coords.latitude,
    longitude: coords.longitude,
    locationPrecision: coords.locationPrecision,
    isApproximate: coords.isApproximate,
    isDefault,
  };

  addresses.push(newAddress);
  await updateDoc(COLLECTION, userId, { addresses });
  return addresses.map((a) => ({ ...a, _id: a._id || a.id, id: a.id || a._id }));
};

const updateAddress = async (userId, addressId, addressData = {}) => {
  const user = await getUserById(userId);
  if (!user) throw new Error(`User "${userId}" not found`);

  const addresses = Array.isArray(user.addresses) ? [...user.addresses] : [];
  const targetIndex = addresses.findIndex((a) => (a.id === addressId || a._id === addressId));
  if (targetIndex === -1) {
    throw new Error(`Address "${addressId}" not found`);
  }

  if (addressData.isDefault) {
    addresses.forEach((a) => (a.isDefault = false));
  }

  let city = addressData.city || addresses[targetIndex].city || 'Ranchi';
  const coords = await resolveAddressCoordinates(addressData, addresses[targetIndex]);
  if (coords.geocodedCity && (!addressData.city || addressData.city.toLowerCase() === 'ranchi')) {
    city = coords.geocodedCity;
  }

  addresses[targetIndex] = {
    ...addresses[targetIndex],
    ...addressData,
    city,
    lat: coords.lat,
    lng: coords.lng,
    latitude: coords.latitude,
    longitude: coords.longitude,
    locationPrecision: coords.locationPrecision,
    isApproximate: coords.isApproximate,
    _id: addresses[targetIndex]._id || addresses[targetIndex].id || addressId,
    id: addresses[targetIndex].id || addresses[targetIndex]._id || addressId,
  };

  await updateDoc(COLLECTION, userId, { addresses });
  return addresses.map((a) => ({ ...a, _id: a._id || a.id, id: a.id || a._id }));
};

const deleteAddress = async (userId, addressId) => {
  const user = await getUserById(userId);
  if (!user) throw new Error(`User "${userId}" not found`);

  let addresses = Array.isArray(user.addresses) ? [...user.addresses] : [];
  const wasDefault = addresses.find((a) => a.id === addressId)?.isDefault;
  addresses = addresses.filter((a) => a.id !== addressId);

  // If default was removed, promote first remaining address
  if (wasDefault && addresses.length > 0) {
    addresses[0].isDefault = true;
  }

  await updateDoc(COLLECTION, userId, { addresses });
  return addresses;
};

// ==========================================
// Cart & Wishlist Management (Customer)
// ==========================================

const getCart = async (userId) => {
  const user = await getUserById(userId);
  return user?.cart || [];
};

const updateCart = async (userId, cartItems = []) => {
  const user = await getUserById(userId);
  if (!user) throw new Error(`User "${userId}" not found`);

  const formattedCart = Array.isArray(cartItems)
    ? cartItems.map((item) => ({
        product: typeof item.product === 'string' ? { id: item.product } : item.product || {},
        quantity: Math.max(1, Number(item.quantity) || 1),
        selectedWeight: (item.selectedWeight || '500g').trim(),
      }))
    : [];

  await updateDoc(COLLECTION, userId, { cart: formattedCart });
  return formattedCart;
};

const clearCart = async (userId) => {
  const user = await getUserById(userId);
  if (!user) throw new Error(`User "${userId}" not found`);
  await updateDoc(COLLECTION, userId, { cart: [] });
  return [];
};

const getWishlist = async (userId) => {
  const user = await getUserById(userId);
  return user?.wishlist || [];
};

const toggleWishlist = async (userId, productId) => {
  if (!productId || typeof productId !== 'string') {
    throw new Error('Valid productId is required');
  }

  const user = await getUserById(userId);
  if (!user) throw new Error(`User "${userId}" not found`);

  const wishlist = Array.isArray(user.wishlist) ? [...user.wishlist] : [];
  const cleanProductId = productId.trim();
  const idx = wishlist.indexOf(cleanProductId);

  let isInWishlist = false;
  if (idx > -1) {
    wishlist.splice(idx, 1);
  } else {
    wishlist.push(cleanProductId);
    isInWishlist = true;
  }

  await updateDoc(COLLECTION, userId, { wishlist });
  return { isInWishlist, wishlist };
};

// ==========================================
// Authorization Helpers
// ==========================================

/**
 * Server-side role authorization checker.
 */
const checkUserAuthorization = (user, allowedRoles = []) => {
  if (!user) {
    return { authorized: false, reason: 'Unauthenticated' };
  }
  if (!user.isActive) {
    return { authorized: false, reason: 'Account is deactivated' };
  }
  if (!allowedRoles.includes(user.role)) {
    return { authorized: false, reason: `Role '${user.role}' is not authorized` };
  }
  return { authorized: true };
};

/**
 * Safely delete a user document (strictly for test cleanup).
 */
const deleteUser = async (userId) => {
  if (!userId || typeof userId !== 'string') return false;
  await deleteDoc(COLLECTION, userId.trim());
  return true;
};

module.exports = {
  COLLECTION,
  ALLOWED_ROLES,
  normalizePhone,
  getPhoneQueryVariants,
  getUserById,
  getUserByFirebaseUid,
  getUsersByEmail,
  getUserByEmail,
  getUsersByPhone,
  getUserByPhone,
  findOrCreateFirebaseCustomer,
  createPrivilegedUser,
  updateUserProfile,
  getAddresses,
  resolveAddressCoordinates,
  addAddress,
  updateAddress,
  deleteAddress,
  getCart,
  updateCart,
  clearCart,
  getWishlist,
  toggleWishlist,
  checkUserAuthorization,
  deleteUser,
};
