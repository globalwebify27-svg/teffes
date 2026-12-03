/**
 * etaCalculator.js
 * Production-grade dynamic delivery ETA calculation engine for TeFFe's.
 * Computes road distance, transit duration, operational prep target, and multi-phase ETA stage.
 */

// Default store hub coordinates (TeFFe's Kishore Ganj / Harmu Rd Hub, Ranchi)
const DEFAULT_HUB_COORDS = { lat: 23.371071, lng: 85.3124648 };

// City delivery speed: 22 km/h average for motorcycle in Ranchi traffic
const AVG_CITY_SPEED_KMH = 22;

// Road tortuosity factor (roads are ~1.3x straight-line distance)
const ROAD_TORTUOSITY_FACTOR = 1.3;

/**
 * Calculates road distance in kilometers using the Haversine formula with road winding factor.
 */
function calculateRoadDistanceKm(lat1, lon1, lat2, lon2) {
  if (!lat1 || !lon1 || !lat2 || !lon2) return 3.5; // default fallback 3.5 km
  const R = 6371; // Earth radius in km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const straightLine = R * c;
  return Number((straightLine * ROAD_TORTUOSITY_FACTOR).toFixed(2));
}

/**
 * Calculates transit time in minutes from distance in km.
 */
function calculateTransitMinutes(distanceKm) {
  const travelHours = distanceKm / AVG_CITY_SPEED_KMH;
  const minutes = Math.round(travelHours * 60);
  return Math.max(2, minutes);
}

/**
 * Helper to get IST date components (UTC + 5:30) independently of host server timezone
 */
function getISTDateComponents(date = new Date()) {
  const d = new Date(date);
  const istMs = d.getTime() + (5.5 * 60 * 60 * 1000);
  const ist = new Date(istMs);
  return {
    year: ist.getUTCFullYear(),
    month: ist.getUTCMonth(),
    date: ist.getUTCDate(),
    hours: ist.getUTCHours(),
    minutes: ist.getUTCMinutes(),
  };
}

/**
 * Helper to check if current time in IST is after 7:59 PM (20:00 to 07:59)
 */
function isAfter8PM(date = new Date()) {
  const comp = getISTDateComponents(date);
  return comp.hours >= 20 || (comp.hours === 19 && comp.minutes >= 59) || comp.hours < 8;
}

const MONTH_SHORT_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Shifts a YYYY-MM-DD calendar date by `deltaDays` cleanly in UTC.
 */
function shiftYmd(ymd, deltaDays) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

/**
 * Formats 24-hour time string (e.g. '14:00') into 12-hour string ('2:00 PM').
 */
function formatTime12Hour(timeStr) {
  if (!timeStr || typeof timeStr !== 'string') return '';
  if (/(am|pm)/i.test(timeStr)) return timeStr.trim();
  const [hStr, mStr] = timeStr.split(':');
  let h = parseInt(hStr, 10);
  const m = (mStr || '00').padStart(2, '0');
  if (Number.isNaN(h)) return timeStr;
  const ampm = h >= 12 ? 'PM' : 'AM';
  if (h > 12) h -= 12;
  if (h === 0) h = 12;
  return `${h}:${m} ${ampm}`;
}

/**
 * Formats YYYY-MM-DD as "DD MMM" (e.g. "07 Dec").
 */
function formatShortISTDate(ymd) {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd || '';
  const [, m, d] = ymd.split('-').map(Number);
  return `${String(d).padStart(2, '0')} ${MONTH_SHORT_NAMES[m - 1] || ''}`.trim();
}

/**
 * Given a reference date and map of specialSchedules ({ [YYYY-MM-DD]: { mode } }),
 * finds the next operating (non-closed) IST morning at 9:00 AM starting from
 * `initialOffsetDays` (0 = today, 1 = tomorrow), plus the contiguous holiday span if any.
 */
function getHolidaySpanAndNextOpenDate(date = new Date(), specialSchedules = null, initialOffsetDays = 0) {
  const todayIST = getTodayISTDateString(date);
  let cursorIST = shiftYmd(todayIST, initialOffsetDays);
  let holidayStartIST = null;
  let holidayEndIST = null;

  if (specialSchedules && typeof specialSchedules === 'object') {
    for (let i = 0; i < 60; i++) {
      if (specialSchedules[cursorIST]?.mode === 'closed') {
        if (!holidayStartIST) holidayStartIST = cursorIST;
        holidayEndIST = cursorIST;
        cursorIST = shiftYmd(cursorIST, 1);
      } else {
        break;
      }
    }
    // Walk backwards from holidayStartIST to capture multi-day block start when currently mid-holiday
    if (holidayStartIST) {
      let prevIST = shiftYmd(holidayStartIST, -1);
      for (let i = 0; i < 60; i++) {
        if (specialSchedules[prevIST]?.mode === 'closed') {
          holidayStartIST = prevIST;
          prevIST = shiftYmd(prevIST, -1);
        } else {
          break;
        }
      }
    }
  }

  const [y, m, d] = cursorIST.split('-').map(Number);
  // 9:00:00 AM IST is 03:30:00 UTC
  const nextOpenDateObj = new Date(Date.UTC(y, m - 1, d, 3, 30, 0, 0));

  return {
    todayIST,
    tomorrowIST: shiftYmd(todayIST, 1),
    nextOpenDateIST: cursorIST,
    nextOpenDateObj,
    isHolidayAffected: Boolean(holidayStartIST),
    isMultiDayHoliday: Boolean(holidayStartIST && holidayEndIST && holidayStartIST !== holidayEndIST),
    holidayStartIST,
    holidayEndIST,
  };
}

/**
 * Calculates next-day (or next available open morning after holidays) 9:00 AM IST delivery time.
 * Pure UTC: 9:00 AM IST is 03:30 AM UTC.
 */
function calculateNextDay9AM(date = new Date(), forceNextDay = false, specialSchedules = null) {
  const comp = getISTDateComponents(date);
  const offsetDays = (forceNextDay || comp.hours >= 8 || (comp.hours === 7 && comp.minutes >= 59)) ? 1 : 0;

  if (specialSchedules && typeof specialSchedules === 'object') {
    return getHolidaySpanAndNextOpenDate(date, specialSchedules, offsetDays).nextOpenDateObj;
  }

  const targetYear = comp.year;
  const targetMonth = comp.month;
  const targetDate = comp.date + offsetDays;

  // 9:00:00 AM IST is 03:30:00 UTC
  const utcTargetMs = Date.UTC(targetYear, targetMonth, targetDate, 3, 30, 0, 0);
  return new Date(utcTargetMs);
}

/**
 * Helper to get today's date string in IST (YYYY-MM-DD)
 */
function getTodayISTDateString(date = new Date()) {
  const comp = getISTDateComponents(date);
  const m = String(comp.month + 1).padStart(2, '0');
  const d = String(comp.date).padStart(2, '0');
  return `${comp.year}-${m}-${d}`;
}

/**
 * Checks if a given time is at or past a cutoff time in IST (e.g. '13:00')
 */
function isPastSpecialCloseTime(closeTimeStr, date = new Date()) {
  if (!closeTimeStr || typeof closeTimeStr !== 'string') return false;
  const [cH, cM] = closeTimeStr.split(':').map(Number);
  if (isNaN(cH)) return false;
  const comp = getISTDateComponents(date);
  const closeMinutes = cH * 60 + (isNaN(cM) ? 0 : cM);
  const currentMinutes = comp.hours * 60 + comp.minutes;
  return currentMinutes >= closeMinutes;
}

/**
 * Checks if a given time is before an opening time in IST (e.g. '12:00')
 */
function isBeforeSpecialOpenTime(openTimeStr, date = new Date()) {
  if (!openTimeStr || typeof openTimeStr !== 'string') return false;
  const [oH, oM] = openTimeStr.split(':').map(Number);
  if (isNaN(oH)) return false;
  const comp = getISTDateComponents(date);
  const openMinutes = oH * 60 + (isNaN(oM) ? 0 : oM);
  const currentMinutes = comp.hours * 60 + comp.minutes;
  return currentMinutes < openMinutes;
}

/**
 * Calculates delivery time for orders placed before a late opening time.
 * Delivery = today's open time + 90 minutes.
 */
function calculateSpecialOpenDeliveryTime(openTimeStr, date = new Date()) {
  const comp = getISTDateComponents(date);
  const [oH, oM] = (openTimeStr || '08:00').split(':').map(Number);
  const safeOH = isNaN(oH) ? 8 : oH;
  const safeOM = isNaN(oM) ? 0 : oM;

  // Store opening time + 90 minutes (standard delivery buffer before rider allotment)
  const totalOpenMinutesIST = safeOH * 60 + safeOM + 90;
  const openDateIST = new Date(Date.UTC(comp.year, comp.month, comp.date, 0, totalOpenMinutesIST, 0, 0));
  // Subtract 5:30 to get UTC
  return new Date(openDateIST.getTime() - (5.5 * 60 * 60 * 1000));
}

/**
 * Calculates the initial target delivery timestamp when order is placed.
 * Evaluates special schedules, operating hours (8:00 AM - 8:00 PM IST), and custom slots.
 * Standard delivery target = Placed Time + 90 min (never less than 90 min before rider allotment).
 * Express 60-min slot target = Placed Time + 60 min.
 */
function calculateTargetDeliveryTime(placedAt = new Date(), prepTimeMinutes = 25, transitMinutes = 15, deliverySlot = '', specialSchedule = null, specialSchedules = null) {
  const slotStr = String(deliverySlot || '').toLowerCase();

  // Check special schedule rules if active for today
  if (specialSchedule) {
    if (specialSchedule.mode === 'closed') {
      return calculateNextDay9AM(placedAt, true, specialSchedules);
    }
    if ((specialSchedule.mode === 'half_day' || specialSchedule.mode === 'custom_hours') && specialSchedule.closeTime) {
      if (isPastSpecialCloseTime(specialSchedule.closeTime, placedAt)) {
        return calculateNextDay9AM(placedAt, true, specialSchedules);
      }
    }
    if ((specialSchedule.mode === 'late_opening' || specialSchedule.mode === 'custom_hours') && specialSchedule.openTime && String(specialSchedule.openTime) > '08:00') {
      if (isBeforeSpecialOpenTime(specialSchedule.openTime, placedAt)) {
        return calculateSpecialOpenDeliveryTime(specialSchedule.openTime, placedAt);
      }
    }
  }

  // Pure time-based check using authoritative IST components
  const comp = getISTDateComponents(placedAt);
  const isNightAfter8PM = comp.hours >= 20 || (comp.hours === 19 && comp.minutes >= 59);
  const isEarlyMorningBefore8AM = comp.hours < 8;

  if (isNightAfter8PM) {
    return calculateNextDay9AM(placedAt, true, specialSchedules);
  }
  if (isEarlyMorningBefore8AM) {
    return calculateNextDay9AM(placedAt, false, specialSchedules);
  }

  // Daytime (08:00 AM - 07:59 PM):
  // Check if a specific valid custom slot was selected (e.g. "Custom Delivery: 01:00 PM - 02:00 PM")
  if (slotStr.includes('custom delivery') || slotStr.includes('custom')) {
    const customMatch = slotStr.match(/(\d{1,2}):(\d{2})\s*(am|pm)/i);
    if (customMatch) {
      let slotH = parseInt(customMatch[1], 10);
      const slotM = parseInt(customMatch[2], 10);
      const slotAmpm = customMatch[3].toLowerCase();
      if (slotAmpm === 'pm' && slotH < 12) slotH += 12;
      if (slotAmpm === 'am' && slotH === 12) slotH = 0;
      const currentMinutes = comp.hours * 60 + comp.minutes;
      const slotMinutes = slotH * 60 + slotM;
      if (slotMinutes > currentMinutes) {
        // Target is the slot start time today
        const slotDateIST = new Date(Date.UTC(comp.year, comp.month, comp.date, slotH, slotM, 0, 0));
        return new Date(slotDateIST.getTime() - (5.5 * 60 * 60 * 1000));
      }
    }
  }

  const baseTime = new Date(placedAt).getTime();
  const isExpress = slotStr.includes('60 min') || slotStr.includes('express');
  const durationMinutes = isExpress ? 60 : 90; // Never less than 90 mins for standard delivery
  const totalDurationMs = durationMinutes * 60 * 1000;
  return new Date(baseTime + totalDurationMs);
}

/**
 * Determines the multi-phase ETA stage and customer-facing display text.
 */
function getEtaDetails(order) {
  if (!order) {
    return {
      stage: 'PREPARING',
      displayText: 'Preparing your order',
      subText: 'Arriving soon',
      minutesRemaining: 30,
    };
  }

  const status = order.status;

  if (status === 'Delivered') {
    return {
      stage: 'DELIVERED',
      displayText: 'Delivered',
      subText: 'Delivered fresh to your kitchen',
      minutesRemaining: 0,
    };
  }

  // Phase 2 & 3: Out for Delivery
  if (status === 'Out for Delivery') {
    const transitMins = order.remainingTransitMinutes != null ? order.remainingTransitMinutes : 15;

    // Near doorstep (< 1 km or <= 5 mins)
    if (transitMins <= 5 || order.etaStage === 'NEAR_DOORSTEP') {
      return {
        stage: 'NEAR_DOORSTEP',
        displayText: 'Arriving in ~5 min',
        subText: 'Rider in neighborhood • Keep 4-digit OTP ready',
        minutesRemaining: Math.min(5, transitMins),
      };
    }

    return {
      stage: 'IN_TRANSIT',
      displayText: `Arriving in ${transitMins} min`,
      subText: 'Rider is on the way with your insulated box',
      minutesRemaining: transitMins,
    };
  }

  // Phase 1: In-Store Prep (Pending, Cutting, Ready)
  const slotStr = String(order.deliverySlot || '').toLowerCase();
  const isMorningSlot = order.isNextDayOrder === true ||
    isAfter8PM(order.createdAt) ||
    slotStr.includes('tomorrow') ||
    slotStr.includes('next-day') ||
    slotStr.includes('9:00 am');

  if (isMorningSlot && (status === 'Pending' || status === 'Cutting')) {
    // Dynamically calculate whether the scheduled delivery is TODAY, TOMORROW, or a future open date after holidays
    const todayIST = getTodayISTDateString(new Date());
    const tomorrowIST = shiftYmd(todayIST, 1);
    let targetDateIST = order.scheduledDeliveryDate || '';
    if (!targetDateIST && order.targetDeliveryTime) {
      targetDateIST = getTodayISTDateString(order.targetDeliveryTime);
    }
    if (!targetDateIST && order.createdAt) {
      const placedComp = getISTDateComponents(order.createdAt);
      if (placedComp.hours >= 20 || (placedComp.hours === 19 && placedComp.minutes >= 59)) {
        const placedDate = new Date(order.createdAt);
        const nextDay = new Date(placedDate.getTime() + 24 * 60 * 60 * 1000);
        targetDateIST = getTodayISTDateString(nextDay);
      } else {
        targetDateIST = getTodayISTDateString(order.createdAt);
      }
    }

    const isToday = !targetDateIST || targetDateIST <= todayIST;
    const isTomorrow = !isToday && targetDateIST === tomorrowIST;
    const dayLabel = isToday ? 'Today' : (isTomorrow ? 'Tomorrow' : formatShortISTDate(targetDateIST));

    const nextDaySub = status === 'Cutting'
      ? 'Teffes store team is preparing fresh cuts'
      : (isToday || isTomorrow)
        ? `Teffes store opens at 8:00 AM • Order will be prepared & delivered ${isToday ? 'today' : 'tomorrow'} by 9:00 AM`
        : `Store opens on ${dayLabel} at 8:00 AM • Order will be prepared & delivered on ${dayLabel} by 9:00 AM`;

    return {
      stage: isToday ? 'SCHEDULED_SAME_DAY' : 'SCHEDULED_NEXT_DAY',
      isNextDay: !isToday,
      displayText: `${dayLabel} by 9:00 AM`,
      subText: nextDaySub,
      targetClockTime: `${dayLabel} 09:00 AM`,
      minutesRemaining: 60,
    };
  }

  let targetTimeStr = '';
  if (order.targetDeliveryTime) {
    const dt = new Date(order.targetDeliveryTime);
    targetTimeStr = dt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
  } else {
    const fallbackDt = new Date(new Date(order.createdAt || Date.now()).getTime() + 40 * 60 * 1000);
    targetTimeStr = fallbackDt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
  }

  const prepSubText = status === 'Cutting'
    ? 'Teffes store team is preparing fresh cuts'
    : status === 'Ready'
    ? 'Packed fresh & waiting for rider'
    : 'Order placed at Teffes • Awaiting store confirmation';

  return {
    stage: 'PREPARING',
    displayText: `Arriving by ${targetTimeStr}`,
    subText: prepSubText,
    targetClockTime: targetTimeStr,
    minutesRemaining: order.prepTimeMinutes || 25,
  };
}

module.exports = {
  DEFAULT_HUB_COORDS,
  calculateRoadDistanceKm,
  calculateTransitMinutes,
  calculateTargetDeliveryTime,
  calculateNextDay9AM,
  isAfter8PM,
  getISTDateComponents,
  getEtaDetails,
  getTodayISTDateString,
  isPastSpecialCloseTime,
  isBeforeSpecialOpenTime,
  calculateSpecialOpenDeliveryTime,
  getHolidaySpanAndNextOpenDate,
  formatShortISTDate,
  formatTime12Hour,
  shiftYmd,
};
