class AddressModel {
  final String id;
  final String tag;
  final String line1;
  final String? line2;
  final String city;
  final String pincode;
  final String? landmark;
  final String? formattedAddress;
  final double? latitude;
  final double? longitude;
  final String? locationPrecision;
  final bool isApproximate;
  final bool isDefault;

  AddressModel({
    required this.id,
    required this.tag,
    required this.line1,
    this.line2,
    this.city = 'Ranchi',
    this.pincode = '834001',
    this.landmark,
    this.formattedAddress,
    this.latitude,
    this.longitude,
    this.locationPrecision,
    this.isApproximate = false,
    this.isDefault = false,
  });

  String get fullAddress {
    final directFormatted = formattedAddress?.trim();
    if (directFormatted != null && directFormatted.isNotEmpty) {
      return directFormatted;
    }

    final parts = <String>[];
    final seen = <String>{};
    void addUnique(String? raw) {
      final clean = (raw ?? '').trim();
      if (clean.isEmpty) return;
      final norm = clean.toLowerCase();
      if (seen.add(norm)) parts.add(clean);
    }

    addUnique(line1);
    addUnique(line2);
    if (landmark != null && landmark!.trim().isNotEmpty) {
      final cleanLm = landmark!.trim();
      if (seen.add(cleanLm.toLowerCase())) {
        parts.add('($cleanLm)');
      }
    }

    final cleanCity = city.trim();
    if (cleanCity.isNotEmpty) {
      final alreadyCovered = parts.any(
        (p) => p.toLowerCase() == cleanCity.toLowerCase() || p.toLowerCase().endsWith(', ${cleanCity.toLowerCase()}'),
      );
      if (!alreadyCovered && seen.add(cleanCity.toLowerCase())) {
        parts.add(cleanCity);
      }
    }

    final cleanPin = pincode.trim();
    if (cleanPin.isNotEmpty && !parts.any((p) => p.contains(cleanPin))) {
      parts.add(cleanPin);
    }
    return parts.join(', ');
  }

  factory AddressModel.fromJson(Map<String, dynamic> json) {
    final resolvedLine1 = (json['line1'] ?? json['street'] ?? json['address'] ?? '').toString().trim();
    final resolvedLine2Raw = (json['line2'] ?? json['landmark'])?.toString().trim();
    final resolvedTag = (json['tag'] ?? 'Home').toString().trim();
    return AddressModel(
      id: (json['_id'] ?? json['id'] ?? '').toString(),
      tag: resolvedTag.isNotEmpty ? resolvedTag : 'Home',
      line1: resolvedLine1,
      line2: (resolvedLine2Raw != null && resolvedLine2Raw.isNotEmpty) ? resolvedLine2Raw : null,
      city: (json['city'] ?? 'Ranchi').toString().trim(),
      pincode: (json['pincode'] ?? '834001').toString().trim(),
      landmark: json['landmark']?.toString(),
      latitude: (json['latitude'] as num?)?.toDouble() ?? (json['lat'] as num?)?.toDouble(),
      longitude: (json['longitude'] as num?)?.toDouble() ?? (json['lng'] as num?)?.toDouble(),
      locationPrecision: json['locationPrecision']?.toString(),
      isApproximate: json['isApproximate'] == true ||
          json['locationPrecision'] == 'approximate' ||
          json['locationPrecision'] == 'pincode_cache',
      isDefault: json['isDefault'] ?? false,
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'tag': tag,
      'line1': line1,
      'line2': line2,
      'city': city,
      'pincode': pincode,
      'landmark': landmark,
      'latitude': latitude,
      'longitude': longitude,
      'locationPrecision': locationPrecision,
      'isApproximate': isApproximate,
      'isDefault': isDefault,
    };
  }
}

class UserModel {
  final String id;
  final String name;
  final String phone;
  final String? email;
  final String role;
  final double walletBalance;
  final String loyaltyTier;
  final double totalSpent;
  final List<AddressModel> addresses;

  UserModel({
    required this.id,
    required this.name,
    required this.phone,
    this.email,
    this.role = 'customer',
    this.walletBalance = 0.0,
    this.loyaltyTier = 'Bronze',
    this.totalSpent = 0.0,
    this.addresses = const [],
  });

  factory UserModel.fromJson(Map<String, dynamic> json) {
    var rawAddrs = json['addresses'];
    List<AddressModel> parsedAddrs = [];
    if (rawAddrs is List) {
      parsedAddrs = rawAddrs.map((a) => AddressModel.fromJson(a as Map<String, dynamic>)).toList();
    }

    return UserModel(
      id: json['_id'] ?? json['id'] ?? '',
      name: json['name'] ?? '',
      phone: json['phone'] ?? '',
      email: json['email'],
      role: json['role'] ?? 'customer',
      walletBalance: (json['walletBalance'] as num?)?.toDouble() ?? 0.0,
      loyaltyTier: json['loyaltyTier'] ?? 'Bronze',
      totalSpent: (json['totalSpent'] as num?)?.toDouble() ?? 0.0,
      addresses: parsedAddrs,
    );
  }

  UserModel copyWith({
    String? id,
    String? name,
    String? phone,
    String? email,
    String? role,
    double? walletBalance,
    String? loyaltyTier,
    double? totalSpent,
    List<AddressModel>? addresses,
  }) {
    return UserModel(
      id: id ?? this.id,
      name: name ?? this.name,
      phone: phone ?? this.phone,
      email: email ?? this.email,
      role: role ?? this.role,
      walletBalance: walletBalance ?? this.walletBalance,
      loyaltyTier: loyaltyTier ?? this.loyaltyTier,
      totalSpent: totalSpent ?? this.totalSpent,
      addresses: addresses ?? this.addresses,
    );
  }

  /// Calculates profile completion percentage (0 - 100%)
  int get profileCompletionPercentage {
    int score = 0;
    final cleanName = name.trim().toLowerCase();
    if (cleanName.isNotEmpty && cleanName != 'customer' && cleanName != 'guest') {
      score += 25;
    }
    if (phone.trim().isNotEmpty) {
      score += 25;
    }
    if (email != null && email!.trim().isNotEmpty) {
      score += 25;
    }
    if (addresses.isNotEmpty) {
      score += 25;
    }
    return score;
  }

  /// Returns hint text for next missing profile field
  String get profileMissingFieldHint {
    final cleanName = name.trim().toLowerCase();
    if (cleanName.isEmpty || cleanName == 'customer' || cleanName == 'guest') {
      return 'Add your full name';
    }
    if (email == null || email!.trim().isEmpty) {
      return 'Add your email address';
    }
    if (addresses.isEmpty) {
      return 'Add a delivery address';
    }
    return 'Profile is 100% complete';
  }
}
