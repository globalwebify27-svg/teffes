import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter_foreground_task/flutter_foreground_task.dart';
import 'package:geolocator/geolocator.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../core/constants/api_endpoints.dart';
import '../core/network/api_client.dart';
import '../core/services/rider_foreground_location_service.dart';

class RiderLocationProvider with ChangeNotifier {
  final ApiClient _api = ApiClient();

  bool _hasLocationPermission = false;
  bool _hasBackgroundPermission = false;
  bool _isIgnoringBatteryOpt = true;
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
  bool get hasBackgroundPermission => _hasBackgroundPermission;
  bool get isIgnoringBatteryOpt => _isIgnoringBatteryOpt;
  bool get isServiceEnabled => _isServiceEnabled;
  String? get blockReason => _blockReason;
  bool get hasRealFix => _currentLat != null && _currentLng != null && _currentLat != 0.0 && _currentLng != 0.0;
  double get currentLat => _currentLat ?? 0.0;
  double get currentLng => _currentLng ?? 0.0;
  double get latitude => _currentLat ?? 0.0;
  double get longitude => _currentLng ?? 0.0;
  double get currentSpeedKmh => _currentSpeedKmh;
  String get currentAddress => _currentAddress;
  bool get isBroadcasting => _telemetryActive;

  RiderLocationProvider() {
    if (!kIsWeb && defaultTargetPlatform == TargetPlatform.android) {
      try {
        FlutterForegroundTask.addTaskDataCallback(_handleBackgroundTaskData);
      } catch (_) {}
    }
    verifyLiveLocationAccess();
  }

  void _handleBackgroundTaskData(Object data) {
    if (data is Map) {
      final lat = (data['lat'] as num?)?.toDouble();
      final lng = (data['lng'] as num?)?.toDouble();
      final speed = (data['speedKmh'] as num?)?.toDouble();
      if (lat != null && lng != null && lat != 0.0 && lng != 0.0) {
        _currentLat = lat;
        _currentLng = lng;
        if (speed != null && speed.isFinite) {
          _currentSpeedKmh = speed;
        }
        _lastSentAt = DateTime.now();
        notifyListeners();
      }
    }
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
      _hasBackgroundPermission = status == LocationPermission.always;
      _isIgnoringBatteryOpt = await RiderForegroundLocationService.isIgnoringBatteryOptimizations();
      final allowed = serviceEnabled && permOk;

      if (!allowed) {
        _hasLocationPermission = false;
        _hasBackgroundPermission = false;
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
        await RiderForegroundLocationService.requestBackgroundPermissions();
        await verifyLiveLocationAccess(notify: false);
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

  Future<void> fixBackgroundTrackingPermissions() async {
    await RiderForegroundLocationService.requestBackgroundPermissions();
    final perm = await Geolocator.checkPermission();
    if (perm != LocationPermission.always) {
      await Geolocator.openAppSettings();
    }
    await verifyLiveLocationAccess();
  }

  LocationSettings _buildUiLocationSettings({
    bool forceLocationManager = false,
    Duration? timeLimit,
  }) {
    if (!kIsWeb && defaultTargetPlatform == TargetPlatform.android) {
      return AndroidSettings(
        accuracy: LocationAccuracy.bestForNavigation,
        distanceFilter: 8,
        intervalDuration: const Duration(seconds: 5),
        forceLocationManager: forceLocationManager,
        timeLimit: timeLimit,
      );
    }
    return LocationSettings(
      accuracy: LocationAccuracy.bestForNavigation,
      distanceFilter: 8,
      timeLimit: timeLimit,
    );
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

      Position pos;
      try {
        pos = await Geolocator.getCurrentPosition(
          locationSettings: _buildUiLocationSettings(
            forceLocationManager: false,
            timeLimit: const Duration(seconds: 10),
          ),
        );
      } catch (_) {
        pos = await Geolocator.getCurrentPosition(
          locationSettings: _buildUiLocationSettings(
            forceLocationManager: true,
            timeLimit: const Duration(seconds: 10),
          ),
        );
      }
      _currentLat = pos.latitude;
      _currentLng = pos.longitude;
      _currentSpeedKmh = (pos.speed.isFinite && pos.speed > 0.3) ? (pos.speed * 3.6) : 0.0;
      notifyListeners();
      return pos;
    } catch (e) {
      if (!hasRealFix) {
        try {
          final last = await Geolocator.getLastKnownPosition();
          if (last != null && RiderGpsQueueHelper.isTimestampFresh(last.timestamp)) {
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
    final now = DateTime.now();
    final payload = <String, dynamic>{
      'lat': lat,
      'lng': lng,
      'recordedAt': now.toUtc().toIso8601String(),
      if (orderId != null && orderId.isNotEmpty) 'orderId': orderId,
    };

    try {
      await _api.post(ApiEndpoints.updateLocation, data: payload);
      _lastSentAt = now;
      debugPrint('[Rider GPS Broadcast] Lat: $lat, Lng: $lng -> Order #${orderId ?? "IDLE_ONLINE"}');
    } catch (e) {
      // If native foreground service is not running (e.g. non-Android or startup window),
      // persist to the shared offline queue so the next flush uploads in order.
      var fgRunning = false;
      if (!kIsWeb && defaultTargetPlatform == TargetPlatform.android) {
        try {
          fgRunning = await FlutterForegroundTask.isRunningService;
        } catch (_) {}
      }
      if (!fgRunning) {
        final prefs = await SharedPreferences.getInstance();
        await RiderGpsQueueHelper.enqueue(prefs, payload);
      }
      rethrow;
    }
  }

  void startTelemetryBroadcast(String? activeOrderId, {bool dutyOnline = true}) {
    if (!dutyOnline || !_hasLocationPermission) {
      stopTelemetryBroadcast();
      return;
    }

    final normalizedOrderId = (activeOrderId != null && activeOrderId.trim().isNotEmpty) ? activeOrderId.trim() : null;
    final orderChanged = _activeBroadcastOrderId != normalizedOrderId;
    _activeBroadcastOrderId = normalizedOrderId;
    if (orderChanged) {
      _lastSentAt = null;
    }

    // Always keep native Android ForegroundService synchronized (runs in isolated background service even when screen is off)
    RiderForegroundLocationService.syncService(
      activeOrderId: normalizedOrderId,
      dutyOnline: dutyOnline,
    );

    if (_telemetryActive &&
        !orderChanged &&
        _positionSubscription != null &&
        _telemetryTimer != null &&
        _telemetryTimer!.isActive) {
      return;
    }

    _telemetryActive = true;
    _telemetryTimer?.cancel();
    _positionSubscription?.cancel();

    // 1. Immediate initial fix & broadcast
    _broadcastCurrentLocation(normalizedOrderId);

    // 2. UI-isolate foreground stream for live speed/distance HUD while screen is active
    try {
      _positionSubscription = Geolocator.getPositionStream(
        locationSettings: _buildUiLocationSettings(forceLocationManager: false),
      ).listen(
        (Position pos) async {
          _currentLat = pos.latitude;
          _currentLng = pos.longitude;
          _currentSpeedKmh = (pos.speed.isFinite && pos.speed > 0.3) ? (pos.speed * 3.6) : 0.0;
          notifyListeners();

          final now = DateTime.now();
          if (_lastSentAt == null || now.difference(_lastSentAt!).inSeconds >= 5) {
            try {
              await _sendLocationPayload(pos.latitude, pos.longitude, _activeBroadcastOrderId);
            } catch (e) {
              debugPrint('[Rider GPS Stream] Send error: $e');
            }
          }
        },
        onError: (err) {
          debugPrint('[Rider GPS Stream] Stream error: $err');
          _positionSubscription = null;
        },
        onDone: () {
          _positionSubscription = null;
        },
      );
    } catch (e) {
      debugPrint('[Rider GPS Stream] Could not start stream: $e');
      _positionSubscription = null;
    }

    // 3. UI fallback heartbeat every 10s when app is open and stationary (screen-off pings are handled by RiderForegroundLocationService)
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
    RiderForegroundLocationService.stop();
    debugPrint('[Rider GPS Broadcast] Stopped broadcast stream.');
  }

  @override
  void dispose() {
    if (!kIsWeb && defaultTargetPlatform == TargetPlatform.android) {
      try {
        FlutterForegroundTask.removeTaskDataCallback(_handleBackgroundTaskData);
      } catch (_) {}
    }
    _positionSubscription?.cancel();
    _telemetryTimer?.cancel();
    super.dispose();
  }
}
