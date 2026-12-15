class OrderRiderModel {
  final String? name;
  final String? phone;
  final String? vehicle;
  final String? rating;
  final String? eta;
  final double? lat;
  final double? lng;
  final String? lastLocationUpdatedAt;

  OrderRiderModel({
    this.name,
    this.phone,
    this.vehicle,
    this.rating,
    this.eta,
    this.lat,
    this.lng,
    this.lastLocationUpdatedAt,
  });

  factory OrderRiderModel.fromJson(Map<String, dynamic> json) {
    return OrderRiderModel(
      name: json['name'],
      phone: json['phone'],
      vehicle: json['vehicle'] ?? json['vehicleNumber'],
      rating: json['rating'] ?? '4.9',
      eta: json['eta']?.toString(),
      lat: (json['lat'] as num?)?.toDouble(),
      lng: (json['lng'] as num?)?.toDouble(),
      lastLocationUpdatedAt: json['lastLocationUpdatedAt']?.toString(),
    );
  }
}

class OrderModel {
  final String id;
  final String orderId;
  final String status;
  final double amount;
  final String placedAt;
  final List<dynamic> items;
  final OrderRiderModel? rider;
  final OrderRiderModel? returnRider;
  final String? returnStatus;
  final String? returnReason;
  final String? returnOtp;
  final String? deliveredAt;
  final String? deliveryAddress;
  final double? deliveryLat;
  final double? deliveryLng;
  final double? storeLat;
  final double? storeLng;
  final String? paymentMethod;
  final String? paymentStatus;
  final String? storeName;
  final String? storeAddress;
  final String fulfillmentType;
  final bool pickupMode;
  final String? deliveryOtp;
  final String? deliverySlot;
  final String? targetDeliveryTime;
  final int? prepTimeMinutes;
  final int? remainingTransitMinutes;
  final String? etaStage;
  final String? customerPhone;
  final String? customerUserId;
  final String? receiverPhone;
  final String? alternatePhone;
  final String? receiverName;
  final String? alternateName;
  final String? cancellationReason;
  final String? createdByType;
  final String? orderSource;
  final String? scheduledDeliveryDate;
  final double? discountAmount;
  final double? manualDiscount;
  final bool isModified;
  final String? modificationReason;
  final double? additionalAmountDue;
  final String? routePolyline;

  bool get isStoreDirect =>
      createdByType == 'self_store_admin' || orderSource == 'store_direct';

  bool get isActive {
    final s = status.toLowerCase();
    return s != 'delivered' && s != 'cancelled' && s != 'returned';
  }

  bool get isPickup =>
      pickupMode ||
      fulfillmentType == 'pickup' ||
      (deliveryAddress?.toLowerCase().contains('pickup') ?? false);

  OrderModel({
    required this.id,
    required this.orderId,
    required this.status,
    required this.amount,
    required this.placedAt,
    this.items = const [],
    this.rider,
    this.returnRider,
    this.returnStatus,
    this.returnReason,
    this.returnOtp,
    this.deliveredAt,
    this.deliveryAddress,
    this.deliveryLat,
    this.deliveryLng,
    this.storeLat,
    this.storeLng,
    this.paymentMethod,
    this.paymentStatus,
    this.storeName = 'Central Store',
    this.storeAddress,
    this.fulfillmentType = 'delivery',
    this.pickupMode = false,
    this.deliveryOtp,
    this.deliverySlot,
    this.targetDeliveryTime,
    this.prepTimeMinutes,
    this.remainingTransitMinutes,
    this.etaStage,
    this.customerPhone,
    this.customerUserId,
    this.receiverPhone,
    this.alternatePhone,
    this.receiverName,
    this.alternateName,
    this.cancellationReason,
    this.createdByType,
    this.orderSource,
    this.scheduledDeliveryDate,
    this.discountAmount,
    this.manualDiscount,
    this.isModified = false,
    this.modificationReason,
    this.additionalAmountDue,
    this.routePolyline,
  });

  factory OrderModel.fromJson(Map<String, dynamic> json) {
    final bool isPickup = json['pickupMode'] == true ||
        json['fulfillmentType'] == 'pickup' ||
        (json['deliverySlot']?.toString().toLowerCase().contains('pickup') ?? false) ||
        (json['deliveryAddress']?.toString().toLowerCase().contains('pickup') ?? false);

    double? dLat;
    double? dLng;
    if (json['deliveryAddress'] is Map) {
      dLat = (json['deliveryAddress']['latitude'] ?? json['deliveryAddress']['lat'])?.toDouble();
      dLng = (json['deliveryAddress']['longitude'] ?? json['deliveryAddress']['lng'])?.toDouble();
    } else if (json['customer'] is Map) {
      dLat = (json['customer']['lat'] ?? json['customer']['latitude'])?.toDouble();
      dLng = (json['customer']['lng'] ?? json['customer']['longitude'])?.toDouble();
    }

    double? sLat;
    double? sLng;
    if (json['store'] is Map) {
      sLat = (json['store']['latitude'] ?? json['store']['lat'])?.toDouble();
      sLng = (json['store']['longitude'] ?? json['store']['lng'])?.toDouble();
    } else if (json['storeLocation'] is Map) {
      sLat = (json['storeLocation']['lat'] ?? json['storeLocation']['latitude'])?.toDouble();
      sLng = (json['storeLocation']['lng'] ?? json['storeLocation']['longitude'])?.toDouble();
    }

    return OrderModel(
      id: json['_id'] ?? json['id'] ?? '',
      orderId: json['orderId'] ?? json['id'] ?? '',
      status: json['status'] ?? 'Pending',
      amount: (json['totalAmount'] as num?)?.toDouble() ?? (json['amount'] as num?)?.toDouble() ?? 0.0,
      placedAt: json['createdAt'] ?? json['placedAt'] ?? 'Recently',
      items: json['items'] is List ? (json['items'] as List) : const [],
      rider: (json['rider'] is Map<String, dynamic> && (json['rider']['name']?.toString().trim().isNotEmpty == true))
          ? OrderRiderModel.fromJson(json['rider'])
          : null,
      returnRider: json['returnRider'] is Map<String, dynamic> ? OrderRiderModel.fromJson(json['returnRider']) : null,
      returnStatus: json['returnStatus'],
      returnReason: json['returnReason'],
      returnOtp: json['returnOtp']?.toString(),
      deliveredAt: json['deliveredAt']?.toString(),
      deliveryAddress: json['customer']?['address'] ?? json['deliveryAddress']?['line1'] ?? json['shippingAddress'] ?? 'Ranchi',
      deliveryLat: dLat,
      deliveryLng: dLng,
      storeLat: sLat,
      storeLng: sLng,
      paymentMethod: json['paymentMethod'] ?? (isPickup ? 'Pay at Store Counter' : 'COD'),
      paymentStatus: json['paymentStatus'] ?? 'Pending',
      storeName: json['storeName'] ?? 'Central Store',
      storeAddress: json['storeAddress']?.toString() ??
          (json['store'] is Map ? json['store']['address']?.toString() : null),
      fulfillmentType: isPickup ? 'pickup' : (json['fulfillmentType'] ?? 'delivery'),
      pickupMode: isPickup,
      deliveryOtp: json['deliveryOtp']?.toString(),
      deliverySlot: json['deliverySlot']?.toString(),
      targetDeliveryTime: json['targetDeliveryTime']?.toString() ?? json['etaDetails']?['targetClockTime']?.toString(),
      prepTimeMinutes: (json['prepTimeMinutes'] as num?)?.toInt(),
      remainingTransitMinutes: (json['remainingTransitMinutes'] as num?)?.toInt() ?? (json['etaDetails']?['minutesRemaining'] as num?)?.toInt(),
      etaStage: json['etaStage']?.toString() ?? json['etaDetails']?['stage']?.toString(),
      customerPhone: (json['customer'] is Map ? json['customer']['phone']?.toString() : null) ?? json['customerPhone']?.toString() ?? json['phone']?.toString(),
      customerUserId: (json['customer'] is Map ? (json['customer']['userId']?.toString() ?? json['customer']['id']?.toString()) : null) ?? json['userId']?.toString(),
      receiverPhone: json['receiverPhone']?.toString() ?? json['alternatePhone']?.toString() ?? (json['customer'] is Map ? (json['customer']['receiverPhone']?.toString() ?? json['customer']['alternatePhone']?.toString()) : null),
      alternatePhone: json['alternatePhone']?.toString() ?? json['receiverPhone']?.toString() ?? (json['customer'] is Map ? (json['customer']['alternatePhone']?.toString() ?? json['customer']['receiverPhone']?.toString()) : null),
      receiverName: json['receiverName']?.toString() ?? json['alternateName']?.toString() ?? (json['customer'] is Map ? (json['customer']['receiverName']?.toString() ?? json['customer']['alternateName']?.toString()) : null),
      alternateName: json['alternateName']?.toString() ?? json['receiverName']?.toString() ?? (json['customer'] is Map ? (json['customer']['alternateName']?.toString() ?? json['customer']['receiverName']?.toString()) : null),
      cancellationReason: json['cancellationReason']?.toString(),
      createdByType: json['createdByType']?.toString(),
      orderSource: json['orderSource']?.toString(),
      scheduledDeliveryDate: json['scheduledDeliveryDate']?.toString(),
      discountAmount: (json['discountAmount'] as num?)?.toDouble() ?? (json['discount'] as num?)?.toDouble(),
      manualDiscount: (json['manualDiscount'] as num?)?.toDouble(),
      isModified: json['isModified'] == true,
      modificationReason: json['modificationReason']?.toString(),
      additionalAmountDue: (json['additionalAmountDue'] as num?)?.toDouble(),
      routePolyline: json['routePolyline']?.toString() ?? json['polyline']?.toString(),
    );
  }
}
