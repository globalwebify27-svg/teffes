/**
 * googleMapsService.js
 * Authoritative Google Maps Platform Service for TeFFe.
 * Handles Google Routes, Geocoding, and Places Autocomplete with
 * intelligent caching, debouncing, and resilient offline fallbacks.
 */

// In-memory ETA cache to throttle Google Routes API calls
// Key: `${orderId}` -> { lat, lng, distanceKm, durationMins, polyline, cachedAt }
const routeCache = new Map();

const getApiKey = () => {
  return (
    process.env.GOOGLE_MAPS_SERVER_API_KEY ||
    process.env.GOOGLE_MAPS_API_KEY ||
    process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ||
    ''
  );
};

/**
 * Calculates road distance and transit duration between origin and destination.
 * Throttled: Only re-queries Google Routes if rider moved > 150m or cache is older than 60s.
 */
async function getRoadDistanceAndDuration(origin, destination, options = {}) {
  const { orderId, forceRefresh = false } = options;

  const oLat = Number(origin.lat || origin.latitude);
  const oLng = Number(origin.lng || origin.longitude);
  const dLat = Number(destination.lat || destination.latitude);
  const dLng = Number(destination.lng || destination.longitude);

  if (!oLat || !oLng || !dLat || !dLng) {
    return {
      distanceKm: 3.5,
      durationMinutes: 15,
      polyline: '',
      isGoogleRoute: false,
    };
  }

  // Check cache for this order
  if (orderId && !forceRefresh && routeCache.has(orderId)) {
    const cached = routeCache.get(orderId);
    const now = Date.now();
    const ageSeconds = (now - cached.cachedAt) / 1000;

    // Movement delta check in meters (1 deg ~ 111km)
    const latDeltaM = Math.abs(cached.lat - oLat) * 111000;
    const lngDeltaM = Math.abs(cached.lng - oLng) * 111000;
    const movedM = Math.sqrt(latDeltaM * latDeltaM + lngDeltaM * lngDeltaM);

    if (ageSeconds < 60 && movedM < 150) {
      return {
        distanceKm: cached.distanceKm,
        durationMinutes: cached.durationMinutes,
        polyline: cached.polyline || '',
        isGoogleRoute: cached.isGoogleRoute,
        cached: true,
      };
    }
  }

  const apiKey = getApiKey();

  // If Google API Key is present, call Google Routes API
  if (apiKey && !apiKey.includes('placeholder') && !apiKey.includes('your_')) {
    try {
      const response = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline',
        },
        body: JSON.stringify({
          origin: {
            location: {
              latLng: { latitude: oLat, longitude: oLng },
            },
          },
          destination: {
            location: {
              latLng: { latitude: dLat, longitude: dLng },
            },
          },
          travelMode: 'TWO_WHEELER', // Two-wheeler for Indian delivery bikes
          routingPreference: 'TRAFFIC_AWARE',
        }),
      });

      if (response.ok) {
        const data = await response.json();
        const route = data.routes && data.routes[0];
        if (route) {
          const distanceMeters = route.distanceMeters || 3500;
          const durationSecondsStr = (route.duration || '900s').replace('s', '');
          const durationSeconds = Number(durationSecondsStr) || 900;

          const distanceKm = Number((distanceMeters / 1000).toFixed(2));
          const durationMinutes = Math.max(2, Math.round(durationSeconds / 60));
          const polyline = route.polyline?.encodedPolyline || '';

          const result = {
            distanceKm,
            durationMinutes,
            polyline,
            isGoogleRoute: true,
          };

          if (orderId) {
            routeCache.set(orderId, {
              ...result,
              lat: oLat,
              lng: oLng,
              cachedAt: Date.now(),
            });
          }

          return result;
        }
      } else {
        const errText = await response.text();
        console.warn('[Google Routes] API error response:', errText);
      }
    } catch (err) {
      console.warn('[Google Routes] Fetch failed:', err.message);
    }
  }

  // Fallback: Calibrated mathematical road model (1.3x road tortuosity factor)
  const R = 6371;
  const dLatRad = ((dLat - oLat) * Math.PI) / 180;
  const dLngRad = ((dLng - oLng) * Math.PI) / 180;
  const a =
    Math.sin(dLatRad / 2) * Math.sin(dLatRad / 2) +
    Math.cos((oLat * Math.PI) / 180) *
      Math.cos((dLat * Math.PI) / 180) *
      Math.sin(dLngRad / 2) *
      Math.sin(dLngRad / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const straightLine = R * c;
  const roadDistKm = Number((straightLine * 1.3).toFixed(2));
  const travelMins = Math.max(2, Math.round((roadDistKm / 22) * 60));

  const fallbackResult = {
    distanceKm: roadDistKm,
    durationMinutes: travelMins,
    polyline: '',
    isGoogleRoute: false,
  };

  if (orderId) {
    routeCache.set(orderId, {
      ...fallbackResult,
      lat: oLat,
      lng: oLng,
      cachedAt: Date.now(),
    });
  }

  return fallbackResult;
}

const PLUS_CODE_REGEX = /^[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,4}$/i;
const LEADING_PLUS_CODE_REGEX = /^[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,4}(?:,\s*|\s+)/i;

function isPlusCodeToken(val) {
  return Boolean(val && PLUS_CODE_REGEX.test(String(val).trim()));
}

function stripLeadingPlusCode(formatted) {
  const raw = String(formatted || '').trim();
  if (!raw) return '';
  const stripped = raw.replace(LEADING_PLUS_CODE_REGEX, '').trim();
  return stripped || raw;
}

function parseGoogleReverseGeocodeResponse(data, latitude, longitude) {
  if (!data || data.status !== 'OK' || !Array.isArray(data.results) || data.results.length === 0) {
    return null;
  }

  let streetNumber = '';
  let premise = '';
  let subpremise = '';
  let establishment = '';
  let route = '';
  let neighborhood = '';
  let sublocality2 = '';
  let sublocality1 = '';
  let admin4 = '';
  let admin3 = '';
  let city = '';
  let state = '';
  let pincode = '';

  // Scan results from most specific to broader levels without overwriting a more specific component
  for (const res of data.results) {
    for (const component of res.address_components || []) {
      const types = component.types || [];
      const val = String(component.long_name || '').trim();
      if (!val || types.includes('plus_code') || isPlusCodeToken(val)) continue;

      if (!subpremise && types.includes('subpremise')) subpremise = val;
      if (!premise && types.includes('premise')) premise = val;
      if (!establishment && (types.includes('establishment') || types.includes('point_of_interest'))) {
        establishment = val;
      }
      if (!streetNumber && types.includes('street_number')) streetNumber = val;
      if (!route && types.includes('route')) route = val;
      if (!neighborhood && (types.includes('neighborhood') || types.includes('colloquial_area'))) {
        neighborhood = val;
      }
      if (!sublocality2 && (types.includes('sublocality_level_2') || types.includes('sublocality_level_3'))) {
        sublocality2 = val;
      }
      if (!sublocality1 && (types.includes('sublocality_level_1') || types.includes('sublocality'))) {
        sublocality1 = val;
      }
      if (!city && types.includes('locality')) city = val;
      if (!admin4 && types.includes('administrative_area_level_4')) admin4 = val;
      if (!admin3 && (types.includes('administrative_area_level_3') || types.includes('administrative_area_level_2'))) {
        admin3 = val;
      }
      if (!state && types.includes('administrative_area_level_1')) state = val;
      if (!pincode && types.includes('postal_code')) pincode = val;
    }
  }

  const resolvedCity = city || admin3 || 'Ranchi';
  const resolvedState = state || 'Jharkhand';
  const resolvedPincode = pincode || '834001';
  const resolvedLocality =
    sublocality1 ||
    neighborhood ||
    sublocality2 ||
    admin4 ||
    (admin3 && admin3.toLowerCase() !== resolvedCity.toLowerCase() ? admin3 : '') ||
    resolvedCity;

  const streetParts = [];
  const seen = new Set();
  const pushUnique = (target, val) => {
    const clean = String(val || '').trim();
    if (!clean || isPlusCodeToken(clean)) return;
    const norm = clean.toLowerCase();
    if (seen.has(norm)) return;
    seen.add(norm);
    target.push(clean);
  };

  pushUnique(streetParts, subpremise);
  pushUnique(streetParts, premise);
  pushUnique(streetParts, establishment);
  if (streetNumber && route) {
    pushUnique(streetParts, `${streetNumber} ${route}`);
  } else {
    pushUnique(streetParts, streetNumber);
    pushUnique(streetParts, route);
  }

  const areaParts = [];
  pushUnique(areaParts, neighborhood);
  pushUnique(areaParts, sublocality2);
  pushUnique(areaParts, sublocality1);
  if (areaParts.length === 0) {
    pushUnique(areaParts, admin4);
    if (admin3 && admin3.toLowerCase() !== resolvedCity.toLowerCase()) {
      pushUnique(areaParts, admin3);
    }
  }

  let line1Parts = [...streetParts, ...areaParts];
  // Never leave a bare numeric house/plot token like "113" as the entire addressLine
  const joinedPreview = line1Parts.join(', ').trim();
  if (!joinedPreview || /^\d+[a-z]?$/i.test(joinedPreview)) {
    if (joinedPreview && resolvedCity && !seen.has(resolvedCity.toLowerCase())) {
      line1Parts.push(resolvedCity);
    } else if (!joinedPreview && resolvedLocality) {
      line1Parts.push(resolvedLocality);
    }
  }

  const preferredFormatted =
    data.results.find((r) => !isPlusCodeToken((r.formatted_address || '').split(',')[0]))?.formatted_address ||
    stripLeadingPlusCode(data.results[0].formatted_address);

  let line1 = line1Parts.join(', ').trim();
  if (!line1) {
    const firstNonPlusSegment = String(preferredFormatted || '')
      .split(',')
      .map((s) => s.trim())
      .find((s) => s && !isPlusCodeToken(s) && !/^\d+[a-z]?$/i.test(s));
    line1 = firstNonPlusSegment || resolvedLocality || 'Current Location';
  }

  return {
    success: true,
    addressLine: line1,
    locality: resolvedLocality,
    city: resolvedCity,
    state: resolvedState,
    pincode: resolvedPincode,
    formattedAddress: preferredFormatted || `${line1}, ${resolvedCity}, ${resolvedState} ${resolvedPincode}, India`,
    latitude,
    longitude,
    provider: 'google',
  };
}

/**
 * Google Reverse Geocoding API: converts lat/lng coordinates into a structured English address.
 * Strictly uses Google Maps Geocoding API (no OpenStreetMap/Nominatim fallback).
 */
async function reverseGeocode(lat, lng) {
  const latitude = Number(lat);
  const longitude = Number(lng);

  if (isNaN(latitude) || isNaN(longitude)) {
    throw new Error('Valid latitude and longitude are required');
  }

  const apiKey = getApiKey();

  if (apiKey && !apiKey.includes('placeholder') && !apiKey.includes('your_')) {
    const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${latitude},${longitude}&key=${apiKey}&language=en`;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
        if (response.ok) {
          const data = await response.json();
          const parsed = parseGoogleReverseGeocodeResponse(data, latitude, longitude);
          if (parsed) return parsed;
          if (data?.status && !['UNKNOWN_ERROR', 'OVER_QUERY_LIMIT'].includes(data.status)) {
            console.warn('[Google Geocode] Non-OK status:', data.status, data.error_message || '');
            break;
          }
        }
      } catch (err) {
        console.warn(`[Google Geocode] Attempt ${attempt} failed:`, err.message);
      }
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 300));
      }
    }
  }

  return {
    success: false,
    message: 'Unable to fetch address from Google Maps right now. Please try again or enter your address manually.',
    latitude,
    longitude,
    provider: 'google_unavailable',
  };
}

/**
 * Google Places Autocomplete: search query -> list of predicted locations.
 * Uses modern Places API (New) as primary, with fallback to legacy.
 */
async function placesAutocomplete(query, location = null) {
  if (!query || query.trim().length === 0) {
    return { success: true, predictions: [] };
  }

  const apiKey = getApiKey();

  if (apiKey && !apiKey.includes('placeholder') && !apiKey.includes('your_')) {
    // 1. Try modern Google Places API (New)
    try {
      const payload = {
        input: query,
        includedRegionCodes: ['in'],
        languageCode: 'en',
      };
      if (location && location.lat && location.lng) {
        payload.locationBias = {
          circle: {
            center: { latitude: Number(location.lat), longitude: Number(location.lng) },
            radius: 50000.0,
          },
        };
      }

      const resNew = await fetch('https://places.googleapis.com/v1/places:autocomplete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
        },
        body: JSON.stringify(payload),
      });

      if (resNew.ok) {
        const dataNew = await resNew.json();
        if (Array.isArray(dataNew.suggestions) && dataNew.suggestions.length > 0) {
          const predictions = dataNew.suggestions
            .map((s) => {
              const pred = s.placePrediction || {};
              const placeId = pred.placeId || (pred.place ? pred.place.replace('places/', '') : '');
              return {
                placeId,
                description: pred.text?.text || '',
                mainText: pred.structuredFormat?.mainText?.text || pred.text?.text || '',
                secondaryText: pred.structuredFormat?.secondaryText?.text || '',
              };
            })
            .filter((p) => Boolean(p.placeId));

          if (predictions.length > 0) {
            return { success: true, predictions, provider: 'google' };
          }
        }
      }
    } catch (errNew) {
      console.warn('[Places API New] Request warning:', errNew.message);
    }

    // 2. Fallback to Legacy Places API
    try {
      let url = `https://maps.googleapis.com/maps/api/place/autocomplete/json?input=${encodeURIComponent(
        query
      )}&key=${apiKey}&components=country:in&language=en`;

      if (location && location.lat && location.lng) {
        url += `&location=${location.lat},${location.lng}&radius=50000`;
      }

      const response = await fetch(url);
      if (response.ok) {
        const data = await response.json();
        if (data.status === 'OK' && data.predictions) {
          const predictions = data.predictions.map((p) => ({
            placeId: p.place_id,
            description: p.description,
            mainText: p.structured_formatting?.main_text || p.description,
            secondaryText: p.structured_formatting?.secondary_text || '',
          }));
          return { success: true, predictions, provider: 'google' };
        }
      }
    } catch (err) {
      console.warn('[Google Places Legacy] Autocomplete request failed:', err.message);
    }
  }

  // Fallback demo places in Ranchi for seamless offline dev experience
  const fallbackList = [
    { placeId: 'ranchi_1', description: 'Harmu Road, Kishore Ganj, Ranchi', mainText: 'Kishore Ganj', secondaryText: 'Harmu Road, Ranchi' },
    { placeId: 'ranchi_2', description: 'Main Road, Albert Ekka Chowk, Ranchi', mainText: 'Albert Ekka Chowk', secondaryText: 'Main Road, Ranchi' },
    { placeId: 'ranchi_3', description: 'Morabadi Ground, Ranchi', mainText: 'Morabadi', secondaryText: 'Ranchi, Jharkhand' },
    { placeId: 'ranchi_4', description: 'Kanke Road, Ranchi', mainText: 'Kanke Road', secondaryText: 'Ranchi, Jharkhand' },
  ].filter((p) => p.description.toLowerCase().includes(query.toLowerCase()));

  return { success: true, predictions: fallbackList, provider: 'fallback' };
}

/**
 * Google Place Details: gets exact lat/lng coordinates and address for a placeId.
 * Uses modern Places API (New) as primary, with fallback to legacy.
 */
async function getPlaceDetails(placeId) {
  const apiKey = getApiKey();

  if (apiKey && !apiKey.includes('placeholder') && !apiKey.includes('your_')) {
    // 1. Try modern Places API (New) details endpoint
    try {
      const cleanPlaceId = placeId.startsWith('places/') ? placeId.replace('places/', '') : placeId;
      const resNew = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(cleanPlaceId)}`, {
        headers: {
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask': 'id,displayName,formattedAddress,location',
        },
      });

      if (resNew.ok) {
        const dataNew = await resNew.json();
        if (dataNew && dataNew.location) {
          return {
            success: true,
            name: dataNew.displayName?.text || dataNew.formattedAddress?.split(',')[0] || 'Selected Place',
            formattedAddress: dataNew.formattedAddress,
            latitude: dataNew.location.latitude,
            longitude: dataNew.location.longitude,
            provider: 'google',
          };
        }
      }
    } catch (errNew) {
      console.warn('[Places API New Details] Request warning:', errNew.message);
    }

    // 2. Fallback to Legacy Place Details
    try {
      const url = `https://maps.googleapis.com/maps/api/place/details/json?place_id=${encodeURIComponent(
        placeId
      )}&fields=formatted_address,geometry,name,address_components&key=${apiKey}`;

      const response = await fetch(url);
      if (response.ok) {
        const data = await response.json();
        if (data.status === 'OK' && data.result) {
          const loc = data.result.geometry?.location || {};
          return {
            success: true,
            name: data.result.name,
            formattedAddress: data.result.formatted_address,
            latitude: loc.lat,
            longitude: loc.lng,
            provider: 'google',
          };
        }
      }
    } catch (err) {
      console.warn('[Google Place Details Legacy] Request failed:', err.message);
    }
  }

  return {
    success: true,
    name: 'Kishore Ganj',
    formattedAddress: 'Kishore Ganj, Harmu Road, Ranchi, Jharkhand 834001',
    latitude: 23.3441,
    longitude: 85.3096,
    provider: 'fallback',
  };
}

// In-memory fast caches:
// - pincodeCoordinatesCache: pincode-level centroid fallback (used only when no street address is given or as last fallback)
// - addressCoordinatesCache: full street/locality address lookup cache
const pincodeCoordinatesCache = new Map([
  // Ranchi Localities (verified coordinates)
  ['834001', { latitude: 23.3780, longitude: 85.3188, city: 'Ranchi', state: 'Jharkhand' }],
  ['834002', { latitude: 23.3479, longitude: 85.3033, city: 'Ranchi', state: 'Jharkhand' }],
  ['834003', { latitude: 23.2952, longitude: 85.3291, city: 'Ranchi', state: 'Jharkhand' }],
  ['834004', { latitude: 23.2991, longitude: 85.2619, city: 'Ranchi', state: 'Jharkhand' }],
  ['834005', { latitude: 23.3771, longitude: 85.2878, city: 'Ranchi', state: 'Jharkhand' }],
  ['834006', { latitude: 23.4910, longitude: 85.3240, city: 'Ranchi', state: 'Jharkhand' }],
  ['834008', { latitude: 23.4021, longitude: 85.3291, city: 'Ranchi', state: 'Jharkhand' }],
  ['834009', { latitude: 23.4030, longitude: 85.3601, city: 'Ranchi', state: 'Jharkhand' }],
  ['834010', { latitude: 23.2431, longitude: 85.3756, city: 'Ranchi', state: 'Jharkhand' }],
  ['834011', { latitude: 23.3520, longitude: 85.3420, city: 'Ranchi', state: 'Jharkhand' }],
  ['834012', { latitude: 23.3978, longitude: 85.3860, city: 'Ranchi', state: 'Jharkhand' }],
  // Pune Localities
  ['411038', { latitude: 18.5074, longitude: 73.8077, city: 'Pune', state: 'Maharashtra' }],
  ['411001', { latitude: 18.5204, longitude: 73.8567, city: 'Pune', state: 'Maharashtra' }],
  ['411004', { latitude: 18.5167, longitude: 73.8417, city: 'Pune', state: 'Maharashtra' }],
  ['411014', { latitude: 18.5529, longitude: 73.9350, city: 'Pune', state: 'Maharashtra' }],
  ['411057', { latitude: 18.5913, longitude: 73.7389, city: 'Pune', state: 'Maharashtra' }],
]);

const addressCoordinatesCache = new Map();
const MAX_ADDRESS_CACHE_ENTRIES = 500;

const GOOGLE_EXACT_TYPES = new Set([
  'street_address',
  'premise',
  'subpremise',
  'establishment',
  'point_of_interest',
  'route',
  'intersection',
  'sublocality',
  'sublocality_level_1',
  'sublocality_level_2',
  'sublocality_level_3',
  'neighborhood',
  'school',
  'hospital',
  'park',
]);

const GOOGLE_COARSE_ONLY_TYPES = new Set([
  'country',
  'administrative_area_level_1',
  'political',
]);

const NOMINATIM_EXACT_TYPES = new Set([
  'house',
  'building',
  'residential',
  'road',
  'street',
  'pedestrian',
  'footway',
  'path',
  'suburb',
  'neighbourhood',
  'quarter',
  'city_district',
  'hamlet',
  'school',
  'hospital',
  'amenity',
  'shop',
  'commercial',
  'industrial',
  'apartments',
]);

function setAddressCache(key, value) {
  if (addressCoordinatesCache.size >= MAX_ADDRESS_CACHE_ENTRIES && !addressCoordinatesCache.has(key)) {
    const oldestKey = addressCoordinatesCache.keys().next().value;
    if (oldestKey !== undefined) addressCoordinatesCache.delete(oldestKey);
  }
  addressCoordinatesCache.set(key, value);
}

function hasMeaningfulStreetAddress(address, cleanCity, cleanPincode) {
  if (!address) return false;
  let stripped = address.toLowerCase();
  if (cleanPincode) stripped = stripped.replace(new RegExp(`\\b${cleanPincode}\\b`, 'g'), '');
  if (cleanCity) {
    const escapedCity = cleanCity.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    stripped = stripped.replace(new RegExp(`\\b${escapedCity}\\b`, 'g'), '');
  }
  stripped = stripped.replace(/\b(india|jharkhand)\b/g, '').replace(/[^a-z0-9]/g, '');
  return stripped.length >= 3;
}

function buildFullAddressQuery(cleanAddress, cleanCity, cleanPincode) {
  const parts = [];
  if (cleanAddress) parts.push(cleanAddress);
  const lowerAddr = cleanAddress.toLowerCase();
  if (cleanCity && !lowerAddr.includes(cleanCity.toLowerCase())) {
    parts.push(cleanCity);
  }
  if (cleanPincode && !lowerAddr.includes(cleanPincode)) {
    parts.push(cleanPincode);
  }
  const baseQuery = parts.join(', ').trim();
  if (!baseQuery) return '';
  return /\bindia\b/i.test(baseQuery) ? baseQuery : `${baseQuery}, India`;
}

function checkGeocodeRelevance({
  formattedAddress = '',
  resCity = '',
  resPincode = '',
  expectedCity = '',
  expectedPincode = '',
}) {
  const cleanResPin = String(resPincode || '').replace(/\D/g, '').trim();
  const cleanExpPin = String(expectedPincode || '').replace(/\D/g, '').trim();
  const cleanExpCity = String(expectedCity || '').trim().toLowerCase();
  const cleanResCity = String(resCity || '').trim().toLowerCase();
  const formattedLower = String(formattedAddress || '').toLowerCase();

  let pincodeMismatch = false;
  if (cleanExpPin.length === 6 && cleanResPin.length === 6 && cleanResPin !== cleanExpPin) {
    // Different postal region prefix (e.g., 834xxx vs 800xxx / 411xxx) is a clear wrong-location match
    if (cleanResPin.slice(0, 3) !== cleanExpPin.slice(0, 3)) {
      return { relevant: false, pincodeMismatch: true, reason: 'pincode_region_mismatch' };
    }
    // Adjacent pincode within the same postal prefix (e.g. 834009 vs 834012 on Booty More Rd) is allowed if city matches
    pincodeMismatch = false;
  }

  if (cleanExpCity.length >= 3) {
    const cityMatchesText = formattedLower.includes(cleanExpCity) || (cleanResCity && cleanResCity.includes(cleanExpCity));
    const pincodeConfirms = cleanExpPin.length === 6 && cleanResPin === cleanExpPin;
    if (!cityMatchesText && !pincodeConfirms) {
      return { relevant: false, pincodeMismatch, reason: 'city_mismatch' };
    }
  }

  return { relevant: true, pincodeMismatch };
}

async function queryGoogleGeocoding(
  query,
  apiKey,
  { fallbackCity = 'Ranchi', fallbackPincode = '', expectedCity = '', expectedPincode = '', hasStreet = false } = {}
) {
  if (!query || !apiKey || apiKey.includes('placeholder') || apiKey.includes('your_')) {
    return null;
  }
  try {
    const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(query)}&key=${apiKey}&region=in`;
    const response = await fetch(url);
    if (!response.ok) return null;
    const data = await response.json();
    if (data.status === 'OK' && Array.isArray(data.results) && data.results.length > 0) {
      const res = data.results[0];
      const loc = res.geometry?.location;
      const types = Array.isArray(res.types) ? res.types : [];
      const locationType = res.geometry?.location_type || 'APPROXIMATE';

      // Reject country-only or state-only geocode centers
      const isTooCoarse = types.length > 0 && types.every((t) => GOOGLE_COARSE_ONLY_TYPES.has(t));
      if (!loc || !loc.lat || !loc.lng || isTooCoarse) {
        return null;
      }

      let resCity = '';
      let resState = 'Jharkhand';
      let resPincode = '';
      for (const comp of res.address_components || []) {
        if (comp.types.includes('locality')) resCity = comp.long_name;
        if (!resCity && comp.types.includes('administrative_area_level_2')) resCity = comp.long_name;
        if (comp.types.includes('administrative_area_level_1')) resState = comp.long_name;
        if (comp.types.includes('postal_code')) resPincode = comp.long_name;
      }

      const relevance = checkGeocodeRelevance({
        formattedAddress: res.formatted_address,
        resCity,
        resPincode,
        expectedCity,
        expectedPincode,
      });
      if (!relevance.relevant) {
        return null;
      }

      const hasFineType = types.some((t) => GOOGLE_EXACT_TYPES.has(t));
      const isExact = Boolean(
        hasStreet &&
        hasFineType &&
        !types.includes('postal_code') &&
        !relevance.pincodeMismatch
      );

      return {
        success: true,
        latitude: loc.lat,
        longitude: loc.lng,
        city: resCity || fallbackCity || 'Ranchi',
        state: resState,
        pincode: resPincode || fallbackPincode,
        formattedAddress: res.formatted_address,
        provider: 'google',
        precision: isExact ? 'exact' : 'approximate',
        isApproximate: !isExact,
        locationSource: isExact ? 'street_address' : (hasStreet ? 'locality' : 'pincode'),
        locationType,
      };
    }
  } catch (e) {
    console.warn('[geocodePincodeOrAddress] Google Geocode warning:', e.message);
  }
  return null;
}

async function queryGooglePlacesTextSearch(
  query,
  apiKey,
  { fallbackCity = 'Ranchi', fallbackPincode = '', expectedCity = '', expectedPincode = '' } = {}
) {
  if (!query || !apiKey || apiKey.includes('placeholder') || apiKey.includes('your_')) {
    return null;
  }
  try {
    const response = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'places.displayName,places.formattedAddress,places.location,places.types',
      },
      body: JSON.stringify({
        textQuery: query,
        regionCode: 'IN',
        maxResultCount: 3,
      }),
    });
    if (!response.ok) return null;
    const data = await response.json();
    const places = Array.isArray(data?.places) ? data.places : [];
    for (const p of places) {
      const lat = p?.location?.latitude;
      const lng = p?.location?.longitude;
      if (!lat || !lng) continue;

      const formatted = String(p.formattedAddress || '');
      const types = Array.isArray(p.types) ? p.types : [];
      const coarseOnly =
        types.length > 0 &&
        types.every((t) => GOOGLE_COARSE_ONLY_TYPES.has(t) || t === 'locality' || t === 'postal_code' || t === 'administrative_area_level_2');
      if (coarseOnly) continue;

      const pinMatch = formatted.match(/\b\d{6}\b/);
      const resPincode = pinMatch ? pinMatch[0] : '';
      const relevance = checkGeocodeRelevance({
        formattedAddress: formatted,
        resCity: fallbackCity,
        resPincode,
        expectedCity,
        expectedPincode,
      });
      if (!relevance.relevant) continue;

      return {
        success: true,
        latitude: Number(lat),
        longitude: Number(lng),
        city: fallbackCity || 'Ranchi',
        state: 'Jharkhand',
        pincode: resPincode || fallbackPincode,
        formattedAddress: formatted,
        provider: 'google_places',
        precision: 'exact',
        isApproximate: false,
        locationSource: 'street_address',
      };
    }
  } catch (e) {
    console.warn('[geocodePincodeOrAddress] Google Places fallback warning:', e.message);
  }
  return null;
}

async function queryNominatimGeocoding({
  pincode = '',
  addressQuery = '',
  fallbackCity = '',
  expectedCity = '',
  expectedPincode = '',
  hasStreet = false,
} = {}) {
  try {
    const nomUrl = addressQuery
      ? `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(addressQuery)}&countrycodes=in&addressdetails=1`
      : `https://nominatim.openstreetmap.org/search?format=json&postalcode=${encodeURIComponent(pincode)}&country=India&addressdetails=1`;

    const nomRes = await fetch(nomUrl, {
      headers: { 'User-Agent': 'TeffesApp/1.0 (contact@teffes.com)' },
    });
    if (!nomRes.ok) return null;
    const list = await nomRes.json();
    if (Array.isArray(list) && list.length > 0) {
      const item = list[0];
      const lat = parseFloat(item.lat);
      const lon = parseFloat(item.lon);
      if (isNaN(lat) || isNaN(lon)) return null;

      const addrType = String(item.addresstype || item.type || '').toLowerCase();
      if (addrType === 'country' || addrType === 'state') {
        return null;
      }

      const addr = item.address || {};
      const resCity = addr.city || addr.town || addr.village || addr.county || '';
      const resPincode = addr.postcode || '';

      const relevance = checkGeocodeRelevance({
        formattedAddress: item.display_name,
        resCity,
        resPincode,
        expectedCity,
        expectedPincode,
      });
      if (!relevance.relevant) {
        return null;
      }

      const isFineNominatim =
        NOMINATIM_EXACT_TYPES.has(addrType) ||
        NOMINATIM_EXACT_TYPES.has(String(item.type || '').toLowerCase()) ||
        (['building', 'highway', 'amenity', 'shop'].includes(String(item.class || '').toLowerCase()) &&
          !['city', 'state', 'country', 'county'].includes(addrType));

      const isExact = Boolean(hasStreet && isFineNominatim && !relevance.pincodeMismatch);

      return {
        success: true,
        latitude: lat,
        longitude: lon,
        city: resCity || fallbackCity || 'Unknown',
        state: addr.state || 'India',
        pincode: resPincode || pincode || '',
        formattedAddress: item.display_name,
        provider: 'nominatim',
        precision: isExact ? 'exact' : 'approximate',
        isApproximate: !isExact,
        locationSource: isExact ? 'street_address' : (hasStreet ? 'locality' : 'pincode'),
      };
    }
  } catch (e) {
    console.warn('[geocodePincodeOrAddress] Nominatim warning:', e.message);
  }
  return null;
}

/**
 * Geocodes an Indian full address text (preferred when provided) or 6-digit Pincode
 * to real Latitude & Longitude with explicit precision metadata:
 * precision: 'exact' | 'approximate' | 'pincode_cache'
 * Returns { success: true, latitude, longitude, city, state, pincode, precision, isApproximate, locationSource, provider } or null.
 */
async function geocodePincodeOrAddress({ pincode = '', address = '', city = '' }) {
  const cleanPincode = (pincode || '').toString().replace(/\D/g, '').trim();
  const cleanAddress = (address || '').toString().trim();
  const cleanCity = (city || '').toString().trim();
  const apiKey = getApiKey();

  const hasStreet = hasMeaningfulStreetAddress(cleanAddress, cleanCity, cleanPincode);

  // 1. Full street/locality geocoding first so specific addresses (e.g. Dhurwa vs Bariatu) are never masked by a pincode cache
  if (hasStreet) {
    const cacheKey = [cleanAddress, cleanCity, cleanPincode].filter(Boolean).join('|').toLowerCase().replace(/\s+/g, ' ');
    if (addressCoordinatesCache.has(cacheKey)) {
      const cached = addressCoordinatesCache.get(cacheKey);
      return { success: true, ...cached, provider: 'cache' };
    }

    const fullQuery = buildFullAddressQuery(cleanAddress, cleanCity, cleanPincode);
    const googleStreet = await queryGoogleGeocoding(fullQuery, apiKey, {
      fallbackCity: cleanCity || 'Ranchi',
      fallbackPincode: cleanPincode,
      expectedCity: cleanCity,
      expectedPincode: cleanPincode,
      hasStreet: true,
    });
    if (googleStreet && !googleStreet.isApproximate) {
      setAddressCache(cacheKey, {
        latitude: googleStreet.latitude,
        longitude: googleStreet.longitude,
        city: googleStreet.city,
        state: googleStreet.state,
        pincode: googleStreet.pincode,
        formattedAddress: googleStreet.formattedAddress,
        precision: googleStreet.precision,
        isApproximate: googleStreet.isApproximate,
        locationSource: googleStreet.locationSource,
      });
      return googleStreet;
    }

    const googlePlaces = await queryGooglePlacesTextSearch(fullQuery, apiKey, {
      fallbackCity: cleanCity || 'Ranchi',
      fallbackPincode: cleanPincode,
      expectedCity: cleanCity,
      expectedPincode: cleanPincode,
    });
    if (googlePlaces) {
      setAddressCache(cacheKey, {
        latitude: googlePlaces.latitude,
        longitude: googlePlaces.longitude,
        city: googlePlaces.city,
        state: googlePlaces.state,
        pincode: googlePlaces.pincode,
        formattedAddress: googlePlaces.formattedAddress,
        precision: googlePlaces.precision,
        isApproximate: googlePlaces.isApproximate,
        locationSource: googlePlaces.locationSource,
      });
      return googlePlaces;
    }

    if (googleStreet) {
      setAddressCache(cacheKey, {
        latitude: googleStreet.latitude,
        longitude: googleStreet.longitude,
        city: googleStreet.city,
        state: googleStreet.state,
        pincode: googleStreet.pincode,
        formattedAddress: googleStreet.formattedAddress,
        precision: googleStreet.precision,
        isApproximate: googleStreet.isApproximate,
        locationSource: googleStreet.locationSource,
      });
      return googleStreet;
    }

    const nomStreetQuery = fullQuery.replace(/,\s*India$/i, '').trim();
    const nomStreet = await queryNominatimGeocoding({
      pincode: cleanPincode,
      addressQuery: nomStreetQuery,
      fallbackCity: cleanCity,
      expectedCity: cleanCity,
      expectedPincode: cleanPincode,
      hasStreet: true,
    });
    if (nomStreet) {
      setAddressCache(cacheKey, {
        latitude: nomStreet.latitude,
        longitude: nomStreet.longitude,
        city: nomStreet.city,
        state: nomStreet.state,
        pincode: nomStreet.pincode,
        formattedAddress: nomStreet.formattedAddress,
        precision: nomStreet.precision,
        isApproximate: nomStreet.isApproximate,
        locationSource: nomStreet.locationSource,
      });
      return nomStreet;
    }
  }

  // 2. Pincode-only cache lookup (or fallback when street query returned no relevant match)
  if (cleanPincode.length === 6 && pincodeCoordinatesCache.has(cleanPincode)) {
    const cached = pincodeCoordinatesCache.get(cleanPincode);
    return {
      success: true,
      latitude: cached.latitude,
      longitude: cached.longitude,
      city: cached.city,
      state: cached.state,
      pincode: cleanPincode,
      provider: 'cache',
      precision: 'pincode_cache',
      isApproximate: true,
      locationSource: 'pincode_cache',
    };
  }

  // 3. Google Geocoding fallback for pincode/city (always approximate)
  const pincodeQuery = cleanPincode.length === 6
    ? `${cleanPincode}${cleanCity ? `, ${cleanCity}` : ''}, India`
    : `${cleanAddress || ''} ${cleanCity || ''} ${cleanPincode}`.trim();
  const googlePin = await queryGoogleGeocoding(pincodeQuery, apiKey, {
    fallbackCity: cleanCity || 'Ranchi',
    fallbackPincode: cleanPincode,
    expectedCity: cleanPincode.length === 6 ? '' : cleanCity,
    expectedPincode: cleanPincode,
    hasStreet: false,
  });
  if (googlePin) {
    if (cleanPincode.length === 6 && !hasStreet) {
      pincodeCoordinatesCache.set(cleanPincode, {
        latitude: googlePin.latitude,
        longitude: googlePin.longitude,
        city: googlePin.city,
        state: googlePin.state,
      });
    }
    return {
      ...googlePin,
      precision: 'approximate',
      isApproximate: true,
      locationSource: 'pincode',
    };
  }

  // 4. Nominatim fallback for pincode/city (always approximate)
  const nomPin = await queryNominatimGeocoding({
    pincode: cleanPincode.length === 6 ? cleanPincode : '',
    addressQuery: cleanPincode.length === 6 ? '' : `${cleanAddress || ''} ${cleanCity || ''}`.trim(),
    fallbackCity: cleanCity,
    expectedCity: cleanPincode.length === 6 ? '' : cleanCity,
    expectedPincode: cleanPincode,
    hasStreet: false,
  });
  if (nomPin) {
    if (cleanPincode.length === 6 && !hasStreet) {
      pincodeCoordinatesCache.set(cleanPincode, {
        latitude: nomPin.latitude,
        longitude: nomPin.longitude,
        city: nomPin.city,
        state: nomPin.state,
      });
    }
    return {
      ...nomPin,
      precision: 'approximate',
      isApproximate: true,
      locationSource: 'pincode',
    };
  }

  return null;
}

module.exports = {
  getRoadDistanceAndDuration,
  reverseGeocode,
  parseGoogleReverseGeocodeResponse,
  placesAutocomplete,
  getPlaceDetails,
  geocodePincodeOrAddress,
};
