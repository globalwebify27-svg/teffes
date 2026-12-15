import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../core/constants/app_colors.dart';
import '../../core/constants/app_dimensions.dart';
import '../../models/rider_order_model.dart';
import '../../providers/rider_auth_provider.dart';
import '../../providers/rider_location_provider.dart';
import '../auth/location_permission_screen.dart';
import 'doorstep_delivery_screen.dart';
import 'rider_order_details_screen.dart';

class DeliveryNavigationScreen extends StatefulWidget {
  final RiderOrder order;

  const DeliveryNavigationScreen({super.key, required this.order});

  /// Compute live remaining distance and ETA from active GPS & customer coordinates.
  static ({String distanceLabel, String etaLabel}) computeRouteMetrics({
    required bool hasFix,
    required double riderLat,
    required double riderLng,
    required double speedKmh,
    double? customerLat,
    double? customerLng,
  }) {
    if (!hasFix ||
        customerLat == null ||
        customerLng == null ||
        customerLat == 0.0 ||
        customerLng == 0.0) {
      return (distanceLabel: 'GPS route active', etaLabel: 'ETA: Live');
    }
    final meters = Geolocator.distanceBetween(riderLat, riderLng, customerLat, customerLng);
    final distKm = meters / 1000.0;
    final distText = distKm >= 1.0
        ? '${distKm.toStringAsFixed(1)} km remaining'
        : '${meters.round()} m remaining';
    final effectiveKmPerMin = speedKmh >= 8.0 ? (speedKmh / 60.0) : 0.35;
    final mins = math.max(1, (distKm / effectiveKmPerMin).round());
    return (
      distanceLabel: distText,
      etaLabel: 'ETA: ~$mins ${mins == 1 ? 'min' : 'mins'}',
    );
  }

  @override
  State<DeliveryNavigationScreen> createState() => _DeliveryNavigationScreenState();
}

class _DeliveryNavigationScreenState extends State<DeliveryNavigationScreen> {
  RiderOrder get order => widget.order;

  @override
  void initState() {
    super.initState();
    _syncOrderTelemetry();
  }

  @override
  void didUpdateWidget(covariant DeliveryNavigationScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.order.orderId != widget.order.orderId) {
      _syncOrderTelemetry();
    }
  }

  void _syncOrderTelemetry() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final dutyOnline = context.read<RiderAuthProvider>().isDutyOnline;
      context.read<RiderLocationProvider>().startTelemetryBroadcast(
            widget.order.orderId,
            dutyOnline: dutyOnline,
          );
    });
  }

  Future<void> _callCustomer(BuildContext context) async {
    final cleanPhone = order.customerPhone.replaceAll(RegExp(r'\D'), '');
    if (cleanPhone.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Customer phone number not available')),
      );
      return;
    }
    final uri = Uri.parse('tel:$cleanPhone');
    try {
      if (await canLaunchUrl(uri)) {
        await launchUrl(uri);
      } else {
        await launchUrl(uri, mode: LaunchMode.externalApplication);
      }
    } catch (e) {
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Could not open phone dialer: $e')),
        );
      }
    }
  }

  Future<void> _openGoogleMapsNavigation(BuildContext context) async {
    final lat = order.customerLat;
    final lng = order.customerLng;
    final address = Uri.encodeComponent(order.customerAddress);

    Uri uri;
    if (lat != null && lng != null && lat != 0.0 && lng != 0.0) {
      uri = Uri.parse('google.navigation:q=$lat,$lng&mode=d');
    } else {
      uri = Uri.parse('https://www.google.com/maps/dir/?api=1&destination=$address');
    }

    try {
      if (await canLaunchUrl(uri)) {
        await launchUrl(uri);
      } else {
        final webUri = Uri.parse(
          (lat != null && lng != null && lat != 0.0)
              ? 'https://www.google.com/maps/dir/?api=1&destination=$lat,$lng'
              : 'https://www.google.com/maps/dir/?api=1&destination=$address',
        );
        await launchUrl(webUri, mode: LaunchMode.externalApplication);
      }
    } catch (e) {
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Could not launch Google Maps: $e')),
        );
      }
    }
  }

  void _showCallCustomerDialog(BuildContext context) {
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
        title: Row(
          children: [
            const Icon(Icons.phone_in_talk_rounded, color: AppColors.dutyOnline),
            const SizedBox(width: 10),
            Text(order.customerName),
          ],
        ),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Call customer via registered mobile:',
              style: TextStyle(fontSize: 13, color: AppColors.textSecondary),
            ),
            const SizedBox(height: 8),
            Text(
              order.customerPhone.isNotEmpty ? order.customerPhone : 'Phone not available',
              style: const TextStyle(
                fontSize: 18,
                fontWeight: FontWeight.w800,
                color: AppColors.textPrimary,
              ),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: const Text('Cancel'),
          ),
          ElevatedButton.icon(
            onPressed: () {
              Navigator.of(ctx).pop();
              _callCustomer(context);
            },
            icon: const Icon(Icons.call, size: 18),
            label: const Text('Dial Now'),
            style: ElevatedButton.styleFrom(
              backgroundColor: AppColors.dutyOnline,
              foregroundColor: Colors.white,
            ),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final locationProvider = context.watch<RiderLocationProvider>();
    if (!locationProvider.isPermissionGranted) {
      return const LocationPermissionScreen();
    }

    final routeMetrics = DeliveryNavigationScreen.computeRouteMetrics(
      hasFix: locationProvider.hasRealFix,
      riderLat: locationProvider.latitude,
      riderLng: locationProvider.longitude,
      speedKmh: locationProvider.currentSpeedKmh,
      customerLat: order.customerLat,
      customerLng: order.customerLng,
    );

    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        title: Text(
          'In-Transit • #${order.orderNumber}',
          style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 17),
        ),
        backgroundColor: Colors.white,
        foregroundColor: AppColors.textPrimary,
        elevation: 0.5,
        actions: [
          IconButton(
            icon: const Icon(Icons.receipt_long_rounded, color: AppColors.primaryMaroon),
            tooltip: 'Order Details',
            onPressed: () {
              Navigator.of(context).push(
                MaterialPageRoute(
                  builder: (_) => RiderOrderDetailsScreen(order: order),
                ),
              );
            },
          ),
        ],
      ),
      body: SingleChildScrollView(
        padding: EdgeInsets.fromLTRB(16, 16, 16, 24 + MediaQuery.of(context).viewPadding.bottom),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            // Live Route Visualizer Card
            Container(
              height: 180,
              decoration: BoxDecoration(
                gradient: const LinearGradient(
                  colors: [Color(0xFF1E293B), Color(0xFF0F172A)],
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                ),
                borderRadius: AppDimensions.roundedLg,
                boxShadow: [
                  BoxShadow(
                    color: Colors.black.withOpacity(0.12),
                    blurRadius: 10,
                    offset: const Offset(0, 4),
                  ),
                ],
              ),
              padding: const EdgeInsets.all(20),
              child: Column(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                        decoration: BoxDecoration(
                          color: AppColors.dutyOnline.withOpacity(0.2),
                          borderRadius: BorderRadius.circular(20),
                          border: Border.all(color: AppColors.dutyOnline),
                        ),
                        child: const Row(
                          children: [
                            Icon(Icons.gps_fixed_rounded, size: 12, color: AppColors.dutyOnline),
                            SizedBox(width: 6),
                            Text(
                              'GPS ACTIVE & TELEMETRY LIVE',
                              style: TextStyle(
                                fontSize: 10,
                                fontWeight: FontWeight.w800,
                                color: AppColors.dutyOnline,
                                letterSpacing: 0.5,
                              ),
                            ),
                          ],
                        ),
                      ),
                      Text(
                        routeMetrics.etaLabel,
                        style: const TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w700,
                          color: Colors.white,
                        ),
                      ),
                    ],
                  ),

                  // Route Progress representation
                  Row(
                    children: [
                      Column(
                        children: [
                          Container(
                            padding: const EdgeInsets.all(6),
                            decoration: const BoxDecoration(
                              color: AppColors.primaryMaroon,
                              shape: BoxShape.circle,
                            ),
                            child: const Icon(Icons.store, size: 16, color: Colors.white),
                          ),
                          const SizedBox(height: 4),
                          const Text(
                            'Hub',
                            style: TextStyle(fontSize: 10, color: Colors.white70, fontWeight: FontWeight.w600),
                          ),
                        ],
                      ),
                      Expanded(
                        child: Column(
                          children: [
                            Stack(
                              alignment: Alignment.center,
                              children: [
                                Container(
                                  height: 4,
                                  color: Colors.white24,
                                ),
                                Container(
                                  height: 4,
                                  color: AppColors.dutyOnline,
                                  width: double.infinity,
                                ),
                                Container(
                                  padding: const EdgeInsets.all(6),
                                  decoration: const BoxDecoration(
                                    color: AppColors.dutyOnline,
                                    shape: BoxShape.circle,
                                  ),
                                  child: const Icon(Icons.two_wheeler_rounded, size: 16, color: Colors.white),
                                ),
                              ],
                            ),
                            const SizedBox(height: 4),
                            Text(
                              routeMetrics.distanceLabel,
                              style: const TextStyle(fontSize: 11, color: Colors.white, fontWeight: FontWeight.w700),
                            ),
                          ],
                        ),
                      ),
                      Column(
                        children: [
                          Container(
                            padding: const EdgeInsets.all(6),
                            decoration: const BoxDecoration(
                              color: AppColors.dutyOnline,
                              shape: BoxShape.circle,
                            ),
                            child: const Icon(Icons.home_rounded, size: 16, color: Colors.white),
                          ),
                          const SizedBox(height: 4),
                          const Text(
                            'Drop',
                            style: TextStyle(fontSize: 10, color: Colors.white70, fontWeight: FontWeight.w600),
                          ),
                        ],
                      ),
                    ],
                  ),

                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text(
                        locationProvider.hasRealFix
                            ? 'Lat: ${locationProvider.latitude.toStringAsFixed(4)}, Lon: ${locationProvider.longitude.toStringAsFixed(4)}'
                            : 'Fetching live GPS fix...',
                        style: const TextStyle(fontSize: 11, color: Colors.white60),
                      ),
                      Text(
                        'Speed: ${locationProvider.currentSpeedKmh.round()} km/h',
                        style: const TextStyle(fontSize: 11, color: Colors.white60, fontWeight: FontWeight.w600),
                      ),
                    ],
                  ),
                ],
              ),
            ),
            const SizedBox(height: 16),

            // Customer Contact & Destination Card
            Container(
              padding: const EdgeInsets.all(16),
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
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text(
                            'DELIVERY DESTINATION',
                            style: TextStyle(
                              fontSize: 11,
                              fontWeight: FontWeight.w800,
                              color: AppColors.textSecondary,
                              letterSpacing: 0.5,
                            ),
                          ),
                          const SizedBox(height: 4),
                          Text(
                            order.customerName,
                            style: const TextStyle(
                              fontSize: 16,
                              fontWeight: FontWeight.w800,
                              color: AppColors.textPrimary,
                            ),
                          ),
                        ],
                      ),
                      IconButton(
                        onPressed: () => _showCallCustomerDialog(context),
                        style: IconButton.styleFrom(
                          backgroundColor: AppColors.dutyOnlineBg,
                          foregroundColor: AppColors.dutyOnline,
                        ),
                        icon: const Icon(Icons.phone_rounded),
                        tooltip: 'Call Customer',
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  const Divider(color: AppColors.borderHairline, height: 1),
                  const SizedBox(height: 10),
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Icon(Icons.location_on_rounded, size: 20, color: AppColors.primaryMaroon),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          order.customerAddress,
                          style: const TextStyle(
                            fontSize: 13,
                            color: AppColors.textPrimary,
                            height: 1.35,
                          ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  SizedBox(
                    width: double.infinity,
                    height: 42,
                    child: OutlinedButton.icon(
                      onPressed: () => _openGoogleMapsNavigation(context),
                      style: OutlinedButton.styleFrom(
                        side: const BorderSide(color: AppColors.dutyOnline, width: 1.5),
                        foregroundColor: AppColors.dutyOnline,
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                      ),
                      icon: const Icon(Icons.navigation_rounded, size: 18),
                      label: const Text(
                        'Start Turn-by-Turn GPS Navigation',
                        style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700),
                      ),
                    ),
                  ),
                  if (order.deliveryInstruction != null && order.deliveryInstruction!.trim().isNotEmpty) ...[
                    const SizedBox(height: 12),
                    Container(
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(
                        color: const Color(0xFFFFFBEB),
                        border: Border.all(color: const Color(0xFFFDE68A)),
                        borderRadius: BorderRadius.circular(8),
                      ),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Icon(Icons.sticky_note_2_outlined, size: 16, color: Color(0xFFB45309)),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              'Customer Instruction: ${order.deliveryInstruction!.trim()}',
                              style: const TextStyle(
                                fontSize: 12,
                                color: Color(0xFF92400E),
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 16),

            // Freshness Safety Card
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: AppDimensions.roundedLg,
                border: Border.all(color: AppColors.borderHairline),
              ),
              child: const Row(
                children: [
                  Icon(Icons.verified_user_rounded, color: AppColors.hygieneEmerald, size: 22),
                  SizedBox(width: 12),
                  Expanded(
                    child: Text(
                      '100% Fresh meat cuts guaranteed. Ensure delivery handover occurs promptly in insulated delivery box.',
                      style: TextStyle(
                        fontSize: 12,
                        color: AppColors.textSecondary,
                        height: 1.35,
                      ),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 24),

            // Arrived at Doorstep Action
            SizedBox(
              height: 52,
              child: ElevatedButton(
                onPressed: () {
                  Navigator.of(context).push(
                    MaterialPageRoute(
                      builder: (_) => DoorstepDeliveryScreen(order: order),
                    ),
                  );
                },
                style: ElevatedButton.styleFrom(
                  backgroundColor: AppColors.dutyOnline,
                  foregroundColor: Colors.white,
                  elevation: 0,
                  shape: RoundedRectangleBorder(
                    borderRadius: AppDimensions.roundedLg,
                  ),
                ),
                child: const Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Icon(Icons.pin_drop_rounded, size: 20),
                    SizedBox(width: 8),
                    Text(
                      'I Have Arrived at Doorstep',
                      style: TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
