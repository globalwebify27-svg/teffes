/**
 * Google Analytics 4 (GA4) Measurement Protocol Service
 *
 * Sends server-side `purchase` events for confirmed Web and Flutter App orders
 * with strictly: transaction_id, value, and currency ('INR').
 * Fully non-blocking, fail-safe, and deduplicated by orderId.
 */

const GA4_COLLECT_ENDPOINT = 'https://www.google-analytics.com/mp/collect';
const DEFAULT_CURRENCY = 'INR';
const MAX_DEDUP_CACHE_SIZE = 1000;

const trackedOrderIds = new Set();

/**
 * Guard against tracking automated QA/E2E/legacy migrated records in production GA4.
 */
const isNonLiveOrder = (order) => {
  if (!order) return true;
  if (order.isTest === true || order.isMigrated === true) return true;
  const oid = String(order.orderId || order.id || order._id || '').toUpperCase();
  const sid = String(order.storeId || '').toUpperCase();
  return (
    oid.startsWith('TEST_') ||
    oid.startsWith('E2E_') ||
    oid.startsWith('LEGACY-') ||
    oid.startsWith('TEF-QA') ||
    sid.startsWith('TEST_') ||
    sid.startsWith('E2E_')
  );
};

/**
 * Remember a tracked orderId in a bounded FIFO Set to avoid memory growth.
 */
const markOrderTracked = (orderId) => {
  if (trackedOrderIds.size >= MAX_DEDUP_CACHE_SIZE) {
    const oldest = trackedOrderIds.values().next().value;
    if (oldest !== undefined) trackedOrderIds.delete(oldest);
  }
  trackedOrderIds.add(orderId);
};

/**
 * Build the exact GA4 Measurement Protocol payload for a confirmed purchase.
 */
const buildPurchasePayload = (order) => {
  const transactionId = String(order?.orderId || order?.id || order?._id || '').trim();
  const rawValue = Number(order?.totalAmount ?? order?.amount ?? 0);
  const value = Number.isFinite(rawValue) && rawValue >= 0
    ? Math.round(rawValue * 100) / 100
    : 0;
  const clientId = String(order?.customer?.userId || transactionId).trim();

  return {
    client_id: clientId,
    events: [
      {
        name: 'purchase',
        params: {
          transaction_id: transactionId,
          value,
          currency: DEFAULT_CURRENCY,
        },
      },
    ],
  };
};

/**
 * Default HTTP dispatcher to Google Analytics 4 Measurement Protocol.
 */
const sendViaMeasurementProtocol = async ({ measurementId, apiSecret, payload }) => {
  const url =
    `${GA4_COLLECT_ENDPOINT}?measurement_id=${encodeURIComponent(measurementId)}` +
    `&api_secret=${encodeURIComponent(apiSecret)}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(5000),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    return {
      ok: false,
      statusCode: response.status,
      error: `GA4 MP HTTP ${response.status}${errText ? `: ${errText.slice(0, 200)}` : ''}`,
    };
  }

  return { ok: true, statusCode: response.status };
};

/**
 * Fire-and-forget server-side GA4 `purchase` event for a confirmed order.
 * Never throws so checkout, order creation, and payment verification cannot be impacted.
 */
const trackPurchaseEvent = async (order, options = {}) => {
  let reservedId = null;
  try {
    if (!order) {
      return { tracked: false, skipped: true, reason: 'Missing order' };
    }

    if (!options.allowTestOrders && isNonLiveOrder(order)) {
      return { tracked: false, skipped: true, reason: 'Non-live/test order skipped' };
    }

    const payload = buildPurchasePayload(order);
    const transactionId = payload.events[0].params.transaction_id;
    if (!transactionId) {
      return { tracked: false, skipped: true, reason: 'Missing orderId/transaction_id' };
    }

    const measurementId = String(
      options.measurementId !== undefined ? options.measurementId : (process.env.GA4_MEASUREMENT_ID || '')
    ).trim();
    const apiSecret = String(
      options.apiSecret !== undefined ? options.apiSecret : (process.env.GA4_API_SECRET || '')
    ).trim();

    if (!measurementId || !apiSecret) {
      return { tracked: false, skipped: true, reason: 'GA4_MEASUREMENT_ID or GA4_API_SECRET not configured' };
    }

    if (!options.skipDedup && trackedOrderIds.has(transactionId)) {
      return { tracked: false, deduplicated: true, transactionId };
    }

    if (!options.skipDedup) {
      markOrderTracked(transactionId);
      reservedId = transactionId;
    }

    const sender = options.httpSender || sendViaMeasurementProtocol;
    const result = await sender({ measurementId, apiSecret, payload });

    if (!result?.ok) {
      if (reservedId) trackedOrderIds.delete(reservedId);
      console.warn(`[Analytics] GA4 purchase warning (${transactionId}): ${result?.error || 'Unknown error'}`);
      return { tracked: false, transactionId, error: result?.error || 'GA4 request failed' };
    }

    return { tracked: true, transactionId, payload };
  } catch (err) {
    if (reservedId) trackedOrderIds.delete(reservedId);
    console.warn('[Analytics] GA4 purchase error:', err.message);
    return { tracked: false, error: err.message };
  }
};

module.exports = {
  GA4_COLLECT_ENDPOINT,
  DEFAULT_CURRENCY,
  isNonLiveOrder,
  buildPurchasePayload,
  trackPurchaseEvent,
  _clearDedupCacheForTests: () => trackedOrderIds.clear(),
};
