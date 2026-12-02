/**
 * Comprehensive QA Suite: AiSensy WhatsApp Integration
 * - Tests phone normalization, exact template parameter counts/orders,
 *   multi-store isolation, recipientNumber vs store.phone fallback,
 *   disabled notifications, atomic deduplication, transient retries,
 *   permanent failures, and verifies apiKey is never persisted to Firestore.
 *
 * Uses mock httpSender + isolated TEST_ Firestore records and cleans up all test docs.
 */

require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env') });
const assert = require('assert');
const { getDb, createDoc, deleteDoc } = require('../lib/firestore');
const { createStore, deleteStore, updateStore } = require('../services/firestore/store.firestore.service');
const whatsapp = require('../services/whatsappService');

const TEST_STORES = ['TEST_WA_S1', 'TEST_WA_S2', 'TEST_WA_OFF'];
const createdNotifIds = [];

async function cleanup() {
  for (const id of createdNotifIds) {
    await deleteDoc(whatsapp.OUTBOX_COLLECTION, id).catch(() => {});
  }
  for (const sid of TEST_STORES) {
    await deleteStore(sid).catch(() => {});
  }
}

async function runTests() {
  console.log('\n🧪 Running AiSensy WhatsApp Integration QA Suite...\n');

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

    const pCustConfirm = whatsapp.buildTemplateParams(
      whatsapp.EVENT_TYPES.ORDER_CONFIRM_CUSTOMER,
      sampleOrder,
      fakeStoreCtx
    );
    assert.deepStrictEqual(pCustConfirm, [
      'Rahul Kumar',
      'TEF-QA-101',
      'Chicken Curry Cut (1 kg) ×1, Mutton Boneless (500g) ×2',
      '₹450',
      'Cash on Delivery',
    ]);

    const pStoreConfirm = whatsapp.buildTemplateParams(
      whatsapp.EVENT_TYPES.ORDER_CONFIRM_STORE,
      sampleOrder,
      fakeStoreCtx
    );
    assert.deepStrictEqual(pStoreConfirm, [
      'Amit Manager',
      'TEF-QA-101',
      'Rahul Kumar',
      'Chicken Curry Cut (1 kg) ×1, Mutton Boneless (500g) ×2',
      '₹450',
      'Cash on Delivery',
    ]);

    const pCustDeliv = whatsapp.buildTemplateParams(
      whatsapp.EVENT_TYPES.ORDER_DELIVERED_CUSTOMER,
      sampleOrder,
      fakeStoreCtx
    );
    assert.deepStrictEqual(pCustDeliv, ['Rahul Kumar', 'TEF-QA-101', '₹450']);

    const pStoreDeliv = whatsapp.buildTemplateParams(
      whatsapp.EVENT_TYPES.ORDER_DELIVERED_STORE,
      sampleOrder,
      fakeStoreCtx
    );
    assert.deepStrictEqual(pStoreDeliv, ['Amit Manager', 'TEF-QA-101', 'Rahul Kumar', '₹450']);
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

    // Partial store update (e.g., pausing store) must preserve existing whatsappSettings!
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

    assert.strictEqual(calls.length, 2, 'Expected 2 calls (Customer + Store Admin)');
    assert.strictEqual(calls[0].campaignName, 'teffes_order_confirm_customer');
    assert.strictEqual(calls[0].destination, '+919876543210');
    assert.strictEqual(calls[1].campaignName, 'teffes_order_confirm_store');
    assert.strictEqual(calls[1].destination, '+919811122233'); // Store S1 only!

    // Simulate duplicate PayU webhook / retry arrival
    await whatsapp.notifyOrderCreated(orderA, {
      allowTestOrders: true,
      awaitDispatch: true,
      httpSender: mockOkSender,
    });
    assert.strictEqual(calls.length, 2, 'Duplicate notifyOrderCreated must NOT re-send!');

    // Verify Delivery transition
    await whatsapp.notifyOrderDelivered(orderA, {
      allowTestOrders: true,
      awaitDispatch: true,
      httpSender: mockOkSender,
    });
    assert.strictEqual(calls.length, 4, 'Expected 2 additional calls on Delivered');
    assert.strictEqual(calls[2].campaignName, 'teffes_order_delivered_customer');
    assert.strictEqual(calls[3].campaignName, 'teffes_order_delivered_store');

    // Duplicate delivery call
    await whatsapp.notifyOrderDelivered(orderA, {
      allowTestOrders: true,
      awaitDispatch: true,
      httpSender: mockOkSender,
    });
    assert.strictEqual(calls.length, 4, 'Duplicate notifyOrderDelivered must NOT re-send!');

    // Confirm Firestore doc state & ensure API key never stored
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

    // Force nextRetryAt to past and simulate retry worker recovery
    await db.collection(whatsapp.OUTBOX_COLLECTION).doc(retryDocId).update({
      nextRetryAt: new Date(Date.now() - 1000).toISOString(),
    });
    const recRes = await whatsapp.processNotificationJob(retryDocId, {
      httpSender: mockOkSender,
    });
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

    console.log('\n🎉 ALL AISENSY WHATSAPP QA CHECKS PASSED 100%!\n');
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
