import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../core/constants/api_endpoints.dart';
import '../core/network/api_client.dart';
import '../core/services/rider_foreground_location_service.dart';
import '../models/rider_order_model.dart';
import '../models/rider_earnings_model.dart';

class RiderOrdersProvider with ChangeNotifier {
  final ApiClient _api = ApiClient();

  RiderOrderModel? _activeOrder;
  List<RiderOrderModel> _availableOrders = [];
  List<RiderOrderModel> _historyOrders = [];
  RiderEarningsModel? _earnings;
  int _completedTodayCount = 0;
  double _todayEarnings = 0.0;
  double _cashInHand = 0.0;
  int _targetCount = 16;
  bool _isLoading = false;
  String? _error;

  RiderOrderModel? get activeOrder => _activeOrder;
  List<RiderOrderModel> get availableOrders => _availableOrders;
  List<RiderOrderModel> get historyOrders => _historyOrders;
  List<RiderOrderModel> get orders => _historyOrders;
  RiderEarningsModel? get earnings => _earnings;
  int get completedTodayCount => _completedTodayCount;
  int get todayDeliveriesCount => _completedTodayCount;
  int get targetCount => _targetCount;
  double get todayEarnings => _todayEarnings;
  double get cashInHand => _earnings?.cashInHand ?? _cashInHand;
  bool get isLoading => _isLoading;
  String? get error => _error;
  String? get errorMessage => _error;

  Future<void> fetchDashboard() async {
    _isLoading = true;
    _error = null;
    notifyListeners();

    try {
      final res = await _api.get(ApiEndpoints.riderDashboard);
      if (res.data['success'] == true) {
        if (res.data['activeOrder'] != null) {
          _activeOrder = RiderOrderModel.fromJson(res.data['activeOrder']);
        } else {
          _activeOrder = null;
        }

        final todayStats = res.data['todayStats'];
        if (todayStats != null) {
          _completedTodayCount = (todayStats['completedCount'] as num?)?.toInt() ?? 0;
          _todayEarnings = (todayStats['todayEarnings'] as num?)?.toDouble() ?? 0.0;
          _cashInHand = (todayStats['cashInHand'] as num?)?.toDouble() ?? _cashInHand;
          _targetCount = (todayStats['targetCount'] as num?)?.toInt() ?? 16;
        }
      }
      await fetchAvailableOrders();
    } catch (e) {
      _error = 'Failed to load dashboard data';
    } finally {
      _isLoading = false;
      notifyListeners();
    }
  }

  Future<void> fetchAvailableOrders() async {
    try {
      final res = await _api.get(ApiEndpoints.availableOrders);
      if (res.data['success'] == true && res.data['orders'] != null) {
        final raw = res.data['orders'] as List;
        _availableOrders = raw.map((o) => RiderOrderModel.fromJson(o)).toList();
        notifyListeners();
      }
    } catch (e) {
      debugPrint('Error fetching available orders: $e');
    }
  }

  Future<bool> acceptOrder(String orderId, {double? lat, double? lng}) async {
    _error = null;
    try {
      final data = <String, dynamic>{};
      if (lat != null && lat != 0.0 && lng != null && lng != 0.0) {
        data['lat'] = lat;
        data['lng'] = lng;
      }
      final res = await _api.post(ApiEndpoints.acceptOrder(orderId), data: data.isNotEmpty ? data : null);
      if (res.data['success'] == true && res.data['order'] != null) {
        _activeOrder = RiderOrderModel.fromJson(res.data['order']);
        _availableOrders.removeWhere((o) => o.orderId == orderId || o.id == orderId);
        notifyListeners();
        return true;
      }
      _error = res.data['message'] ?? 'Failed to accept order';
      return false;
    } catch (e) {
      _error = 'Error accepting order';
      return false;
    }
  }

  Future<bool> rejectOrder(String orderId) async {
    _error = null;
    try {
      final matchedPublicId = _activeOrder?.orderId ??
          _availableOrders
              .where((o) => o.orderId == orderId || o.id == orderId || o.orderNumber == orderId)
              .map((o) => o.orderId)
              .firstOrNull;
      final res = await _api.post(ApiEndpoints.rejectOrder(orderId));
      if (res.data['success'] == true) {
        _availableOrders.removeWhere((o) =>
            o.orderId == orderId ||
            o.id == orderId ||
            o.orderNumber == orderId);
        if (_activeOrder?.orderId == orderId ||
            _activeOrder?.id == orderId ||
            _activeOrder?.orderNumber == orderId) {
          _activeOrder = null;
        }
        try {
          final prefs = await SharedPreferences.getInstance();
          await RiderGpsQueueHelper.purgeOrder(prefs, orderId);
          if (matchedPublicId != null && matchedPublicId != orderId) {
            await RiderGpsQueueHelper.purgeOrder(prefs, matchedPublicId);
          }
        } catch (_) {}
        notifyListeners();
        fetchAvailableOrders();
        return true;
      }
      return false;
    } catch (e) {
      _error = 'Error rejecting order';
      return false;
    }
  }

  Future<bool> confirmPickup(String orderId) async {
    _error = null;
    try {
      final res = await _api.post(ApiEndpoints.confirmPickup(orderId));
      if (res.data['success'] == true && res.data['order'] != null) {
        _activeOrder = RiderOrderModel.fromJson(res.data['order']);
        notifyListeners();
        return true;
      }
      _error = res.data['message'] ?? 'Failed to confirm pickup';
      return false;
    } catch (e) {
      _error = 'Error confirming pickup';
      return false;
    }
  }

  Future<bool> completeDelivery({
    required String orderId,
    required String otp,
    double? cashCollected,
    String? paymentMode,
  }) async {
    _error = null;
    try {
      final res = await _api.post(ApiEndpoints.completeDelivery(orderId), data: {
        'otp': otp.trim(),
        'cashReceived': cashCollected,
        'paymentMode': paymentMode,
      });

      if (res.data['success'] == true) {
        _completedTodayCount += 1;
        _todayEarnings += (_activeOrder?.riderEarning ?? 65.0);
        _activeOrder = null;
        notifyListeners();
        fetchDashboard();
        return true;
      } else {
        _error = res.data['message'] ?? 'OTP verification failed';
        notifyListeners();
        return false;
      }
    } on DioException catch (e) {
      final serverMsg = e.response?.data is Map ? e.response?.data['message']?.toString() : null;
      if (serverMsg != null && serverMsg.isNotEmpty) {
        _error = serverMsg;
      } else if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        _error = 'Network timeout while verifying OTP. Check internet and try again.';
      } else {
        _error = 'OTP verification failed (${e.response?.statusCode ?? e.type.name}). Please check code and try again.';
      }
      notifyListeners();
      return false;
    } catch (e) {
      _error = 'OTP verification failed. Please ask customer to re-check code.';
      notifyListeners();
      return false;
    }
  }

  Future<Map<String, dynamic>?> fetchDoorstepQr(String orderId) async {
    _error = null;
    try {
      final res = await _api.get(ApiEndpoints.doorstepQr(orderId));
      if (res.data['success'] == true) {
        return res.data as Map<String, dynamic>;
      }
      _error = res.data['message'] ?? 'Failed to load QR code';
      return null;
    } catch (e) {
      _error = 'Failed to load payment QR code';
      return null;
    }
  }

  Future<Map<String, dynamic>?> checkDoorstepPaymentStatus(String orderId) async {
    try {
      final res = await _api.get(ApiEndpoints.doorstepStatus(orderId));
      if (res.data['success'] == true) {
        return res.data as Map<String, dynamic>;
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  Future<bool> confirmDoorstepPayment({
    required String orderId,
    String? utr,
  }) async {
    _error = null;
    try {
      final res = await _api.post(ApiEndpoints.doorstepConfirm, data: {
        'orderId': orderId,
        'utr': utr,
        'paymentMethod': 'UPI QR (Doorstep)',
      });
      if (res.data['success'] == true) {
        return true;
      }
      _error = res.data['message'] ?? 'Payment confirmation failed';
      return false;
    } catch (e) {
      _error = 'Failed to confirm payment';
      return false;
    }
  }

  Future<void> fetchOrders({String filter = 'all'}) async {
    await fetchOrdersHistory(filter: filter);
  }

  Future<void> fetchOrdersHistory({String filter = 'all'}) async {
    _isLoading = true;
    notifyListeners();
    try {
      final res = await _api.get('${ApiEndpoints.riderOrders}?filter=$filter');
      if (res.data['success'] == true && res.data['orders'] != null) {
        final raw = res.data['orders'] as List;
        _historyOrders = raw.map((o) => RiderOrderModel.fromJson(o)).toList();
      }
    } catch (e) {
      debugPrint('Error loading history: $e');
    } finally {
      _isLoading = false;
      notifyListeners();
    }
  }

  Future<void> fetchEarnings() async {
    try {
      final res = await _api.get(ApiEndpoints.riderEarnings);
      if (res.data['success'] == true) {
        _earnings = RiderEarningsModel.fromJson(res.data);
        if (_earnings != null) {
          _cashInHand = _earnings!.cashInHand;
          _completedTodayCount = _earnings!.completedTodayCount;
          _todayEarnings = _earnings!.todayEarnings;
        }
        notifyListeners();
      }
    } catch (e) {
      debugPrint('Error fetching earnings: $e');
    }
  }

  Future<Map<String, dynamic>> remitCash({
    required double amount,
    String? notes,
  }) async {
    try {
      final res = await _api.post(ApiEndpoints.riderRemitCash, data: {
        'amount': amount,
        'notes': notes ?? 'Cash remittance deposit at hub counter',
      });
      if (res.data['success'] == true) {
        if (res.data['cashInHand'] != null) {
          _cashInHand = (res.data['cashInHand'] as num).toDouble();
        }
        await fetchEarnings();
        return {'success': true, 'message': res.data['message'] ?? 'Remittance request submitted'};
      }
      return {'success': false, 'message': res.data['message'] ?? 'Failed to submit remittance'};
    } catch (e) {
      return {'success': false, 'message': 'Network error while submitting remittance'};
    }
  }

  Future<Map<String, dynamic>> triggerSosAlert({
    double? lat,
    double? lng,
    String? activeOrderId,
    String? reason,
  }) async {
    try {
      final res = await _api.post(ApiEndpoints.riderSosAlert, data: {
        if (lat != null && lat != 0.0) 'lat': lat,
        if (lng != null && lng != 0.0) 'lng': lng,
        'activeOrderId': activeOrderId ?? _activeOrder?.orderId,
        'reason': reason ?? 'Rider pressed SOS Emergency button',
      });
      if (res.data['success'] == true) {
        return {
          'success': true,
          'message': res.data['message'] ?? 'SOS alert dispatched to Teffes store and emergency services.',
          'emergencyContacts': res.data['emergencyContacts'],
        };
      }
      return {'success': false, 'message': res.data['message'] ?? 'Failed to trigger SOS alert'};
    } catch (e) {
      return {'success': false, 'message': 'Emergency signal sent. Please also call 112 directly.'};
    }
  }

  Future<List<Map<String, dynamic>>> fetchNotifications() async {
    try {
      final res = await _api.get(ApiEndpoints.riderNotifications);
      if (res.data['success'] == true && res.data['notifications'] is List) {
        final list = res.data['notifications'] as List;
        return list.map((item) => Map<String, dynamic>.from(item as Map)).toList();
      }
    } catch (e) {
      debugPrint('Error fetching rider notifications: $e');
    }
    return [];
  }

  Future<bool> markNotificationRead(String id) async {
    try {
      final res = await _api.put(ApiEndpoints.markNotificationRead(id));
      return res.data['success'] == true;
    } catch (_) {
      return false;
    }
  }
}
