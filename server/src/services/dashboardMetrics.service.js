const { getTodayISTDateString } = require('../utils/etaCalculator');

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
 */
const getOrderDeliveryDateIST = (order) => {
  if (!order) return '';

  if (order.scheduledDeliveryDate && typeof order.scheduledDeliveryDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(order.scheduledDeliveryDate)) {
    return order.scheduledDeliveryDate;
  }

  const targetMs = parseDateToMillis(order.targetDeliveryTime);
  if (targetMs) {
    const istMs = targetMs + (5.5 * 60 * 60 * 1000);
    return new Date(istMs).toISOString().slice(0, 10);
  }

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
const isOrderInDateRange = (order, timeRange = 'all', customStart = '', customEnd = '', refTodayIST = null) => {
  const mode = String(timeRange || 'all').toLowerCase();
  if (mode === 'all') return true;

  const deliveryDate = getOrderDeliveryDateIST(order);
  if (!deliveryDate) return false;

  const todayIST = refTodayIST || getTodayISTDateString();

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
 * Shared KPI + latest orders calculation used identically by Store Admin (single store)
 * and Super Admin (all platform stores, plus optional extra KPIs like Active stores).
 */
const buildDashboardOrdersOverview = ({
  orders = [],
  allRiders = [],
  activeRidersCount = null,
  timeRange = 'all',
  customStart = '',
  customEnd = '',
  page = 1,
  limit = 50,
  extraKpis = [],
  refTodayIST = null,
}) => {
  const filteredOrders = orders
    .filter((o) => isOrderInDateRange(o, timeRange, customStart, customEnd, refTodayIST))
    .slice()
    .sort((a, b) => {
      const aMs = parseDateToMillis(a.createdAt || a.created_at || a.orderDate) || 0;
      const bMs = parseDateToMillis(b.createdAt || b.created_at || b.orderDate) || 0;
      return bMs - aMs;
    });

  const totalOrdersCount = filteredOrders.length;
  const totalRevenue = filteredOrders
    .filter((o) => o.status !== 'Cancelled' && o.status !== 'Rejected')
    .reduce((sum, o) => sum + (Number(o.amount ?? o.totalAmount ?? 0)), 0);

  const pendingOrdersCount = filteredOrders.filter((o) =>
    ['Pending', 'Cutting', 'Ready', 'Out for Delivery'].includes(o.status)
  ).length;

  const completedOrdersCount = filteredOrders.filter((o) =>
    o.status === 'Delivered' || o.status === 'Completed'
  ).length;

  const totalRidersCount = allRiders.length;
  const resolvedActiveRiders =
    activeRidersCount !== null
      ? activeRidersCount
      : allRiders.filter((r) => r.isActive !== false).length;

  const formattedRevenue = new Intl.NumberFormat('en-IN', {
    maximumFractionDigits: 1,
    minimumFractionDigits: 0,
  }).format(totalRevenue);

  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 50));
  const totalPages = Math.ceil(totalOrdersCount / safeLimit) || 1;
  const safePage = Math.max(1, Number(page) || 1);
  const offset = (safePage - 1) * safeLimit;
  const pagedOrders = filteredOrders.slice(offset, offset + safeLimit);

  const mode = String(timeRange || 'all').toLowerCase();
  const kpis = [
    {
      icon: 'receipt_long',
      label: 'Total orders',
      value: `${totalOrdersCount}`,
      sub: mode === 'today' ? "Today's placed orders" : mode === 'all' ? 'All time placed orders' : 'In selected period',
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
      sub: `${resolvedActiveRiders} active on field`,
      color: '#0284c7',
      tab: 'riders',
      hasInfo: true,
      infoText: 'Total delivery fleet partners registered in system',
    },
    ...extraKpis,
  ];

  return {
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
      page: safePage,
      pageSize: safeLimit,
      totalItems: totalOrdersCount,
      totalPages,
    },
  };
};

/**
 * Builds a storeId -> canonical store.name lookup map from stores documents.
 */
const buildStoreNameMap = (stores = []) => {
  const map = new Map();
  for (const s of stores || []) {
    const name = String(s?.name || '').trim();
    if (!name) continue;
    if (s.storeId) map.set(String(s.storeId).trim(), name);
    if (s.id) map.set(String(s.id).trim(), name);
  }
  // Resolve legacy Doranda alias S002 <-> S004 consistently
  if (map.has('S004') && !map.has('S002')) map.set('S002', map.get('S004'));
  if (map.has('S002') && !map.has('S004')) map.set('S004', map.get('S002'));
  return map;
};

/**
 * Normalizes every order's storeName to match its authoritative store in `stores`.
 */
const normalizeOrderStoreNames = (orders = [], storeNameMap = new Map()) =>
  (orders || []).map((o) => {
    const sId = String(o?.storeId || '').trim();
    const canonicalName = sId ? storeNameMap.get(sId) : null;
    return canonicalName && o.storeName !== canonicalName
      ? { ...o, storeName: canonicalName }
      : o;
  });

/**
 * Escapes a single CSV cell according to RFC 4180.
 */
const escapeCsvCell = (val) => {
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
};

/**
 * Filters and sorts platform orders for Super Admin listing/CSV export.
 */
const filterPlatformOrdersList = (orders = [], options = {}) => {
  const { status, storeId, area, date, matchesSearch } = options;
  const cleanStatus = status && status !== 'All' && status !== 'all' ? String(status).trim() : null;
  const cleanStoreId = storeId && storeId !== 'all' && storeId !== 'All' ? String(storeId).trim() : null;
  const cleanArea = area && area !== 'All' && area !== 'all' ? String(area).trim() : null;
  const cleanDate = date ? String(date).trim() : null;

  const targetStoreIds = cleanStoreId
    ? (cleanStoreId === 'S004' || cleanStoreId === 'S002' ? ['S004', 'S002'] : [cleanStoreId])
    : null;

  return (orders || [])
    .filter((o) => {
      if (cleanStatus && o.status !== cleanStatus) return false;
      if (targetStoreIds) {
        const orderStoreId = String(o.storeId || '').trim();
        if (!targetStoreIds.includes(orderStoreId)) return false;
      }
      if (cleanArea && typeof matchesSearch === 'function' && !matchesSearch(o, cleanArea)) {
        return false;
      }
      if (cleanDate && String(o.createdAt || '').substring(0, 10) !== cleanDate) {
        return false;
      }
      return true;
    })
    .slice()
    .sort((a, b) => (parseDateToMillis(b.createdAt) || 0) - (parseDateToMillis(a.createdAt) || 0));
};

/**
 * Generates a UTF-8 BOM CSV export string for platform orders.
 */
const generateOrdersCsv = (orders = []) => {
  const headers = [
    'Order ID',
    'Created At (IST)',
    'Fulfillment Type',
    'Store ID',
    'Store Name',
    'Customer Name',
    'Customer Phone',
    'Alternate Phone',
    'Delivery Address',
    'Items',
    'Subtotal (INR)',
    'Delivery Fee (INR)',
    'Discount (INR)',
    'Total Amount (INR)',
    'Delivery Slot',
    'Payment Method',
    'Payment Status',
    'Order Status',
    'Cancellation Reason',
  ];

  const formatIstTimestamp = (iso) => {
    const ms = parseDateToMillis(iso);
    if (!ms) return String(iso || '');
    const istOffsetMs = 5.5 * 60 * 60 * 1000;
    return new Date(ms + istOffsetMs).toISOString().replace('T', ' ').slice(0, 19);
  };

  const rows = (orders || []).map((o) => {
    const isPickup =
      o.fulfillmentType === 'pickup' ||
      o.pickupMode === true ||
      String(o.deliverySlot || '').toLowerCase().includes('pickup') ||
      String(o.customer?.address || '').toLowerCase().includes('pickup');

    const itemsText =
      Array.isArray(o.items) && o.items.length > 0
        ? o.items
            .map((it) => `${it.name || it.itemName || 'Item'} x${it.quantity || it.qty || 1}${it.netWeight ? ` (${it.netWeight})` : ''}`)
            .join('; ')
        : o.itemSummary || '';

    const altPhone =
      o.receiverPhone || o.alternatePhone || o.customer?.receiverPhone || o.customer?.alternatePhone || '';

    const deliveryFeeVal = isPickup ? 0 : Number(o.deliveryFee ?? o.expressFee ?? 0) || 0;
    const discountVal = Number(o.discountAmount ?? o.discount ?? 0) || 0;
    const totalVal = Number(o.amount ?? o.totalAmount ?? 0) || 0;
    const subtotalVal = Number(o.itemsSubtotal ?? Math.max(0, totalVal - deliveryFeeVal + discountVal)) || 0;

    return [
      escapeCsvCell(o.orderId || o.id || ''),
      escapeCsvCell(formatIstTimestamp(o.createdAt)),
      escapeCsvCell(isPickup ? 'Store Pickup' : 'Home Delivery'),
      escapeCsvCell(o.storeId || ''),
      escapeCsvCell(o.storeName || o.storeId || ''),
      escapeCsvCell(o.customer?.name || ''),
      escapeCsvCell(o.customer?.phone || ''),
      escapeCsvCell(altPhone),
      escapeCsvCell(o.customer?.address || o.shippingAddress?.address || o.deliveryAddress || ''),
      escapeCsvCell(itemsText),
      subtotalVal.toFixed(2),
      deliveryFeeVal.toFixed(2),
      discountVal.toFixed(2),
      totalVal.toFixed(2),
      escapeCsvCell(o.deliverySlot || o.slot || ''),
      escapeCsvCell(o.paymentMethod || ''),
      escapeCsvCell(o.paymentStatus || ''),
      escapeCsvCell(o.status || ''),
      escapeCsvCell(o.cancellationReason || ''),
    ].join(',');
  });

  return '\uFEFF' + [headers.join(','), ...rows].join('\r\n');
};

module.exports = {
  parseDateToMillis,
  formatDDMMYYYY_IST,
  getCalendarDaysSinceOrderIST,
  getOrderDeliveryDateIST,
  isOrderInDateRange,
  buildDashboardOrdersOverview,
  buildStoreNameMap,
  normalizeOrderStoreNames,
  escapeCsvCell,
  filterPlatformOrdersList,
  generateOrdersCsv,
};
