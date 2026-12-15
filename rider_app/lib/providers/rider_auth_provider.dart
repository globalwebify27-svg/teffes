import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../core/constants/api_endpoints.dart';
import '../core/network/api_client.dart';
import '../core/services/rider_fcm_service.dart';
import '../core/services/rider_foreground_location_service.dart';
import '../models/rider_user_model.dart';

class RiderAuthProvider with ChangeNotifier {
  final ApiClient _api = ApiClient();

  RiderUserModel? _rider;
  bool _isLoading = false;
  String? _errorMessage;
  bool _hasCheckedAuth = false;

  RiderUserModel? get rider => _rider;
  bool get isAuthenticated => _rider != null;
  bool get isLoading => _isLoading;
  String? get errorMessage => _errorMessage;
  bool get hasCheckedAuth => _hasCheckedAuth;
  bool get isOnline => _rider?.isOnline ?? true;
  bool get isDutyOnline => isOnline;

  RiderAuthProvider() {
    checkSavedAuth();
  }

  Future<void> init() async {
    await checkSavedAuth();
  }

  Future<void> checkSavedAuth() async {
    final prefs = await SharedPreferences.getInstance();
    final token = prefs.getString('rider_token');

    if (token != null && token.isNotEmpty) {
      try {
        final res = await _api.get(ApiEndpoints.riderDashboard);
        if (res.data['success'] == true && res.data['rider'] != null) {
          _rider = RiderUserModel.fromJson(res.data['rider']);
          await RiderFcmService.instance.syncUserSession();
        }
      } on DioException catch (e) {
        if (e.response?.statusCode == 401) {
          await prefs.remove('rider_token');
          await prefs.remove('rider_refresh_token');
          _rider = null;
        }
        debugPrint('Auto-auth check failed: $e');
      } catch (e) {
        debugPrint('Auto-auth check failed: $e');
      }
    }
    _hasCheckedAuth = true;
    notifyListeners();
  }

  Future<bool> login(String email, String password) async {
    _isLoading = true;
    _errorMessage = null;
    notifyListeners();

    try {
      final res = await _api.post(ApiEndpoints.riderLogin, data: {
        'email': email.trim(),
        'password': password.trim(),
      });

      if (res.data['success'] == true) {
        final token = res.data['accessToken'];
        final refresh = res.data['refreshToken'];
        final prefs = await SharedPreferences.getInstance();
        if (token != null) {
          await prefs.setString('rider_token', token);
        }
        if (refresh != null) {
          await prefs.setString('rider_refresh_token', refresh.toString());
        }

        // Fetch rider dashboard to populate profile
        final dashRes = await _api.get(ApiEndpoints.riderDashboard);
        if (dashRes.data['success'] == true && dashRes.data['rider'] != null) {
          _rider = RiderUserModel.fromJson(dashRes.data['rider']);
        } else if (res.data['user'] != null) {
          _rider = RiderUserModel.fromJson(res.data['user']);
        }

        // Sync FCM token in background without blocking login
        RiderFcmService.instance.syncUserSession().catchError((e) {
          debugPrint('[RiderAuth] Non-fatal FCM sync error: $e');
        });

        _isLoading = false;
        notifyListeners();
        return true;
      } else {
        _errorMessage = res.data['message'] ?? 'Login failed. Check credentials.';
        _isLoading = false;
        notifyListeners();
        return false;
      }
    } on DioException catch (e) {
      final serverMsg = e.response?.data is Map ? e.response?.data['message']?.toString() : null;
      if (serverMsg != null && serverMsg.isNotEmpty) {
        _errorMessage = serverMsg;
      } else if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.connectionError) {
        _errorMessage = 'Cannot reach server (${ApiEndpoints.baseUrl}). Check internet connection.';
      } else {
        _errorMessage = 'Login error (${e.response?.statusCode ?? e.type.name}). Please try again.';
      }
      _isLoading = false;
      notifyListeners();
      return false;
    } catch (e) {
      debugPrint('[RiderAuth] Unexpected login error: $e');
      _errorMessage = 'Unexpected login error. Please try again.';
      _isLoading = false;
      notifyListeners();
      return false;
    }
  }

  Future<void> toggleDuty([bool? online]) async {
    final newOnline = online ?? !isDutyOnline;
    if (_rider == null) return;
    try {
      final res = await _api.post(ApiEndpoints.riderDuty, data: {'isOnline': newOnline});
      if (res.data['success'] == true) {
        _rider = _rider!.copyWith(
          isOnline: newOnline,
          riderStatus: newOnline ? 'Available' : 'Offline',
        );
        if (!newOnline) {
          RiderForegroundLocationService.stop();
        }
        notifyListeners();
      }
    } catch (e) {
      debugPrint('Error toggling duty: $e');
      _rider = _rider!.copyWith(
        isOnline: newOnline,
        riderStatus: newOnline ? 'Available' : 'Offline',
      );
      if (!newOnline) {
        RiderForegroundLocationService.stop();
      }
      notifyListeners();
    }
  }

  Future<void> logout() async {
    await RiderForegroundLocationService.stop();
    await RiderFcmService.instance.unregisterOnLogout();
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove('rider_token');
    await prefs.remove('rider_refresh_token');
    _rider = null;
    notifyListeners();
  }
}
