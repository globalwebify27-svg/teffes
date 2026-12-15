import 'dart:async';
import 'dart:convert';
import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_foreground_task/flutter_foreground_task.dart';
import 'package:geolocator/geolocator.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../constants/api_endpoints.dart';

const String _kActiveBroadcastOrderKey = 'active_broadcast_order_id';
const String _kRiderTokenKey = 'rider_token';
const String _kOfflineGpsQueueKey = 'offline_gps_queue';
const int _kForegroundServiceId = 4041;
const int _kMaxOfflineQueueSize = 50;
const int _kMaxLastKnownAgeSeconds = 45;

/// Pure helper functions for offline GPS queuing and freshness validation.
class RiderGpsQueueHelper {
  static bool isTimestampFresh(
    DateTime fixTimestamp, {
    DateTime? now,
    int maxAgeSeconds = _kMaxLastKnownAgeSeconds,
  }) {
    final current = (now ?? DateTime.now()).toUtc();
    final diff = current.difference(fixTimestamp.toUtc()).inSeconds;
    return diff <= maxAgeSeconds;
  }

  static List<Map<String, dynamic>> decodeQueue(String? rawJson) {
    if (rawJson == null || rawJson.trim().isEmpty) return [];
    try {
      final parsed = jsonDecode(rawJson);
      if (parsed is! List) return [];
      final list = <Map<String, dynamic>>[];
      for (final item in parsed) {
        if (item is Map) {
          final lat = (item['lat'] as num?)?.toDouble();
          final lng = (item['lng'] as num?)?.toDouble();
          final recordedAt = item['recordedAt']?.toString();
          final orderId = item['orderId']?.toString();
          if (lat != null && lng != null && lat != 0.0 && lng != 0.0 && recordedAt != null) {
            list.add({
              'lat': lat,
              'lng': lng,
              'recordedAt': recordedAt,
              if (orderId != null && orderId.isNotEmpty) 'orderId': orderId,
            });
          }
        }
      }
      return list;
    } catch (_) {
      return [];
    }
  }

  static List<Map<String, dynamic>> appendPoint(
    List<Map<String, dynamic>> existing,
    Map<String, dynamic> point, {
    int maxItems = _kMaxOfflineQueueSize,
  }) {
    final next = List<Map<String, dynamic>>.from(existing)..add(point);
    if (next.length > maxItems) {
      return next.sublist(next.length - maxItems);
    }
    return next;
  }

  static Future<void> enqueue(
    SharedPreferences prefs,
    Map<String, dynamic> point,
  ) async {
    final current = decodeQueue(prefs.getString(_kOfflineGpsQueueKey));
    final updated = appendPoint(current, point);
    await prefs.setString(_kOfflineGpsQueueKey, jsonEncode(updated));
  }

  static Future<List<Map<String, dynamic>>> load(SharedPreferences prefs) async {
    await prefs.reload();
    return decodeQueue(prefs.getString(_kOfflineGpsQueueKey));
  }

  static Future<void> save(
    SharedPreferences prefs,
    List<Map<String, dynamic>> remaining,
  ) async {
    if (remaining.isEmpty) {
      await prefs.remove(_kOfflineGpsQueueKey);
    } else {
      await prefs.setString(_kOfflineGpsQueueKey, jsonEncode(remaining));
    }
  }

  /// Removes any queued offline GPS points tagged with [orderId] (e.g. after decline/cancel/complete)
  /// and clears persisted active broadcast order if it matches.
  static Future<void> purgeOrder(
    SharedPreferences prefs,
    String orderId,
  ) async {
    final cleanId = orderId.trim();
    if (cleanId.isEmpty) return;

    await prefs.reload();
    final savedOrder = prefs.getString(_kActiveBroadcastOrderKey)?.trim();
    if (savedOrder == cleanId) {
      await prefs.remove(_kActiveBroadcastOrderKey);
    }

    final current = decodeQueue(prefs.getString(_kOfflineGpsQueueKey));
    if (current.isEmpty) return;
    final filtered = current.where((pt) => pt['orderId']?.toString().trim() != cleanId).toList();
    if (filtered.length != current.length) {
      await save(prefs, filtered);
    }
  }
}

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
  Timer? _streamRetryTimer;
  int _streamRetryCount = 0;
  bool _isDestroyed = false;
  bool _isPosting = false;

  LocationSettings _buildBgLocationSettings({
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

  Future<void> _attachPositionStream({bool forceLocationManager = false}) async {
    if (_isDestroyed) return;
    await _bgPositionSub?.cancel();
    _bgPositionSub = null;

    try {
      _bgPositionSub = Geolocator.getPositionStream(
        locationSettings: _buildBgLocationSettings(
          forceLocationManager: forceLocationManager,
        ),
      ).listen(
        (Position pos) {
          _streamRetryCount = 0;
          _postPositionIfDue(pos, minSecondsBetweenPosts: 4);
        },
        onError: (Object err) {
          debugPrint('[Rider FG Task] Position stream warning (lm=$forceLocationManager): $err');
          _scheduleStreamRetry(useLocationManager: true);
        },
        onDone: () {
          // Handles geolocator_android StreamHandlerImpl service-binding race (silent endWait/done).
          if (!_isDestroyed) {
            _scheduleStreamRetry(useLocationManager: _streamRetryCount >= 1);
          }
        },
      );
    } catch (e) {
      debugPrint('[Rider FG Task] Could not start isolate position stream: $e');
      _scheduleStreamRetry(useLocationManager: true);
    }
  }

  void _scheduleStreamRetry({required bool useLocationManager}) {
    if (_isDestroyed) return;
    _streamRetryTimer?.cancel();
    _streamRetryCount++;
    final delayMs = (_streamRetryCount <= 1)
        ? 500
        : (_streamRetryCount == 2 ? 1200 : 3000);
    _streamRetryTimer = Timer(Duration(milliseconds: delayMs), () {
      if (!_isDestroyed) {
        _attachPositionStream(forceLocationManager: useLocationManager);
      }
    });
  }

  @override
  Future<void> onStart(DateTime timestamp, TaskStarter starter) async {
    _isDestroyed = false;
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

    await _attachPositionStream(forceLocationManager: false);
    await _captureAndPostCurrent(minSecondsBetweenPosts: 0);
  }

  @override
  void onRepeatEvent(DateTime timestamp) {
    if (_bgPositionSub == null && _streamRetryTimer == null && !_isDestroyed) {
      _attachPositionStream(forceLocationManager: false);
    }
    final sinceLast =
        _lastSentAt == null ? 999 : DateTime.now().difference(_lastSentAt!).inSeconds;
    if (sinceLast >= 6) {
      _captureAndPostCurrent(minSecondsBetweenPosts: 6);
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
        _lastSentAt = null;
        _captureAndPostCurrent(minSecondsBetweenPosts: 0);
      }
    }
  }

  @override
  Future<void> onDestroy(DateTime timestamp, bool isTimeout) async {
    _isDestroyed = true;
    _streamRetryTimer?.cancel();
    _streamRetryTimer = null;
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
          locationSettings: _buildBgLocationSettings(
            forceLocationManager: false,
            timeLimit: const Duration(seconds: 7),
          ),
        );
      } catch (_) {
        // Fallback to native Android LocationManager (works without an Activity / SettingsClient).
        try {
          pos = await Geolocator.getCurrentPosition(
            locationSettings: _buildBgLocationSettings(
              forceLocationManager: true,
              timeLimit: const Duration(seconds: 7),
            ),
          );
        } catch (_) {
          final last = await Geolocator.getLastKnownPosition();
          if (last != null && RiderGpsQueueHelper.isTimestampFresh(last.timestamp)) {
            pos = last;
          }
        }
      }

      if (pos != null) {
        await _postPositionIfDue(pos, minSecondsBetweenPosts: minSecondsBetweenPosts);
      }
    } catch (e) {
      debugPrint('[Rider FG Task] Capture error: $e');
    }
  }

  Future<String> _postPayloadWithAutoRefresh(
    Map<String, dynamic> body,
    SharedPreferences prefs,
    String currentToken,
  ) async {
    try {
      await _dio.post(
        ApiEndpoints.updateLocation,
        data: body,
        options: Options(headers: {'Authorization': 'Bearer $currentToken'}),
      );
      return currentToken;
    } on DioException catch (e) {
      if (e.response?.statusCode == 401) {
        final refreshed = await _tryRefreshBackgroundToken(prefs);
        if (refreshed == null || refreshed.isEmpty) rethrow;
        await _dio.post(
          ApiEndpoints.updateLocation,
          data: body,
          options: Options(headers: {'Authorization': 'Bearer $refreshed'}),
        );
        return refreshed;
      }
      rethrow;
    }
  }

  Future<void> _flushOfflineQueue(SharedPreferences prefs, String token) async {
    final queue = await RiderGpsQueueHelper.load(prefs);
    if (queue.isEmpty) return;

    var activeToken = token;
    var sentCount = 0;
    for (final item in queue) {
      try {
        activeToken = await _postPayloadWithAutoRefresh(item, prefs, activeToken);
        sentCount++;
      } on DioException catch (e) {
        final status = e.response?.statusCode;
        // Drop permanent client/validation errors so bad items don't stall remaining points.
        if (status != null && status >= 400 && status < 500 && status != 401 && status != 429) {
          sentCount++;
          continue;
        }
        break;
      } catch (_) {
        break;
      }
    }

    if (sentCount > 0) {
      await RiderGpsQueueHelper.save(prefs, queue.sublist(sentCount));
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

      await _flushOfflineQueue(prefs, token);
      final latestToken = prefs.getString(_kRiderTokenKey) ?? token;

      final body = <String, dynamic>{
        'lat': pos.latitude,
        'lng': pos.longitude,
        'recordedAt': now.toUtc().toIso8601String(),
        if (orderId != null && orderId.isNotEmpty) 'orderId': orderId,
      };

      try {
        await _postPayloadWithAutoRefresh(body, prefs, latestToken);
      } catch (e) {
        await RiderGpsQueueHelper.enqueue(prefs, body);
        rethrow;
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
      debugPrint('[Rider FG Task] Broadcast error (queued if offline): $e');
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
