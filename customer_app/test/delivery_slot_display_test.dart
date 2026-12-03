import 'package:flutter_test/flutter_test.dart';
import 'package:customer_app/core/utils/delivery_slot_display.dart';
import 'package:customer_app/models/order_model.dart';

DateTime istDate(int year, int month, int day, int hour24, [int minute = 0]) {
  return DateTime.utc(year, month, day, hour24, minute)
      .subtract(const Duration(hours: 5, minutes: 30));
}

void main() {
  group('Flutter DeliverySlotDisplay Multi-Day Holiday & Rollover', () {
    test('Single-day holiday (03 Dec) prebooking and rollover', () {
      final singleHoliday = {
        '2026-12-03': {'date': '2026-12-03', 'mode': 'closed'},
      };

      final nightBefore = DeliverySlotDisplay.resolveHolidayContext(
        isSpecialClosedToday: false,
        isSpecialCutoffPassed: false,
        isNightAfter8PM: true,
        isEarlyMorningBefore8AM: false,
        specialSchedules: singleHoliday,
        referenceDate: istDate(2026, 12, 2, 20, 24),
      );
      expect(nightBefore.nextOpenDateIST, '2026-12-04');
      expect(nightBefore.bannerHeadline, contains('03 Dec'));
      expect(nightBefore.bannerDescription, contains('04 Dec'));
      expect(nightBefore.scheduledDeliverySlot, 'Morning Delivery: 04 Dec by 09:00 AM');

      final onHoliday = DeliverySlotDisplay.resolveHolidayContext(
        isSpecialClosedToday: true,
        isSpecialCutoffPassed: false,
        isNightAfter8PM: false,
        isEarlyMorningBefore8AM: false,
        specialSchedules: singleHoliday,
        todaySpecial: singleHoliday['2026-12-03'],
        referenceDate: istDate(2026, 12, 3, 11, 0),
      );
      expect(onHoliday.nextOpenDateIST, '2026-12-04');
      expect(onHoliday.scheduledDeliverySlot, 'Next-Day Delivery: Tomorrow by 09:00 AM');
      expect(onHoliday.bannerDescription, contains('tomorrow (04 Dec) at 9:00 AM'));
    });

    test('4-day holiday (03-06 Dec -> 07 Dec 9 AM) across cart & order list/tracking', () {
      final multiHoliday = {
        '2026-12-03': {'date': '2026-12-03', 'mode': 'closed'},
        '2026-12-04': {'date': '2026-12-04', 'mode': 'closed'},
        '2026-12-05': {'date': '2026-12-05', 'mode': 'closed'},
        '2026-12-06': {'date': '2026-12-06', 'mode': 'closed'},
      };

      final day2Ctx = DeliverySlotDisplay.resolveHolidayContext(
        isSpecialClosedToday: true,
        isSpecialCutoffPassed: false,
        isNightAfter8PM: false,
        isEarlyMorningBefore8AM: false,
        specialSchedules: multiHoliday,
        todaySpecial: multiHoliday['2026-12-04'],
        referenceDate: istDate(2026, 12, 4, 14, 0),
      );
      expect(day2Ctx.isMultiDayHoliday, true);
      expect(day2Ctx.nextOpenDateIST, '2026-12-07');
      expect(day2Ctx.bannerDescription, contains('03 Dec to 06 Dec'));
      expect(day2Ctx.bannerDescription, contains('07 Dec at 9:00 AM'));
      expect(day2Ctx.scheduledDeliverySlot, 'Morning Delivery: 07 Dec by 09:00 AM');

      final order = OrderModel(
        id: 'TEF-1',
        orderId: 'TEF-1',
        status: 'Pending',
        amount: 500,
        placedAt: istDate(2026, 12, 3, 11, 0).toIso8601String(),
        deliverySlot: 'Morning Delivery: 07 Dec by 09:00 AM',
        scheduledDeliveryDate: '2026-12-07',
      );

      expect(
        DeliverySlotDisplay.formatOrderDeliverySlot(order, istDate(2026, 12, 4, 15, 0)),
        'Morning Delivery: 07 Dec by 09:00 AM',
      );
      expect(
        DeliverySlotDisplay.formatOrderDeliverySlot(order, istDate(2026, 12, 6, 9, 0)),
        'Next-Day Delivery: Tomorrow by 09:00 AM',
      );
      expect(
        DeliverySlotDisplay.formatOrderDeliverySlot(order, istDate(2026, 12, 7, 0, 5)),
        'Morning Delivery: Today by 09:00 AM',
      );
      expect(
        DeliverySlotDisplay.getRelativeMorningLabel(order, istDate(2026, 12, 7, 0, 5)),
        'Today',
      );
    });
  });
}
