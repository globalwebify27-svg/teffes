import 'dart:async';
import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../core/constants/api_endpoints.dart';
import '../core/network/api_client.dart';

class RiderLocationProvider with ChangeNotifier {
  final ApiClient _api = ApiClient();

  bool _hasLocationPermission = false;
  bool _isServiceEnabled = false;
  String? _blockReason;
  double? _currentLat;
  double? _currentLng;
  final String _currentAddress = 'Fetching live GPS...';
  Timer? _telemetryTimer;
  String? _activeBroadcastOrderId;
  bool _telemetryActive = false;

  bool get hasLocationPermission => _hasLocationPermission;
  bool get isPermissionGranted => _hasLocationPermission;
  bool get isServiceEnabled => _isServiceEnabled;
  String? get blockReason => _blockReason;
  bool get hasRealFix => _currentLat != null && _currentLng != null && _currentLat != 0.0 && _currentLng != 0.0;
  double get currentLat => _currentLat ?? 0.0;
  double get currentLng => _currentLng ?? 0.0;
  double get latitude => _currentLat ?? 0.0;
  double get longitude => _currentLng ?? 0.0;
  String get currentAddress => _currentAddress;
  bool get isBroadcasting => _telemetryTimer != null && _telemetryTimer!.isActive;

  RiderLocationProvider() {
    verifyLiveLocationAccess();
  }

  Future<void> init() async {
    await verifyLiveLocationAccess();
    if (_hasLocationPermission) {
      await fetchCurrentPosition();
    }
  }

  /// Strict live verification: requires BOTH OS location permission AND device GPS service ON.
  /// Never trusts cached SharedPreferences if OS permission or GPS service was turned off.
  Future<bool> verifyLiveLocationAccess({bool notify = true}) async {
    try {
      final serviceEnabled = await Geolocator.isLocationServiceEnabled();
      final status = await Geolocator.checkPermission();
      final permOk = status == LocationPermission.always || status == LocationPermission.whileInUse;

      _isServiceEnabled = serviceEnabled;
      final allowed = serviceEnabled && permOk;

      if (!allowed) {
        _hasLocationPermission = false;
        if (!serviceEnabled) {
          _blockReason = 'Phone GPS / Location Service is turned OFF. Please enable GPS to continue.';
        } else if (status == LocationPermission.deniedForever) {
          _blockReason = 'Location permission is permanently denied. Enable Location in App Settings.';
        } else {
          _blockReason = 'Live Location permission is mandatory after login to use the Rider App.';
        }
        stopTelemetryBroadcast();
      } else {
        _hasLocationPermission = true;
        _blockReason = null;
      }

      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool('location_granted', _hasLocationPermission);
    } catch (e) {
      debugPrint('[Rider GPS] verifyLiveLocationAccess error: $e');
      _hasLocationPermission = false;
      _blockReason = 'Unable to verify GPS status. Please enable Location & GPS.';
      stopTelemetryBroadcast();
    }
    if (notify) notifyListeners();
    return _hasLocationPermission;
  }

  Future<void> grantPermission() async {
    await verifyLiveLocationAccess(notify: false);
    if (_hasLocationPermission) {
      await fetchCurrentPosition();
    }
    notifyListeners();
  }

  Future<bool> requestPermission() async {
    try {
      bool serviceEnabled = await Geolocator.isLocationServiceEnabled();
      if (!serviceEnabled) {
        debugPrint('[Rider GPS] Location services are disabled; opening location settings.');
        await Geolocator.openLocationSettings();
        await Future.delayed(const Duration(milliseconds: 500));
        serviceEnabled = await Geolocator.isLocationServiceEnabled();
        if (!serviceEnabled) {
          _isServiceEnabled = false;
          _hasLocationPermission = false;
          _blockReason = 'Phone GPS / Location Service is OFF. Turn on GPS and tap Allow again.';
          notifyListeners();
          return false;
        }
      }

      LocationPermission permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied) {
        permission = await Geolocator.requestPermission();
        if (permission == LocationPermission.denied) {
          _hasLocationPermission = false;
          _blockReason = 'Location permission denied. Live GPS is mandatory for riders.';
          notifyListeners();
          return false;
        }
      }

      if (permission == LocationPermission.deniedForever) {
        await Geolocator.openAppSettings();
        await Future.delayed(const Duration(milliseconds: 500));
        permission = await Geolocator.checkPermission();
        if (permission != LocationPermission.always && permission != LocationPermission.whileInUse) {
          _hasLocationPermission = false;
          _blockReason = 'Location permission denied permanently. Allow Location in Settings.';
          notifyListeners();
          return false;
        }
      }

      final granted = await verifyLiveLocationAccess();
      if (granted) {
        await fetchCurrentPosition();
      }
      return granted;
    } catch (e) {
      debugPrint('[Rider GPS] requestPermission error: $e');
      _hasLocationPermission = false;
      _blockReason = 'Could not enable GPS location. Please enable Location manually.';
      notifyListeners();
      return false;
    }
  }

  Future<Position?> fetchCurrentPosition() async {
    try {
      final serviceEnabled = await Geolocator.isLocationServiceEnabled();
      final status = await Geolocator.checkPermission();
      if (!serviceEnabled ||
          (status != LocationPermission.always && status != LocationPermission.whileInUse)) {
        await verifyLiveLocationAccess();
        return null;
      }

      final pos = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(
          accuracy: LocationAccuracy.high,
          timeLimit: Duration(seconds: 5),
        ),
      );
      _currentLat = pos.latitude;
      _currentLng = pos.longitude;
      notifyListeners();
      return pos;
    } catch (e) {
      try {
        final last = await Geolocator.getLastKnownPosition();
        if (last != null) {
          _currentLat = last.latitude;
          _currentLng = last.longitude;
          notifyListeners();
          return last;
        }
      } catch (_) {}
    }
    return null;
  }

  void startTelemetryBroadcast(String? activeOrderId, {bool dutyOnline = true}) {
    if (!dutyOnline || !_hasLocationPermission) {
      stopTelemetryBroadcast();
      return;
    }

    final normalizedOrderId = (activeOrderId != null && activeOrderId.isNotEmpty) ? activeOrderId : null;
    if (_telemetryActive && _activeBroadcastOrderId == normalizedOrderId && _telemetryTimer != null && _telemetryTimer!.isActive) {
      return;
    }

    _telemetryActive = true;
    _activeBroadcastOrderId = normalizedOrderId;
    _telemetryTimer?.cancel();

    // Initial broadcast immediately
    _broadcastCurrentLocation(normalizedOrderId);

    // Periodic broadcast every 10 seconds while rider is online
    _telemetryTimer = Timer.periodic(const Duration(seconds: 10), (_) {
      _broadcastCurrentLocation(_activeBroadcastOrderId);
    });
  }

  Future<void> _broadcastCurrentLocation(String? orderId) async {
    try {
      final liveOk = await verifyLiveLocationAccess();
      if (!liveOk) return;

      final pos = await fetchCurrentPosition();
      if (pos == null && !hasRealFix) {
        debugPrint('[Rider GPS Broadcast] Skipped broadcast: awaiting real GPS fix.');
        return;
      }

      final payload = <String, dynamic>{
        'lat': _currentLat!,
        'lng': _currentLng!,
        if (orderId != null && orderId.isNotEmpty) 'orderId': orderId,
      };
      await _api.post(ApiEndpoints.updateLocation, data: payload);
      debugPrint('[Rider GPS Broadcast] Lat: $_currentLat, Lng: $_currentLng -> Order #${orderId ?? "IDLE_ONLINE"}');
    } catch (e) {
      debugPrint('[Rider GPS Broadcast] Broadcast error: $e');
    }
  }

  void stopTelemetryBroadcast() {
    _telemetryActive = false;
    _activeBroadcastOrderId = null;
    _telemetryTimer?.cancel();
    _telemetryTimer = null;
    debugPrint('[Rider GPS Broadcast] Stopped broadcast stream.');
  }

  @override
  void dispose() {
    _telemetryTimer?.cancel();
    super.dispose();
  }
}
