"use client";

import React, { useState, useEffect, useCallback } from "react";
import api from "@/lib/api";
import { toast } from "@/lib/toast";
import Pagination from "@/components/common/Pagination";
import ThermalKOTModal from "@/components/store-admin/ThermalKOTModal";

export interface PaymentOrderRecord {
  id: string;
  orderId: string;
  createdAt: string;
  epoch: number;
  istDate: string;
  istFormattedDate: string;
  istFormattedTime: string;
  customerName: string;
  customerPhone: string;
  shippingAddress: string;
  fulfillmentType: string;
  pickupMode: boolean;
  orderStatus: string;
  status: string;
  subtotal: number;
  deliveryFee: number;
  rainSurgeFee: number;
  tip: number;
  tipAmount?: number;
  discount: number;
  discountAmount?: number;
  totalAmount: number;
  paymentMethod: string;
  normalizedMethod: "COD" | "Online" | "Wallet" | string;
  paymentStatus: "Paid" | "Pending Collection" | "Refunded" | "Cancelled" | string;
  payuPaymentId: string;
  storeId: string;
  storeName: string;
  items: Array<{
    name: string;
    quantity: number;
    price: number;
    netWeight?: string;
    cutType?: string;
  }>;
  deliverySlot?: string;
  deliveryOtp?: string;
}

export interface PaymentSummaryKPIs {
  grossRevenue: number;
  codRevenue: number;
  onlineRevenue: number;
  walletRevenue: number;
  pendingAmount: number;
  refundAmount: number;
  totalOrders: number;
  paidCount: number;
  pendingCount: number;
  cancelledCount: number;
}

interface PaymentsLedgerTabProps {
  isSuperAdmin?: boolean;
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

const formatYMD = (year: number, month: number, day: number) => {
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
};

const getPresetDates = (preset: string) => {
  const now = new Date();
  const nowIST = new Date(now.getTime() + IST_OFFSET_MS);
  const yyyy = nowIST.getUTCFullYear();
  const mm = nowIST.getUTCMonth();
  const dd = nowIST.getUTCDate();

  const todayStr = formatYMD(yyyy, mm, dd);

  switch (preset) {
    case "today":
      return { start: todayStr, end: todayStr };
    case "yesterday": {
      const yest = new Date(Date.UTC(yyyy, mm, dd - 1));
      const s = formatYMD(yest.getUTCFullYear(), yest.getUTCMonth(), yest.getUTCDate());
      return { start: s, end: s };
    }
    case "7days": {
      const d7 = new Date(Date.UTC(yyyy, mm, dd - 6));
      return {
        start: formatYMD(d7.getUTCFullYear(), d7.getUTCMonth(), d7.getUTCDate()),
        end: todayStr,
      };
    }
    case "thisMonth": {
      return {
        start: formatYMD(yyyy, mm, 1),
        end: todayStr,
      };
    }
    case "lastMonth": {
      const firstLastMonth = new Date(Date.UTC(yyyy, mm - 1, 1));
      const lastLastMonth = new Date(Date.UTC(yyyy, mm, 0));
      return {
        start: formatYMD(firstLastMonth.getUTCFullYear(), firstLastMonth.getUTCMonth(), firstLastMonth.getUTCDate()),
        end: formatYMD(lastLastMonth.getUTCFullYear(), lastLastMonth.getUTCMonth(), lastLastMonth.getUTCDate()),
      };
    }
    case "all":
    default:
      return { start: "", end: "" };
  }
};

export default function PaymentsLedgerTab({ isSuperAdmin = false }: PaymentsLedgerTabProps) {
  const [orders, setOrders] = useState<PaymentOrderRecord[]>([]);
  const [totalOrders, setTotalOrders] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const [loading, setLoading] = useState(true);
  const [isExporting, setIsExporting] = useState(false);

  // Summary KPIs
  const [kpis, setKpis] = useState<PaymentSummaryKPIs>({
    grossRevenue: 0,
    codRevenue: 0,
    onlineRevenue: 0,
    walletRevenue: 0,
    pendingAmount: 0,
    refundAmount: 0,
    totalOrders: 0,
    paidCount: 0,
    pendingCount: 0,
    cancelledCount: 0,
  });

  // Filters
  const [datePreset, setDatePreset] = useState("all");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("all");
  const [paymentStatus, setPaymentStatus] = useState("all");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [selectedStore, setSelectedStore] = useState("all");

  // Receipt Modal Order
  const [selectedReceiptOrder, setSelectedReceiptOrder] = useState<any | null>(null);

  // Debounce search
  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 350);
    return () => clearTimeout(handler);
  }, [search]);

  // Handle preset change
  const handlePresetSelect = (preset: string) => {
    setDatePreset(preset);
    if (preset !== "custom") {
      const { start, end } = getPresetDates(preset);
      setStartDate(start);
      setEndDate(end);
    }
    setPage(1);
  };

  // Reset page when any filter changes
  useEffect(() => {
    setPage(1);
  }, [startDate, endDate, paymentMethod, paymentStatus, selectedStore, limit]);

  // Fetch payments
  const fetchPayments = useCallback(async () => {
    setLoading(true);
    try {
      const endpoint = isSuperAdmin ? "/super-admin/payments" : "/store-admin/payments";
      const params: Record<string, string | number> = {
        page,
        limit,
      };

      if (startDate) params.startDate = startDate;
      if (endDate) params.endDate = endDate;
      if (paymentMethod && paymentMethod !== "all") params.paymentMethod = paymentMethod;
      if (paymentStatus && paymentStatus !== "all") params.paymentStatus = paymentStatus;
      if (debouncedSearch.trim()) params.search = debouncedSearch.trim();
      if (isSuperAdmin && selectedStore && selectedStore !== "all") params.storeId = selectedStore;

      const res = await api.get<{
        success: boolean;
        orders: PaymentOrderRecord[];
        pagination: {
          page: number;
          limit: number;
          totalOrders: number;
          totalPages: number;
        };
        summaryKpis: PaymentSummaryKPIs;
      }>(endpoint, { params });

      if (res.data.success) {
        setOrders(res.data.orders || []);
        setTotalOrders(res.data.pagination?.totalOrders || 0);
        setTotalPages(res.data.pagination?.totalPages || 1);
        if (res.data.summaryKpis) {
          setKpis(res.data.summaryKpis);
        }
      }
    } catch (err: any) {
      console.error("Error loading payments:", err);
      toast.error(err.response?.data?.message || "Failed to load payment records", "Payment Ledger");
    } finally {
      setLoading(false);
    }
  }, [isSuperAdmin, page, limit, startDate, endDate, paymentMethod, paymentStatus, debouncedSearch, selectedStore]);

  useEffect(() => {
    fetchPayments();
  }, [fetchPayments]);

  // Export CSV
  const handleExportCsv = async () => {
    setIsExporting(true);
    try {
      const endpoint = isSuperAdmin ? "/super-admin/payments/export" : "/store-admin/payments/export";
      const params: Record<string, string> = {};

      if (startDate) params.startDate = startDate;
      if (endDate) params.endDate = endDate;
      if (paymentMethod && paymentMethod !== "all") params.paymentMethod = paymentMethod;
      if (paymentStatus && paymentStatus !== "all") params.paymentStatus = paymentStatus;
      if (debouncedSearch.trim()) params.search = debouncedSearch.trim();
      if (isSuperAdmin && selectedStore && selectedStore !== "all") params.storeId = selectedStore;

      const res = await api.get(endpoint, {
        params,
        responseType: "blob",
      });

      const blob = new Blob([res.data], { type: "text/csv;charset=utf-8;" });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      const datePart = startDate && endDate ? `${startDate}_to_${endDate}` : "all_records";
      const filename = `teffes_CA_earnings_${datePart}.csv`;
      link.setAttribute("download", filename);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      toast.success("Payments ledger CSV exported successfully for CA", "CA Export Complete");
    } catch (err: any) {
      console.error("Export error:", err);
      toast.error("Failed to generate CA export", "Export Error");
    } finally {
      setIsExporting(false);
    }
  };

  const resetAllFilters = () => {
    setDatePreset("all");
    setStartDate("");
    setEndDate("");
    setPaymentMethod("all");
    setPaymentStatus("all");
    setSearch("");
    setSelectedStore("all");
    setPage(1);
  };

  const openReceiptModal = (order: PaymentOrderRecord) => {
    setSelectedReceiptOrder({
      ...order,
      amount: order.totalAmount,
      totalAmount: order.totalAmount,
      tipAmount: order.tipAmount ?? order.tip,
      tip: order.tip,
      discountAmount: order.discountAmount ?? order.discount,
      discount: order.discount,
      rainSurgeFee: order.rainSurgeFee,
      deliveryFee: order.deliveryFee,
      customer: {
        name: order.customerName,
        phone: order.customerPhone,
        address: order.shippingAddress,
      },
    });
  };

  return (
    <div className="space-y-6">
      {/* ─── Top Header & CA Export ────────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 bg-white p-4 sm:p-5 rounded-2xl border border-[#ede8e0] shadow-xs">
        <div>
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-[#941717] text-[26px]">account_balance</span>
            <h2 className="text-xl font-bold text-[#1c1917]">Payment Management & CA Ledger</h2>
          </div>
          <p className="text-xs sm:text-sm text-[#78716c] mt-0.5">
            Real-time financial reconciliation, payment mode breakdowns, and tax audit exports
          </p>
        </div>

        <button
          onClick={handleExportCsv}
          disabled={isExporting || totalOrders === 0}
          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl font-bold text-xs sm:text-sm transition-all shadow-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          style={{
            background: "linear-gradient(135deg, #166534 0%, #15803d 100%)",
            color: "#ffffff",
            border: "1px solid #14532d",
          }}
          title="Download formatted CSV spreadsheet for Chartered Accountant (CA)"
        >
          <span className="material-symbols-outlined text-[18px]">
            {isExporting ? "hourglass_top" : "file_download"}
          </span>
          <span>{isExporting ? "Generating CSV..." : "Export for CA (.CSV)"}</span>
        </button>
      </div>

      {/* ─── Summary KPI Cards ──────────────────────────────────────────────── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
        {/* Gross Revenue */}
        <div className="bg-white p-3 sm:p-4 rounded-2xl border border-[#ede8e0] shadow-xs overflow-hidden flex flex-col justify-between">
          <div className="flex items-center justify-between gap-1 min-w-0">
            <span className="text-[10px] sm:text-xs font-semibold text-[#78716c] uppercase tracking-wider truncate">
              Gross Revenue
            </span>
            <div className="w-6 h-6 sm:w-8 sm:h-8 rounded-lg bg-[#fef2f2] flex items-center justify-center text-[#941717] shrink-0">
              <span className="material-symbols-outlined text-[15px] sm:text-[20px]">currency_rupee</span>
            </div>
          </div>
          <div className="mt-1 sm:mt-2 flex items-baseline min-w-0 overflow-hidden">
            <span
              className="font-black text-[#1c1917] tracking-tight truncate leading-tight select-all"
              style={{
                fontSize: `clamp(0.85rem, 3.2vw, 1.45rem)`,
              }}
              title={`₹${kpis.grossRevenue.toLocaleString("en-IN")}`}
            >
              ₹{kpis.grossRevenue.toLocaleString("en-IN")}
            </span>
          </div>
          <div className="mt-1 text-[10px] sm:text-[11px] text-[#15803d] font-semibold flex items-center gap-1 truncate">
            <span className="material-symbols-outlined text-[12px] sm:text-[13px] shrink-0">check_circle</span>
            <span className="truncate">{kpis.paidCount} Paid Orders</span>
          </div>
        </div>

        {/* COD Cash Collected */}
        <div className="bg-white p-3 sm:p-4 rounded-2xl border border-[#ede8e0] shadow-xs overflow-hidden flex flex-col justify-between">
          <div className="flex items-center justify-between gap-1 min-w-0">
            <span className="text-[10px] sm:text-xs font-semibold text-[#78716c] uppercase tracking-wider truncate">
              COD (Cash)
            </span>
            <div className="w-6 h-6 sm:w-8 sm:h-8 rounded-lg bg-[#eff6ff] flex items-center justify-center text-[#1d4ed8] shrink-0">
              <span className="material-symbols-outlined text-[15px] sm:text-[20px]">payments</span>
            </div>
          </div>
          <div className="mt-1 sm:mt-2 flex items-baseline min-w-0 overflow-hidden">
            <span
              className="font-black text-[#1c1917] tracking-tight truncate leading-tight select-all"
              style={{
                fontSize: `clamp(0.85rem, 3.2vw, 1.45rem)`,
              }}
              title={`₹${kpis.codRevenue.toLocaleString("en-IN")}`}
            >
              ₹{kpis.codRevenue.toLocaleString("en-IN")}
            </span>
          </div>
          <div className="mt-1 text-[10px] sm:text-[11px] text-[#64748b] font-medium truncate" title="Delivered & verified cash">
            Delivered & verified cash
          </div>
        </div>

        {/* Online & Wallet Revenue */}
        <div className="bg-white p-3 sm:p-4 rounded-2xl border border-[#ede8e0] shadow-xs overflow-hidden flex flex-col justify-between">
          <div className="flex items-center justify-between gap-1 min-w-0">
            <span className="text-[10px] sm:text-xs font-semibold text-[#78716c] uppercase tracking-wider truncate">
              Online & Wallet
            </span>
            <div className="w-6 h-6 sm:w-8 sm:h-8 rounded-lg bg-[#f0fdf4] flex items-center justify-center text-[#16a34a] shrink-0">
              <span className="material-symbols-outlined text-[15px] sm:text-[20px]">credit_card</span>
            </div>
          </div>
          <div className="mt-1 sm:mt-2 flex items-baseline min-w-0 overflow-hidden">
            <span
              className="font-black text-[#1c1917] tracking-tight truncate leading-tight select-all"
              style={{
                fontSize: `clamp(0.85rem, 3.2vw, 1.45rem)`,
              }}
              title={`₹${(kpis.onlineRevenue + kpis.walletRevenue).toLocaleString("en-IN")}`}
            >
              ₹{(kpis.onlineRevenue + kpis.walletRevenue).toLocaleString("en-IN")}
            </span>
          </div>
          <div
            className="mt-1 text-[10px] sm:text-[11px] text-[#64748b] font-medium truncate"
            title={`PayU: ₹${kpis.onlineRevenue.toLocaleString("en-IN")} | Wallet: ₹${kpis.walletRevenue.toLocaleString("en-IN")}`}
          >
            PayU: ₹{kpis.onlineRevenue.toLocaleString("en-IN")} · Wallet: ₹{kpis.walletRevenue.toLocaleString("en-IN")}
          </div>
        </div>

        {/* Pending Collection */}
        <div className="bg-white p-3 sm:p-4 rounded-2xl border border-[#ede8e0] shadow-xs overflow-hidden flex flex-col justify-between">
          <div className="flex items-center justify-between gap-1 min-w-0">
            <span className="text-[10px] sm:text-xs font-semibold text-[#78716c] uppercase tracking-wider truncate">
              Pending Collection
            </span>
            <div className="w-6 h-6 sm:w-8 sm:h-8 rounded-lg bg-[#fffbeb] flex items-center justify-center text-[#d97706] shrink-0">
              <span className="material-symbols-outlined text-[15px] sm:text-[20px]">pending_actions</span>
            </div>
          </div>
          <div className="mt-1 sm:mt-2 flex items-baseline min-w-0 overflow-hidden">
            <span
              className="font-black text-[#d97706] tracking-tight truncate leading-tight select-all"
              style={{
                fontSize: `clamp(0.95rem, 3.6vw, 1.45rem)`,
              }}
              title={`₹${kpis.pendingAmount.toLocaleString("en-IN")}`}
            >
              ₹{kpis.pendingAmount.toLocaleString("en-IN")}
            </span>
          </div>
          <div className="mt-1 text-[10px] sm:text-[11px] text-[#b45309] font-semibold flex items-center gap-1 truncate">
            <span className="material-symbols-outlined text-[12px] sm:text-[13px] shrink-0">schedule</span>
            <span className="truncate">{kpis.pendingCount} orders in delivery</span>
          </div>
        </div>
      </div>

      {/* ─── Filter Controls Bar ────────────────────────────────────────────── */}
      <div className="bg-white p-4 sm:p-5 rounded-2xl border border-[#ede8e0] shadow-xs space-y-4">
        {/* Date Presets Row */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-[#57534e] uppercase tracking-wider">Period Filter</span>
            {(datePreset !== "all" || startDate || endDate || paymentMethod !== "all" || paymentStatus !== "all" || search) && (
              <button
                onClick={resetAllFilters}
                className="text-xs font-semibold text-[#941717] hover:underline flex items-center gap-1 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[14px]">refresh</span>
                <span>Reset Filters</span>
              </button>
            )}
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
            {[
              { id: "all", label: "All Time" },
              { id: "today", label: "Today" },
              { id: "yesterday", label: "Yesterday" },
              { id: "7days", label: "Last 7 Days" },
              { id: "thisMonth", label: "This Month" },
              { id: "lastMonth", label: "Last Month" },
              { id: "custom", label: "Custom Range" },
            ].map((p) => {
              const isSelected = datePreset === p.id;
              return (
                <button
                  key={p.id}
                  onClick={() => handlePresetSelect(p.id)}
                  style={{
                    padding: "6px 12px",
                    borderRadius: "8px",
                    fontSize: "0.8rem",
                    fontWeight: isSelected ? 700 : 500,
                    border: isSelected ? "1.5px solid #941717" : "1px solid #e7e5e4",
                    background: isSelected ? "#fef2f2" : "#ffffff",
                    color: isSelected ? "#941717" : "#44403c",
                    cursor: "pointer",
                    transition: "all 120ms ease",
                  }}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Custom Date Pickers (if Custom or specific dates) */}
        {datePreset === "custom" && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-[#faf8f5] rounded-xl border border-[#ede8e0]">
            <div>
              <label className="block text-[11px] font-bold text-[#78716c] uppercase mb-1">From Date (IST)</label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full text-xs sm:text-sm px-3 py-2 bg-white border border-[#e7e5e4] rounded-lg outline-none focus:border-[#941717]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#78716c] uppercase mb-1">To Date (IST)</label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full text-xs sm:text-sm px-3 py-2 bg-white border border-[#e7e5e4] rounded-lg outline-none focus:border-[#941717]"
              />
            </div>
          </div>
        )}

        {/* Method, Status, Store, and Search Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-[#ede8e0]">
          {/* Payment Method */}
          <div>
            <label className="block text-[11px] font-bold text-[#78716c] uppercase mb-1">Payment Method</label>
            <select
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value)}
              className="w-full text-xs sm:text-sm px-3 py-2 bg-white border border-[#e7e5e4] rounded-lg outline-none focus:border-[#941717] font-medium text-[#1c1917]"
            >
              <option value="all">All Payment Methods</option>
              <option value="cod">Cash on Delivery (COD)</option>
              <option value="online">Online (PayU / UPI / Cards)</option>
              <option value="wallet">TeFFe's Wallet</option>
            </select>
          </div>

          {/* Payment Status */}
          <div>
            <label className="block text-[11px] font-bold text-[#78716c] uppercase mb-1">Payment Status</label>
            <select
              value={paymentStatus}
              onChange={(e) => setPaymentStatus(e.target.value)}
              className="w-full text-xs sm:text-sm px-3 py-2 bg-white border border-[#e7e5e4] rounded-lg outline-none focus:border-[#941717] font-medium text-[#1c1917]"
            >
              <option value="all">All Payment Statuses</option>
              <option value="paid">Paid</option>
              <option value="pending">Pending Collection</option>
              <option value="refunded">Refunded</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>

          {/* Store Selector (Super Admin Only) */}
          {isSuperAdmin && (
            <div>
              <label className="block text-[11px] font-bold text-[#78716c] uppercase mb-1">Store Branch</label>
              <select
                value={selectedStore}
                onChange={(e) => setSelectedStore(e.target.value)}
                className="w-full text-xs sm:text-sm px-3 py-2 bg-white border border-[#e7e5e4] rounded-lg outline-none focus:border-[#941717] font-medium text-[#1c1917]"
              >
                <option value="all">All Store Branches</option>
                <option value="S001">Kishore Ganj Hub (S001)</option>
              </select>
            </div>
          )}

          {/* Search Box */}
          <div className={isSuperAdmin ? "" : "sm:col-span-2"}>
            <label className="block text-[11px] font-bold text-[#78716c] uppercase mb-1">Search Orders</label>
            <div className="relative">
              <span className="material-symbols-outlined absolute left-2.5 top-2.5 text-[#a8a29e] text-[18px]">
                search
              </span>
              <input
                type="text"
                placeholder="Search by Order ID, Name, Phone..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full text-xs sm:text-sm pl-8 pr-3 py-2 bg-white border border-[#e7e5e4] rounded-lg outline-none focus:border-[#941717]"
              />
              {search && (
                <button
                  onClick={() => setSearch("")}
                  className="absolute right-2.5 top-2.5 text-[#a8a29e] hover:text-[#1c1917]"
                >
                  <span className="material-symbols-outlined text-[16px]">close</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ─── Orders Table / Mobile Card Layout ──────────────────────────────── */}
      <div className="bg-white rounded-2xl border border-[#ede8e0] shadow-xs overflow-hidden">
        {/* Table Header Bar with Limit Selector */}
        <div className="p-4 border-b border-[#ede8e0] flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <span className="text-sm font-bold text-[#1c1917]">Payment Transactions</span>
            <span className="text-xs bg-[#f5f5f4] text-[#57534e] px-2.5 py-0.5 rounded-full font-semibold">
              {totalOrders} {totalOrders === 1 ? "record" : "records"}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs text-[#78716c]">Rows per page:</span>
            <select
              value={limit}
              onChange={(e) => setLimit(Number(e.target.value))}
              className="text-xs px-2 py-1 bg-[#faf8f5] border border-[#e7e5e4] rounded-md font-semibold text-[#1c1917] outline-none"
            >
              <option value={25}>25</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
            </select>
          </div>
        </div>

        {/* Loading State */}
        {loading ? (
          <div className="p-12 text-center text-[#78716c]">
            <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-[#941717] mb-3"></div>
            <p className="text-sm font-medium">Loading payments ledger...</p>
          </div>
        ) : orders.length === 0 ? (
          <div className="p-12 text-center">
            <div className="w-14 h-14 mx-auto rounded-full bg-[#fef2f2] flex items-center justify-center text-[#941717] mb-3">
              <span className="material-symbols-outlined text-[28px]">receipt_long</span>
            </div>
            <h3 className="text-base font-bold text-[#1c1917]">No payment records found</h3>
            <p className="text-xs sm:text-sm text-[#78716c] mt-1 max-w-sm mx-auto">
              There are no orders matching your current date or filter selection. Try adjusting the period or resetting filters.
            </p>
            <button
              onClick={resetAllFilters}
              className="mt-4 px-4 py-2 bg-[#941717] text-white text-xs font-bold rounded-lg cursor-pointer hover:bg-[#7a1212] transition-colors"
            >
              Reset Filters
            </button>
          </div>
        ) : (
          <>
            {/* 1. Desktop & Tablet Table (Hidden on Mobile) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#faf8f5] text-[#57534e] border-b border-[#ede8e0] font-bold uppercase tracking-wider text-[11px]">
                    <th className="py-3 px-4">Order & Time</th>
                    <th className="py-3 px-4">Customer</th>
                    <th className="py-3 px-4">Bill Breakdown</th>
                    <th className="py-3 px-4 text-right">Net Amount</th>
                    <th className="py-3 px-4 text-center">Payment Method</th>
                    <th className="py-3 px-4 text-center">Payment Status</th>
                    <th className="py-3 px-4 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ede8e0]">
                  {orders.map((o) => {
                    const isPaid = o.paymentStatus === "Paid";
                    const isPending = o.paymentStatus === "Pending Collection";
                    const isRefunded = o.paymentStatus === "Refunded";

                    return (
                      <tr key={o.id} className="hover:bg-[#fafaf9] transition-colors">
                        {/* Order & Time */}
                        <td className="py-3 px-4 align-top">
                          <div className="font-bold text-[#1c1917] flex items-center gap-1.5">
                            <span>#{o.orderId}</span>
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                                o.pickupMode
                                  ? "bg-[#eff6ff] text-[#1d4ed8]"
                                  : "bg-[#fef2f2] text-[#941717]"
                              }`}
                            >
                              {o.pickupMode ? "Pickup" : "Delivery"}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#78716c] mt-0.5 flex items-center gap-1">
                            <span className="material-symbols-outlined text-[13px]">schedule</span>
                            <span>{o.istFormattedDate}, {o.istFormattedTime}</span>
                          </div>
                          {isSuperAdmin && (
                            <div className="text-[10px] text-[#a8a29e] mt-0.5 font-medium">
                              Hub: {o.storeName}
                            </div>
                          )}
                        </td>

                        {/* Customer */}
                        <td className="py-3 px-4 align-top">
                          <div className="font-bold text-[#1c1917]">{o.customerName}</div>
                          <div className="text-[11px] text-[#57534e] mt-0.5 font-mono">{o.customerPhone}</div>
                          <div className="text-[10px] text-[#78716c] line-clamp-1 mt-0.5 max-w-[180px]" title={o.shippingAddress}>
                            {o.shippingAddress}
                          </div>
                        </td>

                        {/* Bill Breakdown */}
                        <td className="py-3 px-4 align-top">
                          <div className="text-[11px] text-[#44403c]">
                            Items Subtotal: <span className="font-semibold text-[#1c1917]">₹{o.subtotal}</span>
                          </div>
                          <div className="text-[10px] text-[#78716c] mt-0.5 flex items-center gap-2 flex-wrap">
                            <span>Delivery: {o.deliveryFee > 0 ? `₹${o.deliveryFee}` : "Free"}</span>
                            {(o.tip > 0 || (o.tipAmount && o.tipAmount > 0)) && (
                              <span className="text-[#1d4ed8] font-semibold">Tip: +₹{o.tip || o.tipAmount}</span>
                            )}
                            {o.rainSurgeFee > 0 && (
                              <span className="text-[#d97706] font-semibold">Rain: +₹{o.rainSurgeFee}</span>
                            )}
                            {o.discount > 0 && (
                              <span className="text-[#15803d] font-semibold">Discount: -₹{o.discount}</span>
                            )}
                          </div>
                        </td>

                        {/* Net Amount */}
                        <td className="py-3 px-4 align-top text-right">
                          <div className="text-sm font-black text-[#941717]">
                            ₹{o.totalAmount}
                          </div>
                          <div className="text-[10px] text-[#78716c] mt-0.5">
                            {o.items?.length || 0} {o.items?.length === 1 ? "cut" : "cuts"}
                          </div>
                        </td>

                        {/* Payment Method */}
                        <td className="py-3 px-4 align-top text-center">
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                              o.normalizedMethod === "COD"
                                ? "bg-[#eff6ff] text-[#1d4ed8] border-[#bfdbfe]"
                                : o.normalizedMethod === "Wallet"
                                ? "bg-[#fdf4ff] text-[#a21caf] border-[#f0abfc]"
                                : "bg-[#f0fdf4] text-[#15803d] border-[#bbf7d0]"
                            }`}
                          >
                            <span className="material-symbols-outlined text-[13px]">
                              {o.normalizedMethod === "COD"
                                ? "payments"
                                : o.normalizedMethod === "Wallet"
                                ? "account_balance_wallet"
                                : "credit_card"}
                            </span>
                            <span>{o.normalizedMethod === "Online" ? "Online (PayU)" : o.normalizedMethod}</span>
                          </span>
                        </td>

                        {/* Payment Status */}
                        <td className="py-3 px-4 align-top text-center">
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                              isPaid
                                ? "bg-[#dcfce7] text-[#15803d] border-[#bbf7d0]"
                                : isPending
                                ? "bg-[#fef3c7] text-[#b45309] border-[#fde68a]"
                                : isRefunded
                                ? "bg-[#f3e8ff] text-[#7e22ce] border-[#e9d5ff]"
                                : "bg-[#f3f4f6] text-[#4b5563] border-[#e5e7eb]"
                            }`}
                          >
                            <span className="material-symbols-outlined text-[13px]">
                              {isPaid
                                ? "check_circle"
                                : isPending
                                ? "hourglass_empty"
                                : isRefunded
                                ? "assignment_return"
                                : "cancel"}
                            </span>
                            <span>{o.paymentStatus}</span>
                          </span>
                        </td>

                        {/* Action: View Receipt */}
                        <td className="py-3 px-4 align-top text-center">
                          <button
                            onClick={() => openReceiptModal(o)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer bg-white border border-[#e7e5e4] text-[#44403c] hover:bg-[#941717] hover:text-white hover:border-[#941717] shadow-2xs"
                            title="View Thermal KOT & Customer Invoice"
                          >
                            <span className="material-symbols-outlined text-[15px]">receipt</span>
                            <span>View Bill</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* 2. Mobile Responsive Card Layout (Shown on Mobile screens) */}
            <div className="md:hidden divide-y divide-[#ede8e0]">
              {orders.map((o) => {
                const isPaid = o.paymentStatus === "Paid";
                const isPending = o.paymentStatus === "Pending Collection";
                const isRefunded = o.paymentStatus === "Refunded";

                return (
                  <div key={o.id} className="p-4 space-y-3 bg-white">
                    {/* Top Row: Order ID, Type badge, Net Amount */}
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="font-black text-sm text-[#1c1917]">#{o.orderId}</span>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                            o.pickupMode ? "bg-[#eff6ff] text-[#1d4ed8]" : "bg-[#fef2f2] text-[#941717]"
                          }`}
                        >
                          {o.pickupMode ? "Pickup" : "Delivery"}
                        </span>
                      </div>
                      <span className="text-base font-black text-[#941717]">₹{o.totalAmount}</span>
                    </div>

                    {/* Date & Time */}
                    <div className="text-xs text-[#78716c] flex items-center gap-1">
                      <span className="material-symbols-outlined text-[14px]">schedule</span>
                      <span>{o.istFormattedDate}, {o.istFormattedTime}</span>
                    </div>

                    {/* Customer */}
                    <div className="text-xs bg-[#faf8f5] p-2.5 rounded-xl border border-[#ede8e0]">
                      <div className="font-bold text-[#1c1917]">{o.customerName}</div>
                      <div className="font-mono text-[#57534e] mt-0.5">{o.customerPhone}</div>
                      <div className="text-[11px] text-[#78716c] mt-0.5 line-clamp-1">{o.shippingAddress}</div>
                    </div>

                    {/* Bill Breakdown on Mobile */}
                    <div className="text-xs bg-[#fafaf9] p-2 rounded-lg border border-[#ede8e0] flex items-center justify-between flex-wrap gap-1 text-[#78716c]">
                      <span>Items: <strong className="text-[#1c1917]">₹{o.subtotal}</strong></span>
                      <span>Delivery: <strong className="text-[#1c1917]">{o.deliveryFee > 0 ? `₹${o.deliveryFee}` : "Free"}</strong></span>
                      {(o.tip > 0 || (o.tipAmount && o.tipAmount > 0)) && (
                        <span className="text-[#1d4ed8] font-bold">Tip: +₹{o.tip || o.tipAmount}</span>
                      )}
                      {o.rainSurgeFee > 0 && (
                        <span className="text-[#d97706] font-bold">Rain: +₹{o.rainSurgeFee}</span>
                      )}
                      {o.discount > 0 && (
                        <span className="text-[#15803d] font-bold">Disc: -₹{o.discount}</span>
                      )}
                    </div>

                    {/* Method & Status Badges */}
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                          o.normalizedMethod === "COD"
                            ? "bg-[#eff6ff] text-[#1d4ed8] border-[#bfdbfe]"
                            : o.normalizedMethod === "Wallet"
                            ? "bg-[#fdf4ff] text-[#a21caf] border-[#f0abfc]"
                            : "bg-[#f0fdf4] text-[#15803d] border-[#bbf7d0]"
                        }`}
                      >
                        <span className="material-symbols-outlined text-[13px]">
                          {o.normalizedMethod === "COD"
                            ? "payments"
                            : o.normalizedMethod === "Wallet"
                            ? "account_balance_wallet"
                            : "credit_card"}
                        </span>
                        <span>{o.normalizedMethod === "Online" ? "Online (PayU)" : o.normalizedMethod}</span>
                      </span>

                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                          isPaid
                            ? "bg-[#dcfce7] text-[#15803d] border-[#bbf7d0]"
                            : isPending
                            ? "bg-[#fef3c7] text-[#b45309] border-[#fde68a]"
                            : isRefunded
                            ? "bg-[#f3e8ff] text-[#7e22ce] border-[#e9d5ff]"
                            : "bg-[#f3f4f6] text-[#4b5563] border-[#e5e7eb]"
                        }`}
                      >
                        <span className="material-symbols-outlined text-[13px]">
                          {isPaid
                            ? "check_circle"
                            : isPending
                            ? "hourglass_empty"
                            : isRefunded
                            ? "assignment_return"
                            : "cancel"}
                        </span>
                        <span>{o.paymentStatus}</span>
                      </span>
                    </div>

                    {/* View Bill Button */}
                    <button
                      onClick={() => openReceiptModal(o)}
                      className="w-full flex items-center justify-center gap-2 py-2 rounded-xl text-xs font-bold border border-[#e7e5e4] text-[#44403c] bg-[#faf8f5] active:bg-[#941717] active:text-white transition-colors cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[16px]">receipt</span>
                      <span>View Receipt / Bill</span>
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Pagination Controls */}
            <div className="p-4 border-t border-[#ede8e0]">
              <Pagination
                currentPage={page}
                totalItems={totalOrders}
                pageSize={limit}
                onPageChange={(p) => setPage(p)}
                itemLabel="orders"
              />
            </div>
          </>
        )}
      </div>

      {/* ─── Receipt Modal (Thermal KOT / Customer Invoice) ─────────────────── */}
      {selectedReceiptOrder && (
        <ThermalKOTModal
          order={selectedReceiptOrder}
          onClose={() => setSelectedReceiptOrder(null)}
        />
      )}
    </div>
  );
}
