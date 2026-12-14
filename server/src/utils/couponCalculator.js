/**
 * Authoritative Coupon Calculator (Pure Cloud Firestore Backend)
 * 100% Zero MongoDB dependency - Fully migrated to Google Cloud Firestore
 */

const { getUserOrders } = require('../services/firestore/order.firestore.service');
const { calculateCustomerMonthlyTier } = require('./tierCalculator');

/**
 * Helper to check if a coupon date has passed
 */
const isCouponExpired = (validTill) => {
  if (!validTill) return false;
  const parsed = new Date(validTill);
  if (!isNaN(parsed.getTime())) {
    const endOfDay = new Date(parsed);
    endOfDay.setHours(23, 59, 59, 999);
    return endOfDay < new Date();
  }
  return false;
};

/**
 * Helper to check if a coupon is not yet active
 */
const isCouponFuture = (validFrom) => {
  if (!validFrom) return false;
  const parsed = new Date(validFrom);
  if (!isNaN(parsed.getTime())) {
    return parsed > new Date();
  }
  return false;
};

/**
 * Returns true if an order counts toward customer coupon usage / first-order checks.
 * Excludes Cancelled, Rejected, and Failed online payment orders.
 */
const isOrderCountedForCouponStats = (order) => {
  if (!order) return false;
  return (
    order.status !== 'Cancelled' &&
    order.status !== 'Rejected' &&
    order.paymentStatus !== 'Failed'
  );
};

/**
 * Resolves the applicable standard delivery fee waived by a `free_delivery` coupon.
 * Returns 0 if the order is Store Pickup or already meets the store's free delivery threshold.
 */
const resolveApplicableDeliveryFee = (orderAmount, context = {}) => {
  if (context.isPickup === true || context.pickupMode === true) {
    return 0;
  }
  if (
    context.deliveryFee !== undefined &&
    context.deliveryFee !== null &&
    !isNaN(Number(context.deliveryFee))
  ) {
    return Math.max(0, Number(context.deliveryFee));
  }
  const threshold =
    context.freeDeliveryThreshold !== undefined && !isNaN(Number(context.freeDeliveryThreshold))
      ? Number(context.freeDeliveryThreshold)
      : 399;
  const standardFee =
    context.storeDeliveryFee !== undefined && !isNaN(Number(context.storeDeliveryFee))
      ? Number(context.storeDeliveryFee)
      : 40;
  return Number(orderAmount) >= threshold ? 0 : Math.max(0, standardFee);
};

/**
 * Calculate the authoritative discount amount based on order amount, coupon parameters, and delivery context.
 * Never allows discount to make payable amount negative.
 */
const calculateDiscount = (coupon, orderAmount, context = {}) => {
  if (!coupon || !orderAmount || orderAmount <= 0) return 0;

  const value = Number(coupon.discountValue) || 0;
  let discount = 0;

  if (coupon.discountType === 'percentage') {
    discount = Math.round((orderAmount * value) / 100);
    const maxCap = Number(coupon.maxDiscountAmount);
    if (maxCap && maxCap > 0) {
      discount = Math.min(discount, maxCap);
    }
    return Math.min(Math.max(0, discount), orderAmount);
  }

  if (coupon.discountType === 'free_delivery') {
    return resolveApplicableDeliveryFee(orderAmount, context);
  }

  discount = value;
  return Math.min(Math.max(0, discount), orderAmount);
};

/**
 * Full backend coupon validation against business rules.
 */
const validateCouponEligibility = async (coupon, orderAmount, user = null, context = {}) => {
  if (!coupon) {
    return { isValid: false, error: 'Coupon not found.' };
  }

  // 1. Active status check
  if (coupon.isActive === false || coupon.status === 'Paused') {
    return { isValid: false, error: 'Coupon is currently inactive.' };
  }

  // 2. Future date check
  if (isCouponFuture(coupon.validFrom)) {
    return { isValid: false, error: 'Coupon is not active yet.' };
  }

  // 3. Expiration check
  if (isCouponExpired(coupon.validTill) || coupon.status === 'Expired') {
    return { isValid: false, error: 'Coupon has expired.' };
  }

  // 4. Minimum order amount check
  const minRequired = coupon.minOrderAmount !== undefined ? coupon.minOrderAmount : (coupon.minOrder || 0);
  if (orderAmount < minRequired) {
    return { isValid: false, error: `Minimum order amount is ₹${minRequired}.` };
  }

  // 5. Total usage limit check (including active payment gateway reservations)
  const usageLimit = Number(coupon.usageLimit);
  const currentUsage = Number(coupon.usageCount || coupon.used || 0);
  const activeReservations = Math.max(0, Number(context.activeReservationsCount) || 0);
  if (usageLimit && usageLimit > 0 && currentUsage + activeReservations >= usageLimit) {
    return { isValid: false, error: 'Coupon usage limit has been reached.' };
  }

  // 6. Free delivery applicability check (cannot subtract delivery fee if delivery is already ₹0 / Pickup)
  if (coupon.discountType === 'free_delivery') {
    if (context.isPickup === true || context.pickupMode === true) {
      return { isValid: false, error: 'Free delivery coupon is not applicable for Store Pickup orders.' };
    }
    const applicableDeliveryFee = resolveApplicableDeliveryFee(orderAmount, context);
    if (applicableDeliveryFee <= 0) {
      return { isValid: false, error: 'Your cart already qualifies for Free Delivery!' };
    }
  }

  // 7. First order only & Per-user limit checks
  const allowUnlimitedPerUser =
    coupon.allowMultipleUsesPerUser === true &&
    (coupon.perUserLimit === undefined || coupon.perUserLimit === null || Number(coupon.perUserLimit) <= 0);
  const rawPerUser = Number(coupon.perUserLimit);
  const effectivePerUserLimit = allowUnlimitedPerUser
    ? Infinity
    : Number.isFinite(rawPerUser) && rawPerUser > 0
      ? rawPerUser
      : 1;

  if (coupon.firstOrderOnly && (!user || (!user._id && !user.id))) {
    return { isValid: false, error: 'This coupon is valid only for your first order. Please login to apply.' };
  }

  if (user && (user._id || user.id)) {
    const userId = String(user._id || user.id);
    const userOrders = await getUserOrders(userId);
    const countedOrders = (userOrders || []).filter(isOrderCountedForCouponStats);

    if (coupon.firstOrderOnly && countedOrders.length > 0) {
      return { isValid: false, error: 'This coupon is valid only for your first order.' };
    }

    if (Number.isFinite(effectivePerUserLimit)) {
      const userUsedCount = countedOrders.filter(
        (o) => o.couponCode === coupon.code || o.coupon?.code === coupon.code
      ).length;
      if (userUsedCount >= effectivePerUserLimit) {
        return {
          isValid: false,
          error:
            effectivePerUserLimit === 1
              ? 'You have already used this coupon.'
              : `You have already used this coupon ${userUsedCount} times (limit: ${effectivePerUserLimit}).`,
        };
      }
    }
  }

  // 8. Monthly Loyalty Tier eligibility check
  const rawTargetTiers = Array.isArray(coupon.targetTiers)
    ? coupon.targetTiers.map((t) => String(t).toLowerCase().trim())
    : (coupon.targetTier ? [String(coupon.targetTier).toLowerCase().trim()] : ['general']);

  const isGeneral = rawTargetTiers.length === 0 || rawTargetTiers.includes('general');

  if (!isGeneral) {
    if (!user || (!user._id && !user.id)) {
      const allowedStr = rawTargetTiers.map((t) => t.charAt(0).toUpperCase() + t.slice(1)).join(' / ');
      return {
        isValid: false,
        error: `This coupon is exclusively reserved for ${allowedStr} tier members. Please login to apply.`,
      };
    }

    const { tier: customerTier } = await calculateCustomerMonthlyTier(user);
    if (!rawTargetTiers.includes(customerTier.toLowerCase())) {
      const allowedStr = rawTargetTiers.map((t) => t.charAt(0).toUpperCase() + t.slice(1)).join(' & ');
      return {
        isValid: false,
        error: `This exclusive offer is reserved for ${allowedStr} tier members. Your current monthly tier is ${customerTier}.`,
      };
    }
  }

  // 9. Calculate authoritative discount
  const discount = calculateDiscount(coupon, orderAmount, context);

  return {
    isValid: true,
    discount,
  };
};

module.exports = {
  isCouponExpired,
  isCouponFuture,
  isOrderCountedForCouponStats,
  resolveApplicableDeliveryFee,
  calculateDiscount,
  validateCouponEligibility,
};
