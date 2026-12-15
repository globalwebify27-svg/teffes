import 'package:flutter/foundation.dart';
import 'dart:io' show Platform;

class ApiEndpoints {
  ApiEndpoints._();

  static String get baseUrl {
    // Custom full URL passed via --dart-define=API_BASE_URL=https://your-backend.com
    const String customBaseUrl = String.fromEnvironment('API_BASE_URL');
    if (customBaseUrl.isNotEmpty) {
      return customBaseUrl.endsWith('/api') ? customBaseUrl : '$customBaseUrl/api';
    }

    const String customHost = String.fromEnvironment('API_HOST');
    if (customHost.isNotEmpty) {
      return 'http://$customHost:5000/api';
    }

    if (kIsWeb) {
      return 'https://teffes.com/api';
    }

    try {
      if (Platform.isAndroid || Platform.isIOS) {
        return 'https://teffes.com/api';
      }
    } catch (_) {
      // ignore
    }
    return 'https://teffes.com/api';
  }

  // Auth
  static const String riderLogin = '/auth/admin-login';
  static const String refreshToken = '/auth/refresh';
  static const String getMe = '/auth/me';
  static const String changePassword = '/auth/change-password';

  // Rider Fleet APIs
  static const String riderDashboard = '/rider/dashboard';
  static const String riderDuty = '/rider/duty';
  static const String availableOrders = '/rider/available-orders';
  static String acceptOrder(String id) => '/rider/orders/$id/accept';
  static String rejectOrder(String id) => '/rider/orders/$id/reject';
  static String confirmPickup(String id) => '/rider/orders/$id/confirm-pickup';
  static const String updateLocation = '/rider/location';
  static String completeDelivery(String id) => '/rider/orders/$id/complete-delivery';
  static const String riderEarnings = '/rider/earnings';
  static const String riderOrders = '/rider/orders';
  static const String riderDispatchSupport = '/rider/dispatch-support';
  static const String riderRemitCash = '/rider/remit-cash';
  static const String riderRemittanceHistory = '/rider/remittance-history';
  static const String riderSosAlert = '/rider/sos-alert';
  static const String riderNotifications = '/rider/notifications';
  static String markNotificationRead(String id) => '/rider/notifications/$id/read';
  static String orderDetails(String id) => '/orders/$id';

  // Doorstep UPI QR Payments
  static String doorstepQr(String id) => '/payment/doorstep-qr/$id';
  static String doorstepStatus(String id) => '/payment/doorstep-status/$id';
  static const String doorstepConfirm = '/payment/doorstep-confirm';
}
