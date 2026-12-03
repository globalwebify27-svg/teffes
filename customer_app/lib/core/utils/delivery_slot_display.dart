import '../../models/order_model.dart';

class HolidayDeliveryContext {
  final String todayIST;
  final String tomorrowIST;
  final String nextOpenDateIST;
  final String nextOpenShortDate;
  final bool isHolidayAffected;
  final bool isMultiDayHoliday;
  final String? holidayStartIST;
  final String? holidayEndIST;
  final String scheduledDeliverySlot;
  final String bannerHeadline;
  final String bannerDescription;
  final String badgeText;

  const HolidayDeliveryContext({
    required this.todayIST,
    required this.tomorrowIST,
    required this.nextOpenDateIST,
    required this.nextOpenShortDate,
    required this.isHolidayAffected,
    required this.isMultiDayHoliday,
    this.holidayStartIST,
    this.holidayEndIST,
    required this.scheduledDeliverySlot,
    required this.bannerHeadline,
    required this.bannerDescription,
    required this.badgeText,
  });
}

class DeliverySlotDisplay {
  static const List<String> _months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];

  static DateTime getISTNow([DateTime? referenceDate]) {
    final base = (referenceDate ?? DateTime.now()).toUtc();
    return base.add(const Duration(hours: 5, minutes: 30));
  }

  static String toISTDateString(DateTime dt) {
    final ist = dt.toUtc().add(const Duration(hours: 5, minutes: 30));
    return '${ist.year}-${ist.month.toString().padLeft(2, '0')}-${ist.day.toString().padLeft(2, '0')}';
  }

  static String shiftISTYmd(String ymd, int deltaDays) {
    final parts = ymd.split('-');
    if (parts.length != 3) return ymd;
    final y = int.tryParse(parts[0]) ?? 2026;
    final m = int.tryParse(parts[1]) ?? 1;
    final d = int.tryParse(parts[2]) ?? 1;
    final shifted = DateTime.utc(y, m, d + deltaDays);
    return '${shifted.year}-${shifted.month.toString().padLeft(2, '0')}-${shifted.day.toString().padLeft(2, '0')}';
  }

  static String formatShortISTDate(String ymd) {
    final parts = ymd.split('-');
    if (parts.length != 3) return ymd;
    final m = int.tryParse(parts[1]) ?? 1;
    final d = int.tryParse(parts[2]) ?? 1;
    final monthStr = (m >= 1 && m <= 12) ? _months[m - 1] : '';
    return '${d.toString().padLeft(2, '0')} $monthStr'.trim();
  }

  static String _formatTime12(String? t) {
    if (t == null || t.isEmpty) return '';
    final parts = t.split(':');
    final h = int.tryParse(parts[0]);
    if (h == null) return t;
    final mStr = parts.length > 1 ? parts[1] : '00';
    final ampm = h >= 12 ? 'PM' : 'AM';
    var displayH = h > 12 ? h - 12 : h;
    if (displayH == 0) displayH = 12;
    return '$displayH:$mStr $ampm';
  }

  static String resolveOrderTargetISTDate(OrderModel order, [DateTime? referenceDate]) {
    if (order.scheduledDeliveryDate != null &&
        RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(order.scheduledDeliveryDate!)) {
      return order.scheduledDeliveryDate!;
    }
    if (order.targetDeliveryTime != null) {
      final dt = DateTime.tryParse(order.targetDeliveryTime!);
      if (dt != null) return toISTDateString(dt);
    }
    final placed = DateTime.tryParse(order.placedAt);
    if (placed != null) {
      final ist = placed.toUtc().add(const Duration(hours: 5, minutes: 30));
      final placedYmd = '${ist.year}-${ist.month.toString().padLeft(2, '0')}-${ist.day.toString().padLeft(2, '0')}';
      final rawSlot = (order.deliverySlot ?? '').toLowerCase();
      final isNightOrNextDay = rawSlot.contains('tomorrow') ||
          rawSlot.contains('next-day') ||
          ist.hour >= 20 ||
          (ist.hour == 19 && ist.minute >= 59);
      return isNightOrNextDay ? shiftISTYmd(placedYmd, 1) : placedYmd;
    }
    return toISTDateString(referenceDate ?? DateTime.now());
  }

  static String getRelativeMorningLabel(OrderModel order, [DateTime? referenceDate]) {
    final now = referenceDate ?? DateTime.now();
    final todayIST = toISTDateString(now);
    final tomorrowIST = shiftISTYmd(todayIST, 1);
    final targetIST = resolveOrderTargetISTDate(order, now);

    if (targetIST.isEmpty || targetIST.compareTo(todayIST) <= 0) {
      return 'Today';
    }
    if (targetIST == tomorrowIST) {
      return 'Tomorrow';
    }
    return formatShortISTDate(targetIST);
  }

  static String formatOrderDeliverySlot(OrderModel order, [DateTime? referenceDate]) {
    final rawSlot = (order.deliverySlot ?? '').trim();
    if (rawSlot.isEmpty) return '';
    final lower = rawSlot.toLowerCase();
    final isMorningScheduled = lower.contains('tomorrow') ||
        lower.contains('next-day') ||
        ((lower.startsWith('morning delivery:') || lower.startsWith('scheduled delivery:')) && lower.contains('09:00 am'));

    if (!isMorningScheduled) return rawSlot;

    final label = getRelativeMorningLabel(order, referenceDate);
    if (label == 'Today') return 'Morning Delivery: Today by 09:00 AM';
    if (label == 'Tomorrow') return 'Next-Day Delivery: Tomorrow by 09:00 AM';
    return 'Morning Delivery: $label by 09:00 AM';
  }

  static HolidayDeliveryContext resolveHolidayContext({
    required bool isSpecialClosedToday,
    required bool isSpecialCutoffPassed,
    required bool isNightAfter8PM,
    required bool isEarlyMorningBefore8AM,
    Map<String, dynamic>? specialSchedules,
    Map<String, dynamic>? todaySpecial,
    DateTime? referenceDate,
  }) {
    final now = referenceDate ?? DateTime.now();
    final todayIST = toISTDateString(now);
    final tomorrowIST = shiftISTYmd(todayIST, 1);
    final offsetDays = (isSpecialClosedToday || isSpecialCutoffPassed || isNightAfter8PM) ? 1 : 0;

    var cursorIST = shiftISTYmd(todayIST, offsetDays);
    String? holidayStartIST = isSpecialClosedToday ? todayIST : null;
    String? holidayEndIST = isSpecialClosedToday ? todayIST : null;

    if (specialSchedules != null) {
      for (int i = 0; i < 60; i++) {
        final entry = specialSchedules[cursorIST];
        if (entry is Map && entry['mode'] == 'closed') {
          holidayStartIST ??= cursorIST;
          holidayEndIST = cursorIST;
          cursorIST = shiftISTYmd(cursorIST, 1);
        } else {
          break;
        }
      }
      if (holidayStartIST != null) {
        var prevIST = shiftISTYmd(holidayStartIST, -1);
        for (int i = 0; i < 60; i++) {
          final entry = specialSchedules[prevIST];
          if (entry is Map && entry['mode'] == 'closed') {
            holidayStartIST = prevIST;
            prevIST = shiftISTYmd(prevIST, -1);
          } else {
            break;
          }
        }
      }
    }

    final nextOpenDateIST = cursorIST;
    final nextOpenShortDate = formatShortISTDate(nextOpenDateIST);
    final isHolidayAffected = holidayStartIST != null;
    final isMultiDayHoliday = holidayStartIST != null && holidayEndIST != null && holidayStartIST != holidayEndIST;
    final holidayStartShort = holidayStartIST != null ? formatShortISTDate(holidayStartIST) : '';
    final holidayEndShort = holidayEndIST != null ? formatShortISTDate(holidayEndIST) : '';
    final isDeliverTomorrow = nextOpenDateIST == tomorrowIST;
    final isDeliverToday = nextOpenDateIST == todayIST;

    final scheduledDeliverySlot = isDeliverToday
        ? 'Morning Delivery: Today by 09:00 AM'
        : isDeliverTomorrow
            ? 'Next-Day Delivery: Tomorrow by 09:00 AM'
            : 'Morning Delivery: $nextOpenShortDate by 09:00 AM';

    final adminNote = todaySpecial?['customerNote']?.toString().trim() ?? '';
    final tomorrowEntry = specialSchedules?[tomorrowIST];
    final tomorrowNote = (tomorrowEntry is Map ? tomorrowEntry['customerNote']?.toString().trim() : null) ?? '';

    String bannerHeadline;
    String bannerDescription;
    String badgeText;

    if (isSpecialClosedToday) {
      if (isMultiDayHoliday) {
        bannerHeadline = 'Shop Closed ($holidayStartShort – $holidayEndShort)';
        final deliveryClause = isDeliverTomorrow
            ? 'Your pre-booked order will be delivered tomorrow ($nextOpenShortDate) at 9:00 AM.'
            : 'Your pre-booked order will be delivered on $nextOpenShortDate at 9:00 AM.';
        bannerDescription = adminNote.isNotEmpty
            ? '$adminNote $deliveryClause'
            : 'Shop is closed from $holidayStartShort to $holidayEndShort. $deliveryClause';
        badgeText = isDeliverTomorrow
            ? 'Scheduled: Tomorrow ($nextOpenShortDate) by 09:00 AM'
            : 'Scheduled: $nextOpenShortDate by 09:00 AM';
      } else {
        bannerHeadline = 'Store Closed Today for Holiday / Operations';
        bannerDescription = adminNote.isNotEmpty
            ? '$adminNote Your pre-booked order will be delivered tomorrow ($nextOpenShortDate) at 9:00 AM.'
            : 'Our fulfilling store is closed today. Pre-booking is open — your order will be delivered tomorrow ($nextOpenShortDate) at 9:00 AM.';
        badgeText = 'Scheduled: Tomorrow by 09:00 AM';
      }
    } else if (isHolidayAffected && (isSpecialCutoffPassed || isNightAfter8PM)) {
      if (isMultiDayHoliday) {
        bannerHeadline = 'Upcoming Shop Holiday ($holidayStartShort – $holidayEndShort)';
        bannerDescription = 'Shop is closed from $holidayStartShort to $holidayEndShort. Your pre-booked order will be delivered on $nextOpenShortDate at 9:00 AM.';
        badgeText = 'Scheduled: $nextOpenShortDate by 09:00 AM';
      } else {
        bannerHeadline = 'Tomorrow ($holidayStartShort) Shop is Closed';
        bannerDescription = tomorrowNote.isNotEmpty
            ? '$tomorrowNote Your order will be delivered on $nextOpenShortDate at 9:00 AM.'
            : 'Tomorrow ($holidayStartShort) the shop is closed. Pre-booking is open — your order will be delivered on $nextOpenShortDate at 9:00 AM.';
        badgeText = 'Scheduled: $nextOpenShortDate by 09:00 AM';
      }
    } else if (isSpecialCutoffPassed) {
      final closeStr = _formatTime12(todaySpecial?['closeTime']?.toString());
      bannerHeadline = "Today's Cutoff Passed ($closeStr)";
      bannerDescription = adminNote.isNotEmpty
          ? '$adminNote. Your order will be prepared fresh and delivered tomorrow morning by 9:00 AM.'
          : "Today's same-day delivery closed at $closeStr. Orders placed now will be delivered tomorrow morning by 9:00 AM.";
      badgeText = 'Scheduled: Tomorrow by 09:00 AM';
    } else if (isEarlyMorningBefore8AM) {
      bannerHeadline = 'Store Opens at 8:00 AM Today';
      bannerDescription = 'Store timing is 8:00 AM to 8:00 PM. As you are placing your order early morning before opening, it will be delivered today by 9:00 AM.';
      badgeText = 'Scheduled: Today by 09:00 AM';
    } else {
      bannerHeadline = 'Teffes Store Hours: 8:00 AM – 8:00 PM';
      bannerDescription = 'Store timing is 8:00 AM to 8:00 PM. As you are placing your order after 7:59 PM, it will be delivered tomorrow by 9:00 AM.';
      badgeText = 'Scheduled: Tomorrow by 09:00 AM';
    }

    return HolidayDeliveryContext(
      todayIST: todayIST,
      tomorrowIST: tomorrowIST,
      nextOpenDateIST: nextOpenDateIST,
      nextOpenShortDate: nextOpenShortDate,
      isHolidayAffected: isHolidayAffected,
      isMultiDayHoliday: isMultiDayHoliday,
      holidayStartIST: holidayStartIST,
      holidayEndIST: holidayEndIST,
      scheduledDeliverySlot: scheduledDeliverySlot,
      bannerHeadline: bannerHeadline,
      bannerDescription: bannerDescription,
      badgeText: badgeText,
    );
  }
}
