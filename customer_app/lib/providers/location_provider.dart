import 'dart:math' as math;
import 'package:flutter/foundation.dart';
import 'package:geolocator/geolocator.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../core/constants/api_endpoints.dart';
import '../core/network/api_client.dart';
import '../models/user_model.dart';

class LocationProvider with ChangeNotifier {
  final ApiClient _api = ApiClient();

  AddressModel? _selectedAddress;
  List<AddressModel> _savedAddresses = [];
  bool _isLoading = false;
  bool _isGpsDetected = false;
  bool _hasPromptedPermission = false;
  String? _lastGpsErrorCode;

  AddressModel? get selectedAddress => _selectedAddress;
  List<AddressModel> get savedAddresses => _savedAddresses;
  bool get isLoading => _isLoading;
  bool get isGpsDetected => _isGpsDetected;
  bool get hasPromptedPermission => _hasPromptedPermission;
  String? get lastGpsErrorCode => _lastGpsErrorCode;

  String? get lastGpsErrorMessage {
    switch (_lastGpsErrorCode) {
      case 'permission_denied':
        return 'Location permission denied. Please allow location access to detect your address.';
      case 'permission_denied_forever':
        return 'Location permission is blocked in Settings. Tap Settings to enable it.';
      case 'service_disabled':
        return 'Device GPS is turned off. Please turn on Location to detect your address.';
      case 'unavailable':
        return 'Could not get GPS fix right now. Please select or type your address.';
      default:
        return null;
    }
  }

  Future<bool> openRelevantLocationSettings() {
    if (_lastGpsErrorCode == 'permission_denied_forever') {
      return Geolocator.openAppSettings();
    }
    return Geolocator.openLocationSettings();
  }
  bool get hasSelectedAddress => _selectedAddress != null;
  double? get latitude => _selectedAddress?.latitude;
  double? get longitude => _selectedAddress?.longitude;

  /// Central Hub latitude & longitude (Ranchi Doranda / Main Counter)
  static const double storeLat = 23.3320;
  static const double storeLng = 85.3210;

  /// Calculates Haversine distance in km between two GPS coordinates
  static double calculateHaversineDistanceKm(double lat1, double lon1, double lat2, double lon2) {
    const double r = 6371.0;
    final dLat = (lat2 - lat1) * math.pi / 180.0;
    final dLon = (lon2 - lon1) * math.pi / 180.0;
    final a = math.sin(dLat / 2) * math.sin(dLat / 2) +
        math.cos(lat1 * math.pi / 180.0) * math.cos(lat2 * math.pi / 180.0) *
        math.sin(dLon / 2) * math.sin(dLon / 2);
    final c = 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a));
    return r * c;
  }

  /// Distance from selected address to central store in km
  double? get activeDistanceKm {
    final double? addrLat = _selectedAddress?.latitude ?? latitude;
    final double? addrLng = _selectedAddress?.longitude ?? longitude;
    if (addrLat == null || addrLng == null) return null;
    return calculateHaversineDistanceKm(addrLat, addrLng, storeLat, storeLng);
  }

  /// Whether current active location is outside standard 10km delivery radius
  bool get isOutOfDeliveryRadius {
    final dist = activeDistanceKm;
    if (dist == null) return false;
    return dist > 10.0;
  }

  String get activeLabel {
    if (_selectedAddress != null) {
      return _selectedAddress!.tag;
    }
    if (_isGpsDetected) {
      return 'Current Location';
    }
    return 'Select Location';
  }

  String get activeAddressString {
    if (_selectedAddress != null) {
      return _selectedAddress!.fullAddress;
    }
    return 'Tap to choose delivery address';
  }

  LocationProvider() {
    _loadPersistedLocation();
    fetchAddresses();
  }

  Future<void> _loadPersistedLocation() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      _hasPromptedPermission = prefs.getBool('has_prompted_location_permission') ?? false;
      final savedId = prefs.getString('selected_addr_id');
      final savedLine1 = prefs.getString('selected_addr_line1') ?? '';
      final savedLine2 = prefs.getString('selected_addr_line2') ?? '';
      final savedCity = prefs.getString('selected_addr_city') ?? '';
      final savedFormatted = prefs.getString('selected_addr_formatted');

      // Purge legacy fake fallback "Live Location", Devanagari/Hindi OpenStreetMap cache,
      // bare-number GPS cache, or pre-upgrade GPS entries missing Google formattedAddress.
      bool hasDevanagari(String s) => s.runes.any((r) => r >= 0x0900 && r <= 0x097F);
      final hasNonEnglishScript = hasDevanagari(savedLine1) ||
          hasDevanagari(savedLine2) ||
          hasDevanagari(savedCity) ||
          hasDevanagari(savedFormatted ?? '');
      final isBrokenBareNumber = RegExp(r'^\d+[A-Za-z]?$').hasMatch(savedLine1.trim());
      final isLegacyGpsWithoutFormatted = savedFormatted == null || savedFormatted.trim().isEmpty;
      if (savedId != null &&
          savedId.startsWith('gps-') &&
          (savedLine1 == 'Live Location' ||
              savedLine1.isEmpty ||
              hasNonEnglishScript ||
              isBrokenBareNumber ||
              isLegacyGpsWithoutFormatted)) {
        await _clearPersistedSelectedAddress();
        _selectedAddress = null;
        _isGpsDetected = false;
        notifyListeners();
        return;
      }

      if (savedId != null && _selectedAddress == null) {
        final savedPrecision = prefs.getString('selected_addr_precision');
        final savedApprox = prefs.getBool('selected_addr_is_approx') ??
            (savedPrecision == 'approximate' || savedPrecision == 'pincode_cache');
        final cleanedLine2 = (savedLine2.trim().isNotEmpty &&
                savedLine2.trim().toLowerCase() != savedCity.trim().toLowerCase() &&
                !savedLine1.toLowerCase().contains(savedLine2.trim().toLowerCase()))
            ? savedLine2.trim()
            : null;
        _selectedAddress = AddressModel(
          id: savedId,
          tag: prefs.getString('selected_addr_tag') ?? 'Current Location',
          line1: savedLine1.isNotEmpty ? savedLine1 : 'Ranchi',
          line2: cleanedLine2,
          city: savedCity.isNotEmpty ? savedCity : 'Ranchi',
          pincode: prefs.getString('selected_addr_pincode') ?? '834001',
          landmark: prefs.getString('selected_addr_landmark'),
          formattedAddress: (savedFormatted != null && savedFormatted.trim().isNotEmpty)
              ? savedFormatted.trim()
              : null,
          latitude: prefs.getDouble('selected_addr_lat'),
          longitude: prefs.getDouble('selected_addr_lng'),
          locationPrecision: savedPrecision,
          isApproximate: savedApprox,
          isDefault: false,
        );
        _isGpsDetected = savedId.startsWith('gps-');
        notifyListeners();
      }
    } catch (_) {}
  }

  Future<void> _persistSelectedAddress(AddressModel addr) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString('selected_addr_id', addr.id);
      await prefs.setString('selected_addr_tag', addr.tag);
      await prefs.setString('selected_addr_line1', addr.line1);
      if (addr.line2 != null) {
        await prefs.setString('selected_addr_line2', addr.line2!);
      } else {
        await prefs.remove('selected_addr_line2');
      }
      await prefs.setString('selected_addr_city', addr.city);
      await prefs.setString('selected_addr_pincode', addr.pincode);
      if (addr.landmark != null) {
        await prefs.setString('selected_addr_landmark', addr.landmark!);
      } else {
        await prefs.remove('selected_addr_landmark');
      }
      if (addr.formattedAddress != null && addr.formattedAddress!.trim().isNotEmpty) {
        await prefs.setString('selected_addr_formatted', addr.formattedAddress!.trim());
      } else {
        await prefs.remove('selected_addr_formatted');
      }
      if (addr.latitude != null) {
        await prefs.setDouble('selected_addr_lat', addr.latitude!);
      } else {
        await prefs.remove('selected_addr_lat');
      }
      if (addr.longitude != null) {
        await prefs.setDouble('selected_addr_lng', addr.longitude!);
      } else {
        await prefs.remove('selected_addr_lng');
      }
      if (addr.locationPrecision != null) {
        await prefs.setString('selected_addr_precision', addr.locationPrecision!);
      } else {
        await prefs.remove('selected_addr_precision');
      }
      await prefs.setBool('selected_addr_is_approx', addr.isApproximate);
    } catch (_) {}
  }

  Future<void> _clearPersistedSelectedAddress() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.remove('selected_addr_id');
      await prefs.remove('selected_addr_tag');
      await prefs.remove('selected_addr_line1');
      await prefs.remove('selected_addr_line2');
      await prefs.remove('selected_addr_city');
      await prefs.remove('selected_addr_pincode');
      await prefs.remove('selected_addr_landmark');
      await prefs.remove('selected_addr_formatted');
      await prefs.remove('selected_addr_lat');
      await prefs.remove('selected_addr_lng');
      await prefs.remove('selected_addr_precision');
      await prefs.remove('selected_addr_is_approx');
    } catch (_) {}
  }

  void markPermissionPrompted() async {
    _hasPromptedPermission = true;
    notifyListeners();
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool('has_prompted_location_permission', true);
    } catch (_) {}
  }

  /// Real GPS location detection: requests app permission, triggers Android's native
  /// "Turn on device location" dialog when user-triggered, and reverse-geocodes locality.
  Future<bool> detectGpsLocation({bool userTriggered = false}) async {
    _isLoading = true;
    _lastGpsErrorCode = null;
    markPermissionPrompted();
    notifyListeners();

    try {
      // 1. Check/request app location permission first ("While using the app / Only this time / Don't allow")
      LocationPermission permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied) {
        permission = await Geolocator.requestPermission();
        if (permission == LocationPermission.denied) {
          _lastGpsErrorCode = 'permission_denied';
          _isLoading = false;
          notifyListeners();
          return false;
        }
      }

      if (permission == LocationPermission.deniedForever) {
        _lastGpsErrorCode = 'permission_denied_forever';
        _isLoading = false;
        notifyListeners();
        return false;
      }

      // 2. Check/resolve device GPS status:
      // On Android with userTriggered=true, calling getCurrentPosition() invokes Google Play Services'
      // native one-tap "To continue, turn on device location" dialog when GPS is turned off.
      final isAndroidNative = !kIsWeb && defaultTargetPlatform == TargetPlatform.android;
      if (!userTriggered || !isAndroidNative) {
        final serviceEnabled = await Geolocator.isLocationServiceEnabled();
        if (!serviceEnabled) {
          _lastGpsErrorCode = 'service_disabled';
          _isLoading = false;
          notifyListeners();
          return false;
        }
      }

      // 3. Fetch position with high accuracy
      Position? position;
      try {
        position = await Geolocator.getCurrentPosition(
          locationSettings: LocationSettings(
            accuracy: LocationAccuracy.high,
            timeLimit: Duration(seconds: userTriggered ? 15 : 10),
          ),
        );
      } on LocationServiceDisabledException {
        _lastGpsErrorCode = 'service_disabled';
        _isLoading = false;
        notifyListeners();
        return false;
      } on PermissionDeniedException {
        _lastGpsErrorCode = 'permission_denied';
        _isLoading = false;
        notifyListeners();
        return false;
      } catch (_) {
        final serviceEnabledNow = await Geolocator.isLocationServiceEnabled();
        if (!serviceEnabledNow) {
          _lastGpsErrorCode = 'service_disabled';
          _isLoading = false;
          notifyListeners();
          return false;
        }
        position = await Geolocator.getLastKnownPosition();
      }

      if (position == null) {
        _lastGpsErrorCode ??= 'unavailable';
        _isLoading = false;
        notifyListeners();
        return false;
      }

      double detectedLat = position.latitude;
      double detectedLng = position.longitude;

      String localityName = 'Current Location';
      String line1 = '';
      String? line2;
      String? cleanFormattedAddress;
      String city = 'Ranchi';
      String pincode = '834001';

      bool resolvedGoogle = false;
      for (int attempt = 1; attempt <= 2; attempt++) {
        try {
          // Strictly use Google Geocoding via TeFFe backend proxy (English only, no OpenStreetMap fallback)
          final res = await _api.get(
            ApiEndpoints.reverseGeocode,
            queryParameters: {
              'lat': position.latitude,
              'lng': position.longitude,
            },
          );

          if (res.data != null &&
              res.data['success'] == true &&
              res.data['provider'] == 'google') {
            final rawLine1 = (res.data['addressLine'] ?? '').toString().trim();
            final rawLocality = (res.data['locality'] ?? res.data['city'] ?? '').toString().trim();
            final rawCity = (res.data['city'] ?? 'Ranchi').toString().trim();
            final rawPin = (res.data['pincode'] ?? '834001').toString().trim();
            final rawFormatted = (res.data['formattedAddress'] ?? '').toString().trim();

            city = rawCity.isNotEmpty ? rawCity : 'Ranchi';
            pincode = rawPin.isNotEmpty ? rawPin : '834001';
            localityName = rawLocality.isNotEmpty ? rawLocality : city;

            // Strip any leading Plus Code (e.g. "88RF+PRQ, ") and use Google's readable address directly
            final strippedFormatted = rawFormatted
                .replaceFirst(
                  RegExp(r'^[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,4}(?:,\s*|\s+)', caseSensitive: false),
                  '',
                )
                .trim();
            if (strippedFormatted.isNotEmpty && !strippedFormatted.runes.any((r) => r >= 0x0900 && r <= 0x097F)) {
              cleanFormattedAddress = strippedFormatted;
            }

            if (rawLine1.isNotEmpty && !RegExp(r'^\d+[A-Za-z]?$').hasMatch(rawLine1)) {
              line1 = rawLine1;
            } else if (cleanFormattedAddress != null) {
              final cleanedSegs = cleanFormattedAddress
                  .split(',')
                  .map((s) => s.trim())
                  .where((s) =>
                      s.isNotEmpty &&
                      s.toLowerCase() != 'india' &&
                      !s.toLowerCase().contains('jharkhand') &&
                      s.toLowerCase() != city.toLowerCase() &&
                      s != pincode)
                  .toList();
              line1 = cleanedSegs.isNotEmpty ? cleanedSegs.take(2).join(', ') : (rawLine1.isNotEmpty ? '$rawLine1, $localityName' : localityName);
            } else {
              line1 = rawLine1.isNotEmpty ? '$rawLine1, $localityName' : localityName;
            }

            line2 = (localityName.isNotEmpty &&
                    localityName.toLowerCase() != city.toLowerCase() &&
                    !line1.toLowerCase().contains(localityName.toLowerCase()))
                ? localityName
                : null;

            if (res.data['latitude'] != null) detectedLat = (res.data['latitude'] as num).toDouble();
            if (res.data['longitude'] != null) detectedLng = (res.data['longitude'] as num).toDouble();
            resolvedGoogle = (cleanFormattedAddress != null && cleanFormattedAddress.isNotEmpty) || line1.isNotEmpty;
            if (resolvedGoogle) break;
          }
        } catch (e) {
          debugPrint('Backend Google reverse geocoding attempt $attempt error: $e');
        }
        if (attempt < 2) {
          await Future.delayed(const Duration(milliseconds: 350));
        }
      }

      if (!resolvedGoogle) {
        _lastGpsErrorCode = 'unavailable';
        _isLoading = false;
        notifyListeners();
        return false;
      }

      final gpsLocation = AddressModel(
        id: 'gps-${DateTime.now().millisecondsSinceEpoch}',
        tag: localityName,
        line1: line1,
        line2: line2,
        city: city,
        pincode: pincode,
        formattedAddress: cleanFormattedAddress,
        latitude: detectedLat,
        longitude: detectedLng,
        locationPrecision: 'exact',
        isApproximate: false,
        isDefault: false,
      );

      _selectedAddress = gpsLocation;
      _isGpsDetected = true;
      _isLoading = false;
      _persistSelectedAddress(gpsLocation);
      notifyListeners();
      return true;
    } catch (e) {
      debugPrint('detectGpsLocation error: $e');
      _lastGpsErrorCode ??= 'unavailable';
      _isLoading = false;
      notifyListeners();
      return false;
    }
  }

  /// Google Places Autocomplete search for address selection
  Future<List<Map<String, dynamic>>> searchPlaces(String query) async {
    if (query.trim().isEmpty) return [];
    try {
      final res = await _api.get(
        ApiEndpoints.placesAutocomplete,
        queryParameters: {'query': query.trim()},
      );
      if (res.data != null && res.data['success'] == true && res.data['predictions'] is List) {
        return List<Map<String, dynamic>>.from(res.data['predictions']);
      }
    } catch (e) {
      debugPrint('Places autocomplete search error: $e');
    }
    return [];
  }

  Future<void> fetchAddresses() async {
    _isLoading = true;
    notifyListeners();

    try {
      final res = await _api.get(ApiEndpoints.addresses);
      if (res.data['success'] == true && res.data['addresses'] is List) {
        _savedAddresses = (res.data['addresses'] as List)
            .map((a) => AddressModel.fromJson(a as Map<String, dynamic>))
            .toList();

        if (_savedAddresses.isNotEmpty) {
          final existing = _selectedAddress != null
              ? _savedAddresses.firstWhere(
                  (a) => a.id == _selectedAddress!.id,
                  orElse: () => _savedAddresses.firstWhere(
                    (a) => a.isDefault,
                    orElse: () => _savedAddresses.first,
                  ),
                )
              : _savedAddresses.firstWhere(
                  (a) => a.isDefault,
                  orElse: () => _savedAddresses.first,
                );
          _selectedAddress = existing;
          _persistSelectedAddress(existing);
        } else {
          if (!_isGpsDetected) {
            _selectedAddress = null;
            _clearPersistedSelectedAddress();
          }
        }
      } else {
        _savedAddresses = [];
        _selectedAddress = null;
        _clearPersistedSelectedAddress();
      }
    } catch (_) {
      // Gracefully ignore 401 when user is not yet logged in
    } finally {
      _isLoading = false;
      notifyListeners();
    }
  }

  void setSavedAddresses(List<AddressModel> addrs) {
    if (addrs.isNotEmpty) {
      _savedAddresses = List<AddressModel>.from(addrs);
      final def = _savedAddresses.firstWhere(
        (a) => a.isDefault,
        orElse: () => _savedAddresses.first,
      );
      _selectedAddress = def;
      notifyListeners();
    }
  }

  void selectAddress(AddressModel address) {
    _selectedAddress = address;
    _isGpsDetected = address.id.startsWith('gps-');
    _persistSelectedAddress(address);
    notifyListeners();
  }

  void markSelectedAddressVerified(double lat, double lng, {String precision = 'exact'}) {
    final cur = _selectedAddress;
    if (cur == null) return;
    final needsUpdate =
        cur.latitude == null ||
        cur.longitude == null ||
        cur.latitude == 0 ||
        cur.longitude == 0 ||
        cur.isApproximate;
    if (!needsUpdate) return;
    final healed = AddressModel(
      id: cur.id,
      tag: cur.tag,
      line1: cur.line1,
      line2: cur.line2,
      city: cur.city,
      pincode: cur.pincode,
      landmark: cur.landmark,
      latitude: lat,
      longitude: lng,
      locationPrecision: precision,
      isApproximate: false,
      isDefault: cur.isDefault,
    );
    _selectedAddress = healed;
    _savedAddresses = _savedAddresses
        .map((a) => a.id == cur.id ? healed : a)
        .toList();
    _persistSelectedAddress(healed);
    notifyListeners();
  }

  // Verified offline fallback pincode coordinates (marked approximate; never treated as exact street address)
  static final Map<String, Map<String, dynamic>> _pincodeCoordinates = {
    // Ranchi Hubs & Localities (verified coordinates)
    '834001': {'lat': 23.3780, 'lng': 85.3188, 'city': 'Ranchi', 'state': 'Jharkhand'},
    '834002': {'lat': 23.3479, 'lng': 85.3033, 'city': 'Ranchi', 'state': 'Jharkhand'},
    '834003': {'lat': 23.2952, 'lng': 85.3291, 'city': 'Ranchi', 'state': 'Jharkhand'},
    '834004': {'lat': 23.2991, 'lng': 85.2619, 'city': 'Ranchi', 'state': 'Jharkhand'},
    '834005': {'lat': 23.3771, 'lng': 85.2878, 'city': 'Ranchi', 'state': 'Jharkhand'},
    '834006': {'lat': 23.4910, 'lng': 85.3240, 'city': 'Ranchi', 'state': 'Jharkhand'},
    '834008': {'lat': 23.4021, 'lng': 85.3291, 'city': 'Ranchi', 'state': 'Jharkhand'},
    '834009': {'lat': 23.4030, 'lng': 85.3601, 'city': 'Ranchi', 'state': 'Jharkhand'},
    '834010': {'lat': 23.2431, 'lng': 85.3756, 'city': 'Ranchi', 'state': 'Jharkhand'},
    '834011': {'lat': 23.3520, 'lng': 85.3420, 'city': 'Ranchi', 'state': 'Jharkhand'},
    '834012': {'lat': 23.3978, 'lng': 85.3860, 'city': 'Ranchi', 'state': 'Jharkhand'},
    // Pune Localities (411xxx ~1300 km away)
    '411038': {'lat': 18.5074, 'lng': 73.8077, 'city': 'Pune', 'state': 'Maharashtra'}, // Kothrud
    '411001': {'lat': 18.5204, 'lng': 73.8567, 'city': 'Pune', 'state': 'Maharashtra'}, // Pune Station
    '411004': {'lat': 18.5167, 'lng': 73.8417, 'city': 'Pune', 'state': 'Maharashtra'}, // Deccan Gymkhana
    '411014': {'lat': 18.5529, 'lng': 73.9350, 'city': 'Pune', 'state': 'Maharashtra'}, // Viman Nagar
    '411057': {'lat': 18.5913, 'lng': 73.7389, 'city': 'Pune', 'state': 'Maharashtra'}, // Hinjewadi
  };

  static Map<String, dynamic> _fallbackIndianPincodeCoordinates(String cleanPin) {
    if (_pincodeCoordinates.containsKey(cleanPin)) {
      return _pincodeCoordinates[cleanPin]!;
    }
    if (cleanPin.startsWith('834')) {
      return {'lat': 23.3500, 'lng': 85.3300, 'city': 'Ranchi', 'state': 'Jharkhand'};
    }
    if (cleanPin.startsWith('411')) {
      return {'lat': 18.5204, 'lng': 73.8567, 'city': 'Pune', 'state': 'Maharashtra'};
    }
    if (cleanPin.startsWith('400')) {
      return {'lat': 19.0760, 'lng': 72.8777, 'city': 'Mumbai', 'state': 'Maharashtra'};
    }
    if (cleanPin.startsWith('110')) {
      return {'lat': 28.6139, 'lng': 77.2090, 'city': 'New Delhi', 'state': 'Delhi'};
    }
    if (cleanPin.startsWith('560')) {
      return {'lat': 12.9716, 'lng': 77.5946, 'city': 'Bengaluru', 'state': 'Karnataka'};
    }
    if (cleanPin.startsWith('500')) {
      return {'lat': 17.3850, 'lng': 78.4867, 'city': 'Hyderabad', 'state': 'Telangana'};
    }
    if (cleanPin.startsWith('700')) {
      return {'lat': 22.5726, 'lng': 88.3639, 'city': 'Kolkata', 'state': 'West Bengal'};
    }
    if (cleanPin.startsWith('600')) {
      return {'lat': 13.0827, 'lng': 80.2707, 'city': 'Chennai', 'state': 'Tamil Nadu'};
    }
    if (cleanPin.startsWith('800')) {
      return {'lat': 25.5941, 'lng': 85.1376, 'city': 'Patna', 'state': 'Bihar'};
    }
    if (cleanPin.startsWith('835')) {
      return {'lat': 23.4000, 'lng': 85.1500, 'city': 'Ranchi Rural', 'state': 'Jharkhand'};
    }
    if (cleanPin.startsWith('831')) {
      return {'lat': 22.8046, 'lng': 86.2029, 'city': 'Jamshedpur', 'state': 'Jharkhand'};
    }
    if (cleanPin.startsWith('826')) {
      return {'lat': 23.7957, 'lng': 86.4304, 'city': 'Dhanbad', 'state': 'Jharkhand'};
    }

    switch (cleanPin[0]) {
      case '1': return {'lat': 28.6139, 'lng': 77.2090, 'city': 'North Zone', 'state': 'India'};
      case '2': return {'lat': 26.8467, 'lng': 80.9462, 'city': 'Central Zone', 'state': 'India'};
      case '3': return {'lat': 26.9124, 'lng': 75.7873, 'city': 'West Zone', 'state': 'India'};
      case '4': return {'lat': 19.0760, 'lng': 72.8777, 'city': 'Maharashtra Zone', 'state': 'India'};
      case '5': return {'lat': 15.0000, 'lng': 78.0000, 'city': 'South Central Zone', 'state': 'India'};
      case '6': return {'lat': 11.0000, 'lng': 78.0000, 'city': 'South Zone', 'state': 'India'};
      case '7': return {'lat': 22.5726, 'lng': 88.3639, 'city': 'East Zone', 'state': 'India'};
      case '8': return {'lat': 24.0000, 'lng': 85.0000, 'city': 'Jharkhand/Bihar', 'state': 'India'};
      default: return {'lat': 20.5937, 'lng': 78.9629, 'city': 'India', 'state': 'India'};
    }
  }

  /// Geocodes via authoritative backend `/location/geocode` first (full street + city + pincode),
  /// only falling back offline with explicit `isApproximate: true` metadata.
  Future<Map<String, dynamic>?> geocodeAddress({
    required String pincode,
    String? address,
    String? city,
  }) async {
    final cleanPin = pincode.replaceAll(RegExp(r'\D'), '').trim();
    final cleanAddress = (address ?? '').trim();
    final cleanCity = (city ?? '').trim();
    if (cleanPin.length != 6 && cleanAddress.isEmpty) return null;

    // 1. Authoritative Backend Geocoding API (uses Google Geocoding + full street resolution)
    try {
      final res = await _api.get(
        ApiEndpoints.geocode,
        queryParameters: {
          if (cleanPin.isNotEmpty) 'pincode': cleanPin,
          if (cleanAddress.isNotEmpty) 'address': cleanAddress,
          if (cleanCity.isNotEmpty) 'city': cleanCity,
        },
      );
      if (res.data != null && res.data['success'] == true && res.data['latitude'] != null && res.data['longitude'] != null) {
        return {
          'latitude': (res.data['latitude'] as num).toDouble(),
          'longitude': (res.data['longitude'] as num).toDouble(),
          'city': (res.data['city'] ?? cleanCity).toString(),
          'state': (res.data['state'] ?? 'Jharkhand').toString(),
          'pincode': (res.data['pincode'] ?? cleanPin).toString(),
          'precision': res.data['precision']?.toString() ?? (res.data['isApproximate'] == true ? 'approximate' : 'exact'),
          'isApproximate': res.data['isApproximate'] == true,
        };
      }
    } catch (_) {}

    if (cleanPin.length != 6) return null;

    // 2. Direct Instant In-App Pincode Cache Fallback (strictly marked approximate)
    if (_pincodeCoordinates.containsKey(cleanPin)) {
      final hit = _pincodeCoordinates[cleanPin]!;
      return {
        'latitude': hit['lat'] as double,
        'longitude': hit['lng'] as double,
        'city': hit['city'] as String,
        'state': hit['state'] as String,
        'pincode': cleanPin,
        'precision': 'pincode_cache',
        'isApproximate': true,
      };
    }

    // 3. Indian Postal Region Fallback (strictly marked approximate)
    final fallback = _fallbackIndianPincodeCoordinates(cleanPin);
    return {
      'latitude': fallback['lat'] as double,
      'longitude': fallback['lng'] as double,
      'city': fallback['city'] as String,
      'state': fallback['state'] as String,
      'pincode': cleanPin,
      'precision': 'pincode_cache',
      'isApproximate': true,
    };
  }

  /// Automatically resolves coordinates for the selected address in the background if missing
  Future<bool> autoResolveSelectedAddressCoordinates() async {
    final addr = _selectedAddress;
    if (addr == null) return false;
    if (addr.latitude != null && addr.longitude != null && !addr.isApproximate) return true;

    final cleanPin = addr.pincode.replaceAll(RegExp(r'\D'), '').trim();
    if (cleanPin.length != 6 && addr.line1.trim().isEmpty) return false;

    return await verifyAndSaveAddressCoordinates(addressId: addr.id, pincode: cleanPin);
  }

  /// Asks the backend to authoritatively re-geocode the saved address & store verified coordinates
  Future<bool> verifyAndSaveAddressCoordinates({
    required String addressId,
    required String pincode,
  }) async {
    final cleanPin = pincode.replaceAll(RegExp(r'\D'), '').trim();
    if (cleanPin.length != 6) return false;

    final targetIdx = _savedAddresses.indexWhere((a) => a.id == addressId);
    final currentAddr = targetIdx != -1 ? _savedAddresses[targetIdx] : _selectedAddress;
    if (currentAddr == null) return false;

    try {
      // Do NOT send client-side pincode-cache coordinates; let the backend geocode street + city + pincode authoritatively
      final payload = {
        'line1': currentAddr.line1,
        'line2': currentAddr.line2,
        'city': currentAddr.city,
        'pincode': cleanPin,
      };
      final res = await _api.put('${ApiEndpoints.addresses}/$addressId', data: payload);
      if (res.data != null && res.data['addresses'] is List) {
        final serverList = (res.data['addresses'] as List)
            .map((a) => AddressModel.fromJson(a as Map<String, dynamic>))
            .toList();
        if (serverList.isNotEmpty) {
          _savedAddresses = serverList;
          final refreshed = serverList.firstWhere(
            (a) => a.id == addressId,
            orElse: () => _selectedAddress ?? serverList.first,
          );
          if (_selectedAddress?.id == addressId || _selectedAddress?.id == currentAddr.id) {
            _selectedAddress = refreshed;
            await _persistSelectedAddress(refreshed);
          }
          notifyListeners();
          return refreshed.latitude != null && refreshed.longitude != null && !refreshed.isApproximate;
        }
      }
    } catch (_) {}

    return false;
  }

  Future<bool> addAddress({
    required String tag,
    required String line1,
    String? line2,
    String city = 'Ranchi',
    required String pincode,
    String? landmark,
    bool isDefault = false,
    double? latitude,
    double? longitude,
  }) async {
    final cleanPin = pincode.replaceAll(RegExp(r'\D'), '').trim();
    // Only send explicit GPS/map-pin coords when supplied; otherwise let backend geocode the full street address authoritatively
    final double? explicitLat = (latitude != null && latitude != 0) ? latitude : null;
    final double? explicitLng = (longitude != null && longitude != 0) ? longitude : null;
    final String resolvedCity = city.trim().isNotEmpty ? city.trim() : 'Ranchi';

    final newAddress = AddressModel(
      id: 'addr-${DateTime.now().millisecondsSinceEpoch}',
      tag: tag,
      line1: line1,
      line2: line2,
      city: resolvedCity,
      pincode: cleanPin,
      landmark: landmark,
      latitude: explicitLat,
      longitude: explicitLng,
      isDefault: isDefault || _savedAddresses.isEmpty,
    );

    _savedAddresses.insert(0, newAddress);
    _selectedAddress = newAddress;
    _isGpsDetected = false;
    _persistSelectedAddress(newAddress);
    notifyListeners();

    try {
      final payload = {
        'tag': tag,
        'line1': line1,
        'line2': line2,
        'city': resolvedCity,
        'pincode': cleanPin,
        'landmark': landmark,
        'isDefault': newAddress.isDefault,
        if (explicitLat != null) 'latitude': explicitLat,
        if (explicitLng != null) 'longitude': explicitLng,
      };

      final res = await _api.post(ApiEndpoints.addresses, data: payload);
      if (res.data != null && res.data['success'] == true) {
        if (res.data['addresses'] is List) {
          final serverList = (res.data['addresses'] as List)
              .map((a) => AddressModel.fromJson(a as Map<String, dynamic>))
              .toList();
          if (serverList.isNotEmpty) {
            _savedAddresses = serverList;
            final newest = res.data['address'] != null
                ? AddressModel.fromJson(Map<String, dynamic>.from(res.data['address'] as Map))
                : serverList.last;
            _selectedAddress = newest;
            _isGpsDetected = false;
            await _persistSelectedAddress(newest);
            notifyListeners();
          }
        } else if (res.data['address'] != null) {
          final enriched = AddressModel.fromJson(Map<String, dynamic>.from(res.data['address'] as Map));
          _selectedAddress = enriched;
          _savedAddresses[0] = enriched;
          await _persistSelectedAddress(enriched);
          notifyListeners();
        }
      }
      return true;
    } catch (e) {
      debugPrint('Failed to sync address to backend: $e');
      return true;
    }
  }

  Future<bool> editAddress({
    required String id,
    required String tag,
    required String line1,
    String? line2,
    String city = 'Ranchi',
    required String pincode,
    String? landmark,
    bool isDefault = false,
    double? latitude,
    double? longitude,
  }) async {
    final cleanPin = pincode.replaceAll(RegExp(r'\D'), '').trim();
    // Only send explicit GPS/map-pin coords when supplied; otherwise backend invalidates old coords & re-geocodes
    final double? explicitLat = (latitude != null && latitude != 0) ? latitude : null;
    final double? explicitLng = (longitude != null && longitude != 0) ? longitude : null;
    final String resolvedCity = city.trim().isNotEmpty ? city.trim() : 'Ranchi';

    final updatedAddress = AddressModel(
      id: id,
      tag: tag,
      line1: line1,
      line2: line2,
      city: resolvedCity,
      pincode: cleanPin,
      landmark: landmark,
      latitude: explicitLat,
      longitude: explicitLng,
      isDefault: isDefault,
    );

    final idx = _savedAddresses.indexWhere((a) => a.id == id);
    if (idx != -1) {
      _savedAddresses[idx] = updatedAddress;
    }
    if (_selectedAddress?.id == id) {
      _selectedAddress = updatedAddress;
      await _persistSelectedAddress(updatedAddress);
    }
    notifyListeners();

    try {
      final payload = {
        'tag': tag,
        'line1': line1,
        'line2': line2,
        'city': resolvedCity,
        'pincode': cleanPin,
        'landmark': landmark,
        'isDefault': isDefault,
        if (explicitLat != null) 'latitude': explicitLat,
        if (explicitLng != null) 'longitude': explicitLng,
      };

      final res = await _api.put('${ApiEndpoints.addresses}/$id', data: payload);
      if (res.data != null && res.data['addresses'] is List) {
        final serverList = (res.data['addresses'] as List)
            .map((a) => AddressModel.fromJson(a as Map<String, dynamic>))
            .toList();
        if (serverList.isNotEmpty) {
          _savedAddresses = serverList;
          final current = serverList.firstWhere(
            (a) => a.id == id,
            orElse: () => _selectedAddress ?? serverList.first,
          );
          if (_selectedAddress?.id == id) {
            _selectedAddress = current;
            await _persistSelectedAddress(current);
          }
          notifyListeners();
        }
      }
      return true;
    } catch (e) {
      debugPrint('Failed to update address in backend: $e');
      return true;
    }
  }

  Future<bool> deleteAddress(String id) async {
    _savedAddresses.removeWhere((a) => a.id == id);
    if (_selectedAddress?.id == id) {
      if (_savedAddresses.isNotEmpty) {
        final fallback = _savedAddresses.firstWhere((a) => a.isDefault, orElse: () => _savedAddresses.first);
        _selectedAddress = fallback;
        await _persistSelectedAddress(fallback);
      } else {
        _selectedAddress = null;
        await _clearPersistedSelectedAddress();
      }
    }
    notifyListeners();

    try {
      final res = await _api.delete('${ApiEndpoints.addresses}/$id');
      if (res.data != null && res.data['addresses'] is List) {
        final serverList = (res.data['addresses'] as List)
            .map((a) => AddressModel.fromJson(a as Map<String, dynamic>))
            .toList();
        _savedAddresses = serverList;
        if (_selectedAddress != null && !_savedAddresses.any((a) => a.id == _selectedAddress!.id)) {
          if (_savedAddresses.isNotEmpty) {
            final fallback = _savedAddresses.firstWhere((a) => a.isDefault, orElse: () => _savedAddresses.first);
            _selectedAddress = fallback;
            await _persistSelectedAddress(fallback);
          } else {
            _selectedAddress = null;
            await _clearPersistedSelectedAddress();
          }
        }
        notifyListeners();
      }
      return true;
    } catch (e) {
      debugPrint('Failed to delete address on backend: $e');
      return true;
    }
  }
}
