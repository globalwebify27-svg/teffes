import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:rider_app/core/services/rider_foreground_location_service.dart';
import 'package:rider_app/models/rider_order_model.dart';
import 'package:rider_app/providers/rider_auth_provider.dart';
import 'package:rider_app/providers/rider_location_provider.dart';
import 'package:rider_app/providers/rider_orders_provider.dart';
import 'package:rider_app/screens/auth/login_screen.dart';
import 'package:rider_app/screens/orders/delivery_navigation_screen.dart';
import 'package:rider_app/screens/orders/doorstep_delivery_screen.dart';
import 'package:rider_app/screens/orders/rider_order_details_screen.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('RiderOrderModel customer coordinate & address resolution', () {
    test('reads coordinates from deliveryAddress when customer.lat/lng missing', () {
      final order = RiderOrderModel.fromJson({
        '_id': 'ORD-1',
        'orderId': 'TEF-1001',
        'status': 'Out for Delivery',
        'amount': 320,
        'customer': {'name': 'Sheetal', 'phone': '9000000001'},
        'deliveryAddress': {
          'formattedAddress': 'Ratu Road, Ranchi',
          'lat': 23.3795,
          'lng': 85.3025,
        },
        'items': [],
      });

      expect(order.customerLat, 23.3795);
      expect(order.customerLng, 85.3025);
      expect(order.customerAddress, 'Ratu Road, Ranchi');
    });

    test('parses string coordinates and ignores 0.0 placeholders', () {
      final zeroOrder = RiderOrderModel.fromJson({
        '_id': 'ORD-2',
        'orderId': 'TEF-1002',
        'status': 'Out for Delivery',
        'amount': 200,
        'customer': {'name': 'Test', 'phone': '', 'address': 'Harmu', 'lat': 0, 'lng': 0},
        'shippingAddress': {'lat': '23.3612', 'lng': '85.3198'},
        'items': [],
      });

      expect(zeroOrder.customerLat, 23.3612);
      expect(zeroOrder.customerLng, 85.3198);
    });
  });

  group('DeliveryNavigationScreen live route metrics', () {
    test('computes real km/m distance and ETA instead of hardcoded values', () {
      final farMetrics = DeliveryNavigationScreen.computeRouteMetrics(
        hasFix: true,
        riderLat: 23.3710,
        riderLng: 85.3125,
        speedKmh: 0.0,
        customerLat: 23.4210,
        customerLng: 85.3125,
      );
      expect(farMetrics.distanceLabel, contains('km remaining'));
      expect(farMetrics.distanceLabel, isNot('1.4 km remaining'));
      expect(farMetrics.etaLabel, startsWith('ETA: ~'));
      expect(farMetrics.etaLabel, isNot('ETA: ~8 mins'));

      final nearMetrics = DeliveryNavigationScreen.computeRouteMetrics(
        hasFix: true,
        riderLat: 23.3710,
        riderLng: 85.3125,
        speedKmh: 25.0,
        customerLat: 23.3740,
        customerLng: 85.3125,
      );
      expect(nearMetrics.distanceLabel, contains('m remaining'));

      final pendingMetrics = DeliveryNavigationScreen.computeRouteMetrics(
        hasFix: false,
        riderLat: 0.0,
        riderLng: 0.0,
        speedKmh: 0.0,
        customerLat: 23.3740,
        customerLng: 85.3125,
      );
      expect(pendingMetrics.distanceLabel, 'GPS route active');
      expect(pendingMetrics.etaLabel, 'ETA: Live');
    });
  });

  testWidgets('LoginScreen starts with empty email and password (no prefilled demo credentials)',
      (WidgetTester tester) async {
    await tester.pumpWidget(
      MultiProvider(
        providers: [
          ChangeNotifierProvider(create: (_) => RiderAuthProvider()),
          ChangeNotifierProvider(create: (_) => RiderLocationProvider()),
        ],
        child: const MaterialApp(home: LoginScreen()),
      ),
    );

    final fields = tester.widgetList<TextField>(find.byType(TextField)).toList();
    expect(fields.length, 2);
    expect(fields[0].controller?.text ?? '', isEmpty);
    expect(fields[1].controller?.text ?? '', isEmpty);
    expect(find.text('rider@teffes.com'), findsNothing);
    expect(find.text('Rider@12345'), findsNothing);
  });

  testWidgets('DoorstepDeliveryScreen enters 4-digit OTP without focus leak or crash',
      (WidgetTester tester) async {
    final sampleOrder = RiderOrderModel.fromJson({
      '_id': 'ORD-OTP-1',
      'orderId': 'TEF-OTP-1',
      'status': 'Out for Delivery',
      'amount': 250,
      'paymentMethod': 'Cash on Delivery',
      'customer': {'name': 'Sheetal', 'phone': '9000000001', 'address': 'Ratu Road'},
      'items': [],
    });

    await tester.pumpWidget(
      ChangeNotifierProvider(
        create: (_) => RiderOrdersProvider(),
        child: MaterialApp(home: DoorstepDeliveryScreen(order: sampleOrder)),
      ),
    );

    final fields = find.byType(TextField);
    expect(fields, findsNWidgets(5)); // 4 OTP boxes + 1 COD cash input
    await tester.enterText(fields.at(0), '4');
    await tester.enterText(fields.at(1), '8');
    await tester.enterText(fields.at(2), '2');
    await tester.enterText(fields.at(3), '1');
    await tester.pump();
    expect(find.text('4'), findsOneWidget);
    expect(find.text('8'), findsOneWidget);
    expect(find.text('2'), findsOneWidget);
    expect(find.text('1'), findsOneWidget);
  });

  group('RiderGpsQueueHelper freshness & bounded offline FIFO queue', () {
    test('rejects stale getLastKnownPosition timestamps older than 45s', () {
      final now = DateTime.utc(2026, 12, 15, 12, 0, 0);
      final stale = now.subtract(const Duration(seconds: 46));
      final fresh = now.subtract(const Duration(seconds: 15));

      expect(RiderGpsQueueHelper.isTimestampFresh(stale, now: now), isFalse);
      expect(RiderGpsQueueHelper.isTimestampFresh(fresh, now: now), isTrue);
    });

    test('caps offline queue at maxItems in chronological FIFO order', () async {
      SharedPreferences.setMockInitialValues({});
      final prefs = await SharedPreferences.getInstance();

      for (int i = 1; i <= 55; i++) {
        await RiderGpsQueueHelper.enqueue(prefs, {
          'lat': 23.37 + i * 0.0001,
          'lng': 85.31,
          'orderId': 'TEF-100',
          'recordedAt': '2026-12-15T12:00:${i.toString().padLeft(2, '0')}Z',
        });
      }

      final loaded = await RiderGpsQueueHelper.load(prefs);
      expect(loaded.length, 50);
      expect(loaded.first['recordedAt'], '2026-12-15T12:00:06Z');
      expect(loaded.last['recordedAt'], '2026-12-15T12:00:55Z');

      await RiderGpsQueueHelper.save(prefs, loaded.sublist(10));
      final afterPartialFlush = await RiderGpsQueueHelper.load(prefs);
      expect(afterPartialFlush.length, 40);
      expect(afterPartialFlush.first['recordedAt'], '2026-12-15T12:00:16Z');
    });

    test('purgeOrder removes only rejected/closed order points and clears matching active broadcast ID', () async {
      SharedPreferences.setMockInitialValues({
        'active_broadcast_order_id': 'TEF-REJECTED',
      });
      final prefs = await SharedPreferences.getInstance();

      await RiderGpsQueueHelper.enqueue(prefs, {
        'lat': 23.3711,
        'lng': 85.3125,
        'orderId': 'TEF-REJECTED',
        'recordedAt': '2026-12-15T12:01:00Z',
      });
      await RiderGpsQueueHelper.enqueue(prefs, {
        'lat': 23.3755,
        'lng': 85.3166,
        'orderId': 'TEF-NEXT',
        'recordedAt': '2026-12-15T12:01:10Z',
      });

      await RiderGpsQueueHelper.purgeOrder(prefs, 'TEF-REJECTED');

      expect(prefs.getString('active_broadcast_order_id'), isNull);
      final remaining = await RiderGpsQueueHelper.load(prefs);
      expect(remaining.length, 1);
      expect(remaining.first['orderId'], 'TEF-NEXT');
    });
  });

  group('RiderOrderDetailsScreen & RiderOrderModel dynamic payout/address/payment', () {
    test('respects 0 earning, avoids hardcoded Harmu Road & Razorpay labels, and normalizes Out for Delivery status', () {
      final zeroPayOnlineOrder = RiderOrderModel.fromJson({
        '_id': 'ORD-ZERO-1',
        'orderId': 'TEF-180001541',
        'status': 'Out for Delivery',
        'amount': 565,
        'riderEarning': 0,
        'paymentMethod': 'Online Payment (PayU)',
        'storeName': "TeFFe's — Kishore Ganj",
        'customer': {'name': 'Deepa Kumari', 'phone': '9631596897', 'address': 'Ratu Road'},
        'items': [],
      });

      expect(zeroPayOnlineOrder.riderEarning, 0.0);
      expect(zeroPayOnlineOrder.storeAddress, isEmpty);
      expect(RiderOrderDetailsScreen.normalizeStatusKey(zeroPayOnlineOrder.status), 'OUT FOR DELIVERY');
      expect(RiderOrderDetailsScreen.formatPaymentLabel(zeroPayOnlineOrder), 'Online Payment (PayU)');
      expect(RiderOrderDetailsScreen.formatPaymentLabel(zeroPayOnlineOrder), isNot(contains('Razorpay')));

      final missingEarningOrder = RiderOrderModel.fromJson({
        '_id': 'ORD-MISS-1',
        'orderId': 'TEF-MISS-1',
        'status': 'Ready',
        'amount': 200,
        'customer': {'name': 'Test', 'phone': ''},
        'items': [],
      });
      expect(missingEarningOrder.riderEarning, 0.0);
    });
  });
}
