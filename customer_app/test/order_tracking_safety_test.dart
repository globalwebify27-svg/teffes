import 'package:customer_app/models/order_model.dart';
import 'package:customer_app/screens/orders/order_tracking_screen.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('OrderTrackingScreen real GPS & non-regression guards', () {
    test('never fabricates a 45% midpoint marker when rider GPS is missing or zero', () {
      expect(
        OrderTrackingScreen.resolveActualRiderPosition(
          liveLat: null,
          liveLng: null,
          orderRiderLat: null,
          orderRiderLng: null,
        ),
        isNull,
      );

      expect(
        OrderTrackingScreen.resolveActualRiderPosition(
          liveLat: 0.0,
          liveLng: 0.0,
          orderRiderLat: 0.0,
          orderRiderLng: 0.0,
        ),
        isNull,
      );

      final actual = OrderTrackingScreen.resolveActualRiderPosition(
        liveLat: null,
        liveLng: null,
        orderRiderLat: 23.3745,
        orderRiderLng: 85.3082,
      );
      expect(actual, isNotNull);
      expect(actual!.latitude, 23.3745);
      expect(actual.longitude, 85.3082);
    });

    test('preserves detailed /orders/:id response over trimmed /orders/my-orders fallback', () {
      final detailed = OrderModel.fromJson({
        '_id': 'doc_1',
        'orderId': 'TEF-7001',
        'status': 'Out for Delivery',
        'amount': 450,
        'routePolyline': 'encoded_road_polyline',
        'rider': {
          'name': 'Bholu',
          'lat': 23.3788,
          'lng': 85.3035,
          'lastLocationUpdatedAt': '2026-12-15T10:30:00Z',
        },
        'items': [],
      });

      final staleListEntry = OrderModel.fromJson({
        '_id': 'doc_1',
        'orderId': 'TEF-7001',
        'status': 'Out for Delivery',
        'amount': 450,
        'routePolyline': null,
        'rider': {
          'name': 'Bholu',
          'lat': 23.3711,
          'lng': 85.3125,
        },
        'items': [],
      });

      final chosen = OrderTrackingScreen.selectPreferredOrder(
        detailedOrder: detailed,
        listFallbackOrder: staleListEntry,
      );
      expect(chosen, isNotNull);
      expect(chosen!.routePolyline, 'encoded_road_polyline');
      expect(chosen.rider?.lat, 23.3788);
      expect(chosen.rider?.lastLocationUpdatedAt, '2026-12-15T10:30:00Z');
    });
  });
}
