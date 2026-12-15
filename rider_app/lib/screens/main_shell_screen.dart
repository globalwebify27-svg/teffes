import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_foreground_task/flutter_foreground_task.dart';
import 'package:provider/provider.dart';
import '../../providers/rider_auth_provider.dart';
import '../../providers/rider_orders_provider.dart';
import '../../providers/rider_location_provider.dart';
import '../../widgets/common/rider_bottom_nav_bar.dart';
import 'auth/location_permission_screen.dart';
import 'dashboard/rider_dashboard_screen.dart';
import 'dashboard/new_order_alert_sheet.dart';
import 'orders/delivery_navigation_screen.dart';
import 'orders/rider_orders_history_screen.dart';
import 'earnings/rider_earnings_screen.dart';
import 'profile/rider_profile_screen.dart';

class MainShellScreen extends StatefulWidget {
  const MainShellScreen({super.key});

  @override
  State<MainShellScreen> createState() => _MainShellScreenState();
}

class _MainShellScreenState extends State<MainShellScreen> with WidgetsBindingObserver {
  int _currentIndex = 0;
  Timer? _assignmentPollTimer;
  String? _lastAlertOrderId;
  bool _hasAutoResumedActiveOrder = false;

  final List<Widget> _screens = const [
    RiderDashboardScreen(),
    RiderOrdersHistoryScreen(),
    RiderEarningsScreen(),
    RiderProfileScreen(),
  ];

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    WidgetsBinding.instance.addPostFrameCallback((_) => _syncTelemetryAndGate());
    _startPolling();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && mounted) {
      _syncTelemetryAndGate();
    }
  }

  Future<void> _syncTelemetryAndGate() async {
    if (!mounted) return;
    final auth = context.read<RiderAuthProvider>();
    final orders = context.read<RiderOrdersProvider>();
    final loc = context.read<RiderLocationProvider>();

    final gpsOk = await loc.verifyLiveLocationAccess();
    if (!gpsOk || !mounted) return;

    if (orders.activeOrder == null) {
      await orders.fetchDashboard();
      if (!mounted) return;
    }

    if (auth.isDutyOnline) {
      loc.startTelemetryBroadcast(orders.activeOrder?.orderId, dutyOnline: true);
    } else {
      loc.stopTelemetryBroadcast();
    }

    // On fresh launch / resume, automatically take rider to active delivery navigation screen
    final active = orders.activeOrder;
    if (!_hasAutoResumedActiveOrder && active != null && active.isInTransit && mounted) {
      _hasAutoResumedActiveOrder = true;
      Navigator.of(context).push(
        MaterialPageRoute(
          builder: (_) => DeliveryNavigationScreen(order: active),
        ),
      );
    }
  }

  void _startPolling() {
    _assignmentPollTimer = Timer.periodic(const Duration(seconds: 15), (_) async {
      if (!mounted) return;
      final auth = context.read<RiderAuthProvider>();
      final orders = context.read<RiderOrdersProvider>();
      final loc = context.read<RiderLocationProvider>();

      final gpsOk = await loc.verifyLiveLocationAccess();
      if (!gpsOk || !mounted) return;

      if (auth.isDutyOnline) {
        loc.startTelemetryBroadcast(orders.activeOrder?.orderId, dutyOnline: true);
        if (orders.activeOrder == null) {
          await orders.fetchDashboard();
          if (!mounted) return;

          if (orders.activeOrder == null && orders.availableOrders.isNotEmpty) {
            final pending = orders.availableOrders.where((o) => !o.isInTransit).toList();
            if (pending.isNotEmpty) {
              final first = pending.first;
              if (_lastAlertOrderId != first.id) {
                _lastAlertOrderId = first.id;
                NewOrderAlertSheet.show(context, first);
              }
            }
          }
        }
      } else {
        loc.stopTelemetryBroadcast();
      }
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _assignmentPollTimer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final location = context.watch<RiderLocationProvider>();
    if (!location.isPermissionGranted) {
      return const LocationPermissionScreen();
    }

    return WithForegroundTask(
      child: Scaffold(
        body: IndexedStack(
          index: _currentIndex,
          children: _screens,
        ),
        bottomNavigationBar: RiderBottomNavBar(
          currentIndex: _currentIndex,
          onTap: (index) {
            setState(() {
              _currentIndex = index;
            });
          },
        ),
      ),
    );
  }
}
