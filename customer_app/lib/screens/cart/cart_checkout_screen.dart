import 'package:cached_network_image/cached_network_image.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../../core/constants/api_endpoints.dart';
import '../../core/constants/app_colors.dart';
import '../../core/constants/app_dimensions.dart';
import '../../core/network/api_client.dart';
import '../../core/utils/currency_formatter.dart';
import '../../core/utils/delivery_slot_display.dart';
import '../../core/utils/page_transitions.dart';
import '../../providers/cart_provider.dart';
import '../../providers/location_provider.dart';
import '../../widgets/common/address_form_sheet.dart';
import '../../widgets/common/quantity_stepper.dart';
import '../orders/order_tracking_screen.dart';
import '../../core/constants/app_config.dart';
import '../../core/services/razorpay_service.dart';

import '../auth/login_screen.dart';
import '../../providers/auth_provider.dart';
import '../../models/order_model.dart';
import '../../models/store_model.dart';
import '../../models/product_model.dart';
import '../../models/user_model.dart';
import 'dart:math' as math;

class CartCheckoutScreen extends StatefulWidget {
  const CartCheckoutScreen({super.key});

  @override
  State<CartCheckoutScreen> createState() => _CartCheckoutScreenState();
}

class _CartCheckoutScreenState extends State<CartCheckoutScreen> {
  final TextEditingController _couponController = TextEditingController();
  final TextEditingController _customTipController = TextEditingController();
  final TextEditingController _pickupInstructionController = TextEditingController();
  final TextEditingController _receiverPhoneController = TextEditingController();
  final TextEditingController _receiverNameController = TextEditingController();
  bool _isOrderingForSomeoneElse = false;
  String _fulfillmentType = 'delivery'; // 'delivery' or 'pickup'
  String _selectedPaymentMethod = 'cod'; // 'cod', 'payu', 'wallet'
  bool _codEnabled = true;
  bool _onlineEnabled = true;
  bool _walletEnabled = true;
  bool _payuConfigured = true;
  String _selectedSlot = '90 Min Delivery'; // 'Express Delivery (60 min)', '90 Min Delivery', 'Custom Delivery'
  String _selectedCustomSlot = '';
  List<ProductModel> _crossSellItems = [];
  bool _isLoadingCrossSell = false;
  bool _isPlacingOrder = false;
  int _selectedTip = 0;
  bool _showCustomTipInput = false;
  String _deliveryInstruction = '';
  bool _isCouponsExpanded = false;

  late final PayUService _payUService;
  Map<String, dynamic>? _pendingPayUParams;
  Map<String, dynamic>? _pendingPayUOrderDetails;

  List<StoreModel> _stores = [];
  String _selectedStoreId = 'S001';
  bool _showStorePickerInDelivery = false;
  bool _isLoadingStores = false;
  Map<String, dynamic>? _locationVerification;

  bool _isValidSavedAddressId(AddressModel? addr) {
    if (addr == null) return false;
    final id = addr.id.trim();
    return id.isNotEmpty &&
        !id.startsWith('gps-') &&
        !id.startsWith('addr-') &&
        id != 'loc-selected';
  }

  bool _needsLocationConfirmation(AddressModel? selAddr, StoreModel? selStore, bool isPickup) {
    if (isPickup || selAddr == null) return false;
    final serverVerified = _locationVerification?['status'] == 'verified' &&
        (selStore?.requiresLocationConfirmation != true);
    if (serverVerified) return false;
    final hasValidCoords = selAddr.latitude != null &&
        selAddr.longitude != null &&
        selAddr.latitude != 0 &&
        selAddr.longitude != 0;
    return !hasValidCoords ||
        selAddr.isApproximate ||
        (_locationVerification?['requiresConfirmation'] == true) ||
        (selStore?.requiresLocationConfirmation == true);
  }

  bool _isOutsideDeliveryRange(AddressModel? selAddr, StoreModel? selStore, bool isPickup, bool needsConfirm) {
    if (isPickup || selAddr == null || selStore == null) return false;
    final radiusLimit = selStore.deliveryRadiusKm ?? 10.0;
    if (selStore.distanceKm != null && selStore.distanceKm! > radiusLimit) return true;
    return !needsConfirm && !selStore.isWithinRadius;
  }

  DateTime _getISTNow() {
    final nowUtc = DateTime.now().toUtc();
    return nowUtc.add(const Duration(hours: 5, minutes: 30));
  }

  bool _isNightAfter8PM() {
    final ist = _getISTNow();
    final hour = ist.hour;
    final minute = ist.minute;
    return hour >= 20 || (hour == 19 && minute >= 59);
  }

  bool _isEarlyMorningBefore8AM() {
    final ist = _getISTNow();
    return ist.hour < 8;
  }

  bool _isAfter8PM() {
    return _isNightAfter8PM() || _isEarlyMorningBefore8AM();
  }

  String _formatTime12(String? t) {
    if (t == null || t.isEmpty) return '';
    final parts = t.split(':');
    final hStr = parts[0];
    final mStr = parts.length > 1 ? parts[1] : '00';
    final h = int.tryParse(hStr);
    if (h == null) return t;
    final ampm = h >= 12 ? 'PM' : 'AM';
    var displayH = h > 12 ? h - 12 : h;
    if (displayH == 0) displayH = 12;
    return '$displayH:$mStr $ampm';
  }

  List<Map<String, dynamic>> _getHourlySlots() {
    final currentHour = _getISTNow().hour;
    final selStore = _selectedStore;
    final todaySpecial = selStore?.todaySpecialSchedule;
    int specialOpenH = 8;
    int specialCloseH = 20;

    if (todaySpecial != null) {
      if (todaySpecial['mode'] == 'closed') {
        specialOpenH = 24;
        specialCloseH = 0;
      } else {
        if (todaySpecial['openTime'] != null) {
          final parts = todaySpecial['openTime'].toString().split(':');
          final h = int.tryParse(parts[0]);
          if (h != null) specialOpenH = h;
        }
        if (todaySpecial['closeTime'] != null) {
          final parts = todaySpecial['closeTime'].toString().split(':');
          final h = int.tryParse(parts[0]);
          if (h != null) specialCloseH = h;
        }
      }
    }

    final all = [
      {'start': 8, 'label': '08:00 AM - 09:00 AM'},
      {'start': 9, 'label': '09:00 AM - 10:00 AM'},
      {'start': 10, 'label': '10:00 AM - 11:00 AM'},
      {'start': 11, 'label': '11:00 AM - 12:00 PM'},
      {'start': 12, 'label': '12:00 PM - 01:00 PM'},
      {'start': 13, 'label': '01:00 PM - 02:00 PM'},
      {'start': 14, 'label': '02:00 PM - 03:00 PM'},
      {'start': 15, 'label': '03:00 PM - 04:00 PM'},
      {'start': 16, 'label': '04:00 PM - 05:00 PM'},
      {'start': 17, 'label': '05:00 PM - 06:00 PM'},
      {'start': 18, 'label': '06:00 PM - 07:00 PM'},
      {'start': 19, 'label': '07:00 PM - 08:00 PM'},
    ];

    return all.map((s) {
      final start = s['start'] as int;
      final isPassed = start <= currentHour || start < specialOpenH || start >= specialCloseH;
      return {
        'label': s['label'] as String,
        'start': start,
        'isPassed': isPassed,
      };
    }).toList();
  }

  bool _isBeforeLaterSpecialOpen(StoreModel? selStore) {
    if (selStore == null) return false;
    final mode = selStore.todaySpecialSchedule?['mode'];
    if (mode != 'late_opening' && mode != 'custom_hours') return false;
    final openTime = selStore.specialOpenTime ?? '08:00';
    return openTime.compareTo('08:00') > 0 && selStore.isBeforeSpecialOpen();
  }

  Future<void> _fetchCrossSellItems() async {
    setState(() => _isLoadingCrossSell = true);
    try {
      final storeParam = _selectedStoreId.isNotEmpty ? '?storeId=$_selectedStoreId' : '';
      final res = await ApiClient().get('/cross-sell$storeParam');
      final dynamic rawData = res.data;
      final dynamic rawList = rawData is Map
          ? (rawData['data'] ?? rawData['items'] ?? rawData['crossSellItems'])
          : null;
      if (rawData != null && rawData['success'] == true && rawList is List) {
        final list = (rawList as List)
            .map((e) => ProductModel.fromJson(Map<String, dynamic>.from(e as Map)))
            .toList();
        if (mounted) {
          setState(() {
            _crossSellItems = list;
          });
        }
      } else if (mounted) {
        setState(() {
          _crossSellItems = [];
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          _crossSellItems = [];
        });
      }
    } finally {
      if (mounted) setState(() => _isLoadingCrossSell = false);
    }
  }

  @override
  void initState() {
    super.initState();
    _payUService = PayUService(
      onSuccess: _onPayUSuccess,
      onFailure: _onPayUFailure,
      onCancel: _onPayUCancel,
    );
    _initDefaultStores();
    _crossSellItems = [];
    final available = _getHourlySlots().where((s) => s['isPassed'] == false).toList();
    _selectedCustomSlot = available.isNotEmpty
        ? (available.first['label'] as String)
        : '';
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) {
        final location = context.read<LocationProvider>();
        final prevAddr = location.selectedAddress;
        if (prevAddr != null) {
          _fetchStores();
        }
        location.fetchAddresses().then((_) {
          if (!mounted) return;
          final afterAddr = context.read<LocationProvider>().selectedAddress;
          final changed = afterAddr?.id != prevAddr?.id ||
              afterAddr?.latitude != prevAddr?.latitude ||
              afterAddr?.longitude != prevAddr?.longitude ||
              afterAddr?.isApproximate != prevAddr?.isApproximate ||
              _locationVerification?['status'] != 'verified';
          if (changed) {
            _fetchStores();
          }
        });
        context.read<CartProvider>().fetchCartFromServer();
        context.read<CartProvider>().fetchAvailableCoupons();
        _fetchCrossSellItems();
        _fetchPaymentSettings();
        _checkAndPromptPincodeIfNeeded();
      }
    });
  }

  Future<void> _fetchPaymentSettings() async {
    try {
      final res = await ApiClient().get('/payment/settings');
      final s = res.data != null ? (res.data['paymentSettings'] ?? res.data['settings']) : null;
      if (res.data != null && res.data['success'] == true && s != null) {
        if (mounted) {
          setState(() {
            _codEnabled = s['codEnabled'] != false;
            _onlineEnabled = s['onlineEnabled'] != false;
            _walletEnabled = s['walletEnabled'] != false;
            _payuConfigured = s['payuConfigured'] != false;

            // Auto-fallback if currently selected payment method is disabled
            if (_selectedPaymentMethod == 'cod' && !_codEnabled) {
              if (_onlineEnabled && _payuConfigured) {
                _selectedPaymentMethod = 'payu';
              } else if (_walletEnabled) {
                _selectedPaymentMethod = 'wallet';
              }
            } else if (_selectedPaymentMethod == 'payu' && (!_onlineEnabled || !_payuConfigured)) {
              if (_codEnabled) {
                _selectedPaymentMethod = 'cod';
              } else if (_walletEnabled) {
                _selectedPaymentMethod = 'wallet';
              }
            } else if (_selectedPaymentMethod == 'wallet' && !_walletEnabled) {
              if (_codEnabled) {
                _selectedPaymentMethod = 'cod';
              } else if (_onlineEnabled && _payuConfigured) {
                _selectedPaymentMethod = 'payu';
              }
            }
          });
        }
      }
    } catch (e) {
      debugPrint('[Checkout] Error fetching payment settings: $e');
    }
  }

  void _initDefaultStores() {
    _stores = [
      const StoreModel(
        storeId: 'S001',
        name: "TeFFe's — Central Store",
        address: 'Harmu Road, Ranchi, Jharkhand 834001',
        city: 'Ranchi',
        phone: '+91 9779687955',
        status: 'Active',
        pickupEnabled: true,
        deliveryEnabled: true,
        timings: '08:00 AM - 08:00 PM',
        distance: '0.8 km away',
        isAvailable: true,
      ),
      const StoreModel(
        storeId: 'S004',
        name: "TeFFe's — Doranda Hub",
        address: 'North office pada doranda, Ranchi, Jharkhand 834002',
        city: 'Ranchi',
        phone: '+91 9279682955',
        status: 'Active',
        pickupEnabled: true,
        deliveryEnabled: true,
        timings: '08:00 AM - 08:00 PM',
        distance: '1.6 km away',
        isAvailable: true,
      ),
    ];
    _selectedStoreId = _stores.first.storeId;
  }

  Future<void> _fetchStores() async {
    if (!mounted) return;
    setState(() => _isLoadingStores = true);
    try {
      final location = context.read<LocationProvider>();
      final cart = context.read<CartProvider>();

      final selAddr = location.selectedAddress;
      // Read coordinates strictly from the selected address object (never mix stale GPS)
      final double? addrLat = (selAddr?.latitude != null && selAddr!.latitude != 0) ? selAddr.latitude : null;
      final double? addrLng = (selAddr?.longitude != null && selAddr!.longitude != 0) ? selAddr.longitude : null;

      final itemsPayload = cart.items.values.map((it) => {
        'productId': it.product.id,
        'name': it.product.name,
        'quantity': it.quantity,
      }).toList();

      final payload = {
        'type': _fulfillmentType,
        'fulfillmentType': _fulfillmentType,
        if (addrLat != null) 'lat': addrLat,
        if (addrLng != null) 'lng': addrLng,
        if (addrLat != null) 'customerLat': addrLat,
        if (addrLng != null) 'customerLng': addrLng,
        if (selAddr?.locationPrecision != null) 'locationPrecision': selAddr!.locationPrecision,
        if (selAddr != null) 'isApproximate': selAddr.isApproximate,
        'city': selAddr?.city ?? '',
        'pincode': selAddr?.pincode ?? '',
        'shippingAddress': location.activeAddressString,
        'address': location.activeAddressString,
        'items': itemsPayload,
      };

      final api = ApiClient();
      final res = await api.post(ApiEndpoints.availableStores, data: payload);

      if (res.data != null && res.data['success'] == true && res.data['stores'] is List) {
        final locVerif = res.data['locationVerification'] is Map
            ? Map<String, dynamic>.from(res.data['locationVerification'] as Map)
            : null;
        final list = (res.data['stores'] as List)
            .asMap()
            .entries
            .map((entry) => StoreModel.fromJson(entry.value as Map<String, dynamic>, entry.key))
            .where((s) => s.status.toLowerCase() != 'inactive')
            .toList();

        if (list.isNotEmpty && mounted) {
          if (locVerif?['status'] == 'verified' &&
              locVerif?['resolvedLat'] is num &&
              locVerif?['resolvedLng'] is num &&
              _fulfillmentType != 'pickup') {
            location.markSelectedAddressVerified(
              (locVerif!['resolvedLat'] as num).toDouble(),
              (locVerif['resolvedLng'] as num).toDouble(),
              precision: (locVerif['precision'] ?? 'exact').toString(),
            );
          }

          setState(() {
            _locationVerification = locVerif;
            _stores = list;

            String? suggestedId;
            if (res.data['suggestedStore'] != null && res.data['suggestedStore'] is Map) {
              suggestedId = (res.data['suggestedStore']['storeId'] ?? res.data['suggestedStore']['id'])?.toString();
            }

            final firstAvail = _stores.where((s) => s.isAvailable).isNotEmpty
                ? _stores.firstWhere((s) => s.isAvailable)
                : (_stores.where((s) => s.isInventoryAvailable).isNotEmpty
                    ? _stores.firstWhere((s) => s.isInventoryAvailable)
                    : _stores.first);

            final isPickupMode = _fulfillmentType == 'pickup';

            if (!isPickupMode) {
              // In Home Delivery: strictly auto-select nearest suggested store from server
              if (suggestedId != null && _stores.any((s) => s.storeId == suggestedId)) {
                _selectedStoreId = suggestedId;
              } else {
                _selectedStoreId = firstAvail.storeId;
              }
            } else {
              // In Store Pickup: keep user selection if valid and in stock; otherwise default to suggested
              final currentSel = _stores.where((s) => s.storeId == _selectedStoreId).isNotEmpty
                  ? _stores.firstWhere((s) => s.storeId == _selectedStoreId)
                  : null;

              if (currentSel == null || !currentSel.isInventoryAvailable) {
                if (suggestedId != null && _stores.any((s) => s.storeId == suggestedId)) {
                  _selectedStoreId = suggestedId;
                } else {
                  _selectedStoreId = firstAvail.storeId;
                }
              }
            }

            final currentStore = _stores.firstWhere(
              (s) => s.storeId == _selectedStoreId,
              orElse: () => firstAvail,
            );
            cart.updateDeliveryConfig(
              freeDeliveryThreshold: currentStore.freeDeliveryThreshold,
              standardDeliveryFee: currentStore.standardDeliveryFee,
            );
          });
          _fetchCrossSellItems();
        }
      }
    } catch (e) {
      debugPrint('Error fetching available stores: $e');
    } finally {
      if (mounted) {
        setState(() => _isLoadingStores = false);
      }
    }
  }

  StoreModel? get _selectedStore {
    try {
      return _stores.firstWhere((s) => s.storeId == _selectedStoreId);
    } catch (_) {
      return _stores.isNotEmpty ? _stores.first : null;
    }
  }

  @override
  void dispose() {
    _couponController.dispose();
    _customTipController.dispose();
    _pickupInstructionController.dispose();
    _receiverPhoneController.dispose();
    _receiverNameController.dispose();
    super.dispose();
  }

  void _checkAndPromptPincodeIfNeeded() {
    if (!mounted || _fulfillmentType == 'pickup') return;
    final location = context.read<LocationProvider>();
    final addr = location.selectedAddress;
    if (addr != null && (addr.latitude == null || addr.longitude == null)) {
      _showPincodeVerificationModal(context, addr);
    }
  }

  void _showPincodeVerificationModal(BuildContext context, AddressModel address) {
    final pincodeController = TextEditingController(text: address.pincode.isNotEmpty ? address.pincode : '');
    bool isVerifying = false;
    String? errorMessage;

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(22)),
      ),
      builder: (ctx) {
        return StatefulBuilder(
          builder: (context, setModalState) {
            final bottomPadding = (MediaQuery.of(ctx).viewInsets.bottom > 0
                ? MediaQuery.of(ctx).viewInsets.bottom
                : MediaQuery.of(ctx).viewPadding.bottom) + AppDimensions.spaceMd;

            return SafeArea(
              bottom: true,
              child: Padding(
                padding: EdgeInsets.only(
                  left: AppDimensions.spaceMd,
                  right: AppDimensions.spaceMd,
                  top: AppDimensions.spaceMd,
                  bottom: bottomPadding,
                ),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Row(
                          children: [
                            Container(
                              padding: const EdgeInsets.all(8),
                              decoration: BoxDecoration(
                                color: AppColors.primaryLight,
                                borderRadius: BorderRadius.circular(10),
                              ),
                              child: const Icon(Icons.pin_drop_rounded, color: AppColors.primaryMaroon, size: 20),
                            ),
                            const SizedBox(width: 10),
                            const Text(
                              'Verify Delivery Pincode',
                              style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
                            ),
                          ],
                        ),
                        IconButton(
                          icon: const Icon(Icons.close_rounded),
                          onPressed: () => Navigator.pop(ctx),
                        ),
                      ],
                    ),
                    const SizedBox(height: 12),
                    Container(
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(
                        color: AppColors.surfaceSubtle,
                        borderRadius: BorderRadius.circular(8),
                      ),
                      child: Row(
                        children: [
                          const Icon(Icons.home_outlined, size: 16, color: AppColors.textSecondary),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              address.fullAddress,
                              style: const TextStyle(fontSize: 12, color: AppColors.textPrimary, fontWeight: FontWeight.w500),
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 12),
                    const Text(
                      'Enter your 6-digit delivery pincode to confirm store availability:',
                      style: TextStyle(fontSize: 13, color: AppColors.textSecondary),
                    ),
                    const SizedBox(height: 8),
                    TextField(
                      controller: pincodeController,
                      keyboardType: TextInputType.number,
                      maxLength: 6,
                      decoration: InputDecoration(
                        counterText: '',
                        hintText: 'Enter 6-digit Pincode (e.g. 834001 or 411038)',
                        filled: true,
                        fillColor: AppColors.surfaceSubtle,
                        border: OutlineInputBorder(
                          borderRadius: AppDimensions.roundedMd,
                          borderSide: BorderSide.none,
                        ),
                        prefixIcon: const Icon(Icons.location_on_outlined, color: AppColors.textMuted),
                      ),
                    ),
                    if (errorMessage != null) ...[
                      const SizedBox(height: 6),
                      Text(
                        errorMessage!,
                        style: const TextStyle(color: Colors.red, fontSize: 12, fontWeight: FontWeight.w600),
                      ),
                    ],
                    const SizedBox(height: 16),
                    SizedBox(
                      width: double.infinity,
                      height: 48,
                      child: ElevatedButton(
                        style: ElevatedButton.styleFrom(
                          backgroundColor: AppColors.primaryMaroon,
                          shape: RoundedRectangleBorder(borderRadius: AppDimensions.roundedMd),
                        ),
                        onPressed: isVerifying
                            ? null
                            : () async {
                                final cleanPin = pincodeController.text.replaceAll(RegExp(r'\D'), '').trim();
                                if (cleanPin.length != 6) {
                                  setModalState(() => errorMessage = 'Please enter a valid 6-digit pincode');
                                  return;
                                }

                                setModalState(() {
                                  isVerifying = true;
                                  errorMessage = null;
                                });

                                final locProvider = context.read<LocationProvider>();
                                final success = await locProvider.verifyAndSaveAddressCoordinates(
                                  addressId: address.id,
                                  pincode: cleanPin,
                                );

                                if (ctx.mounted) Navigator.pop(ctx);

                                if (mounted) {
                                  await _fetchStores();
                                  if (success) {
                                    ScaffoldMessenger.of(context).showSnackBar(
                                      const SnackBar(
                                        content: Text('Delivery address pincode verified & updated!'),
                                        behavior: SnackBarBehavior.floating,
                                      ),
                                    );
                                  } else {
                                    ScaffoldMessenger.of(context).showSnackBar(
                                      const SnackBar(
                                        content: Text('Could not resolve coordinates for this pincode. Please try again.'),
                                        backgroundColor: Colors.red,
                                        behavior: SnackBarBehavior.floating,
                                      ),
                                    );
                                  }
                                }
                              },
                        child: isVerifying
                            ? const SizedBox(
                                width: 20,
                                height: 20,
                                child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                              )
                            : const Text(
                                'Verify & Continue',
                                style: TextStyle(fontWeight: FontWeight.w800, color: Colors.white, fontSize: 15),
                              ),
                      ),
                    ),
                  ],
                ),
              ),
            );
          },
        );
      },
    );
  }

  /// Prompts for customer's full name if name is empty or default placeholder (Point 4 - No emojis)
  void _showMandatoryNameDialog(BuildContext context, AuthProvider auth, CartProvider cart, LocationProvider location) {
    final nameController = TextEditingController();
    bool isSaving = false;

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(22)),
      ),
      builder: (ctx) {
        return StatefulBuilder(
          builder: (context, setModalState) {
            final bottomPadding = (MediaQuery.of(ctx).viewInsets.bottom > 0
                ? MediaQuery.of(ctx).viewInsets.bottom
                : MediaQuery.of(ctx).viewPadding.bottom) + AppDimensions.spaceMd;

            return SafeArea(
              bottom: true,
              child: Padding(
                padding: EdgeInsets.only(
                  left: AppDimensions.spaceMd,
                  right: AppDimensions.spaceMd,
                  top: AppDimensions.spaceMd,
                  bottom: bottomPadding,
                ),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        const Text(
                          'Enter Full Name',
                          style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800, color: AppColors.textPrimary),
                        ),
                        IconButton(
                          icon: const Icon(Icons.close_rounded),
                          onPressed: () => Navigator.pop(ctx),
                        ),
                      ],
                    ),
                    const SizedBox(height: 6),
                    const Text(
                      'Please enter your full name so our fulfilling store and delivery partner can identify your order.',
                      style: TextStyle(fontSize: 13, color: AppColors.textSecondary, height: 1.4),
                    ),
                    const SizedBox(height: 16),
                    TextField(
                      controller: nameController,
                      autofocus: true,
                      textCapitalization: TextCapitalization.words,
                      decoration: InputDecoration(
                        labelText: 'Your Full Name *',
                        hintText: 'e.g. Rahul Sharma',
                        filled: true,
                        fillColor: AppColors.surfaceSubtle,
                        border: OutlineInputBorder(
                          borderRadius: AppDimensions.roundedMd,
                          borderSide: BorderSide.none,
                        ),
                      ),
                    ),
                    const SizedBox(height: 18),
                    SizedBox(
                      width: double.infinity,
                      height: 48,
                      child: ElevatedButton(
                        style: ElevatedButton.styleFrom(
                          backgroundColor: AppColors.primaryMaroon,
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                        ),
                        onPressed: isSaving
                            ? null
                            : () async {
                                final cleanName = nameController.text.trim();
                                if (cleanName.isEmpty || cleanName.length < 2) {
                                  ScaffoldMessenger.of(context).showSnackBar(
                                    const SnackBar(
                                      content: Text('Please enter a valid full name (at least 2 letters).'),
                                      backgroundColor: AppColors.primaryMaroon,
                                    ),
                                  );
                                  return;
                                }
                                setModalState(() => isSaving = true);
                                final ok = await auth.updateProfileDetails(
                                  name: cleanName,
                                  phone: auth.user?.phone ?? '',
                                  email: auth.user?.email ?? '',
                                );
                                if (ctx.mounted) Navigator.pop(ctx);
                                if (ok && mounted) {
                                  ScaffoldMessenger.of(context).showSnackBar(
                                    SnackBar(
                                      content: Text('Name updated to $cleanName. Proceeding to checkout.'),
                                      backgroundColor: const Color(0xFF16A34A),
                                    ),
                                  );
                                  _handlePlaceOrder(cart, location, auth);
                                }
                              },
                        child: isSaving
                            ? const SizedBox(
                                width: 22,
                                height: 22,
                                child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2),
                              )
                            : const Text(
                                'Save & Proceed with Order',
                                style: TextStyle(fontWeight: FontWeight.bold, fontSize: 14, color: Colors.white),
                              ),
                      ),
                    ),
                  ],
                ),
              ),
            );
          },
        );
      },
    );
  }

  void _showAddAddressDialog(BuildContext context, LocationProvider location) {
    showUnifiedAddressFormSheet(
      context: context,
      location: location,
      title: 'Add New Delivery Address',
      submitLabel: 'Save Address',
      onSaved: () {
        _fetchStores();
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Address saved & selected for delivery!')),
          );
        }
      },
    );
  }

  void _showAddressPicker(BuildContext context, LocationProvider location) {
    location.fetchAddresses();
    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (ctx) {
        final bottomPadding = (MediaQuery.of(ctx).viewInsets.bottom > 0
            ? MediaQuery.of(ctx).viewInsets.bottom
            : MediaQuery.of(ctx).viewPadding.bottom) + AppDimensions.spaceMd;
        return SafeArea(
          bottom: true,
          child: Container(
            padding: EdgeInsets.only(
              left: AppDimensions.spaceMd,
              right: AppDimensions.spaceMd,
              top: AppDimensions.spaceMd,
              bottom: bottomPadding,
            ),
            constraints: BoxConstraints(
              maxHeight: MediaQuery.of(context).size.height * 0.75,
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const Text('Select Delivery Address', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
                  IconButton(
                    icon: const Icon(Icons.close_rounded),
                    onPressed: () => Navigator.pop(ctx),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              // 1. "Use Current Location" (GPS) Option
              InkWell(
                onTap: () async {
                  Navigator.pop(ctx);
                  final ok = await location.detectGpsLocation(userTriggered: true);
                  _fetchStores();
                  final canOpenSettings =
                      location.lastGpsErrorCode == 'service_disabled' ||
                      location.lastGpsErrorCode == 'permission_denied_forever';
                  if (context.mounted) {
                    ScaffoldMessenger.of(context).showSnackBar(
                      SnackBar(
                        content: Row(
                          children: [
                            const Icon(Icons.my_location_rounded, color: Colors.white, size: 18),
                            const SizedBox(width: 8),
                            Expanded(
                              child: Text(
                                ok
                                    ? 'Location detected: ${location.activeAddressString}'
                                    : (location.lastGpsErrorMessage ?? 'Could not detect GPS location'),
                              ),
                            ),
                          ],
                        ),
                        action: (!ok && canOpenSettings)
                            ? SnackBarAction(
                                label: 'Settings',
                                textColor: Colors.amberAccent,
                                onPressed: () => location.openRelevantLocationSettings(),
                              )
                            : null,
                        backgroundColor: AppColors.primaryMaroon,
                        behavior: SnackBarBehavior.floating,
                        duration: Duration(seconds: ok ? 3 : 4),
                      ),
                    );
                  }
                },
                borderRadius: BorderRadius.circular(12),
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                  decoration: BoxDecoration(
                    color: AppColors.primaryLight.withValues(alpha: 0.35),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: AppColors.primaryMaroon.withValues(alpha: 0.3)),
                  ),
                  child: Row(
                    children: [
                      Container(
                        padding: const EdgeInsets.all(6),
                        decoration: const BoxDecoration(
                          color: AppColors.primaryMaroon,
                          shape: BoxShape.circle,
                        ),
                        child: const Icon(Icons.my_location_rounded, color: Colors.white, size: 16),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Text(
                              'Use Current Location (GPS)',
                              style: TextStyle(
                                color: AppColors.primaryMaroon,
                                fontWeight: FontWeight.w800,
                                fontSize: 13.5,
                              ),
                            ),
                            const SizedBox(height: 2),
                            Text(
                              location.isGpsDetected
                                  ? 'Live GPS • ${location.activeAddressString}'
                                  : 'Detect live location via device GPS',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(fontSize: 11, color: AppColors.textSecondary),
                            ),
                          ],
                        ),
                      ),
                      const Icon(Icons.arrow_forward_ios_rounded, size: 14, color: AppColors.primaryMaroon),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 8),
              // 2. "+ Add New Delivery Address" Option
              InkWell(
                onTap: () {
                  Navigator.pop(ctx);
                  _showAddAddressDialog(context, location);
                },
                borderRadius: BorderRadius.circular(12),
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                  decoration: BoxDecoration(
                    color: AppColors.primaryMaroon.withValues(alpha: 0.06),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: AppColors.primaryMaroon.withValues(alpha: 0.25)),
                  ),
                  child: const Row(
                    children: [
                      Icon(Icons.add_location_alt_rounded, color: AppColors.primaryMaroon, size: 20),
                      SizedBox(width: 10),
                      Text(
                        '+ Add New Delivery Address',
                        style: TextStyle(
                          color: AppColors.primaryMaroon,
                          fontWeight: FontWeight.w800,
                          fontSize: 13.5,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 12),
              if (location.savedAddresses.isEmpty)
                Container(
                  padding: const EdgeInsets.symmetric(vertical: 24),
                  alignment: Alignment.center,
                  child: const Text(
                    'No saved addresses yet.\nTap above to add your delivery address.',
                    textAlign: TextAlign.center,
                    style: TextStyle(color: AppColors.textSecondary, fontSize: 13),
                  ),
                )
              else
                Flexible(
                  child: ListView.separated(
                    shrinkWrap: true,
                    itemCount: location.savedAddresses.length,
                    separatorBuilder: (_, __) => const Divider(height: 1, color: AppColors.borderHairline),
                    itemBuilder: (context, idx) {
                      final addr = location.savedAddresses[idx];
                      final isSelected = location.selectedAddress?.id == addr.id;
                      return ListTile(
                        contentPadding: const EdgeInsets.symmetric(vertical: 4),
                        leading: Container(
                          width: 36,
                          height: 36,
                          decoration: BoxDecoration(
                            color: isSelected ? AppColors.primaryLight : AppColors.surfaceSubtle,
                            borderRadius: BorderRadius.circular(10),
                          ),
                          child: Icon(
                            addr.tag.toLowerCase().contains('work') || addr.tag.toLowerCase().contains('office')
                                ? Icons.business_rounded
                                : Icons.home_rounded,
                            color: isSelected ? AppColors.primaryMaroon : AppColors.textSecondary,
                            size: 20,
                          ),
                        ),
                        title: Row(
                          children: [
                            Text(
                              addr.tag,
                              style: TextStyle(
                                fontWeight: isSelected ? FontWeight.w800 : FontWeight.w700,
                                color: isSelected ? AppColors.primaryMaroon : AppColors.textPrimary,
                                fontSize: 13.5,
                              ),
                            ),
                            if (addr.isDefault) ...[
                              const SizedBox(width: 8),
                              Container(
                                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1.5),
                                decoration: BoxDecoration(
                                  color: Colors.green.withOpacity(0.12),
                                  borderRadius: BorderRadius.circular(4),
                                ),
                                child: const Text(
                                  'DEFAULT',
                                  style: TextStyle(
                                    fontSize: 9,
                                    fontWeight: FontWeight.w800,
                                    color: Colors.green,
                                  ),
                                ),
                              ),
                            ],
                          ],
                        ),
                        subtitle: Text(
                          addr.fullAddress,
                          style: const TextStyle(fontSize: 12, color: AppColors.textSecondary),
                        ),
                        trailing: isSelected
                            ? const Icon(Icons.check_circle_rounded, color: AppColors.primaryMaroon, size: 22)
                            : const Icon(Icons.radio_button_unchecked_rounded, color: AppColors.borderHairline, size: 22),
                        onTap: () {
                          location.selectAddress(addr);
                          setState(() => _locationVerification = null);
                          Navigator.pop(ctx);
                          _fetchStores();
                          if (_fulfillmentType != 'pickup' && (addr.latitude == null || addr.longitude == null)) {
                            WidgetsBinding.instance.addPostFrameCallback((_) {
                              if (mounted) _showPincodeVerificationModal(context, addr);
                            });
                          }
                        },
                      );
                    },
                  ),
                ),
            ],
          ),
        ),
      );
    },
  );
  }

  void _showOrderSuccessToast(String orderId) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Row(
          children: [
            const Icon(Icons.check_circle_rounded, color: Colors.white, size: 22),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                'Order #$orderId Placed Successfully!\nYour order has been placed and is waiting for store confirmation.',
                style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: Colors.white, height: 1.3),
              ),
            ),
          ],
        ),
        backgroundColor: const Color(0xFF065F46),
        behavior: SnackBarBehavior.floating,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        margin: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
        duration: const Duration(seconds: 4),
      ),
    );
  }

  Future<void> _handlePlaceOrder(CartProvider cart, LocationProvider location, AuthProvider auth) async {
    // 0. Enforce user authentication: must be logged in to proceed with checkout or payment
    if (!auth.isAuthenticated) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: const Row(
            children: [
              Icon(Icons.lock_outline_rounded, color: Colors.white, size: 20),
              SizedBox(width: 8),
              Expanded(child: Text('Please log in to proceed with your order')),
            ],
          ),
          backgroundColor: AppColors.primaryMaroon,
          behavior: SnackBarBehavior.floating,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
          duration: const Duration(seconds: 3),
        ),
      );
      await Navigator.of(context).push<bool>(
        SmoothPageRoute(page: const LoginScreen()),
      );
      return;
    }

    final isPickup = _fulfillmentType == 'pickup';

    // Enforce minimum cart order amount of ₹200
    if (cart.subtotal < 200) {
      final diff = (200 - cart.subtotal).ceil();
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Minimum cart order value is ₹200. Please add ₹$diff more to proceed.'),
          backgroundColor: AppColors.primaryMaroon,
          behavior: SnackBarBehavior.floating,
        ),
      );
      return;
    }

    if (!isPickup && location.selectedAddress == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Please add a delivery address to proceed with your order.')),
      );
      _showAddAddressDialog(context, location);
      return;
    }

    final selStore = _selectedStore;
    final isSpecialClosed = selStore != null && selStore.isClosedToday;
    final isCutoffPassed = selStore != null && (selStore.todaySpecialSchedule?['mode'] == 'half_day' || selStore.todaySpecialSchedule?['mode'] == 'custom_hours') && selStore.isSpecialCutoffPassed();
    final isPreSpecialOpen = !isPickup &&
        !isSpecialClosed &&
        !isCutoffPassed &&
        !_isNightAfter8PM() &&
        _isBeforeLaterSpecialOpen(selStore);
    final isAfterHours = !isPickup && (
      isSpecialClosed ||
      isCutoffPassed ||
      _isNightAfter8PM() ||
      (_isEarlyMorningBefore8AM() && !isPreSpecialOpen)
    );
    final hourlySlots = _getHourlySlots();
    final availableCustomSlots = hourlySlots.where((s) => s['isPassed'] == false).toList();
    final bool allCustomSlotsPassed = availableCustomSlots.isEmpty;
    final effectiveCustomSlot = availableCustomSlots.any((s) => s['label'] == _selectedCustomSlot)
        ? _selectedCustomSlot
        : (availableCustomSlots.isNotEmpty ? availableCustomSlots.first['label'] as String : '');
    final holidayCtx = DeliverySlotDisplay.resolveHolidayContext(
      isSpecialClosedToday: isSpecialClosed,
      isSpecialCutoffPassed: isCutoffPassed,
      isNightAfter8PM: _isNightAfter8PM(),
      isEarlyMorningBefore8AM: _isEarlyMorningBefore8AM(),
      specialSchedules: selStore?.specialSchedules,
      todaySpecial: selStore?.todaySpecialSchedule,
    );

    final storeFreeThreshold = selStore?.freeDeliveryThreshold ?? 399.0;
    final storeStandardFee = selStore?.standardDeliveryFee ?? 40.0;
    final storeExpressFee = selStore?.expressDeliveryFee ?? 50.0;
    final storeExpressEnabled = (selStore?.isStoreOperational ?? true) && (selStore?.expressDeliveryEnabled ?? true);
    final storeRainSurgeEnabled = (selStore?.isStoreOperational ?? true) && (selStore?.rainSurgeEnabled ?? false);
    final storeRainSurgeFee = storeRainSurgeEnabled ? (selStore?.rainSurgeFee ?? 15.0) : 0.0;

    final isFreeDelivery = cart.subtotal >= storeFreeThreshold;
    final effectiveDeliveryFee = isPickup ? 0.0 : (isFreeDelivery ? 0.0 : storeStandardFee);
    final expressFee = (!isPickup && !isAfterHours && !isPreSpecialOpen && _selectedSlot.contains('60 min') && storeExpressEnabled) ? storeExpressFee : 0.0;
    final rainSurgeFee = (!isPickup && storeRainSurgeEnabled) ? storeRainSurgeFee : 0.0;
    final effectiveTip = isPickup ? 0 : _selectedTip;
    final effectiveGrandTotal = (cart.subtotal + effectiveDeliveryFee + expressFee + rainSurgeFee + effectiveTip - cart.couponDiscount).clamp(0.0, double.infinity);
    final resolvedDeliverySlot = isPickup
        ? 'Store Pickup (Counter Takeaway)'
        : isAfterHours
            ? holidayCtx.scheduledDeliverySlot
            : isPreSpecialOpen
                ? 'Delivering Today After ${_formatTime12(selStore?.specialOpenTime)}'
                : (_selectedSlot == 'Custom Delivery' && !allCustomSlotsPassed && effectiveCustomSlot.isNotEmpty)
                    ? 'Custom Delivery: $effectiveCustomSlot'
                    : (_selectedSlot.contains('60 min') && storeExpressEnabled)
                        ? _selectedSlot
                        : '90 Min Delivery';

    final selAddr = location.selectedAddress;
    if (!isPickup && selAddr == null) {
      _showAddressPicker(context, location);
      return;
    }

    final needsLocConfirm = _needsLocationConfirmation(selAddr, selStore, isPickup);
    final isOutOfRadius = _isOutsideDeliveryRange(selAddr, selStore, isPickup, needsLocConfirm);

    if (isOutOfRadius) {
      final distStr = selStore?.distanceKm != null ? '${selStore!.distanceKm!.toStringAsFixed(1)} km' : 'beyond delivery limit';
      final radiusLimit = selStore?.deliveryRadiusKm?.toInt() ?? 10;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Delivery is only available within $radiusLimit km of our store (Your address is $distStr away). Please switch to Store Pickup.'),
          backgroundColor: Colors.amber.shade900,
          behavior: SnackBarBehavior.floating,
        ),
      );
      return;
    }

    if (needsLocConfirm) {
      final msg = _locationVerification?['message']?.toString() ??
          'Please confirm your exact street delivery address or detect GPS before placing your order.';
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(msg),
          backgroundColor: Colors.amber.shade900,
          behavior: SnackBarBehavior.floating,
        ),
      );
      if (selAddr != null && (selAddr.latitude == null || selAddr.longitude == null) && !selAddr.id.startsWith('gps-')) {
        _showPincodeVerificationModal(context, selAddr);
      } else {
        _showAddressPicker(context, location);
      }
      return;
    }

    if (selStore != null && !selStore.isStoreOperational) {
      final notice = (selStore.emergencyNotice != null && selStore.emergencyNotice!.trim().isNotEmpty)
          ? selStore.emergencyNotice!.trim()
          : 'Our fulfilling store (${selStore.name}) is currently paused and not accepting new orders. Please check back shortly.';
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(notice),
          backgroundColor: Colors.red.shade800,
          behavior: SnackBarBehavior.floating,
        ),
      );
      return;
    }

    if (!isPickup && _isOrderingForSomeoneElse) {
      final clean = _receiverPhoneController.text.replaceAll(RegExp(r'\D'), '');
      if (clean.length != 10) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Please enter a valid 10-digit mobile number for the receiver.'),
            backgroundColor: AppColors.primaryMaroon,
            behavior: SnackBarBehavior.floating,
          ),
        );
        return;
      }
      if (_receiverNameController.text.trim().isEmpty) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text("Please enter the receiver's name."),
            backgroundColor: AppColors.primaryMaroon,
            behavior: SnackBarBehavior.floating,
          ),
        );
        return;
      }
    }

    // Mandatory Customer Name Validation (No placeholder/empty customer names)
    final currentUserName = auth.user?.name.trim() ?? '';
    final isNameInvalid = currentUserName.isEmpty ||
        currentUserName.toLowerCase() == 'customer' ||
        currentUserName.toLowerCase() == 'valued customer' ||
        currentUserName.toLowerCase() == 'guest';

    if (isNameInvalid) {
      _showMandatoryNameDialog(context, auth, cart, location);
      return;
    }

    // Mandatory Customer Phone Validation
    final currentUserPhone = (auth.user?.phone ?? '').replaceAll(RegExp(r'\D'), '');
    if (currentUserPhone.length < 10) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Please log in with a valid 10-digit mobile number before placing your order.'),
          backgroundColor: AppColors.error,
          behavior: SnackBarBehavior.floating,
        ),
      );
      await Navigator.of(context).push<bool>(
        SmoothPageRoute(page: const LoginScreen()),
      );
      return;
    }

    if (selStore != null && !selStore.isInventoryAvailable) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Selected store (${selStore.name}) is currently out of stock for items in your cart. Please choose another store.'),
          backgroundColor: Colors.red.shade800,
          behavior: SnackBarBehavior.floating,
        ),
      );
      return;
    }

    final storeName = selStore?.name ?? "TeFFe's Store";
    final storeId = selStore?.storeId ?? 'S001';
    final shippingAddress = isPickup
        ? 'Store Pickup: ${selStore?.name ?? "Store Counter"}, ${selStore?.address ?? "Ranchi"}'
        : location.activeAddressString;
    final activeInstruction = isPickup ? _pickupInstructionController.text.trim() : _deliveryInstruction;

    final verifiedLat = (_locationVerification?['status'] == 'verified' && _locationVerification?['resolvedLat'] is num)
        ? (_locationVerification!['resolvedLat'] as num).toDouble()
        : null;
    final verifiedLng = (_locationVerification?['status'] == 'verified' && _locationVerification?['resolvedLng'] is num)
        ? (_locationVerification!['resolvedLng'] as num).toDouble()
        : null;
    final double? custLat = isPickup ? null : ((selAddr?.latitude != null && selAddr!.latitude != 0) ? selAddr.latitude : verifiedLat);
    final double? custLng = isPickup ? null : ((selAddr?.longitude != null && selAddr!.longitude != 0) ? selAddr.longitude : verifiedLng);
    final String? addressId = (!isPickup && _isValidSavedAddressId(selAddr)) ? selAddr!.id : null;
    final String? rawPincode = isPickup
        ? null
        : (selAddr?.pincode.isNotEmpty == true
            ? selAddr!.pincode
            : RegExp(r'\b\d{6}\b').firstMatch(shippingAddress)?.group(0));
    final String? cleanPincode = rawPincode?.replaceAll(RegExp(r'\D'), '');

    // Validate that selected payment method is active in store settings
    if (_selectedPaymentMethod == 'cod' && !_codEnabled) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Cash on Delivery is currently disabled by store. Please select another payment method.'),
          backgroundColor: Colors.red,
        ),
      );
      return;
    }
    if (_selectedPaymentMethod == 'payu' && (!_onlineEnabled || !_payuConfigured)) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(!_onlineEnabled
              ? 'Online payment is currently disabled by store.'
              : 'PayU is not configured by admin.'),
          backgroundColor: Colors.red,
        ),
      );
      return;
    }
    if (_selectedPaymentMethod == 'wallet' && !_walletEnabled) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Wallet payment is currently disabled by store. Please select another payment method.'),
          backgroundColor: Colors.red,
        ),
      );
      return;
    }

    // 1. If PayU is selected, directly launch PayU Checkout Pro (skip intermediate screen)
    if (_selectedPaymentMethod == 'payu') {
      _startDirectPayUCheckout(
        payableAmount: effectiveGrandTotal,
        shippingAddress: shippingAddress,
        resolvedDeliverySlot: resolvedDeliverySlot,
        storeId: storeId,
        storeName: storeName,
        activeInstruction: activeInstruction,
        isPickup: isPickup,
        expressFee: expressFee,
        rainSurgeFee: rainSurgeFee,
        effectiveDeliveryFee: effectiveDeliveryFee,
        effectiveTip: effectiveTip,
        custLat: custLat,
        custLng: custLng,
        addressId: addressId,
        pincode: cleanPincode,
        customerName: auth.user?.name,
        customerPhone: auth.user?.phone,
      );
      return;
    }

    // 2. If Wallet is selected, verify sufficient balance
    if (_selectedPaymentMethod == 'wallet') {
      final userBalance = auth.user?.walletBalance ?? 0.0;
      if (userBalance < effectiveGrandTotal) {
        showDialog(
          context: context,
          builder: (ctx) => AlertDialog(
            title: const Text('Insufficient Wallet Balance', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
            content: Text(
              'Your Teffe\'s Cash balance is ${CurrencyFormatter.format(userBalance)}, but this order requires ${CurrencyFormatter.format(effectiveGrandTotal)}. Please choose PayU or Pay at Counter.',
              style: const TextStyle(fontSize: 13),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx),
                child: const Text('Cancel'),
              ),
              ElevatedButton(
                style: ElevatedButton.styleFrom(backgroundColor: AppColors.primaryMaroon),
                onPressed: () {
                  Navigator.pop(ctx);
                  setState(() => _selectedPaymentMethod = 'payu');
                },
                child: const Text('Switch to PayU', style: TextStyle(color: Colors.white)),
              ),
            ],
          ),
        );
        return;
      }

      // Deduct wallet balance
      auth.deductWallet(effectiveGrandTotal);
    }

    setState(() => _isPlacingOrder = true);

    try {
      final orderId = 'TEF-${DateTime.now().millisecondsSinceEpoch.toString().substring(7)}';
      final payload = {
        'orderId': orderId,
        'items': cart.items.values.map((i) => {
          'productId': i.product.id,
          'name': i.product.name,
          'price': i.product.price,
          'quantity': i.quantity,
          'weight': i.selectedWeight,
          'image': i.product.image,
        }).toList(),
        'subtotal': cart.subtotal,
        'deliveryFee': effectiveDeliveryFee,
        'discount': cart.couponDiscount,
        'couponCode': cart.appliedCoupon,
        'discountAmount': cart.couponDiscount,
        'amount': effectiveGrandTotal,
        'totalAmount': effectiveGrandTotal,
        'fulfillmentType': _fulfillmentType,
        'pickupMode': isPickup,
        'tip': effectiveTip,
        'deliveryInstruction': activeInstruction,
        if (!isPickup && _isOrderingForSomeoneElse && _receiverPhoneController.text.trim().isNotEmpty) ...{
          'receiverPhone': _receiverPhoneController.text.replaceAll(RegExp(r'\D'), ''),
          'alternatePhone': _receiverPhoneController.text.replaceAll(RegExp(r'\D'), ''),
          if (_receiverNameController.text.trim().isNotEmpty)
            'receiverName': _receiverNameController.text.trim(),
        },
        'paymentMethod': _selectedPaymentMethod == 'wallet'
            ? "Teffe's Cash Wallet"
            : isPickup
                ? 'Pay at Store Counter'
                : 'Cash on Delivery (COD)',
        'paymentStatus': _selectedPaymentMethod == 'wallet' ? 'Paid' : 'Pending',
        'shippingAddress': shippingAddress,
        'address': shippingAddress,
        if (custLat != null) ...{
          'customerLat': custLat,
          'lat': custLat,
        },
        if (custLng != null) ...{
          'customerLng': custLng,
          'lng': custLng,
        },
        if (addressId != null) 'addressId': addressId,
        if (cleanPincode != null && cleanPincode.isNotEmpty) 'pincode': cleanPincode,
        'customerName': auth.user?.name ?? 'Valued Customer',
        'customerPhone': auth.user?.phone ?? '',
        'deliverySlot': resolvedDeliverySlot,
        'expressFee': expressFee,
        'rainSurgeFee': rainSurgeFee,
        'storeId': storeId,
        'storeName': storeName,
      };

      final api = ApiClient();
      try {
        final res = await api.post(ApiEndpoints.createOrder, data: payload);
        if (res.data != null && res.data['success'] == true && res.data['order'] != null) {
          final serverOrder = OrderModel.fromJson(res.data['order'] as Map<String, dynamic>);
          auth.addOrder(serverOrder);
          cart.clearCart();
          if (mounted) {
            _showOrderSuccessToast(serverOrder.orderId);
            Navigator.of(context).pushReplacement(
              SmoothPageRoute(page: OrderTrackingScreen(orderId: serverOrder.orderId)),
            );
          }
          return;
        } else if (res.data != null && res.data['success'] == false) {
          final msg = res.data['message']?.toString() ?? 'Unable to place order';
          if (mounted) {
            ScaffoldMessenger.of(context).showSnackBar(
              SnackBar(content: Text(msg), backgroundColor: Colors.red.shade800),
            );
          }
          return;
        }
      } on DioException catch (dioErr) {
        if (_selectedPaymentMethod == 'wallet') {
          auth.fetchCurrentUser();
        }
        final respData = dioErr.response?.data;
        final statusCode = dioErr.response?.statusCode ?? 0;
        if (statusCode >= 400 && statusCode < 500) {
          final serverMsg = (respData is Map && respData['message'] != null)
              ? respData['message'].toString()
              : 'Unable to verify delivery location or place order. Please review your address.';
          if (mounted) {
            ScaffoldMessenger.of(context).showSnackBar(
              SnackBar(
                content: Text(serverMsg),
                backgroundColor: Colors.red.shade800,
                behavior: SnackBarBehavior.floating,
              ),
            );
            if (respData is Map && respData['requiresLocationConfirmation'] == true) {
              _showAddressPicker(context, location);
            }
          }
          return;
        }
        debugPrint('Place order post network error: $dioErr');
      } catch (e) {
        debugPrint('Place order post error: $e');
      }

      // Add to AuthProvider live orders list (fallback if offline)
      final createdOrder = OrderModel(
        id: 'ord-${DateTime.now().millisecondsSinceEpoch}',
        orderId: orderId,
        status: 'Pending',
        amount: effectiveGrandTotal,
        placedAt: 'Just Now',
        items: cart.items.values.map((i) => {
          'name': i.product.name,
          'quantity': i.quantity,
          'price': i.product.price,
          'weight': i.selectedWeight,
        }).toList(),
        deliveryAddress: shippingAddress,
        paymentMethod: _selectedPaymentMethod == 'wallet'
            ? "Teffe's Cash Wallet"
            : isPickup
                ? 'Pay at Store Counter'
                : 'Cash on Delivery (COD)',
        paymentStatus: _selectedPaymentMethod == 'wallet' ? 'Paid' : 'Pending',
        storeName: storeName,
        fulfillmentType: _fulfillmentType,
        pickupMode: isPickup,
        targetDeliveryTime: DateTime.now().add(const Duration(minutes: 35)).toIso8601String(),
        prepTimeMinutes: 25,
        remainingTransitMinutes: isPickup ? 0 : 12,
        etaStage: 'PREPARING',
        rider: null,
      );
      auth.addOrder(createdOrder);

      cart.clearCart();

      if (mounted) {
        _showOrderSuccessToast(orderId);
        Navigator.of(context).pushReplacement(
          SmoothPageRoute(page: OrderTrackingScreen(orderId: orderId)),
        );
      }
    } catch (e) {
      final fallbackId = 'TEF-${DateTime.now().millisecondsSinceEpoch.toString().substring(7)}';
      cart.clearCart();
      if (mounted) {
        Navigator.of(context).pushReplacement(
          SmoothPageRoute(page: OrderTrackingScreen(orderId: fallbackId)),
        );
      }
    } finally {
      if (mounted) setState(() => _isPlacingOrder = false);
    }
  }

  void _onPayUSuccess(Map<dynamic, dynamic> response) async {
    debugPrint('[PayU Direct] Success: $response');
    final txnid = response['payuResponse']?['txnid']
        ?? response['txnid']
        ?? _pendingPayUParams?['txnid']
        ?? 'pay_${DateTime.now().millisecondsSinceEpoch}';
    final mihpayid = response['payuResponse']?['mihpayid'] ?? response['mihpayid'] ?? txnid;

    await _finalizePayUOrder(
      paymentId: mihpayid.toString(),
      transactionId: txnid.toString(),
    );
  }

  void _onPayUFailure(Map<dynamic, dynamic> response) {
    debugPrint('[PayU Direct] Failure: $response');
    if (mounted) {
      setState(() => _isPlacingOrder = false);
      final msg = response['errorMsg'] ?? response['message'] ?? response['error'] ?? "Payment failed or cancelled";
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Payment failed: $msg'),
          backgroundColor: AppColors.error,
          behavior: SnackBarBehavior.floating,
        ),
      );
    }
  }

  void _onPayUCancel(Map<dynamic, dynamic>? response) {
    debugPrint('[PayU Direct] Cancel: $response');
    if (mounted) {
      setState(() => _isPlacingOrder = false);
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Payment cancelled'),
          behavior: SnackBarBehavior.floating,
        ),
      );
    }
  }

  Future<void> _startDirectPayUCheckout({
    required double payableAmount,
    required String shippingAddress,
    required String resolvedDeliverySlot,
    required String storeId,
    required String storeName,
    required String activeInstruction,
    required bool isPickup,
    required double expressFee,
    required double rainSurgeFee,
    required double effectiveDeliveryFee,
    required int effectiveTip,
    double? custLat,
    double? custLng,
    String? addressId,
    String? pincode,
    String? customerName,
    String? customerPhone,
  }) async {
    setState(() => _isPlacingOrder = true);
    final auth = context.read<AuthProvider>();

    _pendingPayUOrderDetails = {
      'payableAmount': payableAmount,
      'shippingAddress': shippingAddress,
      'resolvedDeliverySlot': resolvedDeliverySlot,
      'storeId': storeId,
      'storeName': storeName,
      'activeInstruction': activeInstruction,
      'isPickup': isPickup,
      'expressFee': expressFee,
      'rainSurgeFee': rainSurgeFee,
      'effectiveDeliveryFee': effectiveDeliveryFee,
      'effectiveTip': effectiveTip,
      'customerLat': custLat,
      'customerLng': custLng,
      'addressId': addressId,
      'pincode': pincode,
      'customerName': customerName ?? auth.user?.name,
      'customerPhone': customerPhone ?? auth.user?.phone,
    };

    try {
      Map<String, dynamic>? payuParams;
      try {
        final api = ApiClient();
        final cart = context.read<CartProvider>();
        final res = await api.post(ApiEndpoints.createPayUOrder, data: {
          'amount': payableAmount,
          'firstname': auth.user?.name ?? 'Customer',
          'email': auth.user?.email ?? 'customer@teffes.com',
          'phone': (auth.user?.phone ?? '9999999999').replaceAll(RegExp(r'[^0-9]'), '').padLeft(10, '0').substring(
            ((auth.user?.phone ?? '9999999999').replaceAll(RegExp(r'[^0-9]'), '').length - 10).clamp(0, 100),
          ),
          if (cart.appliedCoupon != null) 'couponCode': cart.appliedCoupon,
          'itemsSubtotal': cart.subtotal,
          'isPickup': isPickup,
          'deliveryFee': effectiveDeliveryFee,
          'storeId': storeId,
        });

        if (res.data != null && res.data['success'] == true && res.data['payuParams'] != null) {
          payuParams = Map<String, dynamic>.from(res.data['payuParams']);
        }
      } catch (apiErr) {
        debugPrint('[PayU Direct] Backend createPayUOrder error: $apiErr');
      }

      payuParams ??= {
        'key': AppConfig.payuMerchantKey,
        'txnid': 'TEF${DateTime.now().millisecondsSinceEpoch}',
        'amount': payableAmount.toStringAsFixed(2),
        'productinfo': "TeFFe's Fresh Order",
        'firstname': auth.user?.name ?? 'Customer',
        'email': auth.user?.email ?? 'customer@teffes.com',
        'phone': (auth.user?.phone ?? '9999999999').replaceAll(RegExp(r'[^0-9]'), '').padLeft(10, '0').substring(
          ((auth.user?.phone ?? '9999999999').replaceAll(RegExp(r'[^0-9]'), '').length - 10).clamp(0, 100),
        ),
        'surl': 'http://localhost:3000/payment/success',
        'furl': 'http://localhost:3000/payment/failure',
      };

      _pendingPayUParams = payuParams;
      _payUService.openCheckout(payuParams: payuParams);
    } catch (e) {
      debugPrint('[PayU Direct] Error launching PayU checkout: $e');
      if (mounted) {
        setState(() => _isPlacingOrder = false);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Error launching payment gateway: $e')),
        );
      }
    }
  }

  Future<void> _finalizePayUOrder({
    required String paymentId,
    required String transactionId,
  }) async {
    if (!mounted) return;
    final auth = context.read<AuthProvider>();
    final cart = context.read<CartProvider>();
    final location = context.read<LocationProvider>();

    final details = _pendingPayUOrderDetails ?? {};
    final payableAmount = (details['payableAmount'] as num?)?.toDouble() ?? cart.grandTotal;
    final shippingAddress = details['shippingAddress']?.toString() ?? location.activeAddressString;
    final resolvedDeliverySlot = details['resolvedDeliverySlot']?.toString() ?? _selectedSlot;
    final storeId = details['storeId']?.toString() ?? _selectedStoreId;
    final storeName = details['storeName']?.toString() ?? (_selectedStore?.name ?? "TeFFe's Store");
    final activeInstruction = details['activeInstruction']?.toString() ?? _deliveryInstruction;
    final isPickup = details['isPickup'] == true;
    final effectiveDeliveryFee = (details['effectiveDeliveryFee'] as num?)?.toDouble() ?? (isPickup ? 0.0 : cart.deliveryFee);
    final effectiveTip = (details['effectiveTip'] as num?)?.toInt() ?? 0;
    final expressFee = (details['expressFee'] as num?)?.toDouble() ?? 0.0;
    final rainSurgeFee = (details['rainSurgeFee'] as num?)?.toDouble() ?? 0.0;
    final custLat = (details['customerLat'] as num?)?.toDouble();
    final custLng = (details['customerLng'] as num?)?.toDouble();
    final addressId = details['addressId']?.toString();
    final pincode = details['pincode']?.toString();
    final customerName = details['customerName']?.toString() ?? (auth.user?.name ?? 'Valued Customer');
    final customerPhone = details['customerPhone']?.toString() ?? (auth.user?.phone ?? '');

    final newOrderId = 'TEF-${DateTime.now().millisecondsSinceEpoch.toString().substring(7)}';
    final orderPayload = {
      'orderId': newOrderId,
      'items': cart.items.values.map((i) => {
        'productId': i.product.id,
        'name': i.product.name,
        'price': i.product.price,
        'quantity': i.quantity,
        'weight': i.selectedWeight,
        'image': i.product.image,
      }).toList(),
      'subtotal': cart.subtotal,
      'deliveryFee': effectiveDeliveryFee,
      'expressFee': expressFee,
      'rainSurgeFee': rainSurgeFee,
      'discount': cart.couponDiscount,
      'couponCode': cart.appliedCoupon,
      'discountAmount': cart.couponDiscount,
      'amount': payableAmount,
      'totalAmount': payableAmount,
      'fulfillmentType': isPickup ? 'pickup' : _fulfillmentType,
      'pickupMode': isPickup,
      'tip': effectiveTip,
      'paymentMethod': 'Online Payment (PayU)',
      'paymentStatus': 'Paid',
      'transactionId': transactionId,
      'payuPaymentId': paymentId,
      'shippingAddress': shippingAddress,
      'address': shippingAddress,
      if (custLat != null) ...{
        'customerLat': custLat,
        'lat': custLat,
      },
      if (custLng != null) ...{
        'customerLng': custLng,
        'lng': custLng,
      },
      if (addressId != null) 'addressId': addressId,
      if (pincode != null && pincode.isNotEmpty) 'pincode': pincode,
      'customerName': customerName,
      'customerPhone': customerPhone,
      'deliverySlot': resolvedDeliverySlot,
      'storeId': storeId,
      'storeName': storeName,
      'deliveryInstruction': activeInstruction,
      if (!isPickup && _isOrderingForSomeoneElse && _receiverPhoneController.text.trim().isNotEmpty) ...{
        'receiverPhone': _receiverPhoneController.text.replaceAll(RegExp(r'\D'), ''),
        'alternatePhone': _receiverPhoneController.text.replaceAll(RegExp(r'\D'), ''),
        if (_receiverNameController.text.trim().isNotEmpty)
          'receiverName': _receiverNameController.text.trim(),
      },
    };

    try {
      final api = ApiClient();
      final res = await api.post(ApiEndpoints.createOrder, data: orderPayload);
      if (res.data != null && res.data['success'] == true && res.data['order'] != null) {
        final serverOrder = OrderModel.fromJson(res.data['order'] as Map<String, dynamic>);
        auth.addOrder(serverOrder);
        cart.clearCart();
        if (mounted) {
          setState(() => _isPlacingOrder = false);
          _showOrderSuccessToast(serverOrder.orderId);
          Navigator.of(context).pushReplacement(
            SmoothPageRoute(page: OrderTrackingScreen(orderId: serverOrder.orderId)),
          );
        }
        return;
      }
    } on DioException catch (dioErr) {
      final respData = dioErr.response?.data;
      final statusCode = dioErr.response?.statusCode ?? 0;
      debugPrint('[PayU Direct] Server createOrder DioError ($statusCode): $dioErr');
      if (statusCode >= 400 && statusCode < 500) {
        final serverMsg = (respData is Map && respData['message'] != null)
            ? respData['message'].toString()
            : 'Delivery eligibility or order validation failed. Please confirm your address.';
        if (mounted) {
          setState(() => _isPlacingOrder = false);
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(serverMsg),
              backgroundColor: Colors.red.shade800,
              behavior: SnackBarBehavior.floating,
            ),
          );
          if (respData is Map && respData['requiresLocationConfirmation'] == true) {
            _showAddressPicker(context, location);
          }
        }
        return;
      }
    } catch (e) {
      debugPrint('[PayU Direct] Server createOrder error: $e');
    }

    // Fallback local order
    final createdOrder = OrderModel(
      id: 'ord-${DateTime.now().millisecondsSinceEpoch}',
      orderId: newOrderId,
      status: 'Pending',
      amount: payableAmount,
      placedAt: 'Just Now',
      items: cart.items.values.map((i) => {
        'name': i.product.name,
        'quantity': i.quantity,
        'price': i.product.price,
        'weight': i.selectedWeight,
      }).toList(),
      deliveryAddress: shippingAddress,
      paymentMethod: 'Online Payment (PayU)',
      paymentStatus: 'Paid',
      deliverySlot: resolvedDeliverySlot,
      storeName: storeName,
    );
    auth.addOrder(createdOrder);
    cart.clearCart();
    if (mounted) {
      setState(() => _isPlacingOrder = false);
      _showOrderSuccessToast(newOrderId);
      Navigator.of(context).pushReplacement(
        SmoothPageRoute(page: OrderTrackingScreen(orderId: newOrderId)),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final cart = context.watch<CartProvider>();
    final location = context.watch<LocationProvider>();
    final auth = context.watch<AuthProvider>();
    final items = cart.items.values.toList();
    final isPickup = _fulfillmentType == 'pickup';
    final selStore = _selectedStore;
    final isSpecialClosed = selStore != null && selStore.isClosedToday;
    final isCutoffPassed = selStore != null && (selStore.todaySpecialSchedule?['mode'] == 'half_day' || selStore.todaySpecialSchedule?['mode'] == 'custom_hours') && selStore.isSpecialCutoffPassed();
    final isPreSpecialOpen = !isPickup &&
        !isSpecialClosed &&
        !isCutoffPassed &&
        !_isNightAfter8PM() &&
        _isBeforeLaterSpecialOpen(selStore);
    final isAfterHours = !isPickup && (
      isSpecialClosed ||
      isCutoffPassed ||
      _isNightAfter8PM() ||
      (_isEarlyMorningBefore8AM() && !isPreSpecialOpen)
    );
    final holidayCtx = DeliverySlotDisplay.resolveHolidayContext(
      isSpecialClosedToday: isSpecialClosed,
      isSpecialCutoffPassed: isCutoffPassed,
      isNightAfter8PM: _isNightAfter8PM(),
      isEarlyMorningBefore8AM: _isEarlyMorningBefore8AM(),
      specialSchedules: selStore?.specialSchedules,
      todaySpecial: selStore?.todaySpecialSchedule,
    );
    final storeFreeThreshold = selStore?.freeDeliveryThreshold ?? 399.0;
    final storeStandardFee = selStore?.standardDeliveryFee ?? 40.0;
    final storeExpressFee = selStore?.expressDeliveryFee ?? 50.0;
    final storeExpressEnabled = (selStore?.isStoreOperational ?? true) && (selStore?.expressDeliveryEnabled ?? true);
    final storeRainSurgeEnabled = (selStore?.isStoreOperational ?? true) && (selStore?.rainSurgeEnabled ?? false);
    final storeRainSurgeFee = storeRainSurgeEnabled ? (selStore?.rainSurgeFee ?? 15.0) : 0.0;

    final isFreeDelivery = cart.subtotal >= storeFreeThreshold;
    final effectiveDeliveryFee = isPickup ? 0.0 : (isFreeDelivery ? 0.0 : storeStandardFee);
    final expressFee = (!isPickup && !isAfterHours && !isPreSpecialOpen && _selectedSlot.contains('60 min') && storeExpressEnabled) ? storeExpressFee : 0.0;
    final rainSurgeFee = (!isPickup && storeRainSurgeEnabled) ? storeRainSurgeFee : 0.0;
    final effectiveGrandTotal = (cart.subtotal + effectiveDeliveryFee + expressFee + rainSurgeFee + _selectedTip - cart.couponDiscount).clamp(0.0, double.infinity);
    final double bottomInset = MediaQuery.of(context).viewPadding.bottom;

    return Scaffold(
      backgroundColor: AppColors.surfacePorcelain,
      appBar: AppBar(
        title: const Text('Cart & Checkout'),
        leading: IconButton(
          icon: const Icon(Icons.arrow_back_ios_new_rounded, size: 18),
          onPressed: () => Navigator.pop(context),
        ),
      ),
      body: items.isEmpty
          ? Center(
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Icon(Icons.shopping_basket_outlined, size: 64, color: Colors.grey.shade300),
                  const SizedBox(height: 12),
                  Text('Your Cart is Empty', style: Theme.of(context).textTheme.headlineSmall),
                  const SizedBox(height: 4),
                  Text('Explore tender, antibiotic-free cuts', style: Theme.of(context).textTheme.bodySmall),
                  const SizedBox(height: 20),
                  ElevatedButton(
                    onPressed: () => Navigator.pop(context),
                    child: const Text('Browse Cuts'),
                  ),
                ],
              ),
            )
          : SingleChildScrollView(
              padding: EdgeInsets.only(bottom: 110 + bottomInset),
              physics: const BouncingScrollPhysics(),
              child: Column(
                children: [
                  // Live Emergency Notice Banner (if enabled on fulfilling store)
                  if (selStore != null && selStore.emergencyNotice != null && selStore.emergencyNotice!.trim().isNotEmpty)
                    Container(
                      margin: const EdgeInsets.fromLTRB(AppDimensions.spaceMd, AppDimensions.spaceSm, AppDimensions.spaceMd, 0),
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: const Color(0xFFFEF2F2),
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: const Color(0xFFFCA5A5)),
                      ),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Icon(Icons.warning_amber_rounded, size: 20, color: Color(0xFFDC2626)),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                const Text(
                                  'Store Operational Notice',
                                  style: TextStyle(fontWeight: FontWeight.w800, fontSize: 12, color: Color(0xFF991B1B)),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  selStore.emergencyNotice!.trim(),
                                  style: const TextStyle(fontSize: 11.5, color: Color(0xFFB91C1C), height: 1.3),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),

                  // 0. Fulfillment Type Switcher (Home Delivery vs Store Pickup)
                  Container(
                    margin: const EdgeInsets.fromLTRB(AppDimensions.spaceMd, AppDimensions.spaceSm, AppDimensions.spaceMd, 0),
                    padding: const EdgeInsets.all(4),
                    decoration: BoxDecoration(
                      color: AppColors.surfaceSubtle,
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: AppColors.borderHairline),
                    ),
                    child: Row(
                      children: [
                        Expanded(
                          child: GestureDetector(
                            onTap: () {
                              setState(() {
                                _fulfillmentType = 'delivery';
                                _selectedSlot = '90 Min Delivery';
                                _showStorePickerInDelivery = false;
                              });
                              final cart = context.read<CartProvider>();
                              cart.syncCouponDeliveryContext(
                                isPickup: false,
                                deliveryFee: cart.deliveryFee,
                                storeId: _selectedStoreId,
                              );
                              _fetchStores();
                            },
                            child: Container(
                              padding: const EdgeInsets.symmetric(vertical: 9),
                              decoration: BoxDecoration(
                                color: !isPickup ? Colors.white : Colors.transparent,
                                borderRadius: BorderRadius.circular(8),
                                boxShadow: !isPickup ? [const BoxShadow(color: Colors.black12, blurRadius: 4)] : null,
                              ),
                              child: Row(
                                mainAxisAlignment: MainAxisAlignment.center,
                                children: [
                                  Icon(Icons.two_wheeler_rounded, size: 16, color: !isPickup ? AppColors.primaryMaroon : AppColors.textSecondary),
                                  const SizedBox(width: 6),
                                  Text(
                                    'Home Delivery',
                                    style: TextStyle(
                                      fontSize: 12,
                                      fontWeight: !isPickup ? FontWeight.w800 : FontWeight.w600,
                                      color: !isPickup ? AppColors.primaryMaroon : AppColors.textPrimary,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ),
                        Expanded(
                          child: GestureDetector(
                            onTap: () {
                              setState(() {
                                _fulfillmentType = 'pickup';
                                _selectedSlot = 'Immediate Pickup (30 Mins)';
                                _showStorePickerInDelivery = false;
                              });
                              context.read<CartProvider>().syncCouponDeliveryContext(
                                isPickup: true,
                                deliveryFee: 0.0,
                                storeId: _selectedStoreId,
                              );
                              _fetchStores();
                            },
                            child: Container(
                              padding: const EdgeInsets.symmetric(vertical: 9),
                              decoration: BoxDecoration(
                                color: isPickup ? Colors.white : Colors.transparent,
                                borderRadius: BorderRadius.circular(8),
                                boxShadow: isPickup ? [const BoxShadow(color: Colors.black12, blurRadius: 4)] : null,
                              ),
                              child: Row(
                                mainAxisAlignment: MainAxisAlignment.center,
                                children: [
                                  Icon(Icons.storefront_rounded, size: 16, color: isPickup ? AppColors.primaryMaroon : AppColors.textSecondary),
                                  const SizedBox(width: 6),
                                  Text(
                                    'Store Pickup',
                                    style: TextStyle(
                                      fontSize: 12,
                                      fontWeight: isPickup ? FontWeight.w800 : FontWeight.w600,
                                      color: isPickup ? AppColors.primaryMaroon : AppColors.textPrimary,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),

                  // 1. Store Pickup Section (Store List Selector)
                  if (isPickup)
                    Container(
                      margin: const EdgeInsets.fromLTRB(AppDimensions.spaceMd, AppDimensions.spaceMd, AppDimensions.spaceMd, AppDimensions.spaceSm),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            mainAxisAlignment: MainAxisAlignment.spaceBetween,
                            children: [
                              const Row(
                                children: [
                                  Icon(Icons.location_searching_rounded, size: 18, color: AppColors.primaryMaroon),
                                  SizedBox(width: 6),
                                  Text(
                                    'Select Pickup Store nearby you',
                                    style: TextStyle(
                                      fontWeight: FontWeight.w800,
                                      fontSize: 13.5,
                                      color: AppColors.textPrimary,
                                    ),
                                  ),
                                ],
                              ),
                              Container(
                                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                                decoration: BoxDecoration(
                                  color: AppColors.discountGreen.withOpacity(0.12),
                                  borderRadius: BorderRadius.circular(20),
                                  border: Border.all(color: AppColors.discountGreen.withOpacity(0.3)),
                                ),
                                child: Text(
                                  '${_stores.length} Available',
                                  style: const TextStyle(
                                    fontSize: 11,
                                    fontWeight: FontWeight.bold,
                                    color: AppColors.discountGreen,
                                  ),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 10),
                          ..._stores.map((store) {
                            final isSelected = store.storeId == _selectedStoreId;
                            final isOutOfStock = !store.isInventoryAvailable;
                            return GestureDetector(
                              onTap: isOutOfStock
                                  ? null
                                  : () => setState(() => _selectedStoreId = store.storeId),
                              child: Opacity(
                                opacity: isOutOfStock ? 0.6 : 1.0,
                                child: Container(
                                  margin: const EdgeInsets.only(bottom: 8),
                                  padding: const EdgeInsets.all(12),
                                  decoration: BoxDecoration(
                                    color: isOutOfStock
                                        ? const Color(0xFFF9FAFB)
                                        : (isSelected ? AppColors.primaryLight.withOpacity(0.35) : Colors.white),
                                    borderRadius: BorderRadius.circular(14),
                                    border: Border.all(
                                      color: isSelected && !isOutOfStock ? AppColors.primaryMaroon : AppColors.borderHairline,
                                      width: isSelected && !isOutOfStock ? 1.5 : 1.0,
                                    ),
                                    boxShadow: isSelected && !isOutOfStock
                                        ? [BoxShadow(color: AppColors.primaryMaroon.withOpacity(0.08), blurRadius: 6, offset: const Offset(0, 2))]
                                        : [const BoxShadow(color: Colors.black12, blurRadius: 2, offset: Offset(0, 1))],
                                  ),
                                  child: Row(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      // Radio circle indicator
                                      Container(
                                        width: 18,
                                        height: 18,
                                        margin: const EdgeInsets.only(top: 2, right: 10),
                                        decoration: BoxDecoration(
                                          shape: BoxShape.circle,
                                          border: Border.all(
                                            color: isSelected && !isOutOfStock ? AppColors.primaryMaroon : AppColors.borderHairline,
                                            width: 2,
                                          ),
                                          color: isSelected && !isOutOfStock ? AppColors.primaryMaroon : Colors.white,
                                        ),
                                        child: isSelected && !isOutOfStock
                                            ? Center(
                                                child: Container(
                                                  width: 6,
                                                  height: 6,
                                                  decoration: const BoxDecoration(
                                                    shape: BoxShape.circle,
                                                    color: Colors.white,
                                                  ),
                                                ),
                                              )
                                            : null,
                                      ),
                                      Expanded(
                                        child: Column(
                                          crossAxisAlignment: CrossAxisAlignment.start,
                                          children: [
                                            Row(
                                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                              children: [
                                                Expanded(
                                                  child: Text(
                                                    store.name,
                                                    style: TextStyle(
                                                      fontWeight: FontWeight.w800,
                                                      fontSize: 13.5,
                                                      color: isSelected && !isOutOfStock ? AppColors.primaryMaroon : AppColors.textPrimary,
                                                    ),
                                                  ),
                                                ),
                                                if (isSelected && !isOutOfStock)
                                                  Container(
                                                    padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                                                    decoration: BoxDecoration(
                                                      color: AppColors.primaryMaroon,
                                                      borderRadius: BorderRadius.circular(4),
                                                    ),
                                                    child: const Text(
                                                      'SELECTED',
                                                      style: TextStyle(
                                                        color: Colors.white,
                                                        fontSize: 9,
                                                        fontWeight: FontWeight.w900,
                                                        letterSpacing: 0.5,
                                                      ),
                                                    ),
                                                  ),
                                              ],
                                            ),
                                            const SizedBox(height: 3),
                                            Text(
                                              store.address,
                                              style: const TextStyle(
                                                fontSize: 11.5,
                                                color: AppColors.textSecondary,
                                                height: 1.3,
                                              ),
                                            ),
                                            const SizedBox(height: 6),
                                            Wrap(
                                              crossAxisAlignment: WrapCrossAlignment.center,
                                              spacing: 5,
                                              runSpacing: 2,
                                              children: [
                                                Row(
                                                  mainAxisSize: MainAxisSize.min,
                                                  children: [
                                                    Container(
                                                      width: 6,
                                                      height: 6,
                                                      decoration: BoxDecoration(
                                                        shape: BoxShape.circle,
                                                        color: isOutOfStock ? Colors.red : AppColors.discountGreen,
                                                      ),
                                                    ),
                                                    const SizedBox(width: 4),
                                                    Text(
                                                      isOutOfStock ? 'Out of Stock' : 'Open for Pickup',
                                                      style: TextStyle(
                                                        fontSize: 11,
                                                        fontWeight: FontWeight.bold,
                                                        color: isOutOfStock ? Colors.red.shade700 : AppColors.discountGreen,
                                                      ),
                                                    ),
                                                  ],
                                                ),
                                                const Text('•', style: TextStyle(color: AppColors.textMuted, fontSize: 10)),
                                                Text(
                                                  store.timings,
                                                  style: const TextStyle(fontSize: 11, color: AppColors.textSecondary),
                                                ),
                                                if (store.distance.isNotEmpty) ...[
                                                  const Text('•', style: TextStyle(color: AppColors.textMuted, fontSize: 10)),
                                                  Text(
                                                    store.distance,
                                                    style: const TextStyle(
                                                      fontSize: 11,
                                                      fontWeight: FontWeight.bold,
                                                      color: AppColors.primaryMaroon,
                                                    ),
                                                  ),
                                                ],
                                              ],
                                            ),
                                            if (isOutOfStock && store.outOfStockItems.isNotEmpty) ...[
                                              const SizedBox(height: 4),
                                              Text(
                                                'Unavailable items: ${store.outOfStockItems.join(", ")}',
                                                style: TextStyle(fontSize: 10.5, color: Colors.red.shade700, fontWeight: FontWeight.w600),
                                                maxLines: 2,
                                                overflow: TextOverflow.ellipsis,
                                              ),
                                            ],
                                          ],
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ),
                            );
                          }),
                          const SizedBox(height: 4),
                          // Quick Pickup Alert Box (matching website)
                          Container(
                            padding: const EdgeInsets.all(12),
                            decoration: BoxDecoration(
                              color: const Color(0xFFFFFBEB),
                              borderRadius: BorderRadius.circular(12),
                              border: Border.all(color: const Color(0xFFFDE68A)),
                            ),
                            child: const Row(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Icon(Icons.schedule_rounded, size: 18, color: Color(0xFFD97706)),
                                SizedBox(width: 8),
                                Expanded(
                                  child: Text.rich(
                                    TextSpan(
                                      text: 'Quick Pickup: ',
                                      style: TextStyle(
                                        fontWeight: FontWeight.w800,
                                        fontSize: 11.5,
                                        color: Color(0xFF78350F),
                                      ),
                                      children: [
                                        TextSpan(
                                          text: 'Order will be freshly carved and packaged within ',
                                          style: TextStyle(fontWeight: FontWeight.normal),
                                        ),
                                        TextSpan(
                                          text: '15 minutes',
                                          style: TextStyle(fontWeight: FontWeight.w800),
                                        ),
                                        TextSpan(
                                          text: '. Collect anytime before 8:00 PM today!',
                                          style: TextStyle(fontWeight: FontWeight.normal),
                                        ),
                                      ],
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    )
                  else
                    Container(
                      margin: const EdgeInsets.all(AppDimensions.spaceMd),
                      padding: const EdgeInsets.all(AppDimensions.spaceMd),
                      decoration: BoxDecoration(
                        color: location.selectedAddress == null
                            ? AppColors.primaryMaroon.withOpacity(0.04)
                            : Colors.white,
                        borderRadius: AppDimensions.roundedLg,
                        border: Border.all(
                          color: location.selectedAddress == null
                              ? AppColors.primaryMaroon.withOpacity(0.25)
                              : AppColors.borderHairline,
                        ),
                        boxShadow: AppDimensions.cardShadow,
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          if (location.selectedAddress == null) ...[
                            InkWell(
                              onTap: () => location.savedAddresses.isNotEmpty
                                  ? _showAddressPicker(context, location)
                                  : _showAddAddressDialog(context, location),
                              borderRadius: AppDimensions.roundedLg,
                              child: Row(
                                crossAxisAlignment: CrossAxisAlignment.center,
                                children: [
                                  Container(
                                    width: 36,
                                    height: 36,
                                    decoration: BoxDecoration(
                                      color: AppColors.primaryMaroon.withOpacity(0.1),
                                      borderRadius: BorderRadius.circular(10),
                                    ),
                                    child: const Icon(Icons.add_location_alt_rounded, color: AppColors.primaryMaroon, size: 20),
                                  ),
                                  const SizedBox(width: 10),
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        const Text(
                                          'DELIVERY ADDRESS NEEDED',
                                          style: TextStyle(
                                            fontWeight: FontWeight.w800,
                                            fontSize: 12.5,
                                            letterSpacing: 0.5,
                                            color: AppColors.primaryMaroon,
                                          ),
                                        ),
                                        const SizedBox(height: 2),
                                        Text(
                                          location.savedAddresses.isNotEmpty
                                              ? 'Select a saved address or add a new one'
                                              : 'Please add a delivery address to proceed',
                                          style: const TextStyle(fontSize: 11.5, color: AppColors.textSecondary),
                                        ),
                                      ],
                                    ),
                                  ),
                                  ElevatedButton(
                                    style: ElevatedButton.styleFrom(
                                      backgroundColor: AppColors.primaryMaroon,
                                      foregroundColor: Colors.white,
                                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                                      minimumSize: Size.zero,
                                      tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                                      elevation: 0,
                                    ),
                                    onPressed: () => location.savedAddresses.isNotEmpty
                                        ? _showAddressPicker(context, location)
                                        : _showAddAddressDialog(context, location),
                                    child: Text(
                                      location.savedAddresses.isNotEmpty ? 'SELECT' : '+ ADD',
                                      style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 11.5),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ] else ...[
                            Row(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                const Icon(Icons.location_on_rounded, color: AppColors.primaryMaroon, size: 22),
                                const SizedBox(width: 10),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Row(
                                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                        children: [
                                          Text(
                                            'Delivering to ${location.activeLabel}',
                                            style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13),
                                          ),
                                          GestureDetector(
                                            onTap: () => _showAddressPicker(context, location),
                                            child: Container(
                                              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                                              decoration: BoxDecoration(
                                                color: AppColors.primaryLight.withOpacity(0.5),
                                                borderRadius: BorderRadius.circular(6),
                                              ),
                                              child: const Text(
                                                'CHANGE',
                                                style: TextStyle(
                                                  color: AppColors.primaryMaroon,
                                                  fontWeight: FontWeight.w800,
                                                  fontSize: 11.5,
                                                  letterSpacing: 0.5,
                                                ),
                                              ),
                                            ),
                                          ),
                                        ],
                                      ),
                                      const SizedBox(height: 2),
                                      Text(
                                        location.activeAddressString,
                                        style: const TextStyle(fontSize: 12, color: AppColors.textSecondary),
                                      ),
                                    ],
                                  ),
                                ),
                              ],
                            ),
                          ],
                        ],
                      ),
                    ),

                  // 1.05 Fulfilling Hub Card for Delivery (Nearest Auto-Selected, Locked for Home Delivery)
                  if (!isPickup) ...[
                    Container(
                      margin: const EdgeInsets.fromLTRB(AppDimensions.spaceMd, 0, AppDimensions.spaceMd, AppDimensions.spaceMd),
                      padding: const EdgeInsets.all(AppDimensions.spaceMd),
                      decoration: BoxDecoration(
                        color: Colors.white,
                        borderRadius: AppDimensions.roundedLg,
                        border: Border.all(color: AppColors.borderHairline),
                        boxShadow: AppDimensions.cardShadow,
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            mainAxisAlignment: MainAxisAlignment.spaceBetween,
                            children: [
                              Row(
                                children: [
                                  const Icon(Icons.storefront_rounded, size: 16, color: AppColors.primaryMaroon),
                                  const SizedBox(width: 6),
                                  const Text(
                                    'FULFILLING HUB',
                                    style: TextStyle(
                                      fontWeight: FontWeight.w800,
                                      fontSize: 11,
                                      letterSpacing: 0.5,
                                      color: AppColors.textSecondary,
                                    ),
                                  ),
                                  if (_isLoadingStores) ...[
                                    const SizedBox(width: 8),
                                    const SizedBox(
                                      width: 10,
                                      height: 10,
                                      child: CircularProgressIndicator(strokeWidth: 1.5, color: AppColors.primaryMaroon),
                                    ),
                                  ],
                                ],
                              ),
                              Container(
                                padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2.5),
                                decoration: BoxDecoration(
                                  color: AppColors.primaryLight.withOpacity(0.4),
                                  borderRadius: BorderRadius.circular(4),
                                ),
                                child: const Text(
                                  'Nearest Auto-Assigned',
                                  style: TextStyle(
                                    fontSize: 9.5,
                                    fontWeight: FontWeight.w800,
                                    color: AppColors.primaryMaroon,
                                    letterSpacing: 0.2,
                                  ),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 10),

                          // Selected Auto-Assigned Hub
                          if (_selectedStore != null)
                            Row(
                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                              children: [
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        _selectedStore!.name,
                                        style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13.5, color: AppColors.textPrimary),
                                      ),
                                      const SizedBox(height: 2),
                                      Text(
                                        '${_selectedStore!.address}${_selectedStore!.distance.isNotEmpty ? " • ${_selectedStore!.distance}" : ""}',
                                        style: const TextStyle(fontSize: 11.5, color: AppColors.textSecondary),
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                      ),
                                    ],
                                  ),
                                ),
                                const SizedBox(width: 8),
                                Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                                  decoration: BoxDecoration(
                                    color: _selectedStore!.isInventoryAvailable ? AppColors.discountGreen.withOpacity(0.12) : Colors.red.withOpacity(0.12),
                                    borderRadius: BorderRadius.circular(20),
                                    border: Border.all(color: _selectedStore!.isInventoryAvailable ? AppColors.discountGreen.withOpacity(0.3) : Colors.red.withOpacity(0.3)),
                                  ),
                                  child: Row(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Container(
                                        width: 6,
                                        height: 6,
                                        decoration: BoxDecoration(
                                          shape: BoxShape.circle,
                                          color: _selectedStore!.isInventoryAvailable ? AppColors.discountGreen : Colors.red,
                                        ),
                                      ),
                                      const SizedBox(width: 4),
                                      Text(
                                        _selectedStore!.isInventoryAvailable ? 'In Stock • Open' : 'Out of Stock',
                                        style: TextStyle(
                                          fontSize: 10.5,
                                          fontWeight: FontWeight.bold,
                                          color: _selectedStore!.isInventoryAvailable ? AppColors.discountGreen : Colors.red.shade700,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ],
                            ),
                        ],
                      ),
                    ),

                    // 1.06 Alternate / Receiver Phone Number ("Ordering for someone else?" - Delivery Only)
                    Container(
                      margin: const EdgeInsets.fromLTRB(AppDimensions.spaceMd, 0, AppDimensions.spaceMd, AppDimensions.spaceMd),
                      padding: const EdgeInsets.all(AppDimensions.spaceMd),
                      decoration: BoxDecoration(
                        color: Colors.white,
                        borderRadius: AppDimensions.roundedLg,
                        border: Border.all(color: AppColors.borderHairline),
                        boxShadow: AppDimensions.cardShadow,
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          InkWell(
                            onTap: () {
                              setState(() {
                                _isOrderingForSomeoneElse = !_isOrderingForSomeoneElse;
                              });
                            },
                            child: Row(
                              children: [
                                const Icon(Icons.contact_phone_outlined, color: AppColors.primaryMaroon, size: 20),
                                const SizedBox(width: 8),
                                const Expanded(
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        'Ordering for someone else?',
                                        style: TextStyle(fontWeight: FontWeight.w800, fontSize: 13.5),
                                      ),
                                      Text(
                                        'Add alternate / receiver phone number',
                                        style: TextStyle(fontSize: 11, color: AppColors.textMuted),
                                      ),
                                    ],
                                  ),
                                ),
                                Checkbox(
                                  value: _isOrderingForSomeoneElse,
                                  activeColor: AppColors.primaryMaroon,
                                  onChanged: (val) {
                                    setState(() {
                                      _isOrderingForSomeoneElse = val ?? false;
                                    });
                                  },
                                ),
                              ],
                            ),
                          ),
                          if (_isOrderingForSomeoneElse) ...[
                            const SizedBox(height: 10),
                            const Divider(height: 1, color: AppColors.borderHairline),
                            const SizedBox(height: 10),
                            const Text(
                              'Receiver Mobile Number *',
                              style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: AppColors.textSecondary),
                            ),
                            const SizedBox(height: 6),
                            TextField(
                              controller: _receiverPhoneController,
                              keyboardType: TextInputType.phone,
                              maxLength: 10,
                              decoration: InputDecoration(
                                counterText: '',
                                prefixText: '+91 ',
                                prefixStyle: const TextStyle(fontWeight: FontWeight.bold, fontSize: 13, color: AppColors.textPrimary),
                                hintText: '10-digit mobile number',
                                hintStyle: const TextStyle(fontSize: 12, color: AppColors.textMuted),
                                fillColor: AppColors.surfaceSubtle,
                                filled: true,
                                border: OutlineInputBorder(
                                  borderRadius: BorderRadius.circular(10),
                                  borderSide: const BorderSide(color: AppColors.borderHairline),
                                ),
                                enabledBorder: OutlineInputBorder(
                                  borderRadius: BorderRadius.circular(10),
                                  borderSide: const BorderSide(color: AppColors.borderHairline),
                                ),
                                focusedBorder: OutlineInputBorder(
                                  borderRadius: BorderRadius.circular(10),
                                  borderSide: const BorderSide(color: AppColors.primaryMaroon),
                                ),
                                contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                              ),
                            ),
                            const SizedBox(height: 10),
                            const Text(
                              'Receiver Name *',
                              style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: AppColors.textSecondary),
                            ),
                            const SizedBox(height: 6),
                            TextField(
                              controller: _receiverNameController,
                              decoration: InputDecoration(
                                hintText: "Family member / friend's name",
                                hintStyle: const TextStyle(fontSize: 12, color: AppColors.textMuted),
                                fillColor: AppColors.surfaceSubtle,
                                filled: true,
                                border: OutlineInputBorder(
                                  borderRadius: BorderRadius.circular(10),
                                  borderSide: const BorderSide(color: AppColors.borderHairline),
                                ),
                                enabledBorder: OutlineInputBorder(
                                  borderRadius: BorderRadius.circular(10),
                                  borderSide: const BorderSide(color: AppColors.borderHairline),
                                ),
                                focusedBorder: OutlineInputBorder(
                                  borderRadius: BorderRadius.circular(10),
                                  borderSide: const BorderSide(color: AppColors.primaryMaroon),
                                ),
                                contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                              ),
                            ),
                          ],
                        ],
                      ),
                    ),
                  ],

                  // 1.1 Slot Selector (Pickup Slots vs Delivery Slots)
                  Container(
                    margin: const EdgeInsets.symmetric(horizontal: AppDimensions.spaceMd),
                    padding: const EdgeInsets.all(AppDimensions.spaceMd),
                    decoration: BoxDecoration(
                      color: Colors.white,
                      borderRadius: AppDimensions.roundedLg,
                      border: Border.all(color: AppColors.borderHairline),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(isPickup ? 'Pickup Time Slot' : 'Delivery Slot', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13)),
                        const SizedBox(height: 8),
                        if (isPickup)
                          Row(
                            children: [
                              Expanded(
                                child: GestureDetector(
                                  onTap: () => setState(() => _selectedSlot = 'Immediate Pickup (30 Mins)'),
                                  child: Container(
                                    padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 10),
                                    decoration: BoxDecoration(
                                      color: _selectedSlot.contains('30 Mins') ? AppColors.primaryLight.withOpacity(0.35) : AppColors.surfaceSubtle,
                                      borderRadius: AppDimensions.roundedMd,
                                      border: Border.all(
                                        color: _selectedSlot.contains('30 Mins') ? AppColors.primaryMaroon : AppColors.borderHairline,
                                      ),
                                    ),
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Row(
                                          children: [
                                            Icon(Icons.timer_outlined, size: 16, color: _selectedSlot.contains('30 Mins') ? AppColors.primaryMaroon : AppColors.textPrimary),
                                            const SizedBox(width: 4),
                                            Text(
                                              'Ready in 30 Mins',
                                              style: TextStyle(
                                                fontWeight: FontWeight.w800,
                                                fontSize: 11.5,
                                                color: _selectedSlot.contains('30 Mins') ? AppColors.primaryMaroon : AppColors.textPrimary,
                                              ),
                                            ),
                                          ],
                                        ),
                                        const SizedBox(height: 2),
                                        const Text('Freshly packed', style: TextStyle(fontSize: 10, color: AppColors.textMuted)),
                                      ],
                                    ),
                                  ),
                                ),
                              ),
                              const SizedBox(width: 8),
                              Expanded(
                                child: GestureDetector(
                                  onTap: () => setState(() => _selectedSlot = 'Evening Pickup (5-8 PM)'),
                                  child: Container(
                                    padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 10),
                                    decoration: BoxDecoration(
                                      color: _selectedSlot.contains('Evening') ? AppColors.primaryLight.withOpacity(0.35) : AppColors.surfaceSubtle,
                                      borderRadius: AppDimensions.roundedMd,
                                      border: Border.all(
                                        color: _selectedSlot.contains('Evening') ? AppColors.primaryMaroon : AppColors.borderHairline,
                                      ),
                                    ),
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Row(
                                          children: [
                                            Icon(Icons.schedule_rounded, size: 15, color: _selectedSlot.contains('Evening') ? AppColors.primaryMaroon : AppColors.textPrimary),
                                            const SizedBox(width: 4),
                                            Text(
                                              'Evening (5-8 PM)',
                                              style: TextStyle(
                                                fontWeight: FontWeight.w800,
                                                fontSize: 11.5,
                                                color: _selectedSlot.contains('Evening') ? AppColors.primaryMaroon : AppColors.textPrimary,
                                              ),
                                            ),
                                          ],
                                        ),
                                        const SizedBox(height: 2),
                                        const Text('Counter pickup', style: TextStyle(fontSize: 10, color: AppColors.textMuted)),
                                      ],
                                    ),
                                  ),
                                ),
                              ),
                            ],
                          )
                        else if (isAfterHours) ...[
                          // After Hours / Special Cutoff Notice Banner (Locks slots, schedules next morning 9 AM delivery)
                          Container(
                            padding: const EdgeInsets.all(14),
                            decoration: BoxDecoration(
                              color: const Color(0xFFFFFBEB),
                              borderRadius: BorderRadius.circular(12),
                              border: Border.all(color: const Color(0xFFFDE68A), width: 1.2),
                            ),
                            child: Row(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Container(
                                  padding: const EdgeInsets.all(6),
                                  decoration: BoxDecoration(
                                    color: const Color(0xFFF59E0B).withOpacity(0.15),
                                    shape: BoxShape.circle,
                                  ),
                                  child: Icon(
                                    _isEarlyMorningBefore8AM() ? Icons.wb_twilight_rounded : Icons.nightlight_round,
                                    color: const Color(0xFFD97706),
                                    size: 18,
                                  ),
                                ),
                                const SizedBox(width: 10),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        holidayCtx.bannerHeadline,
                                        style: const TextStyle(
                                          fontWeight: FontWeight.w800,
                                          fontSize: 12.5,
                                          color: Color(0xFF78350F),
                                        ),
                                      ),
                                      const SizedBox(height: 3),
                                      Text(
                                        holidayCtx.bannerDescription,
                                        style: const TextStyle(
                                          fontSize: 11.5,
                                          height: 1.35,
                                          color: Color(0xFF92400E),
                                        ),
                                      ),
                                      const SizedBox(height: 8),
                                      Container(
                                        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                                        decoration: BoxDecoration(
                                          color: const Color(0xFF10B981).withOpacity(0.12),
                                          borderRadius: BorderRadius.circular(6),
                                          border: Border.all(color: const Color(0xFF10B981).withOpacity(0.3)),
                                        ),
                                        child: Row(
                                          mainAxisSize: MainAxisSize.min,
                                          children: [
                                            const Icon(Icons.wb_sunny_rounded, size: 13, color: Color(0xFF047857)),
                                            const SizedBox(width: 5),
                                            Flexible(
                                              child: Text(
                                                holidayCtx.badgeText,
                                                style: const TextStyle(
                                                  fontSize: 11,
                                                  fontWeight: FontWeight.w800,
                                                  color: Color(0xFF047857),
                                                ),
                                              ),
                                            ),
                                          ],
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ] else if (isPreSpecialOpen && selStore != null) ...[
                          // Live Late Opening / Custom Pre-Open Notice (disables express ₹50 surcharge)
                          Container(
                            padding: const EdgeInsets.all(12),
                            decoration: BoxDecoration(
                              color: const Color(0xFFF0F9FF),
                              borderRadius: BorderRadius.circular(10),
                              border: Border.all(color: const Color(0xFFBAE6FD)),
                            ),
                            child: Row(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                const Icon(Icons.schedule_rounded, size: 18, color: Color(0xFF0284C7)),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        'Store Opens at ${_formatTime12(selStore.specialOpenTime)} Today',
                                        style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 12, color: Color(0xFF0369A1)),
                                      ),
                                      const SizedBox(height: 2),
                                      Text(
                                        selStore.customerScheduleNote?.isNotEmpty == true
                                            ? selStore.customerScheduleNote!
                                            : 'Deliveries will commence once the kitchen opens at ${_formatTime12(selStore.specialOpenTime)}.',
                                        style: const TextStyle(fontSize: 11, color: Color(0xFF0284C7)),
                                      ),
                                      const SizedBox(height: 6),
                                      Container(
                                        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                                        decoration: BoxDecoration(
                                          color: const Color(0xFF10B981).withOpacity(0.12),
                                          borderRadius: BorderRadius.circular(6),
                                          border: Border.all(color: const Color(0xFF10B981).withOpacity(0.3)),
                                        ),
                                        child: Text(
                                          'Scheduled: Delivering Today After ${_formatTime12(selStore.specialOpenTime)}',
                                          style: const TextStyle(fontSize: 10.5, fontWeight: FontWeight.w800, color: Color(0xFF047857)),
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ] else ...[
                          // Live Bad Weather / Rain Surge Alert if enabled by Store Admin
                          if (storeRainSurgeEnabled && !isPickup) ...[
                            Container(
                              margin: const EdgeInsets.only(bottom: 10),
                              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                              decoration: BoxDecoration(
                                color: const Color(0xFFFFFBEB),
                                borderRadius: BorderRadius.circular(10),
                                border: Border.all(color: const Color(0xFFFDE68A)),
                              ),
                              child: Row(
                                children: [
                                  const Icon(Icons.thunderstorm_rounded, size: 16, color: Color(0xFFD97706)),
                                  const SizedBox(width: 8),
                                  const Expanded(
                                    child: Text(
                                      'Bad Weather / Rain Surge Active in your area',
                                      style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: Color(0xFF78350F)),
                                    ),
                                  ),
                                  Text(
                                    '+₹${storeRainSurgeFee.toInt()}',
                                    style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w900, color: Color(0xFF78350F)),
                                  ),
                                ],
                              ),
                            ),
                          ],
                          // 3 Options for Home Delivery
                          Row(
                            children: [
                              // 1. Express Delivery (60 min)
                              Builder(
                                builder: (context) {
                                  final bool isExpressDisabled = selStore?.expressDeliveryEnabled == false || !(selStore?.isStoreOperational ?? true);
                                  return Expanded(
                                    child: GestureDetector(
                                      onTap: isExpressDisabled ? null : () => setState(() => _selectedSlot = 'Express Delivery (60 min)'),
                                      child: Opacity(
                                        opacity: isExpressDisabled ? 0.5 : 1.0,
                                        child: Container(
                                          padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 7),
                                          decoration: BoxDecoration(
                                            color: _selectedSlot.contains('60 min') && !isExpressDisabled ? AppColors.primaryLight.withOpacity(0.35) : AppColors.surfaceSubtle,
                                            borderRadius: AppDimensions.roundedMd,
                                            border: Border.all(
                                              color: _selectedSlot.contains('60 min') && !isExpressDisabled ? AppColors.primaryMaroon : AppColors.borderHairline,
                                            ),
                                          ),
                                          child: Column(
                                            crossAxisAlignment: CrossAxisAlignment.start,
                                            children: [
                                              Row(
                                                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                                children: [
                                                  Text(
                                                    'Express',
                                                    style: TextStyle(
                                                      fontWeight: FontWeight.w800,
                                                      fontSize: 11.5,
                                                      color: _selectedSlot.contains('60 min') && !isExpressDisabled ? AppColors.primaryMaroon : AppColors.textPrimary,
                                                    ),
                                                  ),
                                                  Container(
                                                    padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 1.5),
                                                    decoration: BoxDecoration(
                                                      color: isExpressDisabled ? Colors.grey.shade200 : Colors.amber.shade100,
                                                      borderRadius: BorderRadius.circular(4),
                                                    ),
                                                    child: Text(
                                                      isExpressDisabled ? 'Paused' : '+₹${storeExpressFee.toInt()}',
                                                      style: TextStyle(
                                                        fontSize: 8.5,
                                                        fontWeight: FontWeight.w900,
                                                        color: isExpressDisabled ? Colors.grey.shade700 : Colors.brown,
                                                      ),
                                                    ),
                                                  ),
                                                ],
                                              ),
                                              const SizedBox(height: 3),
                                              Text(
                                                '60 Mins',
                                                style: TextStyle(
                                                  fontSize: 10.5,
                                                  fontWeight: FontWeight.bold,
                                                  color: _selectedSlot.contains('60 min') && !isExpressDisabled ? AppColors.primaryMaroon : AppColors.textPrimary,
                                                ),
                                              ),
                                              Text(
                                                isExpressDisabled ? 'Kitchen backlog' : 'Priority rush',
                                                style: const TextStyle(fontSize: 9, color: AppColors.textMuted),
                                              ),
                                            ],
                                          ),
                                        ),
                                      ),
                                    ),
                                  );
                                },
                              ),
                              const SizedBox(width: 6),
                              // 2. 90 Min Delivery (Standard Free)
                              Expanded(
                                child: GestureDetector(
                                  onTap: () => setState(() => _selectedSlot = '90 Min Delivery'),
                                  child: Container(
                                    padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 7),
                                    decoration: BoxDecoration(
                                      color: (_selectedSlot.contains('90 Min') || _selectedSlot.contains('90 Mins')) ? AppColors.primaryLight.withOpacity(0.35) : AppColors.surfaceSubtle,
                                      borderRadius: AppDimensions.roundedMd,
                                      border: Border.all(
                                        color: (_selectedSlot.contains('90 Min') || _selectedSlot.contains('90 Mins')) ? AppColors.primaryMaroon : AppColors.borderHairline,
                                      ),
                                    ),
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Row(
                                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                          children: [
                                            Text(
                                              '90 Min',
                                              style: TextStyle(
                                                fontWeight: FontWeight.w800,
                                                fontSize: 11.5,
                                                color: (_selectedSlot.contains('90 Min') || _selectedSlot.contains('90 Mins')) ? AppColors.primaryMaroon : AppColors.textPrimary,
                                              ),
                                            ),
                                            Container(
                                              padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 1.5),
                                              decoration: BoxDecoration(
                                                color: Colors.green.shade50,
                                                borderRadius: BorderRadius.circular(4),
                                              ),
                                              child: Text('Free', style: TextStyle(fontSize: 8.5, fontWeight: FontWeight.w800, color: Colors.green.shade800)),
                                            ),
                                          ],
                                        ),
                                        const SizedBox(height: 3),
                                        Text('Fresh Cut', style: TextStyle(fontSize: 10.5, fontWeight: FontWeight.bold, color: (_selectedSlot.contains('90 Min') || _selectedSlot.contains('90 Mins')) ? AppColors.primaryMaroon : AppColors.textPrimary)),
                                        const Text('Standard', style: TextStyle(fontSize: 9, color: AppColors.textMuted)),
                                      ],
                                    ),
                                  ),
                                ),
                              ),
                              const SizedBox(width: 6),
                              // 3. Custom Delivery (8 AM - 8 PM Hourly)
                              Builder(
                                builder: (context) {
                                  final hourlySlots = _getHourlySlots();
                                  final availableSlots = hourlySlots.where((s) => s['isPassed'] == false).toList();
                                  final bool allCustomSlotsPassed = availableSlots.isEmpty;
                                  final bool isCustomSelected = _selectedSlot == 'Custom Delivery' && !allCustomSlotsPassed;
                                  return Expanded(
                                    child: GestureDetector(
                                      onTap: allCustomSlotsPassed ? null : () => setState(() => _selectedSlot = 'Custom Delivery'),
                                      child: Opacity(
                                        opacity: allCustomSlotsPassed ? 0.5 : 1.0,
                                        child: Container(
                                          padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 7),
                                          decoration: BoxDecoration(
                                            color: isCustomSelected ? AppColors.primaryLight.withOpacity(0.35) : AppColors.surfaceSubtle,
                                            borderRadius: AppDimensions.roundedMd,
                                            border: Border.all(
                                              color: isCustomSelected ? AppColors.primaryMaroon : AppColors.borderHairline,
                                            ),
                                          ),
                                          child: Column(
                                            crossAxisAlignment: CrossAxisAlignment.start,
                                            children: [
                                              Row(
                                                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                                children: [
                                                  Text(
                                                    'Custom',
                                                    style: TextStyle(
                                                      fontWeight: FontWeight.w800,
                                                      fontSize: 11.5,
                                                      color: isCustomSelected ? AppColors.primaryMaroon : AppColors.textPrimary,
                                                    ),
                                                  ),
                                                  Container(
                                                    padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 1.5),
                                                    decoration: BoxDecoration(
                                                      color: allCustomSlotsPassed ? Colors.grey.shade200 : Colors.blue.shade50,
                                                      borderRadius: BorderRadius.circular(4),
                                                    ),
                                                    child: Text(
                                                      allCustomSlotsPassed ? 'Closed' : 'Slot',
                                                      style: TextStyle(
                                                        fontSize: 8.5,
                                                        fontWeight: FontWeight.w800,
                                                        color: allCustomSlotsPassed ? Colors.grey.shade700 : Colors.blue.shade800,
                                                      ),
                                                    ),
                                                  ),
                                                ],
                                              ),
                                              const SizedBox(height: 3),
                                              Text(
                                                allCustomSlotsPassed ? 'Slots Over' : 'Choose',
                                                style: TextStyle(
                                                  fontSize: 10.5,
                                                  fontWeight: FontWeight.bold,
                                                  color: isCustomSelected ? AppColors.primaryMaroon : AppColors.textPrimary,
                                                ),
                                              ),
                                              Text(
                                                allCustomSlotsPassed ? 'Use 90 Min' : '8 AM - 8 PM',
                                                style: const TextStyle(fontSize: 9, color: AppColors.textMuted),
                                              ),
                                            ],
                                          ),
                                        ),
                                      ),
                                    ),
                                  );
                                },
                              ),
                            ],
                          ),

                          // Hourly Slot Dropdown when Custom is selected and slots are available
                          Builder(
                            builder: (context) {
                              final hourlySlots = _getHourlySlots();
                              final availableSlots = hourlySlots.where((s) => s['isPassed'] == false).toList();
                              if (_selectedSlot != 'Custom Delivery' || availableSlots.isEmpty) {
                                return const SizedBox.shrink();
                              }
                              final safeDropdownValue = availableSlots.any((s) => s['label'] == _selectedCustomSlot)
                                  ? _selectedCustomSlot
                                  : availableSlots.first['label'] as String;
                              return Padding(
                                padding: const EdgeInsets.only(top: 10),
                                child: Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 2),
                                  decoration: BoxDecoration(
                                    color: AppColors.surfaceSubtle,
                                    borderRadius: BorderRadius.circular(8),
                                    border: Border.all(color: AppColors.borderHairline),
                                  ),
                                  child: DropdownButtonHideUnderline(
                                    child: DropdownButton<String>(
                                      isExpanded: true,
                                      value: safeDropdownValue,
                                      hint: const Text('Select Time Slot (8 AM – 8 PM)', style: TextStyle(fontSize: 11.5)),
                                      icon: const Icon(Icons.arrow_drop_down, color: AppColors.primaryMaroon),
                                      items: hourlySlots.map((s) {
                                        final label = s['label'] as String;
                                        final isPassed = s['isPassed'] as bool;
                                        return DropdownMenuItem<String>(
                                          value: label,
                                          enabled: !isPassed,
                                          child: Text(
                                            isPassed ? '$label — (Passed)' : label,
                                            style: TextStyle(
                                              fontSize: 12,
                                              fontWeight: isPassed ? FontWeight.normal : FontWeight.w600,
                                              color: isPassed ? AppColors.textMuted : AppColors.textPrimary,
                                            ),
                                          ),
                                        );
                                      }).toList(),
                                      onChanged: (val) {
                                        if (val != null) {
                                          setState(() => _selectedCustomSlot = val);
                                        }
                                      },
                                    ),
                                  ),
                                ),
                              );
                            },
                          ),
                        ],
                      ],
                    ),
                  ),
                  const SizedBox(height: AppDimensions.spaceMd),

                  // 2. Free delivery progress notice (Only when store charges a delivery fee & sets a threshold)
                  if (!isPickup && !_isLoadingStores && effectiveDeliveryFee > 0 && storeFreeThreshold > 0 && cart.subtotal < storeFreeThreshold)
                    Container(
                      margin: const EdgeInsets.symmetric(horizontal: AppDimensions.spaceMd),
                      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                      decoration: BoxDecoration(
                        color: AppColors.deliveryAmberBg,
                        borderRadius: AppDimensions.roundedMd,
                      ),
                      child: Row(
                        children: [
                          const Icon(Icons.local_shipping_outlined, size: 16, color: AppColors.deliveryAmber),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              'Add ${CurrencyFormatter.format(storeFreeThreshold - cart.subtotal)} more for FREE Delivery!',
                              style: const TextStyle(
                                color: AppColors.deliveryAmber,
                                fontSize: 11.5,
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),

                  // 3. Cart Items List
                  Container(
                    margin: const EdgeInsets.all(AppDimensions.spaceMd),
                    decoration: BoxDecoration(
                      color: Colors.white,
                      borderRadius: AppDimensions.roundedLg,
                      border: Border.all(color: AppColors.borderHairline),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Padding(
                          padding: const EdgeInsets.fromLTRB(16, 14, 16, 8),
                          child: Row(
                            mainAxisAlignment: MainAxisAlignment.spaceBetween,
                            children: [
                              Text('Selected Items (${items.length})', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14)),
                              Text(CurrencyFormatter.format(cart.subtotal), style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 13, color: AppColors.primaryMaroon)),
                            ],
                          ),
                        ),
                        const Divider(height: 1, color: AppColors.borderHairline),
                        ...items.map((cartItem) {
                          final prod = cartItem.product;
                          final bool isItemOutOfStock = !prod.inStock ||
                              (_selectedStore != null &&
                                  _selectedStore!.outOfStockProductIds.contains(prod.id));

                          return Container(
                            margin: isItemOutOfStock ? const EdgeInsets.symmetric(horizontal: 10, vertical: 4) : EdgeInsets.zero,
                            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                            decoration: isItemOutOfStock
                                ? BoxDecoration(
                                    color: const Color(0xFFFEF2F2),
                                    borderRadius: BorderRadius.circular(12),
                                    border: Border.all(color: const Color(0xFFFECACA)),
                                  )
                                : null,
                            child: Row(
                              children: [
                                Stack(
                                  children: [
                                    ClipRRect(
                                      borderRadius: BorderRadius.circular(8),
                                      child: ColorFiltered(
                                        colorFilter: isItemOutOfStock
                                            ? const ColorFilter.mode(Colors.grey, BlendMode.saturation)
                                            : const ColorFilter.mode(Colors.transparent, BlendMode.multiply),
                                        child: CachedNetworkImage(
                                          imageUrl: prod.image,
                                          width: 50,
                                          height: 50,
                                          fit: BoxFit.cover,
                                          placeholder: (context, url) => Container(color: AppColors.surfaceSubtle),
                                          errorWidget: (context, url, error) => Container(color: AppColors.surfaceSubtle, child: const Icon(Icons.broken_image_rounded, size: 16)),
                                        ),
                                      ),
                                    ),
                                    if (isItemOutOfStock)
                                      Positioned.fill(
                                        child: Container(
                                          decoration: BoxDecoration(
                                            color: Colors.black.withOpacity(0.5),
                                            borderRadius: BorderRadius.circular(8),
                                          ),
                                          alignment: Alignment.center,
                                          child: const Text(
                                            'OUT OF\nSTOCK',
                                            textAlign: TextAlign.center,
                                            style: TextStyle(
                                              color: Colors.white,
                                              fontSize: 8,
                                              fontWeight: FontWeight.w900,
                                              height: 1.1,
                                            ),
                                          ),
                                        ),
                                      ),
                                  ],
                                ),
                                const SizedBox(width: 12),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        prod.name,
                                        style: TextStyle(
                                          fontWeight: FontWeight.bold,
                                          fontSize: 13,
                                          color: isItemOutOfStock ? AppColors.textMuted : AppColors.textPrimary,
                                          decoration: isItemOutOfStock ? TextDecoration.lineThrough : null,
                                        ),
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                      ),
                                      const SizedBox(height: 2),
                                      Text(
                                        '${cartItem.selectedWeight} • ${CurrencyFormatter.format(prod.price)}',
                                        style: const TextStyle(fontSize: 11.5, color: AppColors.textSecondary),
                                      ),
                                    ],
                                  ),
                                ),
                                if (isItemOutOfStock) ...[
                                  // Disabled stepper: Plus and Minus disabled
                                  Container(
                                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                                    decoration: BoxDecoration(
                                      color: Colors.grey.shade200,
                                      borderRadius: BorderRadius.circular(20),
                                    ),
                                    child: Row(
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        Icon(Icons.remove, size: 14, color: Colors.grey.shade400),
                                        Padding(
                                          padding: const EdgeInsets.symmetric(horizontal: 6),
                                          child: Text('${cartItem.quantity}', style: TextStyle(color: Colors.grey.shade500, fontWeight: FontWeight.bold, fontSize: 12)),
                                        ),
                                        Icon(Icons.add, size: 14, color: Colors.grey.shade400),
                                      ],
                                    ),
                                  ),
                                  const SizedBox(width: 8),
                                  // Enabled Delete Button
                                  Material(
                                    color: const Color(0xFFFEE2E2),
                                    borderRadius: BorderRadius.circular(8),
                                    child: InkWell(
                                      onTap: () => cart.removeFromCart(prod.id),
                                      borderRadius: BorderRadius.circular(8),
                                      child: const Padding(
                                        padding: EdgeInsets.all(6),
                                        child: Icon(Icons.delete_outline_rounded, color: Color(0xFFDC2626), size: 20),
                                      ),
                                    ),
                                  ),
                                ] else
                                  QuantityStepper(
                                    quantity: cartItem.quantity,
                                    onAdd: () => cart.addToCart(prod, weight: cartItem.selectedWeight),
                                    onIncrement: () => cart.increment(prod.id),
                                    onDecrement: () => cart.decrement(prod.id),
                                  ),
                              ],
                            ),
                          );
                        }),
                      ],
                    ),
                  ),

                  // 3.2 Cross-Selling Addons Strip
                  _buildCrossSellingSection(cart),
                  const SizedBox(height: AppDimensions.spaceMd),

                  // 3.5 Tip & Instructions (Home Delivery vs Store Pickup)
                  if (!isPickup) ...[
                    Container(
                      margin: const EdgeInsets.symmetric(horizontal: AppDimensions.spaceMd),
                      padding: const EdgeInsets.all(AppDimensions.spaceMd),
                      decoration: BoxDecoration(
                        color: Colors.white,
                        borderRadius: AppDimensions.roundedLg,
                        border: Border.all(color: AppColors.borderHairline),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text('Tip for Rider', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 13.5)),
                          const SizedBox(height: 6),
                          const Text('100% of this tip goes to your delivery partner.', style: TextStyle(fontSize: 11, color: AppColors.textSecondary)),
                          const SizedBox(height: 10),
                          Row(
                            children: [
                              ...[10, 35, 50].map((tip) {
                                final isSelected = _selectedTip == tip && !_showCustomTipInput;
                                return Expanded(
                                  child: GestureDetector(
                                    onTap: () => setState(() {
                                      _showCustomTipInput = false;
                                      _selectedTip = isSelected ? 0 : tip;
                                    }),
                                    child: Container(
                                      margin: const EdgeInsets.only(right: 8),
                                      padding: const EdgeInsets.symmetric(vertical: 8),
                                      decoration: BoxDecoration(
                                        color: isSelected ? AppColors.primaryLight.withOpacity(0.35) : AppColors.surfaceSubtle,
                                        borderRadius: AppDimensions.roundedMd,
                                        border: Border.all(color: isSelected ? AppColors.primaryMaroon : AppColors.borderHairline),
                                      ),
                                      child: Center(
                                        child: Text(
                                          '₹$tip',
                                          style: TextStyle(
                                            fontWeight: FontWeight.bold,
                                            fontSize: 13,
                                            color: isSelected ? AppColors.primaryMaroon : AppColors.textPrimary,
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),
                                );
                              }),
                              // Option: Custom
                              Expanded(
                                child: GestureDetector(
                                  onTap: () => setState(() {
                                    _showCustomTipInput = !_showCustomTipInput;
                                  }),
                                  child: Container(
                                    padding: const EdgeInsets.symmetric(vertical: 8),
                                    decoration: BoxDecoration(
                                      color: (_showCustomTipInput || (_selectedTip > 0 && ![10, 35, 50].contains(_selectedTip)))
                                          ? AppColors.primaryLight.withOpacity(0.35)
                                          : AppColors.surfaceSubtle,
                                      borderRadius: AppDimensions.roundedMd,
                                      border: Border.all(
                                        color: (_showCustomTipInput || (_selectedTip > 0 && ![10, 35, 50].contains(_selectedTip)))
                                            ? AppColors.primaryMaroon
                                            : AppColors.borderHairline,
                                      ),
                                    ),
                                    child: Center(
                                      child: Text(
                                        (_selectedTip > 0 && ![10, 35, 50].contains(_selectedTip))
                                            ? '₹$_selectedTip'
                                            : 'Custom',
                                        style: TextStyle(
                                          fontWeight: FontWeight.bold,
                                          fontSize: 12.5,
                                          color: (_showCustomTipInput || (_selectedTip > 0 && ![10, 35, 50].contains(_selectedTip)))
                                              ? AppColors.primaryMaroon
                                              : AppColors.textPrimary,
                                        ),
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ],
                          ),
                          if (_showCustomTipInput) ...[
                            const SizedBox(height: 10),
                            Row(
                              children: [
                                Expanded(
                                  child: Container(
                                    height: 38,
                                    decoration: BoxDecoration(
                                      color: Colors.white,
                                      borderRadius: BorderRadius.circular(8),
                                      border: Border.all(color: AppColors.primaryMaroon.withOpacity(0.5)),
                                    ),
                                    child: TextField(
                                      controller: _customTipController,
                                      keyboardType: TextInputType.number,
                                      autofocus: true,
                                      style: const TextStyle(fontSize: 13, fontWeight: FontWeight.bold),
                                      decoration: const InputDecoration(
                                        prefixText: '₹ ',
                                        prefixStyle: TextStyle(fontWeight: FontWeight.bold, color: AppColors.textPrimary),
                                        hintText: 'Enter amount (e.g. 25)',
                                        hintStyle: TextStyle(fontSize: 11.5, color: AppColors.textMuted),
                                        contentPadding: EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                                        border: InputBorder.none,
                                      ),
                                    ),
                                  ),
                                ),
                                const SizedBox(width: 8),
                                SizedBox(
                                  height: 38,
                                  child: ElevatedButton(
                                    onPressed: () {
                                      final val = int.tryParse(_customTipController.text.trim()) ?? 0;
                                      setState(() {
                                        _selectedTip = val;
                                        _showCustomTipInput = false;
                                      });
                                    },
                                    style: ElevatedButton.styleFrom(
                                      backgroundColor: AppColors.primaryMaroon,
                                      foregroundColor: Colors.white,
                                      elevation: 0,
                                      padding: const EdgeInsets.symmetric(horizontal: 14),
                                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                                    ),
                                    child: const Text('Add', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 12)),
                                  ),
                                ),
                                const SizedBox(width: 2),
                                IconButton(
                                  icon: const Icon(Icons.close_rounded, size: 20, color: AppColors.textMuted),
                                  onPressed: () {
                                    setState(() {
                                      _showCustomTipInput = false;
                                      if (![10, 35, 50].contains(_selectedTip)) {
                                        _selectedTip = 0;
                                      }
                                    });
                                  },
                                ),
                              ],
                            ),
                          ],
                          const SizedBox(height: 16),
                          const Text('Instructions', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 13.5)),
                          const SizedBox(height: 8),
                          TextField(
                            onChanged: (val) => _deliveryInstruction = val,
                            decoration: const InputDecoration(
                              hintText: 'E.g. Leave at door, Don\'t ring bell',
                              hintStyle: TextStyle(fontSize: 12),
                              border: OutlineInputBorder(),
                              contentPadding: EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: AppDimensions.spaceMd),
                  ] else ...[
                    // 3.5 Store Pickup Notes Box (matching website)
                    Container(
                      margin: const EdgeInsets.symmetric(horizontal: AppDimensions.spaceMd),
                      padding: const EdgeInsets.all(AppDimensions.spaceMd),
                      decoration: BoxDecoration(
                        color: Colors.white,
                        borderRadius: AppDimensions.roundedLg,
                        border: Border.all(color: AppColors.borderHairline),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Row(
                            children: [
                              Icon(Icons.edit_note_rounded, color: AppColors.primaryMaroon, size: 20),
                              SizedBox(width: 6),
                              Text(
                                'Pickup Instructions / Notes (Optional)',
                                style: TextStyle(fontWeight: FontWeight.w800, fontSize: 13.5),
                              ),
                            ],
                          ),
                          const SizedBox(height: 10),
                          TextField(
                            controller: _pickupInstructionController,
                            decoration: InputDecoration(
                              hintText: 'e.g. Keep marinated separately / Pack in double bag',
                              hintStyle: const TextStyle(fontSize: 12, color: AppColors.textMuted),
                              fillColor: AppColors.surfaceSubtle,
                              filled: true,
                              border: OutlineInputBorder(
                                borderRadius: BorderRadius.circular(10),
                                borderSide: const BorderSide(color: AppColors.borderHairline),
                              ),
                              enabledBorder: OutlineInputBorder(
                                borderRadius: BorderRadius.circular(10),
                                borderSide: const BorderSide(color: AppColors.borderHairline),
                              ),
                              focusedBorder: OutlineInputBorder(
                                borderRadius: BorderRadius.circular(10),
                                borderSide: const BorderSide(color: AppColors.primaryMaroon),
                              ),
                              contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                            ),
                          ),
                          const SizedBox(height: 8),
                          const Row(
                            children: [
                              Icon(Icons.verified_rounded, size: 15, color: AppColors.discountGreen),
                              SizedBox(width: 5),
                              Expanded(
                                child: Text(
                                  'Your order will be packed and ready to collect at the counter!',
                                  style: TextStyle(fontSize: 11, color: AppColors.textSecondary, fontWeight: FontWeight.w500),
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: AppDimensions.spaceMd),
                  ],

                  // 4. Collapsible Offers & Coupon Section
                  _buildCouponSection(cart),
                  const SizedBox(height: AppDimensions.spaceMd),

                  // 5. Payment Method Selector
                  Container(
                    margin: const EdgeInsets.symmetric(horizontal: AppDimensions.spaceMd),
                    padding: const EdgeInsets.all(AppDimensions.spaceMd),
                    decoration: BoxDecoration(
                      color: Colors.white,
                      borderRadius: AppDimensions.roundedLg,
                      border: Border.all(color: AppColors.borderHairline),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            Text('Payment Method', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 13.5)),
                            Text('100% Secure', style: TextStyle(fontSize: 11, color: AppColors.hygieneDark, fontWeight: FontWeight.bold)),
                          ],
                        ),
                        const SizedBox(height: 8),
                        _buildPaymentOption(
                          'cod',
                          isPickup ? 'Pay at Store Counter (Cash / POS Machine)' : 'Cash on Delivery (COD)',
                          Icons.money_rounded,
                          badge: _codEnabled ? 'Available' : 'Disabled',
                          isEnabled: _codEnabled,
                          disabledReason: _codEnabled ? null : 'Cash on Delivery is currently disabled by store.',
                        ),
                        _buildPaymentOption(
                          'payu',
                          'Online UPI / Cards / NetBanking (PayU)',
                          Icons.credit_card_rounded,
                          badge: (_onlineEnabled && _payuConfigured) ? 'Recommended' : 'Disabled',
                          isEnabled: _onlineEnabled && _payuConfigured,
                          disabledReason: !_onlineEnabled
                              ? 'Online payment is currently disabled by store.'
                              : (!_payuConfigured ? 'PayU is not configured by admin.' : null),
                        ),
                        _buildPaymentOption(
                          'wallet',
                          "Teffe's Cash Wallet (${CurrencyFormatter.format(auth.user?.walletBalance ?? 0)})",
                          Icons.account_balance_wallet_rounded,
                          badge: !_walletEnabled
                              ? 'Disabled'
                              : ((auth.user?.walletBalance ?? 0) >= effectiveGrandTotal ? 'Available' : 'Low Balance'),
                          isEnabled: _walletEnabled && (auth.user?.walletBalance ?? 0) >= effectiveGrandTotal,
                          disabledReason: !_walletEnabled
                              ? 'Wallet payment is currently disabled by store.'
                              : ((auth.user?.walletBalance ?? 0) < effectiveGrandTotal
                                  ? 'Insufficient wallet balance. Please recharge or choose another method.'
                                  : null),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: AppDimensions.spaceMd),

                  // 6. Bill Breakdown
                  Container(
                    margin: const EdgeInsets.symmetric(horizontal: AppDimensions.spaceMd),
                    padding: const EdgeInsets.all(AppDimensions.spaceMd),
                    decoration: BoxDecoration(
                      color: Colors.white,
                      borderRadius: AppDimensions.roundedLg,
                      border: Border.all(color: AppColors.borderHairline),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text('Bill Summary', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 13.5)),
                        const SizedBox(height: 10),
                        _buildBillRow('Item Total', CurrencyFormatter.format(cart.subtotal)),
                        _buildBillRow(
                          'Delivery Fee',
                          isPickup
                              ? 'FREE (Store Pickup)'
                              : effectiveDeliveryFee == 0
                                  ? 'FREE'
                                  : CurrencyFormatter.format(effectiveDeliveryFee),
                          isHighlight: effectiveDeliveryFee == 0,
                        ),
                        if (!isPickup && effectiveDeliveryFee > 0 && cart.subtotal < storeFreeThreshold)
                          Padding(
                            padding: const EdgeInsets.only(top: 2, bottom: 6),
                            child: Text(
                              'Add ₹${(storeFreeThreshold - cart.subtotal).ceil()} more for FREE delivery',
                              style: const TextStyle(fontSize: 11, color: AppColors.primaryMaroon, fontWeight: FontWeight.w600),
                            ),
                          ),
                        if (rainSurgeFee > 0)
                          _buildBillRow(
                            'Bad Weather / Rain Surge',
                            '+ ${CurrencyFormatter.format(rainSurgeFee)}',
                          ),
                        if (expressFee > 0)
                          _buildBillRow(
                            'Express (60 Min) Priority Fee',
                            '+ ${CurrencyFormatter.format(expressFee)}',
                          ),
                        if (cart.couponDiscount > 0)
                          _buildBillRow(
                            'Coupon Discount (${cart.appliedCoupon ?? ''})',
                            '- ${CurrencyFormatter.format(cart.couponDiscount)}',
                            isHighlight: true,
                          ),
                        if (!isPickup && _selectedTip > 0)
                          _buildBillRow('Tip for Rider', CurrencyFormatter.format(_selectedTip.toDouble())),
                        const Divider(height: 18, color: AppColors.borderHairline),
                        _buildBillRow('To Pay', CurrencyFormatter.format(effectiveGrandTotal), isBold: true),
                      ],
                    ),
                  ),
                ],
              ),
            ),
      // Sticky Checkout Bottom Bar (Dynamically respects 3-button & gesture navigation)
      bottomNavigationBar: items.isNotEmpty
          ? Container(
              decoration: BoxDecoration(
                color: Colors.white,
                boxShadow: AppDimensions.floatingShadow,
                border: Border(top: BorderSide(color: AppColors.borderHairline.withOpacity(0.9))),
              ),
              padding: EdgeInsets.only(
                left: 20,
                right: 20,
                top: 12,
                bottom: 12 + bottomInset,
              ),
              child: Builder(
                builder: (context) {
                  final selAddr = location.selectedAddress;
                  final bool isLocationMissing = !isPickup && selAddr == null;
                  final selStore = _selectedStore;
                  final bool needsLocConfirm = _needsLocationConfirmation(selAddr, selStore, isPickup);
                  final bool isOutOfRadius = _isOutsideDeliveryRange(selAddr, selStore, isPickup, needsLocConfirm);
                  final bool hasOutOfStockItems = items.any((cartItem) {
                    final p = cartItem.product;
                    return !p.inStock ||
                        (selStore != null &&
                            selStore.outOfStockProductIds.contains(p.id));
                  });
                  final bool isStoreOperational = selStore != null && selStore.isStoreOperational;
                  final bool isCheckoutBlocked = cart.subtotal < 200 || (auth.isAuthenticated && !isLocationMissing && (isOutOfRadius || needsLocConfirm)) || hasOutOfStockItems || !isStoreOperational;

                  return Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      if (hasOutOfStockItems)
                        Container(
                          margin: const EdgeInsets.only(bottom: 10),
                          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                          decoration: BoxDecoration(
                            color: const Color(0xFFFEF3C7),
                            borderRadius: BorderRadius.circular(8),
                            border: Border.all(color: const Color(0xFFF59E0B)),
                          ),
                          child: const Row(
                            children: [
                              Icon(Icons.remove_shopping_cart_rounded, size: 16, color: Color(0xFFB45309)),
                              SizedBox(width: 8),
                              Expanded(
                                child: Text(
                                  'One or more items in your cart are out of stock. Please remove them to proceed.',
                                  style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: Color(0xFF92400E)),
                                ),
                              ),
                            ],
                          ),
                        ),
                      if (!isStoreOperational && selStore != null)
                        Container(
                          margin: const EdgeInsets.only(bottom: 10),
                          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                          decoration: BoxDecoration(
                            color: const Color(0xFFFEF3C7),
                            borderRadius: BorderRadius.circular(8),
                            border: Border.all(color: const Color(0xFFF59E0B)),
                          ),
                          child: Row(
                            children: [
                              const Icon(Icons.storefront_rounded, size: 16, color: Color(0xFFB45309)),
                              const SizedBox(width: 8),
                              Expanded(
                                child: Text(
                                  (selStore.emergencyNotice != null && selStore.emergencyNotice!.trim().isNotEmpty)
                                      ? selStore.emergencyNotice!.trim()
                                      : 'Store hub (${selStore.name}) is currently paused / offline. Please check back shortly.',
                                  style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: Color(0xFF92400E)),
                                ),
                              ),
                            ],
                          ),
                        ),
                      if (needsLocConfirm && !isOutOfRadius)
                        GestureDetector(
                          onTap: () {
                            if (selAddr != null && (selAddr.latitude == null || selAddr.longitude == null) && !selAddr.id.startsWith('gps-')) {
                              _showPincodeVerificationModal(context, selAddr);
                            } else {
                              _showAddressPicker(context, location);
                            }
                          },
                          child: Container(
                            margin: const EdgeInsets.only(bottom: 10),
                            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                            decoration: BoxDecoration(
                              color: const Color(0xFFEFF6FF),
                              borderRadius: BorderRadius.circular(8),
                              border: Border.all(color: const Color(0xFF3B82F6)),
                            ),
                            child: Row(
                              children: [
                                const Icon(Icons.edit_location_alt_rounded, size: 16, color: Color(0xFF1D4ED8)),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: Text(
                                    _locationVerification?['message']?.toString() ??
                                        'Confirm exact delivery address (complete street & landmark or GPS) to verify delivery range.',
                                    style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: Color(0xFF1E40AF)),
                                  ),
                                ),
                                const SizedBox(width: 6),
                                Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                                  decoration: BoxDecoration(
                                    color: const Color(0xFF1D4ED8),
                                    borderRadius: BorderRadius.circular(6),
                                  ),
                                  child: const Text(
                                    'Confirm Location',
                                    style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800, color: Colors.white),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                      if (isLocationMissing)
                        GestureDetector(
                          onTap: () => _showAddressPicker(context, location),
                          child: Container(
                            margin: const EdgeInsets.only(bottom: 10),
                            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                            decoration: BoxDecoration(
                              color: AppColors.primaryLight.withValues(alpha: 0.35),
                              borderRadius: BorderRadius.circular(8),
                              border: Border.all(color: AppColors.primaryMaroon.withValues(alpha: 0.3)),
                            ),
                            child: const Row(
                              children: [
                                Icon(Icons.location_on_rounded, size: 16, color: AppColors.primaryMaroon),
                                SizedBox(width: 6),
                                Expanded(
                                  child: Text(
                                    'Select delivery location to check 90-min delivery options',
                                    style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: AppColors.primaryMaroon),
                                  ),
                                ),
                                Icon(Icons.chevron_right_rounded, size: 16, color: AppColors.primaryMaroon),
                              ],
                            ),
                          ),
                        ),
                      if (isOutOfRadius)
                        Container(
                          margin: const EdgeInsets.only(bottom: 10),
                          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                          decoration: BoxDecoration(
                            color: const Color(0xFFFEF3C7),
                            borderRadius: BorderRadius.circular(8),
                            border: Border.all(color: const Color(0xFFF59E0B)),
                          ),
                          child: Row(
                            children: [
                              const Icon(Icons.location_off_rounded, size: 16, color: Color(0xFFB45309)),
                              const SizedBox(width: 6),
                              Expanded(
                                child: Text(
                                  'Outside ${selStore?.deliveryRadiusKm?.toInt() ?? 10} KM delivery range (${selStore?.distanceKm?.toStringAsFixed(1) ?? "?"} km away). Switch to Store Pickup.',
                                  style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: Color(0xFF92400E)),
                                ),
                              ),
                            ],
                          ),
                        ),
                      if (cart.subtotal < 200)
                        Container(
                          margin: const EdgeInsets.only(bottom: 10),
                          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
                          decoration: BoxDecoration(
                            color: const Color(0xFFFEF3C7),
                            borderRadius: BorderRadius.circular(8),
                            border: Border.all(color: const Color(0xFFFDE68A)),
                          ),
                          child: Row(
                            mainAxisAlignment: MainAxisAlignment.center,
                            children: [
                              const Icon(Icons.info_outline_rounded, size: 15, color: Color(0xFF92400E)),
                              const SizedBox(width: 6),
                              Expanded(
                                child: Text(
                                  'Minimum order value is ₹200. Add ₹${(200 - cart.subtotal).ceil()} more to proceed.',
                                  style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: Color(0xFF92400E)),
                                  textAlign: TextAlign.center,
                                ),
                              ),
                            ],
                          ),
                        ),
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Column(
                            mainAxisSize: MainAxisSize.min,
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              const Text('TOTAL AMOUNT', style: TextStyle(fontSize: 10, fontWeight: FontWeight.bold, color: AppColors.textMuted)),
                              Text(CurrencyFormatter.format(effectiveGrandTotal), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w900)),
                            ],
                          ),
                          ElevatedButton(
                            style: ElevatedButton.styleFrom(
                              backgroundColor: (!auth.isAuthenticated || isLocationMissing)
                                  ? AppColors.primaryMaroon
                                  : (isCheckoutBlocked ? Colors.grey.shade400 : AppColors.primaryMaroon),
                              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                              shape: const RoundedRectangleBorder(borderRadius: AppDimensions.roundedMd),
                              elevation: (isCheckoutBlocked && auth.isAuthenticated && !isLocationMissing) ? 0 : 2,
                            ),
                            onPressed: _isPlacingOrder
                                ? null
                                : !auth.isAuthenticated
                                    ? () {
                                        Navigator.push(
                                          context,
                                          MaterialPageRoute(builder: (_) => const LoginScreen()),
                                        );
                                      }
                                    : isLocationMissing
                                        ? () => _showAddressPicker(context, location)
                                        : isCheckoutBlocked
                                            ? (needsLocConfirm
                                                ? () {
                                                    if (selAddr != null && (selAddr.latitude == null || selAddr.longitude == null) && !selAddr.id.startsWith('gps-')) {
                                                      _showPincodeVerificationModal(context, selAddr);
                                                    } else {
                                                      _showAddressPicker(context, location);
                                                    }
                                                  }
                                                : null)
                                            : () => _handlePlaceOrder(cart, location, auth),
                            child: _isPlacingOrder
                                ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                                : Text(
                                    !auth.isAuthenticated
                                        ? 'Login to proceed'
                                        : !isStoreOperational
                                            ? 'Store Paused / Offline'
                                            : isLocationMissing
                                            ? 'Select Delivery Location →'
                                            : (_selectedPaymentMethod == 'payu'
                                                ? 'Proceed to Pay →'
                                                : (isPickup ? 'Confirm Pickup →' : 'Place Order →')),
                                    style: TextStyle(
                                      fontWeight: FontWeight.w800,
                                      color: (isCheckoutBlocked && auth.isAuthenticated && !isLocationMissing) ? Colors.grey.shade800 : Colors.white,
                                    ),
                                  ),
                          ),
                        ],
                      ),
                    ],
                  );
                },
              ),
            )
          : null,
    );
  }

  Widget _buildPaymentOption(
    String key,
    String label,
    IconData icon, {
    String? badge,
    bool isEnabled = true,
    String? disabledReason,
  }) {
    final isSelected = _selectedPaymentMethod == key;
    return GestureDetector(
      onTap: isEnabled
          ? () => setState(() => _selectedPaymentMethod = key)
          : () {
              ScaffoldMessenger.of(context).showSnackBar(
                SnackBar(
                  content: Text(disabledReason ?? 'Temporarily unavailable. Please choose Cash on Delivery.'),
                  duration: const Duration(seconds: 2),
                  behavior: SnackBarBehavior.floating,
                ),
              );
            },
      child: Container(
        margin: const EdgeInsets.only(top: 6),
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
        decoration: BoxDecoration(
          color: !isEnabled
              ? Colors.grey.shade100
              : (isSelected ? AppColors.primaryLight.withOpacity(0.3) : AppColors.surfaceSubtle),
          borderRadius: AppDimensions.roundedMd,
          border: Border.all(
            color: !isEnabled
                ? Colors.grey.shade300
                : (isSelected ? AppColors.primaryMaroon : AppColors.borderHairline),
          ),
        ),
        child: Opacity(
          opacity: isEnabled ? 1.0 : 0.6,
          child: Row(
            children: [
              Icon(
                icon,
                size: 18,
                color: !isEnabled
                    ? Colors.grey.shade500
                    : (isSelected ? AppColors.primaryMaroon : AppColors.textSecondary),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Row(
                  children: [
                    Flexible(
                      child: Text(
                        label,
                        style: TextStyle(
                          fontSize: 12,
                          fontWeight: isSelected ? FontWeight.w800 : FontWeight.w500,
                          color: !isEnabled
                              ? Colors.grey.shade600
                              : (isSelected ? AppColors.primaryMaroon : AppColors.textPrimary),
                        ),
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    if (badge != null) ...[
                      const SizedBox(width: 6),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1.5),
                        decoration: BoxDecoration(
                          color: !isEnabled ? Colors.grey.shade200 : AppColors.hygieneLight,
                          borderRadius: BorderRadius.circular(4),
                        ),
                        child: Text(
                          badge,
                          style: TextStyle(
                            fontSize: 9,
                            fontWeight: FontWeight.bold,
                            color: !isEnabled ? Colors.grey.shade700 : AppColors.hygieneDark,
                          ),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              Icon(
                isSelected ? Icons.radio_button_checked_rounded : Icons.radio_button_off_rounded,
                size: 16,
                color: !isEnabled
                    ? Colors.grey.shade400
                    : (isSelected ? AppColors.primaryMaroon : AppColors.textMuted),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildBillRow(String label, String value, {bool isBold = false, bool isHighlight = false}) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 2.5),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(
            label,
            style: TextStyle(
              fontSize: isBold ? 14 : 12.5,
              fontWeight: isBold ? FontWeight.w800 : FontWeight.w500,
              color: isBold ? AppColors.textPrimary : AppColors.textSecondary,
            ),
          ),
          Text(
            value,
            style: TextStyle(
              fontSize: isBold ? 15 : 12.5,
              fontWeight: isBold ? FontWeight.w900 : FontWeight.w700,
              color: isHighlight
                  ? AppColors.discountGreen
                  : isBold
                      ? AppColors.primaryMaroon
                      : AppColors.textPrimary,
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildCouponSection(CartProvider cart) {
    final hasAppliedCoupon = cart.appliedCoupon != null;
    final availableCoupons = cart.availableCoupons;
    final appliedModel = cart.appliedCouponModel;
    final description = appliedModel?.description.isNotEmpty == true
        ? appliedModel!.description
        : (appliedModel != null && appliedModel.discountType == 'percentage'
            ? '${appliedModel.discountValue.toInt()}% OFF'
            : 'Coupon discount applied to order');

    return Container(
      margin: const EdgeInsets.symmetric(horizontal: AppDimensions.spaceMd),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: AppDimensions.roundedLg,
        border: Border.all(
          color: hasAppliedCoupon ? const Color(0xFF86EFAC) : AppColors.borderHairline,
        ),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withOpacity(0.02),
            blurRadius: 6,
            offset: const Offset(0, 2),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // Collapsible Header Button
          InkWell(
            onTap: () {
              setState(() {
                _isCouponsExpanded = !_isCouponsExpanded;
              });
            },
            borderRadius: AppDimensions.roundedLg,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
              child: Row(
                children: [
                  Container(
                    width: 36,
                    height: 36,
                    decoration: BoxDecoration(
                      color: hasAppliedCoupon
                          ? const Color(0xFFDCFCE7)
                          : AppColors.primaryLight.withOpacity(0.35),
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Icon(
                      hasAppliedCoupon ? Icons.check_circle_rounded : Icons.local_offer_outlined,
                      color: hasAppliedCoupon ? const Color(0xFF15803D) : AppColors.primaryMaroon,
                      size: 20,
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: hasAppliedCoupon
                        ? Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                children: [
                                  Text(
                                    '${cart.appliedCoupon} Applied',
                                    style: const TextStyle(
                                      fontWeight: FontWeight.w800,
                                      fontSize: 13.5,
                                      color: Color(0xFF14532D),
                                    ),
                                  ),
                                  const SizedBox(width: 8),
                                  Container(
                                    padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                                    decoration: BoxDecoration(
                                      color: const Color(0xFFDCFCE7),
                                      borderRadius: BorderRadius.circular(4),
                                    ),
                                    child: Text(
                                      'SAVING ₹${cart.couponDiscount.toInt()}',
                                      style: const TextStyle(
                                        fontSize: 9.5,
                                        fontWeight: FontWeight.w900,
                                        color: Color(0xFF166534),
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 2),
                              Text(
                                description,
                                style: const TextStyle(
                                  fontSize: 11,
                                  color: AppColors.textMuted,
                                ),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                              ),
                            ],
                          )
                        : Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              const Text(
                                'Apply Coupon / Promo Code',
                                style: TextStyle(
                                  fontWeight: FontWeight.w800,
                                  fontSize: 13.5,
                                  color: AppColors.textPrimary,
                                ),
                              ),
                              const SizedBox(height: 2),
                              Text(
                                availableCoupons.isNotEmpty
                                    ? '${availableCoupons.length} offers available to save more'
                                    : 'Tap to enter promo code',
                                style: const TextStyle(
                                  fontSize: 11,
                                  color: AppColors.textMuted,
                                ),
                              ),
                            ],
                          ),
                  ),
                  if (hasAppliedCoupon && !_isCouponsExpanded)
                    TextButton(
                      onPressed: () {
                        cart.removeCoupon();
                        _couponController.clear();
                      },
                      style: TextButton.styleFrom(
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                        minimumSize: Size.zero,
                        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                        backgroundColor: Colors.red.shade50,
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(6),
                          side: BorderSide(color: Colors.red.shade200),
                        ),
                      ),
                      child: Text(
                        'Remove',
                        style: TextStyle(
                          fontSize: 11,
                          fontWeight: FontWeight.bold,
                          color: Colors.red.shade700,
                        ),
                      ),
                    ),
                  const SizedBox(width: 4),
                  AnimatedRotation(
                    turns: _isCouponsExpanded ? 0.25 : 0.0,
                    duration: const Duration(milliseconds: 200),
                    child: Icon(
                      Icons.chevron_right_rounded,
                      size: 20,
                      color: _isCouponsExpanded ? AppColors.primaryMaroon : AppColors.textMuted,
                    ),
                  ),
                ],
              ),
            ),
          ),

          // Collapsible Content
          if (_isCouponsExpanded) ...[
            const Divider(height: 1, color: AppColors.borderHairline),
            Padding(
              padding: const EdgeInsets.all(12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (hasAppliedCoupon)
                    Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        gradient: const LinearGradient(
                          colors: [Color(0xFFF0FDF4), Color(0xFFE6F9EE)],
                        ),
                        borderRadius: AppDimensions.roundedMd,
                        border: Border.all(color: const Color(0xFFA7F3D0)),
                      ),
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    Text(
                                      cart.appliedCoupon ?? '',
                                      style: const TextStyle(
                                        fontWeight: FontWeight.w900,
                                        fontSize: 14,
                                        color: Color(0xFF064E3B),
                                        letterSpacing: 0.5,
                                      ),
                                    ),
                                    const SizedBox(width: 8),
                                    Container(
                                      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                                      decoration: BoxDecoration(
                                        color: const Color(0xFFBBF7D0),
                                        borderRadius: BorderRadius.circular(4),
                                      ),
                                      child: const Text(
                                        'APPLIED',
                                        style: TextStyle(
                                          fontSize: 9.5,
                                          fontWeight: FontWeight.w900,
                                          color: Color(0xFF065F46),
                                        ),
                                      ),
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 4),
                                Text(
                                  description,
                                  style: const TextStyle(
                                    fontSize: 11.5,
                                    color: Color(0xFF047857),
                                  ),
                                ),
                              ],
                            ),
                          ),
                          Column(
                            crossAxisAlignment: CrossAxisAlignment.end,
                            children: [
                              Text(
                                '-₹${cart.couponDiscount.toInt()}',
                                style: const TextStyle(
                                  fontSize: 14,
                                  fontWeight: FontWeight.w900,
                                  color: Color(0xFF047857),
                                ),
                              ),
                              const SizedBox(height: 4),
                              InkWell(
                                onTap: () {
                                  cart.removeCoupon();
                                  _couponController.clear();
                                },
                                child: Text(
                                  'Remove',
                                  style: TextStyle(
                                    fontSize: 11,
                                    fontWeight: FontWeight.bold,
                                    color: Colors.red.shade700,
                                    decoration: TextDecoration.underline,
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                    )
                  else ...[
                    // Input row
                    Row(
                      children: [
                        Expanded(
                          child: Container(
                            height: 42,
                            padding: const EdgeInsets.symmetric(horizontal: 12),
                            decoration: BoxDecoration(
                              color: AppColors.surfaceSubtle,
                              borderRadius: AppDimensions.roundedMd,
                              border: Border.all(color: AppColors.borderHairline),
                            ),
                            child: TextField(
                              controller: _couponController,
                              textCapitalization: TextCapitalization.characters,
                              style: const TextStyle(
                                fontSize: 13,
                                fontWeight: FontWeight.w700,
                                letterSpacing: 0.5,
                              ),
                              decoration: const InputDecoration(
                                hintText: 'Enter Promo Code (e.g. MEAT25)',
                                hintStyle: TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.normal,
                                  color: AppColors.textMuted,
                                ),
                                border: InputBorder.none,
                                isDense: true,
                                contentPadding: EdgeInsets.symmetric(vertical: 11),
                              ),
                            ),
                          ),
                        ),
                        const SizedBox(width: 8),
                        SizedBox(
                          height: 42,
                          child: ElevatedButton(
                            style: ElevatedButton.styleFrom(
                              backgroundColor: AppColors.primaryMaroon,
                              padding: const EdgeInsets.symmetric(horizontal: 16),
                              shape: RoundedRectangleBorder(
                                borderRadius: AppDimensions.roundedMd,
                              ),
                              elevation: 0,
                            ),
                            onPressed: () async {
                              final code = _couponController.text.trim();
                              if (code.isEmpty) return;
                              final isPickupNow = _fulfillmentType == 'pickup';
                              final success = await cart.applyCoupon(
                                code,
                                isPickup: isPickupNow,
                                deliveryFee: isPickupNow ? 0.0 : cart.deliveryFee,
                                storeId: _selectedStoreId,
                              );
                              if (success) {
                                _couponController.clear();
                                if (context.mounted) {
                                  ScaffoldMessenger.of(context).showSnackBar(
                                    SnackBar(
                                      content: Text('Coupon $code applied successfully!'),
                                      backgroundColor: Colors.green.shade700,
                                      duration: const Duration(seconds: 2),
                                    ),
                                  );
                                }
                              } else if (cart.couponError != null && context.mounted) {
                                ScaffoldMessenger.of(context).showSnackBar(
                                  SnackBar(
                                    content: Text(cart.couponError!),
                                    backgroundColor: Colors.red.shade700,
                                    duration: const Duration(seconds: 3),
                                  ),
                                );
                              }
                            },
                            child: const Text(
                              'APPLY',
                              style: TextStyle(
                                color: Colors.white,
                                fontWeight: FontWeight.w800,
                                fontSize: 12,
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
                    if (cart.couponError != null) ...[
                      const SizedBox(height: 6),
                      Row(
                        children: [
                          Icon(Icons.error_outline_rounded, size: 14, color: Colors.red.shade700),
                          const SizedBox(width: 4),
                          Expanded(
                            child: Text(
                              cart.couponError!,
                              style: TextStyle(
                                fontSize: 11,
                                fontWeight: FontWeight.w600,
                                color: Colors.red.shade700,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ],

                    // Available Offers List
                    if (availableCoupons.isNotEmpty) ...[
                      const SizedBox(height: 14),
                      const Divider(height: 1, color: AppColors.borderHairline),
                      const SizedBox(height: 10),
                      const Text(
                        'AVAILABLE OFFERS',
                        style: TextStyle(
                          fontSize: 10.5,
                          fontWeight: FontWeight.w900,
                          letterSpacing: 0.6,
                          color: AppColors.textMuted,
                        ),
                      ),
                      const SizedBox(height: 8),
                      ListView.separated(
                        shrinkWrap: true,
                        physics: const NeverScrollableScrollPhysics(),
                        itemCount: availableCoupons.length,
                        separatorBuilder: (_, __) => const SizedBox(height: 8),
                        itemBuilder: (context, index) {
                          final c = availableCoupons[index];
                          final isPercent = c.discountType == 'percentage';
                          final desc = c.description.isNotEmpty
                              ? c.description
                              : (isPercent ? '${c.discountValue.toInt()}% OFF' : '₹${c.discountValue.toInt()} OFF');
                          final minOrder = c.minOrderAmount.toInt();

                          return Container(
                            padding: const EdgeInsets.all(10),
                            decoration: BoxDecoration(
                              color: const Color(0xFFF8FAFC),
                              borderRadius: AppDimensions.roundedMd,
                              border: Border.all(color: const Color(0xFFE2E8F0)),
                            ),
                            child: Row(
                              children: [
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Row(
                                        children: [
                                          Text(
                                            c.code,
                                            style: const TextStyle(
                                              fontWeight: FontWeight.w900,
                                              fontSize: 13,
                                              color: AppColors.textPrimary,
                                              letterSpacing: 0.5,
                                            ),
                                          ),
                                          if (c.isSuperOffer) ...[
                                            const SizedBox(width: 6),
                                            Container(
                                              padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1.5),
                                              decoration: BoxDecoration(
                                                color: const Color(0xFFFEF3C7),
                                                borderRadius: BorderRadius.circular(4),
                                              ),
                                              child: const Text(
                                                'SUPER OFFER',
                                                style: TextStyle(
                                                  fontSize: 8.5,
                                                  fontWeight: FontWeight.w900,
                                                  color: Color(0xFF92400E),
                                                ),
                                              ),
                                            ),
                                          ],
                                          if (c.firstOrderOnly) ...[
                                            const SizedBox(width: 6),
                                            Container(
                                              padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1.5),
                                              decoration: BoxDecoration(
                                                color: const Color(0xFFE0E7FF),
                                                borderRadius: BorderRadius.circular(4),
                                              ),
                                              child: const Text(
                                                '1ST ORDER',
                                                style: TextStyle(
                                                  fontSize: 8.5,
                                                  fontWeight: FontWeight.w900,
                                                  color: Color(0xFF3730A3),
                                                ),
                                              ),
                                            ),
                                          ],
                                        ],
                                      ),
                                      const SizedBox(height: 3),
                                      Text(
                                        '$desc · Min order ₹$minOrder',
                                        style: const TextStyle(
                                          fontSize: 11,
                                          color: AppColors.textMuted,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                                const SizedBox(width: 8),
                                OutlinedButton(
                                  style: OutlinedButton.styleFrom(
                                    backgroundColor: Colors.white,
                                    foregroundColor: const Color(0xFF047857),
                                    side: const BorderSide(color: Color(0xFF6EE7B7)),
                                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
                                    minimumSize: Size.zero,
                                    tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                                    shape: RoundedRectangleBorder(
                                      borderRadius: BorderRadius.circular(6),
                                    ),
                                  ),
                                  onPressed: () async {
                                    final isPickupNow = _fulfillmentType == 'pickup';
                                    final success = await cart.applyCoupon(
                                      c.code,
                                      isPickup: isPickupNow,
                                      deliveryFee: isPickupNow ? 0.0 : cart.deliveryFee,
                                      storeId: _selectedStoreId,
                                    );
                                    if (success && context.mounted) {
                                      ScaffoldMessenger.of(context).showSnackBar(
                                        SnackBar(
                                          content: Text('Coupon ${c.code} claimed!'),
                                          backgroundColor: Colors.green.shade700,
                                          duration: const Duration(seconds: 2),
                                        ),
                                      );
                                    } else if (cart.couponError != null && context.mounted) {
                                      ScaffoldMessenger.of(context).showSnackBar(
                                        SnackBar(
                                          content: Text(cart.couponError!),
                                          backgroundColor: Colors.red.shade700,
                                          duration: const Duration(seconds: 3),
                                        ),
                                      );
                                    }
                                  },
                                  child: const Text(
                                    'Claim',
                                    style: TextStyle(
                                      fontSize: 11.5,
                                      fontWeight: FontWeight.w900,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          );
                        },
                      ),
                    ],
                  ],
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildCrossSellingSection(CartProvider cart) {
    if (_crossSellItems.isEmpty) return const SizedBox.shrink();

    return Container(
      margin: const EdgeInsets.symmetric(horizontal: AppDimensions.spaceMd),
      padding: const EdgeInsets.symmetric(vertical: 12),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: AppDimensions.roundedLg,
        border: Border.all(color: AppColors.borderHairline),
        boxShadow: AppDimensions.cardShadow,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Row(
                  children: [
                    Container(
                      padding: const EdgeInsets.all(5),
                      decoration: BoxDecoration(
                        color: AppColors.primaryLight.withOpacity(0.5),
                        borderRadius: BorderRadius.circular(6),
                      ),
                      child: const Icon(Icons.add_shopping_cart_rounded, size: 14, color: AppColors.primaryMaroon),
                    ),
                    const SizedBox(width: 8),
                    const Text(
                      'Frequently Added Together',
                      style: TextStyle(
                        fontWeight: FontWeight.w800,
                        fontSize: 13,
                        color: AppColors.textPrimary,
                      ),
                    ),
                  ],
                ),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                  decoration: BoxDecoration(
                    color: const Color(0xFFFEF3C7),
                    borderRadius: BorderRadius.circular(4),
                  ),
                  child: const Text(
                    'CHEF PICK',
                    style: TextStyle(
                      fontSize: 8.5,
                      fontWeight: FontWeight.w900,
                      color: Color(0xFF92400E),
                      letterSpacing: 0.5,
                    ),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 10),
          SizedBox(
            height: 168,
            child: ListView.separated(
              padding: const EdgeInsets.symmetric(horizontal: 14),
              scrollDirection: Axis.horizontal,
              itemCount: _crossSellItems.length,
              separatorBuilder: (_, __) => const SizedBox(width: 10),
              itemBuilder: (context, index) {
                final item = _crossSellItems[index];
                final currentQty = cart.items[item.id]?.quantity ?? 0;

                return Container(
                  width: 130,
                  padding: const EdgeInsets.all(8),
                  decoration: BoxDecoration(
                    color: const Color(0xFFFAFAFA),
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(
                      color: currentQty > 0 ? AppColors.primaryMaroon.withOpacity(0.4) : AppColors.borderHairline,
                      width: currentQty > 0 ? 1.2 : 1.0,
                    ),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      // Thumbnail
                      ClipRRect(
                        borderRadius: BorderRadius.circular(8),
                        child: CachedNetworkImage(
                          imageUrl: item.image,
                          width: double.infinity,
                          height: 72,
                          fit: BoxFit.cover,
                          placeholder: (_, __) => Container(color: AppColors.surfaceSubtle),
                          errorWidget: (_, __, ___) => Container(
                            color: AppColors.surfaceSubtle,
                            child: const Icon(Icons.image_not_supported_rounded, size: 20, color: AppColors.textMuted),
                          ),
                        ),
                      ),
                      const SizedBox(height: 6),
                      // Product Name
                      Text(
                        item.name,
                        style: const TextStyle(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w700,
                          color: AppColors.textPrimary,
                        ),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                      // Weight / subtitle
                      Text(
                        item.netWeight.isNotEmpty ? item.netWeight : '1 unit',
                        style: const TextStyle(
                          fontSize: 10,
                          color: AppColors.textSecondary,
                          fontWeight: FontWeight.w500,
                        ),
                        maxLines: 1,
                      ),
                      const Spacer(),
                      // Price & Action Button
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        crossAxisAlignment: CrossAxisAlignment.center,
                        children: [
                          Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Text(
                                CurrencyFormatter.format(item.price),
                                style: const TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w800,
                                  color: AppColors.primaryMaroon,
                                ),
                              ),
                              if (item.originalPrice > item.price)
                                Text(
                                  CurrencyFormatter.format(item.originalPrice),
                                  style: const TextStyle(
                                    fontSize: 9,
                                    color: AppColors.textMuted,
                                    decoration: TextDecoration.lineThrough,
                                  ),
                                ),
                            ],
                          ),
                          if (currentQty == 0)
                            InkWell(
                              onTap: () {
                                cart.addToCart(
                                  item,
                                  weight: item.netWeight.isNotEmpty ? item.netWeight : '1 unit',
                                );
                              },
                              borderRadius: BorderRadius.circular(6),
                              child: Container(
                                padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
                                decoration: BoxDecoration(
                                  color: AppColors.primaryMaroon,
                                  borderRadius: BorderRadius.circular(6),
                                ),
                                child: const Text(
                                  '+ ADD',
                                  style: TextStyle(
                                    fontSize: 10,
                                    fontWeight: FontWeight.w900,
                                    color: Colors.white,
                                    letterSpacing: 0.3,
                                  ),
                                ),
                              ),
                            )
                          else
                            Container(
                              height: 26,
                              decoration: BoxDecoration(
                                color: AppColors.primaryMaroon,
                                borderRadius: BorderRadius.circular(6),
                              ),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  InkWell(
                                    onTap: () => cart.decrement(item.id),
                                    child: const Padding(
                                      padding: EdgeInsets.symmetric(horizontal: 5, vertical: 4),
                                      child: Icon(Icons.remove, size: 12, color: Colors.white),
                                    ),
                                  ),
                                  Text(
                                    '$currentQty',
                                    style: const TextStyle(
                                      fontSize: 11,
                                      fontWeight: FontWeight.w800,
                                      color: Colors.white,
                                    ),
                                  ),
                                  InkWell(
                                    onTap: () => cart.increment(item.id),
                                    child: const Padding(
                                      padding: EdgeInsets.symmetric(horizontal: 5, vertical: 4),
                                      child: Icon(Icons.add, size: 12, color: Colors.white),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                        ],
                      ),
                    ],
                  ),
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}
