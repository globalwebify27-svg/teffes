class RiderOrderItemModel {
  final String name;
  final int quantity;
  final double price;
  final String netWeight;
  final String? image;

  String get unit => netWeight;

  RiderOrderItemModel({
    required this.name,
    required this.quantity,
    required this.price,
    required this.netWeight,
    this.image,
  });

  factory RiderOrderItemModel.fromJson(Map<String, dynamic> json) {
    return RiderOrderItemModel(
      name: json['name'] ?? '',
      quantity: (json['quantity'] as num?)?.toInt() ?? 1,
      price: (json['price'] as num?)?.toDouble() ?? 0.0,
      netWeight: json['netWeight'] ?? json['weight'] ?? '500g',
      image: json['image'],
    );
  }
}

class RiderOrderCustomerModel {
  final String name;
  final String phone;
  final String address;
  final double? lat;
  final double? lng;

  RiderOrderCustomerModel({
    required this.name,
    required this.phone,
    required this.address,
    this.lat,
    this.lng,
  });

  factory RiderOrderCustomerModel.fromJson(Map<String, dynamic> json) {
    return RiderOrderCustomerModel(
      name: json['name'] ?? 'Customer',
      phone: json['phone'] ?? '',
      address: json['address'] ?? 'Ranchi',
      lat: (json['lat'] as num?)?.toDouble(),
      lng: (json['lng'] as num?)?.toDouble(),
    );
  }
}

class RiderOrderModel {
  final String id;
  final String orderId;
  final String status;
  final double amount;
  final double riderEarning;
  final RiderOrderCustomerModel customer;
  final List<RiderOrderItemModel> items;
  final String deliverySlot;
  final String paymentMethod;
  final String paymentStatus;
  final String? deliveryOtp;
  final String storeName;
  final String storeAddress;
  final DateTime? createdAt;
  final DateTime? pickedUpAt;
  final DateTime? deliveredAt;
  final double? riderLat;
  final double? riderLng;
  final bool isReturn;
  final String? returnStatus;
  final String? deliveryInstruction;

  String get orderNumber => orderId.isNotEmpty ? orderId : id;
  String get customerName => customer.name;
  String get customerPhone => customer.phone;
  String get customerAddress => customer.address;
  double? get customerLat => customer.lat;
  double? get customerLng => customer.lng;
  double get totalAmount => amount;

  bool get isCOD =>
      paymentMethod.toLowerCase().contains('cash') ||
      paymentMethod.toLowerCase().contains('cod');

  bool get isCod => isCOD;

  bool get isInTransit => status == 'Out for Delivery';
  bool get isReadyForPickup => status == 'Ready';
  bool get isDelivered => status == 'Delivered';

  RiderOrderModel({
    required this.id,
    required this.orderId,
    required this.status,
    required this.amount,
    required this.riderEarning,
    required this.customer,
    required this.items,
    this.deliverySlot = '90 Mins Express Delivery',
    this.paymentMethod = 'Cash on Delivery',
    this.paymentStatus = 'Pending',
    this.deliveryOtp,
    this.storeName = "TeFFe's Store",
    this.storeAddress = 'Harmu Road, Ranchi',
    this.createdAt,
    this.pickedUpAt,
    this.deliveredAt,
    this.riderLat,
    this.riderLng,
    this.isReturn = false,
    this.returnStatus,
    this.deliveryInstruction,
  });

  factory RiderOrderModel.fromJson(Map<String, dynamic> json) {
    var rawItems = json['items'];
    List<RiderOrderItemModel> parsedItems = [];
    if (rawItems is List) {
      parsedItems = rawItems
          .map((i) => RiderOrderItemModel.fromJson(i as Map<String, dynamic>))
          .toList();
    }

    Map<String, dynamic> custMap = {};
    if (json['customer'] is Map<String, dynamic>) {
      custMap = Map<String, dynamic>.from(json['customer'] as Map<String, dynamic>);
    } else if (json['customer'] is Map) {
      custMap = Map<String, dynamic>.from(json['customer'] as Map);
    }

    final Map<String, dynamic>? deliveryAddr = json['deliveryAddress'] is Map
        ? Map<String, dynamic>.from(json['deliveryAddress'] as Map)
        : null;
    final Map<String, dynamic>? shippingAddr = json['shippingAddress'] is Map
        ? Map<String, dynamic>.from(json['shippingAddress'] as Map)
        : null;

    double? parseCoord(dynamic v) {
      if (v is num) {
        final d = v.toDouble();
        return d == 0.0 ? null : d;
      }
      if (v is String && v.trim().isNotEmpty) {
        final d = double.tryParse(v.trim());
        return (d == null || d == 0.0) ? null : d;
      }
      return null;
    }

    final resolvedLat = parseCoord(custMap['lat']) ??
        parseCoord(deliveryAddr?['lat']) ??
        parseCoord(shippingAddr?['lat']) ??
        parseCoord(json['customerLat']);
    final resolvedLng = parseCoord(custMap['lng']) ??
        parseCoord(deliveryAddr?['lng']) ??
        parseCoord(shippingAddr?['lng']) ??
        parseCoord(json['customerLng']);

    if (resolvedLat != null && resolvedLng != null) {
      custMap['lat'] = resolvedLat;
      custMap['lng'] = resolvedLng;
    }

    final rawCustAddr = custMap['address']?.toString().trim() ?? '';
    if (rawCustAddr.isEmpty) {
      custMap['address'] = deliveryAddr?['formattedAddress']?.toString() ??
          deliveryAddr?['address']?.toString() ??
          shippingAddr?['formattedAddress']?.toString() ??
          (json['shippingAddress'] is String ? json['shippingAddress'].toString() : null) ??
          'Ranchi';
    }
    custMap['name'] ??= 'Customer';
    custMap['phone'] ??= json['receiverPhone'] ?? '';

    final bool isReturnOrder = json['isReturn'] == true ||
        json['orderType'] == 'return' ||
        json['type'] == 'return' ||
        (json['returnStatus'] != null &&
            json['returnStatus'].toString().isNotEmpty &&
            json['returnStatus'] != 'Not Requested') ||
        (json['orderId'] != null &&
            json['orderId'].toString().toUpperCase().startsWith('RET-')) ||
        (json['id'] != null &&
            json['id'].toString().toUpperCase().startsWith('RET-'));

    final String? rawInst = json['deliveryInstruction']?.toString() ??
        json['instruction']?.toString() ??
        custMap['deliveryInstruction']?.toString() ??
        json['deliveryInstructions']?.toString() ??
        json['deliveryNote']?.toString();
    final String? deliveryInst = (rawInst != null && rawInst.trim().isNotEmpty && rawInst.trim().toLowerCase() != 'null')
        ? rawInst.trim()
        : null;

    return RiderOrderModel(
      id: json['_id'] ?? json['id'] ?? '',
      orderId: json['orderId'] ?? json['id'] ?? '',
      deliveryInstruction: deliveryInst,
      status: json['status'] ?? 'Pending',
      amount: (json['amount'] as num?)?.toDouble() ?? (json['totalAmount'] as num?)?.toDouble() ?? 0.0,
      riderEarning: (json['riderEarning'] as num?)?.toDouble() ?? 65.0,
      customer: RiderOrderCustomerModel.fromJson(custMap),
      items: parsedItems,
      deliverySlot: json['deliverySlot'] ?? '90 Mins Express Delivery',
      paymentMethod: json['paymentMethod'] ?? 'Cash on Delivery',
      paymentStatus: json['paymentStatus'] ?? 'Pending',
      deliveryOtp: json['deliveryOtp']?.toString(),
      storeName: json['storeName'] ?? "TeFFe's Store",
      storeAddress: json['storeAddress'] ?? 'Harmu Road, Ranchi',
      createdAt: json['createdAt'] != null ? DateTime.tryParse(json['createdAt']) : null,
      pickedUpAt: json['pickedUpAt'] != null ? DateTime.tryParse(json['pickedUpAt']) : null,
      deliveredAt: json['deliveredAt'] != null ? DateTime.tryParse(json['deliveredAt']) : null,
      riderLat: (json['rider']?['lat'] as num?)?.toDouble(),
      riderLng: (json['rider']?['lng'] as num?)?.toDouble(),
      isReturn: isReturnOrder,
      returnStatus: json['returnStatus']?.toString(),
    );
  }
}

typedef RiderOrder = RiderOrderModel;
typedef RiderOrderItem = RiderOrderItemModel;
