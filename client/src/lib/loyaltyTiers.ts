export interface LoyaltyTierConfig {
  silverMin: number;
  goldMin: number;
  platinumMin: number;
}

export const DEFAULT_LOYALTY_TIERS: LoyaltyTierConfig = {
  silverMin: 800,
  goldMin: 2000,
  platinumMin: 4000,
};

/**
 * Formats human-readable monthly spend tier label from dynamic thresholds.
 */
export function formatTierSpendRangeLabel(
  tierKey: string,
  cfg: LoyaltyTierConfig = DEFAULT_LOYALTY_TIERS
): string {
  const key = String(tierKey || "").trim().toLowerCase();
  const sMin = Number(cfg?.silverMin) || DEFAULT_LOYALTY_TIERS.silverMin;
  const gMin = Number(cfg?.goldMin) || DEFAULT_LOYALTY_TIERS.goldMin;
  const pMin = Number(cfg?.platinumMin) || DEFAULT_LOYALTY_TIERS.platinumMin;

  switch (key) {
    case "bronze":
      return `Bronze (₹0 - ₹${sMin.toLocaleString("en-IN")}/mo)`;
    case "silver":
      return `Silver (₹${sMin.toLocaleString("en-IN")} - ₹${gMin.toLocaleString("en-IN")}/mo)`;
    case "gold":
      return `Gold (₹${gMin.toLocaleString("en-IN")} - ₹${pMin.toLocaleString("en-IN")}/mo)`;
    case "platinum":
      return `Platinum (≥ ₹${pMin.toLocaleString("en-IN")}/mo)`;
    default:
      return tierKey;
  }
}

/**
 * Visual badge palette for customer loyalty tiers.
 */
export function getLoyaltyTierBadgeStyle(tier?: string): {
  bg: string;
  color: string;
  border: string;
} {
  const normalized = String(tier || "Bronze").trim().toLowerCase();
  switch (normalized) {
    case "platinum":
      return { bg: "#faf5ff", color: "#7e22ce", border: "#d8b4fe" };
    case "gold":
      return { bg: "#fffbeb", color: "#b45309", border: "#fde68a" };
    case "silver":
      return { bg: "#f8fafc", color: "#475569", border: "#cbd5e1" };
    case "bronze":
    default:
      return { bg: "#fff7ed", color: "#9a3412", border: "#fed7aa" };
  }
}
