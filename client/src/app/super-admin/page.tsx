"use client";

import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { useRouter } from "next/navigation";
import { getStoredUser, clearAuth } from "@/lib/auth";
import type { User } from "@/lib/auth";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faPowerOff,
  faStar,
  faTicket,
  faStore,
  faUserTie,
  faMotorcycle,
  faPen,
  faTriangleExclamation,
  faCircleInfo,
  faCrown,
  faEye,
  faEyeSlash,
} from "@fortawesome/free-solid-svg-icons";
import api from "@/lib/api";
import axios from "axios";
import { toast } from "@/lib/toast";
import { isYouTubeUrl, getYouTubeThumbnailUrl } from "@/lib/videoUtils";
import ChangePasswordModal from "@/components/common/ChangePasswordModal";
import SuperAdminInventoryLogsTab from "@/components/super-admin/InventoryLogsTab";
import PromotionalPopupsTab from "@/components/super-admin/PromotionalPopupsTab";
import Pagination from "@/components/common/Pagination";
import PaymentsLedgerTab from "@/components/admin/PaymentsLedgerTab";
import CustomerOrderHistoryModal from "@/components/admin/CustomerOrderHistoryModal";
import RiderApkCard from "@/components/admin/RiderApkCard";
import { OrderPriceBreakdownPills } from "@/components/admin/OrderCardHelpers";
import DashboardOrdersOverview from "@/components/admin/DashboardOrdersOverview";
import ProductFilterBar, {
  filterAdminProducts,
  StockFilterValue,
} from "@/components/admin/ProductFilterBar";
import TierConfigModal from "@/components/super-admin/TierConfigModal";
import AdminTrackRiderModal, { TrackRiderTarget } from "@/components/store-admin/AdminTrackRiderModal";
import {
  DEFAULT_LOYALTY_TIERS,
  formatTierSpendRangeLabel,
  getLoyaltyTierBadgeStyle,
  LoyaltyTierConfig,
} from "@/lib/loyaltyTiers";

// ─── Icon helpers ──────────────────────────────────────────────────────────────
const Icon = ({ emoji, size = "1.2rem" }: { emoji: string; size?: string }) => (
  <span style={{ fontSize: size, lineHeight: 1, display: "inline-block" }}>{emoji}</span>
);

// ─── Sidebar navigation items ──────────────────────────────────────────────────
const TABS = [
  { key: "dashboard", label: "Dashboard", icon: "dashboard", sub: "Live metrics and performance overview across all Ranchi stores" },
  { key: "stores", label: "Stores", icon: "storefront", sub: "Manage physical store hubs, active branches, and operational radii" },
  { key: "store-admins", label: "Store Admins", icon: "admin_panel_settings", sub: "Manage store managers, assignments, and credential access" },
  { key: "products", label: "Products", icon: "restaurant", sub: "Master meat and seafood catalog across all Teffes branches" },
  { key: "categories", label: "Categories", icon: "category", sub: "Product categories displayed live on mobile apps and website" },
  { key: "orders", label: "All Orders", icon: "local_shipping", sub: "Consolidated platform-wide orders placed across all store branches" },
  { key: "inventory-logs", label: "Inventory Logs", icon: "history", sub: "Platform-wide audit trail of fresh stock, thawing, and waste movements" },
  { key: "riders", label: "Riders", icon: "two_wheeler", sub: "Manage delivery fleet, assigned hubs, and vehicle details" },
  { key: "customers", label: "Customers", icon: "group", sub: "Registered customer directory and order history across Ranchi" },
  { key: "coupons", label: "Coupons & Offers", icon: "sell", sub: "Platform promo engine for discount codes, first-order deals, and banners" },
  { key: "banners", label: "Hero Banners", icon: "view_carousel", sub: "Promotional hero carousels and marketing banners on the home screen" },
  { key: "popups", label: "Promotional Pop-ups", icon: "campaign", sub: "Marketing alerts, modal pop-ups, and targeted announcements for storefront" },
  { key: "seo", label: "Homepage SEO", icon: "travel_explore", sub: "Search engine metadata, Open Graph tags, canonical URL, and JSON-LD structured data" },
  { key: "payments", label: "Payments & Accounting", icon: "payments", sub: "Platform earnings, payment reconciliation, and transaction export" },
];

// ─── Reusable UI pieces ────────────────────────────────────────────────────────
const KPICard = ({
  icon,
  label,
  value,
  sub,
  color = "#941717",
  onClick,
}: {
  icon: string;
  label: string;
  value: string;
  sub: string;
  color?: string;
  onClick?: () => void;
}) => {
  const [hovered, setHovered] = useState(false);
  const [active, setActive] = useState(false);

  // Helper to extract clean trend (e.g., "↑ 18%")
  const trendMatch = sub.match(/^[↑↓]\s*[\d.]+%?/);
  const trend = trendMatch ? trendMatch[0] : null;
  const cleanSub = trend ? sub.replace(trend, "").trim() : sub;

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
      {/* Top decorative accent pill */}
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

      {/* Decorative Faint Watermark Icon in background right corner */}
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

      {/* Header Row: Left Icon Pod + Right Big Metric Value */}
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
        {/* Left: Clay Icon Pod */}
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

        {/* Right: Big Metric Value */}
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

      {/* Bottom Content: Metric Label + Trend & Subtext */}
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
          }}
          title={label}
        >
          {label}
        </div>

        {/* Subtext info with optional trend chip */}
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

const SectionTitle = ({ title, sub }: { title: string; sub?: string }) => (
  <div style={{ margin: "20px 0 12px 0" }}>
    <h2 style={{ fontSize: "1.05rem", fontWeight: 700, color: "#171410", margin: 0 }}>{title}</h2>
    {sub && <p style={{ color: "#73695b", fontSize: "0.78rem", marginTop: "2px" }}>{sub}</p>}
  </div>
);

const Badge = ({ label, color }: { label: string; color: string }) => (
  <span style={{
    background: color + "20",
    color,
    fontSize: "0.72rem",
    fontWeight: 700,
    padding: "3px 10px",
    borderRadius: "99px",
    border: `1px solid ${color}40`,
    whiteSpace: "nowrap",
  }}>{label}</span>
);

const AdminEditButton = ({ onClick, title = "Edit", disabled, style }: { onClick: () => void; title?: string; disabled?: boolean; style?: React.CSSProperties }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    title={title}
    style={{
      width: "32px",
      height: "32px",
      minWidth: "32px",
      borderRadius: "8px",
      border: "1px solid #bfdbfe",
      background: "#eff6ff",
      color: "#1d4ed8",
      cursor: disabled ? "not-allowed" : "pointer",
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      padding: 0,
      transition: "all 150ms ease",
      boxSizing: "border-box",
      opacity: disabled ? 0.6 : 1,
      ...style,
    }}
  >
    <span className="material-symbols-outlined text-[16px]">edit</span>
  </button>
);

const AdminDeleteButton = ({ onClick, title = "Delete", disabled, loading, style }: { onClick: () => void; title?: string; disabled?: boolean; loading?: boolean; style?: React.CSSProperties }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled || loading}
    title={title}
    style={{
      width: "32px",
      height: "32px",
      minWidth: "32px",
      borderRadius: "8px",
      border: "1px solid #fee2e2",
      background: "#fff5f5",
      color: "#dc2626",
      cursor: (disabled || loading) ? "not-allowed" : "pointer",
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      padding: 0,
      transition: "all 150ms ease",
      boxSizing: "border-box",
      opacity: (disabled || loading) ? 0.6 : 1,
      ...style,
    }}
  >
    <span className="material-symbols-outlined text-[16px]">delete</span>
  </button>
);

const FileUploadButton = ({
  onUploadSuccess,
  folder = "products",
  label = "Upload",
  accept = "image/*",
  style,
}: {
  onUploadSuccess: (url: string) => void;
  folder?: string;
  label?: string;
  accept?: string;
  style?: React.CSSProperties;
}) => {
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploading(true);
    const formData = new FormData();
    formData.append("file", file);
    formData.append("folder", folder);

    try {
      let finalUrl = "";

      // 1. Primary: Try standard API endpoint
      try {
        const res = await api.post<{ success: boolean; url: string }>("/upload", formData, {
          headers: { "Content-Type": "multipart/form-data" },
        });
        if (res.data?.success && res.data.url) {
          // If backend gave a permanent cloud URL (not localhost), use it!
          if (!res.data.url.includes("localhost") && !res.data.url.includes("127.0.0.1")) {
            finalUrl = res.data.url;
          }
        }
      } catch (primaryErr: any) {
        console.warn("[Upload] Primary backend upload skipped/failed:", primaryErr.message);
      }

      // 2. If backend returned localhost or failed, upload directly to Firebase Cloud Storage
      if (!finalUrl || finalUrl.includes("localhost") || finalUrl.includes("127.0.0.1")) {
        try {
          const { getStorage, ref, uploadBytes, getDownloadURL } = await import("firebase/storage");
          const { firebaseApp } = await import("@/lib/firebase");
          const safeName = file.name.replace(/[^a-zA-Z0-9.-]/g, "_");
          const storageRef = ref(getStorage(firebaseApp), `${folder}/${Date.now()}-${safeName}`);
          const snapshot = await uploadBytes(storageRef, file);
          finalUrl = await getDownloadURL(snapshot.ref);
        } catch (fbErr: any) {
          console.warn("[Upload] Direct Firebase Storage failed, trying fallback...", fbErr);
        }
      }

      // 3. Fallback: if Firebase Storage direct failed too, use local endpoint if available
      if (!finalUrl) {
        try {
          const localRes = await axios.post<{ success: boolean; url: string }>("http://localhost:5000/api/upload", formData, {
            headers: { "Content-Type": "multipart/form-data" },
          });
          if (localRes.data?.success && localRes.data.url) {
            finalUrl = localRes.data.url;
          }
        } catch (localErr: any) {
          console.warn("[Upload] Local backend fallback failed:", localErr);
        }
      }

      if (finalUrl) {
        onUploadSuccess(finalUrl);
        toast.success("File uploaded successfully!", "Upload Complete");
      } else {
        throw new Error("Could not upload file. Please check network connection.");
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || err.message || "Upload failed. Please try again.", "Upload Error");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  return (
    <>
      <input
        type="file"
        ref={fileInputRef}
        onChange={handleFileChange}
        accept={accept}
        style={{ display: "none" }}
      />
      <button
        type="button"
        disabled={uploading}
        onClick={() => fileInputRef.current?.click()}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: "5px",
          background: "#fff",
          border: "1px solid #d1cbbf",
          borderRadius: "8px",
          padding: "8px 12px",
          fontSize: "0.8rem",
          fontWeight: 700,
          color: "#423b32",
          cursor: uploading ? "not-allowed" : "pointer",
          whiteSpace: "nowrap",
          boxShadow: "0 1px 3px rgba(0,0,0,0.04)",
          flexShrink: 0,
          ...style,
        }}
      >
        <span className="material-symbols-outlined text-[16px]">
          {uploading ? "sync" : "cloud_upload"}
        </span>
        <span>{uploading ? "Uploading..." : label}</span>
      </button>
    </>
  );
};

// ─── Tab Panels ───────────────────────────────────────────────────────────────

function DashboardTab({ setActiveTab }: { setActiveTab: (t: string) => void }) {
  const placeholderKpis = [
    { icon: "receipt_long", label: "Total orders", value: "—", sub: "All placed orders", color: "#1e3a8a", tab: "orders", hasInfo: true, infoText: "Total orders scheduled for delivery in selected date range" },
    { icon: "payments", label: "Total revenue", value: "—", sub: "Excluding cancellations", color: "#047857", tab: "orders", hasInfo: true, infoText: "Gross revenue of valid orders in selected date range" },
    { icon: "pending_actions", label: "Total pending orders", value: "—", sub: "Pending, Cutting & Transit", color: "#b45309", tab: "orders", hasInfo: true, infoText: "Orders currently awaiting fulfillment or in transit" },
    { icon: "check_circle", label: "Total completed orders", value: "—", sub: "Successfully delivered", color: "#059669", tab: "orders", hasInfo: true, infoText: "Orders successfully delivered in selected date range" },
    { icon: "two_wheeler", label: "Total riders", value: "—", sub: "Delivery fleet partners", color: "#0284c7", tab: "riders", hasInfo: true, infoText: "Total registered delivery partners" },
    { icon: "storefront", label: "Active stores", value: "—", sub: "Operational fulfillment hubs", color: "#059669", tab: "stores", hasInfo: true, infoText: "Total active fulfillment stores across the platform" },
  ];

  const labelToTab: Record<string, string> = {
    "Total orders": "orders",
    "Total revenue": "orders",
    "Total pending orders": "orders",
    "Total completed orders": "orders",
    "Total riders": "riders",
    "Active stores": "stores",
  };

  return (
    <DashboardOrdersOverview
      endpoint="/super-admin/dashboard"
      placeholderKpis={placeholderKpis}
      labelToTab={labelToTab}
      onNavigateTab={setActiveTab}
      gridColsClass="grid-cols-2 sm:grid-cols-3 xl:grid-cols-6"
      showStoreBadge={true}
      ordersTabKey="orders"
      ordersSubtext="Live queue across all stores from Cloud Firestore"
    />
  );
}

function StoresTab() {
  const [stores, setStores] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchStores = () => {
    setLoading(true);
    api.get<{ success: boolean; stores: any[] }>("/super-admin/stores")
      .then(res => {
        if (res.data.success) {
          setStores(res.data.stores || []);
        }
      })
      .catch(err => console.warn("Failed to fetch stores:", err))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchStores();
  }, []);

  const initialStoreForm = {
    name: "",
    phone: "",
    address: "",
    city: "Ranchi",
    image: "",
    timings: "08:00 AM - 08:00 PM",
    status: "Active",
    pickupEnabled: true,
    deliveryEnabled: true,
    whatsappSettings: {
      enabled: true,
      recipientNumber: "",
    },
  };

  const [showAddStoreModal, setShowAddStoreModal] = useState(false);
  const [newStore, setNewStore] = useState(initialStoreForm);
  const [editingStore, setEditingStore] = useState<any | null>(null);
  const [storeToDelete, setStoreToDelete] = useState<any | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleAddStore = async () => {
    if (!newStore.name.trim()) {
      alert("Please enter a store name");
      return;
    }
    setSubmitting(true);
    try {
      let maxNum = 0;
      stores.forEach((s) => {
        const match = (s.storeId || "").match(/^S(\d+)$/i);
        if (match) {
          const num = parseInt(match[1], 10);
          if (!isNaN(num) && num > maxNum) maxNum = num;
        }
      });
      const storeId = `S${String(maxNum + 1).padStart(3, "0")}`;
      await api.post("/super-admin/stores", { storeId, ...newStore });
      fetchStores();
      setShowAddStoreModal(false);
      setNewStore(initialStoreForm);
    } catch (err: any) {
      alert(err.response?.data?.message || "Failed to create store");
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdateStore = async () => {
    if (!editingStore || !editingStore.name.trim()) {
      alert("Please enter a store name");
      return;
    }
    setSubmitting(true);
    try {
      const id = editingStore.id || editingStore.storeId;
      await api.put(`/super-admin/stores/${id}`, {
        name: editingStore.name,
        phone: editingStore.phone,
        address: editingStore.address,
        city: editingStore.city,
        image: editingStore.image || "",
        timings: editingStore.timings,
        status: editingStore.status,
        pickupEnabled: editingStore.pickupEnabled,
        deliveryEnabled: editingStore.deliveryEnabled,
        whatsappSettings: {
          enabled: editingStore.whatsappSettings?.enabled !== false,
          recipientNumber: (editingStore.whatsappSettings?.recipientNumber || "").trim(),
        },
      });
      fetchStores();
      setEditingStore(null);
    } catch (err) {
      alert("Failed to update store");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteStore = async () => {
    if (!storeToDelete) return;
    setSubmitting(true);
    try {
      const id = storeToDelete.id || storeToDelete.storeId;
      await api.delete(`/super-admin/stores/${id}`);
      fetchStores();
      setStoreToDelete(null);
    } catch (err) {
      alert("Failed to delete store");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", marginBottom: "20px" }}>
        <button onClick={() => setShowAddStoreModal(true)} className="btn btn-primary" style={{ fontSize: "0.875rem" }}>+ Add Store</button>
      </div>
      <div style={{ background: "#fff", border: "1px solid #ede8e0", borderRadius: "14px", overflowX: "auto" }}>
        {loading ? (
          <div style={{ padding: "30px", textAlign: "center", color: "#73695b" }}>Loading stores from database…</div>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.875rem", minWidth: "750px" }}>
            <thead>
              <tr style={{ background: "#faf8f5", borderBottom: "1px solid #ede8e0" }}>
                {["Store ID", "Photo", "Name", "City", "Store Admin", "Today's Orders", "Phone", "Status", "Actions"].map(h => (
                  <th key={h} style={{ padding: "12px 16px", textAlign: "left", fontWeight: 700, color: "#423b32", fontSize: "0.8rem", whiteSpace: "nowrap" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {stores.map((s, i) => (
                <tr key={s.storeId || s.id} style={{ borderBottom: i < stores.length - 1 ? "1px solid #ede8e0" : "none" }}>
                  <td style={{ padding: "14px 16px", color: "#73695b", fontWeight: 600 }}>{s.storeId || s.id}</td>
                  <td style={{ padding: "14px 16px" }}>
                    {s.image ? (
                      <img
                        src={s.image}
                        alt={s.name}
                        style={{ width: "38px", height: "38px", borderRadius: "8px", objectFit: "cover", border: "1px solid #e2e8f0" }}
                      />
                    ) : (
                      <div style={{ width: "38px", height: "38px", borderRadius: "8px", background: "#f1f5f9", display: "flex", alignItems: "center", justifyContent: "center", color: "#94a3b8" }}>
                        <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>store</span>
                      </div>
                    )}
                  </td>
                  <td style={{ padding: "14px 16px", fontWeight: 700, color: "#171410" }}>{s.name}</td>
                  <td style={{ padding: "14px 16px", color: "#423b32" }}>{s.city}</td>
                  <td style={{ padding: "14px 16px", color: "#423b32" }}>{s.admin || "—"}</td>
                  <td style={{ padding: "14px 16px", fontWeight: 700, color: "#941717" }}>{s.orders || 0}</td>
                  <td style={{ padding: "14px 16px", color: "#423b32" }}>
                    <div>{s.phone || "—"}</div>
                    <div style={{ marginTop: "4px" }}>
                      {s.whatsappSettings?.enabled !== false ? (
                        <span style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "4px",
                          fontSize: "0.7rem",
                          fontWeight: 700,
                          color: "#047857",
                          background: "#ecfdf5",
                          border: "1px solid #a7f3d0",
                          padding: "1px 6px",
                          borderRadius: "6px",
                        }}>
                          WA: {s.whatsappSettings?.recipientNumber || s.phone || "No Number"}
                        </span>
                      ) : (
                        <span style={{
                          display: "inline-flex",
                          alignItems: "center",
                          fontSize: "0.7rem",
                          fontWeight: 700,
                          color: "#6b7280",
                          background: "#f3f4f6",
                          border: "1px solid #e5e7eb",
                          padding: "1px 6px",
                          borderRadius: "6px",
                        }}>
                          WA: Off
                        </span>
                      )}
                    </div>
                  </td>
                  <td style={{ padding: "14px 16px" }}><Badge label={s.status} color={s.status === "Active" ? "#059669" : "#d97706"} /></td>
                  <td style={{ padding: "14px 16px", whiteSpace: "nowrap" }}>
                    <div style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                      <AdminEditButton
                        onClick={() => {
                          setEditingStore({
                            ...s,
                            name: s.name || "",
                            phone: s.phone || "",
                            address: s.address || "",
                            city: s.city || "Ranchi",
                            image: s.image || "",
                            timings: s.timings || "08:00 AM - 08:00 PM",
                            status: s.status || "Active",
                            pickupEnabled: s.pickupEnabled !== false,
                            deliveryEnabled: s.deliveryEnabled !== false,
                            whatsappSettings: {
                              enabled: s.whatsappSettings?.enabled !== false,
                              recipientNumber: s.whatsappSettings?.recipientNumber || "",
                            },
                          });
                        }}
                        title="Edit Store"
                      />
                      <AdminDeleteButton
                        onClick={() => setStoreToDelete(s)}
                        title="Delete Store"
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* ─── ADD STORE MODAL ─── */}
      {showAddStoreModal && (
        <div style={{
          position: "fixed", top: 0, left: 0, right: 0, bottom: 0,
          background: "rgba(0,0,0,0.55)", backdropFilter: "blur(2px)", display: "flex", justifyContent: "center", alignItems: "center", zIndex: 1000, padding: "16px"
        }}>
          <div style={{ background: "#fff", padding: "28px", borderRadius: "16px", width: "100%", maxWidth: "520px", boxShadow: "0 10px 30px rgba(0,0,0,0.15)", maxHeight: "90vh", overflowY: "auto" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
              <h3 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 800, color: "#171410", display: "flex", alignItems: "center", gap: "8px" }}>
                <FontAwesomeIcon icon={faStore} style={{ color: "#941717" }} /> Add New Store Branch
              </h3>
              <button onClick={() => setShowAddStoreModal(false)} style={{ background: "none", border: "none", cursor: "pointer", color: "#73695b", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
                <span className="material-symbols-outlined" style={{ fontSize: "20px" }}>close</span>
              </button>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "14px", marginBottom: "24px" }}>
              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Store Name *</label>
                <input
                  type="text"
                  placeholder="e.g. Ranchi Kishore Ganj"
                  value={newStore.name}
                  onChange={e => setNewStore({ ...newStore, name: e.target.value })}
                  style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", boxSizing: "border-box" }}
                />
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>City</label>
                  <input
                    type="text"
                    placeholder="Ranchi"
                    value={newStore.city}
                    onChange={e => setNewStore({ ...newStore, city: e.target.value })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", boxSizing: "border-box" }}
                  />
                </div>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Contact Phone</label>
                  <input
                    type="text"
                    placeholder="+91 98765 43210"
                    value={newStore.phone}
                    onChange={e => setNewStore({ ...newStore, phone: e.target.value })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", boxSizing: "border-box" }}
                  />
                </div>
              </div>

              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Full Address</label>
                <textarea
                  rows={2}
                  placeholder="Shop #, Street / Colony, Landmark"
                  value={newStore.address}
                  onChange={e => setNewStore({ ...newStore, address: e.target.value })}
                  style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", boxSizing: "border-box", fontFamily: "inherit" }}
                />
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Operating Timings</label>
                  <input
                    type="text"
                    placeholder="08:00 AM - 08:00 PM"
                    value={newStore.timings}
                    onChange={e => setNewStore({ ...newStore, timings: e.target.value })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", boxSizing: "border-box" }}
                  />
                </div>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Status</label>
                  <select
                    value={newStore.status}
                    onChange={e => setNewStore({ ...newStore, status: e.target.value })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", background: "#fff", boxSizing: "border-box" }}
                  >
                    <option value="Active">Active</option>
                    <option value="Planned">Planned</option>
                    <option value="Inactive">Inactive</option>
                  </select>
                </div>
              </div>

              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Store Photo / Image URL</label>
                <div style={{ display: "flex", gap: "8px" }}>
                  <input
                    type="url"
                    placeholder="https://images.unsplash.com/... or direct image link"
                    value={newStore.image || ""}
                    onChange={e => setNewStore({ ...newStore, image: e.target.value })}
                    style={{ flex: 1, padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", fontSize: "0.9rem", boxSizing: "border-box" }}
                  />
                  <FileUploadButton
                    folder="stores"
                    label="Upload Photo"
                    onUploadSuccess={(url) => setNewStore(prev => ({ ...prev, image: url }))}
                  />
                </div>
                {newStore.image && newStore.image.trim() !== "" && (
                  <div style={{ marginTop: "8px", width: "100%", height: "140px", borderRadius: "8px", overflow: "hidden", border: "1px solid #e2e8f0", background: "#0f172a", display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <img
                      src={newStore.image}
                      alt="Store Preview"
                      style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }}
                      onError={(e) => {
                        (e.target as HTMLImageElement).src = "/teffes-logo-maroon.png";
                      }}
                    />
                  </div>
                )}
              </div>

              <div style={{ display: "flex", gap: "20px", marginTop: "4px" }}>
                <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.85rem", cursor: "pointer", color: "#423b32" }}>
                  <input
                    type="checkbox"
                    checked={newStore.deliveryEnabled}
                    onChange={e => setNewStore({ ...newStore, deliveryEnabled: e.target.checked })}
                  />
                  <span>Delivery Enabled</span>
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.85rem", cursor: "pointer", color: "#423b32" }}>
                  <input
                    type="checkbox"
                    checked={newStore.pickupEnabled}
                    onChange={e => setNewStore({ ...newStore, pickupEnabled: e.target.checked })}
                  />
                  <span>Store Pickup Enabled</span>
                </label>
              </div>

              {/* WhatsApp Order Alerts Configuration */}
              <div style={{ padding: "12px", borderRadius: "10px", border: "1px solid #a7f3d0", background: "#ecfdf5", display: "flex", flexDirection: "column", gap: "8px" }}>
                <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.85rem", fontWeight: 700, cursor: "pointer", color: "#065f46" }}>
                  <input
                    type="checkbox"
                    checked={newStore.whatsappSettings?.enabled !== false}
                    onChange={e => setNewStore({
                      ...newStore,
                      whatsappSettings: { ...(newStore.whatsappSettings || { recipientNumber: "" }), enabled: e.target.checked },
                    })}
                  />
                  <span>Enable WhatsApp Order Alerts (AiSensy)</span>
                </label>
                {newStore.whatsappSettings?.enabled !== false && (
                  <div>
                    <label style={{ display: "block", fontSize: "0.75rem", fontWeight: 700, color: "#065f46", marginBottom: "4px" }}>
                      WhatsApp Recipient Number (Optional)
                    </label>
                    <input
                      type="tel"
                      placeholder={newStore.phone ? `Leave blank to use Store Phone (${newStore.phone})` : "+91 9876543210 (leave blank to use Store Phone)"}
                      value={newStore.whatsappSettings?.recipientNumber || ""}
                      onChange={e => setNewStore({
                        ...newStore,
                        whatsappSettings: { enabled: true, recipientNumber: e.target.value },
                      })}
                      style={{ padding: "9px 12px", borderRadius: "8px", border: "1px solid #a7f3d0", width: "100%", fontSize: "0.85rem", background: "#fff", boxSizing: "border-box" }}
                    />
                  </div>
                )}
              </div>
            </div>

            <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end" }}>
              <button className="btn" onClick={() => setShowAddStoreModal(false)} disabled={submitting} style={{ padding: "8px 16px", borderRadius: "8px" }}>Cancel</button>
              <button className="btn btn-primary" onClick={handleAddStore} disabled={submitting} style={{ padding: "8px 20px", borderRadius: "8px" }}>
                {submitting ? "Saving…" : "Add Store"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── EDIT STORE MODAL (PRE-FILLED WITH BACKEND DATA) ─── */}
      {editingStore && (
        <div style={{
          position: "fixed", top: 0, left: 0, right: 0, bottom: 0,
          background: "rgba(0,0,0,0.55)", backdropFilter: "blur(2px)", display: "flex", justifyContent: "center", alignItems: "center", zIndex: 1000, padding: "16px"
        }}>
          <div style={{ background: "#fff", padding: "28px", borderRadius: "16px", width: "100%", maxWidth: "520px", boxShadow: "0 10px 30px rgba(0,0,0,0.15)", maxHeight: "90vh", overflowY: "auto" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
              <div>
                <h3 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 800, color: "#171410", display: "flex", alignItems: "center", gap: "8px" }}>
                  <FontAwesomeIcon icon={faPen} style={{ color: "#941717" }} /> Edit Store
                </h3>
                <span style={{ fontSize: "0.8rem", color: "#73695b" }}>Store ID: {editingStore.storeId || editingStore.id}</span>
              </div>
              <button onClick={() => setEditingStore(null)} style={{ background: "none", border: "none", cursor: "pointer", color: "#73695b", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
                <span className="material-symbols-outlined" style={{ fontSize: "20px" }}>close</span>
              </button>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "14px", marginBottom: "24px" }}>
              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Store Name *</label>
                <input
                  type="text"
                  value={editingStore.name}
                  onChange={e => setEditingStore({ ...editingStore, name: e.target.value })}
                  style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", boxSizing: "border-box" }}
                />
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>City</label>
                  <input
                    type="text"
                    value={editingStore.city || "Ranchi"}
                    onChange={e => setEditingStore({ ...editingStore, city: e.target.value })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", boxSizing: "border-box" }}
                  />
                </div>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Contact Phone</label>
                  <input
                    type="text"
                    value={editingStore.phone || ""}
                    onChange={e => setEditingStore({ ...editingStore, phone: e.target.value })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", boxSizing: "border-box" }}
                  />
                </div>
              </div>

              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Full Address</label>
                <textarea
                  rows={2}
                  value={editingStore.address || ""}
                  onChange={e => setEditingStore({ ...editingStore, address: e.target.value })}
                  style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", boxSizing: "border-box", fontFamily: "inherit" }}
                />
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Operating Timings</label>
                  <input
                    type="text"
                    value={editingStore.timings || "08:00 AM - 08:00 PM"}
                    onChange={e => setEditingStore({ ...editingStore, timings: e.target.value })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", boxSizing: "border-box" }}
                  />
                </div>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Status</label>
                  <select
                    value={editingStore.status || "Active"}
                    onChange={e => setEditingStore({ ...editingStore, status: e.target.value })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", background: "#fff", boxSizing: "border-box" }}
                  >
                    <option value="Active">Active</option>
                    <option value="Planned">Planned</option>
                    <option value="Inactive">Inactive</option>
                  </select>
                </div>
              </div>

              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Store Photo / Image URL</label>
                <div style={{ display: "flex", gap: "8px" }}>
                  <input
                    type="url"
                    placeholder="https://images.unsplash.com/... or direct image link"
                    value={editingStore.image || ""}
                    onChange={e => setEditingStore({ ...editingStore, image: e.target.value })}
                    style={{ flex: 1, padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", fontSize: "0.9rem", boxSizing: "border-box" }}
                  />
                  <FileUploadButton
                    folder="stores"
                    label="Upload Photo"
                    onUploadSuccess={(url) => setEditingStore((prev: any) => ({ ...prev, image: url }))}
                  />
                </div>
                {editingStore.image && editingStore.image.trim() !== "" && (
                  <div style={{ marginTop: "8px", width: "100%", height: "140px", borderRadius: "8px", overflow: "hidden", border: "1px solid #e2e8f0", background: "#0f172a", display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <img
                      src={editingStore.image}
                      alt="Store Preview"
                      style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }}
                      onError={(e) => {
                        (e.target as HTMLImageElement).src = "/teffes-logo-maroon.png";
                      }}
                    />
                  </div>
                )}
              </div>

              <div style={{ display: "flex", gap: "20px", marginTop: "4px" }}>
                <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.85rem", cursor: "pointer", color: "#423b32" }}>
                  <input
                    type="checkbox"
                    checked={editingStore.deliveryEnabled !== false}
                    onChange={e => setEditingStore({ ...editingStore, deliveryEnabled: e.target.checked })}
                  />
                  <span>Delivery Enabled</span>
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.85rem", cursor: "pointer", color: "#423b32" }}>
                  <input
                    type="checkbox"
                    checked={editingStore.pickupEnabled !== false}
                    onChange={e => setEditingStore({ ...editingStore, pickupEnabled: e.target.checked })}
                  />
                  <span>Store Pickup Enabled</span>
                </label>
              </div>

              {/* WhatsApp Order Alerts Configuration */}
              <div style={{ padding: "12px", borderRadius: "10px", border: "1px solid #a7f3d0", background: "#ecfdf5", display: "flex", flexDirection: "column", gap: "8px" }}>
                <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.85rem", fontWeight: 700, cursor: "pointer", color: "#065f46" }}>
                  <input
                    type="checkbox"
                    checked={editingStore.whatsappSettings?.enabled !== false}
                    onChange={e => setEditingStore({
                      ...editingStore,
                      whatsappSettings: { ...(editingStore.whatsappSettings || { recipientNumber: "" }), enabled: e.target.checked },
                    })}
                  />
                  <span>Enable WhatsApp Order Alerts (AiSensy)</span>
                </label>
                {editingStore.whatsappSettings?.enabled !== false && (
                  <div>
                    <label style={{ display: "block", fontSize: "0.75rem", fontWeight: 700, color: "#065f46", marginBottom: "4px" }}>
                      WhatsApp Recipient Number (Optional)
                    </label>
                    <input
                      type="tel"
                      placeholder={editingStore.phone ? `Leave blank to use Store Phone (${editingStore.phone})` : "+91 9876543210 (leave blank to use Store Phone)"}
                      value={editingStore.whatsappSettings?.recipientNumber || ""}
                      onChange={e => setEditingStore({
                        ...editingStore,
                        whatsappSettings: { enabled: true, recipientNumber: e.target.value },
                      })}
                      style={{ padding: "9px 12px", borderRadius: "8px", border: "1px solid #a7f3d0", width: "100%", fontSize: "0.85rem", background: "#fff", boxSizing: "border-box" }}
                    />
                  </div>
                )}
              </div>
            </div>

            <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end" }}>
              <button className="btn" onClick={() => setEditingStore(null)} disabled={submitting} style={{ padding: "8px 16px", borderRadius: "8px" }}>Cancel</button>
              <button className="btn btn-primary" onClick={handleUpdateStore} disabled={submitting} style={{ padding: "8px 20px", borderRadius: "8px" }}>
                {submitting ? "Updating…" : "Update Store"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── DELETE STORE MODAL (REPLACES BROWSER CONFIRM) ─── */}
      {storeToDelete && (
        <div style={{
          position: "fixed", top: 0, left: 0, right: 0, bottom: 0,
          background: "rgba(0,0,0,0.55)", backdropFilter: "blur(2px)", display: "flex", justifyContent: "center", alignItems: "center", zIndex: 1000, padding: "16px"
        }}>
          <div style={{ background: "#fff", padding: "28px", borderRadius: "16px", width: "100%", maxWidth: "420px", boxShadow: "0 10px 30px rgba(0,0,0,0.15)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "16px" }}>
              <div style={{ background: "#fee2e2", color: "#dc2626", borderRadius: "50%", width: "40px", height: "40px", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "18px" }}>
                <FontAwesomeIcon icon={faTriangleExclamation} />
              </div>
              <h3 style={{ margin: 0, fontSize: "1.2rem", fontWeight: 800, color: "#171410" }}>Delete Store Entry?</h3>
            </div>
            <p style={{ color: "#73695b", fontSize: "0.9rem", lineHeight: 1.5, margin: "0 0 24px 0" }}>
              Are you sure you want to delete <strong>{storeToDelete.name}</strong> ({storeToDelete.storeId || storeToDelete.id})? This will remove this store branch and its configuration.
            </p>
            <div style={{ display: "flex", gap: "12px", justifyContent: "flex-end" }}>
              <button
                className="btn"
                onClick={() => setStoreToDelete(null)}
                disabled={submitting}
                style={{ padding: "9px 18px", borderRadius: "8px", background: "#f5f3ef", border: "1px solid #ede8e0", fontWeight: 600 }}
              >
                Cancel
              </button>
              <button
                onClick={handleDeleteStore}
                disabled={submitting}
                style={{
                  padding: "9px 18px",
                  borderRadius: "8px",
                  background: "#dc2626",
                  color: "#fff",
                  border: "none",
                  fontWeight: 700,
                  cursor: "pointer",
                  fontSize: "0.875rem",
                }}
              >
                {submitting ? "Deleting…" : "Delete Store"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function StoreAdminsTab() {
  const [admins, setAdmins] = useState<any[]>([]);
  const [stores, setStores] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchData = async () => {
    setLoading(true);
    try {
      const [adminsRes, storesRes] = await Promise.all([
        api.get<{ success: boolean; admins: any[] }>("/super-admin/store-admins"),
        api.get<{ success: boolean; stores: any[] }>("/super-admin/stores")
      ]);
      if (adminsRes.data.success) {
        setAdmins(adminsRes.data.admins || []);
      }
      if (storesRes.data.success) {
        setStores(storesRes.data.stores || []);
      }
    } catch (err) {
      console.warn("Failed to fetch data:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newAdmin, setNewAdmin] = useState({ name: "", email: "", phone: "", storeId: "", password: "" });
  const [showCreatePassword, setShowCreatePassword] = useState(false);
  const [editingAdmin, setEditingAdmin] = useState<any | null>(null);
  const [showEditPassword, setShowEditPassword] = useState(false);
  const [adminToDelete, setAdminToDelete] = useState<any | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Available stores are those where admin is not assigned (or explicitly '—')
  const availableStores = stores.filter(s => !s.admin || s.admin === "—" || s.admin === "");

  const handleCreate = async () => {
    if (!newAdmin.name || !newAdmin.email || !newAdmin.storeId) {
      alert("Name, Email and Assigned Store are required.");
      return;
    }
    setSubmitting(true);
    try {
      await api.post("/super-admin/store-admins", newAdmin);
      fetchData();
      setShowCreateModal(false);
      setNewAdmin({ name: "", email: "", phone: "", storeId: "", password: "" });
    } catch (err) {
      alert("Failed to create store admin");
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdate = async () => {
    if (!editingAdmin || !editingAdmin.name || !editingAdmin.email) {
      alert("Name and Email are required.");
      return;
    }
    setSubmitting(true);
    try {
      await api.put(`/super-admin/store-admins/${editingAdmin._id || editingAdmin.id}`, {
        name: editingAdmin.name,
        email: editingAdmin.email,
        phone: editingAdmin.phone,
        password: editingAdmin.password, // Optional
        isActive: editingAdmin.isActive,
      });
      fetchData();
      setEditingAdmin(null);
    } catch (err) {
      alert("Failed to update store admin");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!adminToDelete) return;
    setSubmitting(true);
    try {
      await api.delete(`/super-admin/store-admins/${adminToDelete._id || adminToDelete.id}`);
      fetchData();
      setAdminToDelete(null);
    } catch (err) {
      alert("Failed to delete store admin");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", marginBottom: "20px" }}>
        <button onClick={() => { setShowCreateModal(true); setShowCreatePassword(false); }} className="btn btn-primary" style={{ fontSize: "0.875rem" }}>+ Create Admin</button>
      </div>
      <div style={{ background: "#fff", border: "1px solid #ede8e0", borderRadius: "14px", overflowX: "auto" }}>
        {loading ? (
          <div style={{ padding: "30px", textAlign: "center", color: "#73695b" }}>Loading store admins…</div>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.875rem", minWidth: "750px" }}>
            <thead>
              <tr style={{ background: "#faf8f5", borderBottom: "1px solid #ede8e0" }}>
                {["Name", "Email", "Phone", "Assigned Store", "Role", "Status", "Actions"].map(h => (
                  <th key={h} style={{ padding: "12px 16px", textAlign: "left", fontWeight: 700, color: "#423b32", fontSize: "0.8rem", whiteSpace: "nowrap" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {admins.map((a, i) => (
                <tr key={a._id || i} style={{ borderBottom: i < admins.length - 1 ? "1px solid #ede8e0" : "none" }}>
                  <td style={{ padding: "14px 16px", fontWeight: 700, color: "#171410" }}>{a.name}</td>
                  <td style={{ padding: "14px 16px", color: "#423b32" }}>{a.email}</td>
                  <td style={{ padding: "14px 16px", color: "#423b32" }}>{a.phone || "—"}</td>
                  <td style={{ padding: "14px 16px", color: "#423b32" }}>{a.storeName || a.storeId || "All Stores"}</td>
                  <td style={{ padding: "14px 16px", color: "#73695b" }}>Store Admin</td>
                  <td style={{ padding: "14px 16px" }}><Badge label={a.isActive ? "Active" : "Inactive"} color={a.isActive ? "#059669" : "#d97706"} /></td>
                  <td style={{ padding: "14px 16px", whiteSpace: "nowrap" }}>
                    <div style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                      <AdminEditButton
                        onClick={() => { setEditingAdmin({ ...a, password: "" }); setShowEditPassword(false); }}
                        title="Edit Admin"
                      />
                      <AdminDeleteButton
                        onClick={() => setAdminToDelete(a)}
                        title="Delete Admin"
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* ─── CREATE ADMIN MODAL ─── */}
      {showCreateModal && (
        <div style={{
          position: "fixed", top: 0, left: 0, right: 0, bottom: 0,
          background: "rgba(0,0,0,0.55)", backdropFilter: "blur(2px)", display: "flex", justifyContent: "center", alignItems: "center", zIndex: 1000, padding: "16px"
        }}>
          <div style={{ background: "#fff", padding: "28px", borderRadius: "16px", width: "100%", maxWidth: "420px", boxShadow: "0 10px 30px rgba(0,0,0,0.15)" }}>
            <h3 style={{ margin: "0 0 16px 0", fontSize: "1.25rem", fontWeight: 800, color: "#171410", display: "flex", alignItems: "center", gap: "8px" }}>
              <FontAwesomeIcon icon={faUserTie} style={{ color: "#941717" }} /> Create Store Admin
            </h3>
            <div style={{ display: "flex", flexDirection: "column", gap: "12px", marginBottom: "20px" }}>
              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Name *</label>
                <input type="text" placeholder="e.g. Rahul Sharma" value={newAdmin.name} onChange={e => setNewAdmin({ ...newAdmin, name: e.target.value })} style={{ padding: "10px", borderRadius: "8px", border: "1px solid #ccc", width: "100%", boxSizing: "border-box" }} />
              </div>
              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Email *</label>
                <input type="email" placeholder="email@example.com" value={newAdmin.email} onChange={e => setNewAdmin({ ...newAdmin, email: e.target.value })} style={{ padding: "10px", borderRadius: "8px", border: "1px solid #ccc", width: "100%", boxSizing: "border-box" }} />
              </div>
              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Phone</label>
                <input type="text" placeholder="+91 XXXXXXXXXX" value={newAdmin.phone} onChange={e => setNewAdmin({ ...newAdmin, phone: e.target.value })} style={{ padding: "10px", borderRadius: "8px", border: "1px solid #ccc", width: "100%", boxSizing: "border-box" }} />
              </div>
              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Password</label>
                <div style={{ position: "relative", width: "100%" }}>
                  <input
                    type={showCreatePassword ? "text" : "password"}
                    placeholder="Leave empty for 'Store@12345'"
                    value={newAdmin.password}
                    onChange={e => setNewAdmin({ ...newAdmin, password: e.target.value })}
                    style={{ padding: "10px 40px 10px 10px", borderRadius: "8px", border: "1px solid #ccc", width: "100%", boxSizing: "border-box" }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowCreatePassword(prev => !prev)}
                    title={showCreatePassword ? "Hide password" : "Show password"}
                    style={{
                      position: "absolute",
                      right: "10px",
                      top: "50%",
                      transform: "translateY(-50%)",
                      background: "none",
                      border: "none",
                      cursor: "pointer",
                      color: "#73695b",
                      padding: "4px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <FontAwesomeIcon icon={showCreatePassword ? faEyeSlash : faEye} style={{ fontSize: "15px" }} />
                  </button>
                </div>
              </div>
              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Assign to Store *</label>
                <select
                  value={newAdmin.storeId}
                  onChange={e => setNewAdmin({ ...newAdmin, storeId: e.target.value })}
                  style={{ padding: "10px", borderRadius: "8px", border: "1px solid #ccc", width: "100%", boxSizing: "border-box", background: "#fff" }}
                >
                  <option value="">Select a store...</option>
                  {availableStores.map(s => (
                    <option key={s.storeId} value={s.storeId}>{s.name} ({s.storeId})</option>
                  ))}
                </select>
                {availableStores.length === 0 && (
                  <p style={{ fontSize: "0.75rem", color: "#dc2626", marginTop: "4px" }}>No stores available to assign. Please create a new store first.</p>
                )}
              </div>
            </div>
            <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end" }}>
              <button className="btn" disabled={submitting} onClick={() => setShowCreateModal(false)} style={{ padding: "8px 16px", borderRadius: "8px" }}>Cancel</button>
              <button className="btn btn-primary" disabled={submitting} onClick={handleCreate} style={{ padding: "8px 20px", borderRadius: "8px" }}>{submitting ? "Creating..." : "Create Admin"}</button>
            </div>
          </div>
        </div>
      )}

      {/* ─── EDIT ADMIN MODAL ─── */}
      {editingAdmin && (
        <div style={{
          position: "fixed", top: 0, left: 0, right: 0, bottom: 0,
          background: "rgba(0,0,0,0.55)", backdropFilter: "blur(2px)", display: "flex", justifyContent: "center", alignItems: "center", zIndex: 1000, padding: "16px"
        }}>
          <div style={{ background: "#fff", padding: "28px", borderRadius: "16px", width: "100%", maxWidth: "420px", boxShadow: "0 10px 30px rgba(0,0,0,0.15)" }}>
            <h3 style={{ margin: "0 0 16px 0", fontSize: "1.25rem", fontWeight: 800, color: "#171410", display: "flex", alignItems: "center", gap: "8px" }}>
              <FontAwesomeIcon icon={faPen} style={{ color: "#941717" }} /> Edit Store Admin
            </h3>
            <div style={{ display: "flex", flexDirection: "column", gap: "12px", marginBottom: "20px" }}>
              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Name *</label>
                <input type="text" value={editingAdmin.name} onChange={e => setEditingAdmin({ ...editingAdmin, name: e.target.value })} style={{ padding: "10px", borderRadius: "8px", border: "1px solid #ccc", width: "100%", boxSizing: "border-box" }} />
              </div>
              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Email *</label>
                <input type="email" value={editingAdmin.email} onChange={e => setEditingAdmin({ ...editingAdmin, email: e.target.value })} style={{ padding: "10px", borderRadius: "8px", border: "1px solid #ccc", width: "100%", boxSizing: "border-box" }} />
              </div>
              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Phone</label>
                <input type="text" value={editingAdmin.phone} onChange={e => setEditingAdmin({ ...editingAdmin, phone: e.target.value })} style={{ padding: "10px", borderRadius: "8px", border: "1px solid #ccc", width: "100%", boxSizing: "border-box" }} />
              </div>
              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>New Password</label>
                <div style={{ position: "relative", width: "100%" }}>
                  <input
                    type={showEditPassword ? "text" : "password"}
                    placeholder="Leave empty to keep current"
                    value={editingAdmin.password}
                    onChange={e => setEditingAdmin({ ...editingAdmin, password: e.target.value })}
                    style={{ padding: "10px 40px 10px 10px", borderRadius: "8px", border: "1px solid #ccc", width: "100%", boxSizing: "border-box" }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowEditPassword(prev => !prev)}
                    title={showEditPassword ? "Hide password" : "Show password"}
                    style={{
                      position: "absolute",
                      right: "10px",
                      top: "50%",
                      transform: "translateY(-50%)",
                      background: "none",
                      border: "none",
                      cursor: "pointer",
                      color: "#73695b",
                      padding: "4px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <FontAwesomeIcon icon={showEditPassword ? faEyeSlash : faEye} style={{ fontSize: "15px" }} />
                  </button>
                </div>
              </div>
              <div style={{ marginTop: "8px" }}>
                <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.85rem", cursor: "pointer", color: "#423b32" }}>
                  <input
                    type="checkbox"
                    checked={editingAdmin.isActive}
                    onChange={e => setEditingAdmin({ ...editingAdmin, isActive: e.target.checked })}
                  />
                  <span style={{ fontWeight: 600 }}>Active Account</span>
                </label>
              </div>
            </div>
            <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end" }}>
              <button className="btn" disabled={submitting} onClick={() => setEditingAdmin(null)} style={{ padding: "8px 16px", borderRadius: "8px" }}>Cancel</button>
              <button className="btn btn-primary" disabled={submitting} onClick={handleUpdate} style={{ padding: "8px 20px", borderRadius: "8px" }}>{submitting ? "Updating..." : "Update Admin"}</button>
            </div>
          </div>
        </div>
      )}

      {/* ─── DELETE ADMIN MODAL ─── */}
      {adminToDelete && (
        <div style={{
          position: "fixed", top: 0, left: 0, right: 0, bottom: 0,
          background: "rgba(0,0,0,0.55)", backdropFilter: "blur(2px)", display: "flex", justifyContent: "center", alignItems: "center", zIndex: 1000, padding: "16px"
        }}>
          <div style={{ background: "#fff", padding: "28px", borderRadius: "16px", width: "100%", maxWidth: "420px", boxShadow: "0 10px 30px rgba(0,0,0,0.15)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "16px" }}>
              <div style={{ background: "#fee2e2", color: "#dc2626", borderRadius: "50%", width: "40px", height: "40px", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "18px" }}>
                <FontAwesomeIcon icon={faTriangleExclamation} />
              </div>
              <h3 style={{ margin: 0, fontSize: "1.2rem", fontWeight: 800, color: "#171410" }}>Remove Store Admin?</h3>
            </div>
            <p style={{ color: "#73695b", fontSize: "0.9rem", lineHeight: 1.5, margin: "0 0 24px 0" }}>
              Are you sure you want to remove <strong>{adminToDelete.name}</strong>? This user will lose access to the <strong>{adminToDelete.storeName}</strong> portal, and the store will be left unassigned until a new admin is appointed.
            </p>
            <div style={{ display: "flex", gap: "12px", justifyContent: "flex-end" }}>
              <button
                className="btn"
                disabled={submitting}
                onClick={() => setAdminToDelete(null)}
                style={{ padding: "9px 18px", borderRadius: "8px", background: "#f5f3ef", border: "1px solid #ede8e0", fontWeight: 600 }}
              >
                Cancel
              </button>
              <button
                disabled={submitting}
                onClick={handleDelete}
                style={{
                  padding: "9px 18px",
                  borderRadius: "8px",
                  background: "#dc2626",
                  color: "#fff",
                  border: "none",
                  fontWeight: 700,
                  cursor: "pointer",
                  fontSize: "0.875rem",
                }}
              >
                {submitting ? "Removing…" : "Remove Admin"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}


function ProductMediaManager({
  images,
  onImagesChange,
  videoURLs,
  onVideoURLsChange,
  pendingImageUrl = "",
  onPendingImageUrlChange,
  pendingVideoUrl = "",
  onPendingVideoUrlChange,
}: {
  images: string[];
  onImagesChange: (imgs: string[]) => void;
  videoURLs: string[];
  onVideoURLsChange: (vids: string[]) => void;
  pendingImageUrl?: string;
  onPendingImageUrlChange?: (val: string) => void;
  pendingVideoUrl?: string;
  onPendingVideoUrlChange?: (val: string) => void;
}) {
  const [localImageUrl, setLocalImageUrl] = useState("");
  const [localVideoUrl, setLocalVideoUrl] = useState("");
  const [imageInputError, setImageInputError] = useState("");
  const [videoInputError, setVideoInputError] = useState("");

  const currentImageUrl = onPendingImageUrlChange ? pendingImageUrl : localImageUrl;
  const setImageUrl = (val: string) => {
    if (onPendingImageUrlChange) onPendingImageUrlChange(val);
    else setLocalImageUrl(val);
  };

  const currentVideoUrl = onPendingVideoUrlChange ? pendingVideoUrl : localVideoUrl;
  const setVideoUrl = (val: string) => {
    if (onPendingVideoUrlChange) onPendingVideoUrlChange(val);
    else setLocalVideoUrl(val);
  };

  const handleAddImage = () => {
    const trimmed = currentImageUrl.trim();
    if (!trimmed) {
      setImageInputError("Please paste an image URL first");
      return;
    }
    setImageInputError("");
    onImagesChange([...images, trimmed]);
    setImageUrl("");
  };

  const handleRemoveImage = (indexToRemove: number) => {
    onImagesChange(images.filter((_, idx) => idx !== indexToRemove));
  };

  const handleSetAsCover = (indexToCover: number) => {
    if (indexToCover <= 0 || indexToCover >= images.length) return;
    const target = images[indexToCover];
    const remaining = images.filter((_, idx) => idx !== indexToCover);
    onImagesChange([target, ...remaining]);
  };

  const handleAddVideo = () => {
    const trimmed = currentVideoUrl.trim();
    console.log('[ProductMediaManager] handleAddVideo called, URL:', trimmed);
    if (!trimmed) {
      setVideoInputError("Please paste a YouTube or direct video URL first");
      return;
    }
    setVideoInputError("");
    const newList = [...videoURLs, trimmed];
    console.log('[ProductMediaManager] calling onVideoURLsChange with:', newList);
    onVideoURLsChange(newList);
    setVideoUrl("");
  };

  const handleRemoveVideo = (indexToRemove: number) => {
    onVideoURLsChange(videoURLs.filter((_, idx) => idx !== indexToRemove));
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      {/* ─── Product Images Section ─── */}
      <div style={{ background: "#fdfbf9", border: "1.5px solid #ece7df", borderRadius: "12px", padding: "14px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "10px" }}>
          <div>
            <div style={{ fontSize: "0.85rem", fontWeight: 800, color: "#2d241e", display: "flex", alignItems: "center", gap: "6px" }}>
              <span>Product Photos</span>
              <span style={{ fontSize: "0.72rem", background: "#fef2f2", color: "#941717", padding: "2px 8px", borderRadius: "12px", border: "1px solid #fecaca", fontWeight: 700 }}>
                {images.length} {images.length === 1 ? "Photo" : "Photos"}
              </span>
            </div>
            <div style={{ fontSize: "0.72rem", color: "#786f66", marginTop: "2px" }}>
              Cover photo is marked with Cover badge. First photo is always the storefront cover.
            </div>
          </div>
        </div>

        {/* Thumbnail Grid - Visual preview cards with Cover badge and remove action */}
        {images.length > 0 ? (
          <div style={{ display: "flex", flexWrap: "wrap", gap: "10px", marginBottom: "12px" }}>
            {images.map((imgUrl, idx) => {
              const isCover = idx === 0;
              return (
                <div
                  key={`media-img-${idx}`}
                  style={{
                    position: "relative",
                    width: "82px",
                    height: "82px",
                    borderRadius: "10px",
                    border: isCover ? "2px solid #941717" : "1.5px solid #e2dcd4",
                    overflow: "hidden",
                    background: "#1c1815",
                    boxShadow: "0 2px 6px rgba(0,0,0,0.08)",
                    flexShrink: 0,
                  }}
                >
                  <img
                    src={imgUrl}
                    alt={isCover ? "Cover" : `Gallery photo ${idx + 1}`}
                    style={{ width: "100%", height: "100%", objectFit: "cover" }}
                    onError={(e) => {
                      (e.target as HTMLElement).style.opacity = "0.3";
                    }}
                  />

                  {/* Cover Badge */}
                  {isCover && (
                    <div
                      style={{
                        position: "absolute",
                        top: "4px",
                        left: "4px",
                        background: "#941717",
                        color: "#fff",
                        fontSize: "9px",
                        fontWeight: 800,
                        padding: "1px 5px",
                        borderRadius: "4px",
                        letterSpacing: "0.03em",
                        boxShadow: "0 1px 3px rgba(0,0,0,0.4)",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "2px",
                      }}
                    >
                      <span className="material-symbols-outlined" style={{ fontSize: "10px" }}>star</span> Cover
                    </div>
                  )}

                  {/* Delete Button */}
                  <button
                    type="button"
                    onClick={() => handleRemoveImage(idx)}
                    title="Remove this photo"
                    style={{
                      position: "absolute",
                      top: "4px",
                      right: "4px",
                      width: "20px",
                      height: "20px",
                      borderRadius: "50%",
                      background: "rgba(220, 38, 38, 0.9)",
                      color: "#fff",
                      border: "none",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      boxShadow: "0 1px 3px rgba(0,0,0,0.3)",
                      transition: "transform 150ms ease",
                    }}
                    onMouseEnter={(e) => (e.currentTarget.style.transform = "scale(1.15)")}
                    onMouseLeave={(e) => (e.currentTarget.style.transform = "scale(1)")}
                  >
                    <span className="material-symbols-outlined" style={{ fontSize: "12px" }}>close</span>
                  </button>

                  {/* Make Cover Button for non-cover photos */}
                  {!isCover && (
                    <button
                      type="button"
                      onClick={() => handleSetAsCover(idx)}
                      title="Set as Cover Photo"
                      style={{
                        position: "absolute",
                        bottom: "0",
                        left: "0",
                        right: "0",
                        background: "rgba(0, 0, 0, 0.68)",
                        color: "#fff",
                        border: "none",
                        fontSize: "8.5px",
                        fontWeight: 700,
                        padding: "2px 0",
                        cursor: "pointer",
                        textAlign: "center",
                        backdropFilter: "blur(2px)",
                      }}
                    >
                      Make Cover
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div
            style={{
              padding: "14px",
              background: "#fff",
              border: "1px dashed #d1cbbf",
              borderRadius: "8px",
              textAlign: "center",
              color: "#8c8275",
              fontSize: "0.8rem",
              marginBottom: "10px",
            }}
          >
            No photos added yet. Paste an image URL below to add the cover photo.
          </div>
        )}

        {/* Clean Add Photo Input Row */}
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
          <input
            type="text"
            placeholder="Paste image URL (e.g. https://...)"
            value={currentImageUrl}
            onChange={(e) => {
              setImageUrl(e.target.value);
              if (imageInputError) setImageInputError("");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleAddImage();
              }
            }}
            style={{
              flex: "1 1 180px",
              minWidth: 0,
              padding: "8px 12px",
              borderRadius: "8px",
              border: imageInputError ? "1.5px solid #dc2626" : "1px solid #d1cbbf",
              fontSize: "0.84rem",
              background: "#fff",
              boxSizing: "border-box",
            }}
          />
          <div style={{ display: "flex", gap: "8px", alignItems: "center", flexShrink: 0 }}>
            <button
              type="button"
              disabled={!currentImageUrl.trim()}
              onClick={handleAddImage}
              style={{
                background: currentImageUrl.trim() ? "#941717" : "#e5e7eb",
                color: currentImageUrl.trim() ? "#fff" : "#9ca3af",
                border: "none",
                padding: "8px 12px",
                borderRadius: "8px",
                fontSize: "0.8rem",
                fontWeight: 700,
                cursor: currentImageUrl.trim() ? "pointer" : "not-allowed",
                whiteSpace: "nowrap",
                display: "inline-flex",
                alignItems: "center",
                gap: "4px",
                transition: "all 150ms ease",
              }}
            >
              + Add Photo
            </button>
            <FileUploadButton
              folder="products"
              label="Upload Photo"
              onUploadSuccess={(url) => {
                onImagesChange([...images, url]);
                setImageUrl("");
              }}
            />
          </div>
        </div>
        {currentImageUrl.trim() && (
          <div style={{ marginTop: "10px", padding: "8px 12px", background: "#fff", border: "1px solid #e2dcd4", borderRadius: "8px", display: "flex", alignItems: "center", gap: "10px", boxShadow: "0 1px 4px rgba(0,0,0,0.04)" }}>
            <div style={{ width: "54px", height: "54px", borderRadius: "6px", overflow: "hidden", background: "#1c1815", flexShrink: 0, border: "1px solid #d1cbbf" }}>
              <img
                src={currentImageUrl.trim()}
                alt="Preview"
                style={{ width: "100%", height: "100%", objectFit: "cover" }}
                onError={(e) => {
                  (e.target as HTMLElement).style.display = "none";
                }}
              />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: "0.76rem", fontWeight: 700, color: "#1c1815" }}>Live Image Preview</div>
              <div style={{ fontSize: "0.7rem", color: "#786f66", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {currentImageUrl.trim()}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setImageUrl("")}
              style={{ background: "#fee2e2", color: "#dc2626", border: "none", borderRadius: "6px", padding: "5px 10px", fontSize: "0.72rem", fontWeight: 700, cursor: "pointer" }}
            >
              Clear
            </button>
          </div>
        )}
        {imageInputError && (
          <div style={{ color: "#dc2626", fontSize: "0.74rem", marginTop: "4px", fontWeight: 600 }}>
            {imageInputError}
          </div>
        )}
      </div>

      {/* ─── Product Videos Section ─── */}
      <div style={{ background: "#fcfdfe", border: "1.5px solid #e0e7ee", borderRadius: "12px", padding: "14px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "10px" }}>
          <div>
            <div style={{ fontSize: "0.85rem", fontWeight: 800, color: "#1e293b", display: "flex", alignItems: "center", gap: "6px" }}>
              <span>Product Videos</span>
              <span style={{ fontSize: "0.72rem", background: "#f0fdf4", color: "#166534", padding: "2px 8px", borderRadius: "12px", border: "1px solid #bbf7d0", fontWeight: 700 }}>
                {videoURLs.length} {videoURLs.length === 1 ? "Video" : "Videos"}
              </span>
            </div>
            <div style={{ fontSize: "0.72rem", color: "#64748b", marginTop: "2px" }}>
              Supports YouTube links or direct MP4/WebM URLs. Videos will appear after all photos in gallery.
            </div>
          </div>
        </div>

        {/* Clean Videos List */}
        {videoURLs.length > 0 ? (
          <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginBottom: "10px" }}>
            {videoURLs.map((vUrl, vIdx) => {
              const isYT = isYouTubeUrl(vUrl);
              const ytThumb = isYT ? getYouTubeThumbnailUrl(vUrl) : null;
              return (
                <div
                  key={`media-vid-${vIdx}`}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "8px 12px",
                    background: "#ffffff",
                    border: "1px solid #e2e8f0",
                    borderRadius: "8px",
                    gap: "10px",
                    boxShadow: "0 1px 3px rgba(0,0,0,0.03)",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0, flex: 1 }}>
                    {isYT ? (
                      <span
                        style={{
                          background: "#fee2e2",
                          color: "#dc2626",
                          border: "1px solid #fecaca",
                          padding: "3px 8px",
                          borderRadius: "6px",
                          fontSize: "0.72rem",
                          fontWeight: 800,
                          whiteSpace: "nowrap",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "4px",
                        }}
                      >
                        <span className="material-symbols-outlined" style={{ fontSize: "14px" }}>play_arrow</span> YouTube
                      </span>
                    ) : (
                      <span
                        style={{
                          background: "#eff6ff",
                          color: "#1d4ed8",
                          border: "1px solid #bfdbfe",
                          padding: "3px 8px",
                          borderRadius: "6px",
                          fontSize: "0.72rem",
                          fontWeight: 800,
                          whiteSpace: "nowrap",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "4px",
                        }}
                      >
                        <span className="material-symbols-outlined" style={{ fontSize: "14px" }}>movie</span> Direct Video
                      </span>
                    )}

                    {ytThumb ? (
                      <img
                        src={ytThumb}
                        alt="Video thumbnail"
                        style={{ width: "42px", height: "26px", objectFit: "cover", borderRadius: "4px", border: "1px solid #e2e8f0", flexShrink: 0 }}
                      />
                    ) : (
                      <span className="material-symbols-outlined" style={{ fontSize: "18px", color: "#64748b" }}>
                        videocam
                      </span>
                    )}

                    <div style={{ minWidth: 0, flex: 1 }}>
                      <a
                        href={vUrl}
                        target="_blank"
                        rel="noreferrer"
                        style={{
                          fontSize: "0.78rem",
                          color: "#2563eb",
                          textDecoration: "none",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "2px",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                          maxWidth: "100%",
                        }}
                        title={vUrl}
                      >
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{vUrl}</span>
                        <span className="material-symbols-outlined" style={{ fontSize: "13px" }}>open_in_new</span>
                      </a>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleRemoveVideo(vIdx)}
                    title="Remove video"
                    style={{
                      width: "26px",
                      height: "26px",
                      borderRadius: "6px",
                      background: "#fee2e2",
                      color: "#dc2626",
                      border: "none",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                    }}
                  >
                    <span className="material-symbols-outlined" style={{ fontSize: "14px" }}>close</span>
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          <div
            style={{
              padding: "14px",
              background: "#fff",
              border: "1px dashed #cbd5e1",
              borderRadius: "8px",
              textAlign: "center",
              color: "#94a3b8",
              fontSize: "0.78rem",
              marginBottom: "10px",
            }}
          >
            No videos attached yet. Paste a YouTube link or direct video URL below.
          </div>
        )}

        {/* Clean Add Video Input Row */}
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
          <input
            type="text"
            data-testid="video-url-input"
            placeholder="Paste YouTube or direct MP4/WebM URL..."
            value={currentVideoUrl}
            onChange={(e) => {
              setVideoUrl(e.target.value);
              if (videoInputError) setVideoInputError("");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleAddVideo();
              }
            }}
            style={{
              flex: "1 1 180px",
              minWidth: 0,
              padding: "8px 12px",
              borderRadius: "8px",
              border: videoInputError ? "1.5px solid #dc2626" : "1px solid #cbd5e1",
              fontSize: "0.84rem",
              background: "#fff",
              boxSizing: "border-box",
            }}
          />
          <div style={{ display: "flex", gap: "8px", alignItems: "center", flexShrink: 0 }}>
            <button
              type="button"
              disabled={!currentVideoUrl.trim()}
              onClick={handleAddVideo}
              style={{
                background: currentVideoUrl.trim() ? "#1e293b" : "#e5e7eb",
                color: currentVideoUrl.trim() ? "#fff" : "#9ca3af",
                border: "none",
                padding: "8px 12px",
                borderRadius: "8px",
                fontSize: "0.8rem",
                fontWeight: 700,
                cursor: currentVideoUrl.trim() ? "pointer" : "not-allowed",
                whiteSpace: "nowrap",
                display: "inline-flex",
                alignItems: "center",
                gap: "4px",
                transition: "all 150ms ease",
              }}
            >
              + Add Video
            </button>
            <FileUploadButton
              folder="videos"
              accept="video/*"
              label="Upload Video"
              onUploadSuccess={(url) => {
                onVideoURLsChange([...videoURLs, url]);
                setVideoUrl("");
              }}
            />
          </div>
        </div>
        {currentVideoUrl.trim() && (
          <div style={{ marginTop: "10px", padding: "8px 12px", background: "#fff", border: "1px solid #cbd5e1", borderRadius: "8px", display: "flex", alignItems: "center", gap: "10px", boxShadow: "0 1px 4px rgba(0,0,0,0.04)" }}>
            <div style={{ width: "64px", height: "42px", borderRadius: "6px", overflow: "hidden", background: "#0f172a", flexShrink: 0, border: "1px solid #94a3b8", display: "flex", alignItems: "center", justifyContent: "center" }}>
              {isYouTubeUrl(currentVideoUrl.trim()) ? (
                <img
                  src={getYouTubeThumbnailUrl(currentVideoUrl.trim()) || ""}
                  alt="Video Preview"
                  style={{ width: "100%", height: "100%", objectFit: "cover" }}
                  onError={(e) => {
                    (e.target as HTMLElement).style.display = "none";
                  }}
                />
              ) : (
                <video
                  src={currentVideoUrl.trim()}
                  style={{ width: "100%", height: "100%", objectFit: "cover" }}
                  muted
                  playsInline
                  onError={(e) => {
                    (e.target as HTMLElement).style.display = "none";
                  }}
                />
              )}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: "0.76rem", fontWeight: 700, color: "#1e293b", display: "flex", alignItems: "center", gap: "6px" }}>
                <span>Live Video Preview</span>
                {isYouTubeUrl(currentVideoUrl.trim()) && (
                  <span style={{ fontSize: "0.68rem", background: "#fee2e2", color: "#dc2626", padding: "1px 6px", borderRadius: "4px", fontWeight: 700 }}>
                    YouTube
                  </span>
                )}
              </div>
              <div style={{ fontSize: "0.7rem", color: "#64748b", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {currentVideoUrl.trim()}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setVideoUrl("")}
              style={{ background: "#fee2e2", color: "#dc2626", border: "none", borderRadius: "6px", padding: "5px 10px", fontSize: "0.72rem", fontWeight: 700, cursor: "pointer" }}
            >
              Clear
            </button>
          </div>
        )}
        {videoInputError && (
          <div style={{ color: "#dc2626", fontSize: "0.74rem", marginTop: "4px", fontWeight: 600 }}>
            {videoInputError}
          </div>
        )}
      </div>
    </div>
  );
}

function ProductsTab() {
  const [products, setProducts] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [newProduct, setNewProduct] = useState({
    name: "",
    category: "chicken",
    price: "",
    originalPrice: "",
    netWeight: "500g",
    grossWeight: "",
    pieces: "",
    serves: "",
    description: "",
    badge: "",
    image: "",
    images: [] as string[],
    videoURLs: [] as string[],
    pendingImageUrl: "",
    pendingVideoUrl: "",
    inStock: true,
    isBestseller: false,
    isRecommended: false,
    seoTitle: "",
    seoDescription: "",
    seoKeywords: "",
  });

  // Edit product state
  const [editingProduct, setEditingProduct] = useState<any | null>(null);
  const [editProductForm, setEditProductForm] = useState({
    name: "",
    category: "chicken",
    price: "",
    originalPrice: "",
    netWeight: "500g",
    grossWeight: "",
    pieces: "",
    serves: "",
    description: "",
    badge: "",
    image: "",
    images: [] as string[],
    videoURLs: [] as string[],
    pendingImageUrl: "",
    pendingVideoUrl: "",
    inStock: true,
    isBestseller: false,
    isRecommended: false,
    seoTitle: "",
    seoDescription: "",
    seoKeywords: "",
  });
  const [submittingEdit, setSubmittingEdit] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState("all");
  const [selectedStock, setSelectedStock] = useState<StockFilterValue>("all");
  const [searchQuery, setSearchQuery] = useState("");

  const filteredProducts = useMemo(
    () =>
      filterAdminProducts(products, {
        category: selectedCategory,
        stock: selectedStock,
        search: searchQuery,
        categories,
      }),
    [products, selectedCategory, selectedStock, searchQuery, categories]
  );

  const fetchProds = async (showLoadingSpinner = true) => {
    if (showLoadingSpinner) setLoading(true);
    try {
      let res;
      try {
        res = await api.get<{ success: boolean; products: any[] }>(
          `/super-admin/products?limit=500&all=true&_t=${Date.now()}`
        );
      } catch (_) {
        res = await api.get<{ success: boolean; products: any[] }>(
          `/products?limit=500&all=true&_t=${Date.now()}`
        );
      }
      if (res.data?.success && Array.isArray(res.data.products)) {
        setProducts(res.data.products);
      }
    } catch (err) {
      console.warn("Failed to fetch products:", err);
    } finally {
      if (showLoadingSpinner) setLoading(false);
    }
  };

  useEffect(() => {
    fetchProds(true);
    api.get<{ success: boolean; categories: any[] }>("/categories")
      .then(res => {
        if (res.data.success && res.data.categories) {
          const valid = res.data.categories.filter((c: any) => c.slug !== "all");
          setCategories(valid);
          if (valid.length > 0 && !newProduct.category) {
            setNewProduct(prev => ({ ...prev, category: valid[0].slug }));
          }
        }
      })
      .catch(err => console.warn("Failed to fetch categories:", err));
  }, []);

  const toggleStock = async (id: string, current: boolean) => {
    setTogglingId(id);
    try {
      try {
        await api.put(`/super-admin/products/${id}`, { inStock: !current });
      } catch (primaryErr: any) {
        if (primaryErr?.response?.status && primaryErr.response.status !== 404) {
          throw primaryErr;
        }
        await api.put(`/products/${id}`, { inStock: !current });
      }
      setProducts(prev => prev.map(item => ((item.id || item._id) === id ? { ...item, inStock: !current } : item)));
      toast.success(`Product stock status updated to ${!current ? 'In Stock' : 'Out of Stock'}`, "Stock Updated");
      fetchProds(false);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || "Failed to toggle status", "Cannot Mark In Stock");
    } finally {
      setTogglingId(null);
    }
  };

  const populateEditForm = (p: any) => {
    const rawImages: string[] = Array.isArray(p.images) && p.images.length > 0
      ? p.images.map((s: any) => String(s).trim()).filter(Boolean)
      : (p.image ? [p.image.trim()] : []);
    const primaryImg = rawImages[0] || p.image || "";
    const additionalImgs = rawImages.slice(1);
    const rawVideos: string[] = Array.isArray(p.videoURLs)
      ? p.videoURLs.map((s: any) => String(s).trim()).filter(Boolean)
      : (typeof p.videoURLs === "string" && p.videoURLs ? [p.videoURLs.trim()] : []);

    setEditingProduct(p);
    setEditProductForm({
      name: p.name || "",
      category: p.category || (categories[0]?.slug || "chicken"),
      price: p.price !== undefined ? String(p.price) : "",
      originalPrice: p.originalPrice !== undefined ? String(p.originalPrice) : "",
      netWeight: p.netWeight || "500g",
      grossWeight: p.grossWeight || "",
      pieces: p.pieces || "",
      serves: p.serves || "",
      description: p.description || "",
      badge: p.badge || "",
      image: primaryImg,
      images: additionalImgs,
      videoURLs: rawVideos,
      pendingImageUrl: "",
      pendingVideoUrl: "",
      inStock: Boolean(p.inStock),
      isBestseller: Boolean(p.isBestseller),
      isRecommended: Boolean(p.isRecommended || (p.badge && p.badge.toLowerCase().includes("recommend"))),
      seoTitle: p.seoTitle || "",
      seoDescription: p.seoDescription || "",
      seoKeywords: Array.isArray(p.seoKeywords) ? p.seoKeywords.join(", ") : (p.seoKeywords || ""),
    });
  };

  const handleStartEdit = (p: any) => {
    // Open the edit modal immediately with the current row data
    populateEditForm(p);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct) return;
    if (!editProductForm.name.trim()) {
      toast.error("Please enter a product name", "Validation Error");
      return;
    }
    if (!editProductForm.price || isNaN(Number(editProductForm.price))) {
      toast.error("Please enter a valid price", "Validation Error");
      return;
    }

    // Auto-commit any pending image URL typed in the input box
    const pendingImg = editProductForm.pendingImageUrl?.trim();
    const rawImgs = [editProductForm.image, ...editProductForm.images, ...(pendingImg ? [pendingImg] : [])];
    const uniqueImages = Array.from(new Set(rawImgs.map(s => s.trim()).filter(Boolean)));

    if (uniqueImages.length === 0) {
      toast.error("Please add at least one product photo", "Validation Error");
      return;
    }

    // Auto-commit any pending video URL typed in the input box
    const pendingVid = editProductForm.pendingVideoUrl?.trim();
    // Also read directly from DOM input as a last-resort fallback
    const domVidInput = (typeof document !== 'undefined' ? document.querySelector('[data-testid="video-url-input"]') as HTMLInputElement | null : null);
    const domVidVal = domVidInput?.value?.trim() || '';
    const rawVids = [...editProductForm.videoURLs, ...(pendingVid ? [pendingVid] : []), ...(domVidVal && domVidVal !== pendingVid ? [domVidVal] : [])];
    const cleanVideos = Array.from(new Set(rawVids.map(s => s.trim()).filter(Boolean)));

    setSubmittingEdit(true);
    try {
      const selectedCatObj = categories.find(c => c.slug === editProductForm.category);
      const targetId = editingProduct.id || editingProduct._id;

      const res = await api.put(`/products/${targetId}`, {
        name: editProductForm.name.trim(),
        category: editProductForm.category,
        categoryLabel: selectedCatObj ? selectedCatObj.name : editProductForm.category,
        price: Number(editProductForm.price),
        originalPrice: editProductForm.originalPrice ? Number(editProductForm.originalPrice) : Number(editProductForm.price),
        netWeight: editProductForm.netWeight.trim() || "500g",
        grossWeight: editProductForm.grossWeight.trim(),
        pieces: editProductForm.pieces.trim(),
        serves: editProductForm.serves.trim(),
        description: editProductForm.description.trim(),
        badge: editProductForm.badge.trim(),
        image: uniqueImages[0],
        images: uniqueImages,
        videoURLs: cleanVideos,
        inStock: editProductForm.inStock,
        isBestseller: editProductForm.isBestseller,
        isRecommended: editProductForm.isRecommended,
        seoTitle: editProductForm.seoTitle?.trim() || "",
        seoDescription: editProductForm.seoDescription?.trim() || "",
        seoKeywords: editProductForm.seoKeywords?.trim() || "",
      });

      if (res.data?.success) {
        toast.success(`Product "${editProductForm.name}" updated successfully!`, "Product Saved");
        const updated = res.data.product || {
          ...editingProduct,
          name: editProductForm.name.trim(),
          price: Number(editProductForm.price),
          pieces: editProductForm.pieces.trim(),
          serves: editProductForm.serves.trim(),
          badge: editProductForm.badge.trim(),
          image: uniqueImages[0],
          images: uniqueImages,
          videoURLs: cleanVideos,
          inStock: editProductForm.inStock,
          isBestseller: editProductForm.isBestseller,
          isRecommended: editProductForm.isRecommended,
        };
        // Update product in table state immediately
        setProducts(prev => prev.map(item => {
          const itemId = item.id || item._id;
          const uId = updated.id || updated._id;
          return (itemId && uId && itemId === uId) || (item.id && updated.id && item.id === updated.id) || (item._id && updated._id && item._id === updated._id)
            ? { ...item, ...updated }
            : item;
        }));
      }
      setEditingProduct(null);
      // Background re-fetch with cache-buster, without unmounting the table
      await fetchProds(false);
    } catch (err: any) {
      console.error("Failed to update product:", err);
      toast.error(err.response?.data?.message || err.message || "Failed to update product", "Update Failed");
    } finally {
      setSubmittingEdit(false);
    }
  };

  const handleAddProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProduct.name.trim()) {
      toast.error("Please enter a product name", "Validation Error");
      return;
    }
    if (!newProduct.price || isNaN(Number(newProduct.price))) {
      toast.error("Please enter a valid price", "Validation Error");
      return;
    }

    // Auto-commit any pending image URL typed in the input box
    const pendingImg = newProduct.pendingImageUrl?.trim();
    const rawImgs = [newProduct.image, ...newProduct.images, ...(pendingImg ? [pendingImg] : [])];
    const uniqueImages = Array.from(new Set(rawImgs.map(s => s.trim()).filter(Boolean)));

    if (uniqueImages.length === 0) {
      toast.error("Please add at least one product photo", "Validation Error");
      return;
    }

    // Auto-commit any pending video URL typed in the input box
    const pendingVid = newProduct.pendingVideoUrl?.trim();
    // Also read directly from DOM input as a last-resort fallback
    const domVidInput = (typeof document !== 'undefined' ? document.querySelector('[data-testid="video-url-input"]') as HTMLInputElement | null : null);
    const domVidVal = domVidInput?.value?.trim() || '';
    const rawVids = [...newProduct.videoURLs, ...(pendingVid ? [pendingVid] : []), ...(domVidVal && domVidVal !== pendingVid ? [domVidVal] : [])];
    const cleanVideos = Array.from(new Set(rawVids.map(s => s.trim()).filter(Boolean)));
    console.log('[handleAddProduct] newProduct.videoURLs:', newProduct.videoURLs);
    console.log('[handleAddProduct] pendingVideoUrl:', pendingVid);
    console.log('[handleAddProduct] DOM input value:', domVidVal);
    console.log('[handleAddProduct] cleanVideos to be saved:', cleanVideos);


    setSubmitting(true);
    try {
      const selectedCatObj = categories.find(c => c.slug === newProduct.category);

      const res = await api.post("/products", {
        name: newProduct.name.trim(),
        category: newProduct.category,
        categoryLabel: selectedCatObj ? selectedCatObj.name : newProduct.category,
        price: Number(newProduct.price),
        originalPrice: newProduct.originalPrice ? Number(newProduct.originalPrice) : Number(newProduct.price),
        netWeight: newProduct.netWeight.trim() || "500g",
        grossWeight: newProduct.grossWeight.trim(),
        pieces: newProduct.pieces.trim(),
        serves: newProduct.serves.trim(),
        description: newProduct.description.trim(),
        badge: newProduct.badge.trim(),
        image: uniqueImages[0],
        images: uniqueImages,
        videoURLs: cleanVideos,
        inStock: newProduct.inStock,
        isBestseller: newProduct.isBestseller,
        isRecommended: newProduct.isRecommended,
        seoTitle: newProduct.seoTitle?.trim() || "",
        seoDescription: newProduct.seoDescription?.trim() || "",
        seoKeywords: newProduct.seoKeywords?.trim() || "",
      });

      if (res.data?.success) {
        toast.success(`Product "${newProduct.name}" created successfully!`, "Product Created");
      }

      await fetchProds(false);
      setShowAddModal(false);
      setNewProduct({
        name: "",
        category: categories[0]?.slug || "chicken",
        price: "",
        originalPrice: "",
        netWeight: "500g",
        grossWeight: "",
        pieces: "",
        serves: "",
        description: "",
        badge: "",
        image: "",
        images: [],
        videoURLs: [],
        pendingImageUrl: "",
        pendingVideoUrl: "",
        inStock: true,
        isBestseller: false,
        isRecommended: false,
        seoTitle: "",
        seoDescription: "",
        seoKeywords: "",
      });
    } catch (err: any) {
      console.error("Failed to add product:", err);
      toast.error(err.response?.data?.message || err.message || "Failed to add product", "Add Product Failed");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteProduct = async (p: any) => {
    const pId = p.id || p._id;
    toast.confirm({
      title: "Delete Product?",
      message: `Are you sure you want to delete product "${p.name}"? This action cannot be undone.`,
      confirmText: "Delete Product",
      type: "danger",
      onConfirm: async () => {
        try {
          await api.delete(`/products/${pId}`);
          toast.success(`Product "${p.name}" deleted successfully`, "Product Deleted");
          setProducts(prev => prev.filter(item => (item.id || item._id) !== pId));
          fetchProds(false);
        } catch (err: any) {
          toast.error(err.response?.data?.message || "Failed to delete product", "Delete Error");
        }
      },
    });
  };

  return (
    <div>
      <ProductFilterBar
        products={products}
        categories={categories}
        selectedCategory={selectedCategory}
        onCategoryChange={setSelectedCategory}
        selectedStock={selectedStock}
        onStockChange={setSelectedStock}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        filteredCount={filteredProducts.length}
        rightSlot={
          <button
            className="btn btn-primary"
            onClick={() => setShowAddModal(true)}
            style={{
              display: "flex",
              alignItems: "center",
              gap: "8px",
              padding: "10px 20px",
              borderRadius: "10px",
              fontWeight: 700,
              cursor: "pointer",
              backgroundColor: "#941717",
              color: "#fff",
              border: "none",
            }}
          >
            <span className="material-symbols-outlined text-[18px]">add</span>
            Add New Product
          </button>
        }
      />

      {/* Responsive styles for table actions and layout */}
      <style>{`
        @media (max-width: 1260px) {
          .product-action-group {
            flex-direction: column !important;
            align-items: stretch !important;
            gap: 6px !important;
            min-width: 95px !important;
          }
          .product-action-group .stock-btn {
            width: 100% !important;
          }
          .product-action-icons {
            display: flex !important;
            justify-content: center !important;
            gap: 8px !important;
          }
        }
      `}</style>

      <div style={{ background: "#fff", border: "1px solid #ede8e0", borderRadius: "14px", overflowX: "auto", WebkitOverflowScrolling: "touch", width: "100%", boxShadow: "0 1px 4px rgba(0,0,0,0.02)" }}>
        {loading ? (
          <div style={{ padding: "30px", textAlign: "center", color: "#73695b" }}>Loading products catalog…</div>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.875rem", minWidth: "720px" }}>
            <thead>
              <tr style={{ background: "#faf8f5", borderBottom: "1px solid #ede8e0" }}>
                {["Product", "Category", "Net Weight", "Price", "Badge", "Status", "Actions"].map(h => (
                  <th key={h} style={{ padding: "12px 16px", textAlign: "left", fontWeight: 700, color: "#423b32", fontSize: "0.8rem", whiteSpace: "nowrap" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredProducts.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ padding: "36px 16px", textAlign: "center", color: "#73695b" }}>
                    No products match the selected category or stock filter.
                  </td>
                </tr>
              ) : filteredProducts.map((p, i) => (
                <tr key={p.id || i} style={{ borderBottom: i < filteredProducts.length - 1 ? "1px solid #ede8e0" : "none" }}>
                  <td style={{ padding: "14px 16px", fontWeight: 700, color: "#171410" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                      {p.image && (
                        <img
                          src={p.image}
                          alt={p.name}
                          style={{ width: "36px", height: "36px", borderRadius: "6px", objectFit: "cover" }}
                          onError={(e) => { (e.target as HTMLElement).style.display = "none"; }}
                        />
                      )}
                      <span>{p.name}</span>
                    </div>
                  </td>
                  <td style={{ padding: "14px 16px", color: "#423b32" }}>{p.categoryLabel || p.category}</td>
                  <td style={{ padding: "14px 16px", color: "#73695b" }}>
                    <div>{p.netWeight}</div>
                    {p.pieces ? (
                      <div style={{ fontSize: "0.75rem", color: "#a89f91", marginTop: "2px" }}>
                        {p.pieces.toLowerCase().startsWith("piece") ? p.pieces : `Pieces: ${p.pieces}`}
                      </div>
                    ) : p.serves ? (
                      <div style={{ fontSize: "0.75rem", color: "#a89f91", marginTop: "2px" }}>
                        {p.serves.toLowerCase().startsWith("serve") ? p.serves : `Serves: ${p.serves}`}
                      </div>
                    ) : null}
                  </td>
                  <td style={{ padding: "14px 16px", fontWeight: 700, color: "#941717" }}>
                    ₹{p.price}
                    {p.originalPrice > p.price && (
                      <span style={{ fontSize: "0.75rem", textDecoration: "line-through", color: "#a89f91", marginLeft: "5px" }}>₹{p.originalPrice}</span>
                    )}
                  </td>
                  <td style={{ padding: "14px 16px" }}>
                    {p.badge ? (
                      <Badge label={p.badge} color={p.badge.toLowerCase().includes("recommend") ? "#059669" : "#d97706"} />
                    ) : p.isRecommended ? (
                      <Badge label="Recommended" color="#059669" />
                    ) : (
                      "—"
                    )}
                  </td>
                  <td style={{ padding: "14px 16px" }}><Badge label={p.inStock ? "In Stock" : "Out of Stock"} color={p.inStock ? "#059669" : "#d97706"} /></td>
                  <td style={{ padding: "14px 16px", whiteSpace: "nowrap" }}>
                    <div className="product-action-group" style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                      {/* Consistent Toggle Stock Button with Fixed Width */}
                      <button
                        className="stock-btn"
                        onClick={() => toggleStock(p.id || p._id, p.inStock)}
                        disabled={togglingId === (p.id || p._id)}
                        style={{
                          border: "1px solid #d1cbbf",
                          borderRadius: "8px",
                          padding: "6px 10px",
                          fontSize: "0.775rem",
                          fontWeight: 600,
                          cursor: "pointer",
                          background: p.inStock ? "#f5f2eb" : "#fef3c7",
                          color: p.inStock ? "#423b32" : "#92400e",
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          width: "95px",
                          height: "32px",
                          boxSizing: "border-box",
                        }}
                        title={p.inStock ? "Currently In Stock. Click to set Out of Stock" : "Currently Out of Stock. Click to set In Stock"}
                      >
                        {togglingId === (p.id || p._id) ? "Updating…" : "Toggle Stock"}
                      </button>

                      <div className="product-action-icons" style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                        <AdminEditButton
                          onClick={() => handleStartEdit(p)}
                          title="Edit Product"
                        />
                        <AdminDeleteButton
                          onClick={() => handleDeleteProduct(p)}
                          title="Delete Product"
                        />
                      </div>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* ─── ADD PRODUCT MODAL ─── */}
      {showAddModal && (
        <div style={{
          position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)",
          display: "flex", justifyContent: "center", alignItems: "center", zIndex: 1000, padding: "16px"
        }}>
          <div style={{ background: "#fff", padding: "28px", borderRadius: "16px", width: "100%", maxWidth: "520px", maxHeight: "90vh", overflowY: "auto", boxShadow: "0 10px 30px rgba(0,0,0,0.2)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
              <h3 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 800, color: "#171410" }}>Add New Product</h3>
              <button onClick={() => setShowAddModal(false)} style={{ background: "none", border: "none", cursor: "pointer", color: "#73695b" }}>
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            <form onSubmit={handleAddProduct} noValidate style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Product Name *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Fresh Chicken Curry Cut, Rohu Fish Steaks"
                  value={newProduct.name}
                  onChange={e => setNewProduct({ ...newProduct, name: e.target.value })}
                  style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", boxSizing: "border-box" }}
                />
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Category *</label>
                  <select
                    value={newProduct.category}
                    onChange={e => setNewProduct({ ...newProduct, category: e.target.value })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", background: "#fff", boxSizing: "border-box" }}
                  >
                    {categories.length > 0 ? (
                      categories.map(c => (
                        <option key={c.slug} value={c.slug}>{c.name}</option>
                      ))
                    ) : (
                      <>
                        <option value="chicken">Fresh Chicken</option>
                        <option value="mutton">Rich Mutton</option>
                        <option value="fish">Fish &amp; Seafood</option>
                        <option value="eggs">Farm Eggs</option>
                      </>
                    )}
                  </select>
                </div>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Badge (Optional)</label>
                  <input
                    type="text"
                    placeholder="e.g. Bestseller, Special Cut"
                    value={newProduct.badge}
                    onChange={e => setNewProduct({ ...newProduct, badge: e.target.value })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.85rem", boxSizing: "border-box" }}
                  />
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Selling Price (₹) *</label>
                  <input
                    type="number"
                    required
                    min="1"
                    placeholder="e.g. 240"
                    value={newProduct.price}
                    onChange={e => setNewProduct({ ...newProduct, price: e.target.value })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", boxSizing: "border-box" }}
                  />
                </div>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Original / MRP (₹)</label>
                  <input
                    type="number"
                    min="0"
                    placeholder="e.g. 270"
                    value={newProduct.originalPrice}
                    onChange={e => setNewProduct({ ...newProduct, originalPrice: e.target.value })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", boxSizing: "border-box" }}
                  />
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Net Weight *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. 500g, 1kg, 6 Pieces"
                    value={newProduct.netWeight}
                    onChange={e => setNewProduct({ ...newProduct, netWeight: e.target.value })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.85rem", boxSizing: "border-box" }}
                  />
                </div>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Gross Weight</label>
                  <input
                    type="text"
                    placeholder="e.g. 550g"
                    value={newProduct.grossWeight}
                    onChange={e => setNewProduct({ ...newProduct, grossWeight: e.target.value })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.85rem", boxSizing: "border-box" }}
                  />
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Serving (Optional)</label>
                  <input
                    type="text"
                    placeholder="e.g. 3-4 People"
                    value={newProduct.serves}
                    onChange={e => setNewProduct({ ...newProduct, serves: e.target.value })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.85rem", boxSizing: "border-box" }}
                  />
                </div>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>No. of Pieces (Optional)</label>
                  <input
                    type="text"
                    placeholder="e.g. 20-25 Pieces"
                    value={newProduct.pieces}
                    onChange={e => setNewProduct({ ...newProduct, pieces: e.target.value })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.85rem", boxSizing: "border-box" }}
                  />
                </div>
              </div>

              {/* Product Media: Photos and Videos */}
              <ProductMediaManager
                images={[newProduct.image, ...newProduct.images].filter(Boolean)}
                onImagesChange={(imgs) => {
                  setNewProduct(prev => ({
                    ...prev,
                    image: imgs[0] || "",
                    images: imgs.slice(1),
                    pendingImageUrl: "",
                  }));
                }}
                videoURLs={newProduct.videoURLs}
                onVideoURLsChange={(vids) => {
                  setNewProduct(prev => ({
                    ...prev,
                    videoURLs: vids,
                    pendingVideoUrl: "",
                  }));
                }}
                pendingImageUrl={newProduct.pendingImageUrl}
                onPendingImageUrlChange={(val) => {
                  setNewProduct(prev => ({ ...prev, pendingImageUrl: val }));
                }}
                pendingVideoUrl={newProduct.pendingVideoUrl}
                onPendingVideoUrlChange={(val) => {
                  setNewProduct(prev => ({ ...prev, pendingVideoUrl: val }));
                }}
              />

              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Description</label>
                <textarea
                  rows={2}
                  placeholder="Brief description of cut and freshness..."
                  value={newProduct.description}
                  onChange={e => setNewProduct({ ...newProduct, description: e.target.value })}
                  style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.85rem", boxSizing: "border-box", resize: "vertical" }}
                />
              </div>

              {/* Product SEO Settings (Optional) */}
              <div style={{ background: "#fbf9f6", border: "1px solid #ede8e0", borderRadius: "10px", padding: "14px", marginTop: "2px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "6px", marginBottom: "10px", color: "#171410", fontSize: "0.85rem", fontWeight: 700 }}>
                  <span className="material-symbols-outlined text-[18px]" style={{ color: "#941717" }}>travel_explore</span>
                  <span>Search Engine Optimization (SEO)</span>
                  <span style={{ fontSize: "0.72rem", color: "#73695b", fontWeight: 500, marginLeft: "auto" }}>Optional</span>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                  <div>
                    <label style={{ display: "block", fontSize: "0.78rem", fontWeight: 600, color: "#423b32", marginBottom: "3px" }}>
                      SEO Meta Title
                    </label>
                    <input
                      type="text"
                      placeholder={newProduct.name ? `${newProduct.name} — Fresh & Hygienic in Ranchi | TeFFe` : "e.g. Fresh Chicken Curry Cut in Ranchi | TeFFe"}
                      value={newProduct.seoTitle}
                      onChange={e => setNewProduct({ ...newProduct, seoTitle: e.target.value })}
                      style={{ padding: "8px 10px", borderRadius: "6px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.82rem", boxSizing: "border-box" }}
                    />
                    <span style={{ fontSize: "0.7rem", color: "#73695b" }}>Leave blank to auto-generate default title from product name.</span>
                  </div>

                  <div>
                    <label style={{ display: "block", fontSize: "0.78rem", fontWeight: 600, color: "#423b32", marginBottom: "3px" }}>
                      SEO Meta Description
                    </label>
                    <textarea
                      rows={2}
                      placeholder={newProduct.description ? `${newProduct.description.slice(0, 140)}... Order online with 90-min delivery in Ranchi.` : "Auto-generated from description & specs if left empty"}
                      value={newProduct.seoDescription}
                      onChange={e => setNewProduct({ ...newProduct, seoDescription: e.target.value })}
                      style={{ padding: "8px 10px", borderRadius: "6px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.82rem", boxSizing: "border-box", resize: "vertical" }}
                    />
                  </div>

                  <div>
                    <label style={{ display: "block", fontSize: "0.78rem", fontWeight: 600, color: "#423b32", marginBottom: "3px" }}>
                      SEO Keywords (comma-separated)
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. fresh chicken, curry cut, buy chicken ranchi, halal chicken"
                      value={newProduct.seoKeywords}
                      onChange={e => setNewProduct({ ...newProduct, seoKeywords: e.target.value })}
                      style={{ padding: "8px 10px", borderRadius: "6px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.82rem", boxSizing: "border-box" }}
                    />
                  </div>
                </div>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginTop: "4px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <input
                    type="checkbox"
                    id="prodInStock"
                    checked={newProduct.inStock}
                    onChange={e => setNewProduct({ ...newProduct, inStock: e.target.checked })}
                    style={{ width: "16px", height: "16px", accentColor: "#941717", cursor: "pointer" }}
                  />
                  <label htmlFor="prodInStock" style={{ fontSize: "0.85rem", fontWeight: 600, color: "#423b32", cursor: "pointer" }}>
                    Available in stock immediately
                  </label>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <input
                    type="checkbox"
                    id="prodIsBestseller"
                    checked={newProduct.isBestseller}
                    onChange={e => setNewProduct({ ...newProduct, isBestseller: e.target.checked })}
                    style={{ width: "16px", height: "16px", accentColor: "#941717", cursor: "pointer" }}
                  />
                  <label htmlFor="prodIsBestseller" style={{ fontSize: "0.85rem", fontWeight: 600, color: "#423b32", cursor: "pointer" }}>
                    Mark as Bestseller/Trending
                  </label>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <input
                    type="checkbox"
                    id="prodIsRecommended"
                    checked={newProduct.isRecommended}
                    onChange={e => {
                      const checked = e.target.checked;
                      setNewProduct(prev => ({
                        ...prev,
                        isRecommended: checked,
                        badge: checked
                          ? (prev.badge && !prev.badge.toLowerCase().includes("recommend") ? prev.badge : "Recommended")
                          : (prev.badge.toLowerCase() === "recommended" ? "" : prev.badge)
                      }));
                    }}
                    style={{ width: "16px", height: "16px", accentColor: "#941717", cursor: "pointer" }}
                  />
                  <label htmlFor="prodIsRecommended" style={{ fontSize: "0.85rem", fontWeight: 600, color: "#423b32", cursor: "pointer" }}>
                    Mark as Recommended
                  </label>
                </div>
              </div>

              <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end", marginTop: "14px" }}>
                <button type="button" className="btn" disabled={submitting} onClick={() => setShowAddModal(false)} style={{ padding: "9px 18px", borderRadius: "8px" }}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={submitting} style={{ padding: "9px 24px", borderRadius: "8px" }}>
                  {submitting ? "Adding…" : "Add Product"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── EDIT PRODUCT MODAL ─── */}
      {editingProduct && (
        <div style={{
          position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)",
          display: "flex", justifyContent: "center", alignItems: "center", zIndex: 1000, padding: "16px"
        }}>
          <div style={{ background: "#fff", padding: "28px", borderRadius: "16px", width: "100%", maxWidth: "520px", maxHeight: "90vh", overflowY: "auto", boxShadow: "0 10px 30px rgba(0,0,0,0.2)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
              <div>
                <h3 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 800, color: "#171410" }}>Edit Product</h3>
                <p style={{ margin: "4px 0 0 0", fontSize: "0.8rem", color: "#73695b" }}>Update price, name, category, or stock details</p>
              </div>
              <button onClick={() => setEditingProduct(null)} style={{ background: "none", border: "none", cursor: "pointer", color: "#73695b" }}>
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            <form onSubmit={handleSaveEdit} noValidate style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Product Name *</label>
                <input
                  type="text"
                  required
                  value={editProductForm.name}
                  onChange={e => setEditProductForm({ ...editProductForm, name: e.target.value })}
                  style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", boxSizing: "border-box" }}
                />
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Category *</label>
                  <select
                    value={editProductForm.category}
                    onChange={e => setEditProductForm({ ...editProductForm, category: e.target.value })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", background: "#fff", boxSizing: "border-box" }}
                  >
                    {categories.length > 0 ? (
                      categories.map(c => (
                        <option key={c.slug} value={c.slug}>{c.name}</option>
                      ))
                    ) : (
                      <>
                        <option value="chicken">Fresh Chicken</option>
                        <option value="mutton">Rich Mutton</option>
                        <option value="fish">Fish &amp; Seafood</option>
                        <option value="eggs">Farm Eggs</option>
                      </>
                    )}
                  </select>
                </div>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Badge</label>
                  <input
                    type="text"
                    placeholder="e.g. Bestseller, Special Cut"
                    value={editProductForm.badge}
                    onChange={e => setEditProductForm({ ...editProductForm, badge: e.target.value })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.85rem", boxSizing: "border-box" }}
                  />
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Selling Price (₹) *</label>
                  <input
                    type="number"
                    required
                    min="1"
                    placeholder="e.g. 240"
                    value={editProductForm.price}
                    onChange={e => setEditProductForm({ ...editProductForm, price: e.target.value })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", boxSizing: "border-box" }}
                  />
                </div>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Original / MRP (₹)</label>
                  <input
                    type="number"
                    min="0"
                    placeholder="e.g. 270"
                    value={editProductForm.originalPrice}
                    onChange={e => setEditProductForm({ ...editProductForm, originalPrice: e.target.value })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", boxSizing: "border-box" }}
                  />
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Net Weight *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. 500g, 1kg, 6 Pieces"
                    value={editProductForm.netWeight}
                    onChange={e => setEditProductForm({ ...editProductForm, netWeight: e.target.value })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.85rem", boxSizing: "border-box" }}
                  />
                </div>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Gross Weight</label>
                  <input
                    type="text"
                    placeholder="e.g. 550g"
                    value={editProductForm.grossWeight}
                    onChange={e => setEditProductForm({ ...editProductForm, grossWeight: e.target.value })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.85rem", boxSizing: "border-box" }}
                  />
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Serving (Optional)</label>
                  <input
                    type="text"
                    placeholder="e.g. 3-4 People"
                    value={editProductForm.serves}
                    onChange={e => setEditProductForm({ ...editProductForm, serves: e.target.value })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.85rem", boxSizing: "border-box" }}
                  />
                </div>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>No. of Pieces (Optional)</label>
                  <input
                    type="text"
                    placeholder="e.g. 20-25 Pieces"
                    value={editProductForm.pieces}
                    onChange={e => setEditProductForm({ ...editProductForm, pieces: e.target.value })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.85rem", boxSizing: "border-box" }}
                  />
                </div>
              </div>

              {/* Product Media: Photos and Videos */}
              <ProductMediaManager
                images={[editProductForm.image, ...editProductForm.images].filter(Boolean)}
                onImagesChange={(imgs) => {
                  setEditProductForm(prev => ({
                    ...prev,
                    image: imgs[0] || "",
                    images: imgs.slice(1),
                    pendingImageUrl: "",
                  }));
                }}
                videoURLs={editProductForm.videoURLs}
                onVideoURLsChange={(vids) => {
                  setEditProductForm(prev => ({
                    ...prev,
                    videoURLs: vids,
                    pendingVideoUrl: "",
                  }));
                }}
                pendingImageUrl={editProductForm.pendingImageUrl}
                onPendingImageUrlChange={(val) => {
                  setEditProductForm(prev => ({ ...prev, pendingImageUrl: val }));
                }}
                pendingVideoUrl={editProductForm.pendingVideoUrl}
                onPendingVideoUrlChange={(val) => {
                  setEditProductForm(prev => ({ ...prev, pendingVideoUrl: val }));
                }}
              />

              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Description</label>
                <textarea
                  rows={2}
                  placeholder="Brief description of cut and freshness..."
                  value={editProductForm.description}
                  onChange={e => setEditProductForm({ ...editProductForm, description: e.target.value })}
                  style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.85rem", boxSizing: "border-box", resize: "vertical" }}
                />
              </div>

              {/* Product SEO Settings (Optional) */}
              <div style={{ background: "#fbf9f6", border: "1px solid #ede8e0", borderRadius: "10px", padding: "14px", marginTop: "2px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "6px", marginBottom: "10px", color: "#171410", fontSize: "0.85rem", fontWeight: 700 }}>
                  <span className="material-symbols-outlined text-[18px]" style={{ color: "#941717" }}>travel_explore</span>
                  <span>Search Engine Optimization (SEO)</span>
                  <span style={{ fontSize: "0.72rem", color: "#73695b", fontWeight: 500, marginLeft: "auto" }}>Optional</span>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                  <div>
                    <label style={{ display: "block", fontSize: "0.78rem", fontWeight: 600, color: "#423b32", marginBottom: "3px" }}>
                      SEO Meta Title
                    </label>
                    <input
                      type="text"
                      placeholder={editProductForm.name ? `${editProductForm.name} — Fresh & Hygienic in Ranchi | TeFFe` : "e.g. Fresh Chicken Curry Cut in Ranchi | TeFFe"}
                      value={editProductForm.seoTitle}
                      onChange={e => setEditProductForm({ ...editProductForm, seoTitle: e.target.value })}
                      style={{ padding: "8px 10px", borderRadius: "6px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.82rem", boxSizing: "border-box" }}
                    />
                    <span style={{ fontSize: "0.7rem", color: "#73695b" }}>Leave blank to auto-generate default title from product name.</span>
                  </div>

                  <div>
                    <label style={{ display: "block", fontSize: "0.78rem", fontWeight: 600, color: "#423b32", marginBottom: "3px" }}>
                      SEO Meta Description
                    </label>
                    <textarea
                      rows={2}
                      placeholder={editProductForm.description ? `${editProductForm.description.slice(0, 140)}... Order online with 90-min delivery in Ranchi.` : "Auto-generated from description & specs if left empty"}
                      value={editProductForm.seoDescription}
                      onChange={e => setEditProductForm({ ...editProductForm, seoDescription: e.target.value })}
                      style={{ padding: "8px 10px", borderRadius: "6px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.82rem", boxSizing: "border-box", resize: "vertical" }}
                    />
                  </div>

                  <div>
                    <label style={{ display: "block", fontSize: "0.78rem", fontWeight: 600, color: "#423b32", marginBottom: "3px" }}>
                      SEO Keywords (comma-separated)
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. fresh chicken, curry cut, buy chicken ranchi, halal chicken"
                      value={editProductForm.seoKeywords}
                      onChange={e => setEditProductForm({ ...editProductForm, seoKeywords: e.target.value })}
                      style={{ padding: "8px 10px", borderRadius: "6px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.82rem", boxSizing: "border-box" }}
                    />
                  </div>
                </div>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginTop: "4px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <input
                    type="checkbox"
                    id="editProdInStock"
                    checked={editProductForm.inStock}
                    onChange={e => setEditProductForm({ ...editProductForm, inStock: e.target.checked })}
                    style={{ width: "16px", height: "16px", accentColor: "#941717", cursor: "pointer" }}
                  />
                  <label htmlFor="editProdInStock" style={{ fontSize: "0.85rem", fontWeight: 600, color: "#423b32", cursor: "pointer" }}>
                    Available in stock
                  </label>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <input
                    type="checkbox"
                    id="editProdIsBestseller"
                    checked={editProductForm.isBestseller}
                    onChange={e => setEditProductForm({ ...editProductForm, isBestseller: e.target.checked })}
                    style={{ width: "16px", height: "16px", accentColor: "#941717", cursor: "pointer" }}
                  />
                  <label htmlFor="editProdIsBestseller" style={{ fontSize: "0.85rem", fontWeight: 600, color: "#423b32", cursor: "pointer" }}>
                    Mark as Bestseller/Trending
                  </label>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <input
                    type="checkbox"
                    id="editProdIsRecommended"
                    checked={editProductForm.isRecommended}
                    onChange={e => {
                      const checked = e.target.checked;
                      setEditProductForm(prev => ({
                        ...prev,
                        isRecommended: checked,
                        badge: checked
                          ? (prev.badge && !prev.badge.toLowerCase().includes("recommend") ? prev.badge : "Recommended")
                          : (prev.badge.toLowerCase() === "recommended" ? "" : prev.badge)
                      }));
                    }}
                    style={{ width: "16px", height: "16px", accentColor: "#941717", cursor: "pointer" }}
                  />
                  <label htmlFor="editProdIsRecommended" style={{ fontSize: "0.85rem", fontWeight: 600, color: "#423b32", cursor: "pointer" }}>
                    Mark as Recommended
                  </label>
                </div>
              </div>

              <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end", marginTop: "14px" }}>
                <button type="button" className="btn" disabled={submittingEdit} onClick={() => setEditingProduct(null)} style={{ padding: "9px 18px", borderRadius: "8px" }}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={submittingEdit} style={{ padding: "9px 24px", borderRadius: "8px" }}>
                  {submittingEdit ? "Saving…" : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function CategoriesTab() {
  const [categories, setCategories] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingCategory, setEditingCategory] = useState<any | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [newCat, setNewCat] = useState({
    name: "",
    slug: "",
    tagline: "",
    icon: "",
    image: "",
    order: 1,
    isActive: true,
  });

  const fetchCategories = () => {
    setLoading(true);
    api.get<{ success: boolean; categories: any[] }>("/categories")
      .then(res => {
        if (res.data.success) {
          setCategories(res.data.categories || []);
        }
      })
      .catch(err => console.warn("Failed to fetch categories:", err))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchCategories();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCat.name.trim()) {
      alert("Please enter a category name");
      return;
    }
    setSubmitting(true);
    try {
      const slug = newCat.name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
      const maxOrder = categories.reduce((max, c) => Math.max(max, Number(c.order) || 0), 0);
      await api.post("/super-admin/categories", {
        name: newCat.name.trim(),
        slug,
        tagline: newCat.tagline,
        image: newCat.image,
        order: Number(newCat.order) || (maxOrder + 1),
        isActive: newCat.isActive,
      });
      fetchCategories();
      setShowAddModal(false);
      setNewCat({
        name: "",
        slug: "",
        tagline: "",
        icon: "",
        image: "",
        order: maxOrder + 2,
        isActive: true,
      });
    } catch (err: any) {
      alert(err.response?.data?.message || "Failed to create category");
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCategory || !editingCategory.name.trim()) {
      alert("Please enter category name");
      return;
    }
    setSubmitting(true);
    const targetId = editingCategory.slug || editingCategory._id || editingCategory.id;
    try {
      await api.put(`/super-admin/categories/${targetId}`, {
        name: editingCategory.name,
        tagline: editingCategory.tagline,
        image: editingCategory.image,
        order: Number(editingCategory.order) || 0,
        isActive: editingCategory.isActive,
      });
      fetchCategories();
      setEditingCategory(null);
    } catch (err: any) {
      alert(err.response?.data?.message || "Failed to update category");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (cat: any) => {
    toast.confirm({
      title: "Delete Category?",
      message: `Are you sure you want to delete category "${cat.name}"? It will be removed from both the customer website and mobile app.`,
      confirmText: "Delete Category",
      type: "danger",
      onConfirm: async () => {
        const targetId = cat.slug || cat._id || cat.id;
        try {
          await api.delete(`/super-admin/categories/${targetId}`);
          toast.success(`Category "${cat.name}" deleted successfully`, "Category Deleted");
          fetchCategories();
        } catch (err: any) {
          toast.error(err.response?.data?.message || "Failed to delete category", "Delete Error");
        }
      },
    });
  };

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", marginBottom: "20px", flexWrap: "wrap", gap: "12px" }}>
        <button
          className="btn btn-primary"
          onClick={() => {
            setNewCat({
              name: "",
              slug: "",
              tagline: "",
              icon: "",
              image: "",
              order: categories.reduce((max, c) => Math.max(max, Number(c.order) || 0), 0) + 1,
              isActive: true,
            });
            setShowAddModal(true);
          }}
          style={{
            display: "flex",
            alignItems: "center",
            gap: "8px",
            padding: "10px 20px",
            borderRadius: "10px",
            fontWeight: 700,
            cursor: "pointer",
            backgroundColor: "#941717",
            color: "#fff",
            border: "none",
          }}
        >
          <span className="material-symbols-outlined text-[18px]">add</span>
          Add New Category
        </button>
      </div>

      {loading ? (
        <div style={{ textAlign: "center", padding: "40px", color: "#73695b" }}>Loading categories…</div>
      ) : categories.length === 0 ? (
        <div style={{ textAlign: "center", padding: "60px 20px", background: "#fff", borderRadius: "14px", border: "1px solid #ede8e0" }}>
          <span className="material-symbols-outlined text-[48px]" style={{ color: "#a89f91", marginBottom: "12px" }}>category</span>
          <h3 style={{ fontSize: "1.1rem", fontWeight: 700, color: "#171410" }}>No Categories Configured</h3>
          <p style={{ color: "#73695b", fontSize: "0.85rem", marginTop: "4px" }}>Add your first category to populate products.</p>
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: "18px" }}>
          {categories.map((c: any) => (
            <div
              key={c.slug}
              style={{
                background: "#fff",
                border: "1px solid #ede8e0",
                borderRadius: "14px",
                overflow: "hidden",
                boxShadow: "0 2px 8px rgba(0,0,0,0.04)",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
              }}
            >
              {/* Category Image Header / Banner */}
              <div style={{ height: "130px", width: "100%", background: "#1c1815", position: "relative", overflow: "hidden" }}>
                {c.image ? (
                  <img
                    src={c.image}
                    alt={c.name}
                    style={{ width: "100%", height: "100%", objectFit: "cover" }}
                    onError={(e) => { (e.target as HTMLElement).style.display = "none"; }}
                  />
                ) : (
                  <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", color: "#73695b" }}>
                    <span className="material-symbols-outlined text-[42px]">image</span>
                  </div>
                )}
                <div style={{ position: "absolute", top: "10px", right: "10px", display: "flex", gap: "6px" }}>
                  <span style={{ background: "rgba(0,0,0,0.75)", color: "#fff", fontSize: "0.72rem", fontWeight: 800, padding: "3px 8px", borderRadius: "6px", backdropFilter: "blur(4px)" }}>
                    Order #{c.order}
                  </span>
                  <span style={{ background: c.isActive ? "#059669" : "#64748b", color: "#fff", fontSize: "0.72rem", fontWeight: 800, padding: "3px 8px", borderRadius: "6px" }}>
                    {c.isActive ? "ACTIVE" : "INACTIVE"}
                  </span>
                </div>
              </div>

              {/* Body */}
              <div style={{ padding: "16px" }}>
                <div style={{ marginBottom: "8px" }}>
                  <div style={{ fontWeight: 800, color: "#171410", fontSize: "1.15rem" }}>{c.name}</div>
                </div>
                <div style={{ color: "#73695b", fontSize: "0.85rem", minHeight: "36px" }}>{c.tagline || "No description"}</div>

                {/* Actions */}
                <div style={{ display: "flex", gap: "8px", borderTop: "1px solid #f1ece4", paddingTop: "12px", marginTop: "12px" }}>
                  <button
                    onClick={() => setEditingCategory({ ...c })}
                    style={{
                      flex: 1,
                      padding: "8px 12px",
                      borderRadius: "8px",
                      border: "1px solid #ede8e0",
                      background: "#f9f8f6",
                      color: "#423b32",
                      fontSize: "0.8rem",
                      fontWeight: 700,
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: "5px",
                    }}
                  >
                    <span className="material-symbols-outlined text-[16px]">edit</span>
                    Edit
                  </button>

                  <button
                    onClick={() => handleDelete(c)}
                    style={{
                      padding: "8px 14px",
                      borderRadius: "8px",
                      border: "1px solid #fee2e2",
                      background: "#fff5f5",
                      color: "#dc2626",
                      fontSize: "0.8rem",
                      fontWeight: 700,
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      gap: "4px",
                    }}
                  >
                    <span className="material-symbols-outlined text-[16px]">delete</span>
                    Delete
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ─── ADD CATEGORY MODAL ─── */}
      {showAddModal && (
        <div style={{
          position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)",
          display: "flex", justifyContent: "center", alignItems: "center", zIndex: 1000, padding: "16px"
        }}>
          <div style={{ background: "#fff", padding: "28px", borderRadius: "16px", width: "100%", maxWidth: "480px", boxShadow: "0 10px 30px rgba(0,0,0,0.2)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
              <h3 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 800, color: "#171410" }}>Add New Category</h3>
              <button onClick={() => setShowAddModal(false)} style={{ background: "none", border: "none", cursor: "pointer", color: "#73695b" }}>
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            <form onSubmit={handleCreate} style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Category Name *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Desi Chicken, Marinated & Ready-to-Cook"
                  value={newCat.name}
                  onChange={e => setNewCat({ ...newCat, name: e.target.value })}
                  style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", boxSizing: "border-box" }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Tagline / Short Description</label>
                <input
                  type="text"
                  placeholder="e.g. Free-range country chicken cut fresh"
                  value={newCat.tagline}
                  onChange={e => setNewCat({ ...newCat, tagline: e.target.value })}
                  style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.85rem", boxSizing: "border-box" }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Image URL</label>
                <div style={{ display: "flex", gap: "8px" }}>
                  <input
                    type="url"
                    placeholder="https://images.unsplash.com/..."
                    value={newCat.image}
                    onChange={e => setNewCat({ ...newCat, image: e.target.value })}
                    style={{ flex: 1, padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", fontSize: "0.85rem", boxSizing: "border-box" }}
                  />
                  <FileUploadButton
                    folder="categories"
                    label="Upload"
                    onUploadSuccess={(url) => setNewCat(prev => ({ ...prev, image: url }))}
                  />
                </div>
                {newCat.image.trim() && (
                  <div style={{ marginTop: "8px", height: "90px", borderRadius: "8px", overflow: "hidden", border: "1px solid #e5e0d8", background: "#1c1815" }}>
                    <img src={newCat.image} alt="Preview" style={{ width: "100%", height: "100%", objectFit: "cover" }} onError={e => (e.target as HTMLElement).style.display = "none"} />
                  </div>
                )}
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", alignItems: "center" }}>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Display Order</label>
                  <input
                    type="number"
                    min="1"
                    value={newCat.order}
                    onChange={e => setNewCat({ ...newCat, order: parseInt(e.target.value) || 1 })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.85rem", boxSizing: "border-box" }}
                  />
                </div>
                <div style={{ marginTop: "18px" }}>
                  <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.85rem", fontWeight: 700, color: "#423b32", cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={newCat.isActive}
                      onChange={e => setNewCat({ ...newCat, isActive: e.target.checked })}
                      style={{ width: "16px", height: "16px", accentColor: "#941717" }}
                    />
                    Active Live
                  </label>
                </div>
              </div>

              <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end", marginTop: "14px" }}>
                <button type="button" className="btn" disabled={submitting} onClick={() => setShowAddModal(false)} style={{ padding: "9px 18px", borderRadius: "8px" }}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={submitting} style={{ padding: "9px 24px", borderRadius: "8px" }}>
                  {submitting ? "Adding…" : "Create Category"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── EDIT CATEGORY MODAL ─── */}
      {editingCategory && (
        <div style={{
          position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)",
          display: "flex", justifyContent: "center", alignItems: "center", zIndex: 1000, padding: "16px"
        }}>
          <div style={{ background: "#fff", padding: "28px", borderRadius: "16px", width: "100%", maxWidth: "480px", boxShadow: "0 10px 30px rgba(0,0,0,0.2)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
              <h3 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 800, color: "#171410" }}>Edit Category</h3>
              <button onClick={() => setEditingCategory(null)} style={{ background: "none", border: "none", cursor: "pointer", color: "#73695b" }}>
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            <form onSubmit={handleUpdate} style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Category Name *</label>
                <input
                  type="text"
                  required
                  value={editingCategory.name}
                  onChange={e => setEditingCategory({ ...editingCategory, name: e.target.value })}
                  style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", boxSizing: "border-box" }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Tagline / Short Description</label>
                <input
                  type="text"
                  value={editingCategory.tagline || ""}
                  onChange={e => setEditingCategory({ ...editingCategory, tagline: e.target.value })}
                  style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.85rem", boxSizing: "border-box" }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Image URL</label>
                <div style={{ display: "flex", gap: "8px" }}>
                  <input
                    type="url"
                    value={editingCategory.image || ""}
                    onChange={e => setEditingCategory({ ...editingCategory, image: e.target.value })}
                    style={{ flex: 1, padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", fontSize: "0.85rem", boxSizing: "border-box" }}
                  />
                  <FileUploadButton
                    folder="categories"
                    label="Upload"
                    onUploadSuccess={(url) => setEditingCategory((prev: any) => ({ ...prev, image: url }))}
                  />
                </div>
                {editingCategory.image && (
                  <div style={{ marginTop: "8px", height: "90px", borderRadius: "8px", overflow: "hidden", border: "1px solid #e5e0d8", background: "#1c1815" }}>
                    <img src={editingCategory.image} alt="Preview" style={{ width: "100%", height: "100%", objectFit: "cover" }} onError={e => (e.target as HTMLElement).style.display = "none"} />
                  </div>
                )}
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", alignItems: "center" }}>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Display Order</label>
                  <input
                    type="number"
                    min="1"
                    value={editingCategory.order || 1}
                    onChange={e => setEditingCategory({ ...editingCategory, order: parseInt(e.target.value) || 1 })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.85rem", boxSizing: "border-box" }}
                  />
                </div>
                <div style={{ marginTop: "18px" }}>
                  <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.85rem", fontWeight: 700, color: "#423b32", cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={editingCategory.isActive}
                      onChange={e => setEditingCategory({ ...editingCategory, isActive: e.target.checked })}
                      style={{ width: "16px", height: "16px", accentColor: "#941717" }}
                    />
                    Active Live
                  </label>
                </div>
              </div>

              <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end", marginTop: "14px" }}>
                <button type="button" className="btn" disabled={submitting} onClick={() => setEditingCategory(null)} style={{ padding: "9px 18px", borderRadius: "8px" }}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={submitting} style={{ padding: "9px 24px", borderRadius: "8px" }}>
                  {submitting ? "Saving…" : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function OrdersTab() {
  const [orders, setOrders] = useState<any[]>([]);
  const [stores, setStores] = useState<any[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [isExporting, setIsExporting] = useState(false);
  const [statusFilter, setStatusFilter] = useState("All");
  const [storeFilter, setStoreFilter] = useState("all");
  const [areaFilter, setAreaFilter] = useState("All");
  const [dateFilter, setDateFilter] = useState("");
  const [page, setPage] = useState(1);
  const [trackTarget, setTrackTarget] = useState<TrackRiderTarget | null>(null);
  const pageSize = 50;

  useEffect(() => {
    api.get<{ success: boolean; stores: any[] }>("/super-admin/stores")
      .then(res => {
        if (res.data.success && Array.isArray(res.data.stores)) {
          setStores(res.data.stores);
        }
      })
      .catch(err => console.warn("Failed to fetch stores in OrdersTab:", err));
  }, []);

  useEffect(() => {
    setLoading(true);
    const params = new URLSearchParams();
    params.set("page", String(page));
    params.set("limit", String(pageSize));
    if (statusFilter !== "All") params.set("status", statusFilter);
    if (storeFilter !== "all") params.set("storeId", storeFilter);
    if (areaFilter !== "All") params.set("area", areaFilter);
    if (dateFilter) params.set("date", dateFilter);

    api.get<{ success: boolean; orders: any[]; totalCount?: number; count?: number }>(`/super-admin/orders?${params.toString()}`)
      .then(res => {
        if (res.data.success) {
          setOrders(res.data.orders || []);
          setTotalCount(res.data.totalCount ?? res.data.count ?? (res.data.orders || []).length);
        }
      })
      .catch(err => console.warn("Failed to fetch paginated orders:", err))
      .finally(() => setLoading(false));
  }, [page, statusFilter, storeFilter, areaFilter, dateFilter]);

  // Reset pagination to page 1 whenever filters change
  const handleStatusFilterChange = (st: string) => {
    setStatusFilter(st);
    setPage(1);
  };

  const handleStoreFilterChange = (stId: string) => {
    setStoreFilter(stId);
    setPage(1);
  };

  const handleAreaFilterChange = (ar: string) => {
    setAreaFilter(ar);
    setPage(1);
  };

  const handleDateFilterChange = (dt: string) => {
    setDateFilter(dt);
    setPage(1);
  };

  const handleExportCSV = async () => {
    try {
      setIsExporting(true);
      const res = await api.get("/super-admin/orders/export", {
        params: {
          status: statusFilter !== "All" ? statusFilter : undefined,
          storeId: storeFilter !== "all" ? storeFilter : undefined,
          area: areaFilter !== "All" && areaFilter.trim() ? areaFilter.trim() : undefined,
          date: dateFilter || undefined,
        },
        responseType: "blob",
      });

      const blob = new Blob([res.data], { type: "text/csv;charset=utf-8;" });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      const dateStr = new Date().toISOString().split("T")[0];
      const storeLabel = storeFilter !== "all" ? `store_${storeFilter}` : "platform";
      link.setAttribute("download", `teffes_${storeLabel}_orders_${dateStr}.csv`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error("Failed to export platform orders CSV:", err);
      toast.error("Failed to export orders CSV. Please try again.", "Export Error");
    } finally {
      setIsExporting(false);
    }
  };

  const availableAreas = useMemo(() => {
    return ["Kishore Ganj", "Doranda", "Harmu", "Lalpur", "Argora", "Booty More", "Kantatoli", "Ratu Road", "Bariatu", "Morabadi", "Hinoo"];
  }, []);

  const paginatedOrders = orders;


  return (
    <div>
      {/* Filter toolbar: Status pills + Area/Pincode selector + Date filter */}
      <div style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        flexWrap: "wrap",
        gap: "12px",
        marginBottom: "16px",
        background: "#faf8f5",
        padding: "12px 16px",
        borderRadius: "12px",
        border: "1px solid #ede8e0",
      }}>
        {/* Status filter pills */}
        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
          {["All", "Pending", "Cutting", "Ready", "Out for Delivery", "Delivered"].map(s => (
            <button
              key={s}
              onClick={() => handleStatusFilterChange(s)}
              style={{
                padding: "6px 12px",
                borderRadius: "99px",
                border: "1.5px solid #ede8e0",
                background: statusFilter === s ? "#941717" : "#fff",
                color: statusFilter === s ? "#fff" : "#423b32",
                fontSize: "0.78rem",
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              {s}
            </button>
          ))}
        </div>

        {/* Locality / Pincode Dropdown & Date Picker */}
        <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            <span className="material-symbols-outlined text-[18px] text-gray-500">pin_drop</span>
            <input
              list="super-area-suggestions"
              type="text"
              placeholder="Search order ID, phone, area, or pincode..."
              value={areaFilter === "All" ? "" : areaFilter}
              onChange={(e) => handleAreaFilterChange(e.target.value)}
              style={{
                padding: "6px 10px",
                borderRadius: "8px",
                border: "1px solid #d1d5db",
                fontSize: "0.8rem",
                background: "#fff",
                fontWeight: 600,
                color: "#374151",
                width: "260px",
              }}
            />
            <datalist id="super-area-suggestions">
              {availableAreas.map((a: string) => (
                <option key={a} value={a} />
              ))}
            </datalist>
            {areaFilter && areaFilter !== "All" && (
              <button
                onClick={() => handleAreaFilterChange("All")}
                title="Clear area filter"
                style={{
                  background: "none",
                  border: "none",
                  cursor: "pointer",
                  color: "#941717",
                  fontSize: "0.75rem",
                  fontWeight: 700,
                }}
              >
                Clear
              </button>
            )}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            <span className="material-symbols-outlined text-[18px] text-gray-500">storefront</span>
            <select
              value={storeFilter}
              onChange={(e) => handleStoreFilterChange(e.target.value)}
              aria-label="Filter by store"
              style={{
                padding: "6px 10px",
                borderRadius: "8px",
                border: "1px solid #d1d5db",
                fontSize: "0.8rem",
                background: "#fff",
                fontWeight: 600,
                color: "#374151",
                minWidth: "175px",
                cursor: "pointer",
              }}
            >
              <option value="all">All Stores</option>
              {stores.map((s: any) => {
                const sVal = s.storeId || s.id;
                return (
                  <option key={sVal} value={sVal}>
                    {s.name || sVal}
                  </option>
                );
              })}
            </select>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            <span className="material-symbols-outlined text-[18px] text-gray-500">calendar_today</span>
            <input
              type="date"
              value={dateFilter}
              onChange={(e) => handleDateFilterChange(e.target.value)}
              style={{
                padding: "5px 10px",
                borderRadius: "8px",
                border: "1px solid #d1d5db",
                fontSize: "0.8rem",
                background: "#fff",
                fontWeight: 600,
                color: "#374151",
              }}
            />
            {dateFilter && (
              <button
                onClick={() => handleDateFilterChange("")}
                title="Clear date"
                style={{
                  background: "none",
                  border: "none",
                  cursor: "pointer",
                  color: "#941717",
                  fontSize: "0.75rem",
                  fontWeight: 700,
                }}
              >
                Clear
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={handleExportCSV}
            disabled={isExporting || totalCount === 0}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              padding: "7px 14px",
              height: "34px",
              borderRadius: "8px",
              background: isExporting ? "#f3f4f6" : "#ffffff",
              border: "1px solid #d1d5db",
              color: isExporting ? "#9ca3af" : "#374151",
              fontWeight: 700,
              fontSize: "0.8rem",
              cursor: isExporting || totalCount === 0 ? "not-allowed" : "pointer",
              boxShadow: "0 1px 2px rgba(0,0,0,0.05)",
              transition: "all 120ms ease",
              whiteSpace: "nowrap",
            }}
            title="Download filtered orders data as CSV"
          >
            <span className="material-symbols-outlined text-[18px]">
              {isExporting ? "hourglass_empty" : "download"}
            </span>
            <span>{isExporting ? "Exporting..." : "Export CSV"}</span>
          </button>
        </div>
      </div>

      <div style={{ background: "#fff", border: "1px solid #ede8e0", borderRadius: "14px", overflowX: "auto" }}>
        {loading ? (
          <div style={{ padding: "30px", textAlign: "center", color: "#73695b" }}>Loading platform orders…</div>
        ) : paginatedOrders.length === 0 ? (
          <div style={{ padding: "40px", textAlign: "center", color: "#73695b" }}>
            No orders match the selected filters.
          </div>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.875rem", minWidth: "780px" }}>
            <thead>
              <tr style={{ background: "#faf8f5", borderBottom: "1px solid #ede8e0" }}>
                {["Order ID", "Fulfillment", "Customer", "Store", "Amount", "Slot", "Payment", "Status"].map(h => (
                  <th key={h} style={{ padding: "12px 16px", textAlign: "left", fontWeight: 700, color: "#423b32", fontSize: "0.8rem", whiteSpace: "nowrap" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {paginatedOrders.map((o, i) => {
                const isPickup =
                  o.fulfillmentType === "pickup" ||
                  o.pickupMode === true ||
                  o.deliverySlot?.toLowerCase().includes("pickup") ||
                  o.customer?.address?.toLowerCase().includes("pickup");

                return (
                  <tr key={o.orderId || i} style={{ borderBottom: i < paginatedOrders.length - 1 ? "1px solid #ede8e0" : "none" }}>
                    <td style={{ padding: "14px 16px", fontWeight: 700, color: "#171410" }}>#{o.orderId}</td>
                    <td style={{ padding: "14px 16px" }}>
                      {isPickup ? (
                        <span style={{ background: "#fef3c7", color: "#92400e", border: "1px solid #fde68a", padding: "2px 8px", borderRadius: "6px", fontSize: "0.72rem", fontWeight: 800, display: "inline-flex", alignItems: "center", gap: "4px" }}>
                          <FontAwesomeIcon icon={faStore} /> Store Pickup
                        </span>
                      ) : (
                        <span style={{ background: "#e0f2fe", color: "#0369a1", border: "1px solid #bae6fd", padding: "2px 8px", borderRadius: "6px", fontSize: "0.72rem", fontWeight: 800, display: "inline-flex", alignItems: "center", gap: "4px" }}>
                          <FontAwesomeIcon icon={faMotorcycle} /> Home Delivery
                        </span>
                      )}
                    </td>
                    <td style={{ padding: "14px 16px", color: "#423b32" }}>{o.customer?.name} ({o.customer?.phone})</td>
                    <td style={{ padding: "14px 16px", color: "#423b32" }}>{o.storeName || o.storeId}</td>
                    <td style={{ padding: "14px 16px", fontWeight: 700, color: "#941717" }}>
                      <div>₹{o.amount}</div>
                      <OrderPriceBreakdownPills order={o} align="left" />
                    </td>
                    <td style={{ padding: "14px 16px", color: "#73695b", fontSize: "0.82rem" }}>
                      {o.deliverySlot || o.slot || "—"}
                    </td>
                    <td style={{ padding: "14px 16px", color: "#423b32" }}>
                      <div>{o.paymentMethod}</div>
                      {o.changeCreditedToWallet > 0 && (
                        <div style={{ fontSize: "0.72rem", color: "#059669", fontWeight: 700, marginTop: "2px" }}>
                          +₹{o.changeCreditedToWallet} to wallet
                        </div>
                      )}
                    </td>
                    <td style={{ padding: "14px 16px" }}>
                      <Badge label={o.status} color={o.status === "Delivered" ? "#059669" : o.status === "Pending" ? "#941717" : o.status === "Cancelled" ? "#dc2626" : "#d97706"} />
                      {o.rider?.name && ["Ready", "Out for Delivery"].includes(o.status) && (
                        <div style={{ marginTop: "6px" }}>
                          <button
                            type="button"
                            onClick={() =>
                              setTrackTarget({
                                riderId: o.rider.riderId || o.rider.id,
                                riderName: o.rider.name,
                                riderPhone: o.rider.phone,
                                orderId: o.orderId || o.id,
                                storeId: o.storeId,
                              })
                            }
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "4px",
                              background: "#0284c7",
                              color: "#fff",
                              border: "none",
                              borderRadius: "6px",
                              padding: "3px 8px",
                              fontSize: "0.72rem",
                              fontWeight: 700,
                              cursor: "pointer",
                            }}
                          >
                            <span className="material-symbols-outlined text-[13px]">location_on</span>
                            <span>Track Rider</span>
                          </button>
                        </div>
                      )}
                      {(o.status === "Cancelled" || o.status === "Rejected") && o.cancellationReason && (
                        <div style={{ fontSize: "0.72rem", color: "#b91c1c", background: "#fef2f2", border: "1px solid #fecaca", borderRadius: "4px", padding: "2px 6px", marginTop: "4px", fontWeight: 600, maxWidth: "200px", lineHeight: 1.3 }}>
                          <strong>Reason:</strong> {o.cancellationReason}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <Pagination
        currentPage={page}
        totalItems={totalCount}
        pageSize={pageSize}
        onPageChange={setPage}
        itemLabel="orders"
      />

      {trackTarget && (
        <AdminTrackRiderModal
          target={trackTarget}
          onClose={() => setTrackTarget(null)}
        />
      )}
    </div>
  );
}

function RidersTab() {
  const [riders, setRiders] = useState<any[]>([]);
  const [stores, setStores] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddRiderModal, setShowAddRiderModal] = useState(false);
  const [newRider, setNewRider] = useState({
    name: "",
    email: "",
    password: "Rider@12345",
    phone: "",
    vehicleNumber: "",
    storeId: "S001",
  });
  const [submitting, setSubmitting] = useState(false);

  // Edit rider state
  const [editingRider, setEditingRider] = useState<any | null>(null);
  const [showEditPassword, setShowEditPassword] = useState(false);
  const [editForm, setEditForm] = useState({
    name: "",
    email: "",
    password: "",
    phone: "",
    vehicleNumber: "",
    storeId: "S001",
    riderStatus: "Available",
  });
  const [submittingEdit, setSubmittingEdit] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [trackTarget, setTrackTarget] = useState<TrackRiderTarget | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [page, setPage] = useState(1);
  const pageSize = 50;

  const fetchStores = () => {
    api.get<{ success: boolean; stores: any[] }>("/super-admin/stores")
      .then(res => {
        if (res.data.success && Array.isArray(res.data.stores)) {
          setStores(res.data.stores);
          if (res.data.stores.length > 0) {
            const firstId = res.data.stores[0].storeId || res.data.stores[0].id || "S001";
            setNewRider(prev => ({ ...prev, storeId: prev.storeId || firstId }));
          }
        }
      })
      .catch(err => console.warn("Failed to fetch stores in RidersTab:", err));
  };

  const fetchRiders = () => {
    setLoading(true);
    api.get<{ success: boolean; riders: any[] }>("/super-admin/riders")
      .then(res => {
        if (res.data.success) {
          setRiders(res.data.riders || []);
        }
      })
      .catch(err => console.warn("Failed to fetch riders:", err))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchRiders();
    fetchStores();
  }, []);

  // Reset page when search or status filter changes
  useEffect(() => {
    setPage(1);
  }, [searchQuery, statusFilter]);

  const filteredRiders = useMemo(() => {
    return riders.filter(r => {
      if (statusFilter !== "All" && (r.riderStatus || "Available") !== statusFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchesName = (r.name || "").toLowerCase().includes(q);
        const matchesPhone = (r.phone || "").toLowerCase().includes(q);
        const matchesEmail = (r.email || "").toLowerCase().includes(q);
        const matchesVehicle = (r.vehicleNumber || "").toLowerCase().includes(q);
        const matchesStore = (r.storeName || r.storeId || "").toLowerCase().includes(q);
        if (!matchesName && !matchesPhone && !matchesEmail && !matchesVehicle && !matchesStore) return false;
      }
      return true;
    });
  }, [riders, searchQuery, statusFilter]);

  const paginatedRiders = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredRiders.slice(start, start + pageSize);
  }, [filteredRiders, page, pageSize]);

  const handleAddRider = async () => {
    if (!newRider.name.trim() || !newRider.email.trim() || !newRider.phone.trim()) {
      alert("Please enter rider full name, email address, and phone number.");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newRider.email.trim())) {
      alert("Please enter a valid email address for rider login.");
      return;
    }
    setSubmitting(true);
    try {
      await api.post("/super-admin/riders", {
        name: newRider.name.trim(),
        email: newRider.email.trim().toLowerCase(),
        password: newRider.password.trim() || "Rider@12345",
        phone: newRider.phone.trim(),
        vehicleNumber: newRider.vehicleNumber.trim() || "JH01-EC-1234",
        storeId: newRider.storeId || "S001",
      });
      fetchRiders();
      setShowAddRiderModal(false);
      setNewRider({ name: "", email: "", password: "Rider@12345", phone: "", vehicleNumber: "", storeId: "S001" });
    } catch (err: any) {
      alert(err.response?.data?.message || "Failed to add rider");
    } finally {
      setSubmitting(false);
    }
  };

  const handleStartEdit = (r: any) => {
    setEditingRider(r);
    setShowEditPassword(false);
    setEditForm({
      name: r.name || "",
      email: r.email || "",
      password: "",
      phone: r.phone || "",
      vehicleNumber: r.vehicleNumber || "",
      storeId: r.storeId || "S001",
      riderStatus: r.riderStatus || "Available",
    });
  };

  const handleSaveEdit = async () => {
    if (!editingRider?._id) return;
    if (!editForm.phone.trim()) {
      alert("Phone number cannot be empty");
      return;
    }
    if (editForm.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(editForm.email.trim())) {
      alert("Please enter a valid email address for rider login.");
      return;
    }
    if (editForm.password.trim() && editForm.password.trim().length < 6) {
      alert("New password must be at least 6 characters long.");
      return;
    }
    setSubmittingEdit(true);
    try {
      const payload: any = {
        name: editForm.name.trim(),
        email: editForm.email.trim().toLowerCase(),
        phone: editForm.phone.trim(),
        vehicleNumber: editForm.vehicleNumber.trim(),
        storeId: editForm.storeId,
        riderStatus: editForm.riderStatus,
      };
      if (editForm.password.trim()) {
        payload.password = editForm.password.trim();
      }

      const res = await api.put(`/super-admin/riders/${editingRider._id}`, payload);
      if (res.data.success) {
        setEditingRider(null);
        fetchRiders();
      } else {
        alert(res.data.message || "Failed to update rider");
      }
    } catch (err: any) {
      alert(err.response?.data?.message || "Failed to update rider");
    } finally {
      setSubmittingEdit(false);
    }
  };

  const handleDeleteRider = async (r: any) => {
    toast.confirm({
      title: "Remove Rider?",
      message: `Are you sure you want to remove rider "${r.name}" (${r.phone})?\n\nThis will permanently remove the rider account.`,
      confirmText: "Remove Rider",
      type: "danger",
      onConfirm: async () => {
        setDeletingId(r._id);
        try {
          const res = await api.delete(`/super-admin/riders/${r._id}`);
          if (res.data.success) {
            toast.success(`Rider "${r.name}" removed successfully`, "Rider Removed");
            fetchRiders();
          } else {
            toast.error(res.data.message || "Failed to delete rider", "Delete Failed");
          }
        } catch (err: any) {
          toast.error(err.response?.data?.message || "Failed to delete rider", "Delete Failed");
        } finally {
          setDeletingId(null);
        }
      },
    });
  };

  return (
    <div>
      <RiderApkCard canManage={true} />

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px", flexWrap: "wrap", gap: "12px" }}>
        {/* Search & Status Filter */}
        <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap", flex: 1 }}>
          <input
            type="text"
            placeholder="Search rider name, phone, vehicle, store..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{
              padding: "8px 14px",
              borderRadius: "8px",
              border: "1px solid #ede8e0",
              background: "#fff",
              fontSize: "0.825rem",
              minWidth: "260px",
              outline: "none",
            }}
          />

          <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
            {["All", "Available", "On Delivery", "Offline"].map(s => (
              <button
                key={s}
                type="button"
                onClick={() => setStatusFilter(s)}
                style={{
                  padding: "6px 12px",
                  borderRadius: "99px",
                  border: "1.5px solid #ede8e0",
                  background: statusFilter === s ? "#941717" : "#fff",
                  color: statusFilter === s ? "#fff" : "#423b32",
                  fontSize: "0.78rem",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                {s}
              </button>
            ))}
          </div>
        </div>

        <button onClick={() => setShowAddRiderModal(true)} className="btn btn-primary" style={{ fontSize: "0.875rem" }}>+ Add Rider</button>
      </div>

      {/* Responsive styles for rider actions and layout */}
      <style>{`
        @media (max-width: 1260px) {
          .rider-action-group {
            flex-direction: column !important;
            align-items: stretch !important;
            gap: 5px !important;
            min-width: 80px !important;
          }
          .rider-action-group button {
            width: 100% !important;
            min-width: 0 !important;
            justify-content: center !important;
            height: 28px !important;
            font-size: 0.75rem !important;
            padding: 4px 6px !important;
          }
        }
      `}</style>

      <div style={{ background: "#fff", border: "1px solid #ede8e0", borderRadius: "14px", overflowX: "auto", WebkitOverflowScrolling: "touch", width: "100%", boxShadow: "0 1px 4px rgba(0,0,0,0.02)" }}>
        {loading ? (
          <div style={{ padding: "30px", textAlign: "center", color: "#73695b" }}>Loading riders…</div>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.875rem", minWidth: "640px" }}>
            <thead>
              <tr style={{ background: "#faf8f5", borderBottom: "1px solid #ede8e0" }}>
                {["Rider Name", "Phone", "Vehicle Number", "Assigned Store", "Live Shift Status", "Actions"].map(h => (
                  <th key={h} style={{ padding: "12px 16px", textAlign: "left", fontWeight: 700, color: "#423b32", fontSize: "0.8rem", whiteSpace: "nowrap" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredRiders.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ padding: "32px", textAlign: "center", color: "#73695b" }}>No delivery riders found matching your filters.</td>
                </tr>
              ) : (
                paginatedRiders.map((r, i) => (
                  <tr key={r._id || r.phone || i} style={{ borderBottom: i < paginatedRiders.length - 1 ? "1px solid #ede8e0" : "none" }}>
                    <td style={{ padding: "14px 16px" }}>
                      <div style={{ fontWeight: 700, color: "#171410" }}>{r.name}</div>
                      <div style={{ fontSize: "0.78rem", color: "#73695b", marginTop: "2px", fontFamily: "monospace" }}>{r.email || "No email set"}</div>
                    </td>
                    <td style={{ padding: "14px 16px", color: "#423b32", fontFamily: "monospace" }}>{r.phone}</td>
                    <td style={{ padding: "14px 16px", color: "#73695b", fontWeight: 600 }}>{r.vehicleNumber || "—"}</td>
                    <td style={{ padding: "14px 16px", color: "#423b32" }}>
                      <span style={{ background: "#f5f2eb", padding: "4px 8px", borderRadius: "6px", fontSize: "0.8rem", fontWeight: 600 }}>
                        {r.storeId ? `${r.storeId} — ` : ""}{r.storeName || "Kishore Ganj"}
                      </span>
                    </td>
                    <td style={{ padding: "14px 16px" }}>
                      <Badge label={r.riderStatus || "Available"} color={r.riderStatus === "Available" ? "#059669" : r.riderStatus === "On Delivery" ? "#0284c7" : "#64748b"} />
                    </td>
                    <td style={{ padding: "14px 16px", whiteSpace: "nowrap" }}>
                      <div className="rider-action-group" style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                        <button
                          type="button"
                          onClick={() =>
                            setTrackTarget({
                              riderId: r.id || r._id,
                              riderName: r.name,
                              riderPhone: r.phone,
                              storeId: r.storeId,
                            })
                          }
                          title="Track Live GPS & Deliveries"
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "4px",
                            background: "#0284c7",
                            color: "#fff",
                            border: "none",
                            borderRadius: "7px",
                            padding: "5px 10px",
                            fontSize: "0.75rem",
                            fontWeight: 700,
                            cursor: "pointer",
                          }}
                        >
                          <span className="material-symbols-outlined text-[14px]">location_on</span>
                          <span>Track</span>
                        </button>
                        <AdminEditButton
                          onClick={() => handleStartEdit(r)}
                          title="Edit Rider"
                        />
                        <AdminDeleteButton
                          onClick={() => handleDeleteRider(r)}
                          disabled={deletingId === r._id}
                          loading={deletingId === r._id}
                          title="Delete Rider"
                        />
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </div>

      <Pagination
        currentPage={page}
        totalItems={filteredRiders.length}
        pageSize={pageSize}
        onPageChange={setPage}
        itemLabel="riders"
      />

      {/* ─── ADD RIDER MODAL ─── */}
      {showAddRiderModal && (
        <div style={{
          position: "fixed", top: 0, left: 0, right: 0, bottom: 0,
          background: "rgba(0,0,0,0.55)", backdropFilter: "blur(2px)", display: "flex", justifyContent: "center", alignItems: "center", zIndex: 1000, padding: "16px"
        }}>
          <div style={{ background: "#fff", padding: "28px", borderRadius: "16px", width: "100%", maxWidth: "460px", boxShadow: "0 10px 30px rgba(0,0,0,0.15)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
              <h3 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 800, color: "#171410", display: "flex", alignItems: "center", gap: "8px" }}>
                <FontAwesomeIcon icon={faMotorcycle} style={{ color: "#941717" }} /> Add Delivery Rider
              </h3>
              <button onClick={() => setShowAddRiderModal(false)} style={{ background: "none", border: "none", cursor: "pointer", color: "#73695b", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
                <span className="material-symbols-outlined" style={{ fontSize: "20px" }}>close</span>
              </button>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "14px", marginBottom: "24px" }}>
              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Rider Full Name *</label>
                <input
                  type="text"
                  placeholder="e.g. Rahul Sharma"
                  value={newRider.name}
                  onChange={e => setNewRider({ ...newRider, name: e.target.value })}
                  style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", boxSizing: "border-box" }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Email Address * (Required for Rider App Login)</label>
                <input
                  type="email"
                  placeholder="e.g. rahul.rider@teffes.com"
                  value={newRider.email}
                  onChange={e => setNewRider({ ...newRider, email: e.target.value })}
                  style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", boxSizing: "border-box" }}
                />
                <span style={{ fontSize: "0.75rem", color: "#73695b" }}>Rider uses this email to log into the TeFFe Rider mobile app.</span>
              </div>

              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Phone Number *</label>
                <input
                  type="text"
                  placeholder="+91 98765 43210"
                  value={newRider.phone}
                  onChange={e => setNewRider({ ...newRider, phone: e.target.value })}
                  style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", boxSizing: "border-box" }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Initial Password</label>
                <input
                  type="text"
                  placeholder="Rider@12345"
                  value={newRider.password}
                  onChange={e => setNewRider({ ...newRider, password: e.target.value })}
                  style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", boxSizing: "border-box" }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Vehicle Registration Number</label>
                <input
                  type="text"
                  placeholder="JH01-EC-4821"
                  value={newRider.vehicleNumber}
                  onChange={e => setNewRider({ ...newRider, vehicleNumber: e.target.value })}
                  style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", boxSizing: "border-box" }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Assigned Store Branch</label>
                <select
                  value={newRider.storeId}
                  onChange={e => setNewRider({ ...newRider, storeId: e.target.value })}
                  style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", background: "#fff", boxSizing: "border-box" }}
                >
                  {stores.length > 0 ? (
                    stores.map(s => (
                      <option key={s.storeId || s.id} value={s.storeId || s.id}>
                        {s.storeId || s.id} — {s.name || s.branch || "Store Hub"}
                      </option>
                    ))
                  ) : (
                    <option value="S001">S001 — Ranchi Kishore Ganj</option>
                  )}
                </select>
              </div>
            </div>

            <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end" }}>
              <button className="btn" onClick={() => setShowAddRiderModal(false)} disabled={submitting} style={{ padding: "8px 16px", borderRadius: "8px" }}>Cancel</button>
              <button className="btn btn-primary" onClick={handleAddRider} disabled={submitting} style={{ padding: "8px 20px", borderRadius: "8px" }}>
                {submitting ? "Adding…" : "Add Rider"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── EDIT RIDER MODAL ─── */}
      {editingRider && (
        <div style={{
          position: "fixed", top: 0, left: 0, right: 0, bottom: 0,
          background: "rgba(0,0,0,0.55)", backdropFilter: "blur(2px)", display: "flex", justifyContent: "center", alignItems: "center", zIndex: 1000, padding: "16px"
        }}>
          <div style={{ background: "#fff", padding: "28px", borderRadius: "16px", width: "100%", maxWidth: "480px", boxShadow: "0 10px 30px rgba(0,0,0,0.15)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
              <div>
                <h3 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 800, color: "#171410", display: "flex", alignItems: "center", gap: "8px" }}>
                  <FontAwesomeIcon icon={faPen} style={{ color: "#941717" }} /> Edit Rider Details
                </h3>
                <p style={{ margin: "4px 0 0 0", fontSize: "0.8rem", color: "#73695b" }}>Update email, phone, vehicle number, and store assignment</p>
              </div>
              <button onClick={() => setEditingRider(null)} style={{ background: "none", border: "none", cursor: "pointer", color: "#73695b", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
                <span className="material-symbols-outlined" style={{ fontSize: "20px" }}>close</span>
              </button>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "14px", marginBottom: "24px" }}>
              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Rider Name</label>
                <input
                  type="text"
                  value={editForm.name}
                  onChange={e => setEditForm({ ...editForm, name: e.target.value })}
                  style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", boxSizing: "border-box" }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Email Address * (Required for App Login)</label>
                <input
                  type="email"
                  placeholder="e.g. rahul.rider@teffes.com"
                  value={editForm.email}
                  onChange={e => setEditForm({ ...editForm, email: e.target.value })}
                  style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", boxSizing: "border-box" }}
                />
              </div>

              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "4px" }}>
                  <label style={{ fontSize: "0.8rem", fontWeight: 700, color: "#423b32" }}>
                    Rider App Password (leave blank to keep current)
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const temp = `Rider@${Math.floor(1000 + Math.random() * 9000)}`;
                      setEditForm(prev => ({ ...prev, password: temp }));
                      setShowEditPassword(true);
                    }}
                    style={{
                      background: "none",
                      border: "none",
                      color: "#941717",
                      fontSize: "0.75rem",
                      fontWeight: 700,
                      cursor: "pointer",
                      padding: 0,
                      textDecoration: "underline",
                    }}
                  >
                    Generate Temp PIN
                  </button>
                </div>
                <div style={{ position: "relative" }}>
                  <input
                    type={showEditPassword ? "text" : "password"}
                    placeholder="Enter new password (min 6 characters)"
                    value={editForm.password}
                    onChange={e => setEditForm({ ...editForm, password: e.target.value })}
                    style={{
                      padding: "10px 42px 10px 12px",
                      borderRadius: "8px",
                      border: editForm.password ? "1px solid #941717" : "1px solid #d1cbbf",
                      width: "100%",
                      fontSize: "0.9rem",
                      boxSizing: "border-box",
                      fontFamily: editForm.password && !showEditPassword ? "inherit" : "monospace",
                      background: editForm.password ? "#fffcfc" : "#fff",
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowEditPassword(!showEditPassword)}
                    style={{
                      position: "absolute",
                      right: "10px",
                      top: "50%",
                      transform: "translateY(-50%)",
                      background: "none",
                      border: "none",
                      cursor: "pointer",
                      color: "#73695b",
                      padding: "4px",
                      display: "inline-flex",
                      alignItems: "center",
                    }}
                    title={showEditPassword ? "Hide password" : "Show password"}
                  >
                    <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>
                      {showEditPassword ? "visibility_off" : "visibility"}
                    </span>
                  </button>
                </div>
                <p style={{ margin: "4px 0 0 0", fontSize: "0.75rem", color: editForm.password ? "#941717" : "#73695b", fontWeight: editForm.password ? 600 : 400 }}>
                  {editForm.password
                    ? "✓ Password will be updated upon saving. Rider can log in with this new password immediately."
                    : "If rider forgot their password or is locked out, enter a new password above to reset it."}
                </p>
              </div>

              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Phone Number *</label>
                <input
                  type="text"
                  placeholder="+91 98765 43210"
                  value={editForm.phone}
                  onChange={e => setEditForm({ ...editForm, phone: e.target.value })}
                  style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", boxSizing: "border-box" }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Vehicle Registration Number</label>
                <input
                  type="text"
                  placeholder="JH01-EC-4821"
                  value={editForm.vehicleNumber}
                  onChange={e => setEditForm({ ...editForm, vehicleNumber: e.target.value })}
                  style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", boxSizing: "border-box" }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Assigned Store Branch</label>
                <select
                  value={editForm.storeId}
                  onChange={e => setEditForm({ ...editForm, storeId: e.target.value })}
                  style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", background: "#fff", boxSizing: "border-box" }}
                >
                  {stores.length > 0 ? (
                    stores.map(s => (
                      <option key={s.storeId || s.id} value={s.storeId || s.id}>
                        {s.storeId || s.id} — {s.name || s.branch || "Store Hub"}
                      </option>
                    ))
                  ) : (
                    <option value="S001">S001 — Ranchi Kishore Ganj</option>
                  )}
                </select>
              </div>

              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Live Shift Status</label>
                <select
                  value={editForm.riderStatus}
                  onChange={e => setEditForm({ ...editForm, riderStatus: e.target.value })}
                  style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", background: "#fff", boxSizing: "border-box" }}
                >
                  <option value="Available">Available (Ready for delivery)</option>
                  <option value="On Delivery">On Delivery</option>
                  <option value="Offline">Offline</option>
                </select>
              </div>
            </div>

            <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end" }}>
              <button className="btn" onClick={() => setEditingRider(null)} disabled={submittingEdit} style={{ padding: "8px 16px", borderRadius: "8px" }}>Cancel</button>
              <button className="btn btn-primary" onClick={handleSaveEdit} disabled={submittingEdit} style={{ padding: "8px 20px", borderRadius: "8px" }}>
                {submittingEdit ? "Saving…" : "Save Changes"}
              </button>
            </div>
          </div>
        </div>
      )}

      {trackTarget && (
        <AdminTrackRiderModal
          target={trackTarget}
          onClose={() => setTrackTarget(null)}
        />
      )}
    </div>
  );
}

const formatDateDDMMYYYY = (val: any) => {
  if (!val) return "—";
  const str = String(val).trim();
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(str)) return str;
  if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(str)) {
    const parts = str.split('/');
    if (parts.length === 3) {
      const p1 = Number(parts[0]);
      const p2 = Number(parts[1]);
      const p3 = parts[2];
      if (p1 > 12) {
        return `${String(p1).padStart(2, '0')}/${String(p2).padStart(2, '0')}/${p3}`;
      }
    }
  }
  const d = new Date(val);
  if (isNaN(d.getTime())) return str;
  const istDate = new Date(d.getTime() + (5.5 * 60 * 60 * 1000));
  const day = String(istDate.getUTCDate()).padStart(2, '0');
  const month = String(istDate.getUTCMonth() + 1).padStart(2, '0');
  const year = istDate.getUTCFullYear();
  return `${day}/${month}/${year}`;
};

function CustomersTab() {
  const [customers, setCustomers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [segmentFilter, setSegmentFilter] = useState<"all" | "active" | "new" | "inactive">("all");
  const [tierFilter, setTierFilter] = useState<"all" | "bronze" | "silver" | "gold" | "platinum">("all");
  const [sortBy, setSortBy] = useState<"latest" | "orders_desc" | "spent_desc" | "oldest">("latest");
  const [page, setPage] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const [segmentCounts, setSegmentCounts] = useState({ all: 0, active: 0, new: 0, inactive: 0 });
  const [tierConfig, setTierConfig] = useState<LoyaltyTierConfig>(DEFAULT_LOYALTY_TIERS);
  const [showTierConfigModal, setShowTierConfigModal] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [selectedCustomerForHistory, setSelectedCustomerForHistory] = useState<any | null>(null);
  const pageSize = 50;

  // Modal State for Adding Balance to Customer
  const [balanceModalUser, setBalanceModalUser] = useState<{ id: string; name: string; phone: string; balance: number } | null>(null);
  const [balanceAmount, setBalanceAmount] = useState("");
  const [balanceDesc, setBalanceDesc] = useState("Money added by Super Admin");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; message: string } | null>(null);

  // Debounce search input by 350ms
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
    }, 350);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Reset page when search, segment, tier, or sort changes
  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, segmentFilter, tierFilter, sortBy]);

  // Fetch paginated customers from backend
  const fetchCustomers = useCallback(() => {
    let isMounted = true;
    setLoading(true);

    api.get<{
      success: boolean;
      total: number;
      page: number;
      limit: number;
      totalPages: number;
      segmentCounts: { all: number; active: number; new: number; inactive: number };
      tierConfig?: LoyaltyTierConfig;
      customers: any[];
    }>("/super-admin/customers", {
      params: {
        page,
        limit: pageSize,
        search: debouncedSearch,
        segment: segmentFilter,
        tier: tierFilter !== "all" ? tierFilter : undefined,
        sortBy,
      },
    })
      .then(res => {
        if (!isMounted) return;
        if (res.data.success) {
          setCustomers(res.data.customers || []);
          setTotalItems(res.data.total ?? 0);
          if (res.data.segmentCounts) {
            setSegmentCounts(res.data.segmentCounts);
          }
          if (res.data.tierConfig) {
            setTierConfig(res.data.tierConfig);
          }
        }
      })
      .catch(err => {
        if (isMounted) console.warn("Failed to fetch platform customers:", err);
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [page, debouncedSearch, segmentFilter, tierFilter, sortBy]);

  useEffect(() => {
    const cleanup = fetchCustomers();
    return cleanup;
  }, [fetchCustomers]);

  // Export CSV handler
  const handleExportCSV = async () => {
    try {
      setIsExporting(true);
      const res = await api.get("/super-admin/customers/export", {
        params: {
          search: debouncedSearch,
          segment: segmentFilter,
          tier: tierFilter !== "all" ? tierFilter : undefined,
          sortBy,
        },
        responseType: "blob",
      });

      const blob = new Blob([res.data], { type: "text/csv;charset=utf-8;" });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      const dateStr = new Date().toISOString().split("T")[0];
      link.setAttribute("download", `teffes_platform_customers_${dateStr}.csv`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error("Failed to export platform customers CSV:", err);
      alert("Failed to export platform customers CSV. Please try again.");
    } finally {
      setIsExporting(false);
    }
  };

  const openBalanceModal = (customer: any) => {
    setBalanceModalUser({
      id: customer._id || customer.id,
      name: customer.name || "Customer",
      phone: customer.phone || "",
      balance: customer.walletBalance || 0,
    });
    setBalanceAmount("");
    setBalanceDesc("Money added by Super Admin");
    setFeedback(null);
  };

  const closeBalanceModal = () => {
    setBalanceModalUser(null);
    setBalanceAmount("");
    setBalanceDesc("Money added by Super Admin");
    setFeedback(null);
    setIsSubmitting(false);
  };

  const handleModalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!balanceModalUser) return;
    const amountNum = Number(balanceAmount);
    if (!amountNum || isNaN(amountNum) || amountNum <= 0) {
      setFeedback({ type: "error", message: "Please enter a valid amount (e.g. 500)" });
      return;
    }

    setIsSubmitting(true);
    setFeedback(null);

    try {
      const res = await api.post<{ success: boolean; message: string }>("/wallet/admin/add-money", {
        userId: balanceModalUser.id,
        amount: amountNum,
        description: balanceDesc || "Money added by Super Admin",
      });

      if (res.data.success) {
        setFeedback({
          type: "success",
          message: `Successfully credited ₹${amountNum} to ${balanceModalUser.name}'s wallet!`,
        });
        fetchCustomers();
        setTimeout(() => {
          closeBalanceModal();
        }, 1200);
      }
    } catch (err: any) {
      setFeedback({
        type: "error",
        message: err.response?.data?.message || "Failed to add balance",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div>
      {/* Segment Filter Pills Bar - Mobile View Optimized */}
      <div
        className="no-scrollbar"
        style={{
          display: "flex",
          gap: "8px",
          overflowX: "auto",
          whiteSpace: "nowrap",
          padding: "2px 2px 10px 2px",
          marginBottom: "16px",
          WebkitOverflowScrolling: "touch",
          scrollbarWidth: "none",
        }}
      >
        {[
          { key: "all", label: "All Customers", count: segmentCounts.all, color: "#1e3a8a", bg: "#eff6ff" },
          { key: "active", label: "Active / Repeat", count: segmentCounts.active, color: "#047857", bg: "#ecfdf5", desc: "≥ 2 orders, last 30d" },
          { key: "new", label: "New Customers", count: segmentCounts.new, color: "#2563eb", bg: "#eff6ff", desc: "1st order, last 30d" },
          { key: "inactive", label: "Inactive (Win-Back)", count: segmentCounts.inactive, color: "#dc2626", bg: "#fef2f2", desc: "No order > 30d" },
        ].map(tab => {
          const isSelected = segmentFilter === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setSegmentFilter(tab.key as any)}
              style={{
                padding: "8px 14px",
                borderRadius: "10px",
                border: "1.5px solid",
                borderColor: isSelected ? tab.color : "#e5e7eb",
                background: isSelected ? tab.bg : "#ffffff",
                color: isSelected ? tab.color : "#4b5563",
                fontWeight: 700,
                fontSize: "0.8rem",
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: "7px",
                flexShrink: 0,
                boxShadow: isSelected ? "0 1px 3px rgba(0,0,0,0.08)" : "none",
                transition: "all 120ms ease",
              }}
            >
              <span>{tab.label}</span>
              <span
                style={{
                  background: isSelected ? tab.color : "#f3f4f6",
                  color: isSelected ? "#ffffff" : "#4b5563",
                  padding: "1px 7px",
                  borderRadius: "99px",
                  fontSize: "0.7rem",
                  fontWeight: 800,
                  lineHeight: 1.2,
                }}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Search & Actions Toolbar - Fully Responsive */}
      <div
        className="flex items-center justify-between flex-wrap gap-3 mb-4 rounded-xl border border-[#ede8e0] p-3 sm:p-4 bg-[#faf8f5]"
      >
        {/* Search Input: full width on mobile, constrained on desktop */}
        <div
          className="flex items-center gap-2 w-full md:w-auto md:max-w-[380px] flex-1 min-w-[200px]"
        >
          <span className="material-symbols-outlined text-[18px] text-gray-500">search</span>
          <input
            type="text"
            placeholder="Search customer by name, phone, or address..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{
              padding: "8px 12px",
              borderRadius: "8px",
              border: "1px solid #d1d5db",
              fontSize: "0.825rem",
              background: "#fff",
              width: "100%",
              outline: "none",
            }}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              style={{
                background: "transparent",
                border: "none",
                color: "#73695b",
                cursor: "pointer",
                fontSize: "0.8rem",
                fontWeight: 700,
                padding: "4px",
              }}
            >
              Clear
            </button>
          )}
        </div>

        {/* Action Controls: Left-aligned on mobile, Right-aligned on desktop */}
        <div
          className="flex items-center flex-wrap gap-2.5 w-full md:w-auto justify-start md:justify-end"
        >
          {/* Sorting Dropdown */}
          <div style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "6px",
            background: "#ffffff",
            border: "1px solid #d1d5db",
            borderRadius: "8px",
            padding: "2px 8px",
            height: "36px",
          }}>
            <span className="material-symbols-outlined text-[18px] text-gray-500">sort</span>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              style={{
                padding: "6px 2px",
                border: "none",
                fontSize: "0.8rem",
                background: "transparent",
                fontWeight: 600,
                color: "#374151",
                cursor: "pointer",
                outline: "none",
              }}
              title="Sort customers list"
            >
              <option value="latest">Latest First</option>
              <option value="orders_desc">Highest Orders First</option>
              <option value="spent_desc">Highest Spent First</option>
              <option value="oldest">Oldest First</option>
            </select>
          </div>

          {/* Loyalty Tier Filter Dropdown */}
          <div style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "6px",
            background: "#ffffff",
            border: "1px solid #d1d5db",
            borderRadius: "8px",
            padding: "2px 8px",
            height: "36px",
          }}>
            <span className="material-symbols-outlined text-[18px] text-amber-600">workspace_premium</span>
            <select
              value={tierFilter}
              onChange={(e) => setTierFilter(e.target.value as any)}
              aria-label="Filter by loyalty tier"
              style={{
                padding: "6px 2px",
                border: "none",
                fontSize: "0.8rem",
                background: "transparent",
                fontWeight: 600,
                color: "#374151",
                cursor: "pointer",
                outline: "none",
              }}
              title="Filter customers by loyalty tier"
            >
              <option value="all">All Tiers</option>
              <option value="bronze">Bronze (&lt; ₹{tierConfig.silverMin.toLocaleString("en-IN")})</option>
              <option value="silver">Silver (₹{tierConfig.silverMin.toLocaleString("en-IN")}+)</option>
              <option value="gold">Gold (₹{tierConfig.goldMin.toLocaleString("en-IN")}+)</option>
              <option value="platinum">Platinum (₹{tierConfig.platinumMin.toLocaleString("en-IN")}+)</option>
            </select>
          </div>

          {/* Configure Tier Ranges Button */}
          <button
            type="button"
            onClick={() => setShowTierConfigModal(true)}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              padding: "7px 12px",
              height: "36px",
              borderRadius: "8px",
              background: "#fffbeb",
              border: "1px solid #fde68a",
              color: "#92400e",
              fontWeight: 700,
              fontSize: "0.8rem",
              cursor: "pointer",
              whiteSpace: "nowrap",
            }}
            title="Configure monthly spend ranges for Bronze, Silver, Gold, and Platinum tiers"
          >
            <span className="material-symbols-outlined text-[17px]">tune</span>
            <span>Tier Ranges</span>
          </button>

          {/* Export CSV Button */}
          <button
            type="button"
            onClick={handleExportCSV}
            disabled={isExporting || totalItems === 0}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              padding: "7px 14px",
              height: "36px",
              borderRadius: "8px",
              background: isExporting ? "#f3f4f6" : "#ffffff",
              border: "1px solid #d1d5db",
              color: isExporting ? "#9ca3af" : "#374151",
              fontWeight: 700,
              fontSize: "0.8rem",
              cursor: isExporting || totalItems === 0 ? "not-allowed" : "pointer",
              boxShadow: "0 1px 2px rgba(0,0,0,0.05)",
              transition: "all 120ms ease",
              whiteSpace: "nowrap",
            }}
            title="Download customers data as CSV"
          >
            <span className="material-symbols-outlined text-[18px]">
              {isExporting ? "hourglass_empty" : "download"}
            </span>
            <span>{isExporting ? "Exporting..." : "Export CSV"}</span>
          </button>
        </div>
      </div>

      <div style={{ background: "#fff", border: "1px solid #ede8e0", borderRadius: "14px", overflowX: "auto" }}>
        {loading ? (
          <div style={{ padding: "30px", textAlign: "center", color: "#73695b" }}>Loading customers…</div>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.875rem", minWidth: "850px" }}>
            <thead>
              <tr style={{ background: "#faf8f5", borderBottom: "1px solid #ede8e0" }}>
                {["Customer", "Status / Segment", "Loyalty Tier", "Phone", "Total Orders", "Total Spent", "Wallet", "Last Order", "Actions"].map(h => (
                  <th key={h} style={{ padding: "12px 16px", textAlign: "left", fontWeight: 700, color: "#423b32", fontSize: "0.8rem", whiteSpace: "nowrap" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {customers.length === 0 ? (
                <tr>
                  <td colSpan={9} style={{ padding: "32px", textAlign: "center", color: "#73695b" }}>
                    No customer accounts found matching this segment/tier/search.
                  </td>
                </tr>
              ) : (
                customers.map((c, i) => {
                  const seg = c.segment || "new";
                  const cleanPhone = String(c.phone || "").replace(/\D/g, "").slice(-10);
                  const isInactive = seg === "inactive";
                  const isActive = seg === "active";
                  const isNew = seg === "new";

                  return (
                    <tr key={`${c.id || c.phone || 'cust'}-${i}`} style={{ borderBottom: i < customers.length - 1 ? "1px solid #ede8e0" : "none" }}>
                      <td style={{ padding: "14px 16px" }}>
                        <div style={{ fontWeight: 700, color: "#171410" }}>{c.name || "Customer"}</div>
                        <div style={{ color: "#73695b", fontSize: "0.75rem", marginTop: "2px" }}>
                          {(() => {
                            const firstAddr = Array.isArray(c.addresses) && c.addresses.length > 0 ? c.addresses[0] : null;
                            const line = (firstAddr?.line1 || firstAddr?.street || firstAddr?.address || firstAddr?.formattedAddress || "").trim();
                            const city = (firstAddr?.city || "").trim();
                            const pin = (firstAddr?.pincode || "").trim();
                            if (line) {
                              const parts = [line];
                              if (city && !line.toLowerCase().includes(city.toLowerCase())) parts.push(city);
                              if (pin && !line.includes(pin)) parts.push(pin);
                              return parts.join(", ");
                            }
                            const cleanAddr = (c.address || "Ranchi").replace(/^,\s*/, "").trim();
                            return cleanAddr || "Ranchi";
                          })()}
                        </div>
                      </td>
                      <td style={{ padding: "14px 16px", whiteSpace: "nowrap" }}>
                        {isActive && (
                          <span style={{ display: "inline-flex", alignItems: "center", gap: "5px", padding: "3px 10px", borderRadius: "99px", background: "#ecfdf5", color: "#047857", fontSize: "0.74rem", fontWeight: 800 }}>
                            <span style={{ width: "6px", height: "6px", borderRadius: "50%", background: "#059669" }} />
                            Active Repeat ({c.daysSinceLastOrder != null ? (c.daysSinceLastOrder === 0 ? "Today" : c.daysSinceLastOrder === 1 ? "1d ago" : `${c.daysSinceLastOrder}d ago`) : "Recent"})
                          </span>
                        )}
                        {isNew && (
                          <span style={{ display: "inline-flex", alignItems: "center", gap: "5px", padding: "3px 10px", borderRadius: "99px", background: "#eff6ff", color: "#1d4ed8", fontSize: "0.74rem", fontWeight: 800 }}>
                            <span style={{ width: "6px", height: "6px", borderRadius: "50%", background: "#2563eb" }} />
                            New Customer ({c.daysSinceLastOrder != null ? (c.daysSinceLastOrder === 0 ? "Today" : c.daysSinceLastOrder === 1 ? "1d ago" : `${c.daysSinceLastOrder}d ago`) : "1st order"})
                          </span>
                        )}
                        {isInactive && (
                          <span style={{ display: "inline-flex", alignItems: "center", gap: "5px", padding: "3px 10px", borderRadius: "99px", background: "#fef2f2", color: "#b91c1c", fontSize: "0.74rem", fontWeight: 800 }}>
                            <span style={{ width: "6px", height: "6px", borderRadius: "50%", background: "#dc2626" }} />
                            Inactive ({c.daysSinceLastOrder != null ? `${c.daysSinceLastOrder}d idle` : "No recent orders"})
                          </span>
                        )}
                      </td>
                      <td style={{ padding: "14px 16px", whiteSpace: "nowrap" }}>
                        {(() => {
                          const tierName = c.loyaltyTier || c.tier || "Bronze";
                          const tStyle = getLoyaltyTierBadgeStyle(tierName);
                          return (
                            <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "2px" }}>
                              <span
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: "4px",
                                  padding: "3px 9px",
                                  borderRadius: "99px",
                                  background: tStyle.bg,
                                  color: tStyle.color,
                                  border: `1px solid ${tStyle.border}`,
                                  fontSize: "0.74rem",
                                  fontWeight: 800,
                                }}
                              >
                                <span className="material-symbols-outlined text-[13px]">workspace_premium</span>
                                {tierName}
                              </span>
                              <span style={{ fontSize: "0.7rem", color: "#73695b", fontWeight: 600 }}>
                                ₹{Number(c.monthlySpend || 0).toLocaleString("en-IN")}/mo
                              </span>
                            </div>
                          );
                        })()}
                      </td>
                      <td style={{ padding: "14px 16px", color: "#423b32", fontWeight: 600, fontSize: "0.82rem" }}>{c.phone}</td>
                      <td style={{ padding: "14px 16px", fontWeight: 800, color: "#941717" }}>{c.totalOrders ?? 0}</td>
                      <td style={{ padding: "14px 16px", fontWeight: 800, color: "#059669" }}>₹{c.totalSpent != null ? Number(c.totalSpent).toLocaleString("en-IN") : 0}</td>
                      <td style={{ padding: "14px 16px", color: "#059669", fontWeight: "bold" }}>₹{c.walletBalance || 0}</td>
                      <td style={{ padding: "14px 16px", color: "#73695b", fontSize: "0.8rem", whiteSpace: "nowrap" }}>
                        <div style={{ fontWeight: 600, color: "#1f2937" }}>
                          {formatDateDDMMYYYY(c.lastOrder || c.lastOrderDate)}
                        </div>
                        {c.daysSinceLastOrder != null && (
                          <div style={{ fontSize: "0.72rem", marginTop: "2px", color: isInactive ? "#dc2626" : "#4b5563", fontWeight: 600 }}>
                            {c.daysSinceLastOrder === 0
                              ? "Today"
                              : c.daysSinceLastOrder === 1
                              ? "Yesterday (1d ago)"
                              : `${c.daysSinceLastOrder} days ago`}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: "14px 16px", whiteSpace: "nowrap" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                          <button
                            type="button"
                            onClick={() => openBalanceModal(c)}
                            title="Add Wallet Balance"
                            style={{
                              padding: "6px 12px",
                              background: "#91000a",
                              color: "#fff",
                              border: "none",
                              borderRadius: "7px",
                              fontSize: "0.75rem",
                              fontWeight: "bold",
                              cursor: "pointer",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "4px",
                              boxShadow: "0 1px 2px rgba(0,0,0,0.1)",
                              transition: "all 0.2s"
                            }}
                          >
                            <span className="material-symbols-outlined" style={{ fontSize: "15px" }}>add_card</span>
                            <span>Wallet</span>
                          </button>
                          {cleanPhone && (
                            <>
                              <a
                                href={`https://wa.me/91${cleanPhone}?text=${encodeURIComponent(
                                  isInactive
                                    ? `Hello ${c.name || "Customer"}, we miss you at Teffes! We have fresh premium cuts ready today with special discounts. Order now!`
                                    : `Hello ${c.name || "Customer"}, thank you for being a valued Teffes customer! Need fresh cuts today?`
                                )}`}
                                target="_blank"
                                rel="noreferrer"
                                title="Chat on WhatsApp"
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  justifyContent: "center",
                                  width: "28px",
                                  height: "28px",
                                  borderRadius: "7px",
                                  background: "#ecfdf5",
                                  color: "#16a34a",
                                  border: "1px solid #a7f3d0",
                                  textDecoration: "none",
                                  fontWeight: 800,
                                }}
                              >
                                <svg style={{ width: "15px", height: "15px", fill: "currentColor", flexShrink: 0 }} viewBox="0 0 24 24">
                                  <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
                                </svg>
                              </a>
                              <a
                                href={`tel:${cleanPhone}`}
                                title="Call Customer"
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  justifyContent: "center",
                                  width: "28px",
                                  height: "28px",
                                  borderRadius: "7px",
                                  background: "#f3f4f6",
                                  color: "#374151",
                                  textDecoration: "none",
                                  fontWeight: 800,
                                }}
                              >
                                <span className="material-symbols-outlined text-[15px]">call</span>
                              </a>
                              <button
                                type="button"
                                onClick={() => setSelectedCustomerForHistory(c)}
                                title={`View all ${c.totalOrders ?? 0} orders of ${c.name || "Customer"}`}
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  justifyContent: "center",
                                  width: "28px",
                                  height: "28px",
                                  borderRadius: "7px",
                                  background: "#fdf4ff",
                                  color: "#a21caf",
                                  border: "1px solid #f0abfc",
                                  cursor: "pointer",
                                  transition: "all 120ms ease",
                                }}
                              >
                                <span className="material-symbols-outlined text-[15px]">receipt_long</span>
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        )}
      </div>

      <Pagination
        currentPage={page}
        totalItems={totalItems}
        pageSize={pageSize}
        onPageChange={setPage}
        itemLabel="customers"
      />

      <TierConfigModal
        isOpen={showTierConfigModal}
        initialConfig={tierConfig}
        onClose={() => setShowTierConfigModal(false)}
        onSaved={(updated) => {
          setTierConfig(updated);
          fetchCustomers();
        }}
      />

      {/* Super Admin Add Balance Modal */}
      {balanceModalUser && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 100,
            background: "rgba(0,0,0,0.6)",
            backdropFilter: "blur(4px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "16px",
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) closeBalanceModal();
          }}
        >
          <div
            style={{
              background: "#fff",
              borderRadius: "20px",
              width: "100%",
              maxWidth: "420px",
              overflow: "hidden",
              boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.2)",
              border: "1px solid #ede8e0",
            }}
          >
            {/* Modal Header */}
            <div
              style={{
                padding: "18px 20px",
                borderBottom: "1px solid #ede8e0",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                background: "#faf8f5",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <div
                  style={{
                    width: "36px",
                    height: "36px",
                    borderRadius: "10px",
                    background: "rgba(145, 0, 10, 0.1)",
                    color: "#91000a",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <span className="material-symbols-outlined" style={{ fontSize: "20px" }}>
                    account_balance_wallet
                  </span>
                </div>
                <div>
                  <h4 style={{ margin: 0, fontSize: "0.95rem", fontWeight: 800, color: "#171410" }}>
                    Add Customer Balance
                  </h4>
                  <span style={{ fontSize: "0.75rem", color: "#73695b" }}>
                    Credit wallet directly in real-time
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={closeBalanceModal}
                style={{
                  width: "30px",
                  height: "30px",
                  borderRadius: "50%",
                  border: "none",
                  background: "#ede8e0",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: "#423b32",
                }}
              >
                <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>close</span>
              </button>
            </div>

            {/* Modal Body */}
            <div style={{ padding: "20px" }}>
              {/* Customer summary card */}
              <div
                style={{
                  padding: "12px 14px",
                  background: "#faf8f5",
                  borderRadius: "12px",
                  border: "1px solid #ede8e0",
                  marginBottom: "16px",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <div>
                  <div style={{ fontWeight: 800, color: "#171410", fontSize: "0.85rem" }}>
                    {balanceModalUser.name}
                  </div>
                  <div style={{ fontSize: "0.75rem", color: "#73695b" }}>
                    {balanceModalUser.phone || "No phone listed"}
                  </div>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontSize: "0.7rem", color: "#73695b", fontWeight: 600 }}>Current Balance</div>
                  <div style={{ fontSize: "0.95rem", fontWeight: 800, color: "#059669" }}>
                    ₹{balanceModalUser.balance}
                  </div>
                </div>
              </div>

              {/* Feedback Alert */}
              {feedback && (
                <div
                  style={{
                    padding: "10px 14px",
                    borderRadius: "10px",
                    marginBottom: "14px",
                    fontSize: "0.8rem",
                    fontWeight: 700,
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    background: feedback.type === "success" ? "#ecfdf5" : "#fef2f2",
                    color: feedback.type === "success" ? "#065f46" : "#991b1b",
                    border: `1px solid ${feedback.type === "success" ? "#a7f3d0" : "#fecaca"}`,
                  }}
                >
                  <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>
                    {feedback.type === "success" ? "check_circle" : "error"}
                  </span>
                  <span>{feedback.message}</span>
                </div>
              )}

              <form onSubmit={handleModalSubmit}>
                {/* Amount */}
                <div style={{ marginBottom: "14px" }}>
                  <label style={{ display: "block", fontSize: "0.75rem", fontWeight: 700, color: "#423b32", marginBottom: "6px" }}>
                    Amount to Add (₹) *
                  </label>
                  <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
                    <span style={{ position: "absolute", left: "12px", fontWeight: 800, color: "#73695b" }}>₹</span>
                    <input
                      type="number"
                      value={balanceAmount}
                      onChange={(e) => {
                        setBalanceAmount(e.target.value);
                        if (feedback) setFeedback(null);
                      }}
                      placeholder="e.g. 500"
                      min="1"
                      required
                      style={{
                        width: "100%",
                        padding: "10px 14px 10px 30px",
                        borderRadius: "10px",
                        border: "1px solid #d5cec5",
                        outline: "none",
                        fontSize: "0.95rem",
                        fontWeight: 700,
                        boxSizing: "border-box",
                      }}
                    />
                  </div>
                  {/* Quick Pills */}
                  <div style={{ display: "flex", gap: "6px", marginTop: "8px" }}>
                    {[100, 200, 500, 1000, 2000].map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => {
                          setBalanceAmount(amt.toString());
                          if (feedback) setFeedback(null);
                        }}
                        style={{
                          flex: 1,
                          padding: "5px 0",
                          borderRadius: "6px",
                          border: balanceAmount === amt.toString() ? "1px solid #91000a" : "1px solid #ede8e0",
                          background: balanceAmount === amt.toString() ? "#91000a" : "#fff",
                          color: balanceAmount === amt.toString() ? "#fff" : "#423b32",
                          fontSize: "0.72rem",
                          fontWeight: 700,
                          cursor: "pointer",
                          transition: "all 0.15s",
                        }}
                      >
                        +₹{amt}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Description */}
                <div style={{ marginBottom: "18px" }}>
                  <label style={{ display: "block", fontSize: "0.75rem", fontWeight: 700, color: "#423b32", marginBottom: "6px" }}>
                    Description / Reason
                  </label>
                  <input
                    type="text"
                    value={balanceDesc}
                    onChange={(e) => setBalanceDesc(e.target.value)}
                    placeholder="e.g. Promotional goodwill / Refund adjustment"
                    style={{
                      width: "100%",
                      padding: "10px 12px",
                      borderRadius: "10px",
                      border: "1px solid #d5cec5",
                      outline: "none",
                      fontSize: "0.85rem",
                      boxSizing: "border-box",
                    }}
                  />
                  {/* Preset reason chips */}
                  <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginTop: "6px" }}>
                    {["Promotional bonus", "Refund adjustment", "Goodwill credit"].map((r) => (
                      <span
                        key={r}
                        onClick={() => setBalanceDesc(r)}
                        style={{
                          fontSize: "0.7rem",
                          background: "#faf8f5",
                          border: "1px solid #ede8e0",
                          borderRadius: "6px",
                          padding: "3px 8px",
                          cursor: "pointer",
                          color: "#73695b",
                          fontWeight: 600,
                        }}
                      >
                        {r}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Buttons */}
                <div style={{ display: "flex", gap: "10px" }}>
                  <button
                    type="button"
                    onClick={closeBalanceModal}
                    style={{
                      flex: 1,
                      padding: "10px 16px",
                      borderRadius: "10px",
                      border: "1px solid #ede8e0",
                      background: "#faf8f5",
                      color: "#423b32",
                      fontWeight: 700,
                      fontSize: "0.85rem",
                      cursor: "pointer",
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    style={{
                      flex: 1,
                      padding: "10px 16px",
                      borderRadius: "10px",
                      border: "none",
                      background: isSubmitting ? "#73695b" : "#91000a",
                      color: "#fff",
                      fontWeight: 700,
                      fontSize: "0.85rem",
                      cursor: isSubmitting ? "not-allowed" : "pointer",
                      boxShadow: "0 2px 4px rgba(145, 0, 10, 0.25)",
                    }}
                  >
                    {isSubmitting ? "Adding..." : `Credit ₹${balanceAmount || "0"}`}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
      {/* Customer Full Order History Modal */}
      {selectedCustomerForHistory && (
        <CustomerOrderHistoryModal
          customer={selectedCustomerForHistory}
          isSuperAdmin={true}
          onClose={() => setSelectedCustomerForHistory(null)}
        />
      )}
    </div>
  );
}

function CouponsTab() {
  const [coupons, setCoupons] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [editingCoupon, setEditingCoupon] = useState<any | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string>("");
  const [tierConfig, setTierConfig] = useState<LoyaltyTierConfig>(DEFAULT_LOYALTY_TIERS);
  const [showTierConfigModal, setShowTierConfigModal] = useState(false);

  const defaultCouponForm = {
    code: "",
    discountType: "percentage",
    discountValue: 20,
    minOrderAmount: 399,
    maxDiscountAmount: 100 as number | string,
    validFrom: new Date().toISOString().slice(0, 10),
    validTill: "2026-12-31",
    firstOrderOnly: false,
    usageLimit: "" as number | string,
    allowMultipleUsesPerUser: false,
    perUserLimit: 1 as number | string,
    description: "",
    isSuperOffer: false,
    isActive: true,
    targetTiers: ["general"] as string[],
  };

  const [formData, setFormData] = useState(defaultCouponForm);

  const fetchCoupons = () => {
    setLoading(true);
    api.get<{ success: boolean; coupons: any[] }>("/super-admin/coupons")
      .then(res => {
        if (res.data.success) {
          setCoupons(res.data.coupons || []);
        }
      })
      .catch(err => console.warn("Failed to fetch coupons:", err))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchCoupons();
    api.get<{ success: boolean; loyaltyTiers: LoyaltyTierConfig }>("/super-admin/tier-settings")
      .then((res) => {
        if (res.data?.success && res.data.loyaltyTiers) {
          setTierConfig(res.data.loyaltyTiers);
        }
      })
      .catch(() => {});
  }, []);

  const openCreateModal = () => {
    setEditingCoupon(null);
    setValidationError("");
    setFormData(defaultCouponForm);
    setShowModal(true);
  };

  const openEditModal = (coupon: any) => {
    setEditingCoupon(coupon);
    setValidationError("");
    const fromStr = coupon.validFrom ? new Date(coupon.validFrom).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
    const tillStr = coupon.validTill ? new Date(coupon.validTill).toISOString().slice(0, 10) : "2026-12-31";
    setFormData({
      code: coupon.code || "",
      discountType: coupon.discountType || "percentage",
      discountValue: coupon.discountValue !== undefined ? coupon.discountValue : 20,
      minOrderAmount: coupon.minOrderAmount !== undefined ? coupon.minOrderAmount : (coupon.minOrder || 0),
      maxDiscountAmount: coupon.maxDiscountAmount !== undefined && coupon.maxDiscountAmount !== null ? coupon.maxDiscountAmount : "",
      validFrom: fromStr,
      validTill: tillStr,
      firstOrderOnly: Boolean(coupon.firstOrderOnly),
      usageLimit: coupon.usageLimit !== undefined && coupon.usageLimit !== null ? coupon.usageLimit : "",
      allowMultipleUsesPerUser: Boolean(coupon.allowMultipleUsesPerUser),
      perUserLimit:
        coupon.perUserLimit !== undefined && coupon.perUserLimit !== null
          ? coupon.perUserLimit
          : (coupon.allowMultipleUsesPerUser ? "" : 1),
      description: coupon.description || coupon.discount || "",
      isSuperOffer: Boolean(coupon.isSuperOffer),
      isActive: coupon.isActive !== false && coupon.status !== "Paused",
      targetTiers: Array.isArray(coupon.targetTiers) && coupon.targetTiers.length > 0 ? coupon.targetTiers : ["general"],
    });
    setShowModal(true);
  };

  const handleSaveCoupon = async () => {
    setValidationError("");
    const cleanCode = formData.code.trim().toUpperCase();
    if (!cleanCode) {
      setValidationError("Promo Code is required.");
      return;
    }
    const val = formData.discountType === "free_delivery" ? 40 : Number(formData.discountValue);
    if (formData.discountType !== "free_delivery" && (isNaN(val) || val <= 0)) {
      setValidationError("Discount value must be greater than 0.");
      return;
    }
    if (formData.discountType === "percentage" && (val < 1 || val > 100)) {
      setValidationError("Percentage discount must be between 1 and 100.");
      return;
    }
    const minOrder = Number(formData.minOrderAmount) || 0;
    if (minOrder < 0) {
      setValidationError("Minimum order amount cannot be negative.");
      return;
    }
    const maxDiscount = formData.maxDiscountAmount !== "" && formData.maxDiscountAmount !== null
      ? Number(formData.maxDiscountAmount)
      : null;
    if (maxDiscount !== null && maxDiscount < 0) {
      setValidationError("Maximum discount cannot be negative.");
      return;
    }
    if (!formData.validTill) {
      setValidationError("Valid Till date is required.");
      return;
    }
    if (new Date(formData.validTill) < new Date(formData.validFrom)) {
      setValidationError("Valid Till cannot be before Valid From.");
      return;
    }
    const limit = formData.usageLimit !== "" && formData.usageLimit !== null
      ? Number(formData.usageLimit)
      : null;
    if (limit !== null && limit < 0) {
      setValidationError("Usage limit cannot be negative.");
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        code: cleanCode,
        discountType: formData.discountType,
        discountValue: val,
        minOrderAmount: minOrder,
        minOrder: minOrder,
        maxDiscountAmount: maxDiscount,
        validFrom: formData.validFrom,
        validTill: formData.validTill,
        firstOrderOnly: Boolean(formData.firstOrderOnly),
        usageLimit: limit,
        allowMultipleUsesPerUser: Boolean(formData.allowMultipleUsesPerUser),
        perUserLimit:
          formData.allowMultipleUsesPerUser
            ? (formData.perUserLimit !== "" && Number(formData.perUserLimit) > 0 ? Number(formData.perUserLimit) : null)
            : 1,
        description: formData.description.trim(),
        discount: formData.description.trim(),
        isSuperOffer: Boolean(formData.isSuperOffer),
        isActive: Boolean(formData.isActive),
        status: formData.isActive ? "Active" : "Paused",
        targetTiers: formData.targetTiers && formData.targetTiers.length > 0 ? formData.targetTiers : ["general"],
      };

      if (editingCoupon) {
        const id = editingCoupon._id || editingCoupon.id;
        await api.put(`/super-admin/coupons/${id}`, payload);
        toast.success(`Coupon "${cleanCode}" updated successfully!`, "Coupon Updated");
      } else {
        await api.post("/super-admin/coupons", payload);
        toast.success(`Coupon "${cleanCode}" created successfully!`, "Coupon Created");
      }

      fetchCoupons();
      setShowModal(false);
    } catch (err: any) {
      const msg = err.response?.data?.message || err.message || "Failed to save coupon";
      setValidationError(msg);
      toast.error(msg, "Coupon Error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSetSuperOffer = async (coupon: any) => {
    const couponId = coupon._id || coupon.id;
    setActionLoading(couponId);
    try {
      await api.put(`/super-admin/coupons/${couponId}/super-offer`);
      toast.success(`Coupon "${coupon.code}" set as platform Super Offer!`, "Super Offer Active");
      fetchCoupons();
    } catch (err: any) {
      toast.error(err.response?.data?.message || "Failed to set Super Offer", "Update Error");
    } finally {
      setActionLoading(null);
    }
  };

  const handleToggleStatus = async (coupon: any) => {
    const couponId = coupon._id || coupon.id;
    const currentlyActive = coupon.isActive !== false && coupon.status === "Active";
    const nextActive = !currentlyActive;
    setActionLoading(couponId);
    try {
      await api.put(`/super-admin/coupons/${couponId}`, {
        isActive: nextActive,
        status: nextActive ? "Active" : "Paused",
      });
      toast.success(`Coupon "${coupon.code}" is now ${nextActive ? "Active" : "Disabled"}.`);
      fetchCoupons();
    } catch (err: any) {
      toast.error(err.response?.data?.message || "Failed to update status");
    } finally {
      setActionLoading(null);
    }
  };

  const handleDeleteCoupon = async (coupon: any) => {
    const couponId = coupon._id || coupon.id;
    toast.confirm({
      title: "Delete Coupon?",
      message: `Are you sure you want to permanently delete coupon "${coupon.code}"?\n\nThis will immediately remove it from the customer app and website.`,
      confirmText: "Delete Coupon",
      type: "danger",
      onConfirm: async () => {
        setActionLoading(couponId);
        try {
          await api.delete(`/super-admin/coupons/${couponId}`);
          toast.success(`Coupon "${coupon.code}" deleted successfully`, "Coupon Deleted");
          fetchCoupons();
        } catch (err: any) {
          toast.error(err.response?.data?.message || "Failed to delete coupon", "Delete Error");
        } finally {
          setActionLoading(null);
        }
      },
    });
  };

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", marginBottom: "16px" }}>
        <button onClick={openCreateModal} className="btn btn-primary" style={{ fontSize: "0.875rem", display: "flex", alignItems: "center", gap: "6px" }}>
          <FontAwesomeIcon icon={faTicket} /> Create New Coupon
        </button>
      </div>

      <div style={{
        background: "#fffbeb",
        border: "1px solid #fef3c7",
        borderRadius: "12px",
        padding: "12px 16px",
        marginBottom: "24px",
        fontSize: "0.82rem",
        color: "#92400e",
        display: "flex",
        alignItems: "center",
        gap: "10px"
      }}>
        <span style={{ fontSize: "1.1rem", color: "#d97706", display: "flex", alignItems: "center" }}>
          <FontAwesomeIcon icon={faCircleInfo} />
        </span>
        <div>
          <strong>Super Offer Engine:</strong> Designating a coupon as Super Offer highlights it across the <strong>Top Announcement Bar</strong>, <strong>Home Celebration Ribbon</strong>, and <strong>Offers Page</strong>. Coupons require explicit customer Claim/Apply and are revalidated on backend during order placement.
        </div>
      </div>

      {loading ? (
        <div style={{ padding: "40px", textAlign: "center", color: "#73695b" }}>Loading coupons…</div>
      ) : coupons.length === 0 ? (
        <div style={{ padding: "48px", textAlign: "center", background: "#fff", borderRadius: "16px", border: "1px dashed #d1cbbf" }}>
          <div style={{ fontSize: "2.5rem", marginBottom: "8px", color: "#941717" }}>
            <FontAwesomeIcon icon={faTicket} />
          </div>
          <div style={{ fontWeight: 700, color: "#171410", marginBottom: "4px" }}>No Coupons Created Yet</div>
          <p style={{ color: "#73695b", fontSize: "0.85rem", marginBottom: "16px" }}>Create promo codes with min order limits, percentage caps, and first-order validation.</p>
          <button onClick={openCreateModal} className="btn btn-primary" style={{ fontSize: "0.85rem" }}>
            + Create Coupon
          </button>
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(340px, 1fr))", gap: "18px" }}>
          {coupons.map((c) => {
            const couponId = c._id || c.id;
            const isBusy = actionLoading === couponId;
            const isActive = c.isActive !== false && c.status === "Active";
            const usageCount = c.usageCount !== undefined ? c.usageCount : (c.used || 0);
            const usageLimit = c.usageLimit !== undefined && c.usageLimit !== null && c.usageLimit > 0 ? c.usageLimit : "Unlimited";
            const isPercentage = c.discountType === "percentage";
            const validTillDisplay = c.validTill ? new Date(c.validTill).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "Open";
            const validFromDisplay = c.validFrom ? new Date(c.validFrom).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "Immediate";

            return (
              <div key={couponId || c.code} style={{
                background: "#fff",
                border: c.isSuperOffer ? "2px solid #f59e0b" : "1px solid #ede8e0",
                borderRadius: "16px",
                padding: "20px",
                boxShadow: c.isSuperOffer ? "0 4px 14px rgba(245, 158, 11, 0.15)" : "0 2px 8px rgba(0,0,0,0.02)",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                gap: "14px",
                position: "relative"
              }}>
                <div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "10px", gap: "8px" }}>
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", marginBottom: "4px" }}>
                        <span style={{ fontSize: "1.25rem", fontWeight: 900, color: "#941717", fontFamily: "Outfit, sans-serif", letterSpacing: "1px" }}>
                          {c.code}
                        </span>
                        <span style={{
                          fontSize: "0.68rem",
                          fontWeight: 800,
                          textTransform: "uppercase",
                          padding: "2px 7px",
                          borderRadius: "6px",
                          background: isPercentage ? "#eef2ff" : "#f0fdf4",
                          color: isPercentage ? "#4338ca" : "#15803d"
                        }}>
                          {isPercentage ? `${c.discountValue}% OFF` : c.discountType === "free_delivery" ? "Free Delivery" : `₹${c.discountValue} OFF`}
                        </span>
                        {c.firstOrderOnly && (
                          <span style={{
                            fontSize: "0.68rem",
                            fontWeight: 800,
                            padding: "2px 7px",
                            borderRadius: "6px",
                            background: "#fef3c7",
                            color: "#92400e"
                          }}>
                            1st Order
                          </span>
                        )}
                      </div>
                      {c.isSuperOffer && (
                        <div style={{
                          background: "#fef3c7",
                          color: "#92400e",
                          border: "1px solid #fde68a",
                          padding: "2px 8px",
                          borderRadius: "6px",
                          fontSize: "0.7rem",
                          fontWeight: 800,
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "5px",
                          marginTop: "2px"
                        }}>
                          <FontAwesomeIcon icon={faCrown} style={{ color: "#d97706", fontSize: "11px" }} /> Super Offer
                        </div>
                      )}
                      {Array.isArray(c.targetTiers) && c.targetTiers.length > 0 && !c.targetTiers.includes("general") ? (
                        <div style={{
                          background: "#f3e8ff",
                          color: "#6b21a8",
                          border: "1px solid #e9d5ff",
                          padding: "2px 8px",
                          borderRadius: "6px",
                          fontSize: "0.7rem",
                          fontWeight: 800,
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "4px",
                          marginTop: "2px",
                          textTransform: "capitalize"
                        }}>
                          Tier: {c.targetTiers.join(", ")}
                        </div>
                      ) : (
                        <div style={{
                          background: "#f1ede6",
                          color: "#574e42",
                          padding: "2px 8px",
                          borderRadius: "6px",
                          fontSize: "0.7rem",
                          fontWeight: 600,
                          display: "inline-flex",
                          alignItems: "center",
                          marginTop: "2px"
                        }}>
                          All Customers
                        </div>
                      )}
                    </div>
                    <Badge label={isActive ? "Active" : "Disabled"} color={isActive ? "#059669" : "#dc2626"} />
                  </div>

                  <div style={{ color: "#171410", fontSize: "0.88rem", fontWeight: 600, marginBottom: "10px", lineHeight: "1.35" }}>
                    {c.description || c.discount || `${c.discountValue}${isPercentage ? "%" : "₹"} discount on orders above ₹${c.minOrderAmount || c.minOrder || 0}`}
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px", fontSize: "0.75rem", color: "#574e42", background: "#faf8f5", padding: "10px 12px", borderRadius: "10px" }}>
                    <div>Min Order: <strong>₹{c.minOrderAmount !== undefined ? c.minOrderAmount : (c.minOrder || 0)}</strong></div>
                    <div>Max Cap: <strong>{c.maxDiscountAmount ? `₹${c.maxDiscountAmount}` : "No Limit"}</strong></div>
                    <div>Valid Till: <strong>{validTillDisplay}</strong></div>
                    <div>Usage: <strong>{usageCount} / {usageLimit}</strong></div>
                  </div>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: "8px", paddingTop: "12px", borderTop: "1px solid #f1ede6" }}>
                  {!c.isSuperOffer && isActive && (
                    <button
                      onClick={() => handleSetSuperOffer(c)}
                      disabled={isBusy}
                      style={{
                        background: "#fffbeb",
                        color: "#b45309",
                        border: "1px solid #fcd34d",
                        borderRadius: "8px",
                        padding: "6px 12px",
                        fontSize: "0.75rem",
                        fontWeight: 700,
                        cursor: isBusy ? "not-allowed" : "pointer",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: "6px"
                      }}
                    >
                      <FontAwesomeIcon icon={faCrown} style={{ fontSize: "12px", color: "#d97706" }} />
                      <span>Set as Super Offer</span>
                    </button>
                  )}

                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
                    <button
                      onClick={() => handleToggleStatus(c)}
                      disabled={isBusy}
                      style={{
                        background: isActive ? "#fef2f2" : "#f0fdf4",
                        color: isActive ? "#b91c1c" : "#15803d",
                        border: `1px solid ${isActive ? "#fecaca" : "#bbf7d0"}`,
                        borderRadius: "8px",
                        padding: "6px 12px",
                        fontSize: "0.75rem",
                        fontWeight: 700,
                        cursor: isBusy ? "not-allowed" : "pointer"
                      }}
                    >
                      {isBusy ? "Updating…" : isActive ? "Disable" : "Enable"}
                    </button>

                    <div style={{ display: "flex", gap: "6px" }}>
                      <button
                        onClick={() => openEditModal(c)}
                        disabled={isBusy}
                        style={{
                          background: "#f8fafc",
                          color: "#334155",
                          border: "1px solid #cbd5e1",
                          borderRadius: "8px",
                          padding: "6px 12px",
                          fontSize: "0.75rem",
                          fontWeight: 700,
                          cursor: isBusy ? "not-allowed" : "pointer"
                        }}
                      >
                        Edit
                      </button>

                      <AdminDeleteButton
                        onClick={() => handleDeleteCoupon(c)}
                        disabled={isBusy}
                        title="Delete Coupon"
                      />
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ─── CREATE / EDIT COUPON MODAL ─── */}
      {showModal && (
        <div style={{
          position: "fixed", top: 0, left: 0, right: 0, bottom: 0,
          background: "rgba(0,0,0,0.55)", backdropFilter: "blur(2px)", display: "flex", justifyContent: "center", alignItems: "center", zIndex: 1000, padding: "16px"
        }}>
          <div style={{ background: "#fff", padding: "26px", borderRadius: "18px", width: "100%", maxWidth: "520px", maxHeight: "92vh", overflowY: "auto", boxShadow: "0 10px 30px rgba(0,0,0,0.15)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "18px" }}>
              <h3 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 800, color: "#171410", display: "flex", alignItems: "center", gap: "8px" }}>
                <FontAwesomeIcon icon={faTicket} style={{ color: "#941717" }} /> {editingCoupon ? "Edit Coupon" : "Create New Coupon"}
              </h3>
              <button onClick={() => setShowModal(false)} style={{ background: "none", border: "none", cursor: "pointer", color: "#73695b", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
                <span className="material-symbols-outlined" style={{ fontSize: "20px" }}>close</span>
              </button>
            </div>

            {validationError && (
              <div style={{ background: "#fef2f2", border: "1px solid #fecaca", color: "#dc2626", padding: "10px 14px", borderRadius: "8px", fontSize: "0.82rem", fontWeight: 700, marginBottom: "14px" }}>
                {validationError}
              </div>
            )}

            <div style={{ display: "flex", flexDirection: "column", gap: "14px", marginBottom: "20px" }}>
              {/* Promo Code */}
              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Promo Code *</label>
                <input
                  type="text"
                  placeholder="e.g. MEAT25"
                  value={formData.code}
                  onChange={e => setFormData({ ...formData, code: e.target.value.toUpperCase() })}
                  style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.95rem", fontWeight: 800, letterSpacing: "1px", boxSizing: "border-box" }}
                />
              </div>

              {/* Discount Type & Value */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Discount Type *</label>
                  <select
                    value={formData.discountType}
                    onChange={e => setFormData({ ...formData, discountType: e.target.value })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.85rem", boxSizing: "border-box", background: "#fff" }}
                  >
                    <option value="percentage">Percentage (%)</option>
                    <option value="fixed">Fixed Amount (₹)</option>
                    <option value="free_delivery">Free Delivery</option>
                  </select>
                </div>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>
                    {formData.discountType === "percentage" ? "Percentage (%) *" : "Discount Value (₹) *"}
                  </label>
                  <input
                    type="number"
                    placeholder={formData.discountType === "percentage" ? "20" : "100"}
                    value={formData.discountValue}
                    onChange={e => setFormData({ ...formData, discountValue: Number(e.target.value) })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", boxSizing: "border-box" }}
                  />
                </div>
              </div>

              {/* Min Order & Max Discount */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Minimum Order (₹)</label>
                  <input
                    type="number"
                    placeholder="399"
                    value={formData.minOrderAmount}
                    onChange={e => setFormData({ ...formData, minOrderAmount: Number(e.target.value) })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", boxSizing: "border-box" }}
                  />
                </div>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>
                    Max Discount Cap (₹)
                  </label>
                  <input
                    type="number"
                    placeholder={formData.discountType === "percentage" ? "e.g. 100" : "Optional"}
                    value={formData.maxDiscountAmount}
                    onChange={e => setFormData({ ...formData, maxDiscountAmount: e.target.value === "" ? "" : Number(e.target.value) })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.9rem", boxSizing: "border-box" }}
                  />
                </div>
              </div>

              {/* Validity Dates */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Valid From *</label>
                  <input
                    type="date"
                    value={formData.validFrom}
                    onChange={e => setFormData({ ...formData, validFrom: e.target.value })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.85rem", boxSizing: "border-box" }}
                  />
                </div>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Valid Till *</label>
                  <input
                    type="date"
                    value={formData.validTill}
                    onChange={e => setFormData({ ...formData, validTill: e.target.value })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.85rem", boxSizing: "border-box" }}
                  />
                </div>
              </div>

              {/* Usage Limit & Display Description */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 2fr", gap: "12px" }}>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Usage Limit</label>
                  <input
                    type="number"
                    placeholder="e.g. 1000 (blank = ∞)"
                    value={formData.usageLimit}
                    onChange={e => setFormData({ ...formData, usageLimit: e.target.value === "" ? "" : Number(e.target.value) })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.85rem", boxSizing: "border-box" }}
                  />
                </div>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#423b32", marginBottom: "4px" }}>Display Description</label>
                  <input
                    type="text"
                    placeholder="e.g. 20% instant discount on orders above ₹399"
                    value={formData.description}
                    onChange={e => setFormData({ ...formData, description: e.target.value })}
                    style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid #d1cbbf", width: "100%", fontSize: "0.85rem", boxSizing: "border-box" }}
                  />
                </div>
              </div>

              {/* Target Customer Loyalty Tier Selection */}
              <div style={{ marginTop: "6px", padding: "14px", background: "#faf8f5", borderRadius: "10px", border: "1.5px solid #ede8e0" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", marginBottom: "8px", flexWrap: "wrap" }}>
                  <label style={{ fontSize: "0.85rem", fontWeight: 800, color: "#171410" }}>
                    Target Customer Loyalty Tier (Monthly Spend)
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowTierConfigModal(true)}
                    style={{
                      background: "#fffbeb",
                      border: "1px solid #fde68a",
                      color: "#92400e",
                      borderRadius: "6px",
                      padding: "3px 8px",
                      fontSize: "0.72rem",
                      fontWeight: 700,
                      cursor: "pointer",
                    }}
                  >
                    Configure Ranges
                  </button>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "8px" }}>
                  {[
                    { key: "general", label: "General / All Customers" },
                    { key: "bronze", label: formatTierSpendRangeLabel("bronze", tierConfig) },
                    { key: "silver", label: formatTierSpendRangeLabel("silver", tierConfig) },
                    { key: "gold", label: formatTierSpendRangeLabel("gold", tierConfig) },
                    { key: "platinum", label: formatTierSpendRangeLabel("platinum", tierConfig) },
                  ].map((t) => {
                    const isChecked = formData.targetTiers?.includes(t.key);
                    return (
                      <label
                        key={t.key}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: "8px",
                          fontSize: "0.82rem",
                          fontWeight: isChecked ? 700 : 500,
                          color: isChecked ? "#941717" : "#423b32",
                          cursor: "pointer",
                          background: isChecked ? "#fff" : "transparent",
                          padding: "8px 10px",
                          borderRadius: "8px",
                          border: isChecked ? "1.5px solid #941717" : "1px solid #e5e0d8",
                          transition: "all 150ms ease",
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={(e) => {
                            let updated = [...(formData.targetTiers || [])];
                            if (t.key === "general") {
                              updated = e.target.checked ? ["general"] : [];
                            } else {
                              updated = updated.filter((x) => x !== "general");
                              if (e.target.checked) {
                                updated.push(t.key);
                              } else {
                                updated = updated.filter((x) => x !== t.key);
                              }
                              if (updated.length === 0) {
                                updated = ["general"];
                              }
                            }
                            setFormData({ ...formData, targetTiers: updated });
                          }}
                          style={{ width: "16px", height: "16px", accentColor: "#941717", cursor: "pointer" }}
                        />
                        <span>{t.label}</span>
                      </label>
                    );
                  })}
                </div>
                <div style={{ fontSize: "0.72rem", color: "#73695b", marginTop: "8px" }}>
                  Select "General" to make this coupon available to everyone, or select specific tiers (e.g. Gold &amp; Platinum) to restrict visibility and checkout to top customers based on their current monthly spend.
                </div>
              </div>

              {/* Toggles: First order only, Super Offer, Active/Enabled */}
              <div style={{ display: "flex", flexDirection: "column", gap: "10px", marginTop: "4px" }}>
                <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer", fontSize: "0.82rem", fontWeight: 700, color: "#423b32" }}>
                  <input
                    type="checkbox"
                    checked={formData.firstOrderOnly}
                    onChange={e => setFormData({ ...formData, firstOrderOnly: e.target.checked })}
                    style={{ width: "16px", height: "16px", accentColor: "#941717", cursor: "pointer", margin: 0 }}
                  />
                  <span>Only for first order (verified against user's actual order history)</span>
                </label>

                <div style={{ display: "flex", flexDirection: "column", gap: "8px", padding: "10px 12px", background: "#faf8f5", borderRadius: "8px", border: "1px solid #e5e0d8" }}>
                  <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer", fontSize: "0.82rem", fontWeight: 700, color: "#423b32" }}>
                    <input
                      type="checkbox"
                      checked={Boolean(formData.allowMultipleUsesPerUser)}
                      onChange={e =>
                        setFormData({
                          ...formData,
                          allowMultipleUsesPerUser: e.target.checked,
                          perUserLimit: e.target.checked ? "" : 1,
                        })
                      }
                      style={{ width: "16px", height: "16px", accentColor: "#941717", cursor: "pointer", margin: 0 }}
                    />
                    <span>Allow same customer to use this coupon multiple times</span>
                  </label>
                  {formData.allowMultipleUsesPerUser && (
                    <div style={{ display: "flex", alignItems: "center", gap: "10px", paddingLeft: "24px" }}>
                      <label style={{ fontSize: "0.78rem", fontWeight: 600, color: "#574e43" }}>
                        Max uses per customer (blank = unlimited up to Usage Limit):
                      </label>
                      <input
                        type="number"
                        min={1}
                        placeholder="∞"
                        value={formData.perUserLimit}
                        onChange={e =>
                          setFormData({
                            ...formData,
                            perUserLimit: e.target.value === "" ? "" : Math.max(1, Number(e.target.value)),
                          })
                        }
                        style={{ padding: "5px 8px", borderRadius: "6px", border: "1px solid #d1cbbf", width: "80px", fontSize: "0.82rem", background: "#fff" }}
                      />
                    </div>
                  )}
                </div>

                <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer", fontSize: "0.82rem", fontWeight: 700, color: "#92400e" }}>
                  <input
                    type="checkbox"
                    checked={formData.isSuperOffer}
                    onChange={e => setFormData({ ...formData, isSuperOffer: e.target.checked })}
                    style={{ width: "16px", height: "16px", accentColor: "#941717", cursor: "pointer", margin: 0 }}
                  />
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", background: "#fffbeb", border: "1px solid #fef3c7", padding: "4px 8px", borderRadius: "6px" }}>
                    <FontAwesomeIcon icon={faStar} style={{ color: "#f59e0b" }} />
                    <span>Set as Super Offer (Feature on Top Bar, Home Banner &amp; Offers Page)</span>
                  </span>
                </label>

                <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer", fontSize: "0.82rem", fontWeight: 700, color: "#15803d" }}>
                  <input
                    type="checkbox"
                    checked={formData.isActive}
                    onChange={e => setFormData({ ...formData, isActive: e.target.checked })}
                    style={{ width: "16px", height: "16px", accentColor: "#15803d", cursor: "pointer", margin: 0 }}
                  />
                  <span>Coupon Active / Enabled</span>
                </label>
              </div>
            </div>

            <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end" }}>
              <button className="btn" onClick={() => setShowModal(false)} disabled={submitting} style={{ padding: "8px 16px", borderRadius: "8px" }}>Cancel</button>
              <button className="btn btn-primary" onClick={handleSaveCoupon} disabled={submitting} style={{ padding: "8px 20px", borderRadius: "8px" }}>
                {submitting ? "Saving…" : editingCoupon ? "Save Changes" : "Create Coupon"}
              </button>
            </div>
          </div>
        </div>
      )}

      <TierConfigModal
        isOpen={showTierConfigModal}
        initialConfig={tierConfig}
        onClose={() => setShowTierConfigModal(false)}
        onSaved={(updated) => setTierConfig(updated)}
      />
    </div>
  );
}

function SettingsTab() {
  const [settings, setSettings] = useState<any>(null);

  useEffect(() => {
    api.get<{ success: boolean; settings: any }>("/super-admin/settings")
      .then(res => {
        if (res.data.success) {
          setSettings(res.data.settings);
        }
      })
      .catch(err => console.warn("Failed to fetch settings:", err));
  }, []);

  return (
    <div>
      <div style={{ background: "#fff", border: "1px solid #ede8e0", borderRadius: "14px", padding: "24px", maxWidth: "600px" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", borderBottom: "1px solid #ede8e0", paddingBottom: "12px" }}>
            <span style={{ fontWeight: 600 }}>Delivery Radius</span>
            <span style={{ color: "#941717", fontWeight: 700 }}>{settings?.deliveryRadiusKm || 5} km from Kacheri Chowk</span>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", borderBottom: "1px solid #ede8e0", paddingBottom: "12px" }}>
            <span style={{ fontWeight: 600 }}>Min Order Amount</span>
            <span style={{ color: "#941717", fontWeight: 700 }}>₹{settings?.minOrderAmount || 199}</span>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", borderBottom: "1px solid #ede8e0", paddingBottom: "12px" }}>
            <span style={{ fontWeight: 600 }}>Free Delivery Above</span>
            <span style={{ color: "#059669", fontWeight: 700 }}>₹{settings?.freeDeliveryThreshold || 399}</span>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", borderBottom: "1px solid #ede8e0", paddingBottom: "12px" }}>
            <span style={{ fontWeight: 600 }}>Hygiene Standard</span>
            <span style={{ color: "#059669", fontWeight: 700 }}>RO Purified Cleaned · ISO-22000</span>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <span style={{ fontWeight: 600 }}>Maintenance Mode</span>
            <span style={{ color: "#73695b" }}>Disabled (Online)</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function BannersTab() {
  const [banners, setBanners] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [newBanner, setNewBanner] = useState({
    title: "",
    image: "",
    link: "",
    order: 1,
    isActive: true,
  });

  const fetchBanners = () => {
    setLoading(true);
    api.get<{ success: boolean; banners: any[] }>("/super-admin/banners")
      .then(res => {
        if (res.data.success) {
          setBanners(res.data.banners || []);
        }
      })
      .catch(err => console.warn("Failed to fetch banners:", err))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchBanners();
  }, []);

  const handleCreateBanner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBanner.image.trim()) {
      alert("Please provide an image URL for the banner.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.post("/super-admin/banners", newBanner);
      if (res.data?.success) {
        setShowAddModal(false);
        setNewBanner({
          title: "",
          image: "",
          link: "",
          order: banners.reduce((max, b) => Math.max(max, Number(b.order) || 0), 0) + 2,
          isActive: true,
        });
        fetchBanners();
      }
    } catch (err: any) {
      alert(err.response?.data?.message || "Failed to create banner");
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleActive = async (banner: any) => {
    const id = banner._id || banner.id;
    try {
      await api.put(`/super-admin/banners/${id}`, {
        isActive: !banner.isActive,
      });
      fetchBanners();
    } catch (err: any) {
      alert(err.response?.data?.message || "Failed to update banner status");
    }
  };

  const handleDeleteBanner = async (banner: any) => {
    const id = banner._id || banner.id;
    toast.confirm({
      title: "Remove Banner?",
      message: "Are you sure you want to remove this banner from the storefront carousel?",
      confirmText: "Remove Banner",
      type: "danger",
      onConfirm: async () => {
        try {
          await api.delete(`/super-admin/banners/${id}`);
          toast.success("Banner removed successfully", "Banner Removed");
          fetchBanners();
        } catch (err: any) {
          toast.error(err.response?.data?.message || "Failed to delete banner", "Delete Error");
        }
      },
    });
  };

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", marginBottom: "20px", flexWrap: "wrap", gap: "12px" }}>
        <button
          className="btn btn-primary"
          onClick={() => {
            setNewBanner({
              title: "",
              image: "",
              link: "",
              order: banners.reduce((max, b) => Math.max(max, Number(b.order) || 0), 0) + 1,
              isActive: true,
            });
            setShowAddModal(true);
          }}
          style={{
            display: "flex",
            alignItems: "center",
            gap: "8px",
            padding: "10px 20px",
            borderRadius: "10px",
            fontWeight: 700,
            cursor: "pointer",
            backgroundColor: "#941717",
            color: "#fff",
            border: "none",
          }}
        >
          <span className="material-symbols-outlined text-[18px]">add_photo_alternate</span>
          Add New Banner
        </button>
      </div>

      {loading ? (
        <div style={{ textAlign: "center", padding: "40px", color: "#73695b" }}>Loading hero banners…</div>
      ) : banners.length === 0 ? (
        <div style={{ textAlign: "center", padding: "60px 20px", background: "#fff", borderRadius: "14px", border: "1px solid #ede8e0" }}>
          <span className="material-symbols-outlined text-[48px]" style={{ color: "#a89f91", marginBottom: "12px" }}>view_carousel</span>
          <h3 style={{ fontSize: "1.1rem", fontWeight: 700, color: "#171410" }}>No Banners Configured</h3>
          <p style={{ color: "#73695b", fontSize: "0.85rem", marginTop: "4px" }}>Add your first hero banner to engage customers on web and mobile.</p>
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(360px, 1fr))", gap: "20px" }}>
          {banners.map((b: any, idx: number) => (
            <div
              key={b._id || idx}
              style={{
                background: "#ffffff",
                borderRadius: "14px",
                border: "1px solid #ede8e0",
                overflow: "hidden",
                boxShadow: "0 2px 8px rgba(0,0,0,0.04)",
                display: "flex",
                flexDirection: "column",
                transition: "transform 150ms ease, box-shadow 150ms ease",
              }}
            >
              {/* Image Preview Container */}
              <div
                style={{
                  width: "100%",
                  height: "170px",
                  background: "#181412",
                  position: "relative",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  overflow: "hidden",
                }}
              >
                <img
                  src={b.image}
                  alt={b.title || "Banner Preview"}
                  style={{
                    width: "100%",
                    height: "100%",
                    objectFit: "contain",
                  }}
                  onError={(e) => {
                    (e.target as HTMLElement).style.display = "none";
                  }}
                />
                <div
                  style={{
                    position: "absolute",
                    top: "10px",
                    left: "10px",
                    display: "flex",
                    gap: "6px",
                  }}
                >
                  <span
                    style={{
                      background: "rgba(0,0,0,0.75)",
                      color: "#fff",
                      fontSize: "0.72rem",
                      fontWeight: 800,
                      padding: "3px 8px",
                      borderRadius: "6px",
                      backdropFilter: "blur(4px)",
                    }}
                  >
                    #{b.order ?? idx + 1}
                  </span>
                  <span
                    style={{
                      background: b.isActive ? "#059669" : "#64748b",
                      color: "#fff",
                      fontSize: "0.72rem",
                      fontWeight: 800,
                      padding: "3px 8px",
                      borderRadius: "6px",
                    }}
                  >
                    {b.isActive ? "ACTIVE" : "INACTIVE"}
                  </span>
                </div>
              </div>

              {/* Details & Actions */}
              <div style={{ padding: "16px", flex: 1, display: "flex", flexDirection: "column", justifyContent: "space-between", gap: "14px" }}>
                <div>
                  <h4 style={{ margin: "0 0 8px 0", fontSize: "0.95rem", fontWeight: 700, color: "#171410" }}>
                    {b.title || <span style={{ color: "#a89f91", fontStyle: "italic" }}>No Title Specified</span>}
                  </h4>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: "8px", borderTop: "1px solid #f1ece4", paddingTop: "12px" }}>
                  <button
                    onClick={() => handleToggleActive(b)}
                    style={{
                      flex: 1,
                      height: "38px",
                      padding: "0 14px",
                      borderRadius: "8px",
                      border: "1px solid #ede8e0",
                      background: b.isActive ? "#fef2f2" : "#f0fdf4",
                      color: b.isActive ? "#b91c1c" : "#15803d",
                      fontSize: "0.8rem",
                      fontWeight: 700,
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: "6px",
                      boxSizing: "border-box",
                    }}
                  >
                    <span className="material-symbols-outlined text-[16px]">{b.isActive ? "visibility_off" : "visibility"}</span>
                    {b.isActive ? "Deactivate" : "Activate"}
                  </button>

                  <AdminDeleteButton
                    onClick={() => handleDeleteBanner(b)}
                    title="Delete Banner"
                    style={{ height: "38px", width: "38px", minWidth: "38px" }}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Add Banner Modal */}
      {showAddModal && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.65)",
            backdropFilter: "blur(4px)",
            zIndex: 9999,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "20px",
          }}
        >
          <div
            style={{
              background: "#fff",
              borderRadius: "16px",
              padding: "28px",
              width: "100%",
              maxWidth: "540px",
              boxShadow: "0 20px 40px rgba(0,0,0,0.25)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
              <h3 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 800, color: "#171410" }}>Add New Hero Banner</h3>
              <button
                onClick={() => setShowAddModal(false)}
                style={{ background: "transparent", border: "none", cursor: "pointer", color: "#73695b" }}
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            <form onSubmit={handleCreateBanner} style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
              <div>
                <label style={{ display: "block", fontSize: "0.82rem", fontWeight: 700, color: "#423b32", marginBottom: "6px" }}>
                  Image URL <span style={{ color: "#dc2626" }}>*</span>
                </label>
                <div style={{ display: "flex", gap: "8px" }}>
                  <input
                    type="url"
                    placeholder="https://.../banner.webp"
                    required
                    value={newBanner.image}
                    onChange={(e) => setNewBanner({ ...newBanner, image: e.target.value })}
                    style={{
                      flex: 1,
                      padding: "10px 14px",
                      borderRadius: "8px",
                      border: "1px solid #d1cbbf",
                      fontSize: "0.9rem",
                      boxSizing: "border-box",
                    }}
                  />
                  <FileUploadButton
                    folder="banners"
                    label="Upload Banner"
                    onUploadSuccess={(url) => setNewBanner(prev => ({ ...prev, image: url }))}
                  />
                </div>
              </div>

              {/* Live Image Preview */}
              {newBanner.image.trim() && (
                <div style={{ borderRadius: "10px", overflow: "hidden", border: "1px solid #e5e0d8", background: "#181412" }}>
                  <div style={{ fontSize: "0.72rem", color: "#a89f91", padding: "6px 10px", background: "#26201c" }}>
                    Live Preview:
                  </div>
                  <div style={{ height: "140px", display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <img
                      src={newBanner.image}
                      alt="Banner Preview"
                      style={{ maxHeight: "100%", maxWidth: "100%", objectFit: "contain" }}
                      onError={(e) => {
                        (e.target as HTMLElement).style.display = "none";
                      }}
                    />
                  </div>
                </div>
              )}

              <div>
                <label style={{ display: "block", fontSize: "0.82rem", fontWeight: 700, color: "#423b32", marginBottom: "6px" }}>
                  Title / Description (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. Fresh Meat Cut • Delivered in 90 Mins"
                  value={newBanner.title}
                  onChange={(e) => setNewBanner({ ...newBanner, title: e.target.value })}
                  style={{
                    width: "100%",
                    padding: "10px 14px",
                    borderRadius: "8px",
                    border: "1px solid #d1cbbf",
                    fontSize: "0.9rem",
                    boxSizing: "border-box",
                  }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: "0.82rem", fontWeight: 700, color: "#423b32", marginBottom: "6px" }}>
                  Display Order
                </label>
                <input
                  type="number"
                  min="1"
                  value={newBanner.order}
                  onChange={(e) => setNewBanner({ ...newBanner, order: parseInt(e.target.value) || 1 })}
                  style={{
                    width: "100%",
                    padding: "10px 14px",
                    borderRadius: "8px",
                    border: "1px solid #d1cbbf",
                    fontSize: "0.9rem",
                    boxSizing: "border-box",
                  }}
                />
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: "8px", marginTop: "4px" }}>
                <input
                  type="checkbox"
                  id="bannerActive"
                  checked={newBanner.isActive}
                  onChange={(e) => setNewBanner({ ...newBanner, isActive: e.target.checked })}
                  style={{ width: "16px", height: "16px", accentColor: "#941717", cursor: "pointer" }}
                />
                <label htmlFor="bannerActive" style={{ fontSize: "0.85rem", fontWeight: 600, color: "#423b32", cursor: "pointer" }}>
                  Active immediately on Website &amp; Mobile App
                </label>
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: "10px", marginTop: "16px" }}>
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  disabled={submitting}
                  style={{
                    padding: "9px 18px",
                    borderRadius: "8px",
                    border: "1px solid #ede8e0",
                    background: "#f7f5f0",
                    color: "#423b32",
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  style={{
                    padding: "9px 24px",
                    borderRadius: "8px",
                    border: "none",
                    background: "#941717",
                    color: "#fff",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  {submitting ? "Saving…" : "Add Banner"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function HomepageSeoTab() {
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [activePreview, setActivePreview] = useState<"google" | "social">("google");

  const defaultSettings = {
    metaTitle: "Teffes — Fresh Meat, Chicken, Fish & Mutton in Ranchi",
    metaDescription: "Order 100% fresh, hygienic, antibiotic-free Chicken, Tender Mutton, River Fish & Marinated Cuts in Ranchi. Cut fresh after your order with 0% cold storage. Delivered in 90 mins.",
    metaKeywords: "fresh meat in Ranchi, fresh chicken delivery Ranchi, fresh fish Ranchi, mutton delivery Ranchi, teffes, Kishore Ganj meat shop",
    websiteName: "TeFFe",
    canonicalUrl: "https://teffes.com",
    businessDescription: "Teffes is Ranchi's trusted fresh meat delivery platform offering farm-fresh chicken, tender goat mutton, fresh river fish, and ready-to-cook marinated items cut fresh after ordering.",
    logoUrl: "/teffes-logo-white.png",
    socialLinks: {
      facebook: "https://facebook.com/teffes.official",
      instagram: "https://instagram.com/teffes.official",
      youtube: "https://youtube.com/@teffes",
      twitter: "",
      linkedin: "",
    },
    contactDetails: {
      phone: "+91 92796 82955",
      email: "rakeshroshanteffes@gmail.com",
      address: {
        street: "Harmu Road, Kishore Ganj",
        city: "Ranchi",
        state: "Jharkhand",
        postalCode: "834001",
        country: "India",
      },
    },
  };

  const [formData, setFormData] = useState(defaultSettings);
  const [savedData, setSavedData] = useState(defaultSettings);
  const [logoLoadError, setLogoLoadError] = useState(false);

  const isDirty = useMemo(() => {
    return JSON.stringify(formData) !== JSON.stringify(savedData);
  }, [formData, savedData]);

  const fetchSeoSettings = async () => {
    setLoading(true);
    try {
      let resData: any = null;
      try {
        const res = await api.get<{ success: boolean; settings: any }>(`/super-admin/seo?_t=${Date.now()}`);
        resData = res.data;
      } catch (primaryErr: any) {
        if (
          primaryErr.response?.status === 404 ||
          primaryErr.response?.data?.message?.includes("not found") ||
          primaryErr.code === "ERR_NETWORK"
        ) {
          try {
            const token = typeof window !== "undefined" ? localStorage.getItem("accessToken") : null;
            const localRes = await axios.get<{ success: boolean; settings: any }>(
              `http://localhost:5000/api/super-admin/seo?_t=${Date.now()}`,
              { headers: token ? { Authorization: `Bearer ${token}` } : {} }
            );
            resData = localRes.data;
          } catch (_) {
            throw primaryErr;
          }
        } else {
          throw primaryErr;
        }
      }

      if (resData?.success && resData.settings) {
        const s = resData.settings;
        const normalized = {
          metaTitle: s.metaTitle || defaultSettings.metaTitle,
          metaDescription: s.metaDescription || defaultSettings.metaDescription,
          metaKeywords: Array.isArray(s.metaKeywords) ? s.metaKeywords.join(", ") : (s.metaKeywords || ""),
          websiteName: s.websiteName || defaultSettings.websiteName,
          canonicalUrl: s.canonicalUrl || defaultSettings.canonicalUrl,
          businessDescription: s.businessDescription || defaultSettings.businessDescription,
          logoUrl: s.logoUrl || defaultSettings.logoUrl,
          socialLinks: {
            facebook: s.socialLinks?.facebook || "",
            instagram: s.socialLinks?.instagram || "",
            youtube: s.socialLinks?.youtube || "",
            twitter: s.socialLinks?.twitter || "",
            linkedin: s.socialLinks?.linkedin || "",
          },
          contactDetails: {
            phone: s.contactDetails?.phone || defaultSettings.contactDetails.phone,
            email: s.contactDetails?.email || defaultSettings.contactDetails.email,
            address: {
              street: s.contactDetails?.address?.street || defaultSettings.contactDetails.address.street,
              city: s.contactDetails?.address?.city || defaultSettings.contactDetails.address.city,
              state: s.contactDetails?.address?.state || defaultSettings.contactDetails.address.state,
              postalCode: s.contactDetails?.address?.postalCode || defaultSettings.contactDetails.address.postalCode,
              country: s.contactDetails?.address?.country || defaultSettings.contactDetails.address.country,
            },
          },
        };
        setFormData(normalized);
        setSavedData(normalized);
      }
    } catch (err) {
      console.warn("Failed to fetch SEO settings:", err);
      toast.error("Could not load saved SEO settings. Showing fallback defaults.", "Notice");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSeoSettings();
  }, []);

  // Safeguard against accidentally closing or reloading with unsaved edits
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isDirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty]);

  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!formData.metaTitle.trim()) {
      toast.error("Meta Title is required.", "Validation Error");
      return;
    }
    if (!formData.metaDescription.trim()) {
      toast.error("Meta Description is required.", "Validation Error");
      return;
    }
    if (!formData.websiteName.trim()) {
      toast.error("Website Name is required.", "Validation Error");
      return;
    }

    setSubmitting(true);
    try {
      let resData: any = null;
      try {
        const res = await api.put("/super-admin/seo", formData);
        resData = res.data;
      } catch (primaryErr: any) {
        if (
          primaryErr.response?.status === 404 ||
          primaryErr.response?.data?.message?.includes("not found") ||
          primaryErr.code === "ERR_NETWORK"
        ) {
          const token = typeof window !== "undefined" ? localStorage.getItem("accessToken") : null;
          const localRes = await axios.put<{ success: boolean; settings: any }>(
            "http://localhost:5000/api/super-admin/seo",
            formData,
            { headers: token ? { Authorization: `Bearer ${token}` } : {} }
          );
          resData = localRes.data;
        } else {
          throw primaryErr;
        }
      }

      if (resData?.success) {
        toast.success("Homepage SEO & brand settings updated successfully!", "Saved");
        setSavedData(formData);
      }
    } catch (err: any) {
      console.error("Failed to update SEO settings:", err);
      toast.error(err.response?.data?.message || err.message || "Failed to save SEO settings", "Error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDiscard = () => {
    setFormData(savedData);
    toast.info("Unsaved edits have been discarded.", "Changes Discarded");
  };

  if (loading) {
    return (
      <div style={{ background: "#fff", border: "1px solid #ede8e0", borderRadius: "14px", padding: "40px", textAlign: "center" }}>
        <span className="material-symbols-outlined text-[32px] animate-spin" style={{ color: "#941717", display: "inline-block" }}>
          sync
        </span>
        <div style={{ marginTop: "12px", color: "#73695b", fontSize: "0.9rem", fontWeight: 600 }}>Loading SEO &amp; Brand metadata…</div>
      </div>
    );
  }

  const titleLen = formData.metaTitle.length;
  const descLen = formData.metaDescription.length;

  return (
    <div className="flex flex-col gap-6">
      {/* Top Banner with Action Controls & Unsaved Status — Sticky on scroll flush to top */}
      <div
        style={{
          position: "sticky",
          top: "0px",
          zIndex: 40,
          background: "#ffffff",
          border: isDirty ? "1.5px solid #f59e0b" : "1px solid #ede8e0",
          boxShadow: isDirty
            ? "0 8px 24px -4px rgba(245,158,11,0.22), 0 2px 6px rgba(0,0,0,0.04)"
            : "0 6px 18px -4px rgba(0,0,0,0.08), 0 1px 3px rgba(0,0,0,0.02)",
        }}
        className="rounded-2xl p-4 sm:p-5 transition-all flex flex-col md:flex-row md:items-center justify-between gap-3 sm:gap-4"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div
            className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl flex items-center justify-center flex-shrink-0"
            style={{
              background: isDirty ? "#fef3c7" : "#eff6ff",
              color: isDirty ? "#b45309" : "#1d4ed8",
            }}
          >
            <span className="material-symbols-outlined text-[22px] sm:text-[24px]">
              {isDirty ? "edit_note" : "travel_explore"}
            </span>
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base sm:text-lg font-extrabold text-[#171410] truncate">
                Homepage Search Engine Optimization (SEO)
              </h2>
              {isDirty ? (
                <span className="bg-[#fef3c7] text-[#b45309] text-[11px] font-bold px-2 py-0.5 rounded-md border border-[#fde68a] whitespace-nowrap">
                  Unsaved Changes
                </span>
              ) : (
                <span className="bg-[#ecfdf5] text-[#059669] text-[11px] font-bold px-2 py-0.5 rounded-md border border-[#a7f3d0] whitespace-nowrap">
                  Live &amp; Synced
                </span>
              )}
            </div>
            <p className="text-xs text-[#73695b] mt-0.5 line-clamp-1 sm:line-clamp-none">
              Configure search crawler meta tags, canonical URL, social Open Graph cards, and schema.org JSON-LD
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 justify-end w-full md:w-auto">
          {isDirty && (
            <button
              type="button"
              onClick={handleDiscard}
              disabled={submitting}
              className="px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg border border-[#d1cbbf] bg-[#f5f2eb] text-[#423b32] hover:bg-[#ede8e0] transition-colors whitespace-nowrap"
            >
              Discard Changes
            </button>
          )}

          <button
            type="button"
            onClick={() => handleSave()}
            disabled={submitting}
            className="flex-1 md:flex-initial flex items-center justify-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-bold text-white rounded-lg shadow-md transition-all whitespace-nowrap"
            style={{
              background: "#941717",
              opacity: submitting ? 0.7 : 1,
              cursor: submitting ? "not-allowed" : "pointer",
              boxShadow: "0 2px 8px rgba(148,23,23,0.3)",
            }}
          >
            <span className="material-symbols-outlined text-[18px]">
              {submitting ? "sync" : "save"}
            </span>
            <span>{submitting ? "Saving Changes…" : "Save Changes"}</span>
          </button>
        </div>
      </div>

      {/* Grid: Settings Form (Left) + Real-time SERP Preview (Right) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 sm:gap-6 items-start">

        {/* LEFT COLUMN: Input Configuration Form */}
        <form onSubmit={handleSave} noValidate className="xl:col-span-7 flex flex-col gap-5 w-full">

          {/* Card 1: Core Search Metadata */}
          <div className="bg-white border border-[#ede8e0] rounded-2xl p-4 sm:p-5 shadow-sm">
            <div className="flex items-center gap-2 mb-3.5 pb-2.5 border-b border-[#f3efe9]">
              <span className="material-symbols-outlined text-[20px] text-[#941717]">search</span>
              <h3 className="m-0 text-sm sm:text-base font-bold text-[#171410]">
                1. Core Search Engine Metadata
              </h3>
            </div>

            <div className="flex flex-col gap-3.5 sm:gap-4">
              {/* Meta Title */}
              <div>
                <div className="flex justify-between items-center mb-1 gap-2 flex-wrap">
                  <label className="text-xs sm:text-sm font-bold text-[#423b32]">
                    Meta Title *
                  </label>
                  <span
                    className="text-[11px] font-bold"
                    style={{
                      color: titleLen >= 45 && titleLen <= 65 ? "#059669" : titleLen > 65 ? "#dc2626" : "#73695b",
                    }}
                  >
                    {titleLen} / 60 chars (recommended: 50-60)
                  </span>
                </div>
                <input
                  type="text"
                  required
                  placeholder="e.g. Teffes — Fresh Meat, Chicken, Fish & Mutton in Ranchi"
                  value={formData.metaTitle}
                  onChange={e => setFormData({ ...formData, metaTitle: e.target.value })}
                  className="w-full px-3 py-2 sm:py-2.5 rounded-lg border border-[#d1cbbf] text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#941717]/20 focus:border-[#941717] transition-all box-border"
                />
                <div className="text-[11px] text-[#73695b] mt-1">
                  Appears as the clickable headline link in Google and browser tab title.
                </div>
              </div>

              {/* Meta Description */}
              <div>
                <div className="flex justify-between items-center mb-1 gap-2 flex-wrap">
                  <label className="text-xs sm:text-sm font-bold text-[#423b32]">
                    Meta Description *
                  </label>
                  <span
                    className="text-[11px] font-bold"
                    style={{
                      color: descLen >= 120 && descLen <= 165 ? "#059669" : descLen > 165 ? "#dc2626" : "#73695b",
                    }}
                  >
                    {descLen} / 160 chars (recommended: 140-160)
                  </span>
                </div>
                <textarea
                  rows={3}
                  required
                  placeholder="Order 100% fresh, hygienic, antibiotic-free Chicken, Tender Mutton, River Fish in Ranchi..."
                  value={formData.metaDescription}
                  onChange={e => setFormData({ ...formData, metaDescription: e.target.value })}
                  className="w-full px-3 py-2 sm:py-2.5 rounded-lg border border-[#d1cbbf] text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#941717]/20 focus:border-[#941717] transition-all resize-y box-border"
                />
                <div className="text-[11px] text-[#73695b] mt-1">
                  Summary snippet displayed beneath your page title in search engine results.
                </div>
              </div>

              {/* Meta Keywords */}
              <div>
                <label className="block text-xs sm:text-sm font-bold text-[#423b32] mb-1">
                  Meta Keywords (Optional)
                </label>
                <input
                  type="text"
                  placeholder="fresh meat in Ranchi, chicken delivery, fish, mutton, teffes"
                  value={formData.metaKeywords}
                  onChange={e => setFormData({ ...formData, metaKeywords: e.target.value })}
                  className="w-full px-3 py-2 sm:py-2.5 rounded-lg border border-[#d1cbbf] text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#941717]/20 focus:border-[#941717] transition-all box-border"
                />
                <div className="text-[11px] text-[#73695b] mt-1">
                  Comma-separated keyword tags rendered as optional metadata tag.
                </div>
              </div>

              {/* Canonical Homepage URL */}
              <div>
                <label className="block text-xs sm:text-sm font-bold text-[#423b32] mb-1">
                  Canonical Homepage URL *
                </label>
                <input
                  type="url"
                  required
                  placeholder="https://teffes.com"
                  value={formData.canonicalUrl}
                  onChange={e => setFormData({ ...formData, canonicalUrl: e.target.value })}
                  className="w-full px-3 py-2 sm:py-2.5 rounded-lg border border-[#d1cbbf] text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#941717]/20 focus:border-[#941717] transition-all box-border"
                />
                <div className="text-[11px] text-[#73695b] mt-1">
                  The authoritative canonical URL prevents duplicate content ranking penalties.
                </div>
              </div>
            </div>
          </div>

          {/* Card 2: Website Identity & Branding */}
          <div className="bg-white border border-[#ede8e0] rounded-2xl p-4 sm:p-5 shadow-sm">
            <div className="flex items-center gap-2 mb-3.5 pb-2.5 border-b border-[#f3efe9]">
              <span className="material-symbols-outlined text-[20px] text-[#941717]">badge</span>
              <h3 className="m-0 text-sm sm:text-base font-bold text-[#171410]">
                2. Website Identity &amp; Branding
              </h3>
            </div>

            <div className="flex flex-col gap-3.5 sm:gap-4">
              <div>
                <label className="block text-xs sm:text-sm font-bold text-[#423b32] mb-1">
                  Website / Brand Name *
                </label>
                <input
                  type="text"
                  required
                  placeholder="TeFFe"
                  value={formData.websiteName}
                  onChange={e => setFormData({ ...formData, websiteName: e.target.value })}
                  className="w-full px-3 py-2 sm:py-2.5 rounded-lg border border-[#d1cbbf] text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#941717]/20 focus:border-[#941717] transition-all box-border"
                />
              </div>

              {/* Logo URL with Upload Button */}
              <div>
                <label className="block text-xs sm:text-sm font-bold text-[#423b32] mb-1">
                  Brand Logo URL
                </label>
                <div className="flex flex-col sm:flex-row gap-2.5 sm:gap-3 items-stretch sm:items-center">
                  <input
                    type="text"
                    placeholder="/teffes-logo-white.png or https://..."
                    value={formData.logoUrl}
                    onChange={e => setFormData({ ...formData, logoUrl: e.target.value })}
                    className="flex-1 px-3 py-2 sm:py-2.5 rounded-lg border border-[#d1cbbf] text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#941717]/20 focus:border-[#941717] transition-all box-border"
                  />
                  <div className="flex-shrink-0">
                    <FileUploadButton
                      folder="branding"
                      label="Upload Logo"
                      onUploadSuccess={(url) => {
                        setFormData({ ...formData, logoUrl: url });
                        setLogoLoadError(false);
                      }}
                    />
                  </div>
                </div>

                {formData.logoUrl && (
                  <div className="mt-3 p-3 bg-[#faf8f5] border border-[#ede8e0] rounded-xl flex flex-col gap-2.5">
                    <div className="flex justify-between items-center gap-2 flex-wrap">
                      <span className="text-xs font-bold text-[#423b32] flex items-center gap-1.5">
                        <span className="material-symbols-outlined text-[16px] text-[#941717]">visibility</span>
                        Logo Live Preview
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setFormData({ ...formData, logoUrl: "/teffes-logo-white.png" });
                            setLogoLoadError(false);
                          }}
                          className="bg-transparent border-none text-[#1d4ed8] text-[11px] font-semibold cursor-pointer p-0 hover:underline"
                        >
                          Reset to Default
                        </button>
                        <span className="text-[#d1cbbf]">•</span>
                        <button
                          type="button"
                          onClick={() => {
                            setFormData({ ...formData, logoUrl: "" });
                            setLogoLoadError(false);
                          }}
                          className="bg-transparent border-none text-[#dc2626] text-[11px] font-semibold cursor-pointer p-0 hover:underline"
                        >
                          Clear
                        </button>
                      </div>
                    </div>

                    {logoLoadError ? (
                      <div className="p-2.5 sm:p-3 bg-[#fef2f2] border border-[#fecaca] rounded-lg text-xs text-[#991b1b] flex items-center gap-2">
                        <span className="material-symbols-outlined text-[18px]">broken_image</span>
                        <span>Logo could not be loaded from this URL. If testing on localhost, ensure backend is running or deploy to VPS.</span>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {/* Dark background preview */}
                        <div className="bg-[#0f172a] rounded-lg p-3 sm:p-4 flex flex-col items-center justify-center min-h-[65px] border border-[#1e293b]">
                          <img
                            src={formData.logoUrl}
                            alt="Logo on dark background"
                            className="max-h-9 max-w-full object-contain"
                            onError={() => setLogoLoadError(true)}
                          />
                          <span className="text-[11px] text-[#94a3b8] mt-1.5">Dark Nav Context</span>
                        </div>

                        {/* Light background preview */}
                        <div className="bg-white rounded-lg p-3 sm:p-4 flex flex-col items-center justify-center min-h-[65px] border border-[#e2e8f0]">
                          <img
                            src={formData.logoUrl}
                            alt="Logo on light background"
                            className="max-h-9 max-w-full object-contain"
                            onError={() => setLogoLoadError(true)}
                          />
                          <span className="text-[11px] text-[#64748b] mt-1.5">Light Page Context</span>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Business Description */}
              <div>
                <label className="block text-xs sm:text-sm font-bold text-[#423b32] mb-1">
                  Business Description (Schema.org Organization)
                </label>
                <textarea
                  rows={2}
                  placeholder="Teffes is Ranchi's trusted fresh meat delivery platform offering farm-fresh chicken, tender goat mutton..."
                  value={formData.businessDescription}
                  onChange={e => setFormData({ ...formData, businessDescription: e.target.value })}
                  className="w-full px-3 py-2 sm:py-2.5 rounded-lg border border-[#d1cbbf] text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#941717]/20 focus:border-[#941717] transition-all resize-y box-border"
                />
              </div>
            </div>
          </div>

          {/* Card 3: Social Profile URLs */}
          <div className="bg-white border border-[#ede8e0] rounded-2xl p-4 sm:p-5 shadow-sm">
            <div className="flex items-center gap-2 mb-3.5 pb-2.5 border-b border-[#f3efe9]">
              <span className="material-symbols-outlined text-[20px] text-[#941717]">share</span>
              <h3 className="m-0 text-sm sm:text-base font-bold text-[#171410]">
                3. Social Profile URLs (SameAs Schema)
              </h3>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-3.5">
              <div>
                <label className="block text-xs font-bold text-[#423b32] mb-1">
                  Instagram URL
                </label>
                <input
                  type="url"
                  placeholder="https://instagram.com/teffes.official"
                  value={formData.socialLinks.instagram}
                  onChange={e => setFormData({
                    ...formData,
                    socialLinks: { ...formData.socialLinks, instagram: e.target.value }
                  })}
                  className="w-full px-3 py-2 rounded-lg border border-[#d1cbbf] text-xs sm:text-sm box-border focus:outline-none focus:ring-2 focus:ring-[#941717]/20 focus:border-[#941717]"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-[#423b32] mb-1">
                  Facebook URL
                </label>
                <input
                  type="url"
                  placeholder="https://facebook.com/teffes.official"
                  value={formData.socialLinks.facebook}
                  onChange={e => setFormData({
                    ...formData,
                    socialLinks: { ...formData.socialLinks, facebook: e.target.value }
                  })}
                  className="w-full px-3 py-2 rounded-lg border border-[#d1cbbf] text-xs sm:text-sm box-border focus:outline-none focus:ring-2 focus:ring-[#941717]/20 focus:border-[#941717]"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-[#423b32] mb-1">
                  YouTube Channel URL
                </label>
                <input
                  type="url"
                  placeholder="https://youtube.com/@teffes"
                  value={formData.socialLinks.youtube}
                  onChange={e => setFormData({
                    ...formData,
                    socialLinks: { ...formData.socialLinks, youtube: e.target.value }
                  })}
                  className="w-full px-3 py-2 rounded-lg border border-[#d1cbbf] text-xs sm:text-sm box-border focus:outline-none focus:ring-2 focus:ring-[#941717]/20 focus:border-[#941717]"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-[#423b32] mb-1">
                  Twitter / X URL
                </label>
                <input
                  type="url"
                  placeholder="https://x.com/teffes"
                  value={formData.socialLinks.twitter}
                  onChange={e => setFormData({
                    ...formData,
                    socialLinks: { ...formData.socialLinks, twitter: e.target.value }
                  })}
                  className="w-full px-3 py-2 rounded-lg border border-[#d1cbbf] text-xs sm:text-sm box-border focus:outline-none focus:ring-2 focus:ring-[#941717]/20 focus:border-[#941717]"
                />
              </div>
            </div>
          </div>

          {/* Card 4: Business Contact & Public Address */}
          <div className="bg-white border border-[#ede8e0] rounded-2xl p-4 sm:p-5 shadow-sm">
            <div className="flex items-center gap-2 mb-3.5 pb-2.5 border-b border-[#f3efe9]">
              <span className="material-symbols-outlined text-[20px] text-[#941717]">contact_support</span>
              <h3 className="m-0 text-sm sm:text-base font-bold text-[#171410]">
                4. Verified Business Contact &amp; Public Address
              </h3>
            </div>

            <div className="flex flex-col gap-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-3.5">
                <div>
                  <label className="block text-xs font-bold text-[#423b32] mb-1">
                    Public Support Phone
                  </label>
                  <input
                    type="text"
                    value={formData.contactDetails.phone}
                    onChange={e => setFormData({
                      ...formData,
                      contactDetails: { ...formData.contactDetails, phone: e.target.value }
                    })}
                    className="w-full px-3 py-2 rounded-lg border border-[#d1cbbf] text-xs sm:text-sm box-border focus:outline-none focus:ring-2 focus:ring-[#941717]/20 focus:border-[#941717]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-[#423b32] mb-1">
                    Public Support Email
                  </label>
                  <input
                    type="email"
                    value={formData.contactDetails.email}
                    onChange={e => setFormData({
                      ...formData,
                      contactDetails: { ...formData.contactDetails, email: e.target.value }
                    })}
                    className="w-full px-3 py-2 rounded-lg border border-[#d1cbbf] text-xs sm:text-sm box-border focus:outline-none focus:ring-2 focus:ring-[#941717]/20 focus:border-[#941717]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#423b32] mb-1">
                  Street Address
                </label>
                <input
                  type="text"
                  value={formData.contactDetails.address.street}
                  onChange={e => setFormData({
                    ...formData,
                    contactDetails: {
                      ...formData.contactDetails,
                      address: { ...formData.contactDetails.address, street: e.target.value }
                    }
                  })}
                  className="w-full px-3 py-2 rounded-lg border border-[#d1cbbf] text-xs sm:text-sm box-border focus:outline-none focus:ring-2 focus:ring-[#941717]/20 focus:border-[#941717]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#423b32] mb-1">
                    City
                  </label>
                  <input
                    type="text"
                    value={formData.contactDetails.address.city}
                    onChange={e => setFormData({
                      ...formData,
                      contactDetails: {
                        ...formData.contactDetails,
                        address: { ...formData.contactDetails.address, city: e.target.value }
                      }
                    })}
                    className="w-full px-3 py-2 rounded-lg border border-[#d1cbbf] text-xs sm:text-sm box-border focus:outline-none focus:ring-2 focus:ring-[#941717]/20 focus:border-[#941717]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-[#423b32] mb-1">
                    State
                  </label>
                  <input
                    type="text"
                    value={formData.contactDetails.address.state}
                    onChange={e => setFormData({
                      ...formData,
                      contactDetails: {
                        ...formData.contactDetails,
                        address: { ...formData.contactDetails.address, state: e.target.value }
                      }
                    })}
                    className="w-full px-3 py-2 rounded-lg border border-[#d1cbbf] text-xs sm:text-sm box-border focus:outline-none focus:ring-2 focus:ring-[#941717]/20 focus:border-[#941717]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-[#423b32] mb-1">
                    Postal Code
                  </label>
                  <input
                    type="text"
                    value={formData.contactDetails.address.postalCode}
                    onChange={e => setFormData({
                      ...formData,
                      contactDetails: {
                        ...formData.contactDetails,
                        address: { ...formData.contactDetails.address, postalCode: e.target.value }
                      }
                    })}
                    className="w-full px-3 py-2 rounded-lg border border-[#d1cbbf] text-xs sm:text-sm box-border focus:outline-none focus:ring-2 focus:ring-[#941717]/20 focus:border-[#941717]"
                  />
                </div>
              </div>
            </div>
          </div>
        </form>

        {/* RIGHT COLUMN: Live Previews — Sticking cleanly below the top Save bar */}
        <div className="xl:col-span-5 flex flex-col gap-5 xl:sticky xl:top-[94px] w-full">

          {/* Preview Selector Header */}
          <div className="bg-white border border-[#ede8e0] rounded-2xl p-4 sm:p-5 shadow-sm">
            <div className="flex justify-between items-center mb-3.5 gap-2 flex-wrap">
              <div className="flex items-center gap-1.5">
                <span className="material-symbols-outlined text-[18px] text-[#941717]">visibility</span>
                <span className="text-xs sm:text-sm font-bold text-[#171410]">Live Search &amp; Social Preview</span>
              </div>
              <div className="flex bg-[#f5f2eb] p-0.5 rounded-lg">
                <button
                  type="button"
                  onClick={() => setActivePreview("google")}
                  className="px-2.5 py-1 rounded-md text-xs font-bold transition-all"
                  style={{
                    background: activePreview === "google" ? "#fff" : "transparent",
                    color: activePreview === "google" ? "#941717" : "#73695b",
                    boxShadow: activePreview === "google" ? "0 1px 3px rgba(0,0,0,0.06)" : "none",
                  }}
                >
                  Google SERP
                </button>
                <button
                  type="button"
                  onClick={() => setActivePreview("social")}
                  className="px-2.5 py-1 rounded-md text-xs font-bold transition-all"
                  style={{
                    background: activePreview === "social" ? "#fff" : "transparent",
                    color: activePreview === "social" ? "#941717" : "#73695b",
                    boxShadow: activePreview === "social" ? "0 1px 3px rgba(0,0,0,0.06)" : "none",
                  }}
                >
                  Open Graph
                </button>
              </div>
            </div>

            {/* Google SERP Card Preview */}
            {activePreview === "google" && (
              <div
                className="bg-white border border-[#dadce0] rounded-xl p-3.5 sm:p-4 break-words overflow-hidden"
                style={{ fontFamily: "Arial, sans-serif" }}
              >
                {/* Search Header Breadcrumb */}
                <div className="flex items-center gap-2 mb-1.5">
                  <div className="w-6 h-6 rounded-full bg-[#941717] text-white text-[12px] font-extrabold flex items-center justify-center flex-shrink-0">
                    T
                  </div>
                  <div className="flex flex-col min-w-0">
                    <span className="text-xs sm:text-sm text-[#202124] leading-tight font-medium truncate">
                      {formData.websiteName || "TeFFe"}
                    </span>
                    <span className="text-[11px] text-[#4d5156] leading-tight truncate">
                      {formData.canonicalUrl || "https://teffes.com"}
                    </span>
                  </div>
                </div>

                {/* Blue Clickable Title */}
                <h4 className="my-1.5 text-[#1a0dab] text-base sm:text-lg leading-snug font-normal cursor-pointer hover:underline break-words">
                  {formData.metaTitle || "Teffes — Fresh Meat, Chicken, Fish & Mutton in Ranchi"}
                </h4>

                {/* Description Snippet */}
                <p className="m-0 text-xs sm:text-[13px] text-[#4d5156] leading-relaxed break-words">
                  {formData.metaDescription || "Order 100% fresh, hygienic, antibiotic-free Chicken, Tender Mutton, River Fish in Ranchi..."}
                </p>
              </div>
            )}

            {/* Social Card Preview */}
            {activePreview === "social" && (
              <div className="bg-[#f9fafb] border border-[#e5e7eb] rounded-xl overflow-hidden w-full">
                <div
                  className="h-32 sm:h-36 flex items-center justify-center p-4"
                  style={{
                    background: "linear-gradient(135deg, #1a1210 0%, #941717 100%)",
                  }}
                >
                  {formData.logoUrl ? (
                    <img
                      src={formData.logoUrl}
                      alt="Brand"
                      className="max-h-14 max-w-[80%] object-contain"
                      onError={(e) => { (e.target as HTMLElement).style.display = "none"; }}
                    />
                  ) : (
                    <span className="text-white text-xl sm:text-2xl font-extrabold">{formData.websiteName}</span>
                  )}
                </div>
                <div className="p-3 sm:p-3.5">
                  <div className="text-[10px] uppercase text-[#6b7280] font-bold tracking-wider">
                    {new URL(formData.canonicalUrl || "https://teffes.com").hostname}
                  </div>
                  <div className="text-xs sm:text-sm font-bold text-[#111827] my-1 line-clamp-2">
                    {formData.metaTitle}
                  </div>
                  <div className="text-[11px] sm:text-xs text-[#4b5563] leading-relaxed line-clamp-2">
                    {formData.metaDescription}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Quick Structured Data JSON-LD Verified Preview */}
          <div className="bg-white border border-[#ede8e0] rounded-2xl p-4 sm:p-5 shadow-sm">
            <div className="flex items-center gap-1.5 mb-2">
              <span className="material-symbols-outlined text-[18px] text-[#059669]">verified</span>
              <span className="text-xs sm:text-sm font-bold text-[#171410]">
                Active JSON-LD Schema Types
              </span>
            </div>
            <p className="m-0 mb-2.5 text-[11px] sm:text-xs text-[#73695b]">
              Generated automatically into server-rendered HTML for search engines:
            </p>
            <div className="flex flex-col gap-1.5">
              <div className="bg-[#faf8f5] p-2 sm:p-2.5 rounded-lg text-xs border border-[#ede8e0] break-all">
                <span className="font-bold text-[#941717]">schema.org/WebSite</span>
                <span className="text-[#73695b] ml-1.5">→ {formData.canonicalUrl}</span>
              </div>
              <div className="bg-[#faf8f5] p-2 sm:p-2.5 rounded-lg text-xs border border-[#ede8e0] break-all">
                <span className="font-bold text-[#941717]">schema.org/Organization</span>
                <span className="text-[#73695b] ml-1.5">→ {formData.websiteName} ({formData.contactDetails.address.city}, {formData.contactDetails.address.state})</span>
              </div>
            </div>
          </div>

        </div>
      </div>
    </div>
  );
}

function PaymentSettingsTab() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [codEnabled, setCodEnabled] = useState(true);
  const [walletEnabled, setWalletEnabled] = useState(true);
  const [onlineEnabled, setOnlineEnabled] = useState(true);
  const [payuMerchantKey, setPayuMerchantKey] = useState("");
  const [payuMerchantSalt, setPayuMerchantSalt] = useState("");
  const [showSalt, setShowSalt] = useState(false);

  useEffect(() => {
    setLoading(true);
    api.get<{ success: boolean; paymentSettings: any }>("/super-admin/payment-settings")
      .then((res) => {
        if (res.data?.success && res.data.paymentSettings) {
          const ps = res.data.paymentSettings;
          setCodEnabled(ps.codEnabled !== false);
          setOnlineEnabled(ps.onlineEnabled !== false);
          setWalletEnabled(ps.walletEnabled !== false);
          setPayuMerchantKey(ps.payuMerchantKey || "");
          setPayuMerchantSalt(ps.payuMerchantSalt || "");
        }
      })
      .catch((err) => {
        console.warn("Failed to load payment settings:", err);
        toast.error("Failed to load payment settings from server.", "Load Error");
      })
      .finally(() => setLoading(false));
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (onlineEnabled && (!payuMerchantKey.trim() || !payuMerchantSalt.trim())) {
      toast.warning("Online Payment is enabled, but PayU Merchant Key or Salt is missing. Online orders will fail until valid live keys are provided.", "PayU Keys Incomplete");
    }

    setSaving(true);
    try {
      const res = await api.put<{ success: boolean; message: string; paymentSettings: any }>(
        "/super-admin/payment-settings",
        {
          codEnabled,
          onlineEnabled,
          walletEnabled,
          payuMerchantKey: payuMerchantKey.trim(),
          payuMerchantSalt: payuMerchantSalt.trim(),
        }
      );

      if (res.data?.success) {
        toast.success(res.data.message || "Payment settings updated successfully!", "Saved");
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || "Failed to update payment settings.", "Save Failed");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div style={{ display: "flex", justifyContent: "center", alignItems: "center", minHeight: "300px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "10px", color: "#73695b", fontSize: "0.9rem" }}>
          <span className="material-symbols-outlined text-[24px] animate-spin">sync</span>
          <span>Loading payment methods configuration...</span>
        </div>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: "860px" }}>
      <form onSubmit={handleSave}>
        {/* Card 1: Payment Method Switches */}
        <div style={{ background: "#fff", border: "1px solid #ede8e0", borderRadius: "16px", padding: "24px", marginBottom: "20px", boxShadow: "0 2px 8px rgba(0,0,0,0.02)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "6px" }}>
            <span className="material-symbols-outlined text-[22px]" style={{ color: "#941717" }}>toggle_on</span>
            <h2 style={{ fontSize: "1.1rem", fontWeight: 800, color: "#171410", margin: 0 }}>Active Store Payment Methods</h2>
          </div>
          <p style={{ color: "#73695b", fontSize: "0.82rem", margin: "0 0 20px 0" }}>
            Enable or disable customer checkout methods across the TeFFe website and mobile apps. Disabled options remain visible to customers in a disabled state.
          </p>

          <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
            {/* 1. Cash on Delivery */}
            <div style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              padding: "16px 18px",
              borderRadius: "14px",
              border: `1.5px solid ${codEnabled ? "#bbf7d0" : "#e5e7eb"}`,
              background: codEnabled ? "#f0fdf4" : "#f9fafb",
              transition: "all 200ms ease",
            }}>
              <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
                <div style={{
                  width: "42px",
                  height: "42px",
                  borderRadius: "12px",
                  background: codEnabled ? "#dcfce7" : "#e5e7eb",
                  color: codEnabled ? "#15803d" : "#9ca3af",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}>
                  <span className="material-symbols-outlined text-[24px]">payments</span>
                </div>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <span style={{ fontWeight: 700, fontSize: "0.95rem", color: "#171410" }}>
                      Cash on Delivery (COD) & Pay at Counter
                    </span>
                    <span style={{
                      fontSize: "0.7rem",
                      fontWeight: 800,
                      padding: "2px 8px",
                      borderRadius: "6px",
                      background: codEnabled ? "#dcfce7" : "#f3f4f6",
                      color: codEnabled ? "#166534" : "#6b7280",
                    }}>
                      {codEnabled ? "ENABLED" : "DISABLED"}
                    </span>
                  </div>
                  <p style={{ margin: "3px 0 0 0", fontSize: "0.78rem", color: "#6b7280" }}>
                    Accept physical cash or doorstep UPI QR payment on delivery and store pickups.
                  </p>
                </div>
              </div>
              <label style={{ position: "relative", display: "inline-block", width: "50px", height: "26px", cursor: "pointer", flexShrink: 0 }}>
                <input
                  type="checkbox"
                  checked={codEnabled}
                  onChange={(e) => setCodEnabled(e.target.checked)}
                  style={{ opacity: 0, width: 0, height: 0 }}
                />
                <span style={{
                  position: "absolute",
                  cursor: "pointer",
                  top: 0, left: 0, right: 0, bottom: 0,
                  backgroundColor: codEnabled ? "#16a34a" : "#d1d5db",
                  transition: "0.3s",
                  borderRadius: "34px",
                }}>
                  <span style={{
                    position: "absolute",
                    content: '""',
                    height: "20px",
                    width: "20px",
                    left: codEnabled ? "26px" : "3px",
                    bottom: "3px",
                    backgroundColor: "white",
                    transition: "0.3s",
                    borderRadius: "50%",
                    boxShadow: "0 1px 3px rgba(0,0,0,0.3)",
                  }} />
                </span>
              </label>
            </div>

            {/* 2. Wallet Payment */}
            <div style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              padding: "16px 18px",
              borderRadius: "14px",
              border: `1.5px solid ${walletEnabled ? "#e9d5ff" : "#e5e7eb"}`,
              background: walletEnabled ? "#faf5ff" : "#f9fafb",
              transition: "all 200ms ease",
            }}>
              <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
                <div style={{
                  width: "42px",
                  height: "42px",
                  borderRadius: "12px",
                  background: walletEnabled ? "#f3e8ff" : "#e5e7eb",
                  color: walletEnabled ? "#7e22ce" : "#9ca3af",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}>
                  <span className="material-symbols-outlined text-[24px]">account_balance_wallet</span>
                </div>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <span style={{ fontWeight: 700, fontSize: "0.95rem", color: "#171410" }}>
                      Teffes Cash (Wallet Checkout)
                    </span>
                    <span style={{
                      fontSize: "0.7rem",
                      fontWeight: 800,
                      padding: "2px 8px",
                      borderRadius: "6px",
                      background: walletEnabled ? "#f3e8ff" : "#f3f4f6",
                      color: walletEnabled ? "#6b21a8" : "#6b7280",
                    }}>
                      {walletEnabled ? "ENABLED" : "DISABLED"}
                    </span>
                  </div>
                  <p style={{ margin: "3px 0 0 0", fontSize: "0.78rem", color: "#6b7280" }}>
                    Allow customers with sufficient Teffes Cash balance to pay with 1-click wallet deduction.
                  </p>
                </div>
              </div>
              <label style={{ position: "relative", display: "inline-block", width: "50px", height: "26px", cursor: "pointer", flexShrink: 0 }}>
                <input
                  type="checkbox"
                  checked={walletEnabled}
                  onChange={(e) => setWalletEnabled(e.target.checked)}
                  style={{ opacity: 0, width: 0, height: 0 }}
                />
                <span style={{
                  position: "absolute",
                  cursor: "pointer",
                  top: 0, left: 0, right: 0, bottom: 0,
                  backgroundColor: walletEnabled ? "#7e22ce" : "#d1d5db",
                  transition: "0.3s",
                  borderRadius: "34px",
                }}>
                  <span style={{
                    position: "absolute",
                    content: '""',
                    height: "20px",
                    width: "20px",
                    left: walletEnabled ? "26px" : "3px",
                    bottom: "3px",
                    backgroundColor: "white",
                    transition: "0.3s",
                    borderRadius: "50%",
                    boxShadow: "0 1px 3px rgba(0,0,0,0.3)",
                  }} />
                </span>
              </label>
            </div>

            {/* 3. Online Payments (PayU) */}
            <div style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              padding: "16px 18px",
              borderRadius: "14px",
              border: `1.5px solid ${onlineEnabled ? "#bfdbfe" : "#e5e7eb"}`,
              background: onlineEnabled ? "#eff6ff" : "#f9fafb",
              transition: "all 200ms ease",
            }}>
              <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
                <div style={{
                  width: "42px",
                  height: "42px",
                  borderRadius: "12px",
                  background: onlineEnabled ? "#dbeafe" : "#e5e7eb",
                  color: onlineEnabled ? "#1d4ed8" : "#9ca3af",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}>
                  <span className="material-symbols-outlined text-[24px]">credit_card</span>
                </div>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <span style={{ fontWeight: 700, fontSize: "0.95rem", color: "#171410" }}>
                      Online Payments (PayU Gateway)
                    </span>
                    <span style={{
                      fontSize: "0.7rem",
                      fontWeight: 800,
                      padding: "2px 8px",
                      borderRadius: "6px",
                      background: onlineEnabled ? "#dbeafe" : "#f3f4f6",
                      color: onlineEnabled ? "#1e40af" : "#6b7280",
                    }}>
                      {onlineEnabled ? "ENABLED" : "DISABLED"}
                    </span>
                  </div>
                  <p style={{ margin: "3px 0 0 0", fontSize: "0.78rem", color: "#6b7280" }}>
                    Accept UPI, Credit/Debit Cards & NetBanking online during checkout.
                  </p>
                </div>
              </div>
              <label style={{ position: "relative", display: "inline-block", width: "50px", height: "26px", cursor: "pointer", flexShrink: 0 }}>
                <input
                  type="checkbox"
                  checked={onlineEnabled}
                  onChange={(e) => setOnlineEnabled(e.target.checked)}
                  style={{ opacity: 0, width: 0, height: 0 }}
                />
                <span style={{
                  position: "absolute",
                  cursor: "pointer",
                  top: 0, left: 0, right: 0, bottom: 0,
                  backgroundColor: onlineEnabled ? "#2563eb" : "#d1d5db",
                  transition: "0.3s",
                  borderRadius: "34px",
                }}>
                  <span style={{
                    position: "absolute",
                    content: '""',
                    height: "20px",
                    width: "20px",
                    left: onlineEnabled ? "26px" : "3px",
                    bottom: "3px",
                    backgroundColor: "white",
                    transition: "0.3s",
                    borderRadius: "50%",
                    boxShadow: "0 1px 3px rgba(0,0,0,0.3)",
                  }} />
                </span>
              </label>
            </div>
          </div>

          {/* Automatic Dependency Warning Notice */}
          {!onlineEnabled && (
            <div style={{
              marginTop: "16px",
              padding: "12px 14px",
              background: "#fffbeb",
              border: "1px solid #fde68a",
              borderRadius: "10px",
              display: "flex",
              alignItems: "flex-start",
              gap: "10px",
              fontSize: "0.8rem",
              color: "#92400e",
            }}>
              <span className="material-symbols-outlined text-[18px]" style={{ color: "#d97706", flexShrink: 0, marginTop: "1px" }}>
                info
              </span>
              <div>
                <strong>Automatic Wallet Recharge Protection:</strong> Because Online Payment is turned OFF, customer Wallet Recharges on both Website and Mobile App are automatically disabled (since wallet recharges use the PayU gateway).
              </div>
            </div>
          )}
        </div>

        {/* Card 2: Live PayU Gateway Credentials */}
        {onlineEnabled && (
          <div style={{ background: "#fff", border: "1px solid #ede8e0", borderRadius: "16px", padding: "24px", marginBottom: "20px", boxShadow: "0 2px 8px rgba(0,0,0,0.02)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "10px", marginBottom: "6px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <span className="material-symbols-outlined text-[22px]" style={{ color: "#2563eb" }}>key</span>
                <h2 style={{ fontSize: "1.1rem", fontWeight: 800, color: "#171410", margin: 0 }}>PayU Production Credentials</h2>
              </div>
              <span style={{
                background: "#ecfdf5",
                color: "#059669",
                border: "1px solid #a7f3d0",
                fontSize: "0.72rem",
                fontWeight: 700,
                padding: "3px 10px",
                borderRadius: "99px",
                display: "inline-flex",
                alignItems: "center",
                gap: "5px",
              }}>
                <span className="material-symbols-outlined text-[14px]">shield_check</span>
                Production Endpoint: https://secure.payu.in
              </span>
            </div>
            <p style={{ color: "#73695b", fontSize: "0.82rem", margin: "0 0 18px 0" }}>
              Configure your live client PayU merchant keys. Once saved, online payments and wallet recharges will immediately use these live credentials without needing developer intervention.
            </p>

            <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: "16px" }}>
              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#374151", marginBottom: "6px" }}>
                  PayU Merchant Key <span style={{ color: "#dc2626" }}>*</span>
                </label>
                <input
                  type="text"
                  value={payuMerchantKey}
                  onChange={(e) => setPayuMerchantKey(e.target.value)}
                  placeholder="e.g. 7rnFly or client production key"
                  style={{
                    width: "100%",
                    padding: "10px 14px",
                    borderRadius: "10px",
                    border: "1px solid #d1d5db",
                    fontSize: "0.875rem",
                    boxSizing: "border-box",
                    outline: "none",
                  }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 700, color: "#374151", marginBottom: "6px" }}>
                  PayU Merchant Salt <span style={{ color: "#dc2626" }}>*</span>
                </label>
                <div style={{ position: "relative" }}>
                  <input
                    type={showSalt ? "text" : "password"}
                    value={payuMerchantSalt}
                    onChange={(e) => setPayuMerchantSalt(e.target.value)}
                    placeholder="Enter production merchant salt"
                    style={{
                      width: "100%",
                      padding: "10px 42px 10px 14px",
                      borderRadius: "10px",
                      border: "1px solid #d1d5db",
                      fontSize: "0.875rem",
                      boxSizing: "border-box",
                      outline: "none",
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowSalt(!showSalt)}
                    style={{
                      position: "absolute",
                      right: "10px",
                      top: "50%",
                      transform: "translateY(-50%)",
                      background: "none",
                      border: "none",
                      color: "#9ca3af",
                      cursor: "pointer",
                      padding: "4px",
                      display: "flex",
                      alignItems: "center",
                    }}
                  >
                    <span className="material-symbols-outlined text-[18px]">
                      {showSalt ? "visibility_off" : "visibility"}
                    </span>
                  </button>
                </div>
              </div>
            </div>

            {(!payuMerchantKey.trim() || !payuMerchantSalt.trim()) && (
              <div style={{
                marginTop: "16px",
                padding: "12px 14px",
                background: "#fef2f2",
                border: "1px solid #fecaca",
                borderRadius: "10px",
                fontSize: "0.78rem",
                color: "#991b1b",
                display: "flex",
                alignItems: "center",
                gap: "8px",
              }}>
                <span className="material-symbols-outlined text-[18px]">warning</span>
                <span>Both Merchant Key and Salt must be entered. When empty, customers clicking PayU or Wallet Recharge will see a clear error that PayU is not configured.</span>
              </div>
            )}
          </div>
        )}

        {/* Submit Button */}
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button
            type="submit"
            disabled={saving}
            style={{
              padding: "12px 28px",
              borderRadius: "12px",
              background: saving ? "#9ca3af" : "#941717",
              color: "#fff",
              fontWeight: 800,
              fontSize: "0.9rem",
              border: "none",
              cursor: saving ? "not-allowed" : "pointer",
              boxShadow: "0 4px 14px rgba(148,23,23,0.3)",
              display: "flex",
              alignItems: "center",
              gap: "8px",
              transition: "all 150ms ease",
            }}
          >
            {saving ? (
              <>
                <span className="material-symbols-outlined text-[18px] animate-spin">sync</span>
                <span>Saving Changes...</span>
              </>
            ) : (
              <>
                <span className="material-symbols-outlined text-[18px]">save</span>
                <span>Save Payment Settings</span>
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
}

// ─── Main Super Admin Page ──────────────────────────────────────────────────────
function SuperAdminPaymentsTab() {
  const [subTab, setSubTab] = useState<"ledger" | "settings">("ledger");

  return (
    <div className="space-y-6">
      {/* Sub-tab navigation bar */}
      <div className="flex items-center gap-2 border-b border-[#ede8e0] pb-3">
        <button
          onClick={() => setSubTab("ledger")}
          style={{
            padding: "8px 16px",
            borderRadius: "10px",
            fontSize: "0.85rem",
            fontWeight: subTab === "ledger" ? 700 : 500,
            background: subTab === "ledger" ? "#941717" : "#fff",
            color: subTab === "ledger" ? "#fff" : "#44403c",
            border: subTab === "ledger" ? "1px solid #941717" : "1px solid #e7e5e4",
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            gap: "6px",
            transition: "all 120ms ease",
          }}
        >
          <span className="material-symbols-outlined text-[18px]">receipt_long</span>
          <span>Transaction Details</span>
        </button>

        <button
          onClick={() => setSubTab("settings")}
          style={{
            padding: "8px 16px",
            borderRadius: "10px",
            fontSize: "0.85rem",
            fontWeight: subTab === "settings" ? 700 : 500,
            background: subTab === "settings" ? "#941717" : "#fff",
            color: subTab === "settings" ? "#fff" : "#44403c",
            border: subTab === "settings" ? "1px solid #941717" : "1px solid #e7e5e4",
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            gap: "6px",
            transition: "all 120ms ease",
          }}
        >
          <span className="material-symbols-outlined text-[18px]">tune</span>
          <span>Gateway Settings & Credentials</span>
        </button>
      </div>

      {subTab === "ledger" ? (
        <PaymentsLedgerTab isSuperAdmin={true} />
      ) : (
        <PaymentSettingsTab />
      )}
    </div>
  );
}

export default function SuperAdminPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [activeTab, setActiveTab] = useState("dashboard");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [showChangePassword, setShowChangePassword] = useState(false);

  // Auto-collapse sidebar earlier (below 1200px) so wide catalog and admin tables have maximum breathing room
  useEffect(() => {
    const checkWidth = () => {
      const width = window.innerWidth;
      const mobile = width < 768;
      setIsMobile(mobile);
      // Collapse sidebar earlier (under 1200px) to provide ample space for wide tables
      if (width < 1200) {
        setSidebarCollapsed(true);
      } else {
        setSidebarCollapsed(false);
      }
    };
    checkWidth();
    window.addEventListener("resize", checkWidth);
    return () => window.removeEventListener("resize", checkWidth);
  }, []);

  useEffect(() => {
    const stored = getStoredUser();
    if (!stored || (stored.role !== "superadmin" && stored.role !== "admin")) {
      router.push("/admin-login");
      return;
    }
    setUser(stored);
  }, [router]);

  const handleLogout = () => {
    clearAuth();
    router.push("/admin-login");
  };

  if (!user) return null;

  const tabComponents: Record<string, React.ReactNode> = {
    dashboard: <DashboardTab setActiveTab={setActiveTab} />,
    stores: <StoresTab />,
    "store-admins": <StoreAdminsTab />,
    products: <ProductsTab />,
    categories: <CategoriesTab />,
    orders: <OrdersTab />,
    "inventory-logs": <SuperAdminInventoryLogsTab />,
    riders: <RidersTab />,
    customers: <CustomersTab />,
    coupons: <CouponsTab />,
    banners: <BannersTab />,
    popups: <PromotionalPopupsTab />,
    seo: <HomepageSeoTab />,
    payments: <SuperAdminPaymentsTab />,
  };

  return (
    <div style={{ display: "flex", minHeight: "100vh", background: "#faf8f5", fontFamily: "Inter, sans-serif" }}>
      {/* ─── Sidebar ─────────────────────────────────────────────── */}
      <aside style={{
        width: sidebarCollapsed ? "68px" : "240px",
        background: "linear-gradient(180deg, #0f172a 0%, #1a1210 100%)",
        color: "#fff",
        display: "flex",
        flexDirection: "column",
        transition: "width 280ms cubic-bezier(0.16,1,0.3,1)",
        flexShrink: 0,
        position: "sticky",
        top: 0,
        height: "100dvh",
        overflow: "hidden",
      }}>
        {/* Logo (Fixed Header) */}
        <div style={{ padding: "16px", borderBottom: "1px solid rgba(255,255,255,0.08)", flexShrink: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <img
              src="/teffes-logo-white.png"
              alt="TeFFe's"
              style={{
                height: sidebarCollapsed ? "32px" : "42px",
                width: "auto",
                objectFit: "contain",
                display: "block",
                transition: "height 280ms ease",
                maxWidth: sidebarCollapsed ? "40px" : "160px",
              }}
            />
          </div>
        </div>

        {/* Nav Items (Scrollable Middle Section) */}
        <nav className="admin-sidebar-nav" style={{ flex: 1, minHeight: 0, overflowY: "auto", overflowX: "hidden", padding: "12px 8px" }}>
          {TABS.map(tab => {
            const isActive = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                title={sidebarCollapsed ? tab.label : ""}
                style={{
                  width: "100%",
                  display: "flex",
                  alignItems: "center",
                  gap: "10px",
                  padding: "10px 10px",
                  borderRadius: "10px",
                  border: "none",
                  background: isActive ? "rgba(148,23,23,0.8)" : "transparent",
                  color: isActive ? "#fff" : "rgba(255,255,255,0.7)",
                  cursor: "pointer",
                  textAlign: "left",
                  marginBottom: "2px",
                  transition: "all 150ms ease",
                  fontSize: "0.875rem",
                  fontWeight: isActive ? 700 : 500,
                  boxShadow: isActive ? "0 4px 12px rgba(148,23,23,0.35)" : "none",
                  justifyContent: sidebarCollapsed ? "center" : "flex-start",
                }}
              >
                <span className="material-symbols-outlined text-[20px] shrink-0">{tab.icon}</span>
                {!sidebarCollapsed && <span>{tab.label}</span>}
              </button>
            );
          })}
        </nav>

        {/* Collapse Toggle + User Info / Sign Out (Fixed Footer) */}
        <div style={{ padding: "12px 8px", borderTop: "1px solid rgba(255,255,255,0.08)", flexShrink: 0 }}>

          {/* User info — only when expanded */}
          {!sidebarCollapsed && (
            <div style={{ padding: "10px", background: "rgba(255,255,255,0.07)", borderRadius: "10px", marginBottom: "8px", textAlign: "center" }}>
              <div style={{ fontSize: "0.82rem", fontWeight: 700, color: "#fff", marginBottom: "2px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{user.name}</div>
              <div style={{ fontSize: "0.72rem", color: "rgba(255,255,255,0.55)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{user.email}</div>
            </div>
          )}

          {/* Change Password button */}
          <button
            onClick={() => setShowChangePassword(true)}
            title="Change Password"
            style={{
              width: "100%",
              background: "rgba(255,255,255,0.09)",
              border: "1px solid rgba(255,255,255,0.12)",
              borderRadius: "8px",
              padding: "9px",
              color: "#fff",
              cursor: "pointer",
              fontSize: sidebarCollapsed ? "1rem" : "0.82rem",
              fontWeight: 700,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: "7px",
              marginBottom: "8px",
              transition: "background 150ms ease",
            }}
          >
            <span className="material-symbols-outlined text-[17px]">lock_reset</span>
            {!sidebarCollapsed && <span>Change Password</span>}
          </button>

          {/* Sign Out button — below user profile card with matching styling */}
          <button
            onClick={handleLogout}
            title="Sign Out"
            style={{
              width: "100%",
              background: "rgba(255,255,255,0.08)",
              border: "1px solid rgba(239,68,68,0.25)",
              borderRadius: "8px",
              padding: "9px",
              color: "#f87171",
              cursor: "pointer",
              fontSize: sidebarCollapsed ? "1rem" : "0.82rem",
              fontWeight: 700,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: "8px",
              marginBottom: "8px",
              transition: "all 150ms ease",
            }}
          >
            <FontAwesomeIcon icon={faPowerOff} style={{ fontSize: "0.88rem", color: "#ef4444" }} />
            {!sidebarCollapsed && <span>Sign Out</span>}
          </button>

          {/* Collapse toggle */}
          <button
            onClick={() => setSidebarCollapsed(v => !v)}
            title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            style={{
              width: "100%",
              background: "rgba(255,255,255,0.07)",
              border: "none",
              borderRadius: "8px",
              padding: "7px",
              color: "rgba(255,255,255,0.7)",
              cursor: "pointer",
              fontSize: "0.78rem",
              fontWeight: 600,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: "6px",
            }}
          >
            {sidebarCollapsed ? "→" : "← Collapse"}
          </button>
        </div>
      </aside>

      {/* ─── Main Content ────────────────────────────────────────────── */}
      <main style={{ flex: 1, padding: isMobile ? "16px 12px" : "28px 24px", minWidth: 0, width: "100%", boxSizing: "border-box" }}>
        {/* Unified Page Header */}
        {(() => {
          const currentTab = TABS.find((t) => t.key === activeTab);
          return (
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "flex-start",
                marginBottom: "22px",
                paddingBottom: "14px",
                borderBottom: "1px solid #ede8e0",
                flexWrap: "wrap",
                gap: "14px",
              }}
            >
              <div>
                <h1
                  style={{
                    fontSize: "1.35rem",
                    fontWeight: 800,
                    color: "#171410",
                    margin: 0,
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    lineHeight: 1.2,
                  }}
                >
                  <span className="material-symbols-outlined text-[22px]" style={{ color: "#941717" }}>
                    {currentTab?.icon}
                  </span>
                  <span>{currentTab?.label}</span>
                </h1>
                {currentTab?.sub && (
                  <p
                    style={{
                      fontSize: "0.825rem",
                      color: "#73695b",
                      margin: "4px 0 0 0",
                    }}
                  >
                    {currentTab.sub}
                  </p>
                )}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
                <div style={{ background: "#fff", border: "1px solid #ede8e0", borderRadius: "10px", padding: "8px 14px", fontSize: "0.8rem", color: "#73695b", display: "flex", alignItems: "center", gap: "6px" }}>
                  <span className="material-symbols-outlined text-[16px]">calendar_today</span>
                  <span>{new Date().toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })}</span>
                </div>
              </div>
            </div>
          );
        })()}

        {/* Tab Content */}
        {tabComponents[activeTab]}
      </main>

      {/* Change Password Modal */}
      <ChangePasswordModal
        isOpen={showChangePassword}
        onClose={() => setShowChangePassword(false)}
        userEmail={user?.email}
        userName={user?.name}
      />
    </div>
  );
}
