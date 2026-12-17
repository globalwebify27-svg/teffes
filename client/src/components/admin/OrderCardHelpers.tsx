"use client";

import React, { useState } from "react";

// ─── Visual Order Product Image & Cuts Resolver ────────────────────────────────
export const resolveOrderItemImage = (it: any): string => {
  if (it?.image && typeof it.image === "string" && it.image.trim()) return it.image.trim();
  if (it?.img && typeof it.img === "string" && it.img.trim()) return it.img.trim();
  if (it?.imageUrl && typeof it.imageUrl === "string" && it.imageUrl.trim()) return it.imageUrl.trim();

  const nameLower = String(it?.name || it?.itemName || it?.title || "").toLowerCase();

  // Mutton & Goat
  if (nameLower.includes("mutton") || nameLower.includes("goat") || nameLower.includes("lamb") || nameLower.includes("khasi")) {
    return "https://images.unsplash.com/photo-1603048588665-791ca8aea617?auto=format&fit=crop&w=300&q=80";
  }
  // Prawns & Seafood
  if (nameLower.includes("prawn") || nameLower.includes("shrimp") || nameLower.includes("crab") || nameLower.includes("lobster")) {
    return "https://images.unsplash.com/photo-1565680018434-b513d5e5fd47?auto=format&fit=crop&w=300&q=80";
  }
  // Fish
  if (nameLower.includes("fish") || nameLower.includes("rohu") || nameLower.includes("katla") || nameLower.includes("pomfret") || nameLower.includes("salmon") || nameLower.includes("basa") || nameLower.includes("surmai") || nameLower.includes("hilsa")) {
    return "https://images.unsplash.com/photo-1519708227418-c8fd9a32b7a2?auto=format&fit=crop&w=300&q=80";
  }
  // Eggs
  if (nameLower.includes("egg") || nameLower.includes("anda")) {
    return "https://images.unsplash.com/photo-1582722872445-44dc5f7e3c8f?auto=format&fit=crop&w=300&q=80";
  }
  // Chicken Wings & Lollipop
  if (nameLower.includes("wing") || nameLower.includes("lollipop")) {
    return "https://images.unsplash.com/photo-1567620832903-9fc6debc209f?auto=format&fit=crop&w=300&q=80";
  }
  // Chicken Drumstick, Leg, Tangdi, Ran
  if (nameLower.includes("drumstick") || nameLower.includes("leg") || nameLower.includes("ran") || nameLower.includes("tangdi") || nameLower.includes("thigh")) {
    return "https://images.unsplash.com/photo-1588767763784-48667a421685?auto=format&fit=crop&w=300&q=80";
  }
  // Chicken Boneless, Breast, Tikka Cut, Keema
  if (nameLower.includes("boneless") || nameLower.includes("breast") || nameLower.includes("tikka") || nameLower.includes("keema") || nameLower.includes("cube") || nameLower.includes("fillet")) {
    return "https://images.unsplash.com/photo-1604503468506-a8da13d82791?auto=format&fit=crop&w=300&q=80";
  }

  // General fresh chicken / fresh meat cut
  return "https://images.unsplash.com/photo-1587593810167-a84920ea0781?auto=format&fit=crop&w=300&q=80";
};

export interface OrderDisplayItem {
  name: string;
  quantity: number | string;
  image: string;
  netWeight?: string;
}

export const getOrderDisplayItems = (order: any): OrderDisplayItem[] => {
  if (Array.isArray(order?.items) && order.items.length > 0) {
    return order.items.map((it: any) => ({
      name: it.name || it.itemName || it.title || "Fresh Meat Cut",
      quantity: it.quantity || it.qty || 1,
      image: resolveOrderItemImage(it),
      netWeight: it.netWeight || it.weight || "",
    }));
  }

  const summary = String(order?.itemSummary || "").trim();
  if (summary) {
    const parts = summary.split(",").map((s: string) => s.trim()).filter(Boolean);
    if (parts.length > 0) {
      return parts.map((part: string) => {
        const match = part.match(/^(.*?)(?:\s*[×xX]\s*(\d+))?$/);
        const name = match && match[1] ? match[1].trim() : part;
        const qty = match && match[2] ? parseInt(match[2], 10) : 1;
        return {
          name,
          quantity: qty,
          image: resolveOrderItemImage({ name }),
          netWeight: "",
        };
      });
    }
  }

  return [];
};

// ─── Compact Order Price Variables Breakdown Pills ───────────────────────────
// Shows ONLY tags that directly increase (+Delivery, +Rain, +Tip) or decrease (-Discount) the payable total
export const OrderPriceBreakdownPills = ({ order, align = "right" }: { order: any; align?: "right" | "left" }) => {
  if (!order) return null;

  const isPickup =
    order.fulfillmentType === "pickup" ||
    order.pickupMode === true ||
    order.deliverySlot?.toLowerCase().includes("pickup") ||
    order.customer?.address?.toLowerCase().includes("pickup");

  const tipVal = Number(order.tipAmount ?? order.tip ?? 0);
  const rainVal = Number(order.rainSurgeFee ?? order.rainFee ?? 0);

  let deliveryFeeVal = 0;
  if (!isPickup) {
    if (order.deliveryFee != null && !isNaN(Number(order.deliveryFee))) {
      deliveryFeeVal = Number(order.deliveryFee);
    } else if (order.expressFee != null && !isNaN(Number(order.expressFee))) {
      deliveryFeeVal = Number(order.expressFee);
    }
  }

  const couponDiscount = Number(order.couponDiscount ?? (order.coupon?.discountAmount || 0));
  const manualDiscount = Number(order.manualDiscount || 0);
  const discountVal = Number(order.discountAmount || order.discount || (couponDiscount + manualDiscount) || 0);
  const couponCode = order.couponCode || order.coupon?.code || null;
  const isModified = Boolean(order.isModified || order.modificationReason);

  const hasModifiers = tipVal > 0 || rainVal > 0 || discountVal > 0 || deliveryFeeVal > 0 || isModified;

  // If nothing was added or deducted, show absolutely nothing (zero clutter)
  if (!hasModifiers) return null;

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: align === "right" ? "flex-end" : "flex-start",
        flexWrap: "wrap",
        gap: "4px",
        marginTop: "3px",
        maxWidth: align === "right" ? "300px" : "100%",
        marginLeft: align === "right" ? "auto" : undefined,
      }}
    >
      {/* 1. Added Delivery Fee (ONLY if > 0; never shown if Free) */}
      {!isPickup && deliveryFeeVal > 0 && (
        <span
          title={`Delivery Fee added: +₹${deliveryFeeVal}`}
          style={{
            fontSize: "0.68rem",
            fontWeight: 700,
            color: "#44403c",
            background: "#f5f5f4",
            border: "1px solid #d6d3d1",
            borderRadius: "4px",
            padding: "1px 5px",
            whiteSpace: "nowrap",
          }}
        >
          +₹{deliveryFeeVal} Delivery Fee
        </span>
      )}

      {/* 2. Added Rain Surge Fee (ONLY if > 0) */}
      {rainVal > 0 && (
        <span
          title={`Rain Surge Fee added: +₹${rainVal}`}
          style={{
            fontSize: "0.68rem",
            fontWeight: 700,
            color: "#b45309",
            background: "#fffbeb",
            border: "1px solid #fde68a",
            borderRadius: "4px",
            padding: "1px 5px",
            display: "inline-flex",
            alignItems: "center",
            gap: "2px",
            whiteSpace: "nowrap",
          }}
        >
          <span className="material-symbols-outlined text-[11px] leading-none">rainy</span>
          +₹{rainVal} Rain
        </span>
      )}

      {/* 3. Added Rider Tip (ONLY if > 0) */}
      {tipVal > 0 && (
        <span
          title={`Rider Tip added by customer: +₹${tipVal}`}
          style={{
            fontSize: "0.68rem",
            fontWeight: 700,
            color: "#1d4ed8",
            background: "#eff6ff",
            border: "1px solid #bfdbfe",
            borderRadius: "4px",
            padding: "1px 5px",
            display: "inline-flex",
            alignItems: "center",
            gap: "2px",
            whiteSpace: "nowrap",
          }}
        >
          <span className="material-symbols-outlined text-[11px] leading-none">volunteer_activism</span>
          +₹{tipVal} Tip
        </span>
      )}

      {/* 4. Reduced Discount (Coupon or Store Admin, ONLY if > 0) */}
      {discountVal > 0 && (
        <span
          title={manualDiscount > 0 ? `Store Discount deducted: -₹${discountVal}` : `Coupon Discount deducted: -₹${discountVal}${couponCode ? ` (${couponCode})` : ""}`}
          style={{
            fontSize: "0.68rem",
            fontWeight: 700,
            color: "#15803d",
            background: "#f0fdf4",
            border: "1px solid #bbf7d0",
            borderRadius: "4px",
            padding: "1px 5px",
            display: "inline-flex",
            alignItems: "center",
            gap: "2px",
            whiteSpace: "nowrap",
          }}
        >
          <span className="material-symbols-outlined text-[11px] leading-none">local_offer</span>
          -₹{discountVal} {manualDiscount > 0 ? "Store Discount" : (couponCode ? `Discount (${couponCode})` : "Discount")}
        </span>
      )}

      {/* 5. Revised Order (ONLY if items/weights were adjusted) */}
      {isModified && (
        <span
          title={order.modificationReason ? `Order revised: ${order.modificationReason}` : "Order items/weights modified"}
          style={{
            fontSize: "0.68rem",
            fontWeight: 700,
            color: "#7e22ce",
            background: "#faf5ff",
            border: "1px solid #e9d5ff",
            borderRadius: "4px",
            padding: "1px 5px",
            whiteSpace: "nowrap",
          }}
        >
          Revised
        </span>
      )}
    </div>
  );
};

// ─── Shared Admin Dashboard UI Pieces ─────────────────────────────────────────
export const AdminKPICard = ({
  icon,
  label,
  value,
  sub,
  color = "#941717",
  onClick,
  hasInfo = false,
  infoText = "",
}: {
  icon: string;
  label: string;
  value: string;
  sub: string;
  color?: string;
  onClick?: () => void;
  hasInfo?: boolean;
  infoText?: string;
}) => {
  const [hovered, setHovered] = useState(false);
  const [active, setActive] = useState(false);

  const trendMatch = String(sub || "").match(/^[↑↓]\s*[\d.]+%?/);
  const trend = trendMatch ? trendMatch[0] : null;
  const cleanSub = trend ? String(sub || "").replace(trend, "").trim() : String(sub || "");

  return (
    <div
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => {
        setHovered(false);
        setActive(false);
      }}
      onMouseDown={() => setActive(true)}
      onMouseUp={() => setActive(false)}
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={(e) => {
        if (onClick && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onClick();
        }
      }}
      style={{
        position: "relative",
        background: "linear-gradient(145deg, #ffffff 0%, #fcfaf7 100%)",
        borderRadius: "16px",
        padding: "14px 16px",
        cursor: onClick ? "pointer" : "default",
        userSelect: "none",
        outline: "none",
        transform: active
          ? "translateY(2px) scale(0.985)"
          : hovered
            ? "translateY(-4px) scale(1.015)"
            : "translateY(0) scale(1)",
        boxShadow: hovered
          ? `0 16px 28px -6px ${color}24, 0 8px 14px -4px rgba(0,0,0,0.05), inset 2px 2px 4px rgba(255,255,255,0.95), inset -2px -2px 6px rgba(0,0,0,0.03)`
          : `0 8px 18px -6px rgba(0,0,0,0.05), 0 3px 8px -2px rgba(0,0,0,0.03), inset 2px 2px 4px rgba(255,255,255,0.95), inset -2px -2px 6px rgba(0,0,0,0.03)`,
        border: `1.5px solid ${hovered ? color + "45" : "#ede8e0"}`,
        transition: "all 240ms cubic-bezier(0.34, 1.56, 0.64, 1)",
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        minHeight: "112px",
      }}
    >
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height: "3px",
          background: `linear-gradient(90deg, ${color} 0%, ${color}60 100%)`,
          opacity: hovered ? 1 : 0.75,
          transition: "opacity 200ms ease",
        }}
      />

      <div
        style={{
          position: "absolute",
          right: "-6px",
          bottom: "-10px",
          color,
          opacity: hovered ? 0.08 : 0.035,
          pointerEvents: "none",
          userSelect: "none",
          transform: hovered ? "scale(1.1) rotate(-5deg)" : "scale(1) rotate(0deg)",
          transition: "all 300ms ease",
        }}
      >
        <span className="material-symbols-outlined text-[72px]">{icon}</span>
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: "10px",
          position: "relative",
          zIndex: 1,
        }}
      >
        <div
          style={{
            width: "38px",
            height: "38px",
            borderRadius: "11px",
            background: `linear-gradient(135deg, ${color}18 0%, ${color}08 100%)`,
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            boxShadow: `inset 2px 2px 4px rgba(255,255,255,0.8), inset -2px -2px 4px ${color}20`,
            border: `1px solid ${color}30`,
            transform: hovered ? "scale(1.08) rotate(3deg)" : "scale(1) rotate(0deg)",
            transition: "transform 260ms cubic-bezier(0.34, 1.56, 0.64, 1)",
          }}
        >
          <span
            className="material-symbols-outlined text-[20px]"
            style={{ color, display: "block", lineHeight: 1 }}
          >
            {icon}
          </span>
        </div>

        <div
          style={{
            textAlign: "right",
            fontSize: "1.45rem",
            fontWeight: 800,
            color,
            fontFamily: "Outfit, sans-serif",
            lineHeight: 1,
            letterSpacing: "-0.02em",
          }}
        >
          {value}
        </div>
      </div>

      <div style={{ position: "relative", zIndex: 1, marginTop: "auto" }}>
        <div
          style={{
            fontSize: "0.82rem",
            fontWeight: 700,
            color: "#2b251e",
            letterSpacing: "-0.01em",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
            display: "flex",
            alignItems: "center",
            gap: "5px",
          }}
          title={infoText || label}
        >
          <span>{label}</span>
          {(hasInfo || infoText) && (
            <span
              className="material-symbols-outlined text-[13px] text-gray-400 hover:text-gray-700 cursor-help"
              style={{ display: "inline-block", verticalAlign: "middle" }}
              title={infoText || label}
            >
              info
            </span>
          )}
        </div>

        <div
          style={{
            fontSize: "0.7rem",
            color: "#73695b",
            marginTop: "3px",
            fontWeight: 500,
            lineHeight: 1.3,
            display: "flex",
            alignItems: "center",
            flexWrap: "nowrap",
            gap: "4px",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
          title={sub}
        >
          {trend && (
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                padding: "1px 5px",
                borderRadius: "5px",
                fontSize: "0.66rem",
                fontWeight: 700,
                background: trend.startsWith("↑") ? "#ecfdf5" : "#fef2f2",
                color: trend.startsWith("↑") ? "#059669" : "#dc2626",
                border: `1px solid ${trend.startsWith("↑") ? "#a7f3d0" : "#fecaca"}`,
                flexShrink: 0,
              }}
            >
              {trend}
            </span>
          )}
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {cleanSub}
          </span>
        </div>
      </div>
    </div>
  );
};

export const AdminSectionTitle = ({ title, sub }: { title: string; sub?: string }) => (
  <div style={{ margin: "20px 0 12px 0" }}>
    <h2 style={{ fontSize: "1.05rem", fontWeight: 700, color: "#171410", margin: 0 }}>{title}</h2>
    {sub && <p style={{ color: "#73695b", fontSize: "0.78rem", marginTop: "2px" }}>{sub}</p>}
  </div>
);

export const AdminStatusBadge = ({ label, color }: { label: string; color: string }) => (
  <span
    style={{
      background: color + "20",
      color,
      fontSize: "0.72rem",
      fontWeight: 700,
      padding: "3px 10px",
      borderRadius: "99px",
      border: `1px solid ${color}40`,
      whiteSpace: "nowrap",
    }}
  >
    {label}
  </span>
);

export const formatOrderDateTime = (dateStr: any): string => {
  if (!dateStr) return "";
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return String(dateStr);
  const day = String(d.getDate()).padStart(2, "0");
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const year = d.getFullYear();
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: true });
  return `${day}/${month}/${year}, ${time}`;
};

export const TEFFES_PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=com.teffes.com";

export const buildPlayStoreReviewWaUrl = (
  rawPhone: string | number | undefined | null,
  customerName?: string | null,
  orderId?: string | null
): string => {
  const digits = String(rawPhone || "").replace(/\D/g, "");
  if (digits.length < 10) return "";
  const waPhone =
    digits.length === 10
      ? `91${digits}`
      : digits.length === 11 && digits.startsWith("0")
      ? `91${digits.slice(1)}`
      : digits;
  const cleanName = String(customerName || "").trim() || "Customer";
  const orderPart = orderId ? ` for your order #${orderId}` : "";
  const message = [
    `Hello ${cleanName}, thank you for ordering from TeFFe's${orderPart}!`,
    `We hope you loved our fresh quality & delivery. Could you please take 10 seconds to rate our app on Google Play Store? Your feedback means a lot to us:`,
    TEFFES_PLAY_STORE_URL,
  ].join("\n\n");
  return `https://wa.me/${waPhone}?text=${encodeURIComponent(message)}`;
};
