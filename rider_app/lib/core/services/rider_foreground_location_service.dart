import 'dart:async';
import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_foreground_task/flutter_foreground_task.dart';
import 'package:geolocator/geolocator.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../constants/api_endpoints.dart';

const String _kActiveBroadcastOrderKey = 'active_broadcast_order_id';
const String _kRiderTokenKey = 'rider_token';
const int _kForegroundServiceId = 4041;

@pragma('vm:entry-point')
void riderLocationTaskCallback() {
  FlutterForegroundTask.setTaskHandler(RiderLocationTaskHandler());
}

/// Background Isolate TaskHandler running inside native Android ForegroundService (location).
/// Continues capturing GPS and posting to `/api/rider/location` even when the screen turns off
/// or the rider switches to Google Maps Navigation.
class RiderLocationTaskHandler extends TaskHandler {
  late final Dio _dio;
  String? _activeOrderId;
  DateTime? _lastSentAt;
  StreamSubscription<Position>? _bgPositionSub;
  bool _isPosting = false;

  @override
  Future<void> onStart(DateTime timestamp, TaskStarter starter) async {
    _dio = Dio(
      BaseOptions(
        baseUrl: ApiEndpoints.baseUrl,
        connectTimeout: const Duration(seconds: 12),
        receiveTimeout: const Duration(seconds: 12),
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
      ),
    );

    final prefs = await SharedPreferences.getInstance();
    final savedOrderId = prefs.getString(_kActiveBroadcastOrderKey);
    _activeOrderId =
        (savedOrderId != null && savedOrderId.trim().isNotEmpty) ? savedOrderId.trim() : null;

    try {
      _bgPositionSub = Geolocator.getPositionStream(
        locationSettings: const LocationSettings(
          accuracy: LocationAccuracy.bestForNavigation,
          distanceFilter: 8,
        ),
      ).listen(
        (Position pos) {
          _postPositionIfDue(pos, minSecondsBetweenPosts: 4);
        },
        onError: (Object err) {
          debugPrint('[Rider FG Task] Position stream warning: $err');
        },
      );
    } catch (e) {
      debugPrint('[Rider FG Task] Could not start isolate position stream: $e');
    }

    await _captureAndPostCurrent(minSecondsBetweenPosts: 0);
  }

  @override
  void onRepeatEvent(DateTime timestamp) {
    final sinceLast =
        _lastSentAt == null ? 999 : DateTime.now().difference(_lastSentAt!).inSeconds;
    if (sinceLast >= 5) {
      _captureAndPostCurrent(minSecondsBetweenPosts: 5);
    }
  }

  @override
  void onReceiveData(Object data) {
    if (data is Map) {
      final rawId = data['activeOrderId']?.toString().trim();
      final nextOrderId = (rawId != null && rawId.isNotEmpty) ? rawId : null;
      final changed = nextOrderId != _activeOrderId;
      _activeOrderId = nextOrderId;
      SharedPreferences.getInstance().then((prefs) {
        if (nextOrderId != null) {
          prefs.setString(_kActiveBroadcastOrderKey, nextOrderId);
        } else {
          prefs.remove(_kActiveBroadcastOrderKey);
        }
      });
      if (changed) {
        _captureAndPostCurrent(minSecondsBetweenPosts: 0);
      }
    }
  }

  @override
  Future<void> onDestroy(DateTime timestamp, bool isTimeout) async {
    await _bgPositionSub?.cancel();
    _bgPositionSub = null;
  }

  Future<void> _captureAndPostCurrent({required int minSecondsBetweenPosts}) async {
    try {
      final enabled = await Geolocator.isLocationServiceEnabled();
      if (!enabled) return;

      final perm = await Geolocator.checkPermission();
      if (perm != LocationPermission.always && perm != LocationPermission.whileInUse) {
        return;
      }

      Position? pos;
      try {
        pos = await Geolocator.getCurrentPosition(
          locationSettings: const LocationSettings(
            accuracy: LocationAccuracy.bestForNavigation,
            timeLimit: Duration(seconds: 7),
          ),
        );
      } catch (_) {
        pos = await Geolocator.getLastKnownPosition();
      }

      if (pos != null) {
        await _postPositionIfDue(pos, minSecondsBetweenPosts: minSecondsBetweenPosts);
      }
    } catch (e) {
      debugPrint('[Rider FG Task] Capture error: $e');
    }
  }

  Future<void> _postPositionIfDue(
    Position pos, {
    required int minSecondsBetweenPosts,
  }) async {
    if (_isPosting || pos.latitude == 0.0 || pos.longitude == 0.0) return;

    final now = DateTime.now();
    if (_lastSentAt != null &&
        now.difference(_lastSentAt!).inSeconds < minSecondsBetweenPosts) {
      return;
    }

    _isPosting = true;
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.reload();
      final token = prefs.getString(_kRiderTokenKey);
      if (token == null || token.isEmpty) return;

      final savedOrder = prefs.getString(_kActiveBroadcastOrderKey);
      final orderId = _activeOrderId ??
          ((savedOrder != null && savedOrder.trim().isNotEmpty) ? savedOrder.trim() : null);
      final body = <String, dynamic>{
        'lat': pos.latitude,
        'lng': pos.longitude,
        if (orderId != null && orderId.isNotEmpty) 'orderId': orderId,
      };

      try {
        await _dio.post(
          ApiEndpoints.updateLocation,
          data: body,
          options: Options(headers: {'Authorization': 'Bearer $token'}),
        );
      } on DioException catch (e) {
        if (e.response?.statusCode == 401) {
          final refreshed = await _tryRefreshBackgroundToken(prefs);
          if (refreshed == null || refreshed.isEmpty) rethrow;
          await _dio.post(
            ApiEndpoints.updateLocation,
            data: body,
            options: Options(headers: {'Authorization': 'Bearer $refreshed'}),
          );
        } else {
          rethrow;
        }
      }

      _lastSentAt = now;
      final speedKmh = (pos.speed.isFinite && pos.speed > 0.3) ? (pos.speed * 3.6) : 0.0;
      FlutterForegroundTask.sendDataToMain({
        'lat': pos.latitude,
        'lng': pos.longitude,
        'speedKmh': speedKmh,
        'sentAt': now.toIso8601String(),
        if (orderId != null) 'orderId': orderId,
      });
    } catch (e) {
      debugPrint('[Rider FG Task] Broadcast error: $e');
    } finally {
      _isPosting = false;
    }
  }

  Future<String?> _tryRefreshBackgroundToken(SharedPreferences prefs) async {
    try {
      await prefs.reload();
      final refreshToken = prefs.getString('rider_refresh_token');
      if (refreshToken == null || refreshToken.isEmpty) return null;

      final res = await _dio.post(
        ApiEndpoints.refreshToken,
        data: {'refreshToken': refreshToken},
      );
      if (res.data is Map && res.data['success'] == true) {
        final nextAccess = res.data['accessToken']?.toString();
        final nextRefresh = res.data['refreshToken']?.toString();
        if (nextAccess != null && nextAccess.isNotEmpty) {
          await prefs.setString(_kRiderTokenKey, nextAccess);
        }
        if (nextRefresh != null && nextRefresh.isNotEmpty) {
          await prefs.setString('rider_refresh_token', nextRefresh);
        }
        return nextAccess;
      }
    } catch (e) {
      debugPrint('[Rider FG Task] Token refresh warning: $e');
    }
    return null;
  }
}

class RiderForegroundLocationService {
  static bool get _isSupportedAndroid =>
      !kIsWeb && defaultTargetPlatform == TargetPlatform.android;

  static void init() {
    if (!_isSupportedAndroid) return;
    try {
      FlutterForegroundTask.initCommunicationPort();
      FlutterForegroundTask.init(
        androidNotificationOptions: AndroidNotificationOptions(
          channelId: 'teffes_rider_live_gps',
          channelName: 'Live Delivery GPS Tracking',
          channelDescription:
              'Keeps rider GPS active for order tracking even when the screen is locked.',
          channelImportance: NotificationChannelImportance.LOW,
          priority: NotificationPriority.LOW,
          onlyAlertOnce: true,
        ),
        iosNotificationOptions: const IOSNotificationOptions(
          showNotification: false,
          playSound: false,
        ),
        foregroundTaskOptions: ForegroundTaskOptions(
          eventAction: ForegroundTaskEventAction.repeat(6000),
          autoRunOnBoot: false,
          autoRunOnMyPackageReplaced: true,
          allowWakeLock: true,
          allowWifiLock: true,
        ),
      );
    } catch (e) {
      debugPrint('[Rider FG Service] init skipped: $e');
    }
  }

  static Future<bool> isIgnoringBatteryOptimizations() async {
    if (!_isSupportedAndroid) return true;
    try {
      return await FlutterForegroundTask.isIgnoringBatteryOptimizations;
    } catch (_) {
      return true;
    }
  }

  static Future<void> requestBackgroundPermissions() async {
    if (!_isSupportedAndroid) return;
    try {
      final notifPerm = await FlutterForegroundTask.checkNotificationPermission();
      if (notifPerm != NotificationPermission.granted) {
        await FlutterForegroundTask.requestNotificationPermission();
      }
      if (!await FlutterForegroundTask.isIgnoringBatteryOptimizations) {
        await FlutterForegroundTask.requestIgnoreBatteryOptimization();
      }
    } catch (e) {
      debugPrint('[Rider FG Service] Permission request warning: $e');
    }
  }

  static Future<void> syncService({
    required String? activeOrderId,
    required bool dutyOnline,
  }) async {
    final normalizedOrderId =
        (activeOrderId != null && activeOrderId.trim().isNotEmpty)
            ? activeOrderId.trim()
            : null;
    try {
      final prefs = await SharedPreferences.getInstance();
      if (normalizedOrderId != null) {
        await prefs.setString(_kActiveBroadcastOrderKey, normalizedOrderId);
      } else {
        await prefs.remove(_kActiveBroadcastOrderKey);
      }
    } catch (_) {}

    if (!_isSupportedAndroid) return;

    if (!dutyOnline) {
      await stop();
      return;
    }

    final notifText = normalizedOrderId != null
        ? 'Sharing live GPS for Order #$normalizedOrderId'
        : 'Online • Sharing live GPS for nearby dispatch';

    try {
      if (await FlutterForegroundTask.isRunningService) {
        FlutterForegroundTask.sendDataToTask({'activeOrderId': normalizedOrderId ?? ''});
        await FlutterForegroundTask.updateService(
          notificationTitle: "TeFFe's Rider Live GPS",
          notificationText: notifText,
        );
      } else {
        await FlutterForegroundTask.startService(
          serviceId: _kForegroundServiceId,
          serviceTypes: const [ForegroundServiceTypes.location],
          notificationTitle: "TeFFe's Rider Live GPS",
          notificationText: notifText,
          notificationInitialRoute: '/',
          callback: riderLocationTaskCallback,
        );
      }
    } catch (e) {
      debugPrint('[Rider FG Service] syncService error: $e');
    }
  }

  static Future<void> stop() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.remove(_kActiveBroadcastOrderKey);
    } catch (_) {}

    if (!_isSupportedAndroid) return;
    try {
      if (await FlutterForegroundTask.isRunningService) {
        await FlutterForegroundTask.stopService();
      }
    } catch (e) {
      debugPrint('[Rider FG Service] stop error: $e');
    }
  }
}
