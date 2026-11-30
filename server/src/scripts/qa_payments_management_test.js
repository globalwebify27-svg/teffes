/**
 * QA Automated Test: Payment Management, Accounting Ledger & CA Export
 */

const { getStorePayments, exportStorePayments } = require('../controllers/storeAdmin.controller');
const { getPlatformPayments, exportPlatformPayments } = require('../controllers/superAdmin.controller');
const { normalizePaymentStatus, normalizePaymentMethod } = require('../services/paymentLedger.service');

async function runQATests() {
  console.log('=== Starting Payment Management & Accounting QA Suite ===\n');
  let passedCount = 0;
  let totalTests = 0;

  function assert(condition, message) {
    totalTests++;
    if (condition) {
      console.log(`✅ PASS: ${message}`);
      passedCount++;
    } else {
      console.error(`❌ FAIL: ${message}`);
      process.exitCode = 1;
    }
  }

  // 1. Test normalization logic
  console.log('--- Test 1: Payment Status & Method Normalization ---');
  assert(normalizePaymentMethod('Cash on Delivery') === 'COD', 'Normalizes "Cash on Delivery" to COD');
  assert(normalizePaymentMethod('COD') === 'COD', 'Normalizes "COD" to COD');
  assert(normalizePaymentMethod('Online (PayU)') === 'Online', 'Normalizes "Online (PayU)" to Online');
  assert(normalizePaymentMethod('TeFFe\'s Wallet') === 'Wallet', 'Normalizes "TeFFe\'s Wallet" to Wallet');

  // Business rule: in COD if order marked delivered than status is Paid automatically
  assert(
    normalizePaymentStatus({ paymentMethod: 'COD', status: 'Delivered', paymentStatus: 'Pending' }) === 'Paid',
    'COD Delivered order is authoritatively Paid'
  );
  assert(
    normalizePaymentStatus({ paymentMethod: 'COD', status: 'Completed', paymentStatus: 'Pending' }) === 'Paid',
    'COD Completed order is authoritatively Paid'
  );
  assert(
    normalizePaymentStatus({ paymentMethod: 'COD', status: 'Out for Delivery', paymentStatus: 'Pending' }) === 'Pending Collection',
    'COD Out for Delivery order is Pending Collection'
  );
  assert(
    normalizePaymentStatus({ paymentMethod: 'COD', status: 'Ready', paymentStatus: 'Pending' }) === 'Pending Collection',
    'COD Ready order is Pending Collection'
  );
  assert(
    normalizePaymentStatus({ paymentMethod: 'COD', status: 'Cancelled', paymentStatus: 'Pending' }) === 'Cancelled',
    'COD Cancelled order is Cancelled'
  );
  assert(
    normalizePaymentStatus({ paymentMethod: 'Online', status: 'Pending', paymentStatus: 'Paid' }) === 'Paid',
    'Online order with Paid status is Paid'
  );
  assert(
    normalizePaymentStatus({ paymentMethod: 'Online', status: 'Cancelled', paymentStatus: 'Refunded' }) === 'Refunded',
    'Online Cancelled order marked Refunded is Refunded'
  );

  // 2. Test Store Admin Payments API Pagination & KPIs
  console.log('\n--- Test 2: Store Admin Payments API ---');
  let storeResData = null;
  const mockReqStore = {
    user: { storeId: 'S001', role: 'storeadmin' },
    query: { page: '1', limit: '25' },
  };
  const mockResStore = {
    status: (code) => ({
      json: (data) => { storeResData = data; return data; },
    }),
  };
  await getStorePayments(mockReqStore, mockResStore, (err) => { if (err) throw err; });

  assert(storeResData && storeResData.success === true, 'getStorePayments returns success: true');
  assert(Array.isArray(storeResData.orders), 'Orders returned as array');
  assert(storeResData.orders.length <= 25, `Paginated page size respects limit (got ${storeResData.orders.length})`);
  assert(storeResData.pagination.page === 1, 'Pagination page is 1');
  assert(storeResData.pagination.totalOrders > 0, `Total orders > 0 (found ${storeResData.pagination.totalOrders})`);
  assert(storeResData.summaryKpis.grossRevenue > 0, `Gross revenue > 0 (₹${storeResData.summaryKpis.grossRevenue})`);
  assert(storeResData.summaryKpis.paidCount > 0, `Paid orders count > 0 (${storeResData.summaryKpis.paidCount})`);

  // Verify fields on individual order item
  const firstOrder = storeResData.orders[0];
  assert(firstOrder.orderId && firstOrder.orderId.startsWith('TEF-'), `Order ID has TEF prefix (${firstOrder.orderId})`);
  assert(firstOrder.istFormattedDate && firstOrder.istFormattedTime, `IST formatted date & time present (${firstOrder.istFormattedDate}, ${firstOrder.istFormattedTime})`);
  assert(firstOrder.customerName, `Customer name present (${firstOrder.customerName})`);
  assert(typeof firstOrder.totalAmount === 'number', `totalAmount is numeric (₹${firstOrder.totalAmount})`);
  assert(typeof firstOrder.subtotal === 'number', `subtotal is numeric (₹${firstOrder.subtotal})`);
  assert(firstOrder.normalizedMethod, `normalizedMethod present (${firstOrder.normalizedMethod})`);
  assert(firstOrder.paymentStatus, `paymentStatus present (${firstOrder.paymentStatus})`);

  // 3. Test Store Admin CSV Export for CA
  console.log('\n--- Test 3: Store Admin CA CSV Export ---');
  let csvContent = null;
  let headersSet = {};
  const mockResCsv = {
    setHeader: (name, val) => { headersSet[name] = val; },
    status: (code) => ({
      send: (data) => { csvContent = data; },
    }),
  };
  await exportStorePayments(mockReqStore, mockResCsv, (err) => { if (err) throw err; });

  assert(headersSet['Content-Type']?.includes('text/csv'), 'Content-Type header is text/csv');
  assert(headersSet['Content-Disposition']?.includes('attachment; filename='), 'Content-Disposition attachment header set');
  assert(typeof csvContent === 'string' && csvContent.length > 0, 'CSV content generated');
  const lines = csvContent.split('\r\n');
  assert(lines.length === storeResData.pagination.totalOrders + 1, `CSV contains exactly 1 header + ${storeResData.pagination.totalOrders} data rows (total lines ${lines.length})`);
  assert(lines[0].includes('Order ID') && lines[0].includes('Net Amount Paid (INR)') && lines[0].includes('Payment Method') && lines[0].includes('Payment Status'), 'CSV header contains required CA reconciliation columns');

  // 4. Test Super Admin Payments API & Store Filter
  console.log('\n--- Test 4: Super Admin Consolidated Payments API ---');
  let superResData = null;
  const mockReqSuper = {
    query: { page: '1', limit: '10', storeId: 'S001', paymentMethod: 'cod' },
  };
  const mockResSuper = {
    status: (code) => ({
      json: (data) => { superResData = data; return data; },
    }),
  };
  await getPlatformPayments(mockReqSuper, mockResSuper, (err) => { if (err) throw err; });

  assert(superResData && superResData.success === true, 'getPlatformPayments returns success: true');
  assert(superResData.orders.length <= 10, 'Super admin limit 10 respected');
  assert(superResData.summaryKpis.codRevenue === superResData.summaryKpis.grossRevenue, 'COD revenue equals gross revenue when filtered by COD');

  // 5. Test Super Admin Platform CSV Export
  console.log('\n--- Test 5: Super Admin Platform CA CSV Export ---');
  let superCsv = null;
  const mockResSuperCsv = {
    setHeader: (name, val) => { headersSet[name] = val; },
    status: (code) => ({
      send: (data) => { superCsv = data; },
    }),
  };
  await exportPlatformPayments(mockReqSuper, mockResSuperCsv, (err) => { if (err) throw err; });
  assert(typeof superCsv === 'string' && superCsv.length > 0, 'Super admin platform CSV generated');

  console.log(`\n========================================`);
  console.log(`Payment Management QA Summary: ${passedCount}/${totalTests} tests passed`);
  console.log(`========================================\n`);

  if (passedCount !== totalTests) {
    process.exit(1);
  }
}

runQATests()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error('Fatal error in QA tests:', e);
    process.exit(1);
  });
