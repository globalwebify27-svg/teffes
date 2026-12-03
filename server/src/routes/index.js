/**
 * TeFFe Production API Routes (Cloud Firestore Backend)
 * 
 * Cutover Status: Live Production Routed to Google Cloud Firestore
 * Rollback Guard: MongoDB Mongoose models preserved in server/src/models/
 */

const { Router } = require('express');
const { protectStaging, requireStagingRole } = require('../middlewares/stagingAuth');

const auth = require('../controllers/staging/auth.staging.controller');
const catalog = require('../controllers/staging/catalog.staging.controller');
const orders = require('../controllers/staging/orders.staging.controller');
const operational = require('../controllers/staging/operational.staging.controller');
const orderCtrl = require('../controllers/order.controller');

const { getActiveStores, getStoreById } = require('../services/firestore/store.firestore.service');
const { getStoreInventory } = require('../services/firestore/inventory.firestore.service');
const { matchCartItemToInventory, getItemRequiredAmount } = require('../services/inventoryService');
const {
  createCategory,
  updateCategory,
  deleteCategory,
  createProduct,
  updateProduct,
  deleteProduct,
} = require('../controllers/product.controller');

const router = Router();

// Distance calculation between customer and store coordinates (in km)
const calculateDistanceKm = (lat1, lon1, lat2, lon2) => {
  if (lat1 === undefined || lon1 === undefined || lat2 === undefined || lon2 === undefined) return null;
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
};

// ─── Available Stores Filter (Firestore-backed) ─────────────────────────────
const getAvailableStoresHandler = async (req, res, next) => {
  try {
    const type = (req.body?.type || req.body?.fulfillmentType || req.query?.type || req.query?.fulfillmentType || 'delivery').toLowerCase();
    let items = req.body?.items;
    if (!items && req.query?.items) {
      try {
        items = typeof req.query.items === 'string' ? JSON.parse(req.query.items) : req.query.items;
      } catch (_) {
        items = [];
      }
    }
    items = Array.isArray(items) ? items : [];

    const parseCoord = (val, isLat = true) => {
      if (val === undefined || val === null || val === '') return null;
      const num = Number(val);
      if (!Number.isFinite(num) || num === 0) return null;
      return isLat ? (num >= -90 && num <= 90 ? num : null) : (num >= -180 && num <= 180 ? num : null);
    };

    let customerLat = parseCoord(req.body?.lat ?? req.body?.customerLat ?? req.body?.latitude ?? req.query?.lat ?? req.query?.customerLat ?? req.query?.latitude, true);
    let customerLng = parseCoord(req.body?.lng ?? req.body?.customerLng ?? req.body?.longitude ?? req.query?.lng ?? req.query?.customerLng ?? req.query?.longitude, false);
    const clientLocationPrecision = String(req.body?.locationPrecision || req.query?.locationPrecision || '').trim();
    const clientMarkedApproximate = req.body?.isApproximate === true || req.query?.isApproximate === 'true' || clientLocationPrecision === 'approximate' || clientLocationPrecision === 'pincode_cache';

    let locationPrecision = (customerLat !== null && customerLng !== null)
      ? (clientMarkedApproximate ? (clientLocationPrecision || 'approximate') : 'exact')
      : 'failed';
    let isApproximateLocation = (customerLat !== null && customerLng !== null) ? clientMarkedApproximate : true;
    let locationSource = (customerLat !== null && customerLng !== null) ? 'coordinates' : 'none';

    // Address text / Pincode geocoding
    const rawAddress = req.body?.shippingAddress || req.body?.address || req.query?.shippingAddress || req.query?.address || '';
    const addressHint = typeof rawAddress === 'string'
      ? rawAddress.trim()
      : (rawAddress && typeof rawAddress === 'object'
          ? `${rawAddress.line1 || ''} ${rawAddress.line2 || ''} ${rawAddress.city || ''} ${rawAddress.pincode || ''}`.trim()
          : '');
    const cityHint = (req.body?.city || req.body?.address?.city || req.query?.city || (rawAddress && typeof rawAddress === 'object' ? rawAddress.city : '') || '').toString().trim();
    const pincodeMatch = addressHint.match(/\b\d{6}\b/);
    const rawPincode = (req.body?.pincode || req.body?.address?.pincode || req.query?.pincode || (pincodeMatch ? pincodeMatch[0] : '')).toString().trim();
    const pincodeHint = rawPincode.replace(/\D/g, '');

    // Force geocoding if coords are missing OR if an explicit non-Ranchi pincode is selected (e.g. Pune 411038 vs Ranchi 834xxx)
    const isExplicitNonRanchiPincode = pincodeHint && pincodeHint.length === 6 && !pincodeHint.startsWith('834');
    const shouldGeocode = (customerLat === null || customerLng === null || isExplicitNonRanchiPincode) && (pincodeHint || addressHint);

    if (shouldGeocode) {
      try {
        const { geocodePincodeOrAddress } = require('../services/googleMapsService');
        const geo = await geocodePincodeOrAddress({ pincode: pincodeHint, address: addressHint, city: cityHint });
        if (geo && geo.latitude && geo.longitude) {
          customerLat = geo.latitude;
          customerLng = geo.longitude;
          locationPrecision = geo.precision || (geo.isApproximate ? 'approximate' : 'exact');
          isApproximateLocation = Boolean(geo.isApproximate);
          locationSource = geo.locationSource || geo.provider || 'geocode';
        } else {
          // Never leave mismatched Ranchi coordinates behind when an explicit non-Ranchi pincode failed geocoding
          if (isExplicitNonRanchiPincode) {
            customerLat = null;
            customerLng = null;
          }
          locationPrecision = 'failed';
          isApproximateLocation = true;
          locationSource = 'failed';
        }
      } catch (_) {
        if (isExplicitNonRanchiPincode) {
          customerLat = null;
          customerLng = null;
        }
        locationPrecision = 'failed';
        isApproximateLocation = true;
        locationSource = 'failed';
      }
    }

    const hasValidCoords = customerLat !== null && customerLng !== null && !isNaN(customerLat) && !isNaN(customerLng);
    const isExplicitNonRanchi = (pincodeHint && pincodeHint.length === 6 && !pincodeHint.startsWith('834')) || /(pune|mumbai|delhi|bangalore|bengaluru|kolkata|hyderabad|chennai|ahmedabad|patna|jaipur)/i.test(addressHint);

    const activeStores = await getActiveStores();
    const evaluatedStores = [];

    for (const store of activeStores) {
      if (type === 'pickup' && store.pickupEnabled === false) continue;
      if (type === 'delivery' && store.deliveryEnabled === false) continue;

      let storeLat = 23.3441;
      let storeLng = 85.3096;
      if (store.location && Array.isArray(store.location.coordinates) && store.location.coordinates.length >= 2) {
        storeLng = store.location.coordinates[0];
        storeLat = store.location.coordinates[1];
      }

      const calculatedDist = hasValidCoords ? calculateDistanceKm(customerLat, customerLng, storeLat, storeLng) : null;
      const maxDeliveryRadius = typeof store.deliveryRadiusKm === 'number' ? store.deliveryRadiusKm : 10;

      let distKm = calculatedDist;
      let isWithinRadius = false;
      let requiresLocationConfirmation = false;
      let storeLocationStatus = 'unverified';

      if (type === 'pickup') {
        isWithinRadius = true;
        storeLocationStatus = hasValidCoords ? (isApproximateLocation ? 'approximate' : 'verified') : 'pickup';
      } else if (type === 'delivery') {
        if (!hasValidCoords || calculatedDist === null) {
          // Fail-closed: never auto-approve delivery when coordinates are missing/un-geocodable
          distKm = null;
          isWithinRadius = false;
          requiresLocationConfirmation = true;
          storeLocationStatus = 'unverified';
        } else if (isApproximateLocation) {
          // Fail-closed: approximate pincode/locality coordinates cannot silently approve delivery
          distKm = calculatedDist;
          isWithinRadius = false;
          requiresLocationConfirmation = true;
          storeLocationStatus = 'approximate';
        } else {
          distKm = calculatedDist;
          isWithinRadius = calculatedDist <= maxDeliveryRadius;
          requiresLocationConfirmation = false;
          storeLocationStatus = 'verified';
        }
      }

      // Verify inventory in this specific store
      let isAvailable = true;
      const outOfStockItems = [];
      const outOfStockProductIds = [];
      const invList = await getStoreInventory(store.storeId);

      if (items.length > 0) {
        if (!invList || invList.length === 0) {
          isAvailable = false;
          outOfStockItems.push('Catalog unstocked at this location');
          items.forEach((it) => {
            if (it.id) outOfStockProductIds.push(it.id);
            if (it.productId) outOfStockProductIds.push(it.productId);
          });
        } else {
          for (const item of items) {
            // Check if item is a packaged pantry / cross-sell essential (spices, paste, marinades, eggs, etc.)
            const isEssentialOrAddon =
              item.id?.startsWith('cross-') ||
              item.category?.toLowerCase() === 'essentials' ||
              item.badge?.toLowerCase() === 'add-on' ||
              /paste|masala|powder|spice|sauce|rice|egg/i.test(item.name || '');

            if (isEssentialOrAddon) {
              // Packaged pantry add-ons are universally stocked across all fulfillment hubs
              continue;
            }

            const matchedInv = matchCartItemToInventory(item, invList);
            const reqAmount = matchedInv ? getItemRequiredAmount(item, matchedInv.unit) : (Number(item.quantity) || 1);
            if (!matchedInv) {
              // Item does not require raw cold-room butchery deduction
              continue;
            } else if (matchedInv.status === 'Out of Stock' || (matchedInv.stock !== undefined && matchedInv.stock < reqAmount)) {
              isAvailable = false;
              outOfStockItems.push(`${item.name} (Stock: ${matchedInv.stock || 0} ${matchedInv.unit || 'kg'})`);
              if (item.id) outOfStockProductIds.push(item.id);
              if (item.productId) outOfStockProductIds.push(item.productId);
            }
          }
        }
      }

      const isDeliverable = type === 'pickup' ? true : isWithinRadius;
      const isStoreFullyEligible = isAvailable && isDeliverable;

      const nowUtc = new Date();
      const istMs = nowUtc.getTime() + (5.5 * 60 * 60 * 1000);
      const todayIST = new Date(istMs).toISOString().slice(0, 10);
      const todaySchedule = store.specialSchedules?.[todayIST] || null;

      evaluatedStores.push({
        ...store,
        freeDeliveryThreshold: store.freeDeliveryThreshold ?? 399,
        standardDeliveryFee: store.standardDeliveryFee ?? 40,
        expressDeliveryFee: store.expressDeliveryFee ?? 50,
        expressDeliveryEnabled: store.expressDeliveryEnabled !== false,
        rainSurgeEnabled: store.rainSurgeEnabled === true,
        rainSurgeFee: store.rainSurgeFee ?? 15,
        freeGiftThreshold: store.freeGiftThreshold ?? 0,
        freeGiftName: store.freeGiftName || '',
        deliveryRadiusKm: maxDeliveryRadius,
        defaultRiderDailyTarget: store.defaultRiderDailyTarget ?? 16,
        distanceKm: distKm,
        distance: typeof distKm === 'number' ? `${distKm.toFixed(1)} km away` : null,
        isWithinRadius,
        isDeliverable,
        requiresLocationConfirmation,
        locationPrecision: !hasValidCoords ? 'failed' : locationPrecision,
        isApproximateLocation: !hasValidCoords ? true : isApproximateLocation,
        locationStatus: storeLocationStatus,
        isInventoryAvailable: isAvailable,
        isAvailable: isStoreFullyEligible,
        outOfStockItems,
        outOfStockProductIds,
        stockStatus: !isAvailable
          ? 'Out of Stock'
          : (type === 'delivery' && hasValidCoords && calculatedDist !== null && calculatedDist > maxDeliveryRadius
              ? 'Out of Delivery Range'
              : (type === 'delivery' && requiresLocationConfirmation
                  ? 'Location Confirmation Required'
                  : (hasValidCoords && !isWithinRadius ? 'Out of Delivery Range' : 'In Stock'))),
        todaySpecialSchedule: todaySchedule,
        specialSchedules: store.specialSchedules || {},
      });
    }

    evaluatedStores.sort((a, b) => {
      // 1. Fully eligible stores (in-stock AND within radius) come first
      if (a.isAvailable !== b.isAvailable) {
        return a.isAvailable ? -1 : 1;
      }
      // 2. Then stores that are at least deliverable (within radius) come next
      if (a.isDeliverable !== b.isDeliverable) {
        return a.isDeliverable ? -1 : 1;
      }
      // 3. Then sorted by nearest distance
      const distA = typeof a.distanceKm === 'number' ? a.distanceKm : 9999;
      const distB = typeof b.distanceKm === 'number' ? b.distanceKm : 9999;
      return distA - distB;
    });

    const eligibleStores = evaluatedStores.filter((s) => s.isAvailable);
    const suggestedStore = eligibleStores.length > 0 ? eligibleStores[0] : null;

    const nowUtc = new Date();
    const istMs = nowUtc.getTime() + (5.5 * 60 * 60 * 1000);
    const istDate = new Date(istMs);
    const serverTimeIST = {
      iso: nowUtc.toISOString(),
      todayIST: istDate.toISOString().slice(0, 10),
      hours: istDate.getUTCHours(),
      minutes: istDate.getUTCMinutes(),
      isNightAfter8PM: istDate.getUTCHours() >= 20 || (istDate.getUTCHours() === 19 && istDate.getUTCMinutes() >= 59),
      isEarlyMorningBefore8AM: istDate.getUTCHours() < 8,
    };

    const locationVerification = {
      status: !hasValidCoords ? 'unverified' : (isApproximateLocation ? 'approximate' : 'verified'),
      precision: !hasValidCoords ? 'failed' : locationPrecision,
      isApproximate: !hasValidCoords ? true : isApproximateLocation,
      requiresConfirmation: type === 'delivery' && (!hasValidCoords || isApproximateLocation),
      source: locationSource,
      message: !hasValidCoords
        ? 'Please confirm your exact delivery address or detect your GPS location to verify delivery eligibility.'
        : (isApproximateLocation
            ? 'Only an approximate pincode or area center was found. Please enter a complete street address or use GPS detection to confirm delivery.'
            : null),
    };

    return res.status(200).json({
      success: true,
      serverTimeIST,
      locationVerification,
      count: evaluatedStores.length,
      eligibleCount: eligibleStores.length,
      stores: evaluatedStores,
      eligibleStores,
      suggestedStore,
    });
  } catch (error) {
    next(error);
  }
};

// ─── Authentication & Profile ───────────────────────────────────────────────
router.use('/auth', require('./auth.routes'));
router.post('/auth/firebase-login', auth.firebaseLogin);
router.post('/auth/admin-login', auth.adminLogin);
router.get('/auth/me', protectStaging, auth.getMe);
router.put('/auth/me', protectStaging, auth.updateMe);
// ─── User Addresses (Mounted on /user/addresses, /auth/addresses, and /addresses) ──
const registerAddressRoutes = (prefix) => {
  router.get(prefix, protectStaging, auth.getUserAddresses);
  router.post(prefix, protectStaging, auth.createUserAddress);
  router.put(`${prefix}/:addressId`, protectStaging, auth.updateUserAddress);
  router.delete(`${prefix}/:addressId`, protectStaging, auth.deleteUserAddress);
};
registerAddressRoutes('/auth/addresses');
registerAddressRoutes('/user/addresses');
registerAddressRoutes('/addresses');

// ─── User Cart & Wishlist ───────────────────────────────────────────────────
router.use('/user', require('./user.routes'));
router.get('/user/cart', protectStaging, auth.getUserCart);
router.post('/user/cart', protectStaging, auth.setUserCart);
router.delete('/user/cart', protectStaging, auth.emptyUserCart);
router.get('/user/wishlist', protectStaging, auth.getUserWishlist);
router.post('/user/wishlist', protectStaging, auth.toggleUserWishlist);

// ─── Master Data, Categories, Products & SEO ────────────────────────────────
router.get('/categories', catalog.getCategories);
router.get('/categories/:slug', catalog.getCategory);
router.post('/categories', protectStaging, requireStagingRole('superadmin', 'admin'), createCategory);
router.put('/categories/:id', protectStaging, requireStagingRole('superadmin', 'admin'), updateCategory);
router.delete('/categories/:id', protectStaging, requireStagingRole('superadmin', 'admin'), deleteCategory);

router.get('/products', catalog.listProducts);
router.get('/products/:id', catalog.getProduct);
router.post('/products', protectStaging, requireStagingRole('superadmin', 'storeadmin', 'admin'), createProduct);
router.put('/products/:id', protectStaging, requireStagingRole('superadmin', 'storeadmin', 'admin'), updateProduct);
router.delete('/products/:id', protectStaging, requireStagingRole('superadmin', 'storeadmin', 'admin'), deleteProduct);

router.get('/banners', catalog.getBanners);
router.get('/seo', catalog.getSeoSettings);
router.get('/settings/seo', catalog.getSeoSettings);
router.get('/cross-sell', catalog.getCrossSell);

// ─── Stores & Inventory ─────────────────────────────────────────────────────
router.get('/stores/available', getAvailableStoresHandler);
router.post('/stores/available', getAvailableStoresHandler);
router.get('/stores', catalog.listStores);
router.get('/stores/:storeId', catalog.getStore);
router.get('/inventory/:storeId', catalog.getInventoryByStore);
router.get('/inventory/:storeId/:itemId', catalog.getInventoryByItem);

// Active Announcements & Emergency Notice Endpoint
router.get('/announcements/active', async (req, res, next) => {
  try {
    const stores = await getActiveStores();
    const store = stores.find((s) => s.emergencyNotice && s.emergencyNotice.trim());
    return res.status(200).json({
      success: true,
      notice: store?.emergencyNotice || '',
      storeName: store?.name || '',
      isOpen: store ? store.isOpen !== false : true,
      timings: store?.timings || '',
    });
  } catch (error) {
    next(error);
  }
});

// ─── Orders, Checkout, Wallet & Coupons ─────────────────────────────────────
router.post('/orders', protectStaging, orders.createOrder);
router.get('/orders/my-orders', protectStaging, orders.getMyOrders);
router.get('/orders/store/:storeId', protectStaging, requireStagingRole('storeadmin', 'superadmin', 'admin'), orders.getOrdersForStore);
router.get('/orders/:orderId', protectStaging, orders.getOrderById);
router.put('/orders/:orderId/status', protectStaging, requireStagingRole('storeadmin', 'superadmin', 'rider'), orders.updateStatus);
router.put('/orders/:orderId/assign-rider', protectStaging, requireStagingRole('storeadmin', 'superadmin'), orders.assignRider);
router.put('/orders/:orderId/cancel', protectStaging, orders.cancelOrder);
router.post('/orders/:orderId/return', protectStaging, orderCtrl.requestReturn);
router.post('/orders/:orderId/rate-rider', protectStaging, orderCtrl.rateRider);
router.post('/orders/verify-payment', protectStaging, orderCtrl.verifyPayment);

// Coupons
router.use('/coupons', require('./coupon.routes'));

// Wallet
router.get('/wallet', protectStaging, orders.getWallet);
router.post('/wallet/credit', protectStaging, orders.creditWallet);

// ─── Operational Modules ────────────────────────────────────────────────────
// Delivery Slots
router.get('/delivery-slots/:storeId', operational.getSlots);
router.post('/delivery-slots/book', protectStaging, operational.bookSlot);

// Returns
router.post('/returns', protectStaging, operational.createReturn);
router.get('/returns/store/:storeId', protectStaging, requireStagingRole('storeadmin', 'superadmin'), operational.getReturnsByStore);

// Reviews
router.post('/reviews', protectStaging, operational.postReview);
router.get('/reviews/product/:productId', operational.getReviewsForProduct);

// Rider SOS & Location
router.post('/sos', protectStaging, requireStagingRole('rider'), operational.triggerSos);
router.get('/sos/store/:storeId', protectStaging, requireStagingRole('storeadmin', 'superadmin'), operational.getSosByStore);
router.post('/rider/location', protectStaging, requireStagingRole('rider'), operational.updateRiderLocation);

// Remittances
router.post('/remittances', protectStaging, requireStagingRole('rider'), operational.createNewRemittance);
router.put('/remittances/:remittanceId/confirm', protectStaging, requireStagingRole('storeadmin', 'superadmin'), operational.confirmRemittance);

// Transfers
router.post('/transfers', protectStaging, requireStagingRole('storeadmin', 'superadmin'), operational.requestTransfer);
router.put('/transfers/:transferId/execute', protectStaging, requireStagingRole('superadmin'), operational.executeTransfer);

// Inventory Defreeze & Waste
router.post('/inventory/:storeId/:itemId/defreeze-transfer', protectStaging, requireStagingRole('storeadmin', 'superadmin'), operational.transferDefreeze);
router.post('/inventory/:storeId/:itemId/waste', protectStaging, requireStagingRole('storeadmin', 'superadmin'), operational.recordWaste);

// ─── Super Admin & Store Admin Portals ─────────────────────────────────────
router.use('/super-admin', require('./superAdmin.routes'));
router.use('/store-admin', require('./storeAdmin.routes'));
router.use('/rider', require('./rider.routes'));
router.use('/upload', require('./upload.routes'));
router.use('/location', require('./location.routes'));
router.use('/notifications', require('./notification.routes'));
router.use('/payment', require('./payment.routes'));
router.use('/wallet', require('./wallet.routes'));
router.use('/transfers', require('./transfer.routes'));
router.use('/popups', require('./popup.routes'));

// ─── Staging Namespace (Retained for Test Harness & Backward Compatibility) ───
router.use('/staging', require('./staging/staging.routes'));

module.exports = router;
