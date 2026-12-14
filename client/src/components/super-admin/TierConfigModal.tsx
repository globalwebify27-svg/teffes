"use client";

import React, { useState, useEffect } from "react";
import api from "@/lib/api";
import { toast } from "@/lib/toast";
import { DEFAULT_LOYALTY_TIERS, LoyaltyTierConfig } from "@/lib/loyaltyTiers";

interface TierConfigModalProps {
  isOpen: boolean;
  initialConfig: LoyaltyTierConfig;
  onClose: () => void;
  onSaved: (updated: LoyaltyTierConfig) => void;
}

/**
 * Shared modal for Super Admin to configure monthly spend boundaries
 * for Bronze, Silver, Gold, and Platinum customer loyalty tiers.
 */
export default function TierConfigModal({
  isOpen,
  initialConfig,
  onClose,
  onSaved,
}: TierConfigModalProps) {
  const [silverMin, setSilverMin] = useState<string>(String(initialConfig.silverMin));
  const [goldMin, setGoldMin] = useState<string>(String(initialConfig.goldMin));
  const [platinumMin, setPlatinumMin] = useState<string>(String(initialConfig.platinumMin));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (isOpen) {
      setSilverMin(String(initialConfig?.silverMin || DEFAULT_LOYALTY_TIERS.silverMin));
      setGoldMin(String(initialConfig?.goldMin || DEFAULT_LOYALTY_TIERS.goldMin));
      setPlatinumMin(String(initialConfig?.platinumMin || DEFAULT_LOYALTY_TIERS.platinumMin));
      setError("");
    }
  }, [isOpen, initialConfig]);

  if (!isOpen) return null;

  const sVal = Number(silverMin);
  const gVal = Number(goldMin);
  const pVal = Number(platinumMin);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    if (!Number.isFinite(sVal) || sVal <= 0) {
      setError("Silver threshold must be greater than ₹0.");
      return;
    }
    if (!Number.isFinite(gVal) || gVal <= sVal) {
      setError("Gold threshold must be strictly greater than Silver threshold.");
      return;
    }
    if (!Number.isFinite(pVal) || pVal <= gVal) {
      setError("Platinum threshold must be strictly greater than Gold threshold.");
      return;
    }

    setSaving(true);
    try {
      const res = await api.put<{ success: boolean; loyaltyTiers: LoyaltyTierConfig; message?: string }>(
        "/super-admin/tier-settings",
        {
          silverMin: Math.round(sVal),
          goldMin: Math.round(gVal),
          platinumMin: Math.round(pVal),
        }
      );
      if (res.data?.success && res.data.loyaltyTiers) {
        toast.success("Customer loyalty tier thresholds updated across platform.", "Tiers Updated");
        onSaved(res.data.loyaltyTiers);
        onClose();
      } else {
        setError(res.data?.message || "Failed to update tier thresholds.");
      }
    } catch (err: any) {
      setError(err.response?.data?.message || "Failed to update tier thresholds.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.55)",
        backdropFilter: "blur(3px)",
        display: "flex",
        justifyContent: "center",
        alignItems: "center",
        zIndex: 1100,
        padding: "16px",
      }}
    >
      <div
        style={{
          background: "#fff",
          borderRadius: "18px",
          padding: "24px",
          width: "100%",
          maxWidth: "480px",
          boxShadow: "0 12px 35px rgba(0,0,0,0.18)",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "14px" }}>
          <h3 style={{ margin: 0, fontSize: "1.15rem", fontWeight: 800, color: "#171410", display: "flex", alignItems: "center", gap: "8px" }}>
            <span className="material-symbols-outlined text-[22px]" style={{ color: "#941717" }}>workspace_premium</span>
            Configure Monthly Loyalty Tier Ranges
          </h3>
          <button
            type="button"
            onClick={onClose}
            style={{ background: "none", border: "none", cursor: "pointer", color: "#73695b" }}
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        <p style={{ fontSize: "0.78rem", color: "#574e43", marginBottom: "16px", lineHeight: 1.45 }}>
          Customer tiers are calculated automatically from their current calendar-month spend. Changes apply immediately to Customers, Coupons, and Promotional Pop-ups.
        </p>

        {error && (
          <div style={{ background: "#fef2f2", border: "1px solid #fecaca", color: "#dc2626", padding: "10px 12px", borderRadius: "8px", fontSize: "0.8rem", fontWeight: 700, marginBottom: "14px" }}>
            {error}
          </div>
        )}

        <form onSubmit={handleSave} style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <div style={{ padding: "10px 12px", borderRadius: "10px", background: "#fff7ed", border: "1px solid #fed7aa", fontSize: "0.8rem", color: "#9a3412", fontWeight: 700 }}>
            Bronze Tier: ₹0 up to &lt; ₹{Number.isFinite(sVal) && sVal > 0 ? sVal.toLocaleString("en-IN") : "—"}/month
          </div>

          <div>
            <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#2b251e", marginBottom: "4px" }}>
              Silver Starts At (₹/month) *
            </label>
            <input
              type="number"
              min={1}
              value={silverMin}
              onChange={(e) => setSilverMin(e.target.value)}
              style={{ width: "100%", padding: "9px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", fontSize: "0.9rem", boxSizing: "border-box" }}
            />
            <span style={{ fontSize: "0.72rem", color: "#73695b" }}>
              Silver Range: ₹{Number.isFinite(sVal) ? sVal.toLocaleString("en-IN") : "—"} to &lt; ₹{Number.isFinite(gVal) ? gVal.toLocaleString("en-IN") : "—"}/mo
            </span>
          </div>

          <div>
            <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#2b251e", marginBottom: "4px" }}>
              Gold Starts At (₹/month) *
            </label>
            <input
              type="number"
              min={2}
              value={goldMin}
              onChange={(e) => setGoldMin(e.target.value)}
              style={{ width: "100%", padding: "9px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", fontSize: "0.9rem", boxSizing: "border-box" }}
            />
            <span style={{ fontSize: "0.72rem", color: "#73695b" }}>
              Gold Range: ₹{Number.isFinite(gVal) ? gVal.toLocaleString("en-IN") : "—"} to &lt; ₹{Number.isFinite(pVal) ? pVal.toLocaleString("en-IN") : "—"}/mo
            </span>
          </div>

          <div>
            <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#2b251e", marginBottom: "4px" }}>
              Platinum Starts At (₹/month) *
            </label>
            <input
              type="number"
              min={3}
              value={platinumMin}
              onChange={(e) => setPlatinumMin(e.target.value)}
              style={{ width: "100%", padding: "9px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", fontSize: "0.9rem", boxSizing: "border-box" }}
            />
            <span style={{ fontSize: "0.72rem", color: "#73695b" }}>
              Platinum Range: ≥ ₹{Number.isFinite(pVal) ? pVal.toLocaleString("en-IN") : "—"}/mo
            </span>
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: "10px", marginTop: "8px" }}>
            <button
              type="button"
              onClick={onClose}
              style={{ padding: "8px 16px", borderRadius: "8px", border: "1px solid #d1cbbf", background: "#fff", color: "#423b32", fontWeight: 700, fontSize: "0.82rem", cursor: "pointer" }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              style={{ padding: "8px 18px", borderRadius: "8px", border: "none", background: saving ? "#94a3b8" : "#941717", color: "#fff", fontWeight: 700, fontSize: "0.82rem", cursor: saving ? "not-allowed" : "pointer" }}
            >
              {saving ? "Saving..." : "Save Tier Ranges"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
