const { geocodePincodeOrAddress } = require('../services/googleMapsService');
const { calculateHaversineDistanceKm } = require('../services/firestore/store.firestore.service');

async function runTests() {
  console.log('--- Testing Pincode Geocoding & Radius Calculations ---');

  // Test 1: Pune Pincode 411038
  const puneGeo = await geocodePincodeOrAddress({ pincode: '411038' });
  console.log('Pune 411038 Geo:', puneGeo);
  if (!puneGeo || !puneGeo.latitude || !puneGeo.longitude) {
    throw new Error('Pune 411038 geocoding failed!');
  }

  // Calculate distance from Ranchi Kishore Ganj (23.3441, 85.3096)
  const distToPune = calculateHaversineDistanceKm(23.3441, 85.3096, puneGeo.latitude, puneGeo.longitude);
  console.log(`Distance Kishore Ganj -> Pune: ${distToPune.toFixed(1)} km`);
  if (distToPune <= 10) {
    throw new Error(`Pune distance must be > 10 km, got: ${distToPune}`);
  }
  console.log('✓ Test 1 Passed: Pune address is recognized as ~1300+ km away (> 10 km limit)!');

  // Test 2: Ranchi Kishore Ganj 834001
  const ranchiGeo = await geocodePincodeOrAddress({ pincode: '834001' });
  console.log('Ranchi 834001 Geo:', ranchiGeo);
  const distRanchi = calculateHaversineDistanceKm(23.3441, 85.3096, ranchiGeo.latitude, ranchiGeo.longitude);
  console.log(`Distance Kishore Ganj -> 834001: ${distRanchi.toFixed(1)} km`);
  if (distRanchi > 10) {
    throw new Error(`Ranchi 834001 must be within 10 km, got: ${distRanchi}`);
  }
  console.log('✓ Test 2 Passed: Ranchi 834001 is recognized within 10 km limit!');

  // Test 3: Ranchi Doranda 834002
  const dorandaGeo = await geocodePincodeOrAddress({ pincode: '834002' });
  console.log('Doranda 834002 Geo:', dorandaGeo);
  const distDoranda = calculateHaversineDistanceKm(23.3441, 85.3096, dorandaGeo.latitude, dorandaGeo.longitude);
  console.log(`Distance Kishore Ganj -> 834002: ${distDoranda.toFixed(1)} km`);
  if (distDoranda > 10) {
    throw new Error(`Doranda 834002 must be within 10 km, got: ${distDoranda}`);
  }
  console.log('✓ Test 3 Passed: Doranda 834002 is recognized within 10 km limit!');

  // Test 4: Dhurwa 834004 pincode-only lookup must resolve to Dhurwa (south-west) and be marked approximate/pincode_cache
  const dhurwaPinGeo = await geocodePincodeOrAddress({ pincode: '834004' });
  console.log('Dhurwa 834004 Pincode-only Geo:', dhurwaPinGeo);
  if (!dhurwaPinGeo || dhurwaPinGeo.latitude >= 23.35 || dhurwaPinGeo.longitude >= 85.32) {
    throw new Error(`834004 pincode resolved to wrong region (Bariatu?): ${JSON.stringify(dhurwaPinGeo)}`);
  }
  if (!dhurwaPinGeo.isApproximate || dhurwaPinGeo.precision !== 'pincode_cache') {
    throw new Error(`834004 pincode-only lookup must be flagged approximate/pincode_cache: ${JSON.stringify(dhurwaPinGeo)}`);
  }
  console.log('✓ Test 4 Passed: 834004 pincode resolves to Dhurwa region and is marked pincode_cache/approximate!');

  // Test 5: Full street address with 834004 must geocode the street address as exact, not pincode cache
  const dhurwaSchoolGeo = await geocodePincodeOrAddress({
    pincode: '834004',
    address: 'Prabhat Tara School, Sector 4, Dhurwa',
    city: 'Ranchi',
  });
  console.log('Prabhat Tara School, Sector 4, Dhurwa Geo:', dhurwaSchoolGeo);
  if (!dhurwaSchoolGeo || dhurwaSchoolGeo.latitude >= 23.35 || dhurwaSchoolGeo.longitude >= 85.30) {
    throw new Error(`Prabhat Tara School street geocode inaccurate: ${JSON.stringify(dhurwaSchoolGeo)}`);
  }
  if (dhurwaSchoolGeo.isApproximate !== false || dhurwaSchoolGeo.precision !== 'exact') {
    throw new Error(`Expected exact street precision for Prabhat Tara School, got: ${JSON.stringify(dhurwaSchoolGeo)}`);
  }
  if (
    Math.abs(dhurwaSchoolGeo.latitude - dhurwaPinGeo.latitude) < 0.0005 &&
    Math.abs(dhurwaSchoolGeo.longitude - dhurwaPinGeo.longitude) < 0.0005
  ) {
    throw new Error('Street address lookup returned exact same coordinates as bare pincode cache instead of street location');
  }
  console.log('✓ Test 5 Passed: Full street address (Prabhat Tara School, Sector 4, Dhurwa) geocoded as exact!');

  console.log('\nALL GEOCODING & DELIVERY RADIUS TESTS PASSED SUCCESSFULLY! ✓✓✓');
}

runTests().catch((e) => {
  console.error('Test Failed:', e);
  process.exit(1);
});
