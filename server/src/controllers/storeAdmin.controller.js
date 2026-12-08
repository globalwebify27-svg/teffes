/**
 * Store Admin Controller (Pure Cloud Firestore Backend)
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
  getStoreOrders,
  getPaginatedOrders: getPaginatedOrdersFS,
  getOrderById: getOrderByIdFS,
  updateOrderStatus: updateOrderStatusFS,
  invalidateStoreOrdersCache,
} = require('../services/firestore/order.firestore.service');

const {
  getStoreInventory,
  getInventoryItem,
  updateInventoryItem: updateInventoryItemFS,
  getInventoryHistory: getInventoryHistoryFS,
  transferDefreezeToFreshTransactional,
  recordDamageWasteTransactional,
  calculateInventoryStatus,
  matchCartItemToInventory,
  getItemRequiredAmount,
} = require('../services/firestore/inventory.firestore.service');

const {
  getStoreDeliverySlots,
} = require('../services/firestore/deliverySlot.firestore.service');

const {
  getStoreReturnRequests,
  updateReturnStatus: updateReturnStatusFS,
  assignRiderToReturn: assignRiderToReturnFS,
  verifyReturnOtpAndComplete: verifyReturnOtpAndCompleteFS,
} = require('../services/firestore/return.firestore.service');

const {
  getStoreById,
  updateStore: updateStoreFS,
  createStore: createStoreFS,
} = require('../services/firestore/store.firestore.service');

const {
  getStoreRemittances: getStoreRemittancesFS,
  confirmRemittanceTransactional,
  calculateRiderCashInHand,
  submitRemittance,
} = require('../services/firestore/remittance.firestore.service');

const {
  filterAndAggregatePayments,
  generatePaymentsCsv,
} = require('../services/paymentLedger.service');

const notificationService = require('../services/notificationService');
const whatsappService = require('../services/whatsappService');
const { emitOrderStatusUpdate, emitInventoryUpdate, emitOrderCreated } = require('../socket');
const {
  getTodayISTDateString,
  formatShortISTDate,
  shiftYmd,
} = require('../utils/etaCalculator');

const {
  getStoreBatchConfig,
  updateStoreBatchConfig,
  evaluateRouteFeasibility,
  createDeliveryBatchTransactional,
} = require('../services/firestore/batch.firestore.service');

/**
 * Normalizes store ID (maps S002 ↔ S004 for Doranda hub)
 */
const resolveStoreId = (rawStoreId) => {
  if (!rawStoreId) return 'S001';
  const clean = String(rawStoreId).trim();
  if (clean === 'all') return 'S001';
  return (clean === 'S002' || clean === 'S004') ? 'S004' : clean;
};

const isCrossStoreOverrideAllowed = (req) => {
  const role = String(req.user?.role || '').toLowerCase();
  return role === 'superadmin' || role === 'admin' || req.user?.storeId === 'all';
};

const getEffectiveStoreId = (req) => {
  if (isCrossStoreOverrideAllowed(req)) {
    const chosen = req.query?.storeId || req.body?.storeId || req.user?.storeId || 'S001';
    return resolveStoreId(chosen);
  }
  // Store Admin is strictly bound to their authenticated JWT storeId
  return resolveStoreId(req.user?.storeId || 'S001');
};

/**
 * Safely parses any date/timestamp format from Firestore (Timestamp object, seconds, ISO string, Date) to milliseconds.
 */
const parseDateToMillis = (val) => {
  if (!val) return null;
  if (typeof val?.toDate === 'function') {
    try { return val.toDate().getTime(); } catch (_) {}
  }
  if (typeof val === 'object') {
    const s = val._seconds ?? val.seconds;
    if (typeof s === 'number') return s * 1000;
  }
  if (typeof val === 'number') return val;
  if (typeof val === 'string') {
    let t = new Date(val).getTime();
    if (!isNaN(t)) return t;

    // Normalize single-digit hours/minutes/seconds from legacy records e.g. T9:11:50 or T0:24:00
    let s = val.trim();
    s = s.replace(/T(\d):/, (m, h) => `T0${h}:`);
    s = s.replace(/:(\d):/, (m, min) => `:0${min}:`);
    s = s.replace(/:(\d)([^\d]|$)/, (m, sec, end) => `:0${sec}${end}`);

    // Handle DD/MM/YYYY or DD-MM-YYYY
    const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
    if (dmy) {
      s = `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}${s.slice(dmy[0].length)}`;
    }

    t = new Date(s).getTime();
    if (!isNaN(t)) return t;
  }
  if (val instanceof Date) {
    const t = val.getTime();
    if (!isNaN(t)) return t;
  }
  return null;
};

/**
 * Formats a timestamp into DD/MM/YYYY in Indian Standard Time (IST).
 */
const formatDDMMYYYY_IST = (dateInput) => {
  const ms = parseDateToMillis(dateInput);
  if (!ms) return '';
  const istDate = new Date(ms + (5.5 * 60 * 60 * 1000));
  const day = String(istDate.getUTCDate()).padStart(2, '0');
  const month = String(istDate.getUTCMonth() + 1).padStart(2, '0');
  const year = istDate.getUTCFullYear();
  return `${day}/${month}/${year}`;
};

/**
 * Calculates calendar days elapsed between an order and today in IST.
 * - Order placed today in IST -> 0
 * - Order placed yesterday in IST -> 1
 * - Order placed N calendar days ago in IST -> N
 */
const getCalendarDaysSinceOrderIST = (orderDateInput, refNowMs = Date.now()) => {
  const orderMs = parseDateToMillis(orderDateInput);
  if (!orderMs) return null;

  const orderIST = new Date(orderMs + (5.5 * 60 * 60 * 1000));
  const orderDayStartMs = Date.UTC(orderIST.getUTCFullYear(), orderIST.getUTCMonth(), orderIST.getUTCDate());

  const nowIST = new Date(refNowMs + (5.5 * 60 * 60 * 1000));
  const nowDayStartMs = Date.UTC(nowIST.getUTCFullYear(), nowIST.getUTCMonth(), nowIST.getUTCDate());

  const diffDays = Math.round((nowDayStartMs - orderDayStartMs) / (24 * 60 * 60 * 1000));
  return Math.max(0, diffDays);
};

/**
 * Resolves the operational delivery date for an order in YYYY-MM-DD IST format.
 * If order was placed after 8PM, or during half-day / holiday cutoff, or explicitly marked
 * for next-day delivery, it is credited to the date it is SCHEDULED TO BE DELIVERED.
 */
const getOrderDeliveryDateIST = (order) => {
  if (!order) return '';

  // 1. Explicit scheduled delivery date (YYYY-MM-DD)
  if (order.scheduledDeliveryDate && typeof order.scheduledDeliveryDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(order.scheduledDeliveryDate)) {
    return order.scheduledDeliveryDate;
  }

  // 2. targetDeliveryTime converted to IST date string
  const targetMs = parseDateToMillis(order.targetDeliveryTime);
  if (targetMs) {
    const istMs = targetMs + (5.5 * 60 * 60 * 1000);
    return new Date(istMs).toISOString().slice(0, 10);
  }

  // 3. Fallback to createdAt / created_at / orderDate + next-day detection
  const createdMs = parseDateToMillis(order.createdAt || order.created_at || order.orderDate);
  if (createdMs) {
    const slot = String(order.deliverySlot || '').toLowerCase();
    const isNextDay = Boolean(
      order.isNextDayOrder ||
      slot.includes('tomorrow') ||
      slot.includes('next-day') ||
      slot.includes('9:00 am')
    );
    const istMs = createdMs + (5.5 * 60 * 60 * 1000) + (isNextDay ? 24 * 60 * 60 * 1000 : 0);
    return new Date(istMs).toISOString().slice(0, 10);
  }

  return '';
};

/**
 * Checks if an order's scheduled delivery date matches the chosen time range.
 */
const isOrderInDateRange = (order, timeRange = 'all', customStart = '', customEnd = '') => {
  const mode = String(timeRange || 'all').toLowerCase();
  if (mode === 'all') return true;

  const deliveryDate = getOrderDeliveryDateIST(order);
  // If an order has no identifiable delivery date, do NOT include it in specific date filters like 'today'
  if (!deliveryDate) return false;

  const todayIST = getTodayISTDateString();

  const getPastDateIST = (daysAgo) => {
    const todayMs = new Date(todayIST + 'T00:00:00Z').getTime();
    return new Date(todayMs - (daysAgo * 24 * 60 * 60 * 1000)).toISOString().slice(0, 10);
  };

  switch (mode) {
    case 'today':
      return deliveryDate === todayIST;
    case 'last7days':
      return deliveryDate >= getPastDateIST(6) && deliveryDate <= todayIST;
    case 'last30days':
      return deliveryDate >= getPastDateIST(29) && deliveryDate <= todayIST;
    case 'last90days':
      return deliveryDate >= getPastDateIST(89) && deliveryDate <= todayIST;
    case 'last12months':
      return deliveryDate >= getPastDateIST(365) && deliveryDate <= todayIST;
    case 'custom':
      if (customStart && customEnd) {
        return deliveryDate >= customStart && deliveryDate <= customEnd;
      }
      if (customStart) return deliveryDate >= customStart;
      if (customEnd) return deliveryDate <= customEnd;
      return true;
    case 'all':
    default:
      return true;
  }
};

/**
 * GET /api/store-admin/dashboard
 * Store Admin KPI summary & latest orders with operational delivery date filtering
 */
const getDashboardOverview = async (req, res, next) => {
  try {
    const storeId = getEffectiveStoreId(req);
    const timeRange = (req.query?.timeRange || req.query?.filter || 'all').toLowerCase();
    const customStart = req.query?.startDate || '';
    const customEnd = req.query?.endDate || '';
    const includeMigrated = req.query?.includeMigrated === 'true' || req.query?.includeMigrated === true;

    const [orders, allRiders] = await Promise.all([
      getStoreOrders(storeId, null, { includeMigrated }),
      queryDocs('users', (ref) => ref.where('role', '==', 'rider')),
    ]);

    // Authoritative date filtering based on operational delivery date
    const filteredOrders = orders.filter((o) => isOrderInDateRange(o, timeRange, customStart, customEnd));

    const totalOrdersCount = filteredOrders.length;
    const totalRevenue = filteredOrders
      .filter((o) => o.status !== 'Cancelled' && o.status !== 'Rejected')
      .reduce((sum, o) => sum + (Number(o.amount || o.totalAmount || 0)), 0);

    const pendingOrdersCount = filteredOrders.filter((o) =>
      ['Pending', 'Cutting', 'Ready', 'Out for Delivery'].includes(o.status)
    ).length;

    const completedOrdersCount = filteredOrders.filter((o) =>
      o.status === 'Delivered' || o.status === 'Completed'
    ).length;

    const totalRidersCount = allRiders.length;
    const activeRidersCount = allRiders.filter((r) => r.isActive !== false && (!r.storeId || resolveStoreId(r.storeId) === storeId)).length;

    // Formatted Indian revenue string
    const formattedRevenue = new Intl.NumberFormat('en-IN', {
      maximumFractionDigits: 1,
      minimumFractionDigits: 0,
    }).format(totalRevenue);

    // Backend-side pagination for Latest Incoming Orders (50 items per page by default)
    const page = Math.max(1, parseInt(req.query?.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query?.limit, 10) || 50));
    const offset = (page - 1) * limit;
    const totalPages = Math.ceil(totalOrdersCount / limit) || 1;
    const pagedOrders = filteredOrders.slice(offset, offset + limit);

    const kpis = [
      {
        icon: 'receipt_long',
        label: 'Total orders',
        value: `${totalOrdersCount}`,
        sub: timeRange === 'today' ? "Today's placed orders" : timeRange === 'all' ? "All time placed orders" : 'In selected period',
        color: '#1e3a8a',
        tab: 'orders',
        hasInfo: true,
        infoText: 'Total orders scheduled for delivery in selected date range',
      },
      {
        icon: 'payments',
        label: 'Total revenue',
        value: `₹${formattedRevenue}`,
        sub: 'Excluding cancellations',
        color: '#047857',
        tab: 'orders',
        hasInfo: true,
        infoText: 'Gross revenue of valid orders in selected date range',
      },
      {
        icon: 'pending_actions',
        label: 'Total pending orders',
        value: `${pendingOrdersCount}`,
        sub: 'Pending, Cutting, Ready & In Transit',
        color: '#b45309',
        tab: 'orders',
        hasInfo: true,
        infoText: 'Orders currently awaiting cutting, packaging or doorstep delivery',
      },
      {
        icon: 'check_circle',
        label: 'Total completed orders',
        value: `${completedOrdersCount}`,
        sub: 'Successfully delivered',
        color: '#059669',
        tab: 'orders',
        hasInfo: true,
        infoText: 'Orders successfully delivered in selected date range',
      },
      {
        icon: 'two_wheeler',
        label: 'Total riders',
        value: `${totalRidersCount}`,
        sub: `${activeRidersCount} active on field`,
        color: '#0284c7',
        tab: 'riders',
        hasInfo: true,
        infoText: 'Total delivery fleet partners registered in system',
      },
    ];

    res.status(200).json({
      success: true,
      storeId,
      timeRange,
      kpis,
      statusBreakdown: {
        all: totalOrdersCount,
        new: filteredOrders.filter((o) => o.status === 'Pending').length,
        cutting: filteredOrders.filter((o) => o.status === 'Cutting').length,
        ready: filteredOrders.filter((o) => o.status === 'Ready').length,
        inTransit: filteredOrders.filter((o) => o.status === 'Out for Delivery').length,
        completed: completedOrdersCount,
        others: filteredOrders.filter((o) => o.status === 'Cancelled' || o.status === 'Rejected').length,
      },
      latestOrders: pagedOrders,
      pagination: {
        page,
        pageSize: limit,
        totalItems: totalOrdersCount,
        totalPages,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/store-admin/orders
 * Retrieve orders for store admin (with server-side pagination, status, area, and date filtering)
 */
const getOrders = async (req, res, next) => {
  try {
    const storeId = getEffectiveStoreId(req);
    const { status, area, date, page, limit } = req.query || {};

    const pageNum = page !== undefined ? Math.max(1, parseInt(page, 10) || 1) : null;
    const limitNum = limit !== undefined ? Math.min(100, Math.max(1, parseInt(limit, 10) || 50)) : null;

    // Retrieve store orders using the cache and only non-migrated live orders (TEF- prefix)
    let allStoreOrders = await getStoreOrders(storeId);
    allStoreOrders = allStoreOrders.filter((o) => !o.isMigrated);

    // Extract available areas from all store orders for dropdown filter
    const set = new Set();
    allStoreOrders.forEach((o) => {
      const addr = o.shippingAddress?.address || o.customer?.address || '';
      const pincode = o.shippingAddress?.pincode || o.customer?.pincode;
      if (pincode) set.add(String(pincode));
      const knownLocalities = ["Kishore Ganj", "Doranda", "Harmu", "Lalpur", "Argora", "Booty More", "Kantatoli", "Ratu Road", "Bariatu", "Morabadi", "Hinoo"];
      knownLocalities.forEach((loc) => {
        if (addr.toLowerCase().includes(loc.toLowerCase())) {
          set.add(loc);
        }
      });
    });
    const availableAreas = Array.from(set).sort();

    // Filter by status (supports single status or comma-separated list like "Ready,Out for Delivery")
    let filtered = allStoreOrders;
    if (status && status !== 'All' && status !== 'all') {
      const allowedStatuses = status.split(',').map((s) => s.trim().toLowerCase());
      filtered = filtered.filter((o) => allowedStatuses.includes(String(o.status || '').trim().toLowerCase()));
    }

    // Filter by area
    if (area && area !== 'All' && area !== 'all') {
      const target = area.trim().toLowerCase();
      filtered = filtered.filter((o) => {
        const addr = (o.shippingAddress?.address || o.customer?.address || '').toLowerCase();
        const pin = String(o.shippingAddress?.pincode || o.customer?.pincode || '');
        return addr.includes(target) || pin.includes(target);
      });
    }

    // Filter by date
    if (date && date.trim()) {
      const targetDate = date.trim();
      filtered = filtered.filter((o) => {
        let deliveryDate = o.scheduledDeliveryDate;
        if (!deliveryDate && o.targetDeliveryTime) {
          try {
            const dt = new Date(o.targetDeliveryTime);
            if (!isNaN(dt.getTime())) {
              const istMs = dt.getTime() + (5.5 * 60 * 60 * 1000);
              deliveryDate = new Date(istMs).toISOString().slice(0, 10);
            }
          } catch (_) {}
        }
        if (!deliveryDate && o.createdAt) {
          try {
            const dt = new Date(o.createdAt);
            if (!isNaN(dt.getTime())) {
              const slot = String(o.deliverySlot || '').toLowerCase();
              const isNextDay = Boolean(
                o.isNextDayOrder ||
                slot.includes('tomorrow') ||
                slot.includes('next-day') ||
                slot.includes('9:00 am')
              );
              const istMs = dt.getTime() + (5.5 * 60 * 60 * 1000) + (isNextDay ? 24 * 60 * 60 * 1000 : 0);
              deliveryDate = new Date(istMs).toISOString().slice(0, 10);
            }
          } catch (_) {}
        }
        return deliveryDate === targetDate;
      });
    }

    const totalCount = filtered.length;

    if (pageNum !== null || limitNum !== null) {
      const actualPage = pageNum || 1;
      const actualLimit = limitNum || 50;
      const totalPages = Math.ceil(totalCount / actualLimit) || 1;
      const offset = (actualPage - 1) * actualLimit;
      const pagedOrders = filtered.slice(offset, offset + actualLimit);

      return res.status(200).json({
        success: true,
        count: pagedOrders.length,
        totalCount,
        page: actualPage,
        pageSize: actualLimit,
        totalPages,
        availableAreas,
        orders: pagedOrders,
      });
    }

    res.status(200).json({
      success: true,
      count: filtered.length,
      totalCount,
      availableAreas,
      orders: filtered,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PATCH /api/store-admin/orders/:id/status
 * Advance order status in the pipeline
 */
const updateOrderStatus = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    const validStages = ['Pending', 'Cutting', 'Ready', 'Out for Delivery', 'Delivered', 'Cancelled'];
    if (!validStages.includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid order status' });
    }

    const order = await getOrderByIdFS(id);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    // Store isolation guard: Store Admin can only update orders belonging to their assigned store
    if (!isCrossStoreOverrideAllowed(req) && order.storeId) {
      const adminStoreId = getEffectiveStoreId(req);
      if (resolveStoreId(order.storeId) !== adminStoreId) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden: Store Admin can only update orders belonging to their own store.',
        });
      }
    }

    // Terminal status guard: Do not allow reviving Cancelled, Rejected, or Delivered orders
    if (['Cancelled', 'Rejected', 'Delivered'].includes(order.status) && status !== order.status) {
      return res.status(409).json({
        success: false,
        code: 'ORDER_TERMINAL_STATUS',
        message: `Order #${order.orderId || id} is already ${order.status} and cannot be moved to ${status}.`,
      });
    }

    // Safeguard: Delivery orders cannot be marked Out for Delivery without an assigned rider
    if (status === 'Out for Delivery' && order.fulfillmentType !== 'pickup' && !order.pickupMode) {
      const hasRider = Boolean(order.rider?.riderId || (order.rider?.name && order.rider.name.trim().length > 0));
      if (!hasRider) {
        return res.status(400).json({
          success: false,
          message: 'Cannot mark order Out for Delivery without assigning a delivery partner. Please assign a rider.',
        });
      }
    }

    const cancelReason = req.body?.reason ? String(req.body.reason).trim() : '';
    const updatedResult = await updateOrderStatusFS(id, status, {
      id: req.user?._id || req.user?.id,
      name: req.user?.name || 'Store Admin',
      role: req.user?.role || 'storeadmin',
    }, cancelReason);

    const updatedOrder = updatedResult.order || order;
    updatedOrder.status = status;

    if (status === 'Cancelled' && cancelReason) {
      await updateDoc('orders', id, { cancellationReason: cancelReason, updatedAt: new Date().toISOString() }).catch(() => {});
      updatedOrder.cancellationReason = cancelReason;
    }

    if (status === 'Out for Delivery' && !updatedOrder.deliveryOtp && updatedOrder.fulfillmentType !== 'pickup') {
      const generatedOtp = Math.floor(1000 + Math.random() * 9000).toString();
      await updateDoc('orders', id, { deliveryOtp: generatedOtp }).catch(() => {});
      updatedOrder.deliveryOtp = generatedOtp;
    }

    emitOrderStatusUpdate(id, updatedOrder);

    // Reconcile batch and rider quota when an order is marked Delivered or Cancelled
    if (status === 'Delivered' || status === 'Cancelled') {
      try {
        const orderIdVal = order.orderId || id;
        const batchId = order.batchId || updatedOrder.batchId;
        const riderId = order.rider?.riderId || order.rider?.id || updatedOrder.rider?.riderId;

        if (batchId) {
          const batchDoc = await getDoc('delivery_batches', String(batchId).trim());
          if (batchDoc) {
            const completedList = Array.from(new Set([
              ...(batchDoc.completedOrderIds || []),
              ...(status === 'Delivered' ? [id, orderIdVal] : []),
            ]));
            const cancelledList = Array.from(new Set([
              ...(batchDoc.cancelledOrderIds || []),
              ...(status === 'Cancelled' ? [id, orderIdVal] : []),
            ]));
            const allOrderIds = batchDoc.orderIds || [];
            const remaining = allOrderIds.filter(
              (oid) => !completedList.includes(oid) && !cancelledList.includes(oid)
            );

            const batchPatch = {
              completedOrderIds: completedList,
              cancelledOrderIds: cancelledList,
              updatedAt: new Date().toISOString(),
            };

            let isBatchDone = false;
            if (remaining.length === 0) {
              isBatchDone = true;
              batchPatch.status = 'Completed';
              batchPatch.completedAt = new Date().toISOString();
              batchPatch.activeOrderId = null;
            } else if (batchDoc.activeOrderId === id || batchDoc.activeOrderId === orderIdVal) {
              batchPatch.activeOrderId = remaining[0];
              batchPatch.currentSequence = allOrderIds.indexOf(remaining[0]) + 1;
            }

            await updateDoc('delivery_batches', String(batchId).trim(), batchPatch).catch(() => {});

            const targetRiderId = riderId || batchDoc.riderId;
            if (isBatchDone && targetRiderId) {
              await updateDoc('users', String(targetRiderId).trim(), {
                riderStatus: 'Available',
                activeBatchId: null,
                currentOrderId: null,
                updatedAt: new Date().toISOString(),
              }).catch(() => {});
              await updateDoc('riders', String(targetRiderId).trim(), {
                riderStatus: 'Available',
                activeBatchId: null,
                currentOrderId: null,
                updatedAt: new Date().toISOString(),
              }).catch(() => {});
            }
          }
        } else if (riderId) {
          const activeOrders = await queryDocs('orders', (ref) =>
            ref.where('rider.riderId', '==', String(riderId).trim()).where('status', '==', 'Out for Delivery')
          );
          const stillActive = (activeOrders || []).filter((o) => (o.id !== id && o.orderId !== orderIdVal));
          if (stillActive.length === 0) {
            await updateDoc('users', String(riderId).trim(), {
              riderStatus: 'Available',
              activeBatchId: null,
              currentOrderId: null,
              updatedAt: new Date().toISOString(),
            }).catch(() => {});
            await updateDoc('riders', String(riderId).trim(), {
              riderStatus: 'Available',
              activeBatchId: null,
              currentOrderId: null,
              updatedAt: new Date().toISOString(),
            }).catch(() => {});
          }
        }
      } catch (syncErr) {
        console.warn('[StoreAdmin] Batch/Rider reconcile on status update warning:', syncErr.message);
      }
    }

    // Push notification to customer on status update
    if (order.customer && order.customer.userId) {
      const titles = {
        Cutting: 'Meat Cutting Started',
        Ready: order.fulfillmentType === 'pickup' ? 'Order Ready for Pickup' : 'Order Packed & Ready',
        'Out for Delivery': 'Out for Delivery',
        Delivered: 'Order Delivered',
        Cancelled: 'Order Cancelled',
      };
      const bodies = {
        Cutting: `Our team is preparing your fresh cuts for order #${order.orderId || id}.`,
        Ready: order.fulfillmentType === 'pickup'
          ? `Your order #${order.orderId || id} is packed and ready for takeaway at the store counter.`
          : `Order #${order.orderId || id} is packed and awaiting rider dispatch.`,
        'Out for Delivery': `Your order #${order.orderId || id} is on the way to your address!`,
        Delivered: `Your order #${order.orderId || id} has been delivered. Thank you for choosing Teffe's!`,
        Cancelled: cancelReason
          ? `Order #${order.orderId || id} was cancelled: ${cancelReason}`
          : `Your order #${order.orderId || id} has been cancelled.`,
      };

      if (titles[status]) {
        notificationService.sendToUser(order.customer.userId, {
          title: titles[status],
          body: bodies[status],
          data: {
            notificationType: 'ORDER_STATUS',
            orderId: order.orderId || id,
            status,
            reason: cancelReason || '',
            clickAction: `/dashboard?orderId=${order.orderId || id}`,
          },
        }).catch((err) => console.warn('[FCM] Status notification error:', err.message));
      }
    }

    // Dispatch AiSensy WhatsApp delivery notifications ONLY when genuinely transitioning into Delivered
    if (status === 'Delivered' && updatedResult.previousStatus !== 'Delivered') {
      whatsappService.notifyOrderDelivered(updatedOrder).catch((wErr) => {
        console.warn('[WhatsApp] StoreAdmin Delivered dispatch warning:', wErr.message);
      });
    }

    res.status(200).json({
      success: true,
      message: `Order status advanced to ${status}`,
      order: updatedOrder,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/store-admin/orders/:id/delay-prep
 * Extend prep time if rush occurs at butchery counter
 */
const delayPrepTime = async (req, res, next) => {
  try {
    const { id } = req.params;
    const extraMinutes = Number(req.body.extraMinutes);

    if (!extraMinutes || isNaN(extraMinutes) || extraMinutes <= 0) {
      return res.status(400).json({ success: false, message: 'extraMinutes must be a positive number (e.g. 10, 20, 30, 60).' });
    }

    const order = await getOrderByIdFS(id);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    // Store isolation guard: Store Admin can only update orders belonging to their assigned store
    if (!isCrossStoreOverrideAllowed(req) && order.storeId) {
      const adminStoreId = getEffectiveStoreId(req);
      if (resolveStoreId(order.storeId) !== adminStoreId) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden: Store Admin can only update orders belonging to their own store.',
        });
      }
    }

    // Status guard: Cannot delay if already delivered or cancelled
    if (order.status === 'Delivered' || order.status === 'Cancelled') {
      return res.status(400).json({
        success: false,
        message: `Cannot delay preparation because order is already ${order.status}.`,
      });
    }

    const docId = order.id || order._id || id;
    const newPrepTime = (order.prepTimeMinutes || 25) + extraMinutes;
    const currentTarget = order.targetDeliveryTime ? new Date(order.targetDeliveryTime).getTime() : Date.now();
    const newTarget = new Date(currentTarget + extraMinutes * 60 * 1000).toISOString();
    const now = new Date().toISOString();

    await updateDoc('orders', docId, {
      prepTimeMinutes: newPrepTime,
      targetDeliveryTime: newTarget,
      updatedAt: now,
    });
    invalidateStoreOrdersCache(order.storeId || storeId);

    order.prepTimeMinutes = newPrepTime;
    order.targetDeliveryTime = newTarget;
    order.updatedAt = now;

    // Send push notification to customer informing them of the delay
    const customerUserId = order.customer?.userId || order.userId;
    if (customerUserId) {
      let formattedEta = '';
      try {
        formattedEta = new Date(newTarget).toLocaleTimeString('en-IN', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: true,
        });
      } catch (_) {}

      notificationService.sendToUser(customerUserId, {
        title: 'Order Preparation Delay',
        body: `Our butchery counter added +${extraMinutes} mins for fresh cutting. New estimated delivery: ${formattedEta || 'Updated'}.`,
        data: {
          notificationType: 'ORDER_DELAY',
          orderId: order.orderId || id,
          extraMinutes: String(extraMinutes),
          newTargetDeliveryTime: newTarget,
        },
      }).catch((err) => console.warn('[FCM] Delay push error:', err.message));
    }

    emitOrderStatusUpdate(order.orderId || id, order);
    if (docId !== (order.orderId || id)) {
      emitOrderStatusUpdate(docId, order);
    }

    res.status(200).json({
      success: true,
      message: `Prep time extended by +${extraMinutes} mins. New customer ETA updated.`,
      order,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PATCH /api/store-admin/orders/:id/modify-items
 * Modify items, weight, quantity or piece count in an active order
 */
const modifyOrderItems = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { items: newItems, reason } = req.body;

    if (!newItems || !Array.isArray(newItems) || newItems.length === 0) {
      return res.status(400).json({ success: false, message: 'Updated items array cannot be empty.' });
    }

    const order = await getOrderByIdFS(id);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found.' });
    }

    // Guard: Only allow modifications while still in store preparation
    const currentStatus = String(order.status || 'Pending').toLowerCase();
    const allowedStatuses = ['pending', 'cutting', 'ready'];
    if (!allowedStatuses.includes(currentStatus)) {
      return res.status(400).json({
        success: false,
        message: `Cannot modify items because order is already in "${order.status}" stage.`,
      });
    }

    const docId = order.id || order._id || id;

    // Authoritative calculation of new items array and subtotal
    let newSubtotal = 0;
    const processedItems = newItems.map((item) => {
      const qty = Math.max(1, Number(item.quantity) || 1);
      const unitPrice = Math.max(0, Number(item.itemPrice ?? item.price ?? 0));
      const lineTotal = Math.round(unitPrice * qty);
      newSubtotal += lineTotal;

      const resolvedWeight = item.netWeight || item.weight || '';
      const prevItem = Array.isArray(order.items)
        ? order.items.find((oi) => oi.name === item.name || (oi.productId && oi.productId === (item.productId || item.id)))
        : null;

      return {
        productId: item.productId || item.id || '',
        name: item.name || 'Cut Item',
        price: unitPrice,
        quantity: qty,
        netWeight: resolvedWeight,
        weight: resolvedWeight,
        image: item.image || prevItem?.image || '',
        isModified: Boolean(item.isModified),
        notes: item.notes || '',
      };
    });

    const deliveryFee = Number(order.deliveryFee) || 0;
    const expressFee = Number(order.expressFee) || 0;
    const tip = Number(order.tip || order.tipAmount) || 0;

    let manualDiscount = Number(order.manualDiscount) || 0;
    if (req.body.manualDiscount !== undefined && req.body.manualDiscount !== null && req.body.manualDiscount !== '') {
      manualDiscount = Math.max(0, Number(req.body.manualDiscount) || 0);
    }
    const couponDiscount = Number(order.couponDiscount ?? (order.coupon ? order.discountAmount : 0)) || 0;
    const finalDiscountAmount = req.body.discountAmount !== undefined && req.body.discountAmount !== null && req.body.discountAmount !== ''
      ? Math.max(0, Number(req.body.discountAmount) || 0)
      : (couponDiscount + manualDiscount);

    const newGrandTotal = Math.max(0, newSubtotal + deliveryFee + expressFee + tip - finalDiscountAmount);
    // Preserve true initial amount even across multiple modifications
    const originalAmount = Number(order.originalAmount != null ? order.originalAmount : (order.amount ?? order.totalAmount ?? 0));

    // Build human-readable item summary for KOT and dashboard
    const itemSummary = processedItems
      .map((it) => `${it.name}${it.netWeight ? ` (${it.netWeight})` : ''} ×${it.quantity}`)
      .join(', ');

    const now = new Date().toISOString();
    const updatePayload = {
      items: processedItems,
      itemSummary,
      subtotal: newSubtotal,
      itemsSubtotal: newSubtotal,
      deliveryFee,
      discountAmount: finalDiscountAmount,
      manualDiscount,
      couponDiscount,
      amount: newGrandTotal,
      totalAmount: newGrandTotal,
      isModified: true,
      modifiedAt: now,
      modificationReason: reason || 'Customer requested quantity/weight adjustment on call',
      updatedAt: now,
    };

    // If order was paid online, preserve record of original payment and track extra balance due
    const isOnlinePrepaid = order.paymentStatus === 'Paid' && (
      order.paymentMethod?.toLowerCase().includes('online') ||
      order.paymentMethod?.toLowerCase().includes('payu') ||
      order.paymentMethod?.toLowerCase().includes('razorpay') ||
      order.paymentMethod?.toLowerCase().includes('upi') ||
      order.paymentMethod?.toLowerCase().includes('wallet')
    );

    if (isOnlinePrepaid) {
      const additionalDue = Math.max(0, newGrandTotal - originalAmount);
      updatePayload.originalAmount = originalAmount;
      updatePayload.additionalAmountDue = additionalDue;
      updatePayload.additionalPaymentStatus = additionalDue > 0 ? 'Pending Collection on Delivery' : 'Settled';
    }

    await updateDoc('orders', docId, updatePayload);
    invalidateStoreOrdersCache(order.storeId || storeId);

    const updatedOrder = {
      ...order,
      ...updatePayload,
    };

    // Notify customer about the order revision
    const customerUserId = order.customer?.userId || order.userId;
    if (customerUserId) {
      notificationService.sendToUser(customerUserId, {
        title: 'Order Items Revised',
        body: `Your order #${order.orderId || id} has been updated. New Total: ₹${newGrandTotal}.`,
        data: {
          notificationType: 'ORDER_MODIFIED',
          orderId: order.orderId || id,
          newAmount: String(newGrandTotal),
        },
      }).catch((err) => console.warn('[FCM] Order modified push error:', err.message));
    }

    // Real-time WebSocket emission to all devices and store room
    emitOrderStatusUpdate(order.orderId || id, updatedOrder);
    if (docId !== (order.orderId || id)) {
      emitOrderStatusUpdate(docId, updatedOrder);
    }

    res.status(200).json({
      success: true,
      message: 'Order items and bill successfully updated.',
      order: updatedOrder,
    });
  } catch (error) {
    next(error);
  }
};

const generateOrderId = () => {
  return 'TEF-' + Date.now().toString().slice(-6) + Math.floor(Math.random() * 1000).toString().padStart(3, '0');
};

/**
 * POST /api/store-admin/orders/create-manual
 * Create an order directly by Store Admin (Self / Phone / Walk-in / Direct message)
 */
const createManualOrder = async (req, res, next) => {
  try {
    const storeId = getEffectiveStoreId(req);
    const {
      customerName,
      customerPhone,
      customerEmail,
      shippingAddress,
      pickupMode,
      fulfillmentType,
      items,
      paymentMethod,
      paymentStatus,
      deliverySlot,
      prepTimeMinutes,
      notes,
    } = req.body;

    if (!customerPhone || typeof customerPhone !== 'string' || customerPhone.replace(/\D/g, '').length < 10) {
      return res.status(400).json({
        success: false,
        message: 'Valid 10-digit customer phone number is required',
      });
    }

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Order items cannot be empty',
      });
    }

    const cleanPhone = customerPhone.replace(/\D/g, '').slice(-10);
    const rawCustomerName = typeof customerName === 'string' ? customerName.trim() : '';
    if (!rawCustomerName) {
      return res.status(400).json({
        success: false,
        message: 'Customer name is mandatory to place an order',
      });
    }
    if (rawCustomerName.length < 2) {
      return res.status(400).json({
        success: false,
        message: 'Customer name must be at least 2 characters',
      });
    }
    const finalCustomerName = rawCustomerName;
    const isPickup = Boolean(
      pickupMode === true ||
      fulfillmentType === 'pickup' ||
      (typeof deliverySlot === 'string' && deliverySlot.toLowerCase().includes('pickup'))
    );
    const resolvedFulfillment = isPickup ? 'pickup' : 'delivery';

    // 1. Resolve or register Customer User Profile in Firestore
    let customerUserId = `cust-${cleanPhone}`;
    let existingUser = null;
    const userMatches = await queryDocs('users', (ref) => ref.where('phone', '==', cleanPhone).limit(1));
    if (userMatches && userMatches.length > 0) {
      existingUser = userMatches[0];
      customerUserId = existingUser.id || existingUser._id || customerUserId;
    } else {
      const fullPhoneMatches = await queryDocs('users', (ref) => ref.where('phone', '==', `+91${cleanPhone}`).limit(1));
      if (fullPhoneMatches && fullPhoneMatches.length > 0) {
        existingUser = fullPhoneMatches[0];
        customerUserId = existingUser.id || existingUser._id || customerUserId;
      }
    }

    if (!existingUser) {
      const newUserDoc = {
        id: customerUserId,
        _id: customerUserId,
        name: finalCustomerName,
        phone: cleanPhone,
        email: customerEmail || '',
        role: 'customer',
        walletBalance: 0,
        addresses: isPickup ? [] : [{
          id: `addr-${Date.now()}`,
          tag: 'Delivery Address',
          line1: shippingAddress || 'Ranchi Delivery',
          city: 'Ranchi',
          pincode: '834001',
          isDefault: true,
        }],
        isActive: true,
        createdAt: new Date().toISOString(),
      };
      await createDoc('users', customerUserId, newUserDoc).catch(() => {});
    } else if (existingUser && (!existingUser.name || existingUser.name.toLowerCase() === 'valued customer' || existingUser.name.toLowerCase() === 'customer')) {
      await updateDoc('users', customerUserId, {
        name: finalCustomerName,
        updatedAt: new Date().toISOString(),
      }).catch(() => {});
    }

    // 2. Calculate Pricing with Dynamic Store Delivery Fee & Price Adjustments
    const itemsSubtotal = items.reduce(
      (sum, item) => sum + (Number(item.price) || 0) * (Number(item.quantity) || 1),
      0
    );
    const catalogOriginalSubtotal = items.reduce(
      (sum, item) => sum + (Number(item.originalPrice || item.price) || 0) * (Number(item.quantity) || 1),
      0
    );

    const rawDiscount = Number(req.body.discountAmount ?? req.body.manualDiscount ?? 0) || 0;
    const computedDiscount = catalogOriginalSubtotal > itemsSubtotal ? (catalogOriginalSubtotal - itemsSubtotal) : 0;
    const discountAmount = rawDiscount > 0 ? rawDiscount : computedDiscount;
    const manualDiscount = discountAmount;

    const rawReason = String(req.body.modificationReason || req.body.reason || req.body.description || '').trim();
    const hasPriceChange = catalogOriginalSubtotal !== itemsSubtotal || discountAmount > 0;
    const isModified = Boolean(req.body.isModified || hasPriceChange);
    const modificationReason = rawReason || (discountAmount > 0 ? 'Store Admin Discount' : null);

    // Load store configuration to respect Super Admin delivery fee settings
    const storeDoc = await getStoreById(storeId).catch(() => null) || await getDoc('stores', storeId).catch(() => null);
    const freeThreshold = typeof storeDoc?.freeDeliveryThreshold === 'number' ? storeDoc.freeDeliveryThreshold : 399;
    const storeDeliveryFee = typeof storeDoc?.standardDeliveryFee === 'number' ? storeDoc.standardDeliveryFee : 40;

    let deliveryFee;
    if (isPickup) {
      deliveryFee = 0;
    } else if (req.body.deliveryFee !== undefined && req.body.deliveryFee !== null && req.body.deliveryFee !== '') {
      deliveryFee = Math.max(0, Number(req.body.deliveryFee) || 0);
    } else {
      deliveryFee = itemsSubtotal >= freeThreshold ? 0 : storeDeliveryFee;
    }
    const finalAmount = Math.max(0, itemsSubtotal + deliveryFee);
    const originalAmount = Math.max(0, catalogOriginalSubtotal + deliveryFee);

    // 3. Deduct Store Inventory
    try {
      const storeInv = await getStoreInventory(storeId);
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
      console.warn('[StoreAdmin] Manual order inventory deduction note:', invErr.message);
    }

    // 4. Construct Order Document
    const orderId = generateOrderId();
    const now = new Date().toISOString();
    const prepMinutes = Number(prepTimeMinutes) || 25;
    const initialTransit = isPickup ? 0 : 15;
    const targetDeliveryTime = new Date(Date.now() + (prepMinutes + initialTransit) * 60 * 1000).toISOString();
    const deliveryOtp = isPickup ? null : Math.floor(1000 + Math.random() * 9000).toString();

    const manualInstruction = String(notes || req.body.deliveryInstruction || req.body.instruction || '').trim();
    const rawAltPhone = req.body.receiverPhone || req.body.alternatePhone || req.body.customer?.receiverPhone || req.body.customer?.alternatePhone || '';
    const cleanAltPhone = typeof rawAltPhone === 'string' ? rawAltPhone.replace(/\D/g, '').slice(-10) : '';
    const rawAltName = req.body.receiverName || req.body.alternateName || req.body.customer?.receiverName || req.body.customer?.alternateName || '';
    const cleanAltName = typeof rawAltName === 'string' ? rawAltName.trim() : '';

    // Resolve Product Images for items (if not already attached, auto-lookup from catalog)
    const enrichedItems = await Promise.all(
      items.map(async (i) => {
        let itemImage = (typeof i.image === 'string' && i.image.trim()) ? i.image.trim() : '';
        const prodId = i.productId || i.id;
        if (!itemImage && prodId && !String(prodId).startsWith('item-')) {
          try {
            const pDoc = await getDoc('products', String(prodId)).catch(() => null);
            if (pDoc && (pDoc.image || pDoc.imageUrl)) {
              itemImage = pDoc.image || pDoc.imageUrl || '';
            }
          } catch (_) {}
        }
        if (!itemImage && i.name) {
          try {
            const matches = await queryDocs('products', (ref) => ref.where('name', '==', i.name.trim()).limit(1)).catch(() => []);
            if (matches && matches[0] && (matches[0].image || matches[0].imageUrl)) {
              itemImage = matches[0].image || matches[0].imageUrl || '';
            }
          } catch (_) {}
        }
        return {
          productId: prodId || '',
          name: i.name || 'Fresh Meat Cut',
          price: Number(i.price) || 0,
          originalPrice: Number(i.originalPrice || i.price) || 0,
          quantity: Number(i.quantity) || 1,
          netWeight: i.netWeight || i.selectedWeight || i.weight || '500g',
          image: itemImage,
        };
      })
    );

    const orderPayload = {
      id: orderId,
      _id: orderId,
      orderId,
      userId: customerUserId,
      customerPhone: cleanPhone,
      customerName: finalCustomerName,
      deliveryOtp,
      deliveryInstruction: manualInstruction || null,
      receiverPhone: cleanAltPhone || null,
      alternatePhone: cleanAltPhone || null,
      receiverName: cleanAltName || null,
      alternateName: cleanAltName || null,
      customer: {
        name: finalCustomerName,
        phone: cleanPhone,
        receiverPhone: cleanAltPhone || null,
        alternatePhone: cleanAltPhone || null,
        receiverName: cleanAltName || null,
        alternateName: cleanAltName || null,
        email: customerEmail || existingUser?.email || '',
        userId: customerUserId,
        address: isPickup ? 'Store Takeaway Counter, Ranchi' : (shippingAddress || 'Ranchi Delivery'),
        deliveryInstruction: manualInstruction || null,
        lat: 23.3512,
        lng: 85.3154,
      },
      items: enrichedItems,
      itemSummary: enrichedItems.map((i) => `${i.name || 'Cut'} ×${i.quantity || 1}`).join(', '),
      amount: finalAmount,
      totalAmount: finalAmount,
      itemsSubtotal,
      originalSubtotal: catalogOriginalSubtotal,
      originalAmount,
      deliveryFee,
      expressFee: 0,
      tipAmount: 0,
      discountAmount,
      manualDiscount,
      isModified,
      modificationReason,
      couponCode: null,
      coupon: null,
      storeId,
      storeName: storeId === 'S004' ? "TeFFe's — Doranda Hub" : "TeFFe's — Kishore Ganj Store",
      deliverySlot: isPickup ? 'Store Pickup (Counter Takeaway)' : (deliverySlot || '90 Mins Express Delivery'),
      fulfillmentType: resolvedFulfillment,
      pickupMode: isPickup,
      prepTimeMinutes: prepMinutes,
      targetDeliveryTime,
      remainingTransitMinutes: initialTransit,
      etaStage: 'PREPARING',
      paymentMethod: paymentMethod || (isPickup ? 'Paid at Store Counter' : 'Cash on Delivery'),
      paymentStatus: paymentStatus || (isPickup ? 'Paid' : 'Pending'),
      status: 'Cutting', // Queued straight into cutting because Store Admin received & accepted it
      createdByType: 'self_store_admin',
      createdByAdminName: req.user?.name || 'Store Admin',
      createdByAdminId: req.user?.id || req.user?._id || 'admin',
      orderSource: 'store_direct',
      notes: notes || modificationReason || 'Created by Store Admin (Self - Direct/Phone)',
      timeline: [
        { status: 'Pending', timestamp: now, note: 'Order created directly by Store Admin (Self)' },
        { status: 'Cutting', timestamp: now, note: 'Order acknowledged and moved to cutting queue' },
      ],
      isInventoryDeducted: true,
      createdAt: now,
      updatedAt: now,
    };

    // Save into Firestore orders collection
    await createDoc('orders', orderId, orderPayload, { overwrite: true });

    // Broadcast socket events so live tables and customer tracking update in real-time
    try {
      emitOrderCreated(orderPayload);
      emitOrderStatusUpdate(orderId, orderPayload);
    } catch (sErr) {
      console.warn('[StoreAdmin] Socket emit warning:', sErr.message);
    }

    // Push notification to customer if they have the app registered
    if (customerUserId) {
      notificationService.sendToUser(customerUserId, {
        title: 'Order Confirmed by Store',
        body: `Your order #${orderId} was placed directly with ${orderPayload.storeName}. Tap to track live prep and delivery!`,
        data: {
          notificationType: 'ORDER_STATUS',
          orderId,
          status: 'Cutting',
          clickAction: `/dashboard?orderId=${orderId}`,
        },
      }).catch(() => {});
    }

    // Dispatch AiSensy WhatsApp confirmation (Customer + Store Admin) for manual order
    whatsappService.notifyOrderCreated(orderPayload).catch((wErr) => {
      console.warn('[WhatsApp] createManualOrder dispatch warning:', wErr.message);
    });

    res.status(201).json({
      success: true,
      message: 'Order created successfully by Store Admin (Self)',
      order: orderPayload,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/store-admin/inventory
 * Inventory list for this store
 */
const getInventory = async (req, res, next) => {
  try {
    const storeId = getEffectiveStoreId(req);
    const inventory = await getStoreInventory(storeId);

    res.status(200).json({
      success: true,
      count: inventory.length,
      inventory,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PATCH /api/store-admin/inventory/:id
 * Update stock kg, defreeze stock, or minimum threshold with audit history
 */
const updateInventoryItem = async (req, res, next) => {
  try {
    const storeId = getEffectiveStoreId(req);
    const { id } = req.params;
    const {
      stock,
      defreezeStock,
      wasteStock,
      min,
      reason,
      classification,
      operation,
      quantity,
    } = req.body;

    // Load existing record to allow relative operation adjustments
    const existing = await getInventoryItem(storeId, id);
    if (!existing) {
      return res.status(404).json({ success: false, message: `Inventory item "${id}" not found in store "${storeId}"` });
    }

    const updates = {};

    // 1. Handle classification + operation (add / reduce / set) from frontend modal
    if (classification && operation) {
      const qty = Number(quantity);
      if (!isNaN(qty)) {
        if (classification === 'defreeze') {
          const currentDefreeze = Number(existing.defreezeStock) || 0;
          let newDefreeze = currentDefreeze;
          if (operation === 'add') newDefreeze = Math.round((currentDefreeze + qty) * 1000) / 1000;
          else if (operation === 'reduce') newDefreeze = Math.max(0, Math.round((currentDefreeze - qty) * 1000) / 1000);
          else if (operation === 'set') newDefreeze = Math.max(0, qty);
          updates.defreezeStock = newDefreeze;
        } else if (classification === 'waste') {
          const currentWaste = Number(existing.wasteStock) || 0;
          let newWaste = currentWaste;
          if (operation === 'add') newWaste = Math.round((currentWaste + qty) * 1000) / 1000;
          else if (operation === 'reduce') newWaste = Math.max(0, Math.round((currentWaste - qty) * 1000) / 1000);
          else if (operation === 'set') newWaste = Math.max(0, qty);
          updates.wasteStock = newWaste;
        } else {
          // Default to fresh stock
          const currentFresh = Number(existing.stock) || 0;
          let newFresh = currentFresh;
          if (operation === 'add') newFresh = Math.round((currentFresh + qty) * 1000) / 1000;
          else if (operation === 'reduce') newFresh = Math.max(0, Math.round((currentFresh - qty) * 1000) / 1000);
          else if (operation === 'set') newFresh = Math.max(0, qty);
          updates.stock = newFresh;
        }
      }
    }

    // 2. Direct overrides if provided explicitly
    if (stock !== undefined) updates.stock = Math.max(0, Number(stock));
    if (defreezeStock !== undefined) updates.defreezeStock = Math.max(0, Number(defreezeStock));
    if (wasteStock !== undefined) updates.wasteStock = Math.max(0, Number(wasteStock));
    if (min !== undefined && min !== '' && min !== null) updates.min = Math.max(0, Number(min));
    updates.lastRestocked = `Today ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;

    const updated = await updateInventoryItemFS(storeId, id, updates, req.user, reason);

    const targetProdId = existing.productId || existing.itemId || id;

    // Keep product catalog inStock status synced
    if (updated && updated.stock !== undefined) {
      (async () => {
        try {
          const { updateDoc, queryDocs } = require('../lib/firestore');
          if (Number(updated.stock) > 0) {
            await updateDoc('products', targetProdId, { inStock: true });
          } else {
            const allStoreInv = await queryDocs('inventory', (ref) =>
              ref.where('itemId', '==', targetProdId)
            );
            const anyInStock = allStoreInv.some((it) => it.storeId !== storeId && Number(it.stock) > 0);
            if (!anyInStock) {
              await updateDoc('products', targetProdId, { inStock: false });
            }
          }
        } catch (_) {}
      })();
    }

    // Notify waiting customers if fresh stock was replenished and is now > 0
    if (updated && Number(updated.stock) > 0) {
      (async () => {
        try {
          const { queryDocs, updateDoc } = require('../lib/firestore');
          const notificationService = require('../services/notificationService');
          const allSubs = await queryDocs('stock_notifications', (ref) =>
            ref.where('productId', '==', targetProdId)
          );
          const pendingSubs = allSubs.filter((s) => s.status === 'pending');

          for (const sub of pendingSubs) {
            await updateDoc('stock_notifications', sub.id, {
              status: 'notified',
              notifiedAt: new Date().toISOString(),
            });

            if (sub.userId) {
              notificationService.sendToUser(sub.userId, {
                title: 'Back in Stock: ' + (sub.productName || 'Fresh Item'),
                body: `Great news! ${sub.productName || 'Your saved cut'} is now freshly in stock at our hub. Order now before it runs out!`,
                data: {
                  notificationType: 'STOCK_RESTOCKED',
                  productId: sub.productId,
                  clickAction: `/product/${sub.productId}`,
                },
              }).catch(() => {});
            }
          }
        } catch (subErr) {
          console.warn('[StockNotificationAlert Error]:', subErr.message);
        }
      })();
    }

    try {
      emitInventoryUpdate(storeId, [updated]);
    } catch (_) {}

    res.status(200).json({ success: true, item: updated });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/store-admin/inventory/transfer
 * Move De-Freeze stock to Fresh Inventory
 */
const transferDefreezeStock = async (req, res, next) => {
  try {
    const storeId = getEffectiveStoreId(req);
    const { itemId, quantity, notes } = req.body;

    if (!itemId) {
      return res.status(400).json({ success: false, message: 'Item ID is required.' });
    }

    const result = await transferDefreezeToFreshTransactional({
      storeId,
      itemId,
      quantity,
      user: req.user,
      notes,
    });

    if (result && Number(result.stock) > 0) {
      try {
        const { updateDoc } = require('../lib/firestore');
        await updateDoc('products', itemId, { inStock: true });
      } catch (_) {}
    }

    res.status(200).json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/store-admin/inventory/waste
 * Record Damaged, Spoiled, Expired, or Wasted stock
 */
const recordInventoryWaste = async (req, res, next) => {
  try {
    const storeId = getEffectiveStoreId(req);
    const { itemId, sourceClassification, quantity, reason, notes } = req.body;

    if (!itemId) {
      return res.status(400).json({ success: false, message: 'Item ID is required.' });
    }

    const result = await recordDamageWasteTransactional({
      storeId,
      itemId,
      sourceClassification: sourceClassification || 'fresh',
      quantity,
      reason,
      notes,
      user: req.user,
    });

    if (sourceClassification === 'fresh' && result && Number(result.remainingSourceStock) <= 0) {
      try {
        const { queryDocs, updateDoc } = require('../lib/firestore');
        const otherStoreInv = await queryDocs('inventory', (ref) =>
          ref.where('itemId', '==', itemId)
        );
        const anyOtherInStock = otherStoreInv.some(
          (inv) => inv.storeId !== storeId && Number(inv.stock) > 0
        );
        if (!anyOtherInStock) {
          await updateDoc('products', itemId, { inStock: false });
        }
      } catch (_) {}
    }

    res.status(200).json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/store-admin/inventory/history
 * List audit history entries for stock movements and deductions
 */
const getInventoryHistory = async (req, res, next) => {
  try {
    const storeId = getEffectiveStoreId(req);
    const { itemId, actionType, classification, search, startDate, endDate, page = 1, limit = 50 } = req.query;

    const result = await getInventoryHistoryFS(storeId, {
      itemId,
      actionType,
      classification,
      search,
      startDate,
      endDate,
      page,
      limit,
    });

    res.status(200).json({
      success: true,
      ...result,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Cache store customers aggregation to prevent expensive scans on every pagination/search request.
 */
const STORE_CUSTOMERS_CACHE_TTL_MS = 60 * 1000; // 60 seconds
const storeCustomersCache = new Map(); // storeId -> { timestamp, customers, segmentCounts }

const getAggregatedStoreCustomers = async (storeId) => {
  const cached = storeCustomersCache.get(storeId);
  const nowMs = Date.now();
  if (cached && (nowMs - cached.timestamp) < STORE_CUSTOMERS_CACHE_TTL_MS) {
    return cached;
  }

  // Fetch all orders including historical migrated orders
  const orders = await getStoreOrders(storeId, null, { includeMigrated: true });
  const map = new Map();

  for (const o of orders) {
    // Exclude cancelled, rejected, and failed payment orders
    if (o.status === 'Cancelled' || o.status === 'Rejected' || o.paymentStatus === 'Failed') continue;

    const oId = String(o.orderId || o.id || o._id || '');
    const rawPhone = o.customer?.phone || o.customerPhone || o.phone || '';
    const cleanPhone = String(rawPhone).replace(/\D/g, '').slice(-10);
    const key = cleanPhone || rawPhone || 'Unknown';

    const amt = Number(o.amount != null ? o.amount : o.totalAmount) || 0;
    const orderDateMs = parseDateToMillis(o.createdAt || o.created_at || o.orderDate) || 0;
    const orderDate = orderDateMs ? new Date(orderDateMs) : null;

    if (!map.has(key)) {
      const orderIdsSet = new Set();
      if (oId) orderIdsSet.add(oId);
      map.set(key, {
        id: `CUST-${cleanPhone || o.customer?.userId || key}`,
        name: o.customer?.name || 'Customer',
        phone: cleanPhone ? `+91 ${cleanPhone}` : (rawPhone || 'Unknown'),
        address: o.customer?.address || o.shippingAddress?.address || 'Ranchi',
        orders: 1,
        totalOrders: 1,
        totalSpent: amt,
        lastOrder: orderDateMs ? formatDDMMYYYY_IST(orderDateMs) : '',
        lastOrderDate: orderDate ? orderDate.toISOString() : '',
        _lastOrderMs: orderDateMs,
        _orderIds: orderIdsSet,
      });
    } else {
      const entry = map.get(key);
      if (!oId || !entry._orderIds.has(oId)) {
        if (oId) entry._orderIds.add(oId);
        entry.orders += 1;
        entry.totalOrders = entry.orders;
        entry.totalSpent = Math.round((entry.totalSpent + amt) * 100) / 100;
      }

      // Keep most descriptive name if current name is generic
      const genericNames = ['verified gourmet user', 'valued customer', 'customer'];
      const currentNameLower = (entry.name || '').trim().toLowerCase();
      const orderName = (o.customer?.name || '').trim();
      if (orderName && (!entry.name || genericNames.includes(currentNameLower))) {
        entry.name = orderName;
      }

      // Keep latest address and order date
      if (orderDateMs >= (entry._lastOrderMs || 0)) {
        entry._lastOrderMs = orderDateMs;
        if (orderDate) {
          entry.lastOrderDate = orderDate.toISOString();
          entry.lastOrder = formatDDMMYYYY_IST(orderDateMs);
        }
        if (o.customer?.address || o.shippingAddress?.address) {
          entry.address = o.customer?.address || o.shippingAddress?.address;
        }
      }
    }
  }

  const customers = Array.from(map.values()).map((c) => {
    delete c._orderIds;
    const lastMs = c._lastOrderMs || null;
    c._lastOrderMs = lastMs; // Retain for dynamic sorting
    c.totalSpent = Math.round(c.totalSpent * 100) / 100;

    const daysSince = lastMs ? getCalendarDaysSinceOrderIST(lastMs, nowMs) : null;
    c.daysSinceLastOrder = daysSince;

    const count = Number(c.totalOrders || c.orders || 0);
    if (count >= 2) {
      c.segment = (daysSince != null && daysSince <= 30) ? 'active' : 'inactive';
    } else if (count === 1) {
      c.segment = (daysSince != null && daysSince <= 30) ? 'new' : 'inactive';
    } else {
      c.segment = 'new';
    }
    return c;
  });

  // Default sort: Latest order first, then total orders descending
  customers.sort((a, b) => {
    const diff = (b._lastOrderMs || 0) - (a._lastOrderMs || 0);
    if (diff !== 0) return diff;
    return (b.totalOrders || 0) - (a.totalOrders || 0);
  });

  let activeCount = 0;
  let newCount = 0;
  let inactiveCount = 0;
  for (const c of customers) {
    if (c.segment === 'active') activeCount++;
    else if (c.segment === 'new') newCount++;
    else if (c.segment === 'inactive') inactiveCount++;
  }

  const segmentCounts = {
    all: customers.length,
    active: activeCount,
    new: newCount,
    inactive: inactiveCount,
  };

  const cacheEntry = { timestamp: nowMs, customers, segmentCounts };
  storeCustomersCache.set(storeId, cacheEntry);
  return cacheEntry;
};

/**
 * Sorts customer records based on selected criteria
 */
const sortCustomerRecords = (list, sortBy = 'latest') => {
  const sorted = [...list];
  switch (sortBy) {
    case 'orders_desc':
      return sorted.sort((a, b) => {
        const diff = (b.totalOrders || 0) - (a.totalOrders || 0);
        if (diff !== 0) return diff;
        return (b._lastOrderMs || 0) - (a._lastOrderMs || 0);
      });
    case 'spent_desc':
      return sorted.sort((a, b) => {
        const diff = (b.totalSpent || 0) - (a.totalSpent || 0);
        if (diff !== 0) return diff;
        return (b._lastOrderMs || 0) - (a._lastOrderMs || 0);
      });
    case 'oldest':
      return sorted.sort((a, b) => {
        const aMs = a._lastOrderMs || 0;
        const bMs = b._lastOrderMs || 0;
        if (aMs === 0 && bMs > 0) return 1;
        if (bMs === 0 && aMs > 0) return -1;
        return aMs - bMs;
      });
    case 'latest':
    default:
      return sorted.sort((a, b) => {
        const diff = (b._lastOrderMs || 0) - (a._lastOrderMs || 0);
        if (diff !== 0) return diff;
        return (b.totalOrders || 0) - (a.totalOrders || 0);
      });
  }
};

/**
 * GET /api/store-admin/customers
 * List customers who placed orders at this store (with backend search & pagination)
 */
const getStoreCustomers = async (req, res, next) => {
  try {
    const storeId = getEffectiveStoreId(req);
    const { page = 1, limit = 50, search = '', segment = 'all', sortBy = 'latest' } = req.query;

    const { customers, segmentCounts } = await getAggregatedStoreCustomers(storeId);

    let filtered = customers;

    // Segment filter
    if (segment && segment !== 'all') {
      filtered = filtered.filter((c) => c.segment === segment);
    }

    // Search filter
    const query = String(search || '').trim().toLowerCase();
    if (query) {
      filtered = filtered.filter((c) => {
        const name = (c.name || '').toLowerCase();
        const phone = (c.phone || '').toLowerCase();
        const address = (c.address || '').toLowerCase();
        return name.includes(query) || phone.includes(query) || address.includes(query);
      });
    }

    // Dynamic sorting
    filtered = sortCustomerRecords(filtered, sortBy);

    const total = filtered.length;
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.max(1, Math.min(200, parseInt(limit, 10) || 50));
    const totalPages = Math.ceil(total / limitNum) || 1;
    const startIndex = (pageNum - 1) * limitNum;
    const paginatedCustomers = filtered.slice(startIndex, startIndex + limitNum);

    res.status(200).json({
      success: true,
      total,
      page: pageNum,
      limit: limitNum,
      totalPages,
      segmentCounts,
      customers: paginatedCustomers,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/store-admin/customers/export
 * Export customers data as CSV matching filters
 */
const exportStoreCustomers = async (req, res, next) => {
  try {
    const storeId = getEffectiveStoreId(req);
    const { search = '', segment = 'all', sortBy = 'latest' } = req.query;

    const { customers } = await getAggregatedStoreCustomers(storeId);

    let filtered = customers;

    if (segment && segment !== 'all') {
      filtered = filtered.filter((c) => c.segment === segment);
    }

    const query = String(search || '').trim().toLowerCase();
    if (query) {
      filtered = filtered.filter((c) => {
        const name = (c.name || '').toLowerCase();
        const phone = (c.phone || '').toLowerCase();
        const address = (c.address || '').toLowerCase();
        return name.includes(query) || phone.includes(query) || address.includes(query);
      });
    }

    // Dynamic sorting for export
    filtered = sortCustomerRecords(filtered, sortBy);

    const escapeCsv = (val) => {
      if (val == null) return '""';
      const str = String(val).replace(/"/g, '""');
      return `"${str}"`;
    };

    const headers = [
      'Customer ID',
      'Customer Name',
      'Phone Number',
      'Delivery Address',
      'Segment',
      'Total Orders',
      'Total Spent (INR)',
      'Last Order Date',
      'Days Since Last Order',
    ];

    const rows = filtered.map((c) => {
      const segLabel =
        c.segment === 'active'
          ? 'Active Repeat'
          : c.segment === 'new'
          ? 'New Customer'
          : 'Inactive';
      return [
        escapeCsv(c.id),
        escapeCsv(c.name),
        escapeCsv(c.phone),
        escapeCsv(c.address),
        escapeCsv(segLabel),
        c.totalOrders || c.orders || 0,
        c.totalSpent != null ? Number(c.totalSpent).toFixed(2) : '0.00',
        escapeCsv(c.lastOrder || ''),
        c.daysSinceLastOrder != null ? c.daysSinceLastOrder : 'N/A',
      ].join(',');
    });

    const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\r\n');
    const dateStr = new Date().toISOString().slice(0, 10);

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="teffes_customers_${storeId}_${dateStr}.csv"`
    );
    res.status(200).send(csvContent);
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/store-admin/customers/:phone/orders
 * Returns all historical and live orders placed by a specific customer phone number
 */
const getCustomerOrderHistory = async (req, res, next) => {
  try {
    const storeId = getEffectiveStoreId(req);
    const { phone } = req.params;
    const cleanPhone = String(phone || '').replace(/\D/g, '').slice(-10);

    if (!cleanPhone || cleanPhone.length < 10) {
      return res.status(400).json({ success: false, message: 'Valid 10-digit phone number is required' });
    }

    // Fetch all store orders (live + historical migrated)
    const allOrders = await getStoreOrders(storeId, null, { includeMigrated: true });

    // Filter by customer phone and deduplicate by orderId
    const seenOrderIds = new Set();
    const customerOrders = (allOrders || []).filter((o) => {
      if (o.isTest) return false;
      const p = String(o.customer?.phone || o.customerPhone || o.phone || '').replace(/\D/g, '').slice(-10);
      if (p !== cleanPhone) return false;
      const oId = String(o.orderId || o.id || o._id || '');
      if (oId && seenOrderIds.has(oId)) return false;
      if (oId) seenOrderIds.add(oId);
      return true;
    });

    // Sort newest first
    customerOrders.sort((a, b) => {
      const aMs = parseDateToMillis(a.createdAt || a.created_at || a.orderDate) || 0;
      const bMs = parseDateToMillis(b.createdAt || b.created_at || b.orderDate) || 0;
      return bMs - aMs;
    });

    // Extract customer summary metadata
    let customerName = '';
    let customerAddress = '';
    let totalSpent = 0;
    let validOrdersCount = 0;
    let cancelledOrdersCount = 0;
    const genericNames = ['verified gourmet user', 'valued customer', 'customer'];

    for (const o of customerOrders) {
      if (o.status !== 'Cancelled' && o.status !== 'Rejected' && o.paymentStatus !== 'Failed') {
        const amt = Number(o.amount != null ? o.amount : o.totalAmount) || 0;
        totalSpent += amt;
        validOrdersCount += 1;
      } else {
        cancelledOrdersCount += 1;
      }
      const oName = (o.customer?.name || '').trim();
      if (oName && (!customerName || genericNames.includes(customerName.toLowerCase()))) {
        customerName = oName;
      }
      const oAddr = o.customer?.address || o.shippingAddress?.address || o.deliveryAddress;
      if (oAddr && !customerAddress) {
        customerAddress = oAddr;
      }
    }

    return res.json({
      success: true,
      phone: `+91 ${cleanPhone}`,
      cleanPhone,
      customerName: customerName || 'Valued Customer',
      customerAddress: customerAddress || 'Ranchi',
      totalOrders: validOrdersCount,
      allOrdersCount: customerOrders.length,
      cancelledOrdersCount,
      totalSpent: Math.round(totalSpent * 100) / 100,
      orders: customerOrders,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/store-admin/slots
 * List delivery slots & occupancy
 */
const getDeliverySlots = async (req, res, next) => {
  try {
    const storeId = getEffectiveStoreId(req);
    const slots = await getStoreDeliverySlots(storeId);

    res.status(200).json({
      success: true,
      count: slots.length,
      slots,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PATCH /api/store-admin/slots/:id
 * Update slot capacity or status
 */
const updateDeliverySlot = async (req, res, next) => {
  try {
    const { id } = req.params;
    const updated = await updateDoc('delivery_slots', id, {
      ...req.body,
      updatedAt: new Date().toISOString(),
    });
    res.status(200).json({ success: true, slot: updated });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/store-admin/returns
 * List return & exchange tickets
 */
const getReturnRequests = async (req, res, next) => {
  try {
    const storeId = getEffectiveStoreId(req);
    const returns = await getStoreReturnRequests(storeId);

    res.status(200).json({
      success: true,
      count: returns.length,
      returns,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PATCH /api/store-admin/returns/:id/status
 * Approve or update status of return request
 */
const updateReturnStatus = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { status, notes } = req.body;

    const returnReq = await updateReturnStatusFS({
      requestId: id,
      status,
      adminUser: req.user,
      notes,
    });

    res.status(200).json({ success: true, returnRequest: returnReq });
  } catch (error) {
    next(error);
  }
};

/**
 * PATCH /api/store-admin/returns/:id/assign-rider
 * Assign rider for reverse pickup
 */
const assignRiderToReturnRequest = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { riderId } = req.body;

    const returnReq = await assignRiderToReturnFS({
      requestId: id,
      riderId,
      adminUser: req.user,
    });

    // Notify rider via FCM push notification
    notificationService.sendToRider(riderId, {
      title: 'Return Meat Pickup Request',
      body: `Reverse pickup #${returnReq.requestId || id} assigned. Collect meat from customer and return to store.`,
      data: {
        notificationType: 'RETURN_ASSIGNMENT',
        isReturn: 'true',
        orderId: returnReq.orderId || id,
        requestId: returnReq.requestId || id,
        clickAction: `/rider/orders/${returnReq.orderId || id}`,
      },
    }).catch((err) => console.warn('[FCM] Rider return push error:', err.message));

    if (returnReq.orderId) {
      emitOrderStatusUpdate(returnReq.orderId, {
        orderId: returnReq.orderId,
        returnStatus: 'Pickup Assigned',
        isReturn: true,
        rider: returnReq.rider,
      });
    }

    res.status(200).json({ success: true, returnRequest: returnReq });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/store-admin/returns/:id/verify-otp
 * Verify 4-digit return OTP on package handover (credits customer wallet & logs to waste inventory)
 */
const verifyReturnOtp = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { otp } = req.body;

    const returnReq = await verifyReturnOtpAndCompleteFS({
      requestId: id,
      returnOtp: otp,
      actorUser: req.user,
    });

    res.status(200).json({
      success: true,
      message: 'Return pickup verified, meat added to waste inventory and customer refunded',
      returnRequest: returnReq,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/store-admin/riders
 * Get riders for this store
 */
const getRiders = async (req, res, next) => {
  try {
    const storeId = getEffectiveStoreId(req);

    let allRiders = await queryDocs('users', (ref) => ref.where('role', '==', 'rider'));
    if (!allRiders || allRiders.length === 0) {
      const allUsers = await queryDocs('users');
      allRiders = allUsers.filter((u) => String(u.role || '').toLowerCase() === 'rider');
    }

    let storeRiders = allRiders.filter(
      (r) => !r.storeId || resolveStoreId(r.storeId) === storeId || r.storeId === 'all'
    );
    if (storeRiders.length === 0) storeRiders = allRiders;

    let activeOrders = [];
    let storeOrders = [];
    try {
      storeOrders = await getStoreOrders(storeId);
      activeOrders = (storeOrders || []).filter((o) => o.status === 'Out for Delivery');
    } catch (orderErr) {
      console.warn('[StoreAdmin] Error fetching store orders for rider status sync:', orderErr.message);
    }

    let storeRemittances = [];
    try {
      storeRemittances = await getStoreRemittancesFS(storeId);
    } catch (remitErr) {
      // Non-blocking
    }

    const activeRiderIdentifiers = new Set();
    activeOrders.forEach((o) => {
      if (o.rider?.riderId) activeRiderIdentifiers.add(String(o.rider.riderId));
      if (o.rider?.phone) activeRiderIdentifiers.add(String(o.rider.phone).replace(/\D/g, ''));
      if (o.rider?.name) activeRiderIdentifiers.add(String(o.rider.name).trim().toLowerCase());
    });

    const updatedRiders = await Promise.all(
      storeRiders.map(async (r) => {
        const idStr = r.id || (r._id ? r._id.toString() : '');
        const phoneStr = (r.phone || '').replace(/\D/g, '');
        const nameStr = (r.name || '').trim().toLowerCase();

        const isOnDelivery =
          activeRiderIdentifiers.has(idStr) ||
          (phoneStr && activeRiderIdentifiers.has(phoneStr)) ||
          (nameStr && activeRiderIdentifiers.has(nameStr));

        const riderActiveCount = activeOrders.filter((o) => {
          const oRiderId = o.rider?.riderId ? String(o.rider.riderId) : '';
          const oRiderPhone = o.rider?.phone ? String(o.rider.phone).replace(/\D/g, '') : '';
          const oRiderName = o.rider?.name ? String(o.rider.name).trim().toLowerCase() : '';
          return (idStr && oRiderId === idStr) || (phoneStr && oRiderPhone === phoneStr) || (nameStr && oRiderName === nameStr);
        }).length;

        const copy = { ...r, activeOrdersCount: riderActiveCount };
        delete copy.password;
        delete copy.locationHistory;

        try {
          if (isOnDelivery && r.riderStatus !== 'On Delivery') {
            await updateDoc('users', idStr, { riderStatus: 'On Delivery' });
            copy.riderStatus = 'On Delivery';
          } else if (!isOnDelivery && r.riderStatus === 'On Delivery') {
            await updateDoc('users', idStr, { riderStatus: 'Available' });
            copy.riderStatus = 'Available';
          }
        } catch (syncErr) {
          // Non-blocking status sync
        }

        try {
          copy.cashInHand = await calculateRiderCashInHand(idStr, r.phone, {
            orders: storeOrders,
            remittances: storeRemittances,
            storeId,
          });
        } catch (cashErr) {
          copy.cashInHand = 0;
        }

        return copy;
      })
    );

    res.status(200).json({ success: true, count: updatedRiders.length, riders: updatedRiders });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/store-admin/riders/:id/tracking
 * Full route trail from shop + all customer doorsteps visited/assigned today for a rider
 */
const getRiderTracking = async (req, res, next) => {
  try {
    const storeId = getEffectiveStoreId(req);
    const { id } = req.params;
    const riderKey = decodeURIComponent(String(id || '')).trim();
    if (!riderKey) {
      return res.status(400).json({ success: false, message: 'Rider ID or name is required' });
    }

    let rider = await getDoc('users', riderKey);
    if (!rider) {
      let allRiders = await queryDocs('users', (ref) => ref.where('role', '==', 'rider'));
      if (!allRiders || allRiders.length === 0) {
        const allUsers = await queryDocs('users');
        allRiders = allUsers.filter((u) => String(u.role || '').toLowerCase() === 'rider');
      }
      const keyPhone = riderKey.replace(/\D/g, '');
      const keyLower = riderKey.toLowerCase();
      rider =
        allRiders.find(
          (r) =>
            String(r.id || r._id || '') === riderKey ||
            (keyPhone && String(r.phone || '').replace(/\D/g, '') === keyPhone) ||
            String(r.name || '').trim().toLowerCase() === keyLower
        ) || null;
    }

    const effectiveStoreId =
      rider?.storeId && rider.storeId !== 'all'
        ? resolveStoreId(rider.storeId)
        : !storeId || storeId === 'all'
        ? 'S001'
        : storeId;

    const store = await getStoreById(effectiveStoreId);
    const geoCoords = Array.isArray(store?.location?.coordinates) ? store.location.coordinates : null;
    const storeLat = Number(store?.lat) || (geoCoords ? Number(geoCoords[1]) : 0) || 23.371071;
    const storeLng = Number(store?.lng) || (geoCoords ? Number(geoCoords[0]) : 0) || 85.3124648;

    const istNow = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
    const todayIst = istNow.toISOString().slice(0, 10);

    const storeOrders = await getStoreOrders(effectiveStoreId);
    const rId = rider ? String(rider.id || rider._id || '') : riderKey;
    const rPhone = String(rider?.phone || '').replace(/\D/g, '');
    const rName = String(rider?.name || riderKey).trim().toLowerCase();

    const matchedOrders = (storeOrders || []).filter((o) => {
      const oRiderId = o.rider?.riderId ? String(o.rider.riderId) : '';
      const oRiderPhone = o.rider?.phone ? String(o.rider.phone).replace(/\D/g, '') : '';
      const oRiderName = o.rider?.name ? String(o.rider.name).trim().toLowerCase() : '';
      const belongsToRider =
        (rId && oRiderId === rId) ||
        (rPhone && oRiderPhone === rPhone) ||
        (rName && oRiderName === rName);
      if (!belongsToRider) return false;

      if (['Pending', 'Cutting', 'Ready', 'Out for Delivery'].includes(o.status)) return true;
      if (o.status === 'Delivered') {
        const refDate = o.deliveredAt || o.updatedAt || o.createdAt;
        if (!refDate) return false;
        const istRef = new Date(new Date(refDate).getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
        return istRef === todayIst;
      }
      return false;
    });

    matchedOrders.sort((a, b) => {
      const aDone = a.status === 'Delivered' ? 0 : 1;
      const bDone = b.status === 'Delivered' ? 0 : 1;
      if (aDone !== bDone) return aDone - bDone;
      const tA = new Date(a.deliveredAt || a.pickedUpAt || a.updatedAt || a.createdAt || 0).getTime();
      const tB = new Date(b.deliveredAt || b.pickedUpAt || b.updatedAt || b.createdAt || 0).getTime();
      return tA - tB;
    });

    const stops = matchedOrders.map((o, idx) => {
      const lat = Number(o.customer?.lat ?? o.deliveryAddress?.lat) || null;
      const lng = Number(o.customer?.lng ?? o.deliveryAddress?.lng) || null;
      const addr =
        typeof o.customer?.address === 'string'
          ? o.customer.address
          : o.deliveryAddress?.formattedAddress || o.shippingAddress?.formattedAddress || 'Customer Doorstep';
      return {
        sequence: idx + 1,
        orderId: o.orderId || o.id,
        id: o.id || o._id,
        status: o.status,
        customerName: o.customer?.name || 'Customer',
        customerPhone: o.customer?.phone || o.receiverPhone || '',
        address: addr,
        lat,
        lng,
        etaStage: o.etaStage || null,
        remainingTransitMinutes: o.remainingTransitMinutes ?? null,
        pickedUpAt: o.pickedUpAt || null,
        deliveredAt: o.deliveredAt || null,
        updatedAt: o.updatedAt || null,
        amount: o.amount ?? o.totalAmount ?? 0,
        paymentMethod: o.paymentMethod || 'COD',
      };
    });

    const trail =
      rider && rider.locationHistoryDate === todayIst && Array.isArray(rider.locationHistory)
        ? rider.locationHistory
        : [];

    const hasRiderPin = Boolean(rider?.lastLocation?.lat && rider?.lastLocation?.lng);
    const hasLiveGps = hasRiderPin || trail.length > 0;
    const lastLocation = hasRiderPin
      ? rider.lastLocation
      : trail.length > 0
      ? {
          lat: Number(trail[trail.length - 1].lat),
          lng: Number(trail[trail.length - 1].lng),
          updatedAt: trail[trail.length - 1].ts || null,
          activeOrderId: trail[trail.length - 1].orderId || null,
        }
      : null;

    res.status(200).json({
      success: true,
      hasLiveGps,
      rider: rider
        ? {
            id: rId,
            name: rider.name,
            phone: rider.phone || '',
            vehicleNumber: rider.vehicleNumber || '',
            riderStatus: rider.riderStatus || 'Unknown',
            lastLocation,
          }
        : {
            id: riderKey,
            name: riderKey,
            phone: '',
            vehicleNumber: '',
            riderStatus: matchedOrders.some((o) => o.status === 'Out for Delivery') ? 'On Delivery' : 'Unknown',
            lastLocation,
          },
      store: {
        storeId: effectiveStoreId,
        name: store?.name || "TeFFe's Store",
        address: store?.address || 'Ranchi Hub',
        lat: storeLat,
        lng: storeLng,
      },
      trail,
      stops,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PATCH /api/store-admin/orders/:id/assign-rider
 * Assign a rider to an order
 */
const assignRiderToOrder = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { riderId } = req.body;

    const rider = await getDoc('users', riderId);
    if (!rider || rider.role !== 'rider') {
      return res.status(404).json({ success: false, message: 'Rider not found' });
    }

    const order = await getOrderByIdFS(id);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    // Store isolation guard: Store Admin can only update orders belonging to their assigned store
    if (!isCrossStoreOverrideAllowed(req) && order.storeId) {
      const adminStoreId = getEffectiveStoreId(req);
      if (resolveStoreId(order.storeId) !== adminStoreId) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden: Store Admin can only update orders belonging to their own store.',
        });
      }
    }

    // Terminal status guard: Do not allow assigning rider to Cancelled, Rejected, or Delivered orders
    if (['Cancelled', 'Rejected', 'Delivered'].includes(order.status)) {
      return res.status(409).json({
        success: false,
        code: 'ORDER_TERMINAL_STATUS',
        message: `Order #${order.orderId || id} is already ${order.status} and cannot be assigned to a rider.`,
      });
    }

    const storeId = getEffectiveStoreId(req);
    const result = await createDeliveryBatchTransactional({
      orderIds: [id],
      riderId,
      storeId,
      actor: {
        id: req.user?.id || req.user?._id,
        name: req.user?.name || 'Store Admin',
        role: req.user?.role || 'store_admin',
      },
    });
    invalidateStoreOrdersCache(storeId);

    const docId = order.id || order._id || id;
    const updatedOrder = await getOrderByIdFS(id);

    emitOrderStatusUpdate(order.orderId || id, updatedOrder || order);
    if (docId !== (order.orderId || id)) {
      emitOrderStatusUpdate(docId, updatedOrder || order);
    }

    // Push notification to rider
    notificationService.sendToRider(rider.id || riderId, {
      title: 'New Delivery Assignment',
      body: `Order #${order.orderId || id} assigned to you. Deliver to ${order.customer?.name || 'Customer'}.`,
      data: {
        notificationType: 'DELIVERY_ASSIGNMENT',
        orderId: order.orderId || id,
        clickAction: `/rider/orders/${order.orderId || id}`,
      },
    }).catch((err) => console.warn('[FCM] Rider assignment push error:', err.message));

    // Push notification to customer
    if (order.customer && order.customer.userId) {
      notificationService.sendToUser(order.customer.userId, {
        title: 'Rider Assigned',
        body: `${rider.name} has been assigned to deliver your order #${order.orderId || id}.`,
        data: {
          notificationType: 'ORDER_STATUS',
          orderId: order.orderId || id,
          status: 'Out for Delivery',
          clickAction: `/dashboard?orderId=${order.orderId || id}`,
        },
      }).catch((err) => console.warn('[FCM] Customer rider push error:', err.message));
    }

    res.status(200).json({ success: true, order: updatedOrder || order, rider });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/store-admin/store-status
 * Retrieve operational hours and live online/paused status
 */
const getStoreStatus = async (req, res, next) => {
  try {
    let storeId = getEffectiveStoreId(req);
    if (!storeId || storeId === 'all') storeId = 'S001';
    let store = await getStoreById(storeId);
    if (!store) {
      store = await createStoreFS({
        storeId,
        name: storeId === 'S004' ? "TeFFe's — Doranda Hub" : 'Kishore Ganj Store',
        city: 'Ranchi',
        address: 'Ranchi, Jharkhand',
        isOpen: true,
        status: 'Active',
        timings: '08:00 AM - 08:00 PM',
        pickupEnabled: true,
        deliveryEnabled: true,
      });
    }
    res.status(200).json({ success: true, store });
  } catch (error) {
    next(error);
  }
};

/**
 * PATCH /api/store-admin/store-status
 * Toggle store online/paused status, timings, or emergency notice
 */
const updateStoreStatus = async (req, res, next) => {
  try {
    let storeId = getEffectiveStoreId(req);
    if (!storeId || storeId === 'all') storeId = 'S001';

    // Reject explicit cross-store tampering attempts by store-scoped admins
    const requestedStoreId = req.query?.storeId || req.body?.storeId;
    if (
      !isCrossStoreOverrideAllowed(req) &&
      requestedStoreId &&
      resolveStoreId(requestedStoreId) !== storeId
    ) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: Store Admin can only modify settings for their own assigned store.',
      });
    }

    const store = await updateStoreFS(storeId, req.body);
    res.status(200).json({ success: true, store });
  } catch (error) {
    next(error);
  }
};

/**
 * Finds the next non-closed IST date (YYYY-MM-DD) starting from a given closed IST date.
 */
const findNextOpenDateFromYmd = (startClosedYmd, specialSchedules = {}) => {
  let cursor = shiftYmd(startClosedYmd, 1);
  for (let i = 0; i < 60; i++) {
    if (specialSchedules[cursor]?.mode === 'closed') {
      cursor = shiftYmd(cursor, 1);
    } else {
      break;
    }
  }
  return cursor;
};

/**
 * Checks if any active delivery orders are scheduled on closed holiday dates >= todayIST.
 */
const findHolidayConflictOrders = async (storeId, specialSchedules = {}, todayIST) => {
  const closedDates = new Set(
    Object.keys(specialSchedules).filter(
      (d) => d >= todayIST && specialSchedules[d]?.mode === 'closed'
    )
  );
  if (closedDates.size === 0) return null;

  const storeOrders = await getStoreOrders(storeId).catch(() => []);
  const activeStatuses = new Set(['Pending', 'Cutting', 'Ready', 'Out for Delivery']);
  const conflicts = [];

  for (const o of storeOrders) {
    if (!activeStatuses.has(o.status)) continue;
    const isPickup = Boolean(o.pickupMode || o.fulfillmentType === 'pickup');
    if (isPickup) continue;
    const schedDate = getOrderDeliveryDateIST(o);
    if (schedDate && closedDates.has(schedDate)) {
      const openDateIST = findNextOpenDateFromYmd(schedDate, specialSchedules);
      conflicts.push({
        orderId: o.orderId || o.id,
        customerName: o.customer?.name || 'Customer',
        amount: o.amount,
        status: o.status,
        scheduledDeliveryDate: schedDate,
        deliverySlot: o.deliverySlot || '',
        reopeningDateIST: openDateIST,
        reopeningShortDate: formatShortISTDate(openDateIST),
      });
    }
  }

  if (conflicts.length === 0) return null;
  const primaryReopenIST = conflicts[0].reopeningDateIST;
  const primaryReopenShort = conflicts[0].reopeningShortDate;
  return {
    count: conflicts.length,
    reopeningDateIST: primaryReopenIST,
    reopeningShortDate: primaryReopenShort,
    affectedOrders: conflicts,
    warningMessage: `${conflicts.length} active order(s) are scheduled on marked holiday date(s). Please either cancel the order(s) in Live Orders or shift them to the store opening date (${primaryReopenShort} at 09:00 AM).`,
  };
};

/**
 * GET /api/store-admin/schedule
 * List all upcoming/active special operating schedules for this store
 */
const getStoreSchedules = async (req, res, next) => {
  try {
    const storeId = getEffectiveStoreId(req);
    const store = await getStoreById(storeId);
    if (!store) {
      return res.status(404).json({ success: false, message: 'Store not found' });
    }
    const todayIST = getTodayISTDateString(new Date());
    const specialSchedules = store.specialSchedules || {};

    // Sort upcoming schedules by date ascending
    const scheduleList = Object.keys(specialSchedules)
      .filter((dateStr) => dateStr >= todayIST)
      .sort()
      .map((dateStr) => specialSchedules[dateStr]);

    const holidayOrderConflict = await findHolidayConflictOrders(storeId, specialSchedules, todayIST);

    res.status(200).json({
      success: true,
      storeId,
      storeName: store.name,
      normalTimings: store.timings || '08:00 AM - 08:00 PM',
      todayIST,
      todaySchedule: specialSchedules[todayIST] || null,
      upcomingSchedules: scheduleList,
      allSchedules: specialSchedules,
      holidayOrderConflict,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/store-admin/schedule
 * Create or edit a special operating schedule for a single date, multiple dates, or date range
 */
const setStoreSchedule = async (req, res, next) => {
  try {
    const storeId = getEffectiveStoreId(req);
    const { date, dates, startDate, endDate, mode, openTime, closeTime, customerNote } = req.body;

    const todayIST = getTodayISTDateString(new Date());

    // Resolve list of target dates (supports single date, dates array, or startDate -> endDate range)
    let targetDates = [];
    if (Array.isArray(dates) && dates.length > 0) {
      targetDates = dates.filter((d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d));
    } else if (startDate && endDate) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
        return res.status(400).json({ success: false, message: 'Start date and end date must be in YYYY-MM-DD format.' });
      }
      if (startDate > endDate) {
        return res.status(400).json({ success: false, message: 'Start date cannot be after end date.' });
      }
      const [sY, sM, sD] = startDate.split('-').map(Number);
      const [eY, eM, eD] = endDate.split('-').map(Number);
      const startUtc = new Date(Date.UTC(sY, sM - 1, sD));
      const endUtc = new Date(Date.UTC(eY, eM - 1, eD));

      const cur = new Date(startUtc);
      while (cur <= endUtc) {
        targetDates.push(cur.toISOString().slice(0, 10));
        cur.setUTCDate(cur.getUTCDate() + 1);
      }
    } else if (date && typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
      targetDates = [date];
    }

    if (targetDates.length === 0) {
      return res.status(400).json({ success: false, message: 'At least one valid date in YYYY-MM-DD format is required.' });
    }

    // Filter out past dates
    const validDates = targetDates.filter((d) => d >= todayIST);
    if (validDates.length === 0) {
      return res.status(400).json({ success: false, message: 'Cannot configure schedules for past dates.' });
    }

    const validModes = ['half_day', 'late_opening', 'custom_hours', 'closed'];
    if (!validModes.includes(mode)) {
      return res.status(400).json({ success: false, message: `Invalid schedule mode. Must be one of: ${validModes.join(', ')}` });
    }

    const store = await getStoreById(storeId);
    if (!store) {
      return res.status(404).json({ success: false, message: 'Store not found' });
    }

    const specialSchedules = { ...(store.specialSchedules || {}) };
    const nowIso = new Date().toISOString();
    const updatedBy = req.user?.email || req.user?.name || 'storeadmin';

    for (const d of validDates) {
      specialSchedules[d] = {
        date: d,
        mode,
        openTime: (mode === 'late_opening' || mode === 'custom_hours') ? (openTime || '12:00') : '08:00',
        closeTime: (mode === 'half_day' || mode === 'custom_hours') ? (closeTime || '11:00') : '20:00',
        customerNote: (customerNote || '').trim(),
        updatedAt: nowIso,
        updatedBy,
      };
    }

    await updateStoreFS(storeId, { specialSchedules });

    const holidayOrderConflict = await findHolidayConflictOrders(storeId, specialSchedules, todayIST);

    const message = validDates.length > 1
      ? `Operating schedule successfully set for ${validDates.length} days (${validDates[0]} to ${validDates[validDates.length - 1]}).`
      : `Operating schedule for ${validDates[0]} updated successfully.`;

    res.status(200).json({
      success: true,
      message,
      targetDates: validDates,
      schedule: specialSchedules[validDates[0]],
      specialSchedules,
      holidayOrderConflict,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/store-admin/schedule/shift-holiday-orders
 * Shifts active orders scheduled during closed holiday dates to the next store opening date at 09:00 AM IST.
 */
const shiftHolidayOrders = async (req, res, next) => {
  try {
    const storeId = getEffectiveStoreId(req);
    const store = await getStoreById(storeId);
    if (!store) {
      return res.status(404).json({ success: false, message: 'Store not found' });
    }

    const todayIST = getTodayISTDateString(new Date());
    const tomorrowIST = shiftYmd(todayIST, 1);
    const specialSchedules = store.specialSchedules || {};
    const conflictSummary = await findHolidayConflictOrders(storeId, specialSchedules, todayIST);

    if (!conflictSummary || conflictSummary.affectedOrders.length === 0) {
      return res.status(200).json({
        success: true,
        shiftedCount: 0,
        message: 'No active holiday-conflicted orders require shifting.',
      });
    }

    const storeOrders = await getStoreOrders(storeId).catch(() => []);
    const orderById = new Map(storeOrders.map((o) => [String(o.orderId || o.id), o]));
    const nowIso = new Date().toISOString();
    let shiftedCount = 0;

    for (const conflict of conflictSummary.affectedOrders) {
      const existingOrder = orderById.get(String(conflict.orderId));
      if (!existingOrder) continue;
      const openDateIST = conflict.reopeningDateIST;
      const [y, m, d] = openDateIST.split('-').map(Number);
      const target9AmUtc = new Date(Date.UTC(y, m - 1, d, 3, 30, 0, 0)).toISOString();
      const shortOpenDate = formatShortISTDate(openDateIST);
      const newSlot = openDateIST === tomorrowIST
        ? 'Next-Day Delivery: Tomorrow by 09:00 AM'
        : `Morning Delivery: ${shortOpenDate} by 09:00 AM`;

      const existingTimeline = Array.isArray(existingOrder.timeline) ? existingOrder.timeline : [];
      const docId = existingOrder.id || existingOrder.orderId || conflict.orderId;
      await updateDoc('orders', docId, {
        scheduledDeliveryDate: openDateIST,
        targetDeliveryTime: target9AmUtc,
        isNextDayOrder: true,
        deliverySlot: newSlot,
        etaStage: 'SCHEDULED_NEXT_DAY',
        updatedAt: nowIso,
        timeline: [
          ...existingTimeline,
          {
            status: existingOrder.status || 'Pending',
            timestamp: nowIso,
            note: `Delivery shifted to store opening date (${shortOpenDate} by 09:00 AM) due to holiday schedule.`,
          },
        ],
      });
      shiftedCount += 1;
      emitOrderStatusUpdate({
        ...existingOrder,
        scheduledDeliveryDate: openDateIST,
        targetDeliveryTime: target9AmUtc,
        isNextDayOrder: true,
        deliverySlot: newSlot,
        etaStage: 'SCHEDULED_NEXT_DAY',
      });
    }

    invalidateStoreOrdersCache(storeId);

    res.status(200).json({
      success: true,
      shiftedCount,
      reopeningDateIST: conflictSummary.reopeningDateIST,
      reopeningShortDate: conflictSummary.reopeningShortDate,
      message: `Shifted ${shiftedCount} active order(s) to ${conflictSummary.reopeningShortDate} by 09:00 AM.`,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * DELETE /api/store-admin/schedule/:date
 * Remove a special operating schedule for a given date or multiple dates
 */
const removeStoreSchedule = async (req, res, next) => {
  try {
    const storeId = getEffectiveStoreId(req);
    const { date } = req.params;
    const datesToDelete = req.body?.dates || (date ? date.split(',') : []);

    if (datesToDelete.length === 0) {
      return res.status(400).json({ success: false, message: 'Date is required' });
    }

    const store = await getStoreById(storeId);
    if (!store) {
      return res.status(404).json({ success: false, message: 'Store not found' });
    }

    const specialSchedules = { ...(store.specialSchedules || {}) };
    for (const d of datesToDelete) {
      delete specialSchedules[d.trim()];
    }

    await updateStoreFS(storeId, { specialSchedules });

    res.status(200).json({
      success: true,
      message: datesToDelete.length > 1
        ? `Special schedules for ${datesToDelete.length} days removed. Store will follow standard operating hours.`
        : `Special schedule for ${datesToDelete[0]} removed. Store will follow standard operating hours.`,
      specialSchedules,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/store-admin/remittances
 * List all cash remittance requests for this store
 */
const getStoreRemittances = async (req, res, next) => {
  try {
    const storeId = getEffectiveStoreId(req);
    const remittances = await getStoreRemittancesFS(storeId);
    res.status(200).json({ success: true, count: remittances.length, remittances });
  } catch (error) {
    next(error);
  }
};

/**
 * PATCH /api/store-admin/remittances/:id/confirm
 * Store admin confirms physical cash deposit received from rider
 */
const confirmRemittance = async (req, res, next) => {
  try {
    const { id } = req.params;
    const confirmed = await confirmRemittanceTransactional(id, req.user);

    res.status(200).json({
      success: true,
      message: `Cash remittance confirmed successfully.`,
      remittance: confirmed,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/store-admin/remittances/collect
 * Store admin directly receives and settles cash from a rider at the counter
 */
const collectRiderCash = async (req, res, next) => {
  try {
    const storeId = getEffectiveStoreId(req);
    const { riderId, amount, notes } = req.body;
    if (!riderId) return res.status(400).json({ success: false, message: 'Rider ID is required' });
    const numAmount = Number(amount);
    if (isNaN(numAmount) || numAmount <= 0) {
      return res.status(400).json({ success: false, message: 'Valid deposit amount greater than zero is required' });
    }

    const rider = await getDoc('users', riderId);
    if (!rider) return res.status(404).json({ success: false, message: 'Rider not found' });

    // 1. Submit remittance record
    const { remittance } = await submitRemittance({
      rider,
      amount: numAmount,
      notes: notes || 'Counter cash settlement collected by Store Admin',
      storeId,
      storeName: req.user?.storeName || `Store ${storeId}`,
    });

    // 2. Confirm it immediately
    const confirmed = await confirmRemittanceTransactional({
      remittanceId: remittance.remittanceId || remittance.id,
      adminUser: req.user,
      notes: notes || 'Cash received and verified at counter',
    });

    const newCashInHand = await calculateRiderCashInHand(rider.id, rider.phone);

    res.status(200).json({
      success: true,
      message: `₹${numAmount.toFixed(2)} cash collected from ${rider.name} and settled successfully.`,
      remittance: confirmed,
      remainingCashInHand: newCashInHand,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/store-admin/batches/check-feasibility
 * Evaluate route feasibility for a candidate set of orders
 */
const checkBatchFeasibility = async (req, res, next) => {
  try {
    const storeId = getEffectiveStoreId(req);
    const { orderIds } = req.body;

    if (!Array.isArray(orderIds) || orderIds.length === 0) {
      return res.status(400).json({ success: false, message: 'orderIds array is required' });
    }

    const store = await getStoreById(storeId);
    const batchGeo = Array.isArray(store?.location?.coordinates) ? store.location.coordinates : null;
    const storeCoords = {
      lat: store?.lat || (batchGeo ? Number(batchGeo[1]) : 0) || 23.371071,
      lng: store?.lng || (batchGeo ? Number(batchGeo[0]) : 0) || 85.3124648,
    };

    const orders = [];
    for (const id of orderIds) {
      const o = await getOrderByIdFS(String(id).trim());
      if (o) orders.push(o);
    }

    if (orders.length !== orderIds.length) {
      return res.status(404).json({ success: false, message: 'One or more orders could not be found' });
    }

    const result = await evaluateRouteFeasibility({
      storeId,
      storeCoords,
      orders,
    });

    res.status(200).json({
      success: true,
      ...result,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/store-admin/batches/assign
 * Create and dispatch a delivery batch atomically
 */
const createDeliveryBatch = async (req, res, next) => {
  try {
    const storeId = getEffectiveStoreId(req);
    const { riderId, orderIds } = req.body;

    if (!riderId || !Array.isArray(orderIds) || orderIds.length === 0) {
      return res.status(400).json({ success: false, message: 'riderId and orderIds array are required' });
    }

    const result = await createDeliveryBatchTransactional({
      storeId,
      riderId,
      orderIds,
      adminUser: req.user,
    });

    const { batch, orders, rider } = result;

    for (const item of orders) {
      const ord = await getOrderByIdFS(item.orderId);
      if (ord) {
        emitOrderStatusUpdate(ord.orderId || ord.id, ord);
        if (ord.customer?.userId) {
          notificationService.sendToUser(ord.customer.userId, {
            title: 'Order Dispatched',
            body: `${rider.name} has picked up your order and is out for delivery.`,
            data: {
              notificationType: 'ORDER_STATUS',
              orderId: ord.orderId || ord.id,
              status: 'Out for Delivery',
              clickAction: `/dashboard?orderId=${ord.orderId || ord.id}`,
            },
          }).catch((err) => console.warn('[FCM] Customer rider push error:', err.message));
        }
      }
    }

    notificationService.sendToRider(rider.id || riderId, {
      title: 'New Delivery Batch Assigned',
      body: `You have been assigned ${orders.length} deliveries. Deliver to #${orders[0].orderId} first.`,
      data: {
        notificationType: 'DELIVERY_BATCH_ASSIGNMENT',
        batchId: batch.batchId,
        clickAction: `/rider/orders/${orders[0].orderId}`,
      },
    }).catch((err) => console.warn('[FCM] Rider assignment push error:', err.message));

    res.status(200).json({
      success: true,
      message: `Batch of ${orders.length} orders assigned to ${rider.name} successfully.`,
      batch,
      orders,
      rider,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/store-admin/batches/settings
 * Retrieve configurable batch limits for this store
 */
const getStoreBatchSettings = async (req, res, next) => {
  try {
    let storeId = getEffectiveStoreId(req);
    if (!storeId || storeId === 'all') storeId = 'S001';
    const config = await getStoreBatchConfig(storeId);
    res.status(200).json({ success: true, config, settings: config });
  } catch (error) {
    next(error);
  }
};

/**
 * PATCH /api/store-admin/batches/settings
 * Update configurable batch limits for this store
 */
const updateStoreBatchSettings = async (req, res, next) => {
  try {
    let storeId = getEffectiveStoreId(req);
    if (!storeId || storeId === 'all') storeId = 'S001';
    const config = await updateStoreBatchConfig(storeId, req.body);
    res.status(200).json({
      success: true,
      message: 'Batch settings updated successfully.',
      config,
      settings: config,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/v1/store-admin/payments
 * Payments ledger with date range, method, status, search filter, summary KPIs, and backend pagination.
 */
const getStorePayments = async (req, res, next) => {
  try {
    const storeId = getEffectiveStoreId(req);
    const {
      startDate,
      endDate,
      paymentMethod,
      paymentStatus,
      search,
      page = 1,
      limit = 25,
    } = req.query || {};

    let allStoreOrders = await getStoreOrders(storeId, null, { includeMigrated: true });

    const result = filterAndAggregatePayments({
      orders: allStoreOrders,
      startDate,
      endDate,
      paymentMethod,
      paymentStatus,
      search,
      page,
      limit,
    });

    res.status(200).json({
      success: true,
      orders: result.orders,
      pagination: result.pagination,
      summaryKpis: result.summaryKpis,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/v1/store-admin/payments/export
 * Download CSV formatted for Chartered Accountant (CA) tax & earnings reconciliation.
 */
const exportStorePayments = async (req, res, next) => {
  try {
    const storeId = getEffectiveStoreId(req);
    const {
      startDate,
      endDate,
      paymentMethod,
      paymentStatus,
      search,
    } = req.query || {};

    let allStoreOrders = await getStoreOrders(storeId, null, { includeMigrated: true });

    const result = filterAndAggregatePayments({
      orders: allStoreOrders,
      startDate,
      endDate,
      paymentMethod,
      paymentStatus,
      search,
      page: 1,
      limit: 100000,
    });

    const csvData = generatePaymentsCsv(result.allFilteredOrders);
    const filename = `teffes_${storeId}_payments_${startDate || 'all'}_to_${endDate || 'all'}.csv`;

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.status(200).send(csvData);
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getDashboardOverview,
  getOrders,
  updateOrderStatus,
  delayPrepTime,
  getInventory,
  updateInventoryItem,
  transferDefreezeStock,
  recordInventoryWaste,
  getInventoryHistory,
  getStoreCustomers,
  getCustomerOrderHistory,
  exportStoreCustomers,
  getDeliverySlots,
  updateDeliverySlot,
  getReturnRequests,
  updateReturnStatus,
  assignRiderToReturnRequest,
  verifyReturnOtp,
  getRiders,
  getRiderTracking,
  assignRiderToOrder,
  getStoreStatus,
  updateStoreStatus,
  getStoreSchedules,
  setStoreSchedule,
  shiftHolidayOrders,
  removeStoreSchedule,
  getStoreRemittances,
  confirmRemittance,
  collectRiderCash,
  checkBatchFeasibility,
  createDeliveryBatch,
  getStoreBatchSettings,
  updateStoreBatchSettings,
  createManualOrder,
  modifyOrderItems,
  getStorePayments,
  exportStorePayments,
  getEffectiveStoreId,
};
