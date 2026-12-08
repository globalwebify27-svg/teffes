/**
 * Non-blocking Google Tag Manager (dataLayer) & GA4 (gtag) purchase helper.
 * Strictly passes transaction_id, value, and currency ('INR') without affecting checkout.
 */

declare global {
  interface Window {
    dataLayer?: any[];
    gtag?: (...args: any[]) => void;
  }
}

export interface GaPurchasePayload {
  transactionId: string;
  value: number;
  currency?: string;
}

const PENDING_GA_PURCHASE_KEY = "pendingGaPurchase";
const SENT_GA_PREFIX = "ga_purchase_sent_";

/**
 * Fires a browser-side `purchase` event to both GTM dataLayer and gtag cleanly.
 * Deduplicated per transactionId within the browser session and never throws.
 */
export const trackGaPurchase = ({
  transactionId,
  value,
  currency = "INR",
}: GaPurchasePayload): boolean => {
  try {
    if (typeof window === "undefined") return false;
    const cleanId = String(transactionId || "").trim();
    if (!cleanId) return false;

    const sentKey = `${SENT_GA_PREFIX}${cleanId}`;
    try {
      if (sessionStorage.getItem(sentKey) === "1") return false;
      sessionStorage.setItem(sentKey, "1");
    } catch {
      // Ignore sessionStorage restrictions (e.g. private browsing)
    }

    const rawVal = Number(value);
    const cleanValue =
      Number.isFinite(rawVal) && rawVal >= 0
        ? Math.round(rawVal * 100) / 100
        : 0;
    const cleanCurrency = String(currency || "INR").trim() || "INR";

    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({ ecommerce: null });
    window.dataLayer.push({
      event: "purchase",
      transaction_id: cleanId,
      value: cleanValue,
      currency: cleanCurrency,
      ecommerce: {
        transaction_id: cleanId,
        value: cleanValue,
        currency: cleanCurrency,
      },
    });

    if (typeof window.gtag === "function") {
      window.gtag("event", "purchase", {
        transaction_id: cleanId,
        value: cleanValue,
        currency: cleanCurrency,
      });
    }

    return true;
  } catch {
    return false;
  }
};

/**
 * Queues a purchase payload across a full-page redirect (window.location.href)
 * so the destination page fires it cleanly without being aborted by navigation.
 */
export const queueGaPurchase = (payload: GaPurchasePayload): void => {
  try {
    if (typeof window === "undefined") return;
    if (!payload?.transactionId) return;
    sessionStorage.setItem(PENDING_GA_PURCHASE_KEY, JSON.stringify(payload));
  } catch {
    // Non-blocking
  }
};

/**
 * Flushes any queued purchase event after landing on the confirmation screen.
 */
export const flushQueuedGaPurchase = (): boolean => {
  try {
    if (typeof window === "undefined") return false;
    const raw = sessionStorage.getItem(PENDING_GA_PURCHASE_KEY);
    if (!raw) return false;
    sessionStorage.removeItem(PENDING_GA_PURCHASE_KEY);
    const parsed = JSON.parse(raw) as GaPurchasePayload;
    return trackGaPurchase(parsed);
  } catch {
    return false;
  }
};
