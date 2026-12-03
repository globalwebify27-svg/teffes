const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const MONTH_SHORT_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function toISTDateString(value: unknown): string {
  if (!value) return "";
  let dt: Date | null = null;
  if (value instanceof Date) {
    dt = value;
  } else if (typeof value === "object" && value !== null && "_seconds" in value) {
    const secs = Number((value as { _seconds?: number })._seconds);
    if (Number.isFinite(secs)) dt = new Date(secs * 1000);
  } else if (typeof value === "string" || typeof value === "number") {
    dt = new Date(value);
  }
  if (!dt || Number.isNaN(dt.getTime())) return "";
  const ist = new Date(dt.getTime() + IST_OFFSET_MS);
  return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}-${String(ist.getUTCDate()).padStart(2, "0")}`;
}

export function shiftISTYmd(ymd: string, deltaDays: number): string {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return "";
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

export function formatShortISTDate(ymd: string): string {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd || "";
  const [, m, d] = ymd.split("-").map(Number);
  return `${String(d).padStart(2, "0")} ${MONTH_SHORT_NAMES[m - 1] || ""}`.trim();
}

export interface OrderSlotLike {
  deliverySlot?: string;
  slot?: string;
  isNextDayOrder?: boolean;
  etaStage?: string;
  scheduledDeliveryDate?: string;
  targetDeliveryTime?: unknown;
  createdAt?: unknown;
}

export function resolveOrderTargetISTDate(order: OrderSlotLike | null | undefined, referenceDate: Date = new Date()): string {
  if (!order) return "";
  let targetIST =
    typeof order.scheduledDeliveryDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(order.scheduledDeliveryDate)
      ? order.scheduledDeliveryDate
      : "";

  if (!targetIST && order.targetDeliveryTime) {
    targetIST = toISTDateString(order.targetDeliveryTime);
  }

  if (!targetIST && order.createdAt) {
    const placedIST = toISTDateString(order.createdAt);
    if (placedIST) {
      const dt = new Date(typeof order.createdAt === "object" && order.createdAt !== null && "_seconds" in order.createdAt
        ? Number((order.createdAt as { _seconds?: number })._seconds) * 1000
        : (order.createdAt as string | number | Date));
      const ist = !Number.isNaN(dt.getTime()) ? new Date(dt.getTime() + IST_OFFSET_MS) : null;
      const h = ist ? ist.getUTCHours() : 0;
      const m = ist ? ist.getUTCMinutes() : 0;
      const rawSlot = (order.deliverySlot || order.slot || "").trim();
      const isNightOrNextDay = /tomorrow|next-day/i.test(rawSlot) || h >= 20 || (h === 19 && m >= 59);
      targetIST = isNightOrNextDay ? shiftISTYmd(placedIST, 1) : placedIST;
    }
  }

  return targetIST || toISTDateString(referenceDate);
}

/**
 * Returns "Today", "Tomorrow", or formatted date ("07 Dec") for morning scheduled orders
 * based on today's IST date vs the order's scheduled IST date.
 */
export function getRelativeMorningDeliveryLabel(
  order: OrderSlotLike | null | undefined,
  referenceDate: Date = new Date()
): string {
  const todayIST = toISTDateString(referenceDate);
  const tomorrowIST = shiftISTYmd(todayIST, 1);
  const targetIST = resolveOrderTargetISTDate(order, referenceDate);

  if (!targetIST || (todayIST && targetIST <= todayIST)) {
    return "Today";
  }
  if (tomorrowIST && targetIST === tomorrowIST) {
    return "Tomorrow";
  }
  return formatShortISTDate(targetIST);
}

/**
 * Formats an order's deliverySlot for display relative to the current IST date.
 * - Next-day / scheduled morning slots (After-8PM, half-day cutoff, single/multi-day holidays)
 *   automatically display "Morning Delivery: 07 Dec by 09:00 AM" while >1 day out,
 *   "Next-Day Delivery: Tomorrow by 09:00 AM" the day before,
 *   and flip to "Morning Delivery: Today by 09:00 AM" once midnight IST reaches the target day.
 */
export function formatOrderDeliverySlotDisplay(
  order: OrderSlotLike | null | undefined,
  referenceDate: Date = new Date()
): string {
  const rawSlot = (order?.deliverySlot || order?.slot || "").trim();
  if (!rawSlot) return "";

  const isMorningScheduled =
    /tomorrow|next-day/i.test(rawSlot) ||
    /^(Morning Delivery|Scheduled Delivery):.*09:00 AM/i.test(rawSlot);

  if (!isMorningScheduled) {
    return rawSlot;
  }

  const todayIST = toISTDateString(referenceDate);
  const tomorrowIST = shiftISTYmd(todayIST, 1);
  const targetIST = resolveOrderTargetISTDate(order, referenceDate);

  if (!targetIST || (todayIST && targetIST <= todayIST)) {
    if (/next-day delivery:\s*tomorrow/i.test(rawSlot)) {
      return rawSlot.replace(/Next-Day Delivery:\s*Tomorrow/i, "Morning Delivery: Today");
    }
    if (/^(Morning Delivery|Scheduled Delivery):/i.test(rawSlot)) {
      return "Morning Delivery: Today by 09:00 AM";
    }
    return rawSlot.replace(/Tomorrow/i, "Today");
  }

  if (tomorrowIST && targetIST === tomorrowIST) {
    if (/tomorrow/i.test(rawSlot)) return rawSlot;
    return "Next-Day Delivery: Tomorrow by 09:00 AM";
  }

  const shortDate = formatShortISTDate(targetIST);
  return `Morning Delivery: ${shortDate} by 09:00 AM`;
}

export interface HolidayScheduleEntry {
  date?: string;
  mode?: string;
  openTime?: string;
  closeTime?: string;
  customerNote?: string;
}

export interface HolidayDeliveryContext {
  todayIST: string;
  tomorrowIST: string;
  nextOpenDateIST: string;
  nextOpenShortDate: string;
  isTomorrowClosed: boolean;
  isHolidayAffected: boolean;
  isMultiDayHoliday: boolean;
  holidayStartIST: string | null;
  holidayEndIST: string | null;
  holidayStartShort: string;
  holidayEndShort: string;
  scheduledDeliverySlot: string;
  bannerHeadline: string;
  bannerDescription: string;
  badgeText: string;
}

/**
 * Computes customer-facing holiday & next-open morning messages for single-day
 * and multi-day holidays (e.g., 03 Dec – 06 Dec holiday -> delivers 07 Dec at 9:00 AM).
 */
export function resolveHolidayDeliveryContext(params: {
  isSpecialClosedToday: boolean;
  isSpecialCutoffPassed: boolean;
  isNightAfter8PM: boolean;
  isEarlyMorningBefore8AM: boolean;
  specialSchedules?: Record<string, HolidayScheduleEntry> | null;
  todaySpecial?: HolidayScheduleEntry | null;
  formatTime12?: (t?: string) => string;
  referenceDate?: Date;
}): HolidayDeliveryContext {
  const {
    isSpecialClosedToday,
    isSpecialCutoffPassed,
    isNightAfter8PM,
    isEarlyMorningBefore8AM,
    specialSchedules,
    todaySpecial,
    formatTime12 = (t) => t || "",
    referenceDate = new Date(),
  } = params;

  const todayIST = toISTDateString(referenceDate);
  const tomorrowIST = shiftISTYmd(todayIST, 1);
  const offsetDays = isSpecialClosedToday || isSpecialCutoffPassed || isNightAfter8PM ? 1 : 0;

  let cursorIST = shiftISTYmd(todayIST, offsetDays);
  let holidayStartIST: string | null = isSpecialClosedToday ? todayIST : null;
  let holidayEndIST: string | null = isSpecialClosedToday ? todayIST : null;

  if (specialSchedules && typeof specialSchedules === "object") {
    for (let i = 0; i < 60; i++) {
      if (specialSchedules[cursorIST]?.mode === "closed") {
        if (!holidayStartIST) holidayStartIST = cursorIST;
        holidayEndIST = cursorIST;
        cursorIST = shiftISTYmd(cursorIST, 1);
      } else {
        break;
      }
    }
    if (holidayStartIST) {
      let prevIST = shiftISTYmd(holidayStartIST, -1);
      for (let i = 0; i < 60; i++) {
        if (specialSchedules[prevIST]?.mode === "closed") {
          holidayStartIST = prevIST;
          prevIST = shiftISTYmd(prevIST, -1);
        } else {
          break;
        }
      }
    }
  }

  const nextOpenDateIST = cursorIST;
  const nextOpenShortDate = formatShortISTDate(nextOpenDateIST);
  const isTomorrowClosed = Boolean(specialSchedules && specialSchedules[tomorrowIST]?.mode === "closed");
  const isHolidayAffected = Boolean(holidayStartIST);
  const isMultiDayHoliday = Boolean(holidayStartIST && holidayEndIST && holidayStartIST !== holidayEndIST);
  const holidayStartShort = holidayStartIST ? formatShortISTDate(holidayStartIST) : "";
  const holidayEndShort = holidayEndIST ? formatShortISTDate(holidayEndIST) : "";
  const isDeliverTomorrow = nextOpenDateIST === tomorrowIST;
  const isDeliverToday = nextOpenDateIST === todayIST;

  let scheduledDeliverySlot = "Next-Day Delivery: Tomorrow by 09:00 AM";
  if (isDeliverToday) {
    scheduledDeliverySlot = "Morning Delivery: Today by 09:00 AM";
  } else if (isDeliverTomorrow) {
    scheduledDeliverySlot = "Next-Day Delivery: Tomorrow by 09:00 AM";
  } else {
    scheduledDeliverySlot = `Morning Delivery: ${nextOpenShortDate} by 09:00 AM`;
  }

  const adminNote = todaySpecial?.customerNote?.trim() || "";
  const tomorrowNote = (specialSchedules && specialSchedules[tomorrowIST]?.customerNote?.trim()) || "";

  let bannerHeadline = "";
  let bannerDescription = "";
  let badgeText = "";

  if (isSpecialClosedToday) {
    if (isMultiDayHoliday) {
      bannerHeadline = `Shop Closed (${holidayStartShort} – ${holidayEndShort})`;
      const deliveryClause = isDeliverTomorrow
        ? `Your pre-booked order will be delivered tomorrow (${nextOpenShortDate}) at 9:00 AM.`
        : `Your pre-booked order will be delivered on ${nextOpenShortDate} at 9:00 AM.`;
      bannerDescription = adminNote
        ? `${adminNote} ${deliveryClause}`
        : `Shop is closed from ${holidayStartShort} to ${holidayEndShort}. ${deliveryClause}`;
      badgeText = isDeliverTomorrow
        ? `Scheduled: Tomorrow (${nextOpenShortDate}) by 09:00 AM`
        : `Scheduled: ${nextOpenShortDate} by 09:00 AM`;
    } else {
      bannerHeadline = "Store Closed Today for Holiday / Operations";
      bannerDescription = adminNote
        ? `${adminNote} Your pre-booked order will be delivered tomorrow (${nextOpenShortDate}) at 9:00 AM.`
        : `Our fulfilling store is closed today. Pre-booking is open — your order will be delivered tomorrow (${nextOpenShortDate}) at 9:00 AM.`;
      badgeText = "Scheduled: Tomorrow by 09:00 AM";
    }
  } else if (isHolidayAffected && (isSpecialCutoffPassed || isNightAfter8PM)) {
    if (isMultiDayHoliday) {
      bannerHeadline = `Upcoming Shop Holiday (${holidayStartShort} – ${holidayEndShort})`;
      bannerDescription = `Shop is closed from ${holidayStartShort} to ${holidayEndShort}. Your pre-booked order will be delivered on ${nextOpenShortDate} at 9:00 AM.`;
      badgeText = `Scheduled: ${nextOpenShortDate} by 09:00 AM`;
    } else {
      bannerHeadline = `Tomorrow (${holidayStartShort}) Shop is Closed`;
      bannerDescription = tomorrowNote
        ? `${tomorrowNote} Your order will be delivered on ${nextOpenShortDate} at 9:00 AM.`
        : `Tomorrow (${holidayStartShort}) the shop is closed. Pre-booking is open — your order will be delivered on ${nextOpenShortDate} at 9:00 AM.`;
      badgeText = `Scheduled: ${nextOpenShortDate} by 09:00 AM`;
    }
  } else if (isSpecialCutoffPassed) {
    bannerHeadline = `Today's Cutoff Passed (${formatTime12(todaySpecial?.closeTime)})`;
    bannerDescription = adminNote
      ? `${adminNote}. Your order will be prepared fresh and delivered tomorrow morning by 9:00 AM.`
      : `Today's same-day delivery closed at ${formatTime12(todaySpecial?.closeTime)}. Orders placed now will be delivered tomorrow morning by 9:00 AM.`;
    badgeText = "Scheduled: Tomorrow by 09:00 AM";
  } else if (isEarlyMorningBefore8AM) {
    bannerHeadline = "Store Opens at 8:00 AM Today";
    bannerDescription =
      "Store timing is 8:00 AM to 8:00 PM. As you are placing your order early morning before opening, it will be prepared fresh and delivered today by 9:00 AM.";
    badgeText = "Scheduled: Today by 09:00 AM";
  } else {
    bannerHeadline = "Teffes Store Hours: 8:00 AM – 8:00 PM";
    bannerDescription =
      "Store timing is 8:00 AM to 8:00 PM. As you are placing your order after 7:59 PM, it will be delivered tomorrow by 9:00 AM.";
    badgeText = "Scheduled: Tomorrow by 09:00 AM";
  }

  return {
    todayIST,
    tomorrowIST,
    nextOpenDateIST,
    nextOpenShortDate,
    isTomorrowClosed,
    isHolidayAffected,
    isMultiDayHoliday,
    holidayStartIST,
    holidayEndIST,
    holidayStartShort,
    holidayEndShort,
    scheduledDeliverySlot,
    bannerHeadline,
    bannerDescription,
    badgeText,
  };
}
