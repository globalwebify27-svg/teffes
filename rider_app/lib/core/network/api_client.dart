import 'dart:async';
import 'package:dio/dio.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../constants/api_endpoints.dart';

class ApiClient {
  static final ApiClient _instance = ApiClient._internal();
  factory ApiClient() => _instance;

  late final Dio dio;
  Future<String?>? _refreshFuture;

  ApiClient._internal() {
    dio = Dio(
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

    dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: (options, handler) async {
          final prefs = await SharedPreferences.getInstance();
          final token = prefs.getString('rider_token');
          if (token != null && token.isNotEmpty) {
            options.headers['Authorization'] = 'Bearer $token';
          }
          return handler.next(options);
        },
        onError: (DioException e, handler) async {
          final status = e.response?.statusCode;
          final opts = e.requestOptions;
          final isAuthEndpoint = opts.path.contains(ApiEndpoints.riderLogin) ||
              opts.path.contains(ApiEndpoints.refreshToken);
          final alreadyRetried = opts.extra['_tokenRetried'] == true;

          if (status == 401 && !isAuthEndpoint && !alreadyRetried) {
            final newToken = await _refreshAccessToken();
            if (newToken != null && newToken.isNotEmpty) {
              opts.extra['_tokenRetried'] = true;
              opts.headers['Authorization'] = 'Bearer $newToken';
              try {
                final retryResponse = await dio.fetch(opts);
                return handler.resolve(retryResponse);
              } on DioException catch (retryErr) {
                return handler.next(retryErr);
              }
            }
          }
          return handler.next(e);
        },
      ),
    );
  }

  Future<String?> _refreshAccessToken() {
    if (_refreshFuture != null) return _refreshFuture!;

    _refreshFuture = () async {
      try {
        final prefs = await SharedPreferences.getInstance();
        await prefs.reload();
        final storedRefresh = prefs.getString('rider_refresh_token');
        if (storedRefresh == null || storedRefresh.isEmpty) {
          return null;
        }

        final refreshDio = Dio(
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

        final res = await refreshDio.post(
          ApiEndpoints.refreshToken,
          data: {'refreshToken': storedRefresh},
        );
        if (res.data is Map && res.data['success'] == true) {
          final nextAccess = res.data['accessToken']?.toString();
          final nextRefresh = res.data['refreshToken']?.toString();
          if (nextAccess != null && nextAccess.isNotEmpty) {
            await prefs.setString('rider_token', nextAccess);
          }
          if (nextRefresh != null && nextRefresh.isNotEmpty) {
            await prefs.setString('rider_refresh_token', nextRefresh);
          }
          return nextAccess;
        }
      } catch (_) {
        // Refresh failed or expired; caller will receive the 401
      }
      return null;
    }();

    return _refreshFuture!.whenComplete(() {
      _refreshFuture = null;
    });
  }

  Future<Response> get(String path, {Map<String, dynamic>? queryParameters}) {
    return dio.get(path, queryParameters: queryParameters);
  }

  Future<Response> post(String path, {dynamic data, Map<String, dynamic>? queryParameters}) {
    return dio.post(path, data: data, queryParameters: queryParameters);
  }

  Future<Response> put(String path, {dynamic data, Map<String, dynamic>? queryParameters}) {
    return dio.put(path, data: data, queryParameters: queryParameters);
  }

  Future<Response> patch(String path, {dynamic data, Map<String, dynamic>? queryParameters}) {
    return dio.patch(path, data: data, queryParameters: queryParameters);
  }

  Future<Response> delete(String path, {dynamic data, Map<String, dynamic>? queryParameters}) {
    return dio.delete(path, data: data, queryParameters: queryParameters);
  }
}
