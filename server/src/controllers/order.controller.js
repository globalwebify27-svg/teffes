const {
  createDoc,
  getDoc,
  updateDoc,
  queryDocs,
  getDb,
} = require('../lib/firestore');
const {
  getUserById,
  updateUser,
} = require('../services/firestore/user.firestore.service');
const {
  getCouponByCode,
  isCouponExpired,
  isCouponFuture,
  countActiveCouponReservations,
  updateCouponReservationStatus,
} = require('../services/firestore/coupon.firestore.service');
const { validateCouponEligibility, calculateDiscount } = require('../utils/couponCalculator');
const {
  getStoreInventory,
  calculateInventoryStatus,
  normalizeItemName,
  matchCartItemToInventory,
  getItemRequiredAmount,
} = require('../services/firestore/inventory.firestore.service');
const {
  getUserOrders: getUserOrdersFS,
  getOrderById: getOrderByIdFS,
} = require('../services/firestore/order.firestore.service');
const {
  requestReturn: requestReturnFS,
} = require('../services/firestore/return.firestore.service');
const notificationService = require('../services/notificationService');
const whatsappService = require('../services/whatsappService');
const analyticsService = require('../services/analyticsService');
const { emitOrderCreated, emitOrderStatusUpdate, emitReturnCreated } = require('../socket');
const {
  calculateTargetDeliveryTime,
  getEtaDetails,
  isAfter8PM,
  getISTDateComponents,
  calculateNextDay9AM,
  getTodayISTDateString,
  isPastSpecialCloseTime,
  isBeforeSpecialOpenTime,
  formatShortISTDate,
  formatTime12Hour,
  shiftYmd,
} = require('../utils/etaCalculator');
const { getPaymentSettings } = require('../services/firestore/siteSettings.firestore.service');
const { getRoadDistanceAndDuration } = require('../services/googleMapsService');

const generateOrderId = () => {
  return 'TEF-' + Date.now().toString().slice(-6) + Math.floor(Math.random() * 1000).toString().padStart(3, '0');
};

const calculateDistanceKm = (lat1, lon1, lat2, lon2) => {
  if (lat1 === undefined || lon1 === undefined || lat2 === undefined || lon2 === undefined || lat1 === null || lon1 === null || lat2 === null || lon2 === null) return null;
  const R = 6371;
  const dLat = ((Number(lat2) - Number(lat1)) * Math.PI) / 180;
  const dLon = ((Number(lon2) - Number(lon1)) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((Number(lat1) * Math.PI) / 180) *
      Math.cos((Number(lat2) * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
};

/**
 * POST /api/orders
 * Create a new order (Pure Firestore Implementation)
 */
const createOrder = async (req, res, next) => {
  try {
    const {
      items,
      amount,
      totalAmount,
      storeId,
      storeName,
      deliverySlot,
      paymentMethod,
      paymentStatus,
      razorpayOrderId,
      razorpayPaymentId,
      addressId,
      pickupMode,
      fulfillmentType,
      shippingAddress,
    } = req.body;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'Order items cannot be empty' });
    }

    // Enforce minimum cart order amount of ₹200 for customer orders
    const initialItemsSubtotal = items.reduce(
      (sum, item) => sum + (Number(item.price || 0) * Number(item.quantity || 1)),
      0
    );
    const orderTotal = Number(amount ?? totalAmount ?? initialItemsSubtotal);
    if (initialItemsSubtotal < 200 && orderTotal < 200) {
      return res.status(400).json({
        success: false,
        message: 'Minimum order amount is ₹200. Please add more items to your cart to proceed.',
      });
    }

    // Re-verify that none of the items in the cart are marked Out of Stock in Firestore
    for (const item of items) {
      const pId = String(item.productId || item.id || '').trim();
      if (pId) {
        const prodDoc = await getDoc('products', pId);
        if (prodDoc && prodDoc.inStock === false) {
          return res.status(400).json({
            success: false,
            message: `"${prodDoc.name || item.name || 'This item'}" is currently out of stock. Please remove it from your cart before placing the order.`,
            outOfStockProductId: pId,
          });
        }
      }
    }

    const userId = req.user?.id || req.user?._id;
    if (!userId) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }

    const isOnline = paymentMethod?.toLowerCase().includes('online') || paymentMethod?.toLowerCase().includes('payu') || paymentMethod?.toLowerCase().includes('razorpay');
    const isWallet = paymentMethod === 'wallet' || paymentMethod === 'Wallet' || paymentMethod === 'Teffes Cash' || req.body.paymentMethod === 'wallet';
    const isCod = !isOnline && !isWallet;

    // Enforce store payment settings
    const paymentSettings = await getPaymentSettings();
    if (isCod && paymentSettings.codEnabled === false) {
      return res.status(400).json({
        success: false,
        message: 'Cash on Delivery (COD) is currently disabled by store administration. Please choose another payment method.',
      });
    }
    if (isWallet && paymentSettings.walletEnabled === false) {
      return res.status(400).json({
        success: false,
        message: 'Wallet payment is currently disabled by store administration. Please choose another payment method.',
      });
    }
    if (isOnline && paymentSettings.onlineEnabled === false) {
      return res.status(400).json({
        success: false,
        message: 'Online payment is currently disabled by store administration. Please choose another payment method.',
      });
    }

    let user = await getUserById(String(userId));
    if (!user) {
      user = {
        id: String(userId),
        _id: String(userId),
        name: req.user?.name || 'Valued Customer',
        phone: req.user?.phone || '9999999999',
        email: req.user?.email || '',
        role: req.user?.role || 'customer',
        walletBalance: 0,
        isActive: true,
        createdAt: new Date().toISOString(),
      };
      await createDoc('users', String(userId), user).catch(() => {});
    }

    // Resolve Doranda store aliases (S002 or S004) to canonical S004
    const rawStoreId = String(storeId || 'S001').trim();
    const resolvedStoreId = (rawStoreId === 'S002' || rawStoreId === 'S004') ? 'S004' : rawStoreId;

    // Guard: strictly block order creation if store is missing, paused, or offline
    const storeDoc = await getDoc('stores', resolvedStoreId);
    if (!storeDoc || storeDoc.isOpen === false || storeDoc.status === 'Inactive') {
      return res.status(400).json({
        success: false,
        message: storeDoc?.emergencyNotice || 'Our store is currently paused and not accepting new orders. Please check back shortly.',
      });
    }

    const resolvedStoreName =
      String(storeDoc.name || '').trim() ||
      storeName ||
      (resolvedStoreId === 'S004' ? "TeFFe's — Doranda Hub" : "TeFFe's Store");

    // Check special schedule for today (closed holidays allow prebooking for next open morning at 9:00 AM)
    const nowUtc = new Date();
    const todayIST = getTodayISTDateString(nowUtc);
    const allSchedules = storeDoc?.specialSchedules || null;
    const todaySchedule = allSchedules?.[todayIST] || null;

    // Calculate authoritative items subtotal directly from items
    const itemsSubtotal = items.reduce(
      (sum, item) => sum + (Number(item.price) || 0) * (Number(item.quantity) || 1),
      0
    );

    // Determine whether order is Store Pickup or Home Delivery
    const isPickup = Boolean(
      pickupMode === true ||
      fulfillmentType === 'pickup' ||
      (typeof deliverySlot === 'string' && deliverySlot.toLowerCase().includes('pickup')) ||
      (typeof shippingAddress === 'string' && shippingAddress.toLowerCase().includes('store pickup'))
    );

    const resolvedFulfillmentType = isPickup ? 'pickup' : 'delivery';

    const parseOrderCoord = (val, isLat = true) => {
      if (val === undefined || val === null || val === '') return null;
      const num = Number(val);
      if (!Number.isFinite(num) || num === 0) return null;
      return isLat ? (num >= -90 && num <= 90 ? num : null) : (num >= -180 && num <= 180 ? num : null);
    };

    let custLat = null;
    let custLng = null;
    let locationPrecision = 'failed';
    let isApproximateLocation = true;
    let authoritativeSavedAddress = null;

    let storeLat = 23.371071;
    let storeLng = 85.3124648;
    if (storeDoc?.location && Array.isArray(storeDoc.location.coordinates) && storeDoc.location.coordinates.length >= 2) {
      storeLng = storeDoc.location.coordinates[0];
      storeLat = storeDoc.location.coordinates[1];
    } else if (storeDoc?.lat && storeDoc?.lng) {
      storeLat = Number(storeDoc.lat);
      storeLng = Number(storeDoc.lng);
    } else if (resolvedStoreId === 'S004') {
      storeLat = 23.332;
      storeLng = 85.321;
    }

    // ─── Delivery Radius Restriction & Ownership Check (Fail-Closed Geolocation) ───
    if (!isPickup) {
      const maxRadius = typeof storeDoc?.deliveryRadiusKm === 'number' ? storeDoc.deliveryRadiusKm : 10;
      const isGuestCustomer = Boolean(
        req.user?.isGuest ||
        user?.isGuest ||
        String(userId).toLowerCase().includes('guest')
      );
      const rawAddressId = addressId !== undefined && addressId !== null ? String(addressId).trim() : '';
      const normalizedAddressId = rawAddressId && rawAddressId !== 'loc-selected' ? rawAddressId : '';

      if (normalizedAddressId) {
        if (isGuestCustomer) {
          return res.status(403).json({
            success: false,
            code: 'ADDRESS_OWNERSHIP_INVALID',
            message: 'Guest checkout cannot reference a saved account address.',
          });
        }

        const userAddresses = Array.isArray(user.addresses) ? user.addresses : [];
        const matchedAddrIdx = userAddresses.findIndex(
          (a) => String(a._id || a.id) === normalizedAddressId
        );
        if (matchedAddrIdx === -1) {
          return res.status(403).json({
            success: false,
            code: 'ADDRESS_OWNERSHIP_INVALID',
            message: 'Selected delivery address does not belong to your account or could not be found.',
          });
        }

        authoritativeSavedAddress = userAddresses[matchedAddrIdx];
        const savedLat = parseOrderCoord(authoritativeSavedAddress.lat ?? authoritativeSavedAddress.latitude, true);
        const savedLng = parseOrderCoord(authoritativeSavedAddress.lng ?? authoritativeSavedAddress.longitude, false);
        const savedPrecision = authoritativeSavedAddress.locationPrecision ||
          (authoritativeSavedAddress.isApproximate === true ? 'approximate' : (savedLat !== null && savedLng !== null ? 'exact' : null));
        const savedIsApprox = authoritativeSavedAddress.isApproximate === true ||
          savedPrecision === 'approximate' ||
          savedPrecision === 'pincode_cache';

        if (savedLat !== null && savedLng !== null && !savedIsApprox) {
          // Use persisted saved-address coordinates authoritatively; do not trust spoofed client coords
          custLat = savedLat;
          custLng = savedLng;
          locationPrecision = savedPrecision || 'exact';
          isApproximateLocation = false;
        } else {
          // Server-side resolve from the saved address record itself (supporting legacy street/address fields)
          const savedStreet = [
            authoritativeSavedAddress.line1 || authoritativeSavedAddress.street || authoritativeSavedAddress.address,
            authoritativeSavedAddress.line2 || authoritativeSavedAddress.landmark,
          ]
            .map((s) => String(s || '').trim())
            .filter(Boolean)
            .join(', ');
          const savedPin = String(authoritativeSavedAddress.pincode || '').replace(/\D/g, '').trim();
          const savedCity = String(authoritativeSavedAddress.city || '').trim();
          if (savedPin || savedStreet) {
            try {
              const { geocodePincodeOrAddress } = require('../services/googleMapsService');
              const geo = await geocodePincodeOrAddress({
                pincode: savedPin,
                address: savedStreet,
                city: savedCity,
              });
              if (geo && geo.latitude && geo.longitude) {
                custLat = parseOrderCoord(geo.latitude, true);
                custLng = parseOrderCoord(geo.longitude, false);
                locationPrecision = geo.precision || (geo.isApproximate ? 'approximate' : 'exact');
                isApproximateLocation = Boolean(geo.isApproximate);

                if (custLat !== null && custLng !== null && !isApproximateLocation && (savedLat === null || savedLng === null || savedIsApprox)) {
                  const updatedAddresses = [...userAddresses];
                  updatedAddresses[matchedAddrIdx] = {
                    ...authoritativeSavedAddress,
                    lat: custLat,
                    lng: custLng,
                    latitude: custLat,
                    longitude: custLng,
                    locationPrecision,
                    isApproximate: false,
                  };
                  await updateDoc('users', String(user.id), { addresses: updatedAddresses }).catch(() => {});
                }
              }
            } catch (_) {}
          }
        }
      } else {
        // Guest checkout or Live GPS checkout (no saved addressId)
        const addrText = String(shippingAddress || req.body.address || '').trim();
        if (!addrText) {
          return res.status(400).json({
            success: false,
            code: 'LOCATION_CONFIRMATION_REQUIRED',
            requiresLocationConfirmation: true,
            message: 'Please provide or confirm your delivery address before placing a delivery order.',
          });
        }

        const clientLat = parseOrderCoord(req.body.customerLat ?? req.body.lat ?? req.body.latitude, true);
        const clientLng = parseOrderCoord(req.body.customerLng ?? req.body.lng ?? req.body.longitude, false);
        const pinMatch = addrText.match(/\b\d{6}\b/);
        const pin = String(req.body.pincode || (pinMatch ? pinMatch[0] : '')).replace(/\D/g, '').trim();
        const cityHint = (req.body.city || '').toString().trim();
        const clientReqApprox =
          req.body.isApproximate === true ||
          req.body.locationPrecision === 'approximate' ||
          req.body.locationPrecision === 'pincode_cache';

        if (clientLat !== null && clientLng !== null && !clientReqApprox) {
          custLat = clientLat;
          custLng = clientLng;
          locationPrecision = req.body.locationPrecision || 'exact';
          isApproximateLocation = false;
        } else if (pin || addrText) {
          try {
            const { geocodePincodeOrAddress } = require('../services/googleMapsService');
            const geo = await geocodePincodeOrAddress({ pincode: pin, address: addrText, city: cityHint });
            if (geo && geo.latitude && geo.longitude) {
              custLat = parseOrderCoord(geo.latitude, true);
              custLng = parseOrderCoord(geo.longitude, false);
              locationPrecision = geo.precision || (geo.isApproximate ? 'approximate' : 'exact');
              isApproximateLocation = Boolean(geo.isApproximate);
            }
          } catch (_) {}
        }
      }

      if (custLat === null || custLng === null) {
        return res.status(400).json({
          success: false,
          code: 'LOCATION_CONFIRMATION_REQUIRED',
          requiresLocationConfirmation: true,
          locationPrecision: 'failed',
          message: 'We could not verify your delivery location coordinates. Please select or confirm your exact delivery address or detect your GPS location (or choose Store Pickup).',
        });
      }

      const distKm = calculateDistanceKm(custLat, custLng, storeLat, storeLng);
      if (distKm === null || distKm > maxRadius) {
        return res.status(400).json({
          success: false,
          code: 'OUTSIDE_DELIVERY_RADIUS',
          message: `We only accept delivery orders within ${maxRadius} km of our store. Your delivery address is ${distKm !== null ? distKm.toFixed(1) : 'outside'} km away. You can choose Store Pickup instead.`,
          distanceKm: distKm !== null ? Number(distKm.toFixed(1)) : null,
          maxRadiusKm: maxRadius,
        });
      }

      if (isApproximateLocation || locationPrecision === 'approximate' || locationPrecision === 'pincode_cache') {
        return res.status(400).json({
          success: false,
          code: 'APPROXIMATE_LOCATION_CONFIRMATION_REQUIRED',
          requiresLocationConfirmation: true,
          isApproximate: true,
          locationPrecision,
          distanceKm: Number(distKm.toFixed(1)),
          message: 'Only an approximate pincode or area location could be resolved for your address. Please enter a complete street address & landmark or use GPS detection to confirm delivery.',
        });
      }
    }

    // Store fee configuration (needed before coupon validation for `free_delivery` coupons)
    const freeThreshold = typeof storeDoc?.freeDeliveryThreshold === 'number' ? storeDoc.freeDeliveryThreshold : 399;
    const storeDeliveryFee = typeof storeDoc?.standardDeliveryFee === 'number' ? storeDoc.standardDeliveryFee : 40;
    const standardDeliveryFee = isPickup ? 0 : (itemsSubtotal >= freeThreshold ? 0 : storeDeliveryFee);

    // ─── Authoritative Coupon Revalidation ───
    let verifiedDiscount = 0;
    let verifiedCouponSnapshot = null;
    const incomingCouponCode = (req.body.couponCode || req.body.coupon?.code || '').trim().toUpperCase();
    const incomingTxnid = req.body.transactionId || req.body.txnid || null;

    if (incomingCouponCode) {
      const couponDoc = await getCouponByCode(incomingCouponCode);
      if (!couponDoc) {
        return res.status(400).json({
          success: false,
          message: 'Coupon not found or is no longer valid.',
        });
      }

      const activeReservationsCount = await countActiveCouponReservations(incomingCouponCode, incomingTxnid);
      const couponContext = {
        isPickup,
        deliveryFee: standardDeliveryFee,
        freeDeliveryThreshold: freeThreshold,
        storeDeliveryFee,
        activeReservationsCount,
      };

      const eligibility = await validateCouponEligibility(couponDoc, itemsSubtotal, user, couponContext);
      if (!eligibility.isValid) {
        return res.status(400).json({
          success: false,
          message: eligibility.error,
        });
      }

      verifiedDiscount =
        eligibility.discount !== undefined
          ? eligibility.discount
          : calculateDiscount(couponDoc, itemsSubtotal, couponContext);
      verifiedCouponSnapshot = {
        code: couponDoc.code,
        discountType: couponDoc.discountType,
        discountValue: couponDoc.discountValue,
        discountAmount: verifiedDiscount,
      };

      const usage = Number(couponDoc.usageCount || couponDoc.used || 0);
      // Increment coupon usage in Firestore
      await updateDoc('coupons', couponDoc.code, {
        usageCount: usage + 1,
        used: usage + 1,
        updatedAt: new Date().toISOString(),
      }).catch(() => {});

      if (incomingTxnid) {
        await updateCouponReservationStatus(incomingTxnid, 'CONSUMED').catch(() => {});
      }
    }

    // ─── Authoritative Server-Side Scheduling Engine (Strict Server IST Time) ───
    const nowComp = getISTDateComponents(nowUtc);
    const isNightAfter8PM = nowComp.hours >= 20 || (nowComp.hours === 19 && nowComp.minutes >= 59);
    const isEarlyMorningBefore8AM = nowComp.hours < 8;
    const isSpecialClosedToday = Boolean(todaySchedule && todaySchedule.mode === 'closed');
    const isSpecialCutoffPassed = Boolean(
      todaySchedule &&
      (todaySchedule.mode === 'half_day' || todaySchedule.mode === 'custom_hours') &&
      todaySchedule.closeTime &&
      isPastSpecialCloseTime(todaySchedule.closeTime, nowUtc)
    );
    const isBeforeSpecialOpen = Boolean(
      todaySchedule &&
      (todaySchedule.mode === 'late_opening' || todaySchedule.mode === 'custom_hours') &&
      todaySchedule.openTime &&
      isBeforeSpecialOpenTime(todaySchedule.openTime, nowUtc)
    );
    const isBeforeLaterSpecialOpen = Boolean(
      isBeforeSpecialOpen &&
      String(todaySchedule?.openTime || '08:00') > '08:00'
    );

    let resolvedDeliverySlot;
    let isNextDayOrder = false;

    const tomorrowIST = shiftYmd(todayIST, 1);
    const nextOpenMorningObj = calculateNextDay9AM(nowUtc, true, allSchedules);
    const nextOpenIST = getTodayISTDateString(nextOpenMorningObj);
    const nextOpenSlotLabel =
      nextOpenIST === tomorrowIST
        ? 'Next-Day Delivery: Tomorrow by 09:00 AM'
        : `Morning Delivery: ${formatShortISTDate(nextOpenIST)} by 09:00 AM`;

    if (isPickup) {
      resolvedDeliverySlot = 'Store Pickup (Counter Takeaway)';
      isNextDayOrder = false;
    } else if (isSpecialClosedToday) {
      // Scenario 1: Holiday / Store Closed -> Scheduled next open morning (skipping consecutive closed holidays) at 9:00 AM
      resolvedDeliverySlot = nextOpenSlotLabel;
      isNextDayOrder = true;
    } else if (isSpecialCutoffPassed) {
      // Scenario 2: Half Day / Custom Cutoff Passed -> Scheduled next open morning at 9:00 AM
      resolvedDeliverySlot = nextOpenSlotLabel;
      isNextDayOrder = true;
    } else if (isNightAfter8PM) {
      // Scenario 3: Regular Night After 8:00 PM Closing -> Scheduled next open morning at 9:00 AM
      resolvedDeliverySlot = nextOpenSlotLabel;
      isNextDayOrder = true;
    } else if (isBeforeLaterSpecialOpen) {
      // Scenario 4: Before Late Opening / Custom Open Time (> 08:00 AM) Today
      const openTimeFormatted = formatTime12Hour(todaySchedule.openTime || '12:00');
      resolvedDeliverySlot = `Delivering Today After ${openTimeFormatted}`;
      isNextDayOrder = false;
    } else if (isEarlyMorningBefore8AM) {
      // Scenario 5: Early Morning Before 8:00 AM Standard Opening -> Scheduled Today 9:00 AM
      resolvedDeliverySlot = 'Morning Delivery: Today by 09:00 AM';
      isNextDayOrder = false;
    } else {
      // Scenario 6: Regular Daytime Operational Hours (08:00 AM - 07:59 PM IST)
      // Strictly daytime! Stale client strings like "Tomorrow" or "Next-Day" are strictly ignored.
      isNextDayOrder = false;
      const rawSlot = String(deliverySlot || '').toLowerCase().trim();

      if (rawSlot.includes('custom') || rawSlot.includes('slot')) {
        // Validate that requested custom slot is strictly in the future today
        const customMatch = rawSlot.match(/(\d{1,2}):(\d{2})\s*(am|pm)/i);
        let isValidFutureCustomSlot = false;
        if (customMatch) {
          let slotH = parseInt(customMatch[1], 10);
          const slotM = parseInt(customMatch[2], 10);
          const slotAmpm = customMatch[3].toLowerCase();
          if (slotAmpm === 'pm' && slotH < 12) slotH += 12;
          if (slotAmpm === 'am' && slotH === 12) slotH = 0;
          const currentMinutes = nowComp.hours * 60 + nowComp.minutes;
          const slotMinutes = slotH * 60 + slotM;
          if (slotMinutes > currentMinutes) {
            isValidFutureCustomSlot = true;
          }
        }
        if (isValidFutureCustomSlot) {
          resolvedDeliverySlot = deliverySlot;
        } else {
          // If custom slot already passed, auto-fallback to 90 min immediate
          resolvedDeliverySlot = '90 Min Delivery';
        }
      } else if (rawSlot.includes('60 min') || rawSlot.includes('express')) {
        resolvedDeliverySlot = storeDoc?.expressDeliveryEnabled !== false
          ? 'Express Delivery (60 min)'
          : '90 Min Delivery';
      } else {
        resolvedDeliverySlot = '90 Min Delivery';
      }
    }

    const isAfterHours = !isPickup && (isNightAfter8PM || (isEarlyMorningBefore8AM && !isBeforeLaterSpecialOpen) || isSpecialClosedToday || isSpecialCutoffPassed);
    const isExpressEligibleWindow = !isPickup && !isAfterHours && !isBeforeSpecialOpen && storeDoc?.expressDeliveryEnabled !== false;

    const isExpressSlot = isExpressEligibleWindow && Boolean(
      (resolvedDeliverySlot && resolvedDeliverySlot.toLowerCase().includes('60 min')) ||
      (resolvedDeliverySlot && resolvedDeliverySlot.toLowerCase().includes('express'))
    );
    const expressFee = isExpressSlot ? (typeof storeDoc?.expressDeliveryFee === 'number' ? storeDoc.expressDeliveryFee : 50) : 0;
    const rainSurgeFee = (!isPickup && storeDoc?.rainSurgeEnabled === true) ? (Number(storeDoc?.rainSurgeFee) || 15) : 0;
    const tipAmount = Number(req.body.tip) || 0;
    const computedFinalAmount = Math.max(0, itemsSubtotal + standardDeliveryFee + expressFee + rainSurgeFee + tipAmount - verifiedDiscount);
    const finalAmount = computedFinalAmount;

    let orderAddress = isPickup
      ? (shippingAddress || req.body.address || 'Store Pickup: Store Takeaway Counter, Ranchi')
      : (shippingAddress || req.body.address || 'Ranchi Delivery');

    if (!isPickup && addressId && Array.isArray(user.addresses)) {
      const addr = user.addresses.find((a) => String(a.id || a._id) === String(addressId));
      if (addr) {
        const street = (addr.line1 || addr.street || addr.address || addr.houseNo || addr.fullAddress || '').trim();
        const landmark = (addr.line2 || addr.landmark || '').trim();
        const city = (addr.city || 'Ranchi').trim();
        const pincode = (addr.pincode || '').trim();
        const parts = [
          street,
          landmark,
          city ? (pincode ? `${city} - ${pincode}` : city) : pincode,
        ].filter(Boolean);
        orderAddress = parts.join(', ');
      }
    }

    // Dynamic initial ETA calculation
    const prepMinutes = Number(req.body.prepTimeMinutes) || 25;
    const initialTransit = isPickup ? 0 : 15;
    const targetDeliveryDateObj = isPickup
      ? calculateTargetDeliveryTime(nowUtc, prepMinutes, 0, resolvedDeliverySlot, todaySchedule, allSchedules)
      : (isNextDayOrder
          ? nextOpenMorningObj
          : (isBeforeLaterSpecialOpen
              ? calculateTargetDeliveryTime(nowUtc, prepMinutes, initialTransit, resolvedDeliverySlot, todaySchedule, allSchedules)
              : (isEarlyMorningBefore8AM
                  ? calculateNextDay9AM(nowUtc, false, allSchedules)
                  : calculateTargetDeliveryTime(nowUtc, prepMinutes, initialTransit, resolvedDeliverySlot, todaySchedule, allSchedules))));
    const targetDelivery = targetDeliveryDateObj.toISOString();

    // IST date string (YYYY-MM-DD) for date filtering in store admin
    const istMs = targetDeliveryDateObj.getTime() + (5.5 * 60 * 60 * 1000);
    const scheduledDeliveryDate = new Date(istMs).toISOString().slice(0, 10);

    // ─── Deduct Store Inventory in Firestore (if mapped) ───
    try {
      const storeInv = await getStoreInventory(resolvedStoreId);
      if (Array.isArray(storeInv) && storeInv.length > 0) {
        for (const item of items) {
          const matched = matchCartItemToInventory(item, storeInv);
          if (matched && matched.id) {
            const reqKg = getItemRequiredAmount(item, matched.unit || 'kg');
            const currentStock = Number(matched.stock) || 0;
            const newStock = Math.max(0, Math.round((currentStock - reqKg) * 1000) / 1000);
            const newStatus = calculateInventoryStatus(newStock, matched.min);
            await updateDoc('inventory', matched.id, {
              stock: newStock,
              status: newStatus,
              updatedAt: new Date().toISOString(),
            }).catch(() => {});
          }
        }
      }
    } catch (invErr) {
      console.warn('[OrderController] Inventory deduction warning:', invErr.message);
    }

    // Wallet deduction if applicable
    if (isWallet) {
      const currentBal = Number(user.walletBalance) || 0;
      if (currentBal < finalAmount) {
        return res.status(400).json({ success: false, message: 'Insufficient wallet balance' });
      }
      user.walletBalance = Math.round((currentBal - finalAmount) * 100) / 100;
      await updateDoc('users', user.id, {
        walletBalance: user.walletBalance,
        updatedAt: new Date().toISOString(),
      }).catch(() => {});
    }

    const orderId = req.body.orderId || generateOrderId();
    const now = new Date().toISOString();
    const itemSummary = items.map((i) => `${i.name || i.productId} ×${i.quantity || 1}`).join(', ');
    const deliveryOtp = isPickup ? null : Math.floor(1000 + Math.random() * 9000).toString();

    const rawInstruction = req.body.deliveryInstruction || req.body.instruction || req.body.deliveryInstructions || req.body.deliveryNote || req.body.notes || '';
    const deliveryInstruction = typeof rawInstruction === 'string' ? rawInstruction.trim() : '';

    const rawReceiverPhone = req.body.receiverPhone || req.body.alternatePhone || req.body.customer?.receiverPhone || req.body.customer?.alternatePhone || '';
    const cleanReceiverPhone = typeof rawReceiverPhone === 'string' ? rawReceiverPhone.replace(/\D/g, '').slice(-10) : '';
    const rawReceiverName = req.body.receiverName || req.body.alternateName || req.body.customer?.receiverName || req.body.customer?.alternateName || '';
    const cleanReceiverName = typeof rawReceiverName === 'string' ? rawReceiverName.trim() : '';

    if (cleanReceiverPhone && !cleanReceiverName) {
      return res.status(400).json({
        success: false,
        message: 'Receiver name is required when an alternate contact number is provided.',
      });
    }

    const orderPayload = {
      id: orderId,
      _id: orderId,
      orderId,
      deliveryOtp,
      deliveryInstruction: deliveryInstruction || null,
      receiverPhone: cleanReceiverPhone || null,
      alternatePhone: cleanReceiverPhone || null,
      receiverName: cleanReceiverName || null,
      alternateName: cleanReceiverName || null,
      shippingAddress: orderAddress,
      deliveryAddress: orderAddress,
      address: orderAddress,
      customer: {
        name: user.name || req.body.customerName || 'Valued Customer',
        phone: user.phone || req.body.customerPhone || '9999999999',
        receiverPhone: cleanReceiverPhone || null,
        alternatePhone: cleanReceiverPhone || null,
        receiverName: cleanReceiverName || null,
        alternateName: cleanReceiverName || null,
        email: user.email || '',
        userId: user.id,
        address: orderAddress,
        deliveryInstruction: deliveryInstruction || null,
        lat: custLat !== null && custLat !== undefined && !isNaN(custLat)
          ? Number(custLat)
          : (req.body.customerLat ? Number(req.body.customerLat) : (req.body.lat ? Number(req.body.lat) : 23.3512)),
        lng: custLng !== null && custLng !== undefined && !isNaN(custLng)
          ? Number(custLng)
          : (req.body.customerLng ? Number(req.body.customerLng) : (req.body.lng ? Number(req.body.lng) : 85.3154)),
      },
      items: items.map((i) => ({
        productId: i.productId || i.id || '',
        name: i.name || 'Fresh Meat Cut',
        price: Number(i.price) || 0,
        quantity: Number(i.quantity) || 1,
        netWeight: i.netWeight || i.selectedWeight || i.weight || '500g',
        image: i.image || '',
      })),
      itemSummary,
      amount: finalAmount,
      totalAmount: finalAmount,
      itemsSubtotal,
      deliveryFee: standardDeliveryFee,
      expressFee,
      rainSurgeFee,
      tipAmount,
      discountAmount: verifiedDiscount,
      couponCode: verifiedCouponSnapshot?.code || null,
      coupon: verifiedCouponSnapshot,
      storeId: resolvedStoreId,
      storeName: resolvedStoreName,
      storeLat,
      storeLng,
      isNextDayOrder: Boolean(isNextDayOrder),
      scheduledDeliveryDate,
      deliverySlot: resolvedDeliverySlot,
      fulfillmentType: resolvedFulfillmentType,
      pickupMode: Boolean(isPickup),
      prepTimeMinutes: prepMinutes,
      targetDeliveryTime: targetDelivery,
      remainingTransitMinutes: isAfterHours ? 0 : initialTransit,
      etaStage: isAfterHours ? (isEarlyMorningBefore8AM ? 'SCHEDULED_SAME_DAY' : 'SCHEDULED_NEXT_DAY') : 'PREPARING',
      paymentMethod: isWallet ? 'Teffes Cash (Wallet)' : (paymentMethod || (isPickup ? 'Pay at Store Counter' : 'Cash on Delivery')),
      paymentStatus: isWallet ? 'Paid' : (paymentStatus || (isOnline ? 'Paid' : 'Pending')),
      razorpayOrderId: razorpayOrderId || '',
      razorpayPaymentId: razorpayPaymentId || '',
      status: 'Pending',
      timeline: [{ status: 'Pending', timestamp: now, note: 'Order placed successfully' }],
      isInventoryDeducted: true,
      createdAt: now,
      updatedAt: now,
    };

    // Save order into Cloud Firestore orders collection
    await createDoc('orders', orderId, orderPayload, { overwrite: true });

    // Broadcast new order to store admin and socket clients immediately
    try {
      emitOrderCreated(orderPayload);
    } catch (sErr) {
      console.warn('[Socket.IO] emitOrderCreated warning:', sErr.message);
    }

    // Clear user cart upon successful order creation in Firestore
    await updateDoc('users', user.id, { cart: [], updatedAt: now }).catch(() => {});

    // Dispatch FCM push notification to customer
    try {
      notificationService.sendToUser(user.id, {
        title: 'Order Placed Successfully',
        body: `Your order #${orderPayload.orderId} for ₹${orderPayload.amount} has been received and sent to the store.`,
        data: {
          notificationType: 'ORDER_STATUS',
          orderId: orderPayload.orderId,
          status: 'Pending',
          clickAction: `/dashboard?orderId=${orderPayload.orderId}`,
        },
      }).catch(() => {});
    } catch (_) {}

    // Dispatch durable AiSensy WhatsApp confirmations (Customer + Store Admin)
    // Online orders require verified 'Paid' status; COD/Wallet/Pickup are allowed unless Failed/Draft
    const isPaymentConfirmedForOrder = isOnline
      ? orderPayload.paymentStatus === 'Paid'
      : orderPayload.paymentStatus !== 'Failed';

    if (
      orderPayload.status !== 'Draft' &&
      orderPayload.status !== 'PendingPayment' &&
      isPaymentConfirmedForOrder
    ) {
      whatsappService.notifyOrderCreated(orderPayload).catch((wErr) => {
        console.warn('[WhatsApp] createOrder dispatch warning:', wErr.message);
      });
      analyticsService.trackPurchaseEvent(orderPayload).catch(() => {});
    }

    res.status(201).json({
      success: true,
      message: 'Order created successfully',
      order: orderPayload,
    });
  } catch (error) {
    next(error);
  }
};

const sanitizeOrderDates = (order) => {
  if (!order) return order;
  const o = { ...order };
  if (o.targetDeliveryTime && typeof o.targetDeliveryTime === 'object' && o.targetDeliveryTime._seconds !== undefined) {
    o.targetDeliveryTime = new Date(o.targetDeliveryTime._seconds * 1000).toISOString();
  }
  if (o.createdAt && typeof o.createdAt === 'object' && o.createdAt._seconds !== undefined) {
    o.createdAt = new Date(o.createdAt._seconds * 1000).toISOString();
  }
  if (o.updatedAt && typeof o.updatedAt === 'object' && o.updatedAt._seconds !== undefined) {
    o.updatedAt = new Date(o.updatedAt._seconds * 1000).toISOString();
  }
  return o;
};

/**
 * Helper to ensure active delivery orders have a 4-digit confirmation OTP
 */
const ensureOrderDeliveryOtp = async (order) => {
  if (!order) return order;
  const isPickup = order.pickupMode === true || order.fulfillmentType === 'pickup' || order.isPickup === true;
  if (!order.deliveryOtp && !isPickup && order.status !== 'Delivered' && order.status !== 'Cancelled') {
    const generatedOtp = Math.floor(1000 + Math.random() * 9000).toString();
    const docId = order.id || order._id || order.orderId;
    if (docId) {
      await updateDoc('orders', docId, {
        deliveryOtp: generatedOtp,
        updatedAt: new Date().toISOString(),
      }).catch(() => {});
    }
    order.deliveryOtp = generatedOtp;
  }
  return order;
};

/**
 * GET /api/orders
 * Get user's orders (Pure Firestore)
 */
const getUserOrders = async (req, res, next) => {
  try {
    const userId = req.user?.id || req.user?._id;
    const orders = await getUserOrdersFS(String(userId));
    const enrichedOrders = await Promise.all(orders.map(async (o) => {
      await ensureOrderDeliveryOtp(o);
      const obj = sanitizeOrderDates(o);
      obj.etaDetails = getEtaDetails(obj);
      return obj;
    }));

    res.status(200).json({
      success: true,
      orders: enrichedOrders,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/orders/:id
 * Get order by ID (Pure Firestore)
 */
const getOrderById = async (req, res, next) => {
  try {
    const orderId = req.params.id;
    let order = await getOrderByIdFS(orderId);
    if (!order) {
      order = await getDoc('orders', orderId);
    }
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    // Strictly restrict order tracking/details to owning customer, assigned rider, or authorized store/super admin
    if (req.user) {
      const userRole = String(req.user.role || '').toLowerCase();
      const isAdminUser = userRole === 'superadmin' || userRole === 'admin';
      const userStore = String(req.user.storeId || '').trim();
      const isMatchingStoreAdmin =
        userRole === 'storeadmin' &&
        (userStore === 'all' ||
          !order.storeId ||
          userStore === order.storeId ||
          ((userStore === 'S002' || userStore === 'S004') &&
            (order.storeId === 'S002' || order.storeId === 'S004')));
      const reqUid = String(req.user.id || req.user._id || '').trim();
      const reqPhone10 = String(req.user.phone || '').replace(/\D/g, '').slice(-10);
      const orderUid = String(order.customer?.userId || order.userId || '').trim();
      const orderPhone10 = String(order.customer?.phone || order.customerPhone || '').replace(/\D/g, '').slice(-10);
      const isOrderCustomer =
        (reqUid && orderUid && reqUid === orderUid) ||
        (reqPhone10 && orderPhone10 && reqPhone10 === orderPhone10);
      const isAssignedRider =
        userRole === 'rider' &&
        ((reqUid && String(order.rider?.riderId || order.rider?.id || '') === reqUid) ||
          (reqPhone10 && String(order.rider?.phone || '').replace(/\D/g, '').slice(-10) === reqPhone10));

      if (!isAdminUser && !isMatchingStoreAdmin && !isOrderCustomer && !isAssignedRider) {
        return res.status(403).json({
          success: false,
          message: 'Not authorized to view tracking details for this order',
        });
      }
    }

    await ensureOrderDeliveryOtp(order);
    const orderObj = sanitizeOrderDates(order);
    orderObj.etaDetails = getEtaDetails(orderObj);

    if (orderObj.status === 'Out for Delivery' && !orderObj.routePolyline) {
      const custLat = Number(orderObj.customer?.lat ?? orderObj.deliveryAddress?.lat);
      const custLng = Number(orderObj.customer?.lng ?? orderObj.deliveryAddress?.lng);
      const riderLat = Number(orderObj.rider?.lat) || 23.371071;
      const riderLng = Number(orderObj.rider?.lng) || 85.3124648;
      if (Number.isFinite(custLat) && Number.isFinite(custLng) && custLat !== 0 && custLng !== 0) {
        const routeInfo = await getRoadDistanceAndDuration(
          { lat: riderLat, lng: riderLng },
          { lat: custLat, lng: custLng },
          { orderId: orderObj.orderId || orderId }
        ).catch(() => null);
        if (routeInfo?.polyline) {
          orderObj.routePolyline = routeInfo.polyline;
        }
      }
    }

    if (orderObj.rider?.riderId && ['Ready', 'Out for Delivery'].includes(orderObj.status)) {
      const riderDoc = await getDoc('users', String(orderObj.rider.riderId)).catch(() => null);
      if (riderDoc && Array.isArray(riderDoc.locationHistory)) {
        const pubId = String(orderObj.orderId || orderId);
        orderObj.riderTrail = riderDoc.locationHistory.filter((pt) => !pt.orderId || String(pt.orderId) === pubId);
      }
    }

    res.status(200).json({
      success: true,
      order: orderObj,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/orders/my-orders
 * (Pure Firestore)
 */
const getMyOrders = async (req, res, next) => {
  try {
    const userId = req.user?.id || req.user?._id;
    const phone = req.user?.phone || '';
    const email = req.user?.email || '';

    // Query user orders from Firestore by customer.userId
    let orders = await getUserOrdersFS(String(userId));

    // Also match by phone number to include phone/manual orders created by Store Admin
    if (phone) {
      const clean10 = phone.replace(/\D/g, '').slice(-10);
      if (clean10) {
        const [phoneOrders, phoneOrdersFull, rootPhoneOrders, rootPhoneOrdersFull] = await Promise.all([
          queryDocs('orders', (ref) => ref.where('customer.phone', '==', clean10)),
          queryDocs('orders', (ref) => ref.where('customer.phone', '==', `+91${clean10}`)),
          queryDocs('orders', (ref) => ref.where('customerPhone', '==', clean10)),
          queryDocs('orders', (ref) => ref.where('customerPhone', '==', `+91${clean10}`)),
        ]);
        const seen = new Set(orders.map((o) => o.orderId || o.id));
        for (const po of [...phoneOrders, ...phoneOrdersFull, ...rootPhoneOrders, ...rootPhoneOrdersFull]) {
          const key = po.orderId || po.id;
          if (!seen.has(key)) {
            seen.add(key);
            orders.push(po);
          }
        }
      }
    }
    // Sort latest first
    orders.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

    const enrichedOrders = await Promise.all(orders.map(async (o) => {
      await ensureOrderDeliveryOtp(o);
      const obj = sanitizeOrderDates(o);
      obj.etaDetails = getEtaDetails(obj);
      return obj;
    }));

    res.status(200).json({ success: true, count: enrichedOrders.length, orders: enrichedOrders });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/orders/:orderId/return
 * Customer submits return / exchange request
 * (Pure Firestore - 60-min policy, 4-digit OTP, duplicate prevention)
 */
const requestReturn = async (req, res, next) => {
  try {
    const { orderId } = req.params;
    const { reason, condition, items } = req.body;

    const returnDoc = await requestReturnFS({
      orderId,
      user: req.user,
      reason,
      condition,
      items,
    });

    const updatedOrder = await getDoc('orders', orderId);
    emitOrderStatusUpdate(orderId, updatedOrder || { orderId, returnStatus: 'Requested' });
    emitReturnCreated(returnDoc, updatedOrder || {});

    res.status(201).json({
      success: true,
      message: 'Return request submitted successfully under 60-minute policy',
      returnRequest: returnDoc,
      requestId: returnDoc.requestId,
      order: updatedOrder,
    });
  } catch (error) {
    return res.status(400).json({
      success: false,
      message: error.message || 'Failed to submit return request',
    });
  }
};

/**
 * POST /api/orders/verify-payment
 * (Pure Firestore)
 */
const verifyPayment = async (req, res, next) => {
  try {
    const { orderId, razorpayPaymentId, razorpayOrderId } = req.body;
    let order = await getDoc('orders', orderId);
    if (!order) {
      const orders = await queryDocs('orders', (ref) => ref.where('orderId', '==', orderId).limit(1));
      order = orders[0];
    }

    if (order) {
      const wasAlreadyPaid = order.paymentStatus === 'Paid';
      const targetId = order.id || order.orderId;
      const updates = { paymentStatus: 'Paid', updatedAt: new Date().toISOString() };
      if (razorpayPaymentId) updates.razorpayPaymentId = razorpayPaymentId;
      if (razorpayOrderId) updates.razorpayOrderId = razorpayOrderId;
      await updateDoc('orders', targetId, updates);
      Object.assign(order, updates);

      if (!wasAlreadyPaid) {
        whatsappService.notifyOrderCreated(order).catch((wErr) => {
          console.warn('[WhatsApp] verifyPayment dispatch warning:', wErr.message);
        });
        analyticsService.trackPurchaseEvent(order).catch(() => {});
      }
    }

    res.status(200).json({ success: true, message: 'Payment verified', order });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/orders/:orderId/rate-rider
 * (Pure Firestore)
 */
const rateRider = async (req, res, next) => {
  try {
    const { orderId } = req.params;
    const { rating, feedback } = req.body;

    const numRating = Number(rating);
    if (!numRating || numRating < 1 || numRating > 5) {
      return res.status(400).json({ success: false, message: 'Rating must be between 1 and 5 stars' });
    }

    let order = await getDoc('orders', orderId);
    if (!order) {
      const orders = await queryDocs('orders', (ref) => ref.where('orderId', '==', orderId).limit(1));
      order = orders[0];
    }

    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    if (order.status !== 'Delivered') {
      return res.status(400).json({ success: false, message: 'You can only rate the rider after the order is delivered' });
    }

    const targetId = order.id || order.orderId;
    const now = new Date().toISOString();
    await updateDoc('orders', targetId, {
      riderRating: numRating,
      riderRatingFeedback: feedback || '',
      riderRatedAt: now,
      updatedAt: now,
    });

    order.riderRating = numRating;
    order.riderRatingFeedback = feedback || '';

    // Update rider's overall rating if riderId exists in Firestore
    if (order.rider?.riderId) {
      const riderUser = await getUserById(order.rider.riderId);
      if (riderUser) {
        // Query by single field to avoid composite index requirement
        const allRiderOrders = await queryDocs('orders', (ref) =>
          ref.where('rider.riderId', '==', order.rider.riderId)
        );
        const allRatedOrders = allRiderOrders.filter((o) => typeof o.riderRating === 'number' && o.riderRating >= 1);
        const hasCurrentOrder = allRatedOrders.some((o) => (o.id || o.orderId) === targetId);
        const totalStars = allRatedOrders.reduce((sum, o) => sum + (Number(o.riderRating) || 0), 0) + (hasCurrentOrder ? 0 : numRating);
        const count = allRatedOrders.length + (hasCurrentOrder ? 0 : 1);
        const avg = parseFloat((totalStars / Math.max(1, count)).toFixed(1));

        await updateDoc('users', order.rider.riderId, {
          riderRating: avg,
          riderRatingCount: count,
          updatedAt: now,
        }).catch(() => {});
      }
    }

    res.status(200).json({
      success: true,
      message: 'Thank you! Your feedback for the delivery partner has been recorded.',
      order,
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  createOrder,
  getUserOrders,
  getOrderById,
  getMyOrders,
  requestReturn,
  verifyPayment,
  rateRider,
  sanitizeOrderDates,
  ensureOrderDeliveryOtp,
};
