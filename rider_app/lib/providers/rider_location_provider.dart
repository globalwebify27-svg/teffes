import 'dart:async';
import 'package:flutter/foundation.dart';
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
  double _currentSpeedKmh = 0.0;
  final String _currentAddress = 'Fetching live GPS...';
  Timer? _telemetryTimer;
  StreamSubscription<Position>? _positionSubscription;
  DateTime? _lastSentAt;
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
  double get currentSpeedKmh => _currentSpeedKmh;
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
          accuracy: LocationAccuracy.bestForNavigation,
          timeLimit: Duration(seconds: 12),
        ),
      );
      _currentLat = pos.latitude;
      _currentLng = pos.longitude;
      _currentSpeedKmh = (pos.speed.isFinite && pos.speed > 0.3) ? (pos.speed * 3.6) : 0.0;
      notifyListeners();
      return pos;
    } catch (e) {
      if (!hasRealFix) {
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
    }
    return null;
  }

  Future<void> _sendLocationPayload(double lat, double lng, String? orderId) async {
    if (lat == 0.0 || lng == 0.0) return;
    _lastSentAt = DateTime.now();
    final payload = <String, dynamic>{
      'lat': lat,
      'lng': lng,
      if (orderId != null && orderId.isNotEmpty) 'orderId': orderId,
    };
    await _api.post(ApiEndpoints.updateLocation, data: payload);
    debugPrint('[Rider GPS Broadcast] Lat: $lat, Lng: $lng -> Order #${orderId ?? "IDLE_ONLINE"}');
  }

  void startTelemetryBroadcast(String? activeOrderId, {bool dutyOnline = true}) {
    if (!dutyOnline || !_hasLocationPermission) {
      stopTelemetryBroadcast();
      return;
    }

    final normalizedOrderId = (activeOrderId != null && activeOrderId.isNotEmpty) ? activeOrderId : null;
    if (_telemetryActive &&
        _activeBroadcastOrderId == normalizedOrderId &&
        (_positionSubscription != null || (_telemetryTimer != null && _telemetryTimer!.isActive))) {
      return;
    }

    _telemetryActive = true;
    _activeBroadcastOrderId = normalizedOrderId;
    _telemetryTimer?.cancel();
    _positionSubscription?.cancel();

    // 1. Immediate initial fix & broadcast
    _broadcastCurrentLocation(normalizedOrderId);

    // 2. Continuous foreground-service GPS stream (survives Google Maps / screen lock)
    try {
      final LocationSettings streamSettings = defaultTargetPlatform == TargetPlatform.android
          ? AndroidSettings(
              accuracy: LocationAccuracy.bestForNavigation,
              distanceFilter: 10,
              intervalDuration: const Duration(seconds: 5),
              foregroundNotificationConfig: const ForegroundNotificationConfig(
                notificationTitle: "TeFFe's Rider Active",
                notificationText: 'Sharing live GPS location for active deliveries',
                enableWakeLock: true,
              ),
            )
          : const LocationSettings(
              accuracy: LocationAccuracy.bestForNavigation,
              distanceFilter: 10,
            );

      _positionSubscription = Geolocator.getPositionStream(locationSettings: streamSettings).listen(
        (Position pos) async {
          _currentLat = pos.latitude;
          _currentLng = pos.longitude;
          _currentSpeedKmh = (pos.speed.isFinite && pos.speed > 0.3) ? (pos.speed * 3.6) : 0.0;
          notifyListeners();

          final now = DateTime.now();
          if (_lastSentAt == null || now.difference(_lastSentAt!).inSeconds >= 4) {
            try {
              await _sendLocationPayload(pos.latitude, pos.longitude, _activeBroadcastOrderId);
            } catch (e) {
              debugPrint('[Rider GPS Stream] Send error: $e');
            }
          }
        },
        onError: (err) {
          debugPrint('[Rider GPS Stream] Stream error: $err');
        },
      );
    } catch (e) {
      debugPrint('[Rider GPS Stream] Could not start stream: $e');
    }

    // 3. Fallback heartbeat every 10 seconds when stationary so Last GPS stays fresh
    _telemetryTimer = Timer.periodic(const Duration(seconds: 10), (_) {
      final sinceLast = _lastSentAt == null ? 999 : DateTime.now().difference(_lastSentAt!).inSeconds;
      if (sinceLast >= 9) {
        _broadcastCurrentLocation(_activeBroadcastOrderId);
      }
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

      await _sendLocationPayload(_currentLat!, _currentLng!, orderId);
    } catch (e) {
      debugPrint('[Rider GPS Broadcast] Broadcast error: $e');
    }
  }

  void stopTelemetryBroadcast() {
    _telemetryActive = false;
    _activeBroadcastOrderId = null;
    _positionSubscription?.cancel();
    _positionSubscription = null;
    _telemetryTimer?.cancel();
    _telemetryTimer = null;
    debugPrint('[Rider GPS Broadcast] Stopped broadcast stream.');
  }

  @override
  void dispose() {
    _positionSubscription?.cancel();
    _telemetryTimer?.cancel();
    super.dispose();
  }
}
