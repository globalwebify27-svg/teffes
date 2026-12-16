import 'package:flutter_test/flutter_test.dart';
import 'package:customer_app/models/user_model.dart';
import 'package:customer_app/models/store_model.dart';
import 'package:customer_app/providers/location_provider.dart';

void main() {
  group('Location Safety Models', () {
    test('AddressModel parses lat/lng and precision flags cleanly', () {
      final exactAddr = AddressModel.fromJson({
        '_id': 'addr_123',
        'tag': 'Home',
        'line1': 'Prabhat Tara School, Sector 4, Dhurwa',
        'city': 'Ranchi',
        'pincode': '834004',
        'lat': 23.3115875,
        'lng': 85.2771719,
        'locationPrecision': 'exact',
        'isApproximate': false,
      });

      expect(exactAddr.id, 'addr_123');
      expect(exactAddr.latitude, 23.3115875);
      expect(exactAddr.longitude, 85.2771719);
      expect(exactAddr.locationPrecision, 'exact');
      expect(exactAddr.isApproximate, false);

      final approxAddr = AddressModel.fromJson({
        'id': 'addr_456',
        'line1': '834004',
        'pincode': '834004',
        'latitude': 23.2991,
        'longitude': 85.2619,
        'locationPrecision': 'pincode_cache',
      });

      expect(approxAddr.isApproximate, true);
      expect(approxAddr.locationPrecision, 'pincode_cache');
    });

    test('StoreModel fails closed when confirmation is required or eligibility unverified', () {
      final unverifiedStore = StoreModel.fromJson({
        'storeId': 'S001',
        'name': "TeFFe's Kishore Ganj",
        'requiresLocationConfirmation': true,
        'locationPrecision': 'pincode_cache',
        'isApproximateLocation': true,
        'locationStatus': 'approximate',
      });

      expect(unverifiedStore.requiresLocationConfirmation, true);
      expect(unverifiedStore.isApproximateLocation, true);
      expect(unverifiedStore.isWithinRadius, false);
      expect(unverifiedStore.isDeliverable, false);

      final verifiedStore = StoreModel.fromJson({
        'storeId': 'S001',
        'name': "TeFFe's Kishore Ganj",
        'distanceKm': 4.9,
        'deliveryRadiusKm': 10,
        'isWithinRadius': true,
        'isDeliverable': true,
        'requiresLocationConfirmation': false,
        'locationPrecision': 'exact',
        'isApproximateLocation': false,
        'locationStatus': 'verified',
      });

      expect(verifiedStore.isWithinRadius, true);
      expect(verifiedStore.isDeliverable, true);
      expect(verifiedStore.requiresLocationConfirmation, false);
    });

    test('LocationProvider offline pincode fallback marks 834004 as Dhurwa and approximate', () async {
      TestWidgetsFlutterBinding.ensureInitialized();
      final locProvider = LocationProvider();
      // With invalid/unreachable local HTTP in Flutter test binding, geocodeAddress uses offline cache fallback
      final geo = await locProvider.geocodeAddress(pincode: '834004');
      expect(geo, isNotNull);
      expect(geo!['precision'], 'pincode_cache');
      expect(geo['isApproximate'], true);
      expect((geo['latitude'] as double) < 23.35, true);
      expect((geo['longitude'] as double) < 85.30, true);
    });

    test('AddressModel.fullAddress avoids duplicate city/line2 and preserves clean GPS format', () {
      final legacyDup = AddressModel(
        id: 'gps-1',
        tag: 'Doranda',
        line1: '113, Namkum',
        line2: 'Ranchi',
        city: 'Ranchi',
        pincode: '834010',
      );
      expect(legacyDup.fullAddress, '113, Namkum, Ranchi, 834010');

      final cleanGoogle = AddressModel(
        id: 'gps-2',
        tag: 'Doranda',
        line1: "Forest Officers' Colony, Doranda",
        line2: null,
        city: 'Ranchi',
        pincode: '834002',
      );
      expect(cleanGoogle.fullAddress, "Forest Officers' Colony, Doranda, Ranchi, 834002");

      final line1HasCity = AddressModel(
        id: 'gps-3',
        tag: 'Ranchi',
        line1: '113, Ranchi',
        line2: null,
        city: 'Ranchi',
        pincode: '834010',
      );
      expect(line1HasCity.fullAddress, '113, Ranchi, 834010');

      final directGoogleFormatted = AddressModel(
        id: 'gps-4',
        tag: 'Doranda',
        line1: "Forest Officers' Colony, Doranda",
        city: 'Ranchi',
        pincode: '834002',
        formattedAddress: "Forest Officers' Colony, Doranda, Ranchi, Jharkhand 834002, India",
      );
      expect(
        directGoogleFormatted.fullAddress,
        "Forest Officers' Colony, Doranda, Ranchi, Jharkhand 834002, India",
      );
    });
  });
}
