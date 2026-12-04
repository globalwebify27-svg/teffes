/**
 * WhatsApp Notification Service (AiSensy API Campaign + Durable Firestore Outbox)
 *
 * Guarantees:
 * - API key & campaign names stay strictly in backend environment variables.
 * - Multi-store isolation: looks up the relevant store's own whatsappSettings / phone fallback.
 * - Atomic deduplication via deterministic Firestore document ID (`${orderId}_${eventType}`).
 * - Durable outbox with background retry & exponential backoff on transient failures.
 * - Accurate status tracking (`PENDING`, `PROCESSING`, `ACCEPTED`, `RETRY_SCHEDULED`, `FAILED`, `SKIPPED`).
 * - Exact template parameter mapping matching approved AiSensy / Meta WhatsApp templates.
 */

const { getDb, getDoc, queryDocs, updateDoc, runTransaction } = require('../lib/firestore');
const { getStoreById } = require('./firestore/store.firestore.service');

const AISENSY_ENDPOINT = 'https://backend.aisensy.com/campaign/t1/api/v2';
const OUTBOX_COLLECTION = 'whatsapp_notifications';
const MAX_ATTEMPTS = 5;
const RETRY_BACKOFF_MS = [15 * 1000, 60 * 1000, 3 * 60 * 1000, 10 * 60 * 1000, 30 * 60 * 1000];
const STALE_PROCESSING_MS = 2 * 60 * 1000;
const WORKER_INTERVAL_MS = 30 * 1000;

const EVENT_TYPES = {
  ORDER_CONFIRM_CUSTOMER: 'ORDER_CONFIRM_CUSTOMER',
  ORDER_CONFIRM_STORE: 'ORDER_CONFIRM_STORE',
  ORDER_DELIVERED_CUSTOMER: 'ORDER_DELIVERED_CUSTOMER',
  ORDER_DELIVERED_STORE: 'ORDER_DELIVERED_STORE',
};

let workerTimer = null;
let workerCycleRunning = false;

/**
 * Resolve campaign names from env dynamically (never hardcoded secrets).
 */
const getCampaignName = (eventType) => {
  switch (eventType) {
    case EVENT_TYPES.ORDER_CONFIRM_CUSTOMER:
      return (process.env.AISENSY_CAMPAIGN_ORDER_CONFIRM_CUSTOMER || 'teffes_order_confirm_customer').trim();
    case EVENT_TYPES.ORDER_CONFIRM_STORE:
      return (process.env.AISENSY_CAMPAIGN_ORDER_CONFIRM_STORE || 'teffes_order_confirm_store').trim();
    case EVENT_TYPES.ORDER_DELIVERED_CUSTOMER:
      return (process.env.AISENSY_CAMPAIGN_ORDER_DELIVERED_CUSTOMER || 'teffes_order_delivered_customer').trim();
    case EVENT_TYPES.ORDER_DELIVERED_STORE:
      return (process.env.AISENSY_CAMPAIGN_ORDER_DELIVERED_STORE || 'teffes_order_delivered_store').trim();
    default:
      return '';
  }
};

/**
 * Normalize phone numbers to E.164 format (+91XXXXXXXXXX for India).
 * Rejects dummy/placeholder numbers such as 9999999999 or <10 digits.
 */
const normalizeWhatsAppPhone = (rawPhone) => {
  if (rawPhone === undefined || rawPhone === null) {
    return { valid: false, reason: 'Missing phone number' };
  }

  const raw = String(rawPhone).trim();
  if (!raw) {
    return { valid: false, reason: 'Empty phone number' };
  }

  const hasPlus = raw.startsWith('+');
  const digits = raw.replace(/\D/g, '');

  if (digits.length < 10 || digits.length > 15) {
    return { valid: false, reason: `Invalid phone digit count (${digits.length})` };
  }

  // Reject all identical digits (e.g. 9999999999, 0000000000, 1111111111) or obvious test sequences
  if (/^(\d)\1+$/.test(digits) || /^(\d)\1{9}$/.test(digits.slice(-10)) || digits.slice(-10) === '1234567890') {
    return { valid: false, reason: 'Placeholder/dummy phone number rejected' };
  }

  // Indian 10-digit mobile number starting 6-9
  if (digits.length === 10) {
    if (!/^[6-9]\d{9}$/.test(digits)) {
      return { valid: false, reason: 'Invalid 10-digit Indian mobile number' };
    }
    return { valid: true, phone: `+91${digits}` };
  }

  // Indian 11-digit number with leading 0
  if (digits.length === 11 && digits.startsWith('0')) {
    const local = digits.slice(1);
    if (!/^[6-9]\d{9}$/.test(local)) {
      return { valid: false, reason: 'Invalid 11-digit Indian mobile number' };
    }
    return { valid: true, phone: `+91${local}` };
  }

  // Indian 12-digit number starting with 91
  if (digits.length === 12 && digits.startsWith('91')) {
    const local = digits.slice(2);
    if (!/^[6-9]\d{9}$/.test(local)) {
      return { valid: false, reason: 'Invalid +91 Indian mobile number' };
    }
    return { valid: true, phone: `+${digits}` };
  }

  // International E.164 format if explicitly prefixed with +
  if (hasPlus && !digits.startsWith('0')) {
    return { valid: true, phone: `+${digits}` };
  }

  return { valid: false, reason: 'Unrecognized phone format' };
};

/**
 * Meta WhatsApp API forbids newlines, tabs, and >3 consecutive spaces inside template parameters.
 */
const sanitizeParam = (value, fallback = 'N/A', maxLen = 400) => {
  if (value === undefined || value === null) return fallback;
  const cleaned = String(value)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 3)}...`;
};

const formatOrderIdParam = (order) => {
  const raw = String(order?.orderId || order?.id || order?._id || '').replace(/^#/, '').trim();
  return sanitizeParam(raw, 'TEF-ORDER', 40);
};

const formatAmountParam = (order) => {
  const rawAmt = order?.amount != null ? order.amount : order?.totalAmount;
  const num = Number(rawAmt);
  if (!Number.isFinite(num) || num < 0) return '₹0';
  const formatted = Number.isInteger(num) ? String(num) : num.toFixed(2);
  return `₹${formatted}`;
};

const formatItemsParam = (order) => {
  if (Array.isArray(order?.items) && order.items.length > 0) {
    const joined = order.items
      .map((item) => {
        const name = item?.name || item?.itemName || 'Fresh Cut';
        const wt = item?.netWeight || item?.weight || item?.selectedWeight;
        const qty = Number(item?.quantity) || 1;
        return wt ? `${name} (${wt}) ×${qty}` : `${name} ×${qty}`;
      })
      .join(', ');
    return sanitizeParam(joined, 'Fresh Cuts Order', 300);
  }
  return sanitizeParam(order?.itemSummary, 'Fresh Cuts Order', 300);
};

const formatPaymentMethodParam = (order) => {
  return sanitizeParam(order?.paymentMethod, 'Cash on Delivery', 60);
};

const resolveCustomerName = (order) => {
  const name = order?.customer?.name || order?.customerName;
  return sanitizeParam(name, 'Valued Customer', 60);
};

const resolveCustomerPhone = (order) => {
  return order?.customer?.phone || order?.customerPhone || order?.phone || '';
};

const resolveCanonicalStoreId = (rawStoreId) => {
  const clean = String(rawStoreId || 'S001').trim();
  if (clean === 'S002' || clean === 'S004') return 'S004';
  return clean;
};

/**
 * Resolve Store Admin document & WhatsApp recipient configuration for a given store.
 */
const resolveStoreAndRecipient = async (order) => {
  const rawStoreId = String(order?.storeId || 'S001').trim();
  let store = await getStoreById(rawStoreId);
  if (!store) {
    const canonicalId = resolveCanonicalStoreId(rawStoreId);
    if (canonicalId !== rawStoreId) {
      store = await getStoreById(canonicalId);
    }
  }

  const effectiveStoreId = store?.storeId || resolveCanonicalStoreId(rawStoreId);
  const wsSettings = store?.whatsappSettings || {};
  const enabled = wsSettings.enabled !== false;

  // Resolve Store Manager display name (prefer active assigned Store Admin user, fallback to store.admin)
  let managerName = '';
  if (order?.createdByType === 'self_store_admin' && order?.createdByAdminName) {
    managerName = order.createdByAdminName;
  } else {
    try {
      const admins = await queryDocs('users', (ref) => ref.where('role', '==', 'storeadmin'));
      const matched = (admins || []).find(
        (a) => a.isActive !== false && (a.storeId === effectiveStoreId || a.storeId === rawStoreId)
      );
      if (matched?.name) managerName = matched.name.trim();
    } catch (_) {}
    if (!managerName && store?.admin && store.admin.trim() && store.admin.trim() !== '—') {
      managerName = store.admin.trim();
    }
  }
  if (!managerName) {
    managerName = store?.name || order?.storeName || 'Store Manager';
  }

  if (!enabled) {
    return {
      store,
      storeId: effectiveStoreId,
      managerName: sanitizeParam(managerName, 'Store Manager', 60),
      skip: true,
      skipReason: `Store ${effectiveStoreId} has WhatsApp notifications disabled`,
    };
  }

  // Use configured whatsappSettings.recipientNumber first; fallback to store.phone only when recipientNumber is blank
  const configuredNumber = typeof wsSettings.recipientNumber === 'string' ? wsSettings.recipientNumber.trim() : '';
  const rawRecipient = configuredNumber || (typeof store?.phone === 'string' ? store.phone.trim() : '');
  const usedFallback = !configuredNumber && Boolean(rawRecipient);

  const normalized = normalizeWhatsAppPhone(rawRecipient);
  if (!normalized.valid) {
    return {
      store,
      storeId: effectiveStoreId,
      managerName: sanitizeParam(managerName, 'Store Manager', 60),
      skip: true,
      skipReason: `Store ${effectiveStoreId} WhatsApp recipient invalid/missing: ${normalized.reason}`,
    };
  }

  return {
    store,
    storeId: effectiveStoreId,
    managerName: sanitizeParam(managerName, 'Store Manager', 60),
    recipientPhone: normalized.phone,
    usedFallback,
    skip: false,
  };
};

/**
 * Guard against dispatching WhatsApp alerts for automated tests or legacy migrated records.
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
    sid.startsWith('TEST_') ||
    sid.startsWith('E2E_')
  );
};

/**
 * Build exact AiSensy payload (excluding apiKey for safe Firestore persistence).
 */
const buildTemplateParams = (eventType, order, storeContext = null) => {
  const customerName = resolveCustomerName(order);
  const orderId = formatOrderIdParam(order);
  const itemsList = formatItemsParam(order);
  const amount = formatAmountParam(order);
  const paymentMethod = formatPaymentMethodParam(order);
  const managerName = storeContext?.managerName || sanitizeParam(order?.storeName, 'Store Manager', 60);

  switch (eventType) {
    case EVENT_TYPES.ORDER_CONFIRM_CUSTOMER:
      // {{1}}=Customer name, {{2}}=Order ID, {{3}}=Items list, {{4}}=Total amount, {{5}}=Payment method
      return [customerName, orderId, itemsList, amount, paymentMethod];

    case EVENT_TYPES.ORDER_CONFIRM_STORE:
      // {{1}}=Store Manager name, {{2}}=Order ID, {{3}}=Customer name, {{4}}=Items list, {{5}}=Total amount, {{6}}=Payment method
      return [managerName, orderId, customerName, itemsList, amount, paymentMethod];

    case EVENT_TYPES.ORDER_DELIVERED_CUSTOMER:
      // {{1}}=Customer name, {{2}}=Order ID, {{3}}=Order amount
      return [customerName, orderId, amount];

    case EVENT_TYPES.ORDER_DELIVERED_STORE:
      // {{1}}=Store Manager name, {{2}}=Order ID, {{3}}=Customer name, {{4}}=Order amount
      return [managerName, orderId, customerName, amount];

    default:
      throw new Error(`Unsupported WhatsApp eventType: ${eventType}`);
  }
};

/**
 * Default HTTP dispatcher to AiSensy API v2.
 * Can be overridden in automated unit tests via options.httpSender.
 */
const sendViaAiSensyApi = async ({ campaignName, destination, userName, templateParams, source }) => {
  const apiKey = (process.env.AISENSY_API_KEY || '').trim();
  if (!apiKey) {
    return {
      ok: false,
      retryable: true,
      statusCode: 0,
      error: 'AISENSY_API_KEY is not configured in backend environment variables',
    };
  }

  const requestBody = {
    apiKey,
    campaignName,
    destination,
    userName,
    source: source || 'Teffes Backend',
    templateParams,
  };

  try {
    const response = await fetch(AISENSY_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(12000),
    });

    const rawText = await response.text();
    let parsedBody = null;
    try {
      parsedBody = rawText ? JSON.parse(rawText) : null;
    } catch (_) {
      parsedBody = { raw: rawText };
    }

    if (response.ok) {
      return {
        ok: true,
        statusCode: response.status,
        data: parsedBody,
      };
    }

    // Permanent 4xx errors (bad template params, invalid campaign name, unauthorized key) shouldn't spin retries
    // 408 Request Timeout & 429 Too Many Requests ARE transient/retryable
    const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
    const errMsg =
      parsedBody?.message ||
      parsedBody?.error ||
      parsedBody?.raw ||
      `AiSensy API returned HTTP ${response.status}`;

    return {
      ok: false,
      retryable,
      statusCode: response.status,
      error: String(errMsg).slice(0, 500),
      data: parsedBody,
    };
  } catch (err) {
    return {
      ok: false,
      retryable: true,
      statusCode: 0,
      error: `Network/Timeout error calling AiSensy: ${err.message}`,
    };
  }
};

/**
 * Enqueue a single notification job into Firestore with atomic deduplication.
 * Uses `${orderId}_${eventType}` as the deterministic document ID.
 */
const enqueueNotification = async ({ order, eventType, options = {} }) => {
  const cleanOrderId = formatOrderIdParam(order);
  const docId = `${cleanOrderId}_${eventType}`;
  const campaignName = getCampaignName(eventType);
  const nowIso = new Date().toISOString();

  if (!campaignName) {
    console.warn(`[WhatsApp] Skipping ${docId}: Missing campaign name for ${eventType}`);
    return { queued: false, reason: 'Missing campaign name', docId };
  }

  let recipientPhone = null;
  let userName = '';
  let storeId = resolveCanonicalStoreId(order?.storeId);
  let skipReason = null;
  let storeContext = null;

  if (eventType === EVENT_TYPES.ORDER_CONFIRM_STORE || eventType === EVENT_TYPES.ORDER_DELIVERED_STORE) {
    storeContext = await resolveStoreAndRecipient(order);
    storeId = storeContext.storeId;
    userName = storeContext.managerName;
    if (storeContext.skip) {
      skipReason = storeContext.skipReason;
    } else {
      recipientPhone = storeContext.recipientPhone;
    }
  } else {
    userName = resolveCustomerName(order);
    const normalized = normalizeWhatsAppPhone(resolveCustomerPhone(order));
    if (!normalized.valid) {
      skipReason = `Customer phone invalid/missing: ${normalized.reason}`;
    } else {
      recipientPhone = normalized.phone;
    }
  }

  const templateParams = buildTemplateParams(eventType, order, storeContext);
  const db = getDb();
  const docRef = db.collection(OUTBOX_COLLECTION).doc(docId);

  const initialStatus = skipReason ? 'SKIPPED' : 'PENDING';
  const docData = {
    id: docId,
    _id: docId,
    orderId: cleanOrderId,
    eventType,
    storeId,
    campaignName,
    destination: recipientPhone || '',
    userName,
    templateParams,
    source: eventType.includes('STORE') ? 'Teffes Store Alert' : 'Teffes Customer Order',
    status: initialStatus,
    attempts: 0,
    maxAttempts: MAX_ATTEMPTS,
    lastError: skipReason || null,
    nextRetryAt: skipReason ? null : nowIso,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  let claimed = false;
  await runTransaction(async (transaction) => {
    const existingSnap = await transaction.get(docRef);
    if (existingSnap.exists) {
      // Atomic dedup: already claimed by a prior request or webhook
      claimed = false;
      return;
    }
    transaction.set(docRef, docData);
    claimed = true;
  });

  if (!claimed) {
    console.log(`[WhatsApp] Deduplicated: ${docId} already exists, skipping.`);
    return { queued: false, deduplicated: true, docId };
  }

  if (skipReason) {
    console.log(`[WhatsApp] Marked SKIPPED (${docId}): ${skipReason}`);
    return { queued: false, skipped: true, reason: skipReason, docId };
  }

  console.log(`[WhatsApp] Enqueued ${docId} -> campaign=${campaignName}, dest=${recipientPhone}, params=${JSON.stringify(templateParams)}`);
  return { queued: true, docId, job: docData };
};

/**
 * Process a single outbox job by docId with transactional PROCESSING lock.
 */
const processNotificationJob = async (docId, options = {}) => {
  const db = getDb();
  const docRef = db.collection(OUTBOX_COLLECTION).doc(docId);
  const httpSender = options.httpSender || sendViaAiSensyApi;
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  let claimedJob = null;

  await runTransaction(async (transaction) => {
    const snap = await transaction.get(docRef);
    if (!snap.exists) return;

    const job = snap.data();
    const isStaleProcessing =
      job.status === 'PROCESSING' &&
      job.processingStartedAt &&
      (nowMs - new Date(job.processingStartedAt).getTime()) > STALE_PROCESSING_MS;

    const isDueRetry =
      job.status === 'RETRY_SCHEDULED' &&
      (!job.nextRetryAt || new Date(job.nextRetryAt).getTime() <= nowMs);

    const isPending = job.status === 'PENDING';

    if (!isPending && !isDueRetry && !isStaleProcessing) {
      return;
    }

    if ((Number(job.attempts) || 0) >= (Number(job.maxAttempts) || MAX_ATTEMPTS)) {
      transaction.update(docRef, {
        status: 'FAILED',
        lastError: job.lastError || 'Max retry attempts reached',
        updatedAt: nowIso,
      });
      return;
    }

    claimedJob = {
      ...job,
      attempts: (Number(job.attempts) || 0) + 1,
    };

    transaction.update(docRef, {
      status: 'PROCESSING',
      attempts: claimedJob.attempts,
      processingStartedAt: nowIso,
      updatedAt: nowIso,
    });
  });

  if (!claimedJob) {
    return { processed: false, docId };
  }

  const result = await httpSender({
    campaignName: claimedJob.campaignName,
    destination: claimedJob.destination,
    userName: claimedJob.userName,
    templateParams: claimedJob.templateParams,
    source: claimedJob.source,
  });

  const doneIso = new Date().toISOString();

  if (result.ok) {
    await updateDoc(OUTBOX_COLLECTION, docId, {
      status: 'ACCEPTED',
      acceptedAt: doneIso,
      httpStatus: result.statusCode || 200,
      providerResponse: result.data || null,
      lastError: null,
      nextRetryAt: null,
      updatedAt: doneIso,
    });
    console.log(`[WhatsApp] ACCEPTED ${docId} (attempt ${claimedJob.attempts}) -> ${claimedJob.destination}`);
    return { processed: true, status: 'ACCEPTED', docId };
  }

  const attempts = claimedJob.attempts;
  const maxAttempts = Number(claimedJob.maxAttempts) || MAX_ATTEMPTS;

  if (result.retryable && attempts < maxAttempts) {
    const backoff = RETRY_BACKOFF_MS[Math.min(attempts - 1, RETRY_BACKOFF_MS.length - 1)];
    const nextRetryIso = new Date(Date.now() + backoff).toISOString();
    await updateDoc(OUTBOX_COLLECTION, docId, {
      status: 'RETRY_SCHEDULED',
      httpStatus: result.statusCode || 0,
      lastError: result.error,
      providerResponse: result.data || null,
      nextRetryAt: nextRetryIso,
      updatedAt: doneIso,
    });
    console.warn(`[WhatsApp] RETRY_SCHEDULED ${docId} (attempt ${attempts}/${maxAttempts}, next=${nextRetryIso}): ${result.error}`);
    return { processed: true, status: 'RETRY_SCHEDULED', docId, error: result.error };
  }

  await updateDoc(OUTBOX_COLLECTION, docId, {
    status: 'FAILED',
    httpStatus: result.statusCode || 0,
    lastError: result.error,
    providerResponse: result.data || null,
    nextRetryAt: null,
    updatedAt: doneIso,
  });
  console.error(`[WhatsApp] FAILED ${docId} (attempt ${attempts}, HTTP ${result.statusCode}): ${result.error}`);
  return { processed: true, status: 'FAILED', docId, error: result.error };
};

/**
 * Enqueue & asynchronously dispatch an order event (both customer and store admin notifications).
 * Guarantees caller HTTP flow never throws or stalls on notification errors.
 */
const dispatchOrderEventNotifications = async (order, eventGroup, options = {}) => {
  try {
    if (!order || (isNonLiveOrder(order) && !options.allowTestOrders)) {
      return { skipped: true, reason: 'Non-live or missing order' };
    }

    const events =
      eventGroup === 'CREATED'
        ? [EVENT_TYPES.ORDER_CONFIRM_CUSTOMER, EVENT_TYPES.ORDER_CONFIRM_STORE]
        : eventGroup === 'DELIVERED'
          ? [EVENT_TYPES.ORDER_DELIVERED_CUSTOMER, EVENT_TYPES.ORDER_DELIVERED_STORE]
          : [];

    if (events.length === 0) {
      return { skipped: true, reason: `Unknown eventGroup: ${eventGroup}` };
    }

    const results = {};
    for (const ev of events) {
      try {
        const res = await enqueueNotification({ order, eventType: ev, options });
        results[ev] = res;
        if (res.queued && res.docId) {
          if (options.awaitDispatch) {
            await processNotificationJob(res.docId, options);
          } else {
            // Schedule async dispatch without blocking caller; durable outbox persists even if server restarts
            Promise.resolve().then(() => processNotificationJob(res.docId, options)).catch((err) => {
              console.error(`[WhatsApp] Async dispatch error for ${res.docId}:`, err.message);
            });
          }
        }
      } catch (innerErr) {
        console.error(`[WhatsApp] Enqueue error for ${ev}:`, innerErr.message);
        results[ev] = { queued: false, error: innerErr.message };
      }
    }

    return results;
  } catch (err) {
    console.error('[WhatsApp] dispatchOrderEventNotifications unexpected error:', err.message);
    return { error: err.message };
  }
};

const notifyOrderCreated = (order, options = {}) => {
  return dispatchOrderEventNotifications(order, 'CREATED', options);
};

const notifyOrderDelivered = (order, options = {}) => {
  return dispatchOrderEventNotifications(order, 'DELIVERED', options);
};

/**
 * Sweep pending / due retry / stale processing outbox jobs from Firestore.
 * Queries each status separately so queued future retries never starve new PENDING notifications.
 */
const sweepPendingNotifications = async (options = {}) => {
  if (workerCycleRunning) return 0;
  workerCycleRunning = true;
  let processedCount = 0;

  try {
    const nowMs = Date.now();
    const [pendingJobs, retryJobs, processingJobs] = await Promise.all([
      queryDocs(OUTBOX_COLLECTION, (ref) => ref.where('status', '==', 'PENDING').limit(25)),
      queryDocs(OUTBOX_COLLECTION, (ref) => ref.where('status', '==', 'RETRY_SCHEDULED').limit(50)),
      queryDocs(OUTBOX_COLLECTION, (ref) => ref.where('status', '==', 'PROCESSING').limit(25)),
    ]);

    const dueRetryJobs = (retryJobs || [])
      .filter((job) => !job.nextRetryAt || new Date(job.nextRetryAt).getTime() <= nowMs)
      .slice(0, 25);

    const staleProcessingJobs = (processingJobs || []).filter(
      (job) =>
        job.processingStartedAt &&
        (nowMs - new Date(job.processingStartedAt).getTime()) > STALE_PROCESSING_MS
    );

    const orderedCandidates = [
      ...(pendingJobs || []),
      ...dueRetryJobs,
      ...staleProcessingJobs,
    ];

    for (const job of orderedCandidates) {
      const res = await processNotificationJob(job.id, options);
      if (res.processed) processedCount += 1;
    }
  } catch (err) {
    console.warn('[WhatsApp Worker] Sweep warning:', err.message);
  } finally {
    workerCycleRunning = false;
  }

  return processedCount;
};

/**
 * Start durable background retry worker on server startup.
 */
const startNotificationWorker = () => {
  if (workerTimer) return;
  // Recover any pending jobs shortly after boot, then poll every 30s
  setTimeout(() => {
    sweepPendingNotifications().catch(() => {});
  }, 5000).unref();

  workerTimer = setInterval(() => {
    sweepPendingNotifications().catch(() => {});
  }, WORKER_INTERVAL_MS);
  if (typeof workerTimer.unref === 'function') {
    workerTimer.unref();
  }
  console.log('[WhatsApp] Durable notification retry worker active (30s interval)');
};

const stopNotificationWorker = () => {
  if (workerTimer) {
    clearInterval(workerTimer);
    workerTimer = null;
  }
};

module.exports = {
  EVENT_TYPES,
  OUTBOX_COLLECTION,
  getCampaignName,
  normalizeWhatsAppPhone,
  sanitizeParam,
  buildTemplateParams,
  resolveStoreAndRecipient,
  enqueueNotification,
  processNotificationJob,
  notifyOrderCreated,
  notifyOrderDelivered,
  sweepPendingNotifications,
  startNotificationWorker,
  stopNotificationWorker,
};
