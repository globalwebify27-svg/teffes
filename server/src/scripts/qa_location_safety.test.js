/**
 * Regression Test Suite: Location Safety, Geocoding Precision, Fail-Closed Eligibility,
 * Saved-Address Ownership, and Valid Delivery Checkout Flows (COD / Wallet / PayU / Guest)
 *
 * Run: node server/src/scripts/qa_location_safety.test.js
 */

require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env') });
const assert = require('assert');
const { createDoc, deleteDoc, getDoc } = require('../lib/firestore');
const { createStore, deleteStore } = require('../services/firestore/store.firestore.service');
const { resolveAddressCoordinates } = require('../services/firestore/user.firestore.service');
const googleMapsService = require('../services/googleMapsService');
const siteSettingsService = require('../services/firestore/siteSettings.firestore.service');
const whatsapp = require('../services/whatsappService');

const origGetPaymentSettings = siteSettingsService.getPaymentSettings;
let overridePaymentSettings = null;
siteSettingsService.getPaymentSettings = async () => overridePaymentSettings || origGetPaymentSettings();

const origNotifyCreated = whatsapp.notifyOrderCreated;
whatsapp.notifyOrderCreated = async () => ({ skippedInTest: true });

const routesIndex = require('../routes/index');
const orderCtrl = require('../controllers/order.controller');

const availableStoresLayer = routesIndex.stack.find(
  (l) => l.route && l.route.path === '/stores/available' && l.route.methods.post
);
const availableStoresHandler = availableStoresLayer.route.stack[0].handle;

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

const TEST_STORE_ID = `TEST_LOC_S1_${Date.now()}`;
const createdUserIds = [];
const createdOrderIds = [];
const createdProdIds = [];

async function cleanup() {
  for (const oid of createdOrderIds) {
    await deleteDoc('orders', oid).catch(() => {});
  }
  for (const uid of createdUserIds) {
    await deleteDoc('users', uid).catch(() => {});
  }
  for (const pid of createdProdIds) {
    await deleteDoc('products', pid).catch(() => {});
  }
  await deleteStore(TEST_STORE_ID).catch(() => {});
  siteSettingsService.getPaymentSettings = origGetPaymentSettings;
  whatsapp.notifyOrderCreated = origNotifyCreated;
}

async function runTests() {
  console.log('\n🧪 Running Location Safety & Delivery Eligibility Regression Suite...\n');

  try {
    // Setup test store (Ranchi center 23.3441, 85.3096, radius 10 km)
    await createStore({
      storeId: TEST_STORE_ID,
      name: 'QA Location Store',
      city: 'Ranchi',
      phone: '9876500000',
      address: 'Kishore Ganj, Ranchi 834001',
      deliveryRadiusKm: 10,
      deliveryEnabled: true,
      pickupEnabled: true,
      isOpen: true,
      status: 'Active',
      location: { type: 'Point', coordinates: [85.3096, 23.3441] },
    });

    const prodId = `TEST_LOC_PROD_${Date.now()}`;
    createdProdIds.push(prodId);
    await createDoc('products', prodId, {
      id: prodId,
      name: 'QA Mutton Curry Cut',
      price: 500,
      inStock: true,
    });

    const userAId = `TEST_LOC_USER_A_${Date.now()}`;
    const userBId = `TEST_LOC_USER_B_${Date.now()}`;
    const guestId = `customer_guest_test_${Date.now()}`;
    createdUserIds.push(userAId, userBId, guestId);

    const addrExactId = `addr_exact_${Date.now()}`;
    const addrOutOfRangeId = `addr_oor_${Date.now()}`;
    const addrMissingCoordsId = `addr_missing_${Date.now()}`;
    const addrApproxPinId = `addr_approx_${Date.now()}`;
    const addrUserBId = `addr_user_b_${Date.now()}`;

    await createDoc('users', userAId, {
      id: userAId,
      _id: userAId,
      name: 'QA Location Customer A',
      phone: '9876543211',
      role: 'customer',
      walletBalance: 2000,
      addresses: [
        {
          id: addrExactId,
          _id: addrExactId,
          tag: 'Home',
          line1: 'Prabhat Tara School, Sector 4, Dhurwa',
          city: 'Ranchi',
          pincode: '834004',
          lat: 23.3115875,
          lng: 85.2771719,
          latitude: 23.3115875,
          longitude: 85.2771719,
          locationPrecision: 'exact',
          isApproximate: false,
        },
        {
          id: addrOutOfRangeId,
          _id: addrOutOfRangeId,
          tag: 'Far',
          line1: 'Kanke Valley',
          city: 'Ranchi',
          pincode: '834006',
          lat: 23.4910,
          lng: 85.3240,
          latitude: 23.4910,
          longitude: 85.3240,
          locationPrecision: 'exact',
          isApproximate: false,
        },
        {
          id: addrMissingCoordsId,
          _id: addrMissingCoordsId,
          tag: 'NoCoords',
          line1: 'zzzzqqqqxxxyyy999',
          city: '',
          pincode: '',
        },
        {
          id: addrApproxPinId,
          _id: addrApproxPinId,
          tag: 'PinOnly',
          line1: '834004',
          city: 'Ranchi',
          pincode: '834004',
          lat: 23.2991,
          lng: 85.2619,
          locationPrecision: 'pincode_cache',
          isApproximate: true,
        },
      ],
    });

    await createDoc('users', userBId, {
      id: userBId,
      _id: userBId,
      name: 'QA Location Customer B',
      phone: '9876543212',
      role: 'customer',
      addresses: [
        {
          id: addrUserBId,
          _id: addrUserBId,
          tag: 'Home',
          line1: 'Doranda Main Road',
          city: 'Ranchi',
          pincode: '834002',
          lat: 23.3479,
          lng: 85.3033,
          locationPrecision: 'exact',
          isApproximate: false,
        },
      ],
    });

    await createDoc('users', guestId, {
      id: guestId,
      _id: guestId,
      name: 'QA Guest',
      phone: '9876543213',
      role: 'customer',
      isGuest: true,
      addresses: [],
    });

    // 1. Geocoding Precision & Relevance
    const pinOnly = await googleMapsService.geocodePincodeOrAddress({ pincode: '834004' });
    assert.strictEqual(pinOnly.precision, 'pincode_cache');
    assert.strictEqual(pinOnly.isApproximate, true);
    assert.strictEqual(pinOnly.locationSource, 'pincode_cache');

    const exactStreet = await googleMapsService.geocodePincodeOrAddress({
      pincode: '834004',
      address: 'Prabhat Tara School, Sector 4, Dhurwa',
      city: 'Ranchi',
    });
    assert.strictEqual(exactStreet.precision, 'exact');
    assert.strictEqual(exactStreet.isApproximate, false);
    assert.strictEqual(exactStreet.locationSource, 'street_address');

    // Mock Google returning coarse APPROXIMATE + mismatching city/postal_code
    const origFetch = global.fetch;
    try {
      global.fetch = async (url) => {
        const urlStr = String(url);
        if (urlStr.includes('maps.googleapis.com')) {
          if (urlStr.includes('mismatch_city_street')) {
            return {
              ok: true,
              json: async () => ({
                status: 'OK',
                results: [
                  {
                    formatted_address: 'Patna Junction, Patna, Bihar 800001, India',
                    types: ['establishment'],
                    geometry: { location_type: 'GEOMETRIC_CENTER', location: { lat: 25.6039, lng: 85.1376 } },
                    address_components: [
                      { long_name: 'Patna', types: ['locality'] },
                      { long_name: '800001', types: ['postal_code'] },
                    ],
                  },
                ],
              }),
            };
          }
          if (urlStr.includes('approx_locality_street')) {
            return {
              ok: true,
              json: async () => ({
                status: 'OK',
                results: [
                  {
                    formatted_address: 'Ranchi, Jharkhand 834004, India',
                    types: ['locality', 'political'],
                    geometry: { location_type: 'APPROXIMATE', location: { lat: 23.3441, lng: 85.3096 } },
                    address_components: [
                      { long_name: 'Ranchi', types: ['locality'] },
                      { long_name: '834004', types: ['postal_code'] },
                    ],
                  },
                ],
              }),
            };
          }
        }
        return { ok: true, json: async () => [] };
      };

      const mismatched = await googleMapsService.geocodePincodeOrAddress({
        address: 'mismatch_city_street',
        city: 'Ranchi',
        pincode: '834004',
      });
      // Rejected Patna 800001 -> fell back to 834004 pincode_cache, NEVER Patna coords and NEVER exact
      assert.strictEqual(mismatched.isApproximate, true);
      assert.strictEqual(mismatched.precision, 'pincode_cache');
      assert.notStrictEqual(mismatched.city, 'Patna');

      const approxLocal = await googleMapsService.geocodePincodeOrAddress({
        address: 'approx_locality_street',
        city: 'Ranchi',
        pincode: '834004',
      });
      assert.strictEqual(approxLocal.isApproximate, true);
      assert.strictEqual(approxLocal.precision, 'approximate');
    } finally {
      global.fetch = origFetch;
    }
    console.log('✅ 1. Geocoding precision, pincode_cache flag, and city/pincode mismatch rejection passed.');

    // 2. Editing address invalidates old coords when re-geocoding fails
    const editedFailed = await resolveAddressCoordinates(
      { line1: 'zzzzqqqqxxxyyy999', city: '', pincode: '' },
      { line1: 'Prabhat Tara School, Sector 4, Dhurwa', city: 'Ranchi', pincode: '834004', lat: 23.3116, lng: 85.2772 }
    );
    assert.strictEqual(editedFailed.lat, null);
    assert.strictEqual(editedFailed.lng, null);
    assert.strictEqual(editedFailed.latitude, null);
    assert.strictEqual(editedFailed.longitude, null);
    assert.strictEqual(editedFailed.locationPrecision, 'failed');
    assert.strictEqual(editedFailed.isApproximate, true);
    console.log('✅ 2. Editing an address clears stale coordinates immediately if re-geocoding fails.');

    // 3. /stores/available fail-closed behavior
    // 3a. Missing coords + Ranchi text without street/pincode -> resolves only approximate city center -> CANNOT auto-approve
    const resApproxRanchi = makeMockRes();
    await availableStoresHandler(
      { body: { type: 'delivery', items: [], address: 'Ranchi', lat: null, lng: null }, query: {} },
      resApproxRanchi,
      (e) => { throw e; }
    );
    const sApproxRanchi = resApproxRanchi.out.body.stores.find((s) => s.storeId === TEST_STORE_ID);
    assert.strictEqual(resApproxRanchi.out.body.locationVerification.status, 'approximate');
    assert.strictEqual(resApproxRanchi.out.body.locationVerification.requiresConfirmation, true);
    assert.notStrictEqual(sApproxRanchi.distanceKm, 1.5);
    assert.strictEqual(sApproxRanchi.isWithinRadius, false);
    assert.strictEqual(sApproxRanchi.isDeliverable, false);
    assert.strictEqual(sApproxRanchi.requiresLocationConfirmation, true);

    // 3b. Missing coords + empty / unknown gibberish -> unverified & NEVER defaults isWithinRadius = true
    const resEmpty = makeMockRes();
    await availableStoresHandler(
      { body: { type: 'delivery', items: [], address: '', lat: null, lng: null }, query: {} },
      resEmpty,
      (e) => { throw e; }
    );
    const sEmpty = resEmpty.out.body.stores.find((s) => s.storeId === TEST_STORE_ID);
    assert.strictEqual(resEmpty.out.body.locationVerification.status, 'unverified');
    assert.strictEqual(sEmpty.distanceKm, null);
    assert.strictEqual(sEmpty.isWithinRadius, false);
    assert.strictEqual(sEmpty.requiresLocationConfirmation, true);

    const resUnknown = makeMockRes();
    await availableStoresHandler(
      { body: { type: 'delivery', items: [], address: 'zzzzqqqqxxxyyy999' }, query: {} },
      resUnknown,
      (e) => { throw e; }
    );
    const sUnknown = resUnknown.out.body.stores.find((s) => s.storeId === TEST_STORE_ID);
    assert.strictEqual(sUnknown.isWithinRadius, false);
    assert.strictEqual(sUnknown.isDeliverable, false);
    assert.strictEqual(sUnknown.requiresLocationConfirmation, true);

    // 3c. Pincode-only 834004 -> approximate, requires confirmation, fail-closed
    const resPinOnly = makeMockRes();
    await availableStoresHandler(
      { body: { type: 'delivery', items: [], pincode: '834004', address: '834004' }, query: {} },
      resPinOnly,
      (e) => { throw e; }
    );
    const sPinOnly = resPinOnly.out.body.stores.find((s) => s.storeId === TEST_STORE_ID);
    assert.strictEqual(resPinOnly.out.body.locationVerification.status, 'approximate');
    assert.strictEqual(resPinOnly.out.body.locationVerification.precision, 'pincode_cache');
    assert.strictEqual(resPinOnly.out.body.locationVerification.requiresConfirmation, true);
    assert.strictEqual(sPinOnly.isWithinRadius, false);
    assert.strictEqual(sPinOnly.requiresLocationConfirmation, true);

    // 3d. Full street address in Dhurwa -> verified & eligible
    const resExact = makeMockRes();
    await availableStoresHandler(
      {
        body: {
          type: 'delivery',
          items: [],
          pincode: '834004',
          city: 'Ranchi',
          address: 'Prabhat Tara School, Sector 4, Dhurwa, Ranchi 834004',
        },
        query: {},
      },
      resExact,
      (e) => { throw e; }
    );
    const sExact = resExact.out.body.stores.find((s) => s.storeId === TEST_STORE_ID);
    assert.strictEqual(resExact.out.body.locationVerification.status, 'verified');
    assert.strictEqual(resExact.out.body.locationVerification.requiresConfirmation, false);
    assert.strictEqual(sExact.isWithinRadius, true);
    assert.strictEqual(sExact.isDeliverable, true);
    console.log('✅ 3. /stores/available fail-closed verification (unverified/approximate blocked, exact verified) passed.');

    // 4. Order Controller ownership, fail-closed, saved-coords override & payment flows
    overridePaymentSettings = { codEnabled: true, onlineEnabled: true, walletEnabled: true };

    const makeOrderReq = (userObj, overrides = {}) => ({
      user: userObj,
      body: {
        orderId: `TEST_LOC_ORD_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
        items: [{ productId: prodId, name: 'QA Mutton Curry Cut', price: 500, quantity: 1 }],
        amount: 500,
        storeId: TEST_STORE_ID,
        fulfillmentType: 'delivery',
        pickupMode: false,
        shippingAddress: 'Prabhat Tara School, Sector 4, Dhurwa, Ranchi - 834004',
        ...overrides,
      },
    });
    const userA = { id: userAId, name: 'QA Location Customer A', phone: '9876543211', role: 'customer' };
    const guestUser = { id: guestId, name: 'QA Guest', phone: '9876543213', role: 'customer', isGuest: true };

    // 4a. Saved address belonging to Customer B cannot be used by Customer A -> 403
    const crossAddrRes = makeMockRes();
    await orderCtrl.createOrder(
      makeOrderReq(userA, { addressId: addrUserBId, customerLat: 23.3441, customerLng: 85.3096 }),
      crossAddrRes,
      (e) => { throw e; }
    );
    assert.strictEqual(crossAddrRes.out.statusCode, 403);
    assert.strictEqual(crossAddrRes.out.body.code, 'ADDRESS_OWNERSHIP_INVALID');

    // 4b. Guest cannot reference a saved addressId -> 403
    const guestSavedRes = makeMockRes();
    await orderCtrl.createOrder(
      makeOrderReq(guestUser, { addressId: addrExactId }),
      guestSavedRes,
      (e) => { throw e; }
    );
    assert.strictEqual(guestSavedRes.out.statusCode, 403);

    // 4c. Selected saved address coordinates override stale/spoofed client GPS -> 201 using saved coords
    const overrideRes = makeMockRes();
    const overrideOrdId = `TEST_LOC_OVRD_${Date.now()}`;
    createdOrderIds.push(overrideOrdId);
    await orderCtrl.createOrder(
      makeOrderReq(userA, {
        orderId: overrideOrdId,
        addressId: addrExactId,
        // Stale / spoofed out-of-range client coords sent in body must be ignored!
        customerLat: 23.4910,
        customerLng: 85.3240,
        lat: 23.4910,
        lng: 85.3240,
        paymentMethod: 'Cash on Delivery',
      }),
      overrideRes,
      (e) => { throw e; }
    );
    assert.strictEqual(overrideRes.out.statusCode, 201, `Expected 201, got ${JSON.stringify(overrideRes.out.body)}`);
    assert.strictEqual(overrideRes.out.body.order.customer.lat, 23.3115875);
    assert.strictEqual(overrideRes.out.body.order.customer.lng, 85.2771719);

    // 4d. Out-of-range saved address CANNOT be bypassed with spoofed in-range client GPS -> 400
    const bypassRes = makeMockRes();
    await orderCtrl.createOrder(
      makeOrderReq(userA, {
        addressId: addrOutOfRangeId,
        customerLat: 23.3441,
        customerLng: 85.3096,
      }),
      bypassRes,
      (e) => { throw e; }
    );
    assert.strictEqual(bypassRes.out.statusCode, 400);
    assert.strictEqual(bypassRes.out.body.code, 'OUTSIDE_DELIVERY_RADIUS');

    // 4e. Saved address with missing coords + failed geocode CANNOT be approved (even if client sends coords) -> 400
    const missingCoordsRes = makeMockRes();
    await orderCtrl.createOrder(
      makeOrderReq(userA, {
        addressId: addrMissingCoordsId,
        customerLat: 23.3441,
        customerLng: 85.3096,
      }),
      missingCoordsRes,
      (e) => { throw e; }
    );
    assert.strictEqual(missingCoordsRes.out.statusCode, 400);
    assert.strictEqual(missingCoordsRes.out.body.code, 'LOCATION_CONFIRMATION_REQUIRED');

    // 4f. Saved address flagged pincode_cache/approximate CANNOT silently approve -> 400
    const approxSavedRes = makeMockRes();
    await orderCtrl.createOrder(
      makeOrderReq(userA, { addressId: addrApproxPinId }),
      approxSavedRes,
      (e) => { throw e; }
    );
    assert.strictEqual(approxSavedRes.out.statusCode, 400);
    assert.strictEqual(approxSavedRes.out.body.code, 'APPROXIMATE_LOCATION_CONFIRMATION_REQUIRED');

    // 4g. Guest with missing/un-geocodable address and no coords -> 400 LOCATION_CONFIRMATION_REQUIRED
    const guestMissingRes = makeMockRes();
    await orderCtrl.createOrder(
      makeOrderReq(guestUser, { shippingAddress: 'zzzzqqqqxxxyyy999', address: 'zzzzqqqqxxxyyy999', pincode: '' }),
      guestMissingRes,
      (e) => { throw e; }
    );
    assert.strictEqual(guestMissingRes.out.statusCode, 400);
    assert.strictEqual(guestMissingRes.out.body.code, 'LOCATION_CONFIRMATION_REQUIRED');

    // 4h. Guest with pincode-only address and no GPS -> 400 APPROXIMATE_LOCATION_CONFIRMATION_REQUIRED
    const guestApproxRes = makeMockRes();
    await orderCtrl.createOrder(
      makeOrderReq(guestUser, { shippingAddress: '834004', address: '834004', pincode: '834004' }),
      guestApproxRes,
      (e) => { throw e; }
    );
    assert.strictEqual(guestApproxRes.out.statusCode, 400);
    assert.strictEqual(guestApproxRes.out.body.code, 'APPROXIMATE_LOCATION_CONFIRMATION_REQUIRED');

    // 4i. Valid Wallet & PayU Paid delivery orders + Guest valid exact-address delivery order -> 201
    const walletOrdId = `TEST_LOC_WAL_${Date.now()}`;
    const payuOrdId = `TEST_LOC_PAYU_${Date.now()}`;
    const guestOrdId = `TEST_LOC_GUEST_${Date.now()}`;
    createdOrderIds.push(walletOrdId, payuOrdId, guestOrdId);

    const walRes = makeMockRes();
    await orderCtrl.createOrder(
      makeOrderReq(userA, { orderId: walletOrdId, addressId: addrExactId, paymentMethod: 'wallet' }),
      walRes,
      (e) => { throw e; }
    );
    assert.strictEqual(walRes.out.statusCode, 201, `Wallet failed: ${JSON.stringify(walRes.out.body)}`);

    const payuRes = makeMockRes();
    await orderCtrl.createOrder(
      makeOrderReq(userA, {
        orderId: payuOrdId,
        addressId: addrExactId,
        paymentMethod: 'Online Payment (PayU)',
        paymentStatus: 'Paid',
      }),
      payuRes,
      (e) => { throw e; }
    );
    assert.strictEqual(payuRes.out.statusCode, 201, `PayU failed: ${JSON.stringify(payuRes.out.body)}`);

    const guestValidRes = makeMockRes();
    await orderCtrl.createOrder(
      makeOrderReq(guestUser, {
        orderId: guestOrdId,
        shippingAddress: 'Prabhat Tara School, Sector 4, Dhurwa, Ranchi',
        pincode: '834004',
        city: 'Ranchi',
        paymentMethod: 'Cash on Delivery',
      }),
      guestValidRes,
      (e) => { throw e; }
    );
    assert.strictEqual(guestValidRes.out.statusCode, 201, `Guest valid failed: ${JSON.stringify(guestValidRes.out.body)}`);

    console.log('✅ 4. Saved-address ownership, spoof/stale GPS immunity, fail-closed blocks & COD/Wallet/PayU/Guest flows passed.');

    // 5. E2E Add-Address -> /stores/available -> Order Placement across real Ranchi localities (including neighborhood polygons)
    const authStaging = require('../controllers/staging/auth.staging.controller');
    const e2eAddresses = [
      { tag: 'Home', line1: 'Bariatu Housing Colony', line2: 'Near RIMS', city: 'Ranchi', pincode: '834009' },
      { tag: 'Work', line1: 'Qtr No 45, Sector 2, HEC Colony, Dhurwa', line2: '', city: 'Ranchi', pincode: '834004' },
      { tag: 'Other', line1: 'Flat 302, Shivalik Heights, Harmu Road', line2: 'Near Kishore Ganj Chowk', city: 'Ranchi', pincode: '834001' },
    ];
    for (const addrInput of e2eAddresses) {
      const addRes = makeMockRes();
      await authStaging.createUserAddress(
        { user: { id: userAId, _id: userAId }, body: addrInput },
        addRes
      );
      assert.strictEqual(addRes.out.statusCode, 201, `Add address failed for ${addrInput.line1}: ${JSON.stringify(addRes.out.body)}`);
      const saved = addRes.out.body.address;
      assert.ok(saved && saved.lat && saved.lng, `Expected saved coords for ${addrInput.line1}`);
      assert.strictEqual(saved.locationPrecision, 'exact', `Expected exact precision for ${addrInput.line1}`);
      assert.strictEqual(saved.isApproximate, false);

      const availRes = makeMockRes();
      await availableStoresHandler(
        {
          body: {
            type: 'delivery',
            items: [],
            lat: saved.lat,
            lng: saved.lng,
            customerLat: saved.lat,
            customerLng: saved.lng,
            locationPrecision: saved.locationPrecision,
            isApproximate: saved.isApproximate,
            city: saved.city,
            pincode: saved.pincode,
            address: `${saved.line1} ${saved.city} ${saved.pincode}`,
          },
          query: {},
        },
        availRes,
        (e) => { throw e; }
      );
      const testStoreEval = availRes.out.body.stores.find((s) => s.storeId === TEST_STORE_ID);
      assert.strictEqual(availRes.out.body.locationVerification.status, 'verified');
      assert.strictEqual(testStoreEval.isWithinRadius, true, `${addrInput.line1} should be within 10km radius`);

      const e2eOrdId = `TEST_E2E_ADD_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      createdOrderIds.push(e2eOrdId);
      const ordRes = makeMockRes();
      await orderCtrl.createOrder(
        makeOrderReq(userA, {
          orderId: e2eOrdId,
          addressId: saved.id || saved._id,
          shippingAddress: `${saved.line1}, ${saved.city} - ${saved.pincode}`,
          customerLat: saved.lat,
          customerLng: saved.lng,
          pincode: saved.pincode,
          paymentMethod: 'Cash on Delivery',
        }),
        ordRes,
        (e) => { throw e; }
      );
      assert.strictEqual(ordRes.out.statusCode, 201, `Order placement failed for ${addrInput.line1}: ${JSON.stringify(ordRes.out.body)}`);
    }
    console.log('✅ 5. E2E Add-Address -> /stores/available -> Order Placement passed for real Ranchi neighborhoods.');

    // 6. E2E Edit-Address -> re-geocodes accurately -> Order Placement succeeds
    const editRes = makeMockRes();
    await authStaging.updateUserAddress(
      {
        user: { id: userAId, _id: userAId },
        params: { addressId: addrMissingCoordsId },
        body: { line1: 'House 12, Hinoo Main Road', line2: 'Near Hinoo Chowk', city: 'Ranchi', pincode: '834002' },
      },
      editRes
    );
    assert.strictEqual(editRes.out.statusCode, 200);
    const updatedAddr = editRes.out.body.addresses.find((a) => (a.id || a._id) === addrMissingCoordsId);
    assert.ok(updatedAddr.lat && updatedAddr.lng);
    assert.strictEqual(updatedAddr.locationPrecision, 'exact');
    assert.strictEqual(updatedAddr.isApproximate, false);

    const editedOrdId = `TEST_E2E_EDIT_${Date.now()}`;
    createdOrderIds.push(editedOrdId);
    const editedOrdRes = makeMockRes();
    await orderCtrl.createOrder(
      makeOrderReq(userA, {
        orderId: editedOrdId,
        addressId: addrMissingCoordsId,
        shippingAddress: 'House 12, Hinoo Main Road, Ranchi - 834002',
        paymentMethod: 'Cash on Delivery',
      }),
      editedOrdRes,
      (e) => { throw e; }
    );
    assert.strictEqual(editedOrdRes.out.statusCode, 201, `Edited address order failed: ${JSON.stringify(editedOrdRes.out.body)}`);
    console.log('✅ 6. E2E Edit-Address re-geocoding & checkout passed.');

    // 7. E2E Live GPS Flow (reverseGeocode -> /stores/available -> createOrder without addressId)
    const gpsLat = 23.3441;
    const gpsLng = 85.3096;
    const revGeo = await googleMapsService.reverseGeocode(gpsLat, gpsLng);
    assert.strictEqual(revGeo.success, true);
    const gpsAvailRes = makeMockRes();
    await availableStoresHandler(
      {
        body: {
          type: 'delivery',
          items: [],
          lat: gpsLat,
          lng: gpsLng,
          customerLat: gpsLat,
          customerLng: gpsLng,
          pincode: revGeo.pincode || '',
          address: revGeo.formattedAddress || 'Current Location, Ranchi',
        },
        query: {},
      },
      gpsAvailRes,
      (e) => { throw e; }
    );
    const gpsStoreEval = gpsAvailRes.out.body.stores.find((s) => s.storeId === TEST_STORE_ID);
    assert.strictEqual(gpsAvailRes.out.body.locationVerification.status, 'verified');
    assert.strictEqual(gpsStoreEval.isWithinRadius, true);

    const gpsOrdId = `TEST_E2E_GPS_${Date.now()}`;
    createdOrderIds.push(gpsOrdId);
    const gpsOrdRes = makeMockRes();
    await orderCtrl.createOrder(
      makeOrderReq(userA, {
        orderId: gpsOrdId,
        addressId: undefined,
        shippingAddress: revGeo.formattedAddress || 'Current Location, Ranchi',
        customerLat: gpsLat,
        customerLng: gpsLng,
        lat: gpsLat,
        lng: gpsLng,
        pincode: revGeo.pincode || '',
        paymentMethod: 'Cash on Delivery',
      }),
      gpsOrdRes,
      (e) => { throw e; }
    );
    assert.strictEqual(gpsOrdRes.out.statusCode, 201, `Live GPS order failed: ${JSON.stringify(gpsOrdRes.out.body)}`);
    console.log('✅ 7. E2E Live GPS reverseGeocode -> /stores/available -> createOrder passed.');

    console.log('\n🎉 ALL LOCATION SAFETY REGRESSION TESTS PASSED SUCCESSFULLY!\n');
  } finally {
    await cleanup();
  }
}

runTests().catch((err) => {
  console.error('❌ Location safety test suite failed:', err);
  process.exit(1);
});
