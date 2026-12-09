/**
 * Payment Ledger & Accounting Service
 * Computes authoritative financial metrics, normalized payment states,
 * backend pagination, and CA-compliant CSV exports.
 */

const { parseDateMillis } = require('../lib/firestore');

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/**
 * Normalizes payment method to one of: 'COD', 'Online', 'Wallet'.
 */
const normalizePaymentMethod = (method) => {
  const m = String(method || '').toLowerCase().trim();
  if (m.includes('wallet')) return 'Wallet';
  if (m.includes('online') || m.includes('payu') || m.includes('card') || m.includes('upi') || m.includes('netbanking') || m.includes('prepaid')) {
    return 'Online';
  }
  if (m.includes('cod') || m.includes('cash')) return 'COD';
  return 'COD';
};

/**
 * Normalizes payment status according to strict business logic:
 * - COD: If order marked 'Delivered' or 'Completed', status is 'Paid'.
 *        If 'Cancelled' or 'Rejected', status is 'Cancelled'.
 *        Otherwise, status is 'Pending Collection'.
 * - Online / Wallet: If order is 'Cancelled', status is 'Refunded' or 'Cancelled'.
 *        If explicit paymentStatus is 'Refunded', 'Refunded'.
 *        Otherwise, status is 'Paid'.
 */
const normalizePaymentStatus = (order) => {
  const explicitStatus = String(order.paymentStatus || '').trim().toLowerCase();
  const orderStatus = String(order.status || order.orderStatus || '').trim().toLowerCase();
  const method = normalizePaymentMethod(order.paymentMethod);

  if (orderStatus === 'cancelled' || orderStatus === 'rejected') {
    if (explicitStatus === 'refunded') return 'Refunded';
    return 'Cancelled';
  }

  if (method === 'COD') {
    if (orderStatus === 'delivered' || orderStatus === 'completed') {
      return 'Paid';
    }
    return 'Pending Collection';
  }

  // Online or Wallet
  if (explicitStatus === 'refunded') return 'Refunded';
  if (explicitStatus === 'failed') return 'Failed';
  return 'Paid';
};

/**
 * Extract IST Date (YYYY-MM-DD), formatted date (DD/MM/YYYY), and time (hh:mm A).
 */
const getISTDateTime = (rawDate) => {
  const millis = parseDateMillis(rawDate);
  if (!millis) {
    return {
      millis: 0,
      istDate: '',
      istFormattedDate: 'N/A',
      istFormattedTime: 'N/A',
    };
  }

  const istDateObj = new Date(millis + IST_OFFSET_MS);
  const yyyy = istDateObj.getUTCFullYear();
  const mm = String(istDateObj.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(istDateObj.getUTCDate()).padStart(2, '0');
  const hours = istDateObj.getUTCHours();
  const minutes = String(istDateObj.getUTCMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  const h12 = hours % 12 || 12;

  return {
    millis,
    istDate: `${yyyy}-${mm}-${dd}`,
    istFormattedDate: `${dd}/${mm}/${yyyy}`,
    istFormattedTime: `${String(h12).padStart(2, '0')}:${minutes} ${ampm}`,
  };
};

/**
 * Normalizes an individual order for payments ledger.
 */
const normalizeOrderForPayment = (order) => {
  const { millis, istDate, istFormattedDate, istFormattedTime } = getISTDateTime(order.createdAt);
  const normMethod = normalizePaymentMethod(order.paymentMethod);
  const normStatus = normalizePaymentStatus(order);

  // Compute subtotal safely
  let subtotal = Number(order.subtotal || order.itemsSubtotal);
  if (isNaN(subtotal) || subtotal <= 0) {
    if (Array.isArray(order.items) && order.items.length > 0) {
      subtotal = order.items.reduce((sum, it) => sum + (Number(it.price) || 0) * (Number(it.quantity) || 1), 0);
    } else {
      subtotal = Number(order.totalAmount || order.amount) || 0;
    }
  }

  const customerName = order.customer?.name || order.customerName || 'Guest Customer';
  const customerPhone = order.customer?.phone || order.customerPhone || (typeof order.shippingAddress === 'object' ? order.shippingAddress?.phone : '') || 'N/A';
  const shippingAddress = typeof order.shippingAddress === 'string'
    ? order.shippingAddress
    : (order.shippingAddress?.address || order.customer?.address || 'N/A');

  const items = Array.isArray(order.items)
    ? order.items.map((it) => ({
        name: it.name || it.title || 'Fresh Cut',
        quantity: Number(it.quantity) || 1,
        price: Number(it.price) || 0,
        netWeight: it.netWeight || '',
        cutType: it.cutType || '',
      }))
    : [];

  const tipVal = Number(order.tip || order.tipAmount || 0);
  const discountVal = Number(order.discount || order.discountAmount || 0);
  const totalVal = Number(order.totalAmount || order.amount || 0);

  return {
    id: order.orderId || order.id,
    orderId: order.orderId || order.id,
    createdAt: order.createdAt,
    epoch: millis,
    istDate,
    istFormattedDate,
    istFormattedTime,
    customerName,
    customerPhone,
    shippingAddress,
    fulfillmentType: order.fulfillmentType || (order.pickupMode ? 'pickup' : 'delivery'),
    pickupMode: Boolean(order.pickupMode),
    orderStatus: order.status || 'Pending',
    status: order.status || 'Pending',
    subtotal: Math.round(subtotal),
    deliveryFee: Number(order.deliveryFee) || 0,
    rainSurgeFee: Number(order.rainSurgeFee) || 0,
    tip: tipVal,
    tipAmount: tipVal,
    discount: discountVal,
    discountAmount: discountVal,
    totalAmount: totalVal,
    amount: totalVal,
    paymentMethod: order.paymentMethod || 'Cash on Delivery',
    normalizedMethod: normMethod,
    paymentStatus: normStatus,
    payuPaymentId: order.payuPaymentId || order.txnid || order.paymentDetails?.mihpayid || order.paymentDetails?.txnid || '',
    storeId: order.storeId || 'S001',
    storeName: order.storeName || (order.storeId === 'S001' ? 'Kishore Ganj Hub' : order.storeId),
    items,
    deliverySlot: order.deliverySlot || '',
    deliveryOtp: order.deliveryOtp || '',
  };
};

/**
 * Normalize an Order ID or search query by stripping leading '#' characters and whitespace.
 */
const normalizeOrderIdTerm = (val) => String(val ?? '').trim().replace(/^[#\s]+/, '').toLowerCase();

/**
 * Filter, aggregate, and paginate orders for Payments Ledger.
 */
const filterAndAggregatePayments = ({
  orders = [],
  startDate,
  endDate,
  paymentMethod,
  paymentStatus,
  search,
  storeId,
  page = 1,
  limit = 25,
}) => {
  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 25));

  // 1. Normalize all orders
  let normalizedList = orders.map(normalizeOrderForPayment);

  // 2. Filter by Store ID (if provided and not 'all')
  if (storeId && storeId !== 'all') {
    const sId = String(storeId).trim().toLowerCase();
    normalizedList = normalizedList.filter((o) => String(o.storeId || '').toLowerCase() === sId);
  }

  // 3. Filter by Date Range (IST YYYY-MM-DD)
  if (startDate && startDate.trim()) {
    const start = startDate.trim();
    normalizedList = normalizedList.filter((o) => o.istDate && o.istDate >= start);
  }
  if (endDate && endDate.trim()) {
    const end = endDate.trim();
    normalizedList = normalizedList.filter((o) => o.istDate && o.istDate <= end);
  }

  // 4. Filter by Payment Method
  if (paymentMethod && paymentMethod !== 'all' && paymentMethod !== 'All') {
    const targetMethod = paymentMethod.trim().toLowerCase();
    normalizedList = normalizedList.filter((o) => o.normalizedMethod.toLowerCase() === targetMethod);
  }

  // 5. Filter by Payment Status
  if (paymentStatus && paymentStatus !== 'all' && paymentStatus !== 'All') {
    const targetStatus = paymentStatus.trim().toLowerCase();
    normalizedList = normalizedList.filter((o) => {
      const ps = o.paymentStatus.toLowerCase();
      if (targetStatus === 'pending') {
        return ps.includes('pending');
      }
      return ps === targetStatus;
    });
  }

  // 6. Filter by Search Query (Order ID, Name, Phone) — tolerate leading '#' on Order IDs
  if (search && search.trim()) {
    const q = search.trim().toLowerCase();
    const orderQ = normalizeOrderIdTerm(q);
    normalizedList = normalizedList.filter((o) =>
      (orderQ && normalizeOrderIdTerm(o.orderId).includes(orderQ)) ||
      o.customerName.toLowerCase().includes(q) ||
      o.customerPhone.toLowerCase().includes(q)
    );
  }

  // 7. Calculate Summary KPIs across ALL filtered records
  let grossRevenue = 0;
  let codRevenue = 0;
  let onlineRevenue = 0;
  let walletRevenue = 0;
  let pendingAmount = 0;
  let refundAmount = 0;
  let paidCount = 0;
  let pendingCount = 0;
  let cancelledCount = 0;

  for (const o of normalizedList) {
    const amt = Number(o.totalAmount) || 0;
    if (o.paymentStatus === 'Paid') {
      grossRevenue += amt;
      paidCount++;
      if (o.normalizedMethod === 'COD') {
        codRevenue += amt;
      } else if (o.normalizedMethod === 'Online') {
        onlineRevenue += amt;
      } else if (o.normalizedMethod === 'Wallet') {
        walletRevenue += amt;
      }
    } else if (o.paymentStatus === 'Pending Collection') {
      pendingAmount += amt;
      pendingCount++;
    } else if (o.paymentStatus === 'Refunded') {
      refundAmount += amt;
    } else if (o.paymentStatus === 'Cancelled') {
      cancelledCount++;
    }
  }

  const summaryKpis = {
    grossRevenue: Math.round(grossRevenue),
    codRevenue: Math.round(codRevenue),
    onlineRevenue: Math.round(onlineRevenue),
    walletRevenue: Math.round(walletRevenue),
    pendingAmount: Math.round(pendingAmount),
    refundAmount: Math.round(refundAmount),
    totalOrders: normalizedList.length,
    paidCount,
    pendingCount,
    cancelledCount,
  };

  // 8. Paginate the filtered slice
  const totalOrders = normalizedList.length;
  const totalPages = Math.max(1, Math.ceil(totalOrders / limitNum));
  const offset = (pageNum - 1) * limitNum;
  const paginatedOrders = normalizedList.slice(offset, offset + limitNum);

  return {
    orders: paginatedOrders,
    allFilteredOrders: normalizedList,
    pagination: {
      page: pageNum,
      limit: limitNum,
      totalOrders,
      totalPages,
    },
    summaryKpis,
  };
};

/**
 * Generates a clean, CA-compliant CSV string.
 */
const generatePaymentsCsv = (orders = []) => {
  const escapeCsv = (val) => {
    if (val === null || val === undefined) return '""';
    const str = String(val).replace(/"/g, '""');
    return `"${str}"`;
  };

  const headers = [
    'Order ID',
    'Date (IST)',
    'Time (IST)',
    'Store Hub',
    'Customer Name',
    'Customer Phone',
    'Delivery Address',
    'Ordered Items',
    'Subtotal (INR)',
    'Delivery Fee (INR)',
    'Rain Surge (INR)',
    'Rider Tip (INR)',
    'Discount (INR)',
    'Net Amount Paid (INR)',
    'Payment Method',
    'Payment Status',
    'Gateway Ref / Txn ID',
    'Order Status',
  ];

  const rows = orders.map((o) => {
    const itemsSummary = Array.isArray(o.items)
      ? o.items.map((i) => `${i.name} (x${i.quantity})`).join('; ')
      : '';

    return [
      escapeCsv(o.orderId),
      escapeCsv(o.istFormattedDate),
      escapeCsv(o.istFormattedTime),
      escapeCsv(o.storeName || o.storeId),
      escapeCsv(o.customerName),
      escapeCsv(o.customerPhone),
      escapeCsv(o.shippingAddress),
      escapeCsv(itemsSummary),
      o.subtotal || 0,
      o.deliveryFee || 0,
      o.rainSurgeFee || 0,
      o.tip || 0,
      o.discount || 0,
      o.totalAmount || 0,
      escapeCsv(o.normalizedMethod || o.paymentMethod),
      escapeCsv(o.paymentStatus),
      escapeCsv(o.payuPaymentId || 'N/A'),
      escapeCsv(o.orderStatus || o.status),
    ].join(',');
  });

  return [headers.map((h) => `"${h}"`).join(','), ...rows].join('\r\n');
};

module.exports = {
  normalizePaymentMethod,
  normalizePaymentStatus,
  getISTDateTime,
  normalizeOrderForPayment,
  filterAndAggregatePayments,
  generatePaymentsCsv,
};
