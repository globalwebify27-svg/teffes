/**
 * Comprehensive QA Suite: AiSensy WhatsApp Integration + Store Isolation + PayU Guard
 * - Tests phone normalization, exact template parameter counts/orders,
 *   multi-store isolation, recipientNumber vs store.phone fallback,
 *   disabled notifications, atomic deduplication, transient retries,
 *   permanent failures, zero-secret persistence,
 *   Store Admin cross-store isolation (getEffectiveStoreId / updateStoreStatus / updateOrderStatus),
 *   PayU unpaid vs Paid order guard + duplicate webhook protection + COD/Wallet flows,
 *   and outbox worker non-starvation with >25 queued retries.
 */

require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env') });
const assert = require('assert');
const { getDb, createDoc, deleteDoc, getDoc } = require('../lib/firestore');
const { createStore, deleteStore, updateStore } = require('../services/firestore/store.firestore.service');
const whatsapp = require('../services/whatsappService');
const siteSettingsService = require('../services/firestore/siteSettings.firestore.service');
let overridePaymentSettings = null;
const origGetPaymentSettings = siteSettingsService.getPaymentSettings;
siteSettingsService.getPaymentSettings = async () => overridePaymentSettings || origGetPaymentSettings();

const storeAdminCtrl = require('../controllers/storeAdmin.controller');
const orderCtrl = require('../controllers/order.controller');
const paymentCtrl = require('../controllers/payment.controller');

const TEST_STORES = ['TEST_WA_S1', 'TEST_WA_S2', 'TEST_WA_OFF'];
const createdNotifIds = [];
const createdOrderIds = [];
const createdUserIds = [];
const createdProdIds = [];

const makeMockRes = () => {
  const out = { statusCode: 200, body: null };
  return {
    status(c) {
      out.statusCode = c;
      return this;
    },
    json(d) {
      out.body = d;
      return this;
    },
    out,
  };
};

async function cleanup() {
  for (const id of createdNotifIds) {
    await deleteDoc(whatsapp.OUTBOX_COLLECTION, id).catch(() => {});
  }
  for (const oid of createdOrderIds) {
    await deleteDoc('orders', oid).catch(() => {});
  }
  for (const uid of createdUserIds) {
    await deleteDoc('users', uid).catch(() => {});
  }
  for (const pid of createdProdIds) {
    await deleteDoc('products', pid).catch(() => {});
  }
  for (const sid of TEST_STORES) {
    await deleteStore(sid).catch(() => {});
  }
}

async function runTests() {
  console.log('\n🧪 Running AiSensy WhatsApp Integration + Hardening QA Suite...\n');

  try {
    // 1. Env & Campaign Names Check
    assert.strictEqual(
      whatsapp.getCampaignName(whatsapp.EVENT_TYPES.ORDER_CONFIRM_CUSTOMER),
      'teffes_order_confirm_customer'
    );
    assert.strictEqual(
      whatsapp.getCampaignName(whatsapp.EVENT_TYPES.ORDER_CONFIRM_STORE),
      'teffes_order_confirm_store'
    );
    assert.strictEqual(
      whatsapp.getCampaignName(whatsapp.EVENT_TYPES.ORDER_DELIVERED_CUSTOMER),
      'teffes_order_delivered_customer'
    );
    assert.strictEqual(
      whatsapp.getCampaignName(whatsapp.EVENT_TYPES.ORDER_DELIVERED_STORE),
      'teffes_order_delivered_store'
    );
    console.log('✅ 1. Campaign names match environment variables exactly.');

    // 2. Phone Normalization
    assert.deepStrictEqual(whatsapp.normalizeWhatsAppPhone('9279682955'), { valid: true, phone: '+919279682955' });
    assert.deepStrictEqual(whatsapp.normalizeWhatsAppPhone('+91 92796-82955'), { valid: true, phone: '+919279682955' });
    assert.deepStrictEqual(whatsapp.normalizeWhatsAppPhone('09279682955'), { valid: true, phone: '+919279682955' });
    assert.deepStrictEqual(whatsapp.normalizeWhatsAppPhone('919279682955'), { valid: true, phone: '+919279682955' });
    assert.strictEqual(whatsapp.normalizeWhatsAppPhone('9999999999').valid, false);
    assert.strictEqual(whatsapp.normalizeWhatsAppPhone('12345').valid, false);
    assert.strictEqual(whatsapp.normalizeWhatsAppPhone('').valid, false);
    console.log('✅ 2. Phone normalization & invalid/placeholder rejection passed.');

    // 3. Exact Template Params Mapping
    const sampleOrder = {
      orderId: '#TEF-QA-101',
      storeId: 'TEST_WA_S1',
      storeName: 'Test Store A',
      amount: 450,
      paymentMethod: 'Cash on Delivery',
      items: [
        { name: 'Chicken Curry\nCut', netWeight: '1 kg', quantity: 1 },
        { name: 'Mutton\tBoneless', netWeight: '500g', quantity: 2 },
      ],
      customer: {
        name: 'Rahul\nKumar',
        phone: '9876543210',
      },
    };
    const fakeStoreCtx = { managerName: 'Amit Manager' };

    assert.deepStrictEqual(
      whatsapp.buildTemplateParams(whatsapp.EVENT_TYPES.ORDER_CONFIRM_CUSTOMER, sampleOrder, fakeStoreCtx),
      ['Rahul Kumar', 'TEF-QA-101', 'Chicken Curry Cut (1 kg) ×1, Mutton Boneless (500g) ×2', '₹450', 'Cash on Delivery']
    );
    assert.deepStrictEqual(
      whatsapp.buildTemplateParams(whatsapp.EVENT_TYPES.ORDER_CONFIRM_STORE, sampleOrder, fakeStoreCtx),
      ['Amit Manager', 'TEF-QA-101', 'Rahul Kumar', 'Chicken Curry Cut (1 kg) ×1, Mutton Boneless (500g) ×2', '₹450', 'Cash on Delivery']
    );
    assert.deepStrictEqual(
      whatsapp.buildTemplateParams(whatsapp.EVENT_TYPES.ORDER_DELIVERED_CUSTOMER, sampleOrder, fakeStoreCtx),
      ['Rahul Kumar', 'TEF-QA-101', '₹450']
    );
    assert.deepStrictEqual(
      whatsapp.buildTemplateParams(whatsapp.EVENT_TYPES.ORDER_DELIVERED_STORE, sampleOrder, fakeStoreCtx),
      ['Amit Manager', 'TEF-QA-101', 'Rahul Kumar', '₹450']
    );
    console.log('✅ 3. All 4 template parameter counts, orders, and newline sanitization verified.');

    // 4. Multi-Store Setup & Recipient Resolution
    await cleanup();
    await createStore({
      storeId: 'TEST_WA_S1',
      name: 'QA Store 1',
      phone: '9000011111',
      admin: 'Manager One',
      isTest: true,
      whatsappSettings: { enabled: true, recipientNumber: '+91 98111-22233' },
    });
    await createStore({
      storeId: 'TEST_WA_S2',
      name: 'QA Store 2',
      phone: '9822233344',
      admin: 'Manager Two',
      isTest: true,
      whatsappSettings: { enabled: true, recipientNumber: '' },
    });
    await createStore({
      storeId: 'TEST_WA_OFF',
      name: 'QA Store Disabled',
      phone: '9833344455',
      admin: 'Manager Off',
      isTest: true,
      whatsappSettings: { enabled: false, recipientNumber: '9833344455' },
    });

    const r1 = await whatsapp.resolveStoreAndRecipient({ storeId: 'TEST_WA_S1' });
    assert.strictEqual(r1.skip, false);
    assert.strictEqual(r1.recipientPhone, '+919811122233');
    assert.strictEqual(r1.usedFallback, false);

    const r2 = await whatsapp.resolveStoreAndRecipient({ storeId: 'TEST_WA_S2' });
    assert.strictEqual(r2.skip, false);
    assert.strictEqual(r2.recipientPhone, '+919822233344');
    assert.strictEqual(r2.usedFallback, true);

    const r3 = await whatsapp.resolveStoreAndRecipient({ storeId: 'TEST_WA_OFF' });
    assert.strictEqual(r3.skip, true);

    await updateStore('TEST_WA_S1', { isOpen: false });
    const r1AfterPause = await whatsapp.resolveStoreAndRecipient({ storeId: 'TEST_WA_S1' });
    assert.strictEqual(r1AfterPause.recipientPhone, '+919811122233');
    console.log('✅ 4. Multi-store isolation, configured number priority, phone fallback, and disable flag verified.');

    // 5. Durable Outbox, Dispatch, Dedup & No Secret Persistence
    const calls = [];
    const mockOkSender = async (payload) => {
      calls.push(payload);
      return { ok: true, statusCode: 200, data: { submitted_message_id: 'msg_qa_ok' } };
    };

    const orderA = {
      ...sampleOrder,
      orderId: `TEF-QA-${Date.now()}`,
      storeId: 'TEST_WA_S1',
    };
    createdNotifIds.push(
      `${orderA.orderId}_ORDER_CONFIRM_CUSTOMER`,
      `${orderA.orderId}_ORDER_CONFIRM_STORE`,
      `${orderA.orderId}_ORDER_DELIVERED_CUSTOMER`,
      `${orderA.orderId}_ORDER_DELIVERED_STORE`
    );

    await whatsapp.notifyOrderCreated(orderA, {
      allowTestOrders: true,
      awaitDispatch: true,
      httpSender: mockOkSender,
    });
    assert.strictEqual(calls.length, 2);
    assert.strictEqual(calls[0].campaignName, 'teffes_order_confirm_customer');
    assert.strictEqual(calls[1].campaignName, 'teffes_order_confirm_store');
    assert.strictEqual(calls[1].destination, '+919811122233');

    await whatsapp.notifyOrderCreated(orderA, {
      allowTestOrders: true,
      awaitDispatch: true,
      httpSender: mockOkSender,
    });
    assert.strictEqual(calls.length, 2, 'Duplicate notifyOrderCreated must NOT re-send');

    await whatsapp.notifyOrderDelivered(orderA, {
      allowTestOrders: true,
      awaitDispatch: true,
      httpSender: mockOkSender,
    });
    assert.strictEqual(calls.length, 4);

    await whatsapp.notifyOrderDelivered(orderA, {
      allowTestOrders: true,
      awaitDispatch: true,
      httpSender: mockOkSender,
    });
    assert.strictEqual(calls.length, 4, 'Duplicate notifyOrderDelivered must NOT re-send');

    const db = getDb();
    const savedDoc = (await db.collection(whatsapp.OUTBOX_COLLECTION).doc(`${orderA.orderId}_ORDER_CONFIRM_STORE`).get()).data();
    assert.strictEqual(savedDoc.status, 'ACCEPTED');
    assert.strictEqual(JSON.stringify(savedDoc).includes('AISENSY'), false);
    assert.strictEqual(savedDoc.apiKey, undefined);
    console.log('✅ 5. Durable outbox, all 4 flows, atomic deduplication, and zero-secret persistence verified.');

    // 6. Transient failure -> RETRY_SCHEDULED -> Recovery to ACCEPTED
    const orderRetry = {
      ...sampleOrder,
      orderId: `TEF-QARETRY-${Date.now()}`,
      storeId: 'TEST_WA_S2',
    };
    const retryDocId = `${orderRetry.orderId}_ORDER_CONFIRM_STORE`;
    createdNotifIds.push(`${orderRetry.orderId}_ORDER_CONFIRM_CUSTOMER`, retryDocId);

    const enqRes = await whatsapp.enqueueNotification({
      order: orderRetry,
      eventType: whatsapp.EVENT_TYPES.ORDER_CONFIRM_STORE,
    });
    assert.strictEqual(enqRes.queued, true);

    const failRes = await whatsapp.processNotificationJob(retryDocId, {
      httpSender: async () => ({ ok: false, retryable: true, statusCode: 503, error: 'Service temporarily down' }),
    });
    assert.strictEqual(failRes.status, 'RETRY_SCHEDULED');

    await db.collection(whatsapp.OUTBOX_COLLECTION).doc(retryDocId).update({
      nextRetryAt: new Date(Date.now() - 1000).toISOString(),
    });
    const recRes = await whatsapp.processNotificationJob(retryDocId, { httpSender: mockOkSender });
    assert.strictEqual(recRes.status, 'ACCEPTED');
    console.log('✅ 6. Transient failure retry scheduling & automatic recovery verified.');

    // 7. Disabled Store + Invalid Phone safe handling (SKIPPED)
    const orderOff = {
      ...sampleOrder,
      orderId: `TEF-QAOFF-${Date.now()}`,
      storeId: 'TEST_WA_OFF',
      customer: { name: 'Bad Phone User', phone: '9999999999' },
    };
    createdNotifIds.push(`${orderOff.orderId}_ORDER_CONFIRM_CUSTOMER`, `${orderOff.orderId}_ORDER_CONFIRM_STORE`);
    const offRes = await whatsapp.notifyOrderCreated(orderOff, { allowTestOrders: true, awaitDispatch: true });
    assert.strictEqual(offRes.ORDER_CONFIRM_CUSTOMER.skipped, true);
    assert.strictEqual(offRes.ORDER_CONFIRM_STORE.skipped, true);
    console.log('✅ 7. Disabled store & invalid phone safe SKIPPED handling verified.');

    // 8. Store Admin Cross-Store Isolation
    assert.strictEqual(
      storeAdminCtrl.getEffectiveStoreId({ user: { role: 'storeadmin', storeId: 'S001' }, query: { storeId: 'S004' } }),
      'S001',
      'Store Admin must ignore query.storeId override'
    );
    assert.strictEqual(
      storeAdminCtrl.getEffectiveStoreId({ user: { role: 'storeadmin', storeId: 'S002' }, body: { storeId: 'S001' } }),
      'S004',
      'Store Admin S002 resolves only to own canonical S004 and ignores body.storeId'
    );
    assert.strictEqual(
      storeAdminCtrl.getEffectiveStoreId({ user: { role: 'superadmin' }, query: { storeId: 'S004' } }),
      'S004',
      'Super Admin must still be able to select another store'
    );

    // Cross-store mutation via updateStoreStatus must return 403 and leave TEST_WA_S2 intact
    const crossStatusRes = makeMockRes();
    await storeAdminCtrl.updateStoreStatus(
      {
        user: { role: 'storeadmin', storeId: 'TEST_WA_S1' },
        query: { storeId: 'TEST_WA_S2' },
        body: { whatsappSettings: { enabled: false, recipientNumber: '9999988888' } },
      },
      crossStatusRes,
      (e) => { throw e; }
    );
    assert.strictEqual(crossStatusRes.out.statusCode, 403, 'Cross-store updateStoreStatus must be 403 Forbidden');
    const s2AfterBlocked = await getDoc('stores', 'TEST_WA_S2');
    assert.strictEqual(s2AfterBlocked.whatsappSettings.enabled, true, 'TEST_WA_S2 must remain untouched');

    // Super Admin CAN update TEST_WA_S2
    const saStatusRes = makeMockRes();
    await storeAdminCtrl.updateStoreStatus(
      {
        user: { role: 'superadmin' },
        query: { storeId: 'TEST_WA_S2' },
        body: { whatsappSettings: { enabled: true, recipientNumber: '9822233399' } },
      },
      saStatusRes,
      (e) => { throw e; }
    );
    assert.strictEqual(saStatusRes.out.statusCode, 200);
    const s2AfterSA = await getDoc('stores', 'TEST_WA_S2');
    assert.strictEqual(s2AfterSA.whatsappSettings.recipientNumber, '9822233399');

    // Cross-store order status update must return 403
    const crossOrderId = `TEST_ORDER_S2_${Date.now()}`;
    createdOrderIds.push(crossOrderId);
    await createDoc('orders', crossOrderId, {
      id: crossOrderId,
      orderId: crossOrderId,
      storeId: 'TEST_WA_S2',
      status: 'Out for Delivery',
      amount: 300,
    });
    const crossOrdRes = makeMockRes();
    await storeAdminCtrl.updateOrderStatus(
      {
        user: { role: 'storeadmin', storeId: 'TEST_WA_S1' },
        params: { id: crossOrderId },
        body: { status: 'Delivered' },
      },
      crossOrdRes,
      (e) => { throw e; }
    );
    assert.strictEqual(crossOrdRes.out.statusCode, 403, 'Cross-store updateOrderStatus must be 403 Forbidden');
    console.log('✅ 8. Store Admin cross-store isolation & Super Admin override verified.');

    // 9. PayU Unpaid Order Guard + Webhook Transition + Duplicate Webhook + COD/Wallet Flow
    const spyNotifyCalls = [];
    const origNotifyCreated = whatsapp.notifyOrderCreated;
    whatsapp.notifyOrderCreated = async (ord, opts) => {
      spyNotifyCalls.push({
        orderId: ord.orderId,
        paymentMethod: ord.paymentMethod,
        paymentStatus: ord.paymentStatus,
      });
      return { spied: true };
    };

    try {
      overridePaymentSettings = { codEnabled: true, onlineEnabled: true, walletEnabled: true };
      const testUserId = `TEST_WA_USR_${Date.now()}`;
      createdUserIds.push(testUserId);
      await createDoc('users', testUserId, {
        id: testUserId,
        _id: testUserId,
        name: 'QA PayU Customer',
        phone: '9876543210',
        walletBalance: 1000,
        role: 'customer',
        isTest: true,
      });

      const testProdId = `TEST_WA_PROD_${Date.now()}`;
      createdProdIds.push(testProdId);
      await createDoc('products', testProdId, {
        id: testProdId,
        name: 'QA Chicken Cut',
        price: 300,
        inStock: true,
      });

      const makeOrderReq = (overrides = {}) => ({
        user: { id: testUserId, name: 'QA PayU Customer', phone: '9876543210', role: 'customer' },
        body: {
          orderId: `TEST_ORD_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
          items: [{ productId: testProdId, name: 'QA Chicken Cut', price: 300, quantity: 1 }],
          amount: 300,
          storeId: 'TEST_WA_S2',
          pickupMode: true,
          fulfillmentType: 'pickup',
          shippingAddress: 'Store Pickup',
          ...overrides,
        },
      });

      // 9a. Unpaid PayU order MUST NOT trigger WhatsApp confirmation
      const unpaidOrdId = `TEST_PAYU_UNPAID_${Date.now()}`;
      createdOrderIds.push(unpaidOrdId);
      const unpaidRes = makeMockRes();
      await orderCtrl.createOrder(
        makeOrderReq({
          orderId: unpaidOrdId,
          paymentMethod: 'Online Payment (PayU)',
          paymentStatus: 'Pending',
        }),
        unpaidRes,
        (e) => { throw e; }
      );
      assert.strictEqual(unpaidRes.out.statusCode, 201);
      assert.strictEqual(spyNotifyCalls.length, 0, 'Unpaid online order must NOT trigger notifyOrderCreated');

      // Attach txnid and simulate PayU webhook -> first transition to Paid MUST trigger once
      const txnId = `TXN_QA_${Date.now()}`;
      await db.collection('orders').doc(unpaidOrdId).update({ transactionId: txnId });

      const whRes1 = makeMockRes();
      await paymentCtrl.handlePayUWebhook(
        { body: { txnid: txnId, status: 'success', mihpayid: 'MIH_QA_1' } },
        whRes1,
        (e) => { throw e; }
      );
      assert.strictEqual(whRes1.out.statusCode, 200);
      assert.strictEqual(spyNotifyCalls.length, 1, 'First PayU Paid transition must trigger notifyOrderCreated once');
      assert.strictEqual(spyNotifyCalls[0].paymentStatus, 'Paid');

      // Duplicate PayU webhook -> MUST NOT trigger a second time
      const whRes2 = makeMockRes();
      await paymentCtrl.handlePayUWebhook(
        { body: { txnid: txnId, status: 'success', mihpayid: 'MIH_QA_1' } },
        whRes2,
        (e) => { throw e; }
      );
      assert.strictEqual(whRes2.out.statusCode, 200);
      assert.strictEqual(spyNotifyCalls.length, 1, 'Duplicate PayU webhook must NOT re-trigger notifyOrderCreated');

      // 9b. COD order MUST trigger immediately
      const codOrdId = `TEST_COD_${Date.now()}`;
      createdOrderIds.push(codOrdId);
      const codRes = makeMockRes();
      await orderCtrl.createOrder(
        makeOrderReq({ orderId: codOrdId, paymentMethod: 'Cash on Delivery', paymentStatus: 'Pending' }),
        codRes,
        (e) => { throw e; }
      );
      assert.strictEqual(codRes.out.statusCode, 201);
      assert.strictEqual(spyNotifyCalls.length, 2, 'COD order must trigger notifyOrderCreated immediately');

      // 9c. Wallet order MUST trigger immediately
      const walletOrdId = `TEST_WAL_${Date.now()}`;
      createdOrderIds.push(walletOrdId);
      const walletRes = makeMockRes();
      await orderCtrl.createOrder(
        makeOrderReq({ orderId: walletOrdId, paymentMethod: 'wallet' }),
        walletRes,
        (e) => { throw e; }
      );
      assert.strictEqual(walletRes.out.statusCode, 201);
      assert.strictEqual(spyNotifyCalls.length, 3, 'Wallet order must trigger notifyOrderCreated immediately');

      // 9d. Verified Paid PayU order via createOrder MUST trigger immediately
      const paidOnlineOrdId = `TEST_PAYU_PAID_${Date.now()}`;
      createdOrderIds.push(paidOnlineOrdId);
      const paidOnlineRes = makeMockRes();
      await orderCtrl.createOrder(
        makeOrderReq({
          orderId: paidOnlineOrdId,
          paymentMethod: 'Online Payment (PayU)',
          paymentStatus: 'Paid',
        }),
        paidOnlineRes,
        (e) => { throw e; }
      );
      assert.strictEqual(paidOnlineRes.out.statusCode, 201);
      assert.strictEqual(spyNotifyCalls.length, 4, 'Verified Paid PayU order must trigger notifyOrderCreated');
      console.log('✅ 9. PayU unpaid guard, PayU Paid order, PayU webhook transition, duplicate webhook dedup, COD, and Wallet verified.');
    } finally {
      overridePaymentSettings = null;
      whatsapp.notifyOrderCreated = origNotifyCreated;
    }

    // 10. Outbox Worker Non-Starvation With >25 Queued Retries
    const futureIso = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const starveSeedTime = Date.now();
    for (let i = 0; i < 30; i++) {
      const rId = `TEF-QASLEEP-${starveSeedTime}-${i}_ORDER_CONFIRM_STORE`;
      createdNotifIds.push(rId);
      await createDoc(whatsapp.OUTBOX_COLLECTION, rId, {
        id: rId,
        status: 'RETRY_SCHEDULED',
        attempts: 1,
        maxAttempts: 5,
        nextRetryAt: futureIso,
        campaignName: 'teffes_order_confirm_store',
        destination: '+919811122233',
        userName: 'Manager One',
        templateParams: ['Manager One', 'X', 'Cust', 'Item', '₹100', 'COD'],
        source: 'Teffes Store Alert',
      });
    }
    const freshPendingId = `TEF-QAFRESH-${starveSeedTime}_ORDER_CONFIRM_STORE`;
    createdNotifIds.push(freshPendingId);
    await createDoc(whatsapp.OUTBOX_COLLECTION, freshPendingId, {
      id: freshPendingId,
      status: 'PENDING',
      attempts: 0,
      maxAttempts: 5,
      nextRetryAt: new Date(Date.now() - 1000).toISOString(),
      campaignName: 'teffes_order_confirm_store',
      destination: '+919811122233',
      userName: 'Manager One',
      templateParams: ['Manager One', `TEF-QAFRESH-${starveSeedTime}`, 'Cust', 'Item', '₹100', 'COD'],
      source: 'Teffes Store Alert',
    });

    await whatsapp.sweepPendingNotifications({ httpSender: mockOkSender });
    const freshAfterSweep = await getDoc(whatsapp.OUTBOX_COLLECTION, freshPendingId);
    assert.strictEqual(
      freshAfterSweep.status,
      'ACCEPTED',
      'Fresh PENDING notification must be processed even when 30 future RETRY_SCHEDULED jobs exist'
    );
    console.log('✅ 10. Outbox worker non-starvation with 30 queued retries verified.');

    console.log('\n🎉 ALL 10 AISENSY + SECURITY HARDENING QA CHECKS PASSED 100%!\n');
  } finally {
    await cleanup();
  }
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('\n❌ QA Suite Failed:', err);
    process.exit(1);
  });
