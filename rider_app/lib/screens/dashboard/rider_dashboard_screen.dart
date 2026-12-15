import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher_string.dart';
import '../../core/constants/app_colors.dart';
import '../../core/constants/app_dimensions.dart';
import '../../core/utils/currency_formatter.dart';
import '../../providers/rider_auth_provider.dart';
import '../../providers/rider_location_provider.dart';
import '../../providers/rider_orders_provider.dart';
import '../orders/hub_pickup_screen.dart';
import '../orders/delivery_navigation_screen.dart';
import '../notifications/notifications_screen.dart';
import '../support/support_screen.dart';
import 'new_order_alert_sheet.dart';

class RiderDashboardScreen extends StatefulWidget {
  const RiderDashboardScreen({super.key});

  @override
  State<RiderDashboardScreen> createState() => _RiderDashboardScreenState();
}

class _RiderDashboardScreenState extends State<RiderDashboardScreen> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      context.read<RiderOrdersProvider>().fetchDashboard();
    });
  }

  void _showSosDialog(BuildContext context) {
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
        title: const Row(
          children: [
            Icon(Icons.warning_amber_rounded, color: AppColors.error, size: 28),
            SizedBox(width: 8),
            Text('SOS Emergency Alert'),
          ],
        ),
        content: const Text(
          'Do you need immediate emergency assistance? This will dispatch a high-priority alert with your coordinates to Ranchi Teffes Store Dispatch & local emergency services.',
          style: TextStyle(fontSize: 13, height: 1.4),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: const Text('Cancel'),
          ),
          ElevatedButton(
            onPressed: () async {
              Navigator.of(ctx).pop();
              final ordersProv = context.read<RiderOrdersProvider>();
              final locProv = context.read<RiderLocationProvider>();
              if (!locProv.hasRealFix) {
                await locProv.fetchCurrentPosition();
              }
              final result = await ordersProv.triggerSosAlert(
                lat: locProv.hasRealFix ? locProv.currentLat : null,
                lng: locProv.hasRealFix ? locProv.currentLng : null,
              );
              if (context.mounted) {
                _showSosTriggeredSheet(context, result);
              }
            },
            style: ElevatedButton.styleFrom(
              backgroundColor: AppColors.error,
              foregroundColor: Colors.white,
            ),
            child: const Text('Trigger SOS Alert'),
          ),
        ],
      ),
    );
  }

  void _showSosTriggeredSheet(BuildContext context, Map<String, dynamic> result) {
    final contacts = result['emergencyContacts'] as Map<String, dynamic>?;
    final policeNumber = contacts?['policeAmbulance'] ?? '112';
    final dispatchNumber = contacts?['dispatchManager'] ?? '+919779687955';

    showModalBottomSheet(
      context: context,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (bctx) => Padding(
        padding: const EdgeInsets.all(20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Row(
              children: [
                Icon(Icons.error_outline_rounded, color: AppColors.error, size: 28),
                SizedBox(width: 10),
                Text(
                  'SOS Alert Dispatched',
                  style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800, color: AppColors.error),
                ),
              ],
            ),
            const SizedBox(height: 10),
            Text(
              result['message'] ?? 'Emergency signal active. Teffes store management notified.',
              style: const TextStyle(fontSize: 13, color: AppColors.textSecondary),
            ),
            const SizedBox(height: 18),
            ElevatedButton.icon(
              onPressed: () => launchUrlString('tel:$policeNumber'),
              icon: const Icon(Icons.local_police_rounded, color: Colors.white),
              label: Text('Call Emergency Police ($policeNumber)'),
              style: ElevatedButton.styleFrom(
                backgroundColor: AppColors.error,
                foregroundColor: Colors.white,
                padding: const EdgeInsets.symmetric(vertical: 13),
              ),
            ),
            const SizedBox(height: 10),
            OutlinedButton.icon(
              onPressed: () => launchUrlString('tel:$dispatchNumber'),
              icon: const Icon(Icons.headset_mic_rounded, color: AppColors.primaryMaroon),
              label: const Text('Call Store Dispatch Hub'),
              style: OutlinedButton.styleFrom(
                side: const BorderSide(color: AppColors.primaryMaroon),
                foregroundColor: AppColors.primaryMaroon,
                padding: const EdgeInsets.symmetric(vertical: 13),
              ),
            ),
            const SizedBox(height: 8),
            TextButton(
              onPressed: () => Navigator.of(bctx).pop(),
              child: const Text('Dismiss'),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<RiderAuthProvider>();
    final orders = context.watch<RiderOrdersProvider>();
    final rider = auth.rider;
    final isOnline = auth.isDutyOnline;
    final activeOrder = orders.activeOrder;

    return Scaffold(
      backgroundColor: AppColors.background,
      body: SafeArea(
        child: RefreshIndicator(
          color: AppColors.primaryMaroon,
          onRefresh: () => orders.fetchDashboard(),
          child: SingleChildScrollView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                // Top App Bar Row
                Row(
                  children: [
                    Container(
                      width: 44,
                      height: 44,
                      decoration: BoxDecoration(
                        color: AppColors.primaryLight.withOpacity(0.6),
                        shape: BoxShape.circle,
                        border: Border.all(color: AppColors.primaryMaroon.withOpacity(0.2)),
                      ),
                      child: const Center(
                        child: Icon(Icons.person, color: AppColors.primaryMaroon, size: 24),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              Text(
                                rider?.name ?? 'Ravi Kumar',
                                style: const TextStyle(
                                  fontSize: 16,
                                  fontWeight: FontWeight.w800,
                                  color: AppColors.textPrimary,
                                ),
                              ),
                              const SizedBox(width: 6),
                              Container(
                                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                                decoration: BoxDecoration(
                                  color: AppColors.surfaceSubtle,
                                  borderRadius: BorderRadius.circular(4),
                                ),
                                child: Text(
                                  rider?.vehicleNumber != null
                                      ? '${rider!.vehicleNumber} (${rider.vehicleType})'
                                      : 'JH-01-BK-4920 (Bike)',
                                  style: const TextStyle(
                                    fontSize: 10,
                                    fontWeight: FontWeight.w700,
                                    color: AppColors.textSecondary,
                                  ),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 2),
                          Row(
                            children: [
                              const Icon(Icons.storefront_rounded, size: 13, color: AppColors.textMuted),
                              const SizedBox(width: 4),
                              Expanded(
                                child: Text(
                                  rider?.assignedStore ?? 'Ranchi Central Hub (S001)',
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                    fontSize: 12,
                                    color: AppColors.textSecondary,
                                    fontWeight: FontWeight.w500,
                                  ),
                                ),
                              ),
                              const SizedBox(width: 6),
                              const Icon(Icons.star_rounded, size: 14, color: AppColors.ratingStar),
                              const SizedBox(width: 2),
                              Text(
                                (rider?.rating ?? 5.0).toStringAsFixed(1),
                                style: const TextStyle(
                                  fontSize: 11,
                                  fontWeight: FontWeight.w800,
                                  color: AppColors.textPrimary,
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                    // SOS Button
                    IconButton(
                      onPressed: () => _showSosDialog(context),
                      style: IconButton.styleFrom(
                        backgroundColor: AppColors.dutyOfflineBg,
                        foregroundColor: AppColors.error,
                      ),
                      icon: const Icon(Icons.sos_rounded, size: 22),
                      tooltip: 'Emergency SOS',
                    ),
                    const SizedBox(width: 6),
                    // Notification Button
                    IconButton(
                      onPressed: () {
                        Navigator.of(context).push(
                          MaterialPageRoute(builder: (_) => const NotificationsScreen()),
                        );
                      },
                      style: IconButton.styleFrom(
                        backgroundColor: Colors.white,
                        foregroundColor: AppColors.textPrimary,
                      ),
                      icon: const Icon(Icons.notifications_none_rounded, size: 22),
                      tooltip: 'Notifications',
                    ),
                  ],
                ),
                const SizedBox(height: 16),

                // Background / Screen-Off GPS Readiness Banner
                Consumer<RiderLocationProvider>(
                  builder: (_, loc, __) {
                    if (!isOnline || (loc.hasBackgroundPermission && loc.isIgnoringBatteryOpt)) {
                      return const SizedBox.shrink();
                    }
                    final needsBgLoc = !loc.hasBackgroundPermission;
                    final needsBattery = !loc.isIgnoringBatteryOpt;
                    final msg = needsBgLoc && needsBattery
                        ? 'Set Location to "Allow all the time" & Battery to "Unrestricted" so live tracking stays active when screen turns off.'
                        : needsBgLoc
                        ? 'Set Location permission to "Allow all the time" so tracking continues when screen turns off.'
                        : 'Set Battery usage to "Unrestricted" so Android does not pause GPS when screen locks.';
                    return Container(
                      margin: const EdgeInsets.only(bottom: 14),
                      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                      decoration: BoxDecoration(
                        color: const Color(0xFFFFFBEB),
                        borderRadius: AppDimensions.roundedLg,
                        border: Border.all(color: const Color(0xFFFDE68A)),
                      ),
                      child: Row(
                        children: [
                          const Icon(Icons.gps_not_fixed_rounded, color: Color(0xFFB45309), size: 22),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Text(
                              msg,
                              style: const TextStyle(
                                fontSize: 12,
                                fontWeight: FontWeight.w600,
                                color: Color(0xFF92400E),
                                height: 1.35,
                              ),
                            ),
                          ),
                          const SizedBox(width: 8),
                          TextButton(
                            onPressed: () => loc.fixBackgroundTrackingPermissions(),
                            style: TextButton.styleFrom(
                              backgroundColor: const Color(0xFFD97706),
                              foregroundColor: Colors.white,
                              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                              minimumSize: Size.zero,
                              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                            ),
                            child: const Text('Fix Now', style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800)),
                          ),
                        ],
                      ),
                    );
                  },
                ),

                // Duty Toggle Card
                Container(
                  padding: const EdgeInsets.all(16),
                  decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius: AppDimensions.roundedLg,
                    border: Border.all(
                      color: isOnline ? AppColors.dutyOnline : AppColors.borderHairline,
                      width: isOnline ? 1.8 : 1.0,
                    ),
                    boxShadow: [
                      BoxShadow(
                        color: isOnline
                            ? AppColors.dutyOnline.withOpacity(0.08)
                            : Colors.black.withOpacity(0.03),
                        blurRadius: 10,
                        offset: const Offset(0, 4),
                      ),
                    ],
                  ),
                  child: Row(
                    children: [
                      Container(
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(
                          color: isOnline ? AppColors.dutyOnlineBg : AppColors.dutyOfflineBg,
                          shape: BoxShape.circle,
                        ),
                        child: Icon(
                          isOnline ? Icons.power_settings_new_rounded : Icons.pause_circle_outline_rounded,
                          color: isOnline ? AppColors.dutyOnline : AppColors.dutyOffline,
                          size: 26,
                        ),
                      ),
                      const SizedBox(width: 14),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              isOnline ? 'You are ONLINE' : 'You are OFFLINE',
                              style: TextStyle(
                                fontSize: 16,
                                fontWeight: FontWeight.w800,
                                color: isOnline ? AppColors.dutyOnline : AppColors.textSecondary,
                              ),
                            ),
                            const SizedBox(height: 2),
                            Text(
                              isOnline
                                  ? 'Receiving meat delivery assignments'
                                  : 'Turn online to receive delivery requests',
                              style: const TextStyle(
                                fontSize: 12,
                                color: AppColors.textSecondary,
                              ),
                            ),
                          ],
                        ),
                      ),
                      Switch.adaptive(
                        value: isOnline,
                        activeColor: AppColors.dutyOnline,
                        onChanged: (val) async {
                          final loc = context.read<RiderLocationProvider>();
                          final gpsOk = await loc.verifyLiveLocationAccess();
                          if (!gpsOk) return;
                          await auth.toggleDuty();
                          if (mounted) {
                            loc.startTelemetryBroadcast(orders.activeOrder?.orderId, dutyOnline: auth.isDutyOnline);
                            orders.fetchDashboard();
                          }
                        },
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 16),

                // Active Delivery Card (if rider has an ongoing order)
                if (activeOrder != null) ...[
                  Container(
                    padding: const EdgeInsets.all(16),
                    decoration: BoxDecoration(
                      color: Colors.white,
                      borderRadius: AppDimensions.roundedLg,
                      border: Border.all(color: AppColors.deliveryAmber, width: 1.5),
                      boxShadow: [
                        BoxShadow(
                          color: AppColors.deliveryAmber.withOpacity(0.1),
                          blurRadius: 10,
                          offset: const Offset(0, 4),
                        ),
                      ],
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            Container(
                              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                              decoration: BoxDecoration(
                                color: AppColors.deliveryAmberBg,
                                borderRadius: BorderRadius.circular(6),
                              ),
                              child: Row(
                                children: [
                                  const Icon(Icons.delivery_dining_rounded, size: 16, color: AppColors.deliveryAmber),
                                  const SizedBox(width: 4),
                                  Text(
                                    'ACTIVE DELIVERY #${activeOrder.orderNumber}',
                                    style: const TextStyle(
                                      fontSize: 11,
                                      fontWeight: FontWeight.w800,
                                      color: AppColors.deliveryAmber,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            Text(
                              CurrencyFormatter.format(activeOrder.riderEarning),
                              style: const TextStyle(
                                fontSize: 16,
                                fontWeight: FontWeight.w900,
                                color: AppColors.dutyOnline,
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 12),
                        Text(
                          activeOrder.customerName,
                          style: const TextStyle(
                            fontSize: 15,
                            fontWeight: FontWeight.w800,
                            color: AppColors.textPrimary,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          activeOrder.customerAddress,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontSize: 13,
                            color: AppColors.textSecondary,
                          ),
                        ),
                        if (activeOrder.deliveryInstruction != null && activeOrder.deliveryInstruction!.trim().isNotEmpty) ...[
                          const SizedBox(height: 8),
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                            decoration: BoxDecoration(
                              color: const Color(0xFFFFFBEB),
                              border: Border.all(color: const Color(0xFFFDE68A)),
                              borderRadius: BorderRadius.circular(6),
                            ),
                            child: Row(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                const Icon(Icons.sticky_note_2_outlined, size: 14, color: Color(0xFFB45309)),
                                const SizedBox(width: 6),
                                Expanded(
                                  child: Text(
                                    'Instruction: ${activeOrder.deliveryInstruction!.trim()}',
                                    style: const TextStyle(
                                      fontSize: 11.5,
                                      color: Color(0xFF92400E),
                                      fontWeight: FontWeight.w600,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ],
                        const SizedBox(height: 14),
                        Builder(
                          builder: (context) {
                            final st = activeOrder.status.toUpperCase();
                            final isInTransit = st == 'OUT_FOR_DELIVERY' || st == 'PICKED_UP' || st == 'IN_TRANSIT';

                            if (isInTransit) {
                              return SizedBox(
                                width: double.infinity,
                                height: 46,
                                child: ElevatedButton.icon(
                                  onPressed: () {
                                    Navigator.of(context).push(
                                      MaterialPageRoute(builder: (_) => DeliveryNavigationScreen(order: activeOrder)),
                                    );
                                  },
                                  icon: const Icon(Icons.navigation_rounded, size: 18),
                                  label: const Text(
                                    'Resume Delivery Navigation',
                                    style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700),
                                  ),
                                  style: ElevatedButton.styleFrom(
                                    backgroundColor: AppColors.primaryMaroon,
                                    foregroundColor: Colors.white,
                                    elevation: 0,
                                    shape: RoundedRectangleBorder(
                                      borderRadius: AppDimensions.roundedMd,
                                    ),
                                  ),
                                ),
                              );
                            }

                            // Order is assigned but not yet picked up from store: Show Decline and Accept & Pickup
                            return Row(
                              children: [
                                Expanded(
                                  flex: 2,
                                  child: SizedBox(
                                    height: 46,
                                    child: OutlinedButton(
                                      onPressed: () async {
                                        final confirmed = await showDialog<bool>(
                                          context: context,
                                          builder: (ctx) => AlertDialog(
                                            title: const Text('Decline Delivery?'),
                                            content: Text('Decline Order #${activeOrder.orderNumber}? Store admin will be notified immediately to reassign.'),
                                            actions: [
                                              TextButton(
                                                onPressed: () => Navigator.pop(ctx, false),
                                                child: const Text('Cancel'),
                                              ),
                                              TextButton(
                                                onPressed: () => Navigator.pop(ctx, true),
                                                style: TextButton.styleFrom(foregroundColor: AppColors.error),
                                                child: const Text('Decline'),
                                              ),
                                            ],
                                          ),
                                        );

                                        if (confirmed == true && context.mounted) {
                                          await orders.rejectOrder(activeOrder.id);
                                          if (context.mounted) {
                                            context.read<RiderLocationProvider>().startTelemetryBroadcast(
                                                  orders.activeOrder?.orderId,
                                                  dutyOnline: context.read<RiderAuthProvider>().isDutyOnline,
                                                );
                                            ScaffoldMessenger.of(context).showSnackBar(
                                              const SnackBar(
                                                content: Text('Assignment declined. Store admin notified to reassign.'),
                                                backgroundColor: AppColors.textSecondary,
                                                behavior: SnackBarBehavior.floating,
                                              ),
                                            );
                                          }
                                        }
                                      },
                                      style: OutlinedButton.styleFrom(
                                        side: const BorderSide(color: AppColors.borderSubtle),
                                        shape: RoundedRectangleBorder(
                                          borderRadius: AppDimensions.roundedMd,
                                        ),
                                      ),
                                      child: const Text(
                                        'Decline',
                                        style: TextStyle(
                                          fontSize: 14,
                                          fontWeight: FontWeight.w700,
                                          color: AppColors.textSecondary,
                                        ),
                                      ),
                                    ),
                                  ),
                                ),
                                const SizedBox(width: 10),
                                Expanded(
                                  flex: 3,
                                  child: SizedBox(
                                    height: 46,
                                    child: ElevatedButton.icon(
                                      onPressed: () async {
                                        final locProvider = context.read<RiderLocationProvider>();
                                        final authProvider = context.read<RiderAuthProvider>();
                                        if (!locProvider.hasRealFix) {
                                          await locProvider.fetchCurrentPosition();
                                        }
                                        final accepted = await orders.acceptOrder(
                                          activeOrder.id,
                                          lat: locProvider.hasRealFix ? locProvider.currentLat : null,
                                          lng: locProvider.hasRealFix ? locProvider.currentLng : null,
                                        );
                                        if (accepted && context.mounted) {
                                          final target = orders.activeOrder ?? activeOrder;
                                          locProvider.startTelemetryBroadcast(
                                            target.orderId,
                                            dutyOnline: authProvider.isDutyOnline,
                                          );
                                          Navigator.of(context).push(
                                            MaterialPageRoute(builder: (_) => HubPickupScreen(order: target)),
                                          );
                                        }
                                      },
                                      icon: const Icon(Icons.storefront_rounded, size: 18),
                                      label: const Text(
                                        'Accept & Pickup',
                                        style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700),
                                      ),
                                      style: ElevatedButton.styleFrom(
                                        backgroundColor: AppColors.dutyOnline,
                                        foregroundColor: Colors.white,
                                        elevation: 0,
                                        shape: RoundedRectangleBorder(
                                          borderRadius: AppDimensions.roundedMd,
                                        ),
                                      ),
                                    ),
                                  ),
                                ),
                              ],
                            );
                          },
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 16),
                ] else if (isOnline) ...[
                  // Radar Searching Animation when online with no active order
                  Container(
                    padding: const EdgeInsets.symmetric(vertical: 24, horizontal: 16),
                    decoration: BoxDecoration(
                      color: Colors.white,
                      borderRadius: AppDimensions.roundedLg,
                      border: Border.all(color: AppColors.borderHairline),
                    ),
                    child: Column(
                      children: [
                        Container(
                          width: 60,
                          height: 60,
                          decoration: BoxDecoration(
                            color: AppColors.dutyOnlineBg,
                            shape: BoxShape.circle,
                            border: Border.all(color: AppColors.dutyOnline.withOpacity(0.3)),
                          ),
                          child: const Center(
                            child: Icon(Icons.radar_rounded, size: 32, color: AppColors.dutyOnline),
                          ),
                        ),
                        const SizedBox(height: 14),
                        const Text(
                          'Radar Active & Scanning',
                          style: TextStyle(
                            fontSize: 16,
                            fontWeight: FontWeight.w800,
                            color: AppColors.textPrimary,
                          ),
                        ),
                        const SizedBox(height: 4),
                        const Text(
                          'Waiting for new meat orders from Ranchi Teffes store...',
                          textAlign: TextAlign.center,
                          style: TextStyle(
                            fontSize: 13,
                            color: AppColors.textSecondary,
                          ),
                        ),
                        const SizedBox(height: 12),
                        // Refresh / Check Available Orders button
                        OutlinedButton.icon(
                          onPressed: () async {
                            await orders.fetchDashboard();
                            if (orders.availableOrders.isNotEmpty && context.mounted) {
                              NewOrderAlertSheet.show(context, orders.availableOrders.first);
                            }
                          },
                          icon: const Icon(Icons.sync_rounded, size: 16, color: AppColors.primaryMaroon),
                          label: const Text(
                            'Check New Assignments',
                            style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: AppColors.primaryMaroon),
                          ),
                          style: OutlinedButton.styleFrom(
                            side: const BorderSide(color: AppColors.primaryMaroon),
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 16),
                ],

                // Today's Performance Metrics
                const Text(
                  "Today's Overview",
                  style: TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w800,
                    color: AppColors.textPrimary,
                  ),
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(
                      child: _buildMetricTile(
                        icon: Icons.account_balance_wallet_rounded,
                        iconColor: AppColors.dutyOnline,
                        label: "Today's Pay",
                        value: CurrencyFormatter.format(orders.todayEarnings),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: _buildMetricTile(
                        icon: Icons.check_circle_rounded,
                        iconColor: AppColors.primaryMaroon,
                        label: 'Completed',
                        value: '${orders.todayDeliveriesCount}/${orders.targetCount}',
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: _buildMetricTile(
                        icon: Icons.payments_rounded,
                        iconColor: AppColors.deliveryAmber,
                        label: 'COD Cash',
                        value: CurrencyFormatter.format(orders.cashInHand),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 20),

                // Available / Waiting Orders Section
                if (orders.availableOrders.isNotEmpty) ...[
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      const Text(
                        'Orders Awaiting Rider',
                        style: TextStyle(
                          fontSize: 16,
                          fontWeight: FontWeight.w800,
                          color: AppColors.textPrimary,
                        ),
                      ),
                      Text(
                        '${orders.availableOrders.length} available',
                        style: const TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w700,
                          color: AppColors.primaryMaroon,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  ...orders.availableOrders.map((ord) => Padding(
                        padding: const EdgeInsets.only(bottom: 12),
                        child: InkWell(
                          onTap: () => NewOrderAlertSheet.show(context, ord),
                          borderRadius: AppDimensions.roundedLg,
                          child: Container(
                            padding: const EdgeInsets.all(14),
                            decoration: BoxDecoration(
                              color: Colors.white,
                              borderRadius: AppDimensions.roundedLg,
                              border: Border.all(color: AppColors.borderHairline),
                            ),
                            child: Row(
                              children: [
                                Container(
                                  padding: const EdgeInsets.all(10),
                                  decoration: BoxDecoration(
                                    color: AppColors.primaryLight.withOpacity(0.5),
                                    shape: BoxShape.circle,
                                  ),
                                  child: const Icon(Icons.moped_rounded, color: AppColors.primaryMaroon, size: 22),
                                ),
                                const SizedBox(width: 12),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        'Order #${ord.orderNumber}',
                                        style: const TextStyle(
                                          fontSize: 14,
                                          fontWeight: FontWeight.w800,
                                          color: AppColors.textPrimary,
                                        ),
                                      ),
                                      const SizedBox(height: 2),
                                      Text(
                                        '${ord.customerName} • ${ord.customerAddress}',
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: const TextStyle(
                                          fontSize: 12,
                                          color: AppColors.textSecondary,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                                const SizedBox(width: 8),
                                Column(
                                  crossAxisAlignment: CrossAxisAlignment.end,
                                  children: [
                                    Text(
                                      CurrencyFormatter.format(ord.riderEarning),
                                      style: const TextStyle(
                                        fontSize: 15,
                                        fontWeight: FontWeight.w900,
                                        color: AppColors.dutyOnline,
                                      ),
                                    ),
                                    const SizedBox(height: 2),
                                    const Text(
                                      'Tap to Accept',
                                      style: TextStyle(
                                        fontSize: 11,
                                        fontWeight: FontWeight.w700,
                                        color: AppColors.primaryMaroon,
                                      ),
                                    ),
                                  ],
                                ),
                              ],
                            ),
                          ),
                        ),
                      )),
                  const SizedBox(height: 16),
                ],

                // Quick Support Tile
                InkWell(
                  onTap: () {
                    Navigator.of(context).push(
                      MaterialPageRoute(builder: (_) => const SupportScreen()),
                    );
                  },
                  borderRadius: AppDimensions.roundedMd,
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
                    decoration: BoxDecoration(
                      color: AppColors.surfaceSubtle,
                      borderRadius: AppDimensions.roundedMd,
                      border: Border.all(color: AppColors.borderHairline),
                    ),
                    child: const Row(
                      children: [
                        Icon(Icons.headset_mic_rounded, color: AppColors.primaryMaroon, size: 20),
                        SizedBox(width: 12),
                        Expanded(
                          child: Text(
                            'Need Help? Contact Ranchi Hub Dispatch Support',
                            style: TextStyle(
                              fontSize: 13,
                              fontWeight: FontWeight.w600,
                              color: AppColors.textPrimary,
                            ),
                          ),
                        ),
                        Icon(Icons.arrow_forward_ios_rounded, size: 14, color: AppColors.textMuted),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 20),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildMetricTile({
    required IconData icon,
    required Color iconColor,
    required String label,
    required String value,
  }) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 14),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: AppDimensions.roundedMd,
        border: Border.all(color: AppColors.borderHairline),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, color: iconColor, size: 20),
          const SizedBox(height: 10),
          Text(
            label,
            style: const TextStyle(
              fontSize: 11,
              fontWeight: FontWeight.w600,
              color: AppColors.textSecondary,
            ),
          ),
          const SizedBox(height: 2),
          Text(
            value,
            style: const TextStyle(
              fontSize: 15,
              fontWeight: FontWeight.w800,
              color: AppColors.textPrimary,
            ),
          ),
        ],
      ),
    );
  }
}
