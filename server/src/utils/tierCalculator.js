/**
 * Customer Loyalty Tier Calculator based on Current Calendar Month Spend.
 * Reads configurable tier spend thresholds dynamically from Firestore `site_settings`.
 */

const { getUserOrders } = require('../services/firestore/order.firestore.service');
const { queryDocs } = require('../lib/firestore');
const {
  DEFAULT_LOYALTY_TIERS,
  sanitizeLoyaltyTiers,
  getLoyaltyTierConfig,
} = require('../services/firestore/siteSettings.firestore.service');

const buildTierThresholds = (tierConfig = DEFAULT_LOYALTY_TIERS) => {
  const cfg = sanitizeLoyaltyTiers(tierConfig, DEFAULT_LOYALTY_TIERS);
  return {
    BRONZE: { name: 'Bronze', minSpend: 0, maxSpend: cfg.silverMin },
    SILVER: { name: 'Silver', minSpend: cfg.silverMin, maxSpend: cfg.goldMin },
    GOLD: { name: 'Gold', minSpend: cfg.goldMin, maxSpend: cfg.platinumMin },
    PLATINUM: { name: 'Platinum', minSpend: cfg.platinumMin, maxSpend: Infinity },
  };
};

const TIER_THRESHOLDS = buildTierThresholds(DEFAULT_LOYALTY_TIERS);

/**
 * Returns the start date of the current calendar month in ISO string format (e.g. 2026-10-01T00:00:00.000Z)
 */
const getCurrentMonthStart = (referenceDate = new Date()) => {
  const d = new Date(referenceDate);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1, 0, 0, 0, 0)).toISOString();
};

/**
 * Determines loyalty tier from monthly spend amount and dynamic tier config.
 */
const determineTierFromSpend = (monthlySpend = 0, tierConfig = DEFAULT_LOYALTY_TIERS) => {
  const cfg = sanitizeLoyaltyTiers(tierConfig, DEFAULT_LOYALTY_TIERS);
  const amount = Number(monthlySpend) || 0;
  if (amount >= cfg.platinumMin) return 'Platinum';
  if (amount >= cfg.goldMin) return 'Gold';
  if (amount >= cfg.silverMin) return 'Silver';
  return 'Bronze';
};

/**
 * Computes full loyalty tier summary synchronously from monthly spend + dynamic tier config.
 */
const getTierSummaryForSpend = (monthlySpend = 0, tierConfig = DEFAULT_LOYALTY_TIERS) => {
  const cfg = sanitizeLoyaltyTiers(tierConfig, DEFAULT_LOYALTY_TIERS);
  const roundedMonthlySpend = Math.round((Number(monthlySpend) || 0) * 100) / 100;
  const tier = determineTierFromSpend(roundedMonthlySpend, cfg);

  let nextTier = null;
  let spendNeededForNextTier = 0;

  if (tier === 'Bronze') {
    nextTier = 'Silver';
    spendNeededForNextTier = Math.max(0, cfg.silverMin - roundedMonthlySpend);
  } else if (tier === 'Silver') {
    nextTier = 'Gold';
    spendNeededForNextTier = Math.max(0, cfg.goldMin - roundedMonthlySpend);
  } else if (tier === 'Gold') {
    nextTier = 'Platinum';
    spendNeededForNextTier = Math.max(0, cfg.platinumMin - roundedMonthlySpend);
  }

  return {
    monthlySpend: roundedMonthlySpend,
    tier,
    nextTier,
    spendNeededForNextTier: Math.round(spendNeededForNextTier * 100) / 100,
    monthStart: getCurrentMonthStart(),
    thresholds: cfg,
  };
};

/**
 * Calculate customer monthly spend and tier dynamically from Firestore settings + orders.
 */
const calculateCustomerMonthlyTier = async (user, overrideTierConfig = null) => {
  const tierConfig = overrideTierConfig
    ? sanitizeLoyaltyTiers(overrideTierConfig, DEFAULT_LOYALTY_TIERS)
    : await getLoyaltyTierConfig();

  if (!user) {
    return getTierSummaryForSpend(0, tierConfig);
  }

  const userId = String(user.id || user._id || user.firebaseUid || '').trim();
  const rawPhone = String(user.phone || '').replace(/\D/g, '').slice(-10);

  // Fetch customer orders
  let orders = [];
  if (userId) {
    orders = await getUserOrders(userId);
  }

  // Also query by phone if customer phone exists to capture all guest or cross-session orders
  if (rawPhone) {
    const [phoneOrdersWithCode, phoneOrdersPlain] = await Promise.all([
      queryDocs('orders', (ref) => ref.where('customer.phone', '==', `+91${rawPhone}`)).catch(() => []),
      queryDocs('orders', (ref) => ref.where('customer.phone', '==', rawPhone)).catch(() => []),
    ]);

    const combined = [...orders, ...phoneOrdersWithCode, ...phoneOrdersPlain];
    const seen = new Set();
    orders = combined.filter((o) => {
      const id = o.orderId || o.id || o._id;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  }

  const monthStart = getCurrentMonthStart();

  // Filter valid completed/active orders within current calendar month
  const monthlyOrders = orders.filter((o) => {
    if (o.isTest) return false;
    if (o.status === 'Cancelled' || o.status === 'Rejected' || o.paymentStatus === 'Failed') return false;
    const orderDate = o.createdAt || '';
    return orderDate >= monthStart;
  });

  const monthlySpend = monthlyOrders.reduce((sum, o) => {
    const amt = Number(o.amount != null ? o.amount : o.totalAmount) || 0;
    return sum + amt;
  }, 0);

  return getTierSummaryForSpend(monthlySpend, tierConfig);
};

module.exports = {
  TIER_THRESHOLDS,
  buildTierThresholds,
  getCurrentMonthStart,
  determineTierFromSpend,
  getTierSummaryForSpend,
  calculateCustomerMonthlyTier,
};
