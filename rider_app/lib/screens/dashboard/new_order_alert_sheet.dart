import 'dart:async';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../../core/constants/app_colors.dart';
import '../../core/constants/app_dimensions.dart';
import '../../core/utils/currency_formatter.dart';
import '../../models/rider_order_model.dart';
import '../../providers/rider_auth_provider.dart';
import '../../providers/rider_location_provider.dart';
import '../../providers/rider_orders_provider.dart';
import '../orders/hub_pickup_screen.dart';

class NewOrderAlertSheet extends StatefulWidget {
  final RiderOrder order;

  const NewOrderAlertSheet({super.key, required this.order});

  static Future<void> show(BuildContext context, RiderOrder order) {
    return showModalBottomSheet(
      context: context,
      isDismissible: false,
      enableDrag: false,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => NewOrderAlertSheet(order: order),
    );
  }

  @override
  State<NewOrderAlertSheet> createState() => _NewOrderAlertSheetState();
}

class _NewOrderAlertSheetState extends State<NewOrderAlertSheet> {
  int _countdownSeconds = 45;
  Timer? _timer;
  bool _isProcessing = false;

  @override
  void initState() {
    super.initState();
    _startTimer();
  }

  void _startTimer() {
    _timer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (_countdownSeconds <= 1) {
        timer.cancel();
        if (mounted) {
          Navigator.of(context).pop();
        }
      } else {
        if (mounted) {
          setState(() => _countdownSeconds--);
        }
      }
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _handleAccept() async {
    setState(() => _isProcessing = true);
    final ordersProvider = context.read<RiderOrdersProvider>();
    final locProvider = context.read<RiderLocationProvider>();
    if (!locProvider.hasRealFix) {
      await locProvider.fetchCurrentPosition();
    }
    final success = await ordersProvider.acceptOrder(
      widget.order.id,
      lat: locProvider.hasRealFix ? locProvider.currentLat : null,
      lng: locProvider.hasRealFix ? locProvider.currentLng : null,
    );
    setState(() => _isProcessing = false);

    if (!mounted) return;

    if (success) {
      final accepted = ordersProvider.activeOrder ?? widget.order;
      locProvider.startTelemetryBroadcast(accepted.orderId, dutyOnline: true);
      Navigator.of(context).pop(); // dismiss sheet
      Navigator.of(context).push(
        MaterialPageRoute(
          builder: (_) => HubPickupScreen(order: accepted),
        ),
      );
    } else {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(ordersProvider.errorMessage ?? 'Failed to accept order'),
          backgroundColor: AppColors.error,
        ),
      );
    }
  }

  Future<void> _handleReject() async {
    setState(() => _isProcessing = true);
    final ordersProvider = context.read<RiderOrdersProvider>();
    final locProvider = context.read<RiderLocationProvider>();
    final dutyOnline = context.read<RiderAuthProvider>().isDutyOnline;
    await ordersProvider.rejectOrder(widget.order.id);
    if (!mounted) return;
    locProvider.startTelemetryBroadcast(
      ordersProvider.activeOrder?.orderId,
      dutyOnline: dutyOnline,
    );
    Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final order = widget.order;
    final double bottomInset = MediaQuery.of(context).viewPadding.bottom;

    return Container(
      decoration: const BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      padding: EdgeInsets.fromLTRB(20, 20, 20, 20 + bottomInset),
      child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            // Header with Alert pulse & countdown
            Row(
              children: [
                Container(
                  padding: const EdgeInsets.all(8),
                  decoration: BoxDecoration(
                    color: order.isReturn ? const Color(0xFFEFF6FF) : AppColors.dutyOnlineBg,
                    shape: BoxShape.circle,
                    border: Border.all(
                      color: order.isReturn ? const Color(0xFF3B82F6) : AppColors.dutyOnline.withOpacity(0.3),
                    ),
                  ),
                  child: Icon(
                    order.isReturn ? Icons.assignment_return_rounded : Icons.notifications_active_rounded,
                    color: order.isReturn ? const Color(0xFF2563EB) : AppColors.dutyOnline,
                    size: 22,
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        order.isReturn
                            ? 'Return Meat Pickup Request'
                            : 'New Delivery Assigned!',
                        style: const TextStyle(
                          fontSize: 18,
                          fontWeight: FontWeight.w800,
                          color: AppColors.textPrimary,
                        ),
                      ),
                      Text(
                        '${order.isReturn ? "Return Ticket" : "Order"} #${order.orderNumber}',
                        style: const TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w600,
                          color: AppColors.textSecondary,
                        ),
                      ),
                    ],
                  ),
                ),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                  decoration: BoxDecoration(
                    color: AppColors.deliveryAmberBg,
                    borderRadius: BorderRadius.circular(20),
                  ),
                  child: Row(
                    children: [
                      const Icon(Icons.timer_outlined, size: 14, color: AppColors.deliveryAmber),
                      const SizedBox(width: 4),
                      Text(
                        '${_countdownSeconds}s',
                        style: const TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w800,
                          color: AppColors.deliveryAmber,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 16),
            const Divider(color: AppColors.borderHairline, height: 1),
            const SizedBox(height: 16),

            // Payout Highlight Card
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
              decoration: BoxDecoration(
                color: AppColors.surfacePorcelain,
                borderRadius: AppDimensions.roundedMd,
                border: Border.all(color: AppColors.borderHairline),
              ),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text(
                        'Estimated Earning',
                        style: TextStyle(
                          fontSize: 12,
                          color: AppColors.textSecondary,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        CurrencyFormatter.format(order.riderEarning),
                        style: const TextStyle(
                          fontSize: 22,
                          fontWeight: FontWeight.w900,
                          color: AppColors.dutyOnline,
                        ),
                      ),
                    ],
                  ),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                    decoration: BoxDecoration(
                      color: Colors.white,
                      borderRadius: BorderRadius.circular(8),
                      border: Border.all(color: AppColors.borderHairline),
                    ),
                    child: Row(
                      children: [
                        const Icon(Icons.route_outlined, size: 16, color: AppColors.textSecondary),
                        const SizedBox(width: 4),
                        const Text(
                          '~3.2 km total',
                          style: TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w700,
                            color: AppColors.textPrimary,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 16),

            // Route points: For delivery (Store -> Customer), for return (Customer -> Store)
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Column(
                  children: [
                    Icon(
                      order.isReturn ? Icons.person_pin_circle_rounded : Icons.circle,
                      size: order.isReturn ? 16 : 12,
                      color: AppColors.primaryMaroon,
                    ),
                    Container(width: 2, height: 38, color: AppColors.borderHairline),
                    Icon(
                      order.isReturn ? Icons.storefront_rounded : Icons.location_on,
                      size: 16,
                      color: AppColors.dutyOnline,
                    ),
                  ],
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          if (order.isReturn)
                            Container(
                              padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                              margin: const EdgeInsets.only(right: 6),
                              decoration: BoxDecoration(
                                color: const Color(0xFFFEF2F2),
                                borderRadius: BorderRadius.circular(4),
                              ),
                              child: const Text('PICKUP', style: TextStyle(fontSize: 9.5, fontWeight: FontWeight.w800, color: AppColors.primaryMaroon)),
                            ),
                          Expanded(
                            child: Text(
                              order.isReturn ? order.customerName : order.storeName,
                              style: const TextStyle(
                                fontSize: 14,
                                fontWeight: FontWeight.w700,
                                color: AppColors.textPrimary,
                              ),
                            ),
                          ),
                        ],
                      ),
                      Text(
                        order.isReturn ? order.customerAddress : order.storeAddress,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 12,
                          color: AppColors.textSecondary,
                        ),
                      ),
                      const SizedBox(height: 18),
                      Row(
                        children: [
                          if (order.isReturn)
                            Container(
                              padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                              margin: const EdgeInsets.only(right: 6),
                              decoration: BoxDecoration(
                                color: AppColors.dutyOnlineBg,
                                borderRadius: BorderRadius.circular(4),
                              ),
                              child: const Text('RETURN TO STORE', style: TextStyle(fontSize: 9.5, fontWeight: FontWeight.w800, color: AppColors.dutyOnline)),
                            ),
                          Expanded(
                            child: Text(
                              order.isReturn ? order.storeName : order.customerName,
                              style: const TextStyle(
                                fontSize: 14,
                                fontWeight: FontWeight.w700,
                                color: AppColors.textPrimary,
                              ),
                            ),
                          ),
                        ],
                      ),
                      Text(
                        order.isReturn ? order.storeAddress : order.customerAddress,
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
              ],
            ),
            const SizedBox(height: 16),

            // Items and Payment / Return Badge
            Row(
              children: [
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                  decoration: BoxDecoration(
                    color: AppColors.surfaceSubtle,
                    borderRadius: BorderRadius.circular(6),
                  ),
                  child: Text(
                    '${order.items.length} Meat Item${order.items.length > 1 ? 's' : ''}',
                    style: const TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w600,
                      color: AppColors.textPrimary,
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                  decoration: BoxDecoration(
                    color: order.isReturn
                        ? const Color(0xFFEFF6FF)
                        : (order.isCod ? AppColors.deliveryAmberBg : AppColors.dutyOnlineBg),
                    borderRadius: BorderRadius.circular(6),
                  ),
                  child: Text(
                    order.isReturn
                        ? 'Return Handover (Quality Check)'
                        : (order.isCod ? 'Cash on Delivery (${CurrencyFormatter.format(order.totalAmount)})' : 'Prepaid Online'),
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                      color: order.isReturn
                          ? const Color(0xFF1D4ED8)
                          : (order.isCod ? AppColors.deliveryAmber : AppColors.dutyOnline),
                    ),
                  ),
                ),
              ],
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
            const SizedBox(height: 24),

            // Action Buttons: Accept / Reject
            Row(
              children: [
                Expanded(
                  flex: 2,
                  child: SizedBox(
                    height: 50,
                    child: OutlinedButton(
                      onPressed: _isProcessing ? null : _handleReject,
                      style: OutlinedButton.styleFrom(
                        side: const BorderSide(color: AppColors.borderSubtle),
                        shape: RoundedRectangleBorder(
                          borderRadius: AppDimensions.roundedMd,
                        ),
                      ),
                      child: const Text(
                        'Decline',
                        style: TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w600,
                          color: AppColors.textSecondary,
                        ),
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  flex: 3,
                  child: SizedBox(
                    height: 50,
                    child: ElevatedButton(
                      onPressed: _isProcessing ? null : _handleAccept,
                      style: ElevatedButton.styleFrom(
                        backgroundColor: AppColors.dutyOnline,
                        foregroundColor: Colors.white,
                        elevation: 0,
                        shape: RoundedRectangleBorder(
                          borderRadius: AppDimensions.roundedMd,
                        ),
                      ),
                      child: _isProcessing
                          ? const SizedBox(
                              width: 22,
                              height: 22,
                              child: CircularProgressIndicator(
                                strokeWidth: 2.5,
                                valueColor: AlwaysStoppedAnimation<Color>(Colors.white),
                              ),
                            )
                          : Text(
                              order.isReturn ? 'Accept Pickup' : 'Accept Delivery',
                              style: const TextStyle(
                                fontSize: 16,
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                    ),
                  ),
                ),
              ],
            ),
          ],
        ),
      );
  }
}
