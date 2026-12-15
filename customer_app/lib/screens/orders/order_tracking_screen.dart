import 'dart:async';
import 'package:flutter/material.dart';
import 'package:google_maps_flutter/google_maps_flutter.dart';
import 'package:dio/dio.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:socket_io_client/socket_io_client.dart' as IO;
import 'package:url_launcher/url_launcher.dart';
import '../../core/constants/api_endpoints.dart';
import '../../core/constants/app_colors.dart';
import '../../core/constants/app_dimensions.dart';
import '../../core/network/api_client.dart';
import '../../core/utils/currency_formatter.dart';
import '../../core/utils/delivery_slot_display.dart';
import '../../models/order_model.dart';
import '../../providers/auth_provider.dart';

class OrderTrackingScreen extends StatefulWidget {
  final String orderId;

  const OrderTrackingScreen({super.key, required this.orderId});

  /// Returns verified actual GPS coordinates for the rider, or null if unavailable.
  /// Never synthesizes a fake midpoint along the route.
  static LatLng? resolveActualRiderPosition({
    double? liveLat,
    double? liveLng,
    double? orderRiderLat,
    double? orderRiderLng,
  }) {
    final lat = liveLat ?? orderRiderLat;
    final lng = liveLng ?? orderRiderLng;
    if (lat == null || lng == null || lat == 0.0 || lng == 0.0) {
      return null;
    }
    return LatLng(lat, lng);
  }

  /// Preserves richer `/orders/:id` details (`routePolyline`, `riderTrail`) without letting
  /// summary list responses overwrite it with stale/trimmed fields.
  static OrderModel? selectPreferredOrder({
    OrderModel? detailedOrder,
    OrderModel? listFallbackOrder,
  }) {
    return detailedOrder ?? listFallbackOrder;
  }

  @override
  State<OrderTrackingScreen> createState() => _OrderTrackingScreenState();
}

class _OrderTrackingScreenState extends State<OrderTrackingScreen> with SingleTickerProviderStateMixin {
  final ApiClient _api = ApiClient();
  OrderModel? _serverOrder;
  bool _isRefreshing = false;
  late AnimationController _pulseController;
  late Animation<double> _pulseAnimation;

  // Real-time Socket.IO & Google Maps State
  IO.Socket? _socket;
  GoogleMapController? _mapController;
  double? _riderLat;
  double? _riderLng;
  String? _riderLastUpdatedAt;
  int? _liveEtaMinutes;
  double? _liveRoadDistanceKm;
  List<LatLng>? _livePolylinePoints;
  bool _socketConnected = false;
  Timer? _fallbackPollingTimer;

  // Default coordinate constants (Teffes Harmu Rd / Kishore Ganj Hub, Ranchi)
  static const double _defaultStoreLat = 23.371071;
  static const double _defaultStoreLng = 85.3124648;
  static const double _defaultCustLat = 23.3441;
  static const double _defaultCustLng = 85.3096;

  @override
  void initState() {
    super.initState();
    _pulseController = AnimationController(
      vsync: this,
      duration: const Duration(seconds: 2),
    )..repeat(reverse: true);
    _pulseAnimation = Tween<double>(begin: 0.9, end: 1.15).animate(
      CurvedAnimation(parent: _pulseController, curve: Curves.easeInOut),
    );

    _fetchLiveOrderDetails();
    _initSocket();
  }

  void _startFallbackPolling() {
    if (_fallbackPollingTimer != null && _fallbackPollingTimer!.isActive) return;
    final st = _serverOrder?.status;
    if (st == 'Delivered' || st == 'Cancelled') return;

    // Safety fallback: only polls every 10s when Socket.IO is disconnected
    _fallbackPollingTimer = Timer.periodic(const Duration(seconds: 10), (timer) {
      if (!mounted) {
        timer.cancel();
        return;
      }
      final current = _serverOrder?.status;
      if (current == 'Delivered' || current == 'Cancelled' || _socketConnected) {
        timer.cancel();
        _fallbackPollingTimer = null;
        return;
      }
      _fetchLiveOrderDetails();
    });
  }

  void _stopFallbackPolling() {
    _fallbackPollingTimer?.cancel();
    _fallbackPollingTimer = null;
  }

  @override
  void dispose() {
    _stopFallbackPolling();
    _socket?.disconnect();
    _socket?.dispose();
    _mapController?.dispose();
    _pulseController.dispose();
    super.dispose();
  }

  Future<void> _fetchLiveOrderDetails() async {
    if (!mounted) return;
    setState(() => _isRefreshing = true);
    var fetchedFreshDetails = false;
    try {
      final res = await _api.get(ApiEndpoints.orderDetails(widget.orderId));
      if (res.data != null && res.data['success'] == true && res.data['order'] != null) {
        if (mounted) {
          final updated = OrderModel.fromJson(res.data['order'] as Map<String, dynamic>);
          fetchedFreshDetails = true;
          List<LatLng>? serverPolyPts;
          if (updated.routePolyline != null && updated.routePolyline!.isNotEmpty) {
            try {
              final decoded = _decodePolyline(updated.routePolyline!);
              if (decoded.length >= 2) serverPolyPts = decoded;
            } catch (_) {}
          }
          setState(() {
            _serverOrder = updated;
            if (updated.rider?.lastLocationUpdatedAt != null &&
                updated.rider!.lastLocationUpdatedAt!.isNotEmpty) {
              _riderLastUpdatedAt = updated.rider!.lastLocationUpdatedAt;
            }
            if (_serverOrder?.rider == null || _serverOrder?.rider?.name?.trim().isEmpty == true) {
              _riderLat = null;
              _riderLng = null;
              _riderLastUpdatedAt = null;
              _liveEtaMinutes = null;
              _liveRoadDistanceKm = null;
              _livePolylinePoints = null;
            } else if (serverPolyPts != null) {
              _livePolylinePoints = serverPolyPts;
            }
          });

          if (updated.status == 'Delivered' || updated.status == 'Cancelled') {
            _stopFallbackPolling();
            _socket?.disconnect();
          }
        }
      }

      if (!fetchedFreshDetails && mounted) {
        final auth = Provider.of<AuthProvider>(context, listen: false);
        await auth.fetchMyOrders();
        final freshMatch = auth.myOrders
            .where((o) => o.orderId == widget.orderId || o.id == widget.orderId)
            .firstOrNull;
        final preferred = OrderTrackingScreen.selectPreferredOrder(
          detailedOrder: _serverOrder,
          listFallbackOrder: freshMatch,
        );
        if (preferred != null && mounted) {
          setState(() {
            _serverOrder = preferred;
          });
        }
      }
    } catch (e) {
      debugPrint('[Customer Tracking] _fetchLiveOrderDetails error: $e');
      if (!fetchedFreshDetails && mounted) {
        try {
          final auth = Provider.of<AuthProvider>(context, listen: false);
          await auth.fetchMyOrders();
          final freshMatch = auth.myOrders
              .where((o) => o.orderId == widget.orderId || o.id == widget.orderId)
              .firstOrNull;
          final preferred = OrderTrackingScreen.selectPreferredOrder(
            detailedOrder: _serverOrder,
            listFallbackOrder: freshMatch,
          );
          if (preferred != null && mounted) {
            setState(() {
              _serverOrder = preferred;
            });
          }
        } catch (_) {}
      }
    } finally {
      if (mounted) setState(() => _isRefreshing = false);
    }
  }

  bool _isCancelling = false;

  Future<void> _cancelOrder(OrderModel order) async {
    final targetOrderId = order.orderId.isNotEmpty ? order.orderId : (order.id.isNotEmpty ? order.id : widget.orderId);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
        title: Row(
          children: [
            const Icon(Icons.cancel_outlined, color: Colors.red, size: 22),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                'Cancel Order #$targetOrderId?',
                style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16),
              ),
            ),
          ],
        ),
        content: const Text(
          'Are you sure you want to cancel this order?\n\nYour items will be restocked and any prepaid amount will be refunded immediately to your TeFFe wallet.',
          style: TextStyle(fontSize: 13, height: 1.4, color: AppColors.textSecondary),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Keep Order', style: TextStyle(fontWeight: FontWeight.w700, color: AppColors.textPrimary)),
          ),
          ElevatedButton(
            style: ElevatedButton.styleFrom(
              backgroundColor: Colors.red,
              foregroundColor: Colors.white,
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
            ),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Yes, Cancel Order', style: TextStyle(fontWeight: FontWeight.w800)),
          ),
        ],
      ),
    );

    if (confirmed != true) return;

    setState(() => _isCancelling = true);
    try {
      final res = await _api.put(
        '/orders/$targetOrderId/cancel',
        data: {'reason': 'Customer requested cancellation from app'},
      );

      if (res.data != null && res.data['success'] == true) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Row(
                children: [
                  const Icon(Icons.check_circle_outline, color: Colors.white),
                  const SizedBox(width: 8),
                  Expanded(child: Text('Order #$targetOrderId cancelled successfully.')),
                ],
              ),
              backgroundColor: Colors.red.shade700,
            ),
          );
          await _fetchLiveOrderDetails();
        }
      } else {
        final msg = res.data?['message'] ?? 'Could not cancel order';
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text(msg.toString()), backgroundColor: Colors.red),
          );
        }
      }
    } catch (e) {
      String errorMsg = 'Error cancelling order: $e';
      if (e is DioException && e.response?.data != null && e.response!.data is Map) {
        errorMsg = e.response!.data['message']?.toString() ?? errorMsg;
      }
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(errorMsg), backgroundColor: Colors.red),
        );
      }
    } finally {
      if (mounted) setState(() => _isCancelling = false);
    }
  }

  bool _isRequestingReturn = false;

  bool _isReturnWindowValid(OrderModel order) {
    if (order.status != 'Delivered') return false;
    final dAtStr = order.deliveredAt;
    if (dAtStr == null || dAtStr.isEmpty) return true;
    try {
      final dAt = DateTime.parse(dAtStr);
      final diff = DateTime.now().difference(dAt);
      return diff.inMinutes <= 60;
    } catch (_) {
      return true;
    }
  }

  int _remainingReturnMinutes(OrderModel order) {
    final dAtStr = order.deliveredAt;
    if (dAtStr == null || dAtStr.isEmpty) return 60;
    try {
      final dAt = DateTime.parse(dAtStr);
      final diff = DateTime.now().difference(dAt);
      return (60 - diff.inMinutes).clamp(0, 60);
    } catch (_) {
      return 60;
    }
  }

  Future<void> _requestReturn(OrderModel order) async {
    final targetOrderId = order.orderId.isNotEmpty ? order.orderId : (order.id.isNotEmpty ? order.id : widget.orderId);
    final reasonController = TextEditingController();
    String selectedReason = 'Quality issue';
    final reasons = [
      'Quality issue',
      'Incorrect cut / item',
      'Damaged packaging',
      'Freshness concern',
    ];

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) => AlertDialog(
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
          title: Row(
            children: [
              const Icon(Icons.assignment_return_rounded, color: AppColors.primaryMaroon, size: 22),
              const SizedBox(width: 8),
              const Expanded(
                child: Text(
                  'Request Return / Exchange',
                  style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16),
                ),
              ),
            ],
          ),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'Under our 60-Minute Freshness Guarantee, you can return or exchange this order.',
                  style: TextStyle(fontSize: 12.5, height: 1.4, color: AppColors.textSecondary),
                ),
                const SizedBox(height: 12),
                const Text(
                  'Reason for return:',
                  style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: AppColors.textPrimary),
                ),
                const SizedBox(height: 6),
                DropdownButtonFormField<String>(
                  value: selectedReason,
                  isExpanded: true,
                  decoration: InputDecoration(
                    contentPadding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                    border: OutlineInputBorder(borderRadius: BorderRadius.circular(8)),
                  ),
                  items: reasons.map((r) => DropdownMenuItem(value: r, child: Text(r, style: const TextStyle(fontSize: 13)))).toList(),
                  onChanged: (val) {
                    if (val != null) setDialogState(() => selectedReason = val);
                  },
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: reasonController,
                  maxLines: 2,
                  decoration: InputDecoration(
                    hintText: 'Additional details (optional)',
                    hintStyle: const TextStyle(fontSize: 12),
                    contentPadding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                    border: OutlineInputBorder(borderRadius: BorderRadius.circular(8)),
                  ),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel', style: TextStyle(fontWeight: FontWeight.w700, color: AppColors.textPrimary)),
            ),
            ElevatedButton(
              style: ElevatedButton.styleFrom(
                backgroundColor: AppColors.primaryMaroon,
                foregroundColor: Colors.white,
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
              ),
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Submit Request', style: TextStyle(fontWeight: FontWeight.w800)),
            ),
          ],
        ),
      ),
    );

    if (confirmed != true) return;

    setState(() => _isRequestingReturn = true);
    try {
      final fullReason = reasonController.text.trim().isNotEmpty
          ? '$selectedReason - ${reasonController.text.trim()}'
          : selectedReason;

      final res = await _api.post(
        '/orders/$targetOrderId/return',
        data: {
          'reason': fullReason,
          'condition': 'Reported within 60 mins guarantee',
        },
      );

      if (res.data != null && (res.data['success'] == true || res.data['requestId'] != null)) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: const Row(
                children: [
                  Icon(Icons.check_circle_outline, color: Colors.white),
                  SizedBox(width: 8),
                  Expanded(child: Text('Return requested. Store team is reviewing it.')),
                ],
              ),
              backgroundColor: AppColors.hygieneEmerald,
            ),
          );
          await _fetchLiveOrderDetails();
        }
      } else {
        final msg = res.data?['message'] ?? 'Could not submit return request';
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text(msg.toString()), backgroundColor: Colors.red),
          );
        }
      }
    } catch (err) {
      if (mounted) {
        String errorMsg = 'Failed to submit return request';
        if (err is DioException && err.response?.data != null) {
          errorMsg = err.response?.data['message']?.toString() ?? errorMsg;
        }
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(errorMsg), backgroundColor: Colors.red),
        );
      }
    } finally {
      if (mounted) setState(() => _isRequestingReturn = false);
    }
  }

  Set<Marker> _buildMapMarkers(OrderModel order) {
    final markers = <Marker>{};

    final storeLat = order.storeLat ?? _defaultStoreLat;
    final storeLng = order.storeLng ?? _defaultStoreLng;
    final custLat = order.deliveryLat ?? _defaultCustLat;
    final custLng = order.deliveryLng ?? _defaultCustLng;
    final actualRiderPos = OrderTrackingScreen.resolveActualRiderPosition(
      liveLat: _riderLat,
      liveLng: _riderLng,
      orderRiderLat: order.rider?.lat,
      orderRiderLng: order.rider?.lng,
    );

    // 1. Store Marker
    markers.add(
      Marker(
        markerId: const MarkerId('store_hub'),
        position: LatLng(storeLat, storeLng),
        icon: BitmapDescriptor.defaultMarkerWithHue(BitmapDescriptor.hueOrange),
        infoWindow: InfoWindow(
          title: order.storeName ?? 'Fulfillment Store',
          snippet: 'Order Fulfillment & Store Hub',
        ),
      ),
    );

    // 2. Customer Destination Marker
    markers.add(
      Marker(
        markerId: const MarkerId('customer_dest'),
        position: LatLng(custLat, custLng),
        icon: BitmapDescriptor.defaultMarkerWithHue(BitmapDescriptor.hueGreen),
        infoWindow: InfoWindow(
          title: 'Your Delivery Location',
          snippet: order.deliveryAddress ?? 'Customer Address',
        ),
      ),
    );

    // 3. Rider Marker (ONLY rendered with verified actual GPS; never fabricated midpoint)
    final isClosed = order.status == 'Delivered' || order.status == 'Cancelled';
    if (!isClosed && actualRiderPos != null && (order.status == 'Out for Delivery' || order.rider != null)) {
      markers.add(
        Marker(
          markerId: const MarkerId('rider_live'),
          position: actualRiderPos,
          icon: BitmapDescriptor.defaultMarkerWithHue(BitmapDescriptor.hueAzure),
          infoWindow: InfoWindow(
            title: '${order.rider?.name ?? "Delivery Rider"} (Live GPS)',
            snippet: _liveEtaMinutes != null
                ? 'Arriving in ~$_liveEtaMinutes min'
                : 'En route to your doorstep',
          ),
        ),
      );
    }

    return markers;
  }

  Set<Polyline> _buildMapPolylines(OrderModel order) {
    final polylines = <Polyline>{};

    final storeLat = order.storeLat ?? _defaultStoreLat;
    final storeLng = order.storeLng ?? _defaultStoreLng;
    final custLat = order.deliveryLat ?? _defaultCustLat;
    final custLng = order.deliveryLng ?? _defaultCustLng;
    final riderLat = _riderLat ?? order.rider?.lat;
    final riderLng = _riderLng ?? order.rider?.lng;

    final points = (_livePolylinePoints != null && _livePolylinePoints!.length >= 2)
        ? _livePolylinePoints!
        : <LatLng>[
            LatLng(storeLat, storeLng),
            if (riderLat != null && riderLng != null) LatLng(riderLat, riderLng),
            LatLng(custLat, custLng),
          ];

    polylines.add(
      Polyline(
        polylineId: const PolylineId('order_delivery_route'),
        points: points,
        color: AppColors.primaryMaroon,
        width: 4,
        jointType: JointType.round,
        startCap: Cap.roundCap,
        endCap: Cap.roundCap,
      ),
    );

    return polylines;
  }

  Future<void> _initSocket() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final token = prefs.getString('auth_token') ?? '';
      if (token.isEmpty) {
        if (mounted) _startFallbackPolling();
        return;
      }

      final socketUri = ApiEndpoints.socketUrl;
      debugPrint('[Customer Tracking] Connecting to Socket.IO at $socketUri for order ${widget.orderId}');
      _socket = IO.io(
        socketUri,
        IO.OptionBuilder()
            .setTransports(['websocket', 'polling'])
            .setAuth({'token': token})
            .setExtraHeaders({'Authorization': 'Bearer $token'})
            .enableAutoConnect()
            .enableReconnection()
            .setReconnectionAttempts(999999)
            .setReconnectionDelay(1000)
            .setReconnectionDelayMax(5000)
            .build(),
      );

      _socket?.connect();

      _socket?.onConnect((_) {
        debugPrint('[Customer Tracking] Connected to real-time telemetry socket');
        if (mounted) {
          setState(() => _socketConnected = true);
          _stopFallbackPolling();
          _fetchLiveOrderDetails();
        }
        final targetId = widget.orderId;
        _socket?.emit('join:order', targetId);
        _socket?.emit('join', 'order:$targetId');
        if (_serverOrder?.id != null && _serverOrder!.id.isNotEmpty && _serverOrder!.id != targetId) {
          _socket?.emit('join:order', _serverOrder!.id);
          _socket?.emit('join', 'order:${_serverOrder!.id}');
        }
        if (_serverOrder?.orderId != null && _serverOrder!.orderId.isNotEmpty && _serverOrder!.orderId != targetId) {
          _socket?.emit('join:order', _serverOrder!.orderId);
          _socket?.emit('join', 'order:${_serverOrder!.orderId}');
        }
        try {
          final auth = Provider.of<AuthProvider>(context, listen: false);
          final uId = auth.user?.id;
          if (uId != null && uId.isNotEmpty) {
            _socket?.emit('join:user', uId);
            _socket?.emit('join', 'user:$uId');
          }
        } catch (_) {}
      });

      _socket?.onDisconnect((_) {
        debugPrint('[Customer Tracking] Disconnected from telemetry socket');
        if (mounted) {
          setState(() => _socketConnected = false);
          _startFallbackPolling();
        }
      });

      _socket?.onConnectError((err) {
        debugPrint('[Customer Tracking] Telemetry socket connect error: $err');
        if (mounted) {
          setState(() => _socketConnected = false);
          _startFallbackPolling();
        }
      });

      _socket?.on('rider:location:update', (data) {
        _handleRiderLocationPayload(data);
      });

      _socket?.on('rider:location_changed', (data) {
        _handleRiderLocationPayload(data);
      });

      // Strict Customer Order Isolation: Only re-fetch if this event belongs to THIS customer's order
      void handleTargetedStatusEvent(dynamic data) {
        if (!mounted) return;
        if (data != null && data is Map) {
          final map = Map<String, dynamic>.from(data);
          final eventOrderId = (map['orderId'] ?? map['id'] ?? map['order']?['orderId'] ?? map['order']?['id'])?.toString();
          if (eventOrderId != null && eventOrderId.isNotEmpty) {
            final targetId = widget.orderId;
            final serverId = _serverOrder?.orderId;
            final serverDocId = _serverOrder?.id;
            final isMatch = eventOrderId == targetId ||
                (serverId != null && eventOrderId == serverId) ||
                (serverDocId != null && eventOrderId == serverDocId);
            if (!isMatch) {
              return; // Ignore updates belonging to other customers
            }
          }

          // Immediate local state update from socket payload without waiting for roundtrip
          if (map['order'] != null && map['order'] is Map) {
            try {
              final directOrder = OrderModel.fromJson(Map<String, dynamic>.from(map['order']));
              setState(() {
                _serverOrder = directOrder;
              });
              if (directOrder.status == 'Delivered' || directOrder.status == 'Cancelled') {
                _stopFallbackPolling();
                _socket?.disconnect();
              }
            } catch (_) {}
          }
        }
        _fetchLiveOrderDetails();
      }

      _socket?.on('order:status_updated', handleTargetedStatusEvent);
      _socket?.on('order:status_changed', handleTargetedStatusEvent);

      _socket?.on('orders:refreshed', (data) {
        if (!mounted) return;
        if (data != null && data is Map) {
          final map = Map<String, dynamic>.from(data);
          final eventOrderId = (map['orderId'] ?? map['id'])?.toString();
          if (eventOrderId != null && eventOrderId.isNotEmpty) {
            final targetId = widget.orderId;
            final serverId = _serverOrder?.orderId;
            final serverDocId = _serverOrder?.id;
            if (eventOrderId == targetId ||
                (serverId != null && eventOrderId == serverId) ||
                (serverDocId != null && eventOrderId == serverDocId)) {
              _fetchLiveOrderDetails();
            }
          }
        }
      });
    } catch (e) {
      debugPrint('[Customer Tracking] Socket initialization error: $e');
    }
  }

  List<LatLng> _decodePolyline(String encoded) {
    final List<LatLng> poly = [];
    int index = 0;
    final int len = encoded.length;
    int lat = 0;
    int lng = 0;
    while (index < len) {
      int b;
      int shift = 0;
      int result = 0;
      do {
        b = encoded.codeUnitAt(index++) - 63;
        result |= (b & 0x1f) << shift;
        shift += 5;
      } while (b >= 0x20 && index < len);
      final int dlat = ((result & 1) != 0 ? ~(result >> 1) : (result >> 1));
      lat += dlat;

      shift = 0;
      result = 0;
      if (index < len) {
        do {
          b = encoded.codeUnitAt(index++) - 63;
          result |= (b & 0x1f) << shift;
          shift += 5;
        } while (b >= 0x20 && index < len);
      }
      final int dlng = ((result & 1) != 0 ? ~(result >> 1) : (result >> 1));
      lng += dlng;

      poly.add(LatLng(lat / 1E5, lng / 1E5));
    }
    return poly;
  }

  void _handleRiderLocationPayload(dynamic data) {
    if (data == null || !mounted) return;
    final currentStatus = _serverOrder?.status;
    if (currentStatus == 'Delivered' || currentStatus == 'Cancelled') {
      return;
    }
    try {
      final map = data is Map ? data : Map<String, dynamic>.from(data);
      final lat = (map['latitude'] ?? map['lat'] as num?)?.toDouble();
      final lng = (map['longitude'] ?? map['lng'] as num?)?.toDouble();
      int? eta = (map['etaMinutes'] as num?)?.toInt();
      if (eta == null && map['eta'] is String) {
        final m = RegExp(r'\d+').firstMatch(map['eta'] as String);
        if (m != null) eta = int.tryParse(m.group(0)!);
      }
      final dist = (map['roadDistanceKm'] as num?)?.toDouble();
      final tsStr = map['timestamp']?.toString();
      final encodedPoly = map['polyline']?.toString() ?? '';
      List<LatLng>? decodedPoly;
      if (encodedPoly.isNotEmpty) {
        try {
          final pts = _decodePolyline(encodedPoly);
          if (pts.length >= 2) decodedPoly = pts;
        } catch (_) {}
      }

      setState(() {
        if (lat != null && lng != null && lat != 0.0 && lng != 0.0) {
          _riderLat = lat;
          _riderLng = lng;
          _riderLastUpdatedAt = (tsStr != null && tsStr.isNotEmpty)
              ? tsStr
              : DateTime.now().toIso8601String();
        }
        if (eta != null) _liveEtaMinutes = eta;
        if (dist != null) _liveRoadDistanceKm = dist;
        if (decodedPoly != null) _livePolylinePoints = decodedPoly;
      });

      if (_mapController != null && lat != null && lng != null && lat != 0.0 && lng != 0.0) {
        _mapController?.animateCamera(
          CameraUpdate.newLatLng(LatLng(lat, lng)),
        );
      }
    } catch (e) {
      debugPrint('[Customer Tracking] Payload error: $e');
    }
  }

  Future<void> _openGoogleMapsDirections({double? destLat, double? destLng}) async {
    final lat = destLat ?? _defaultCustLat;
    final lng = destLng ?? _defaultCustLng;
    final uri = Uri.parse('https://www.google.com/maps/dir/?api=1&destination=$lat,$lng&travelmode=two-wheeler');
    try {
      if (await canLaunchUrl(uri)) {
        await launchUrl(uri, mode: LaunchMode.externalApplication);
      } else {
        await launchUrl(uri);
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Opening Google Maps Route to: $lat, $lng')),
        );
      }
    }
  }

  Future<void> _makePhoneCall(String? phone) async {
    if (phone == null || phone.trim().isEmpty) return;
    final cleanPhone = phone.replaceAll(RegExp(r'\s+'), '');
    final uri = Uri(scheme: 'tel', path: cleanPhone);
    try {
      if (await canLaunchUrl(uri)) {
        await launchUrl(uri);
      }
    } catch (e) {
      debugPrint('[OrderTracking] Call error: $e');
    }
  }

  Future<void> _openWhatsApp(String? phone) async {
    if (phone == null || phone.trim().isEmpty) return;
    final cleanDigits = phone.replaceAll(RegExp(r'[^0-9]'), '');
    final formattedNumber = cleanDigits.length == 10 ? '91$cleanDigits' : cleanDigits;
    final uri = Uri.parse('https://wa.me/$formattedNumber');
    try {
      if (await canLaunchUrl(uri)) {
        await launchUrl(uri, mode: LaunchMode.externalApplication);
      } else {
        await launchUrl(uri);
      }
    } catch (e) {
      debugPrint('[OrderTracking] WhatsApp error: $e');
    }
  }

  bool _isScheduledDeliveryToday(OrderModel order) {
    return DeliverySlotDisplay.getRelativeMorningLabel(order) == 'Today';
  }

  Map<String, String> _getEtaDisplayInfo(OrderModel order) {
    final status = order.status;
    final isPickup = order.isPickup;

    if (status == 'Cancelled') {
      return {
        'badge': 'ORDER CANCELLED',
        'title': 'Order Cancelled',
        'sub': order.cancellationReason ?? 'This order was cancelled and inventory has been restocked',
      };
    }

    if (status == 'Delivered') {
      return {
        'badge': 'DELIVERY COMPLETED',
        'title': isPickup ? 'Picked Up' : 'Delivered Fresh',
        'sub': isPickup
            ? 'Collected from ${order.storeName ?? "Store Counter"}'
            : 'Delivered fresh from ${order.storeName ?? "our store"}',
      };
    }

    if (isPickup) {
      if (status == 'Ready') {
        return {
          'badge': 'READY FOR PICKUP',
          'title': 'Ready at Counter',
          'sub': 'Collect at: ${order.storeName != null ? "${order.storeName} Counter" : "Store Counter"}',
        };
      }
      if (status == 'Cutting') {
        return {
          'badge': 'FRESH CUTTING STATION',
          'title': 'Preparing Fresh Cuts',
          'sub': 'Teffes store cutting station: ${order.storeName ?? "Store Counter"}',
        };
      }
      return {
        'badge': 'ORDER PLACED',
        'title': 'Order Placed at Teffes',
        'sub': 'Awaiting store confirmation for pickup at ${order.storeName ?? "Store Counter"}',
      };
    }

    // Delivery Flow
    if (status == 'Out for Delivery') {
      final transitMins = order.remainingTransitMinutes ?? 12;
      final isNearDoorstep = order.etaStage == 'NEAR_DOORSTEP' || transitMins <= 5;

      if (isNearDoorstep) {
        return {
          'badge': 'RIDER IN NEIGHBORHOOD',
          'title': 'Arriving in ~5 min',
          'sub': 'Keep your 4-digit doorstep delivery code ready',
        };
      }

      return {
        'badge': 'RIDER ON THE WAY',
        'title': 'Arriving in $transitMins min',
        'sub': 'Dispatched fresh from ${order.storeName ?? "Teffes store"}',
      };
    }

    String customSlotInfo = '';
    final slot = order.deliverySlot;
    final isMorningSlot = slot != null && (
      slot.toLowerCase().contains('tomorrow') ||
      slot.toLowerCase().contains('next-day') ||
      slot.toLowerCase().contains('09:00 am') ||
      slot.toLowerCase().contains('today by 09:00 am') ||
      order.etaStage == 'SCHEDULED_NEXT_DAY' ||
      order.etaStage == 'SCHEDULED_SAME_DAY'
    );
    if (slot != null && slot.isNotEmpty && !isMorningSlot) {
      final s = slot.toLowerCase();
      final isGeneric = (s.contains('min express') || s.contains('min delivery') || s == 'delivery' || s == 'pickup' || s == 'standard') && !s.contains('am') && !s.contains('pm');
      if (!isGeneric && (s.contains('am') || s.contains('pm') || RegExp(r'\d{1,2}:\d{2}').hasMatch(s))) {
        customSlotInfo = DeliverySlotDisplay.formatOrderDeliverySlot(order);
      }
    }

    if (status == 'Ready') {
      final String readySub = isMorningSlot
          ? 'Scheduled: ${DeliverySlotDisplay.getRelativeMorningLabel(order)} by 09:00 AM • Ready for rider'
          : customSlotInfo.isNotEmpty
              ? 'Slot: $customSlotInfo • Package ready for rider'
              : 'Package ready for rider pickup';
      return {
        'badge': 'FRESH MEAT CUT & PACKED',
        'title': 'Packed & Sealed Fresh',
        'sub': readySub,
      };
    } else if (status == 'Cutting') {
      final String cuttingSub = isMorningSlot
          ? 'Scheduled: ${DeliverySlotDisplay.getRelativeMorningLabel(order)} by 09:00 AM • Preparing cuts'
          : customSlotInfo.isNotEmpty
              ? 'Slot: $customSlotInfo • Preparing fresh cuts'
              : 'Teffes store team is preparing fresh cuts';
      return {
        'badge': 'ORDER CONFIRMED',
        'title': 'Order Confirmed & Preparing',
        'sub': cuttingSub,
      };
    }

    // Pending: Check if user booked a specific hour slot or next-day scheduled
    if (isMorningSlot) {
      final dayLabel = DeliverySlotDisplay.getRelativeMorningLabel(order);
      return {
        'badge': 'SCHEDULED DELIVERY',
        'title': 'Deliver $dayLabel by 9:00 AM',
        'sub': 'Order Placed at Teffes • Fresh morning delivery scheduled',
      };
    }

    return {
      'badge': 'ORDER PLACED',
      'title': customSlotInfo.isNotEmpty ? 'Delivery Slot: $customSlotInfo' : 'Order Placed at Teffes',
      'sub': 'Awaiting store confirmation & preparation at ${order.storeName ?? "Teffes Store"}',
    };
  }

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<AuthProvider>();

    final OrderModel? localMatched = auth.myOrders.where(
      (o) => o.orderId == widget.orderId || o.id == widget.orderId,
    ).isNotEmpty
        ? auth.myOrders.firstWhere((o) => o.orderId == widget.orderId || o.id == widget.orderId)
        : null;

    final order = _serverOrder ?? localMatched;

    if (order == null) {
      return Scaffold(
        backgroundColor: AppColors.surfacePorcelain,
        appBar: AppBar(
          title: Text('Track Order #${widget.orderId}'),
          leading: IconButton(
            icon: const Icon(Icons.arrow_back_ios_new_rounded, size: 18),
            onPressed: () => Navigator.pop(context),
          ),
        ),
        body: Center(
          child: _isRefreshing
              ? const CircularProgressIndicator(color: AppColors.primaryMaroon)
              : Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    const Icon(Icons.receipt_long_rounded, size: 54, color: AppColors.textMuted),
                    const SizedBox(height: 12),
                    Text(
                      'Order #${widget.orderId} not found',
                      style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 16),
                    ),
                    const SizedBox(height: 8),
                    const Text('Unable to load order details from server.', style: TextStyle(color: AppColors.textMuted)),
                  ],
                ),
        ),
      );
    }

    final status = order.status;
    final isDelivered = status == 'Delivered';
    final isCancelled = status == 'Cancelled';
    final isRiderAssigned = order.rider != null && (order.rider?.name?.trim().isNotEmpty == true);
    final isRiderDispatched = isRiderAssigned && ['Ready', 'Out for Delivery'].contains(status);
    final canCancelOrder = !['Ready', 'Out for Delivery', 'Delivered', 'Cancelled'].contains(status);
    final etaInfo = _getEtaDisplayInfo(order);

    return Scaffold(
      backgroundColor: AppColors.surfacePorcelain,
      appBar: AppBar(
        title: Text('Track Order #${order.orderId}'),
        leading: IconButton(
          icon: const Icon(Icons.arrow_back_ios_new_rounded, size: 18),
          onPressed: () => Navigator.pop(context),
        ),
        actions: [
          IconButton(
            icon: _isRefreshing
                ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2, color: AppColors.primaryMaroon))
                : const Icon(Icons.sync_rounded, color: AppColors.primaryMaroon),
            tooltip: 'Sync Live Status from Store Admin',
            onPressed: _fetchLiveOrderDetails,
          ),
          if (!isDelivered && !isCancelled)
            IconButton(
              icon: const Icon(Icons.map_rounded, color: AppColors.primaryMaroon),
              tooltip: 'Google Maps Route',
              onPressed: _openGoogleMapsDirections,
            ),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: _fetchLiveOrderDetails,
        color: AppColors.primaryMaroon,
        child: SingleChildScrollView(
          padding: EdgeInsets.fromLTRB(AppDimensions.spaceMd, AppDimensions.spaceMd, AppDimensions.spaceMd, AppDimensions.spaceMd + MediaQuery.of(context).viewPadding.bottom),
          physics: const AlwaysScrollableScrollPhysics(parent: BouncingScrollPhysics()),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // 1. Live ETA & Status Banner
              Container(
                padding: const EdgeInsets.all(AppDimensions.spaceMd),
                decoration: BoxDecoration(
                  color: isCancelled
                      ? Colors.red.shade50
                      : status == 'Delivered'
                          ? AppColors.hygieneLight
                          : (status == 'Out for Delivery' && (order.remainingTransitMinutes ?? 12) <= 5)
                              ? const Color(0xFFFFF7ED)
                              : status == 'Cutting'
                                  ? Colors.amber.shade50
                                  : AppColors.deliveryAmberBg,
                  borderRadius: AppDimensions.roundedLg,
                  border: Border.all(
                    color: isCancelled
                        ? Colors.red.shade200
                        : status == 'Delivered'
                            ? AppColors.hygieneDark.withOpacity(0.3)
                            : (status == 'Out for Delivery' && (order.remainingTransitMinutes ?? 12) <= 5)
                                ? const Color(0xFFFDBA74)
                                : AppColors.deliveryAmber.withOpacity(0.3),
                  ),
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              Container(
                                width: 8,
                                height: 8,
                                decoration: BoxDecoration(
                                  color: isCancelled
                                      ? Colors.red.shade700
                                      : status == 'Delivered'
                                          ? AppColors.hygieneDark
                                          : (status == 'Out for Delivery' && (order.remainingTransitMinutes ?? 12) <= 5)
                                              ? const Color(0xFFEA580C)
                                              : Colors.amber.shade800,
                                  shape: BoxShape.circle,
                                ),
                              ),
                              const SizedBox(width: 6),
                              Text(
                                etaInfo['badge']!,
                                style: TextStyle(
                                  fontSize: 10.5,
                                  fontWeight: FontWeight.w800,
                                  color: isCancelled
                                      ? Colors.red.shade800
                                      : status == 'Delivered'
                                          ? AppColors.hygieneDark
                                          : (status == 'Out for Delivery' && (order.remainingTransitMinutes ?? 12) <= 5)
                                              ? const Color(0xFFC2410C)
                                              : AppColors.deliveryAmber,
                                  letterSpacing: 0.5,
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 3),
                          Text(
                            etaInfo['title']!,
                            style: TextStyle(
                              fontSize: 22,
                              fontWeight: FontWeight.w900,
                              color: isCancelled
                                  ? Colors.red.shade900
                                  : status == 'Delivered'
                                      ? AppColors.hygieneDark
                                      : (status == 'Out for Delivery' && (order.remainingTransitMinutes ?? 12) <= 5)
                                          ? const Color(0xFF9A3412)
                                          : const Color(0xFF78350F),
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            etaInfo['sub']!,
                            style: TextStyle(
                              fontSize: 11.5,
                              color: isCancelled
                                  ? Colors.red.shade700
                                  : status == 'Delivered'
                                      ? AppColors.hygieneDark
                                      : (status == 'Out for Delivery' && (order.remainingTransitMinutes ?? 12) <= 5)
                                          ? const Color(0xFFC2410C)
                                          : Colors.amber.shade900,
                            ),
                          ),
                          if (order.isStoreDirect) ...[
                            const SizedBox(height: 6),
                            Container(
                              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                              decoration: BoxDecoration(
                                color: const Color(0xFFD1FAE5),
                                borderRadius: BorderRadius.circular(6),
                                border: Border.all(color: const Color(0xFFA7F3D0)),
                              ),
                              child: const Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Icon(Icons.storefront_rounded, size: 13, color: Color(0xFF065F46)),
                                  SizedBox(width: 4),
                                  Text(
                                    'Direct Store Order • Managed by Hub',
                                    style: TextStyle(
                                      fontSize: 10,
                                      fontWeight: FontWeight.w800,
                                      color: Color(0xFF065F46),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ],
                      ),
                    ),
                    Container(
                      width: 48,
                      height: 48,
                      decoration: BoxDecoration(
                        color: isCancelled
                            ? Colors.red.shade100
                            : status == 'Delivered'
                                ? AppColors.hygieneLight
                                : (status == 'Out for Delivery' && (order.remainingTransitMinutes ?? 12) <= 5)
                                    ? const Color(0xFFFFEDD5)
                                    : AppColors.deliveryAmber.withOpacity(0.2),
                        shape: BoxShape.circle,
                      ),
                      child: Icon(
                        isCancelled
                            ? Icons.cancel_rounded
                            : status == 'Delivered'
                                ? Icons.check_circle_rounded
                                : status == 'Cutting'
                                    ? Icons.content_cut_rounded
                                    : (status == 'Out for Delivery' && (order.remainingTransitMinutes ?? 12) <= 5)
                                        ? Icons.near_me_rounded
                                        : order.isPickup
                                            ? Icons.storefront_rounded
                                            : Icons.two_wheeler_rounded,
                        color: isCancelled
                            ? Colors.red.shade700
                            : status == 'Delivered'
                                ? AppColors.hygieneDark
                                : (status == 'Out for Delivery' && (order.remainingTransitMinutes ?? 12) <= 5)
                                    ? const Color(0xFFEA580C)
                                    : AppColors.deliveryAmber,
                        size: 26,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: AppDimensions.spaceMd),

              // 4-Digit Delivery Code Card (for customer to share with rider at doorstep)
              if (!isDelivered &&
                  !isCancelled &&
                  order.deliveryOtp != null &&
                  order.deliveryOtp!.trim().isNotEmpty &&
                  !order.isPickup &&
                  (status == 'Out for Delivery' || isRiderDispatched)) ...[
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
                  decoration: BoxDecoration(
                    color: const Color(0xFFFEF3C7),
                    borderRadius: AppDimensions.roundedLg,
                    border: Border.all(color: const Color(0xFFFDE68A), width: 1.5),
                    boxShadow: [
                      BoxShadow(
                        color: Colors.amber.withOpacity(0.15),
                        blurRadius: 8,
                        offset: const Offset(0, 3),
                      ),
                    ],
                  ),
                  child: Row(
                    children: [
                      Container(
                        padding: const EdgeInsets.all(10),
                        decoration: const BoxDecoration(
                          color: Color(0xFFD97706),
                          shape: BoxShape.circle,
                        ),
                        child: const Icon(Icons.pin_rounded, color: Colors.white, size: 20),
                      ),
                      const SizedBox(width: 14),
                      const Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'Doorstep Delivery OTP',
                              style: TextStyle(fontWeight: FontWeight.w800, fontSize: 13, color: Color(0xFF92400E)),
                            ),
                            SizedBox(height: 3),
                            Text(
                              'Share this 4-digit code with your rider upon arrival to confirm delivery',
                              style: TextStyle(fontSize: 11, color: Color(0xFFB45309), height: 1.2),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 8),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                        decoration: BoxDecoration(
                          color: Colors.white,
                          borderRadius: BorderRadius.circular(10),
                          border: Border.all(color: const Color(0xFFF59E0B), width: 1.5),
                          boxShadow: [
                            BoxShadow(
                              color: Colors.amber.withOpacity(0.2),
                              blurRadius: 4,
                              offset: const Offset(0, 2),
                            ),
                          ],
                        ),
                        child: Text(
                          order.deliveryOtp!,
                          style: const TextStyle(
                            fontSize: 20,
                            fontWeight: FontWeight.w900,
                            letterSpacing: 4,
                            color: Color(0xFF92400E),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: AppDimensions.spaceMd),
              ],

              // 2. Interactive Google Maps Live Tracking Card (Only when dispatched)
              if (isCancelled)
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(20),
                  decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius: AppDimensions.roundedLg,
                    border: Border.all(color: Colors.red.shade200),
                    boxShadow: AppDimensions.cardShadow,
                  ),
                  child: Column(
                    children: [
                      Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: Colors.red.shade50,
                          shape: BoxShape.circle,
                        ),
                        child: Icon(Icons.cancel_outlined, color: Colors.red.shade700, size: 36),
                      ),
                      const SizedBox(height: 12),
                      const Text(
                        'Order Cancelled',
                        style: TextStyle(fontWeight: FontWeight.w900, fontSize: 16, color: Colors.black87),
                      ),
                      const SizedBox(height: 6),
                      Text(
                        order.cancellationReason ?? 'This order has been cancelled. Any prepaid amount has been refunded to your wallet.',
                        textAlign: TextAlign.center,
                        style: const TextStyle(fontSize: 12, color: AppColors.textSecondary, height: 1.4),
                      ),
                    ],
                  ),
                )
              else if (isDelivered)
                const SizedBox.shrink()
              else if (isRiderDispatched)
                Container(
                height: 250,
                decoration: BoxDecoration(
                  color: const Color(0xFFF1F5F9),
                  borderRadius: AppDimensions.roundedLg,
                  border: Border.all(color: AppColors.borderHairline),
                  boxShadow: AppDimensions.cardShadow,
                ),
                child: ClipRRect(
                  borderRadius: AppDimensions.roundedLg,
                  child: Stack(
                    children: [
                      // Google Maps Platform View
                      GoogleMap(
                        initialCameraPosition: CameraPosition(
                          target: LatLng(
                            _riderLat ?? order.deliveryLat ?? _defaultStoreLat,
                            _riderLng ?? order.deliveryLng ?? _defaultStoreLng,
                          ),
                          zoom: 13.5,
                        ),
                        markers: _buildMapMarkers(order),
                        polylines: _buildMapPolylines(order),
                        myLocationButtonEnabled: false,
                        zoomControlsEnabled: false,
                        mapToolbarEnabled: false,
                        compassEnabled: true,
                        onMapCreated: (controller) {
                          _mapController = controller;
                        },
                      ),

                      // Top Left Telemetry Status & Socket.IO Indicator
                      Positioned(
                        top: 10,
                        left: 10,
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                          decoration: BoxDecoration(
                            color: Colors.white.withOpacity(0.95),
                            borderRadius: BorderRadius.circular(8),
                            border: Border.all(color: AppColors.borderHairline),
                            boxShadow: const [BoxShadow(color: Colors.black12, blurRadius: 4)],
                          ),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Container(
                                width: 8,
                                height: 8,
                                decoration: BoxDecoration(
                                  color: OrderTrackingScreen.resolveActualRiderPosition(
                                                liveLat: _riderLat,
                                                liveLng: _riderLng,
                                                orderRiderLat: order.rider?.lat,
                                                orderRiderLng: order.rider?.lng,
                                              ) !=
                                              null &&
                                          _socketConnected
                                      ? AppColors.hygieneEmerald
                                      : Colors.amber.shade700,
                                  shape: BoxShape.circle,
                                ),
                              ),
                              const SizedBox(width: 6),
                              Text(
                                () {
                                  final hasPos = OrderTrackingScreen.resolveActualRiderPosition(
                                        liveLat: _riderLat,
                                        liveLng: _riderLng,
                                        orderRiderLat: order.rider?.lat,
                                        orderRiderLng: order.rider?.lng,
                                      ) !=
                                      null;
                                  if (!hasPos) {
                                    return 'Waiting for Rider GPS…';
                                  }
                                  String? gpsTime;
                                  final tsRaw = _riderLastUpdatedAt ?? order.rider?.lastLocationUpdatedAt;
                                  if (tsRaw != null && tsRaw.isNotEmpty) {
                                    final dt = DateTime.tryParse(tsRaw)?.toLocal();
                                    if (dt != null) {
                                      final h = dt.hour % 12 == 0 ? 12 : dt.hour % 12;
                                      final m = dt.minute.toString().padLeft(2, '0');
                                      final ap = dt.hour >= 12 ? 'pm' : 'am';
                                      gpsTime = '$h:$m $ap';
                                    }
                                  }
                                  if (status == 'Out for Delivery') {
                                    final etaTxt = '${_liveEtaMinutes ?? order.remainingTransitMinutes ?? 12} min';
                                    return gpsTime != null
                                        ? 'Live GPS ($gpsTime) · $etaTxt'
                                        : 'Live GPS · $etaTxt';
                                  }
                                  return gpsTime != null
                                      ? 'Live Order · $status ($gpsTime)'
                                      : 'Live Order · $status';
                                }(),
                                style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 10, color: AppColors.textPrimary),
                              ),
                            ],
                          ),
                        ),
                      ),

                      // Bottom Left Live Road Distance Pill (Google Routes API)
                      if (_liveRoadDistanceKm != null && status == 'Out for Delivery')
                        Positioned(
                          bottom: 10,
                          left: 10,
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                            decoration: BoxDecoration(
                              color: AppColors.primaryMaroon.withOpacity(0.92),
                              borderRadius: BorderRadius.circular(6),
                              boxShadow: const [BoxShadow(color: Colors.black26, blurRadius: 4)],
                            ),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                const Icon(Icons.two_wheeler_rounded, color: Colors.white, size: 13),
                                const SizedBox(width: 4),
                                Text(
                                  '${_liveRoadDistanceKm!.toStringAsFixed(1)} km away',
                                  style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 10, color: Colors.white),
                                ),
                              ],
                            ),
                          ),
                        ),

                      // Bottom Right External Navigation Action
                      Positioned(
                        bottom: 10,
                        right: 10,
                        child: ElevatedButton.icon(
                          style: ElevatedButton.styleFrom(
                            backgroundColor: Colors.white,
                            foregroundColor: AppColors.primaryMaroon,
                            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                            elevation: 3,
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
                          ),
                          icon: const Icon(Icons.directions_rounded, size: 14, color: AppColors.primaryMaroon),
                          label: const Text('Google Maps', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 10.5)),
                          onPressed: () => _openGoogleMapsDirections(
                            destLat: order.deliveryLat ?? _defaultCustLat,
                            destLng: order.deliveryLng ?? _defaultCustLng,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              )
              else
                // Teffes Store Fresh Meat Preparation Card (Shown before rider dispatch)
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(18),
                  decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius: AppDimensions.roundedLg,
                    border: Border.all(color: const Color(0xFFFDE68A)),
                    boxShadow: AppDimensions.cardShadow,
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Container(
                            padding: const EdgeInsets.all(10),
                            decoration: BoxDecoration(
                              color: Colors.amber.shade100,
                              shape: BoxShape.circle,
                            ),
                            child: Icon(
                              status == 'Cutting' ? Icons.content_cut_rounded : Icons.storefront_rounded,
                              color: Colors.amber.shade900,
                              size: 24,
                            ),
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  status == 'Cutting'
                                      ? 'Preparing Fresh Cuts at Teffes Store'
                                      : 'Order Received at Teffes Store',
                                  style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  order.storeName != null
                                      ? (order.storeName!.endsWith('Store') ? order.storeName! : '${order.storeName} Store')
                                      : 'Teffes Local Store',
                                  style: const TextStyle(fontSize: 12, color: AppColors.textSecondary, fontWeight: FontWeight.w500),
                                ),
                              ],
                            ),
                          ),
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                            decoration: BoxDecoration(
                              color: AppColors.hygieneLight,
                              borderRadius: BorderRadius.circular(6),
                            ),
                            child: const Text('', style: TextStyle(fontSize: 10, fontWeight: FontWeight.bold, color: AppColors.hygieneDark)),
                          ),
                        ],
                      ),
                      const SizedBox(height: 14),
                      Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: const Color(0xFFF8FAFC),
                          borderRadius: BorderRadius.circular(10),
                          border: Border.all(color: const Color(0xFFE2E8F0)),
                        ),
                        child: Row(
                          children: [
                            const Icon(Icons.info_outline_rounded, size: 16, color: Color(0xFF64748B)),
                            const SizedBox(width: 8),
                            Expanded(
                              child: Text(
                                status == 'Cutting'
                                    ? 'Fresh meat is being cut cleanly on a sanitized block. Once packed, a delivery partner will be assigned and live tracking will start.'
                                    : (order.deliverySlot?.toLowerCase().contains('tomorrow') == true ||
                                        order.deliverySlot?.toLowerCase().contains('09:00 am') == true ||
                                        order.etaStage == 'SCHEDULED_NEXT_DAY' ||
                                        order.etaStage == 'SCHEDULED_SAME_DAY')
                                         ? (() {
                                             final lbl = DeliverySlotDisplay.getRelativeMorningLabel(order);
                                             final whenStr = lbl == 'Today'
                                                 ? 'today morning'
                                                 : lbl == 'Tomorrow'
                                                     ? 'tomorrow morning'
                                                     : 'on $lbl morning';
                                             return 'Your order is placed. Teffes store team will prepare fresh cuts $whenStr by 9:00 AM.';
                                           })()
                                        : 'Your order is placed at the store. Teffes store team will review and confirm shortly before cutting begins.',
                                style: const TextStyle(fontSize: 11.5, color: Color(0xFF475569), height: 1.35),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              if (!isDelivered) const SizedBox(height: AppDimensions.spaceMd),

              // 3. Contact Card (Store Counter for Pickup vs Rider for Delivery)
              if (!isCancelled)
                order.isPickup
                    ? Container(
                        padding: const EdgeInsets.all(AppDimensions.spaceMd),
                        decoration: BoxDecoration(
                          color: Colors.white,
                          borderRadius: AppDimensions.roundedLg,
                          border: Border.all(color: const Color(0xFFFDE68A)),
                          boxShadow: AppDimensions.cardShadow,
                        ),
                        child: Row(
                          children: [
                            Container(
                              padding: const EdgeInsets.all(10),
                              decoration: const BoxDecoration(
                                color: Color(0xFFFEF3C7),
                                shape: BoxShape.circle,
                              ),
                              child: const Icon(Icons.storefront_rounded, color: Color(0xFFB45309), size: 24),
                            ),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    '${order.storeName != null ? "${order.storeName} Counter" : "Store Takeaway Counter"}',
                                    style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13.5),
                                  ),
                                  const SizedBox(height: 2),
                                  Text(
                                    '${order.storeAddress ?? "Store Counter, Ranchi"} • Open till 09:00 PM',
                                    style: const TextStyle(fontSize: 11, color: AppColors.textSecondary),
                                  ),
                                ],
                              ),
                            ),
                            IconButton(
                              icon: const Icon(Icons.phone_in_talk_rounded, color: AppColors.primaryMaroon),
                              onPressed: () {
                                ScaffoldMessenger.of(context).showSnackBar(
                                  SnackBar(content: Text('Calling ${order.storeName ?? "Store Counter"} at +91 94311 88200...')),
                                );
                              },
                            ),
                          ],
                        ),
                      )
                    : isRiderDispatched
                        ? Container(
                            padding: const EdgeInsets.all(AppDimensions.spaceMd),
                            decoration: BoxDecoration(
                              color: Colors.white,
                              borderRadius: AppDimensions.roundedLg,
                              border: Border.all(color: AppColors.borderHairline),
                              boxShadow: AppDimensions.cardShadow,
                            ),
                            child: Row(
                              children: [
                                CircleAvatar(
                                  radius: 22,
                                  backgroundColor: const Color(0xFF941717).withOpacity(0.1),
                                  child: const Icon(Icons.two_wheeler_rounded, color: AppColors.primaryMaroon),
                                ),
                                const SizedBox(width: 12),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        order.rider?.name ?? 'Store Express Rider',
                                        style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14),
                                      ),
                                      const SizedBox(height: 2),
                                      Text(
                                        '${order.rider?.vehicle ?? "Insulated Fleet Partner"} • ${(order.rider?.rating ?? "4.9").replaceAll("★", "").trim()} ★',
                                        style: const TextStyle(fontSize: 11.5, color: AppColors.textSecondary),
                                      ),
                                    ],
                                  ),
                                ),
                                if (order.rider?.phone != null && order.rider!.phone!.trim().isNotEmpty) ...[
                                  IconButton(
                                    icon: const Icon(Icons.phone_in_talk_rounded, color: AppColors.primaryMaroon),
                                    tooltip: 'Call Rider',
                                    onPressed: () => _makePhoneCall(order.rider!.phone),
                                  ),
                                  IconButton(
                                    icon: const Icon(Icons.chat_rounded, color: Color(0xFF25D366)),
                                    tooltip: 'WhatsApp Rider',
                                    onPressed: () => _openWhatsApp(order.rider!.phone),
                                  ),
                                ],
                              ],
                            ),
                          )
                        : Container(
                            padding: const EdgeInsets.all(AppDimensions.spaceMd),
                            decoration: BoxDecoration(
                              color: Colors.white,
                              borderRadius: AppDimensions.roundedLg,
                              border: Border.all(color: AppColors.borderHairline),
                              boxShadow: AppDimensions.cardShadow,
                            ),
                            child: Row(
                              children: [
                                CircleAvatar(
                                  radius: 22,
                                  backgroundColor: AppColors.surfaceSubtle,
                                  child: const Icon(Icons.two_wheeler_rounded, color: AppColors.textSecondary),
                                ),
                                const SizedBox(width: 12),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      const Text(
                                        'Delivery Fleet Partner',
                                        style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14),
                                      ),
                                      const SizedBox(height: 2),
                                      Text(
                                        'Will be assigned after cutting & packing is completed',
                                        style: TextStyle(fontSize: 11.5, color: Colors.amber.shade900, fontWeight: FontWeight.w500),
                                      ),
                                    ],
                                  ),
                                ),
                                Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                                  decoration: BoxDecoration(
                                    color: Colors.amber.shade50,
                                    borderRadius: BorderRadius.circular(6),
                                    border: Border.all(color: Colors.amber.shade200),
                                  ),
                                  child: Text(
                                    'Awaiting Dispatch',
                                    style: TextStyle(fontSize: 10, fontWeight: FontWeight.w700, color: Colors.amber.shade900),
                                  ),
                                ),
                              ],
                            ),
                          ),
              const SizedBox(height: AppDimensions.spaceMd),

              // 4. Exact Timeline Steps Matching Website
              Container(
                padding: const EdgeInsets.all(AppDimensions.spaceMd),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: AppDimensions.roundedLg,
                  border: Border.all(color: AppColors.borderHairline),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text(
                          order.isPickup ? 'Store Takeaway Timeline' : 'Live Order Timeline',
                          style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13.5),
                        ),
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                          decoration: BoxDecoration(
                            color: AppColors.hygieneLight,
                            borderRadius: BorderRadius.circular(4),
                          ),
                          child: const Text('Live Sync with Store Admin', style: TextStyle(fontSize: 9.5, color: AppColors.hygieneDark, fontWeight: FontWeight.bold)),
                        ),
                      ],
                    ),
                    const SizedBox(height: 14),

                    // Step 1: Order Placed vs Order Confirmed
                    _buildDynamicTimelineStep(
                      stepNumber: 1,
                      title: ['Cutting', 'Ready', 'Out for Delivery', 'Delivered'].contains(status)
                          ? 'Order Confirmed'
                          : 'Order Placed',
                      desc: ['Cutting', 'Ready', 'Out for Delivery', 'Delivered'].contains(status)
                          ? (order.isPickup
                              ? 'Verified for counter pickup at ${order.storeName ?? "Store Counter"}'
                              : 'Verified by Teffes store manager')
                          : (order.isPickup
                              ? 'Received by Teffes store takeaway counter'
                              : 'Sent to Teffes store team'),
                      isCompleted: ['Cutting', 'Ready', 'Out for Delivery', 'Delivered'].contains(status),
                      isActive: status == 'Pending',
                      showLine: true,
                    ),

                    // Step 2: Teffes Store Preparing Meat / Fresh Meat Cut & Packed
                    _buildDynamicTimelineStep(
                      stepNumber: 2,
                      title: status == 'Cutting' ? 'Teffes Store Preparing Meat' : 'Fresh Meat Cut & Packed',
                      desc: status == 'Cutting'
                          ? 'Clean preparation on sanitized cutting block in progress'
                          : status == 'Ready'
                              ? 'Cleanly cut upon order & sealed in insulated pack'
                              : ['Out for Delivery', 'Delivered'].contains(status)
                                  ? 'Cleanly cut upon order & sealed fresh'
                                  : 'Next up: Order preparation',
                      isCompleted: ['Out for Delivery', 'Delivered'].contains(status),
                      isActive: status == 'Cutting' || status == 'Ready',
                      showLine: true,
                    ),

                    // Step 3: Out for Express Delivery vs Ready at Store Counter
                    order.isPickup
                        ? _buildDynamicTimelineStep(
                            stepNumber: 3,
                            title: 'Ready at Store Counter',
                            desc: status == 'Ready'
                                ? 'Your fresh cuts are packed and waiting at the takeaway counter!'
                                : status == 'Delivered'
                                    ? 'Order picked up from store counter'
                                    : 'Awaiting cutting completion',
                            isCompleted: status == 'Delivered',
                            isActive: status == 'Ready',
                            showLine: true,
                          )
                        : _buildDynamicTimelineStep(
                            stepNumber: 3,
                            title: 'Out for Express Delivery',
                            desc: status == 'Out for Delivery'
                                ? ((order.remainingTransitMinutes ?? 12) <= 5
                                    ? 'Rider in neighborhood with insulated box'
                                    : 'Rider is on the way (arriving in ${order.remainingTransitMinutes ?? 12} min)')
                                : status == 'Delivered'
                                    ? 'Dispatched & safely reached your address'
                                    : isRiderAssigned
                                        ? 'Assigned to ${order.rider?.name ?? "rider"} from ${order.storeName ?? "our store"}'
                                        : 'Will be assigned to delivery fleet once cut & packed',
                            isCompleted: status == 'Delivered',
                            isActive: status == 'Out for Delivery',
                            showLine: true,
                          ),

                    // Step 4: Delivered to Doorstep vs Collected by Customer
                    _buildDynamicTimelineStep(
                      stepNumber: 4,
                      title: order.isPickup ? 'Handed Over at Store Counter' : 'Delivered to Doorstep',
                      desc: status == 'Delivered'
                          ? (order.isPickup ? 'Collected fresh at store counter' : 'Handed over fresh & verified')
                          : order.isPickup
                              ? 'Show Order #${order.orderId} at the store counter'
                              : 'Temperature-controlled doorstep delivery',
                      isCompleted: status == 'Delivered',
                      isActive: false,
                      showLine: false,
                    ),
                  ],
                ),
              ),
              const SizedBox(height: AppDimensions.spaceMd),

              // 5. Order Cuts Breakdown (Dynamic data for THIS specific order)
              Container(
                padding: const EdgeInsets.all(AppDimensions.spaceMd),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: AppDimensions.roundedLg,
                  border: Border.all(color: AppColors.borderHairline),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text('Order Cuts (${order.items.length} item(s))', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13.5)),
                        Text(
                          CurrencyFormatter.format(order.amount),
                          style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 14, color: AppColors.primaryMaroon),
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    ...order.items.map((item) {
                      return Padding(
                        padding: const EdgeInsets.symmetric(vertical: 3),
                        child: Row(
                          children: [
                            const Icon(Icons.check_circle_outline_rounded, size: 14, color: AppColors.hygieneEmerald),
                            const SizedBox(width: 8),
                            Expanded(
                              child: Text(
                                "${item['quantity'] ?? 1}x ${item['name'] ?? 'Artisanal Cut'} (${item['weight'] ?? item['netWeight'] ?? '500g'})",
                                style: const TextStyle(fontSize: 12, color: AppColors.textPrimary, fontWeight: FontWeight.w500),
                              ),
                            ),
                            if (item['price'] != null)
                              Text(
                                CurrencyFormatter.format((item['price'] as num).toDouble()),
                                style: const TextStyle(fontSize: 12, fontWeight: FontWeight.bold),
                              ),
                          ],
                        ),
                      );
                    }),
                    if (order.discountAmount != null && order.discountAmount! > 0) ...[
                      const SizedBox(height: 6),
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Row(
                            children: [
                              const Icon(Icons.loyalty_rounded, size: 14, color: AppColors.hygieneEmerald),
                              const SizedBox(width: 6),
                              Text(
                                order.manualDiscount != null && order.manualDiscount! > 0
                                    ? 'Store Discount Applied:'
                                    : 'Discount Applied:',
                                style: const TextStyle(fontSize: 12, color: AppColors.hygieneEmerald, fontWeight: FontWeight.w700),
                              ),
                            ],
                          ),
                          Text(
                            '- ${CurrencyFormatter.format(order.discountAmount!)}',
                            style: const TextStyle(fontSize: 12, color: AppColors.hygieneEmerald, fontWeight: FontWeight.w800),
                          ),
                        ],
                      ),
                    ],
                    if (order.isModified || (order.modificationReason != null && order.modificationReason!.trim().isNotEmpty)) ...[
                      const SizedBox(height: 8),
                      Container(
                        width: double.infinity,
                        padding: const EdgeInsets.all(9),
                        decoration: BoxDecoration(
                          color: const Color(0xFFFEF3C7),
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(color: const Color(0xFFF59E0B).withValues(alpha: 0.4)),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Row(
                              children: [
                                Icon(Icons.edit_note_rounded, size: 16, color: Color(0xFF92400E)),
                                SizedBox(width: 4),
                                Expanded(
                                  child: Text(
                                    'Revised Order (Weight/Quantity Adjusted)',
                                    style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.bold, color: Color(0xFF92400E)),
                                  ),
                                ),
                              ],
                            ),
                            if (order.modificationReason != null && order.modificationReason!.trim().isNotEmpty) ...[
                              const SizedBox(height: 4),
                              Text(
                                'Reason: ${order.modificationReason}',
                                style: const TextStyle(fontSize: 11, color: Color(0xFF78350F), fontWeight: FontWeight.w600),
                              ),
                            ],
                            if (order.additionalAmountDue != null && order.additionalAmountDue! > 0) ...[
                              const SizedBox(height: 4),
                              Text(
                                'Extra to collect: ${CurrencyFormatter.format(order.additionalAmountDue!)} on delivery',
                                style: const TextStyle(fontSize: 11, color: Color(0xFF065F46), fontWeight: FontWeight.bold),
                              ),
                            ],
                          ],
                        ),
                      ),
                    ],
                    const SizedBox(height: 8),
                    const Divider(height: 1, color: AppColors.borderHairline),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        const Icon(Icons.location_on_rounded, size: 14, color: AppColors.textMuted),
                        const SizedBox(width: 6),
                        Expanded(
                          child: Text(
                            order.deliveryAddress ?? 'Ranchi',
                            style: const TextStyle(fontSize: 11.5, color: AppColors.textMuted),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 24),

              // 6. Back Button
              SizedBox(
                width: double.infinity,
                child: ElevatedButton(
                  style: ElevatedButton.styleFrom(
                    backgroundColor: AppColors.primaryMaroon,
                    padding: const EdgeInsets.symmetric(vertical: 14),
                  ),
                  onPressed: () => Navigator.of(context).popUntil((route) => route.isFirst),
                  child: const Text('Back to Home', style: TextStyle(fontWeight: FontWeight.w800, color: Colors.white)),
                ),
              ),

              // 7. Cancel Order Action (Customer can cancel before dispatch)
              if (canCancelOrder) ...[
                const SizedBox(height: 12),
                SizedBox(
                  width: double.infinity,
                  child: OutlinedButton.icon(
                    style: OutlinedButton.styleFrom(
                      foregroundColor: Colors.red.shade700,
                      side: BorderSide(color: Colors.red.shade300, width: 1.5),
                      padding: const EdgeInsets.symmetric(vertical: 13),
                      shape: RoundedRectangleBorder(borderRadius: AppDimensions.roundedMd),
                    ),
                    icon: _isCancelling
                        ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.red))
                        : const Icon(Icons.cancel_outlined, size: 18),
                    label: Text(
                      _isCancelling ? 'Cancelling Order...' : 'Cancel Order',
                      style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14),
                    ),
                    onPressed: _isCancelling ? null : () => _cancelOrder(order),
                  ),
                ),
              ],

              // 8. Return / Exchange Section (Delivered orders)
              if (status == 'Delivered') ...[
                const SizedBox(height: 12),
                if (order.returnStatus != null) ...[
                  // Return Status Card with 4-Digit Reverse Pickup OTP
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.all(16),
                    decoration: BoxDecoration(
                      color: order.returnStatus == 'Completed'
                          ? AppColors.hygieneLight
                          : order.returnStatus == 'Rejected'
                              ? Colors.red.shade50
                              : const Color(0xFFFEF3C7),
                      borderRadius: AppDimensions.roundedLg,
                      border: Border.all(
                        color: order.returnStatus == 'Completed'
                            ? AppColors.hygieneDark.withOpacity(0.3)
                            : order.returnStatus == 'Rejected'
                                ? Colors.red.shade200
                                : const Color(0xFFFDE68A),
                      ),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Icon(
                              order.returnStatus == 'Completed'
                                  ? Icons.check_circle_rounded
                                  : order.returnStatus == 'Rejected'
                                      ? Icons.cancel_rounded
                                      : Icons.swap_horiz_rounded,
                              size: 20,
                              color: order.returnStatus == 'Completed'
                                  ? AppColors.hygieneDark
                                  : order.returnStatus == 'Rejected'
                                      ? Colors.red.shade800
                                      : const Color(0xFF92400E),
                            ),
                            const SizedBox(width: 8),
                            Expanded(
                              child: Text(
                                'Return Status: ${order.returnStatus}',
                                style: TextStyle(
                                  fontWeight: FontWeight.w800,
                                  fontSize: 13.5,
                                  color: order.returnStatus == 'Completed'
                                      ? AppColors.hygieneDark
                                      : order.returnStatus == 'Rejected'
                                          ? Colors.red.shade800
                                          : const Color(0xFF92400E),
                                ),
                              ),
                            ),
                          ],
                        ),
                        if (order.returnOtp != null && order.returnStatus != 'Completed' && order.returnStatus != 'Rejected') ...[
                          const SizedBox(height: 10),
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                            decoration: BoxDecoration(
                              color: Colors.white,
                              borderRadius: BorderRadius.circular(8),
                              border: Border.all(color: const Color(0xFFF59E0B)),
                            ),
                            child: Row(
                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                              children: [
                                const Text(
                                  'Handover Pickup OTP:',
                                  style: TextStyle(fontWeight: FontWeight.w600, fontSize: 12),
                                ),
                                Text(
                                  order.returnOtp!,
                                  style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 18, letterSpacing: 2, color: AppColors.primaryMaroon),
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(height: 6),
                          const Text(
                            'Please share this 4-digit code with the pickup partner during meat handover.',
                            style: TextStyle(fontSize: 11, color: Color(0xFF78350F)),
                          ),
                        ],
                        if (order.returnRider != null) ...[
                          const SizedBox(height: 8),
                          Text(
                            'Pickup Partner: ${order.returnRider?.name ?? "Rider"} (${order.returnRider?.vehicle ?? "Insulated Fleet"})',
                            style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600, color: Color(0xFF92400E)),
                          ),
                        ],
                        if (order.returnStatus == 'Completed') ...[
                          const SizedBox(height: 6),
                          const Text(
                            'Package safely collected & refund credited directly to your TeFFe Wallet.',
                            style: TextStyle(fontSize: 11.5, color: AppColors.hygieneDark, fontWeight: FontWeight.w600),
                          ),
                        ],
                      ],
                    ),
                  ),
                ] else if (_isReturnWindowValid(order)) ...[
                  // Return within 60 minutes
                  SizedBox(
                    width: double.infinity,
                    child: OutlinedButton.icon(
                      style: OutlinedButton.styleFrom(
                        foregroundColor: AppColors.primaryMaroon,
                        side: const BorderSide(color: AppColors.primaryMaroon, width: 1.5),
                        padding: const EdgeInsets.symmetric(vertical: 13),
                        shape: RoundedRectangleBorder(borderRadius: AppDimensions.roundedMd),
                      ),
                      icon: _isRequestingReturn
                          ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2, color: AppColors.primaryMaroon))
                          : const Icon(Icons.assignment_return_rounded, size: 18),
                      label: Text(
                        _isRequestingReturn
                            ? 'Submitting...'
                            : 'Request Return / Exchange (${_remainingReturnMinutes(order)} min left)',
                        style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13.5),
                      ),
                      onPressed: _isRequestingReturn ? null : () => _requestReturn(order),
                    ),
                  ),
                ] else ...[
                  // Return window expired (>60 mins)
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                    decoration: BoxDecoration(
                      color: Colors.grey.shade100,
                      borderRadius: AppDimensions.roundedMd,
                      border: Border.all(color: Colors.grey.shade300),
                    ),
                    child: Row(
                      children: [
                        Icon(Icons.timer_off_outlined, size: 18, color: Colors.grey.shade600),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            'Return window closed (Fresh meat 60-minute policy expired)',
                            style: TextStyle(fontSize: 11.5, color: Colors.grey.shade700, fontWeight: FontWeight.w500),
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ],
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildDynamicTimelineStep({
    required int stepNumber,
    required String title,
    required String desc,
    required bool isCompleted,
    required bool isActive,
    required bool showLine,
  }) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Column(
          children: [
            if (isCompleted)
              const Icon(Icons.check_circle_rounded, size: 20, color: AppColors.hygieneEmerald)
            else if (isActive)
              Container(
                width: 20,
                height: 20,
                decoration: BoxDecoration(
                  color: Colors.amber.shade100,
                  shape: BoxShape.circle,
                  border: Border.all(color: Colors.amber.shade800, width: 2),
                ),
                child: Center(
                  child: Container(
                    width: 8,
                    height: 8,
                    decoration: BoxDecoration(
                      color: Colors.amber.shade800,
                      shape: BoxShape.circle,
                    ),
                  ),
                ),
              )
            else
              const Icon(Icons.radio_button_unchecked_rounded, size: 20, color: AppColors.textMuted),
            if (showLine)
              Container(
                width: 2,
                height: 36,
                color: isCompleted ? AppColors.hygieneEmerald : AppColors.borderHairline,
              ),
          ],
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                title,
                style: TextStyle(
                  fontWeight: FontWeight.w800,
                  fontSize: 13,
                  color: (stepNumber == 4 && isCompleted)
                      ? AppColors.hygieneDark
                      : isActive
                          ? Colors.amber.shade900
                          : isCompleted
                              ? AppColors.textPrimary
                              : AppColors.textMuted,
                ),
              ),
              const SizedBox(height: 2),
              Text(
                desc,
                style: TextStyle(
                  fontSize: 11.5,
                  color: (stepNumber == 4 && isCompleted)
                      ? AppColors.hygieneEmerald
                      : isActive ? Colors.amber.shade900 : AppColors.textSecondary,
                ),
              ),
              const SizedBox(height: 12),
            ],
          ),
        ),
      ],
    );
  }
}
