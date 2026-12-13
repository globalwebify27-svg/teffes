import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:rider_app/models/rider_order_model.dart';
import 'package:rider_app/providers/rider_auth_provider.dart';
import 'package:rider_app/providers/rider_location_provider.dart';
import 'package:rider_app/providers/rider_orders_provider.dart';
import 'package:rider_app/screens/auth/login_screen.dart';
import 'package:rider_app/screens/orders/delivery_navigation_screen.dart';
import 'package:rider_app/screens/orders/doorstep_delivery_screen.dart';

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
}
