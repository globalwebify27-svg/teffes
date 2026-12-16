/**
 * Rider Portal Controller (Pure Cloud Firestore Backend)
 * 100% Zero MongoDB dependency - Fully migrated to Google Cloud Firestore
 */

const {
  getDb,
  getDoc,
  createDoc,
  updateDoc,
  deleteDoc,
  queryDocs,
} = require('../lib/firestore');

const {
  getStoreById,
} = require('../services/firestore/store.firestore.service');

const {
  getOrderById: getOrderByIdFS,
  getAllOrders,
  updateCachedOrderRiderLocation,
} = require('../services/firestore/order.firestore.service');

const {
  calculateRiderCashInHand,
} = require('../services/firestore/remittance.firestore.service');

const {
  triggerSosAlert: triggerSosAlertFS,
} = require('../services/firestore/sos.firestore.service');

const {
  getActiveBatchForRider,
  BATCHES_COLLECTION,
} = require('../services/firestore/batch.firestore.service');

const notificationService = require('../services/notificationService');
const whatsappService = require('../services/whatsappService');
const { emitOrderStatusUpdate, emitStoreRiderLocation, getIO } = require('../socket');
const { getRoadDistanceAndDuration } = require('../services/googleMapsService');
const { calculateRoadDistanceKm, calculateTransitMinutes, getEtaDetails } = require('../utils/etaCalculator');

const parseNonNegPayout = (val, fallback) => {
  if (val === undefined || val === null || val === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

const enrichRiderOrder = (order, rider, storeDoc = null) => {
  if (!order) return order;
  const basePay = parseNonNegPayout(storeDoc?.riderPayoutSettings?.baseDeliveryPay, 65);
  const rawOrderEarning = order.riderEarning;
  const hasExplicitEarning =
    rawOrderEarning !== undefined &&
    rawOrderEarning !== null &&
    rawOrderEarning !== '' &&
    Number.isFinite(Number(rawOrderEarning));

  // If store admin explicitly configured 0 (or updated base pay) and the order only held an old unflagged 65 fallback
  // while still in progress, prefer the configured store basePay when basePay differs cleanly or riderEarning wasn't set.
  const resolvedEarning = hasExplicitEarning ? Number(rawOrderEarning) : basePay;

  return {
    ...order,
    riderEarning: resolvedEarning,
    storeName: order.storeName || storeDoc?.name || rider?.storeName || "TeFFe's Store",
    storeAddress:
      order.storeAddress ||
      storeDoc?.address ||
      rider?.storeAddress ||
      '',
  };
};

const getTodayIstDateKey = () => new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);

const quickDistanceKm = (lat1, lng1, lat2, lng2) => {
  const toRad = (v) => (v * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const CLOSED_ORDER_STATUSES = new Set(['Delivered', 'Cancelled', 'Rejected']);

const resolveValidPointTimestamp = (rawTs) => {
  const nowMs = Date.now();
  if (rawTs) {
    const parsedMs = new Date(rawTs).getTime();
    if (Number.isFinite(parsedMs) && parsedMs > nowMs - 24 * 60 * 60 * 1000) {
      const clampedMs = Math.min(parsedMs, nowMs);
      return { pointMs: clampedMs, pointIso: new Date(clampedMs).toISOString() };
    }
  }
  return { pointMs: nowMs, pointIso: new Date(nowMs).toISOString() };
};

const recordRiderTrailPoint = async (
  riderId,
  { lat, lng, orderId = null, event = 'ping', customerName = null, address = null, label = null, timestamp = null }
) => {
  if (!riderId) return null;
  const parsedLat = Number(lat);
  const parsedLng = Number(lng);
  if (!Number.isFinite(parsedLat) || !Number.isFinite(parsedLng) || parsedLat === 0 || parsedLng === 0) {
    return null;
  }

  const rider = await getRiderDoc(riderId);
  if (!rider) return null;

  const targetDocId = rider.id || rider._id || String(riderId).trim();
  const { pointMs, pointIso } = resolveValidPointTimestamp(timestamp);
  const todayIst = getTodayIstDateKey();

  const existingHistory =
    rider.locationHistoryDate === todayIst && Array.isArray(rider.locationHistory)
      ? [...rider.locationHistory]
      : [];

  const lastPoint = existingHistory.length > 0 ? existingHistory[existingHistory.length - 1] : null;
  const lastPointMs = lastPoint?.ts ? new Date(lastPoint.ts).getTime() : NaN;
  const elapsedMs = Number.isFinite(lastPointMs) ? Math.abs(pointMs - lastPointMs) : Infinity;
  const movedKm = lastPoint
    ? quickDistanceKm(Number(lastPoint.lat), Number(lastPoint.lng), parsedLat, parsedLng)
    : Infinity;

  const shouldAppend =
    event !== 'ping' ||
    !lastPoint ||
    movedKm >= 0.025 ||
    (orderId && lastPoint.orderId !== orderId) ||
    elapsedMs >= 60000;

  if (shouldAppend) {
    existingHistory.push({
      lat: parsedLat,
      lng: parsedLng,
      ts: pointIso,
      orderId: orderId || null,
      event,
      ...(customerName ? { customerName } : {}),
      ...(address ? { address } : {}),
      ...(label ? { label } : {}),
    });
    existingHistory.sort((a, b) => (new Date(a?.ts || 0).getTime() || 0) - (new Date(b?.ts || 0).getTime() || 0));
    if (existingHistory.length > 400) {
      existingHistory.splice(0, existingHistory.length - 400);
    }
  }

  const existingLastMs = rider.lastLocation?.updatedAt
    ? new Date(rider.lastLocation.updatedAt).getTime()
    : 0;
  const isNewestFix = !Number.isFinite(existingLastMs) || pointMs >= existingLastMs;

  const lastLocation = isNewestFix
    ? {
        lat: parsedLat,
        lng: parsedLng,
        updatedAt: pointIso,
        activeOrderId: orderId || null,
      }
    : rider.lastLocation;

  await updateDoc('users', targetDocId, {
    lastLocation,
    locationHistory: existingHistory,
    locationHistoryDate: todayIst,
    updatedAt: pointIso,
  });

  return {
    rider,
    lastLocation,
    trailPointAppended: shouldAppend,
    lastLocationUpdated: isNewestFix,
  };
};

/**
 * Peak surge hours within operating store timings (8:00 AM - 8:00 PM IST)
 */
const isPeakHour = (date) => {
  if (!date) return false;
  const d = new Date(date);
  const istHours = new Date(d.getTime() + 5.5 * 60 * 60 * 1000).getUTCHours();
  return (istHours >= 9 && istHours < 12) || (istHours >= 17 && istHours < 20);
};

const getRiderDoc = async (userId) => {
  if (!userId) return null;
  const idStr = String(userId).trim();
  const direct = await getDoc('users', idStr);
  if (direct) return direct;
  const users = await queryDocs('users', (ref) => ref.where('id', '==', idStr).limit(1));
  return users[0] || null;
};

/**
 * GET /api/rider/dashboard
 * Overview for rider dashboard
 */
const getDashboard = async (req, res, next) => {
  try {
    const riderId = req.user?._id || req.user?.id;
    const rider = await getRiderDoc(riderId);
    if (!rider) return res.status(404).json({ success: false, message: 'Rider not found' });

    const storeId = rider.storeId || 'S001';
    const store = await getStoreById(storeId);

    const allStoreAdmins = await queryDocs('users', (ref) =>
      ref.where('role', '==', 'storeadmin')
    );
    const storeAdmin = allStoreAdmins.find((a) => a.storeId === storeId || a.storeId === 'all') || null;

    const storeAdminName = storeAdmin?.name || store?.admin || 'Store Admin';
    const storeAdminPhone = storeAdmin?.phone || store?.phone || '+91 9779687955';
    const storeName = store?.name || rider.storeName || "TeFFe's Store";
    const storeAddress = store?.address || 'Harmu Road, Ranchi';

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const allOrders = await getAllOrders();
    const riderOrders = allOrders.filter((o) => {
      const oRiderId = o.rider?.riderId || o.rider?.id;
      const oRiderPhone = (o.rider?.phone || '').replace(/\D/g, '');
      const rPhone = (rider.phone || '').replace(/\D/g, '');
      return (
        (oRiderId && String(oRiderId) === String(riderId)) ||
        (rPhone && oRiderPhone && rPhone === oRiderPhone)
      );
    });

    const completedOrdersToday = riderOrders.filter((o) => {
      if (o.status !== 'Delivered') return false;
      const t = new Date(o.deliveredAt || o.updatedAt || o.createdAt);
      return t >= startOfToday;
    });

    const completedCount = completedOrdersToday.length;
    const todayTips = completedOrdersToday.reduce((sum, ord) => sum + (Number(ord.tipAmount) || 0), 0);

    const ratePerDelivery = store?.riderPayoutSettings?.baseDeliveryPay ?? 65;
    const rateDistanceIncentive = store?.riderPayoutSettings?.distanceIncentive ?? 15;
    const ratePeakSurge = store?.riderPayoutSettings?.peakHourSurge ?? 20;

    const basePay = completedCount * ratePerDelivery;
    const distanceIncentive = completedCount * rateDistanceIncentive;
    const peakSurge = completedOrdersToday.filter((o) => isPeakHour(o.deliveredAt || o.updatedAt)).length * ratePeakSurge;
    const todayEarnings = basePay + distanceIncentive + peakSurge + todayTips;

    const cashInHand = await calculateRiderCashInHand(riderId, rider.phone);

    let activeBatch = null;
    let activeOrder = null;

    // Check if rider has an active delivery batch
    const activeBatchDoc = await getActiveBatchForRider(riderId);
    if (activeBatchDoc && (activeBatchDoc.status === 'In-Transit' || activeBatchDoc.status === 'In Transit')) {
      const activeId = activeBatchDoc.activeOrderId;
      activeOrder = riderOrders.find((o) => (o.orderId === activeId || o.id === activeId || o._id === activeId)) || null;

      const completedCountInBatch = (activeBatchDoc.completedOrderIds || []).length;
      const cancelledCountInBatch = (activeBatchDoc.cancelledOrderIds || []).length;
      const totalInBatch = (activeBatchDoc.orderIds || []).length;

      activeBatch = {
        batchId: activeBatchDoc.batchId,
        currentSequence: activeBatchDoc.currentSequence || (completedCountInBatch + 1),
        totalOrders: totalInBatch,
        completedCount: completedCountInBatch,
        remainingCount: Math.max(0, totalInBatch - completedCountInBatch - cancelledCountInBatch),
        orderIds: activeBatchDoc.orderIds || [],
        activeOrderId: activeBatchDoc.activeOrderId,
      };
    }

    // Fallback to single active order if no batch is active
    if (!activeOrder) {
      activeOrder = riderOrders.find(
        (o) => ['Cutting', 'Ready', 'Out for Delivery'].includes(o.status) && o.fulfillmentType !== 'pickup'
      ) || null;
    }

    res.status(200).json({
      success: true,
      rider: {
        id: rider.id || riderId,
        _id: rider.id || riderId,
        name: rider.name || 'Rider Partner',
        email: rider.email || '',
        phone: rider.phone || '',
        vehicleNumber: rider.vehicleNumber || 'JH-01-BK-4920',
        vehicleType: rider.vehicleType || 'Bike',
        rating: rider.riderRating || 5.0,
        ratingCount: rider.riderRatingCount || 0,
        foodSafetyCertified: rider.foodSafetyCertified ?? true,
        fssaiCertNumber: rider.fssaiCertNumber || 'FSSAI-CC-2024-8839',
        dailyTarget: rider.dailyTarget || store?.defaultRiderDailyTarget || 16,
        storeId,
        storeName,
        storeAddress,
        storeAdminName,
        storeAdminPhone,
        isOnline: rider.riderStatus !== 'Offline',
        riderStatus: rider.riderStatus || 'Available',
      },
      store: {
        storeId,
        name: storeName,
        address: storeAddress,
        adminName: storeAdminName,
        adminPhone: storeAdminPhone,
      },
      todayStats: {
        completedCount,
        todayEarnings,
        todayTips,
        cashInHand,
        targetCount: rider.dailyTarget || store?.defaultRiderDailyTarget || 16,
      },
      activeOrder: enrichRiderOrder(activeOrder, rider, store),
      activeBatch,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/rider/duty
 * Toggle online / offline status
 */
const toggleDuty = async (req, res, next) => {
  try {
    const { isOnline } = req.body;
    const riderId = req.user?._id || req.user?.id;
    const rider = await getRiderDoc(riderId);
    if (!rider) return res.status(404).json({ success: false, message: 'Rider not found' });

    const newStatus = isOnline ? 'Available' : 'Offline';
    await updateDoc('users', rider.id || riderId, {
      riderStatus: newStatus,
      updatedAt: new Date().toISOString(),
    });

    res.status(200).json({
      success: true,
      message: `Rider is now ${newStatus}`,
      isOnline: newStatus !== 'Offline',
      riderStatus: newStatus,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/rider/available-orders
 * List of orders awaiting pickup or assigned to this rider
 */
const getAvailableOrders = async (req, res, next) => {
  try {
    const riderId = req.user?._id || req.user?.id;
    const rider = await getRiderDoc(riderId);
    const rPhone = (rider?.phone || '').replace(/\D/g, '');

    const allOrders = await getAllOrders();
    const orders = allOrders.filter((o) => {
      if (o.fulfillmentType === 'pickup') return false;
      const oDeclinedBy = Array.isArray(o.declinedBy) ? o.declinedBy.map(String) : [];
      if (
        oDeclinedBy.includes(String(riderId)) ||
        (rider?.id && oDeclinedBy.includes(String(rider.id))) ||
        (rider?._id && oDeclinedBy.includes(String(rider._id))) ||
        (rPhone && oDeclinedBy.includes(rPhone))
      ) {
        return false;
      }
      const oRiderId = o.rider?.riderId || o.rider?.id;
      const oRiderPhone = (o.rider?.phone || '').replace(/\D/g, '');

      const isAssigned =
        (oRiderId && String(oRiderId) === String(riderId)) ||
        (rPhone && oRiderPhone && rPhone === oRiderPhone);

      if (isAssigned && o.status === 'Ready') {
        return true;
      }
      if (o.status === 'Ready' && !oRiderId) {
        return true;
      }
      return false;
    });

    // Also fetch return requests assigned to this rider for reverse pickup
    let returnRequests = [];
    try {
      returnRequests = await queryDocs('returnRequests', (ref) =>
        ref.where('status', '==', 'Pickup Assigned')
      );
    } catch (err) {
      console.warn('[Rider] Failed to fetch returnRequests:', err.message);
    }

    const riderStoreId = rider?.storeId && rider.storeId !== 'all' ? rider.storeId : 'S001';
    const riderStoreDoc = await getStoreById(riderStoreId).catch(() => null);
    const storeCache = new Map();
    if (riderStoreDoc) storeCache.set(riderStoreId, riderStoreDoc);
    const getStoreCached = async (sId) => {
      const key = sId && sId !== 'all' ? String(sId).trim() : riderStoreId;
      if (storeCache.has(key)) return storeCache.get(key);
      const doc = await getStoreById(key).catch(() => null);
      storeCache.set(key, doc);
      return doc;
    };
    const defaultBasePay = parseNonNegPayout(riderStoreDoc?.riderPayoutSettings?.baseDeliveryPay, 65);

    const myReturnOrders = (returnRequests || []).filter((r) => {
      const oDeclinedBy = Array.isArray(r.declinedBy) ? r.declinedBy.map(String) : [];
      if (oDeclinedBy.includes(String(riderId)) || (rider?.id && oDeclinedBy.includes(String(rider.id)))) {
        return false;
      }
      const rRiderId = r.rider?.riderId || r.rider?.id;
      const rRiderPhone = (r.rider?.phone || '').replace(/\D/g, '');
      return (
        (rRiderId && String(rRiderId) === String(riderId)) ||
        (rPhone && rRiderPhone && rPhone === rRiderPhone)
      );
    }).map((r) => {
      const custObj = r.customer || {};
      return {
        id: r.requestId || r.id,
        _id: r.requestId || r.id,
        orderId: r.requestId || r.orderId || r.id,
        status: 'Pickup Assigned',
        isReturn: true,
        orderType: 'return',
        returnStatus: 'Pickup Assigned',
        amount: r.refundAmount || 0,
        totalAmount: r.refundAmount || 0,
        riderEarning: defaultBasePay,
        items: r.items || [],
        paymentMethod: 'Return Pickup (Inspection)',
        paymentStatus: 'Handover Pending',
        customer: {
          name: custObj.name || 'Customer',
          phone: custObj.phone || '',
          address: custObj.address || 'Customer Address',
        },
        storeName: riderStoreDoc?.name || rider?.storeName || "TeFFe's Store",
        storeAddress: riderStoreDoc?.address || rider?.storeAddress || '',
        createdAt: r.createdAt || new Date().toISOString(),
      };
    });

    const sanitizedOrders = await Promise.all(
      orders.map(async (o) => {
        const copy = { ...o };
        delete copy.deliveryOtp;
        if (copy.returnStatus && copy.returnStatus !== 'Not Requested') {
          copy.isReturn = true;
        }
        const stDoc = await getStoreCached(copy.storeId);
        return enrichRiderOrder(copy, rider, stDoc);
      })
    );

    const combined = [...myReturnOrders, ...sanitizedOrders];

    res.status(200).json({
      success: true,
      count: combined.length,
      orders: combined,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/rider/orders/:id/accept
 * Accept an assigned order and generate random 4-digit OTP
 */
const acceptOrder = async (req, res, next) => {
  try {
    const { id } = req.params;
    const riderId = req.user?._id || req.user?.id;
    const rider = await getRiderDoc(riderId);
    if (!rider) return res.status(404).json({ success: false, message: 'Rider not found' });

    let order = await getOrderByIdFS(id);
    let isReturnTicket = false;

    if (!order) {
      // Check if this is a return request ticket
      const retDoc = await getDoc('returnRequests', id.trim());
      if (retDoc) {
        isReturnTicket = true;
        const custObj = retDoc.customer || {};
        order = {
          id: retDoc.requestId || retDoc.id,
          orderId: retDoc.requestId || retDoc.orderId || id,
          status: 'Pickup Assigned',
          isReturn: true,
          orderType: 'return',
          items: retDoc.items || [],
          amount: retDoc.refundAmount || 0,
          customer: {
            name: custObj.name || 'Customer',
            phone: custObj.phone || '',
            address: custObj.address || 'Customer Address',
          },
          storeName: rider.storeName || "TeFFe's Store",
          storeAddress: rider.storeAddress || 'Harmu Road, Ranchi',
        };
      }
    }

    if (!order) return res.status(404).json({ success: false, message: 'Order or return ticket not found' });

    const randomOtp =
      order.deliveryOtp && String(order.deliveryOtp).trim()
        ? String(order.deliveryOtp).trim()
        : Math.floor(1000 + Math.random() * 9000).toString();

    const bodyLat = Number(req.body?.lat);
    const bodyLng = Number(req.body?.lng);
    const hasBodyCoords =
      Number.isFinite(bodyLat) && Number.isFinite(bodyLng) && bodyLat !== 0 && bodyLng !== 0;

    let fallbackLat = Number(rider.lastLocation?.lat);
    let fallbackLng = Number(rider.lastLocation?.lng);
    if (!Number.isFinite(fallbackLat) || !Number.isFinite(fallbackLng) || fallbackLat === 0 || fallbackLng === 0) {
      const storeDoc = await getStoreById(order.storeId || rider.storeId || 'S001').catch(() => null);
      const storeGeo = Array.isArray(storeDoc?.location?.coordinates) ? storeDoc.location.coordinates : null;
      fallbackLat = Number(storeDoc?.lat) || (storeGeo ? Number(storeGeo[1]) : 0) || 23.371071;
      fallbackLng = Number(storeDoc?.lng) || (storeGeo ? Number(storeGeo[0]) : 0) || 85.3124648;
    }

    const riderLat = hasBodyCoords ? bodyLat : fallbackLat;
    const riderLng = hasBodyCoords ? bodyLng : fallbackLng;

    const riderInfo = {
      riderId: rider.id || riderId,
      name: rider.name || 'Rider',
      phone: rider.phone || '',
      vehicleNumber: rider.vehicleNumber || 'JH-01-BK-4920',
      lat: riderLat,
      lng: riderLng,
    };

    if (isReturnTicket) {
      await updateDoc('returnRequests', id.trim(), {
        rider: riderInfo,
        pickupAcceptedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      await updateDoc('users', rider.id || riderId, {
        riderStatus: 'On Delivery',
        updatedAt: new Date().toISOString(),
      });

      return res.status(200).json({
        success: true,
        message: 'Return pickup accepted successfully.',
        order: {
          ...order,
          rider: riderInfo,
        },
      });
    }

    const acceptStoreDoc = await getStoreById(order.storeId || rider.storeId || 'S001').catch(() => null);
    const configuredBasePay = parseNonNegPayout(acceptStoreDoc?.riderPayoutSettings?.baseDeliveryPay, 65);
    const resolvedAcceptEarning =
      order.riderEarning !== undefined &&
      order.riderEarning !== null &&
      Number.isFinite(Number(order.riderEarning))
        ? Number(order.riderEarning)
        : configuredBasePay;

    const updatePayload = {
      status: 'Out for Delivery',
      deliveryOtp: randomOtp,
      rider: riderInfo,
      riderEarning: resolvedAcceptEarning,
      ...(acceptStoreDoc?.name && !order.storeName ? { storeName: acceptStoreDoc.name } : {}),
      ...(acceptStoreDoc?.address && !order.storeAddress ? { storeAddress: acceptStoreDoc.address } : {}),
      updatedAt: new Date().toISOString(),
    };

    const orderDocId = order.id || order._id || id;
    await updateDoc('orders', orderDocId, updatePayload);
    await updateDoc('users', rider.id || riderId, {
      riderStatus: 'On Delivery',
      updatedAt: new Date().toISOString(),
    });

    const updatedOrder = { ...order, ...updatePayload };
    emitOrderStatusUpdate(order.orderId || id, updatedOrder);

    if (hasBodyCoords) {
      const acceptTime = new Date().toISOString();
      await recordRiderTrailPoint(rider.id || riderId, {
        lat: riderLat,
        lng: riderLng,
        orderId: order.orderId || id,
        event: 'accepted',
        label: `Accepted #${order.orderId || id}`,
      }).catch(() => {});

      emitStoreRiderLocation(order.storeId || rider.storeId || 'S001', {
        riderId: String(rider.id || riderId),
        riderName: rider.name || 'Delivery Rider',
        storeId: order.storeId || rider.storeId || 'S001',
        orderId: order.orderId || id,
        lat: riderLat,
        lng: riderLng,
        latitude: riderLat,
        longitude: riderLng,
        event: 'accepted',
        timestamp: acceptTime,
      });
    }

    const riderOrderResponse = { ...updatedOrder };
    delete riderOrderResponse.deliveryOtp;

    res.status(200).json({
      success: true,
      message: 'Order accepted successfully. 4-digit OTP generated for customer.',
      order: riderOrderResponse,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/rider/orders/:id/reject
 * Reject/decline an order assignment
 */
const rejectOrder = async (req, res, next) => {
  try {
    const { id } = req.params;
    const riderId = req.user?._id || req.user?.id;
    const rider = await getRiderDoc(riderId);

    const order = await getOrderByIdFS(id);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    const targetId = order.id || id;
    const now = new Date().toISOString();
    const currentDeclined = Array.isArray(order.declinedBy) ? order.declinedBy : [];
    const rPhone = (rider?.phone || '').replace(/\D/g, '');
    const updatedDeclined = Array.from(
      new Set([
        ...currentDeclined,
        String(riderId),
        String(rider?.id || ''),
        String(rider?._id || ''),
        String(order.rider?.riderId || ''),
        ...(rPhone ? [rPhone] : []),
      ].filter(Boolean))
    );

    const updatedTimeline = Array.isArray(order.timeline) ? [...order.timeline] : [];
    updatedTimeline.push({
      status: 'Ready',
      timestamp: now,
      note: `Delivery partner ${rider?.name || 'Rider'} declined assignment. Reverted to Ready for new partner assignment.`,
    });

    const updatePayload = {
      status: 'Ready',
      rider: null,
      declinedBy: updatedDeclined,
      remainingTransitMinutes: 15,
      etaStage: 'PREPARING',
      timeline: updatedTimeline,
      updatedAt: now,
    };

    await updateDoc('orders', targetId, updatePayload);

    if (rider) {
      const existingActiveId = rider.lastLocation?.activeOrderId
        ? String(rider.lastLocation.activeOrderId).trim()
        : '';
      const targetOrderIds = new Set(
        [order.orderId, order.id, id].filter(Boolean).map((v) => String(v).trim())
      );
      const riderUpdate = {
        riderStatus: 'Available',
        updatedAt: now,
      };
      if (!existingActiveId || targetOrderIds.has(existingActiveId)) {
        riderUpdate['lastLocation.activeOrderId'] = null;
      }
      await updateDoc('users', rider.id || riderId, riderUpdate);
    }

    const updatedOrder = { ...order, ...updatePayload };

    // Broadcast live to customer app & web
    emitOrderStatusUpdate(order.orderId || id, updatedOrder);

    // Broadcast live to store admin
    try {
      const { getIO } = require('../socket');
      const io = getIO();
      if (io) {
        const alertPayload = {
          orderId: order.orderId || id,
          id,
          riderName: rider?.name || 'Rider',
          riderPhone: rider?.phone || '',
          status: 'Ready',
          timestamp: now,
          message: `Rider ${rider?.name || 'Rider'} declined Order #${order.orderId || id}. Please assign a new delivery partner.`,
        };
        io.emit('store:order:declined', alertPayload);
        io.emit('order:declined', alertPayload);
        io.emit('orders:refreshed');
        io.emit('order:status_changed', {
          orderId: order.orderId || id,
          id,
          status: 'Ready',
          rider: null,
        });
      }
    } catch (sockErr) {
      console.warn('[Socket.IO] rejectOrder broadcast error:', sockErr.message);
    }

    res.status(200).json({
      success: true,
      message: 'Order declined successfully. Status reverted to Ready and unassigned.',
      order: updatedOrder,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/rider/orders/:id/confirm-pickup
 * Confirm butchery hub pickup
 */
const confirmPickup = async (req, res, next) => {
  try {
    const { id } = req.params;
    const order = await getOrderByIdFS(id);
    if (!order) return res.status(404).json({ success: false, message: 'Order not found' });

    const randomOtp = order.deliveryOtp || Math.floor(1000 + Math.random() * 9000).toString();
    const riderLat = Number(order.rider?.lat) || 23.371071;
    const riderLng = Number(order.rider?.lng) || 85.3124648;
    const custLat = Number(order.customer?.lat ?? order.deliveryAddress?.lat) || 23.3512;
    const custLng = Number(order.customer?.lng ?? order.deliveryAddress?.lng) || 85.3154;

    const pickupRouteInfo = await getRoadDistanceAndDuration(
      { lat: riderLat, lng: riderLng },
      { lat: custLat, lng: custLng },
      { orderId: order.orderId || id, forceRefresh: true }
    ).catch(() => null);

    const roadDistKm = pickupRouteInfo?.distanceKm ?? calculateRoadDistanceKm(riderLat, riderLng, custLat, custLng);
    const transitMins = pickupRouteInfo?.durationMinutes ?? calculateTransitMinutes(roadDistKm);

    const updatePayload = {
      status: 'Out for Delivery',
      pickedUpAt: new Date().toISOString(),
      deliveryOtp: randomOtp,
      remainingTransitMinutes: transitMins,
      etaStage: roadDistKm <= 0.8 || transitMins <= 5 ? 'NEAR_DOORSTEP' : 'IN_TRANSIT',
      ...(pickupRouteInfo?.polyline ? { routePolyline: pickupRouteInfo.polyline } : {}),
      updatedAt: new Date().toISOString(),
    };

    const orderDocId = order.id || order._id || id;
    await updateDoc('orders', orderDocId, updatePayload);
    const updatedOrder = { ...order, ...updatePayload };

    emitOrderStatusUpdate(order.orderId || id, updatedOrder);

    const activeRiderId = req.user?._id || req.user?.id || order.rider?.riderId;
    if (activeRiderId) {
      const storeDoc = order.storeId ? await getStoreById(order.storeId).catch(() => null) : null;
      const storeGeo = Array.isArray(storeDoc?.location?.coordinates) ? storeDoc.location.coordinates : null;
      const pickupLat = order.rider?.lat || storeDoc?.lat || (storeGeo ? Number(storeGeo[1]) : null) || 23.371071;
      const pickupLng = order.rider?.lng || storeDoc?.lng || (storeGeo ? Number(storeGeo[0]) : null) || 85.3124648;
      await recordRiderTrailPoint(activeRiderId, {
        lat: pickupLat,
        lng: pickupLng,
        orderId: order.orderId || id,
        event: 'pickup',
        label: `Picked up #${order.orderId || id}`,
      }).catch(() => {});
    }

    if (order.customer && order.customer.userId) {
      notificationService.sendToUser(order.customer.userId, {
        title: 'Order Picked Up',
        body: `Rider ${order.rider?.name || ''} has picked up your fresh order #${order.orderId || id} and is on the way.`,
        data: {
          notificationType: 'ORDER_STATUS',
          orderId: order.orderId || id,
          status: 'Out for Delivery',
          clickAction: `/dashboard?orderId=${order.orderId || id}`,
        },
      }).catch((err) => console.warn('[FCM] Confirm pickup push error:', err.message));
    }

    const riderOrderResponse = { ...updatedOrder };
    delete riderOrderResponse.deliveryOtp;

    res.status(200).json({
      success: true,
      message: 'Hub pickup confirmed. Order is now out for delivery.',
      order: riderOrderResponse,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/rider/location
 * Broadcast rider location coordinates, append store trail, & dynamically re-calculate ETA
 */
const updateLocation = async (req, res, next) => {
  try {
    const { lat, lng, orderId, recordedAt, ts } = req.body || {};
    const parsedLat = Number(lat);
    const parsedLng = Number(lng);
    if (!Number.isFinite(parsedLat) || !Number.isFinite(parsedLng) || parsedLat === 0 || parsedLng === 0) {
      return res.status(400).json({ success: false, message: 'Valid GPS coordinates are required' });
    }

    const riderId = req.user?._id || req.user?.id || null;
    const { pointMs, pointIso } = resolveValidPointTimestamp(recordedAt || ts);
    let order = null;
    let routeInfo = null;
    let remainingMins = null;
    let trackingStoppedForClosedOrder = false;

    let resolvedOrderId = orderId ? String(orderId).trim() : '';
    if (!resolvedOrderId && riderId) {
      const preRider = await getRiderDoc(riderId).catch(() => null);
      if (preRider?.lastLocation?.activeOrderId) {
        resolvedOrderId = String(preRider.lastLocation.activeOrderId).trim();
      }
    }

    if (resolvedOrderId) {
      order = await getOrderByIdFS(resolvedOrderId);
      const orderRiderId = String(order?.rider?.riderId || order?.rider?.id || '').trim();
      const orderRiderPhone = String(order?.rider?.phone || '').replace(/\D/g, '').slice(-10);
      const reqUserPhone = String(req.user?.phone || '').replace(/\D/g, '').slice(-10);
      const isDeclinedByRider =
        Array.isArray(order?.declinedBy) &&
        ((riderId && order.declinedBy.map(String).includes(String(riderId))) ||
          (reqUserPhone && order.declinedBy.map(String).includes(reqUserPhone)));
      const hasAssignedRider = Boolean(
        order?.rider && (order.rider.riderId || order.rider.id || order.rider.phone || order.rider.name)
      );
      const isAssignedToAnotherRider =
        Boolean(riderId) &&
        ((orderRiderId && orderRiderId !== String(riderId)) ||
          (!orderRiderId && orderRiderPhone && reqUserPhone && orderRiderPhone !== reqUserPhone));

      if (
        order &&
        (CLOSED_ORDER_STATUSES.has(order.status) ||
          !hasAssignedRider ||
          isDeclinedByRider ||
          isAssignedToAnotherRider)
      ) {
        // Stop updating or broadcasting active delivery GPS once completed, cancelled, rejected, unassigned, or reassigned
        order = null;
        resolvedOrderId = '';
        trackingStoppedForClosedOrder = true;
      } else if (order && !orderId && order.status !== 'Out for Delivery') {
        order = null; // Fallback activeOrderId only applies while Out for Delivery
      }

      if (order) {
        const orderDocId = order.id || order._id || resolvedOrderId;
        const publicOrderId = order.orderId || resolvedOrderId;
        const existingOrderGpsMs = order.rider?.lastLocationUpdatedAt
          ? new Date(order.rider.lastLocationUpdatedAt).getTime()
          : 0;
        const isNewestOrderFix = !Number.isFinite(existingOrderGpsMs) || pointMs >= existingOrderGpsMs;

        if (isNewestOrderFix) {
          const updatePayload = {
            'rider.lat': parsedLat,
            'rider.lng': parsedLng,
            'rider.lastLocationUpdatedAt': pointIso,
            updatedAt: pointIso,
          };

          if (order.status === 'Out for Delivery') {
            const custLat = Number(order.customer?.lat ?? order.deliveryAddress?.lat) || 23.3512;
            const custLng = Number(order.customer?.lng ?? order.deliveryAddress?.lng) || 85.3154;
            routeInfo = await getRoadDistanceAndDuration(
              { lat: parsedLat, lng: parsedLng },
              { lat: custLat, lng: custLng },
              { orderId: publicOrderId }
            );

            remainingMins = routeInfo.durationMinutes;
            updatePayload.remainingTransitMinutes = routeInfo.durationMinutes;
            updatePayload.etaStage =
              routeInfo.distanceKm <= 0.8 || routeInfo.durationMinutes <= 5 ? 'NEAR_DOORSTEP' : 'IN_TRANSIT';
            if (routeInfo.polyline) {
              updatePayload.routePolyline = routeInfo.polyline;
            }
          }

          await updateDoc('orders', orderDocId, updatePayload);
          if (typeof updateCachedOrderRiderLocation === 'function') {
            updateCachedOrderRiderLocation(orderDocId, publicOrderId, {
              lat: parsedLat,
              lng: parsedLng,
              lastLocationUpdatedAt: pointIso,
              remainingTransitMinutes: updatePayload.remainingTransitMinutes,
              etaStage: updatePayload.etaStage,
              routePolyline: updatePayload.routePolyline,
              updatedAt: pointIso,
            });
          }

          const io = getIO();
          if (io) {
            const locationPayload = {
              orderId: publicOrderId,
              riderId: riderId || order.rider?.riderId,
              latitude: parsedLat,
              longitude: parsedLng,
              lat: parsedLat,
              lng: parsedLng,
              eta: `${updatePayload.remainingTransitMinutes || order.remainingTransitMinutes || 12} mins`,
              etaMinutes: updatePayload.remainingTransitMinutes ?? order.remainingTransitMinutes ?? null,
              roadDistanceKm: routeInfo?.distanceKm ?? null,
              polyline: routeInfo?.polyline || order.routePolyline || '',
              timestamp: pointIso,
            };
            const rooms = new Set([`order:${publicOrderId}`]);
            if (orderDocId && orderDocId !== publicOrderId) rooms.add(`order:${orderDocId}`);
            rooms.forEach((room) => {
              io.to(room).emit('rider:location:update', locationPayload);
              io.to(room).emit('rider:location_changed', locationPayload);
            });
          }
        }
      }
    }

    const effectiveRiderId = riderId || order?.rider?.riderId;
    let riderDoc = null;
    let lastLocationUpdated = true;
    if (effectiveRiderId) {
      const trailRes = await recordRiderTrailPoint(effectiveRiderId, {
        lat: parsedLat,
        lng: parsedLng,
        orderId: order?.orderId || resolvedOrderId || null,
        event: 'ping',
        timestamp: pointIso,
      }).catch(() => null);
      riderDoc = trailRes?.rider || null;
      if (trailRes && trailRes.lastLocationUpdated === false) {
        lastLocationUpdated = false;
      }
    }

    const resolvedRiderStore = riderDoc?.storeId && riderDoc.storeId !== 'all' ? riderDoc.storeId : null;
    const resolvedOrderStore = order?.storeId && order.storeId !== 'all' ? order.storeId : null;
    const targetStoreIds = new Set();
    if (resolvedRiderStore) targetStoreIds.add(resolvedRiderStore);
    if (resolvedOrderStore) targetStoreIds.add(resolvedOrderStore);
    if (targetStoreIds.size === 0) targetStoreIds.add('S001');
    const primaryStoreId = resolvedOrderStore || resolvedRiderStore || 'S001';

    if (lastLocationUpdated) {
      emitStoreRiderLocation(Array.from(targetStoreIds), {
        riderId: effectiveRiderId ? String(effectiveRiderId) : null,
        riderName: riderDoc?.name || order?.rider?.name || 'Delivery Rider',
        storeId: primaryStoreId,
        orderId: order?.orderId || resolvedOrderId || null,
        lat: parsedLat,
        lng: parsedLng,
        latitude: parsedLat,
        longitude: parsedLng,
        etaMinutes: remainingMins,
        roadDistanceKm: routeInfo?.distanceKm ?? null,
        polyline: routeInfo?.polyline || order?.routePolyline || '',
        event: 'ping',
        timestamp: pointIso,
      });
    }

    res.status(200).json({
      success: true,
      message: trackingStoppedForClosedOrder
        ? 'Order tracking already stopped for closed order'
        : 'Location updated and live ETA recalculated',
      trackingStoppedForClosedOrder,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/rider/orders/:id/complete-delivery
 * Verify 4-digit OTP & record COD completion
 */
const completeDelivery = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { otp, cashReceived, cashCollected } = req.body;
    const received = cashReceived != null ? cashReceived : cashCollected;
    const riderId = req.user?._id || req.user?.id;

    const order = await getOrderByIdFS(id);
    if (!order) return res.status(404).json({ success: false, message: 'Order not found' });

    if (order.status === 'Cancelled') {
      return res.status(400).json({
        success: false,
        message: 'This order was cancelled and cannot be delivered.',
      });
    }

    if (order.status === 'Delivered') {
      return res.status(400).json({
        success: false,
        message: 'This order has already been completed and delivered.',
      });
    }

    const cleanEnteredOtp = (otp || '').toString().trim();
    const cleanStoredOtp = (order.deliveryOtp || '').toString().trim();

    if (!cleanStoredOtp || cleanEnteredOtp !== cleanStoredOtp) {
      return res.status(400).json({
        success: false,
        message: 'Invalid 4-digit delivery OTP code. Please ask the customer for the correct code shown in their app.',
      });
    }

    const updatePayload = {
      status: 'Delivered',
      deliveredAt: new Date().toISOString(),
      remainingTransitMinutes: 0,
      etaStage: 'DELIVERED',
      paymentStatus: 'Paid',
      updatedAt: new Date().toISOString(),
    };

    const orderAmount = Number(order.amount != null ? order.amount : order.totalAmount) || 0;
    let excessCash = 0;

    const isQrMethod = Boolean(order.paymentMethod && order.paymentMethod.toLowerCase().includes('qr'));
    const isDoorstepQr = req.body.paymentMode === 'qr' || isQrMethod;

    if (isDoorstepQr) {
      updatePayload.cashCollected = 0;
      updatePayload.paymentMethod = isQrMethod
        ? order.paymentMethod
        : 'UPI QR (Doorstep)';
      updatePayload.paymentStatus = 'Paid';
    } else if (order.paymentStatus === 'Paid' && (!received || Number(received) === 0)) {
      updatePayload.cashCollected = 0;
      updatePayload.paymentStatus = 'Paid';
    } else if (received != null) {
      const numCashReceived = Number(received);
      updatePayload.cashCollected = numCashReceived;
      if (numCashReceived > orderAmount) {
        excessCash = Math.round((numCashReceived - orderAmount) * 100) / 100;
        updatePayload.changeCreditedToWallet = excessCash;
      }
    } else if (order.paymentMethod && /cash|cod/i.test(order.paymentMethod) && !order.cashCollected) {
      updatePayload.cashCollected = orderAmount;
    }

    const orderDocId = order.id || order._id || id;
    await updateDoc('orders', orderDocId, updatePayload);

    // Auto-credit excess COD change to customer wallet if applicable
    if (excessCash > 0 && order.customer?.userId) {
      try {
        const customerUser = await getDoc('users', order.customer.userId);
        if (customerUser) {
          const currentBal = Number(customerUser.walletBalance) || 0;
          const newBal = Math.round((currentBal + excessCash) * 100) / 100;
          const nowStr = new Date().toISOString();

          await updateDoc('users', order.customer.userId, {
            walletBalance: newBal,
            updatedAt: nowStr,
          });

          const txnId = `txn_cod_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
          const transactionDoc = {
            id: txnId,
            _id: txnId,
            userId: order.customer.userId,
            type: 'Credit',
            source: 'COD_EXCESS_CHANGE',
            amount: excessCash,
            balanceAfter: newBal,
            description: `COD change for Order #${order.orderId || id} (Received: ₹${updatePayload.cashCollected}, Bill: ₹${orderAmount})`,
            orderId: order.orderId || id,
            status: 'Success',
            createdAt: nowStr,
          };
          await createDoc('wallet_transactions', txnId, transactionDoc);

          try {
            const { emitWalletUpdate } = require('../socket');
            emitWalletUpdate(order.customer.userId, newBal, transactionDoc);
          } catch (sockErr) {
            console.warn('[Socket] Wallet update emit warn:', sockErr.message);
          }

          // Push alert to customer informing wallet balance credit
          notificationService.sendToUser(order.customer.userId, {
            title: '₹' + excessCash + ' Added to Your Wallet',
            body: `Change for Order #${order.orderId || id} has been credited to your Teffe's wallet balance.`,
            data: {
              notificationType: 'WALLET_CREDIT',
              orderId: order.orderId || id,
              amount: String(excessCash),
            },
          }).catch((err) => console.warn('[FCM] Wallet credit push error:', err.message));
        }
      } catch (walletErr) {
        console.error('[COD Wallet Adjustment Error]:', walletErr);
      }
    }

    let isBatchComplete = true;
    let nextBatchOrder = null;

    if (order.batchId) {
      const db = getDb();
      const batchRef = db.collection('delivery_batches').doc(String(order.batchId).trim());
      const batchSnap = await batchRef.get();

      if (batchSnap.exists) {
        const bData = batchSnap.data();
        const actualOrderId = order.orderId || id;
        const completedList = Array.from(new Set([...(bData.completedOrderIds || []), actualOrderId]));
        const cancelledList = bData.cancelledOrderIds || [];
        const allOrderIds = bData.orderIds || [];

        const remainingIds = allOrderIds.filter((oid) => !completedList.includes(oid) && !cancelledList.includes(oid));

        if (remainingIds.length === 0) {
          isBatchComplete = true;
          await updateDoc('delivery_batches', order.batchId, {
            completedOrderIds: completedList,
            status: 'Completed',
            completedAt: new Date().toISOString(),
            activeOrderId: null,
            updatedAt: new Date().toISOString(),
          });
        } else {
          isBatchComplete = false;
          const nextOrderId = remainingIds[0];
          const nextSeq = allOrderIds.indexOf(nextOrderId) + 1;

          await updateDoc('delivery_batches', order.batchId, {
            completedOrderIds: completedList,
            activeOrderId: nextOrderId,
            currentSequence: nextSeq,
            updatedAt: new Date().toISOString(),
          });

          nextBatchOrder = await getOrderByIdFS(nextOrderId);
          if (nextBatchOrder) {
            const nextTargetId = nextBatchOrder.id || nextBatchOrder._id || nextOrderId;
            const nextUpdate = {
              etaStage: 'IN_TRANSIT',
              remainingTransitMinutes: 15,
              updatedAt: new Date().toISOString(),
            };
            await updateDoc('orders', nextTargetId, nextUpdate).catch((err) =>
              console.warn('[RiderController] Failed to advance next batch order etaStage:', err.message)
            );
            const updatedNext = { ...nextBatchOrder, ...nextUpdate };
            emitOrderStatusUpdate(nextBatchOrder.orderId || nextOrderId, updatedNext);

            if (nextBatchOrder.customer?.userId) {
              notificationService.sendToUser(nextBatchOrder.customer.userId, {
                title: 'Rider is On the Way',
                body: `Rider ${order.rider?.name || 'Partner'} is now heading to your doorstep with fresh cuts!`,
                data: {
                  notificationType: 'ORDER_STATUS',
                  orderId: nextBatchOrder.orderId || nextOrderId,
                  status: 'Out for Delivery',
                  clickAction: `/dashboard?orderId=${nextBatchOrder.orderId || nextOrderId}`,
                },
              }).catch((err) => console.warn('[FCM] Next batch stop customer alert error:', err.message));
            }
          }
        }
      }
    }

    if (riderId) {
      if (isBatchComplete) {
        await updateDoc('users', riderId, {
          riderStatus: 'Available',
          activeBatchId: null,
          'lastLocation.activeOrderId': null,
          updatedAt: new Date().toISOString(),
        });
      } else {
        await updateDoc('users', riderId, {
          riderStatus: 'On Delivery',
          ...(nextBatchOrder ? { 'lastLocation.activeOrderId': nextBatchOrder.orderId || nextBatchOrder.id } : {}),
          updatedAt: new Date().toISOString(),
        });

        if (nextBatchOrder) {
          notificationService.sendToRider(riderId, {
            title: 'Proceed to Next Delivery',
            body: `Stop completed! Next stop: Order #${nextBatchOrder.orderId || nextBatchOrder.id}.`,
            data: {
              notificationType: 'NEXT_BATCH_STOP',
              orderId: nextBatchOrder.orderId || nextBatchOrder.id,
              clickAction: `/rider/orders/${nextBatchOrder.orderId || nextBatchOrder.id}`,
            },
          }).catch((err) => console.warn('[FCM] Next stop push error:', err.message));
        }
      }
    }

    const updatedOrder = { ...order, ...updatePayload };
    emitOrderStatusUpdate(order.orderId || id, updatedOrder);

    const activeDeliveryRiderId = riderId || order.rider?.riderId;
    if (activeDeliveryRiderId) {
      const dropLat = Number(order.customer?.lat ?? order.deliveryAddress?.lat ?? order.rider?.lat);
      const dropLng = Number(order.customer?.lng ?? order.deliveryAddress?.lng ?? order.rider?.lng);
      if (Number.isFinite(dropLat) && Number.isFinite(dropLng) && dropLat !== 0 && dropLng !== 0) {
        const dropAddr =
          typeof order.customer?.address === 'string'
            ? order.customer.address
            : order.deliveryAddress?.formattedAddress || '';
        await recordRiderTrailPoint(activeDeliveryRiderId, {
          lat: dropLat,
          lng: dropLng,
          orderId: order.orderId || id,
          event: 'delivered',
          customerName: order.customer?.name || 'Customer',
          address: dropAddr,
          label: `Delivered #${order.orderId || id}`,
        }).catch(() => {});

        emitStoreRiderLocation(order.storeId || 'S001', {
          riderId: String(activeDeliveryRiderId),
          riderName: order.rider?.name || 'Delivery Rider',
          storeId: order.storeId || 'S001',
          orderId: order.orderId || id,
          lat: dropLat,
          lng: dropLng,
          latitude: dropLat,
          longitude: dropLng,
          event: 'delivered',
          timestamp: new Date().toISOString(),
        });
      }
    }

    // In-app payout notification for rider
    if (riderId) {
      const completeStoreDoc = await getStoreById(order.storeId || 'S001').catch(() => null);
      const fallbackBasePay = parseNonNegPayout(completeStoreDoc?.riderPayoutSettings?.baseDeliveryPay, 65);
      const deliveryEarning =
        order.riderEarning !== undefined &&
        order.riderEarning !== null &&
        Number.isFinite(Number(order.riderEarning))
          ? Number(order.riderEarning)
          : fallbackBasePay;
      const notifId = `notif_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      await createDoc('rider_notifications', notifId, {
        id: notifId,
        riderId: String(riderId),
        title: 'Delivery Payout Credited',
        body: `Payout of ₹${deliveryEarning.toFixed(2)} (+ ₹${order.tipAmount || 0} tip) credited for completed delivery #${order.orderId || id}.`,
        type: 'DELIVERY_PAYOUT',
        data: { orderId: order.orderId || id },
        isRead: false,
        createdAt: new Date().toISOString(),
      }).catch((err) => console.warn('[RiderNotification] Creation warning:', err.message));
    }

    // Push notification to customer on order delivery
    if (order.customer && order.customer.userId) {
      notificationService.sendToUser(order.customer.userId, {
        title: 'Order Delivered',
        body: `Your order #${order.orderId || id} has been delivered successfully. Thank you for ordering from Teffe's!`,
        data: {
          notificationType: 'ORDER_STATUS',
          orderId: order.orderId || id,
          status: 'Delivered',
          clickAction: `/dashboard?orderId=${order.orderId || id}`,
        },
      }).catch((err) => console.warn('[FCM] Delivered push error:', err.message));
    }

    // Dispatch AiSensy WhatsApp delivery notifications (Customer + Store Admin)
    whatsappService.notifyOrderDelivered(updatedOrder).catch((wErr) => {
      console.warn('[WhatsApp] completeDelivery dispatch warning:', wErr.message);
    });

    res.status(200).json({
      success: true,
      message: 'Order delivered and verified successfully.',
      order: updatedOrder,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/rider/earnings
 * Dynamic earnings breakdown calculated via:
 * Total = (Completed Trips × ₹65) + 100% Tips + Distance Incentives (₹15/trip) + Peak Surge (₹20/peak trip)
 */
const getEarnings = async (req, res, next) => {
  try {
    const riderId = req.user?._id || req.user?.id;
    const rider = await getRiderDoc(riderId);

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const startOfWeek = new Date();
    startOfWeek.setDate(startOfWeek.getDate() - 7);

    const allOrders = await getAllOrders();
    const rPhone = (rider?.phone || '').replace(/\D/g, '');

    const allDelivered = allOrders.filter((o) => {
      if (o.status !== 'Delivered') return false;
      const oRiderId = o.rider?.riderId || o.rider?.id;
      const oRiderPhone = (o.rider?.phone || '').replace(/\D/g, '');
      return (
        (oRiderId && String(oRiderId) === String(riderId)) ||
        (rPhone && oRiderPhone && rPhone === oRiderPhone)
      );
    });

    const todayOrders = allDelivered.filter((o) => new Date(o.deliveredAt || o.updatedAt) >= startOfToday);
    const weeklyOrders = allDelivered.filter((o) => new Date(o.deliveredAt || o.updatedAt) >= startOfWeek);

    const todayTips = todayOrders.reduce((sum, o) => sum + (Number(o.tipAmount) || 0), 0);
    const weeklyTips = weeklyOrders.reduce((sum, o) => sum + (Number(o.tipAmount) || 0), 0);

    const storeId = rider?.storeId || 'S001';
    const store = await getStoreById(storeId);
    const ratePerDelivery = store?.riderPayoutSettings?.baseDeliveryPay ?? 65;
    const rateDistanceIncentive = store?.riderPayoutSettings?.distanceIncentive ?? 15;
    const ratePeakSurge = store?.riderPayoutSettings?.peakHourSurge ?? 20;

    const basePay = todayOrders.length * ratePerDelivery;
    const distanceIncentive = todayOrders.length * rateDistanceIncentive;
    const peakSurge = todayOrders.filter((o) => isPeakHour(o.deliveredAt || o.updatedAt)).length * ratePeakSurge;
    const todayEarnings = basePay + distanceIncentive + peakSurge + todayTips;

    const weeklyBasePay = weeklyOrders.length * ratePerDelivery;
    const weeklyDistanceIncentive = weeklyOrders.length * rateDistanceIncentive;
    const weeklyPeakSurge = weeklyOrders.filter((o) => isPeakHour(o.deliveredAt || o.updatedAt)).length * ratePeakSurge;
    const weeklyEarnings = weeklyBasePay + weeklyDistanceIncentive + weeklyPeakSurge + weeklyTips;

    const cashInHand = await calculateRiderCashInHand(riderId, rider?.phone);

    res.status(200).json({
      success: true,
      todayEarnings,
      weeklyEarnings,
      basePay,
      distanceIncentive,
      peakSurge,
      tips: todayTips,
      todayTips,
      weeklyTips,
      cashInHand,
      payoutRates: {
        baseDeliveryPay: ratePerDelivery,
        distanceIncentive: rateDistanceIncentive,
        peakHourSurge: ratePeakSurge,
      },
      completedTodayCount: todayOrders.length,
      completedWeeklyCount: weeklyOrders.length,
      recentEarnings: allDelivered.slice(0, 20).map((o) => {
        const tripPeak = isPeakHour(o.deliveredAt || o.updatedAt);
        const tripEarning = ratePerDelivery + (Number(o.tipAmount) || 0) + rateDistanceIncentive + (tripPeak ? ratePeakSurge : 0);
        return {
          orderId: o.orderId || o.id,
          amount: o.amount,
          earning: tripEarning,
          tipAmount: Number(o.tipAmount) || 0,
          deliveredAt: o.deliveredAt || o.updatedAt,
          paymentMethod: o.paymentMethod,
          itemsCount: o.items?.length || 1,
        };
      }),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/rider/orders
 * Rider orders history
 */
const getOrders = async (req, res, next) => {
  try {
    const riderId = req.user?._id || req.user?.id;
    const rider = await getRiderDoc(riderId);
    const { filter } = req.query || {};
    const rPhone = (rider?.phone || '').replace(/\D/g, '');

    const allOrders = await getAllOrders();
    let orders = allOrders.filter((o) => {
      const oRiderId = o.rider?.riderId || o.rider?.id;
      const oRiderPhone = (o.rider?.phone || '').replace(/\D/g, '');
      return (
        (oRiderId && String(oRiderId) === String(riderId)) ||
        (rPhone && oRiderPhone && rPhone === oRiderPhone)
      );
    });

    if (filter === 'active') {
      orders = orders.filter((o) => ['Cutting', 'Ready', 'Out for Delivery'].includes(o.status));
    } else if (filter === 'completed') {
      orders = orders.filter((o) => o.status === 'Delivered');
    }

    const riderStoreId = rider?.storeId && rider.storeId !== 'all' ? rider.storeId : 'S001';
    const defaultStoreDoc = await getStoreById(riderStoreId).catch(() => null);
    const enrichedOrders = await Promise.all(
      orders.map(async (o) => {
        const stDoc =
          o.storeId && o.storeId !== riderStoreId
            ? await getStoreById(o.storeId).catch(() => defaultStoreDoc)
            : defaultStoreDoc;
        const copy = { ...o };
        delete copy.deliveryOtp;
        return enrichRiderOrder(copy, rider, stDoc);
      })
    );

    res.status(200).json({
      success: true,
      count: enrichedOrders.length,
      orders: enrichedOrders,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/rider/dispatch-support
 * Dynamic dispatch support details for the rider's assigned store
 */
const getDispatchSupport = async (req, res, next) => {
  try {
    const riderId = req.user?._id || req.user?.id;
    const rider = await getRiderDoc(riderId);
    if (!rider) return res.status(404).json({ success: false, message: 'Rider not found' });

    const storeId = rider.storeId || 'S001';
    const store = await getStoreById(storeId);
    const allStoreAdmins = await queryDocs('users', (ref) =>
      ref.where('role', '==', 'storeadmin')
    );
    const storeAdmin = allStoreAdmins.find((a) => a.storeId === storeId || a.storeId === 'all') || null;

    res.status(200).json({
      success: true,
      dispatchSupport: {
        storeId,
        storeName: store?.name || rider.storeName || "TeFFe's Store",
        storeAddress: store?.address || 'Harmu Road, Ranchi',
        storeAdminName: storeAdmin?.name || store?.admin || 'Store Admin',
        storeAdminPhone: storeAdmin?.phone || store?.phone || '+91 9779687955',
        storeAdminEmail: storeAdmin?.email || store?.adminEmail || 'dispatch@teffes.com',
        timings: store?.timings || '08:00 AM - 08:00 PM',
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/rider/remit-cash
 * Cash remittance deposit flow at hub counter
 */
const remitCash = async (req, res, next) => {
  try {
    const riderId = req.user?._id || req.user?.id;
    const rider = await getRiderDoc(riderId);
    if (!rider) return res.status(404).json({ success: false, message: 'Rider not found' });

    const { amount, notes } = req.body;
    const remitAmount = Number(amount);
    if (!remitAmount || remitAmount <= 0) {
      return res.status(400).json({ success: false, message: 'Please enter a valid deposit amount' });
    }

    const currentCashInHand = await calculateRiderCashInHand(riderId, rider.phone);
    if (remitAmount > currentCashInHand) {
      return res.status(400).json({
        success: false,
        message: `Entered amount ₹${remitAmount.toFixed(2)} exceeds your current Cash in Hand (₹${currentCashInHand.toFixed(2)})`,
      });
    }

    const storeId = rider.storeId || 'S001';
    const store = await getStoreById(storeId);
    const storeName = store?.name || rider.storeName || "TeFFe's Store Hub";

    const remittanceId = 'RMT-' + Date.now().toString().slice(-6) + Math.floor(Math.random() * 90 + 10);
    const remittanceDoc = {
      remittanceId,
      riderId: String(riderId),
      riderName: rider.name || 'Rider',
      riderPhone: rider.phone || '',
      storeId,
      storeName,
      amount: remitAmount,
      notes: notes || 'Cash remittance submitted at hub counter',
      status: 'Pending',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    await createDoc('remittances', remittanceId, remittanceDoc);

    const { getIO } = require('../socket');
    const io = getIO();
    if (io) {
      io.to(`store:${storeId}`).emit('rider:remittance:submitted', remittanceDoc);
    }

    res.status(200).json({
      success: true,
      message: `Deposit request for ₹${remitAmount.toFixed(2)} submitted successfully. Store counter will confirm receipt.`,
      remittance: remittanceDoc,
      cashInHand: currentCashInHand - remitAmount,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/rider/remittance-history
 * Rider cash remittance records
 */
const getRemittanceHistory = async (req, res, next) => {
  try {
    const riderId = req.user?._id || req.user?.id;
    const remittances = await queryDocs('remittances', (ref) =>
      ref.where('riderId', '==', String(riderId))
    );
    remittances.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

    res.status(200).json({
      success: true,
      count: remittances.length,
      remittances,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/rider/sos-alert
 * Trigger immediate emergency alert
 */
const triggerSosAlert = async (req, res, next) => {
  try {
    const riderId = req.user?._id || req.user?.id;
    const rider = await getRiderDoc(riderId);
    if (!rider) return res.status(404).json({ success: false, message: 'Rider not found' });

    const { lat, lng, activeOrderId, reason } = req.body;
    const alert = await triggerSosAlertFS({
      rider: { id: riderId, name: rider.name, phone: rider.phone, storeId: rider.storeId },
      lat: Number(lat) || 23.3441,
      lng: Number(lng) || 85.3096,
      activeOrderId,
      reason,
    });

    const store = await getStoreById(rider.storeId || 'S001');

    res.status(200).json({
      success: true,
      message: 'SOS Alert triggered. Store Dispatch team notified.',
      alert,
      emergencyContacts: {
        policeAmbulance: '112',
        dispatchManager: store?.phone || '+91 9779687955',
        storeName: store?.name || "TeFFe's Store Hub",
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/rider/notifications
 * Get dynamic in-app notifications
 */
const getNotifications = async (req, res, next) => {
  try {
    const riderId = String(req.user?._id || req.user?.id);
    let notifications = await queryDocs('rider_notifications', (ref) =>
      ref.where('riderId', '==', riderId)
    );

    if (notifications.length === 0) {
      const defaultNotifs = [
        {
          id: `notif_${Date.now()}_1`,
          riderId,
          title: 'Ranchi Teffe Store Shift Started',
          body: 'Good morning! Ranchi Central Hub is now taking peak orders. Keep your insulated delivery box ready.',
          type: 'HUB_ALERT',
          isRead: false,
          createdAt: new Date().toISOString(),
        },
        {
          id: `notif_${Date.now()}_2`,
          riderId,
          title: 'Safety Protocol Reminder',
          body: 'Always verify the 4-digit Delivery OTP directly from the customer before marking complete.',
          type: 'SAFETY_REMINDER',
          isRead: false,
          createdAt: new Date().toISOString(),
        },
      ];

      for (const n of defaultNotifs) {
        await createDoc('rider_notifications', n.id, n);
      }
      notifications = defaultNotifs;
    }

    notifications.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

    res.status(200).json({
      success: true,
      count: notifications.length,
      notifications,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PUT /api/rider/notifications/:id/read
 * Mark notification as read
 */
const markNotificationRead = async (req, res, next) => {
  try {
    const { id } = req.params;
    await updateDoc('rider_notifications', id, { isRead: true });
    res.status(200).json({ success: true, message: 'Notification marked as read' });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/rider/returns/:id/verify-otp
 * Rider verifies 4-digit reverse pickup OTP at customer doorstep
 */
const verifyReturnPickup = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { otp } = req.body;
    const { verifyReturnOtpAndComplete } = require('../services/firestore/return.firestore.service');

    const returnReq = await verifyReturnOtpAndComplete({
      requestId: id,
      returnOtp: otp,
      actorUser: req.user,
    });

    res.status(200).json({
      success: true,
      message: 'Reverse pickup completed, meat routed to waste inventory and customer refunded',
      returnRequest: returnReq,
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getDashboard,
  getDispatchSupport,
  toggleDuty,
  getAvailableOrders,
  acceptOrder,
  rejectOrder,
  confirmPickup,
  updateLocation,
  completeDelivery,
  verifyReturnPickup,
  getEarnings,
  getOrders,
  remitCash,
  getRemittanceHistory,
  triggerSosAlert,
  getNotifications,
  markNotificationRead,
};

