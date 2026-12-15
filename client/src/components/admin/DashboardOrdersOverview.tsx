"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import api from "@/lib/api";
import { getSocket } from "@/lib/socket";
import { formatOrderDeliverySlotDisplay } from "@/lib/deliverySlotDisplay";
import DateFilterDropdown from "@/components/store-admin/DateFilterDropdown";
import Pagination from "@/components/common/Pagination";
import AdminTrackRiderModal, { TrackRiderTarget } from "@/components/store-admin/AdminTrackRiderModal";
import {
  AdminKPICard,
  AdminSectionTitle,
  AdminStatusBadge,
  OrderPriceBreakdownPills,
  formatOrderDateTime,
  getOrderDisplayItems,
} from "@/components/admin/OrderCardHelpers";

interface DashboardCacheEntry {
  range: string;
  page: number;
  kpis: any[];
  latestOrders: any[];
  totalItems: number;
}

const dashboardCacheByEndpoint: Record<string, DashboardCacheEntry> = {};

interface DashboardOrdersOverviewProps {
  endpoint: string;
  placeholderKpis: any[];
  labelToTab: Record<string, string>;
  onNavigateTab: (tab: string) => void;
  gridColsClass?: string;
  showStoreBadge?: boolean;
  ordersTabKey?: string;
  pageSize?: number;
  ordersSubtext?: string;
}

/**
 * Shared DRY Dashboard overview used by both Store Admin (5 KPIs, store-scoped)
 * and Super Admin (6 KPIs including Active stores, platform-wide orders).
 */
export default function DashboardOrdersOverview({
  endpoint,
  placeholderKpis,
  labelToTab,
  onNavigateTab,
  gridColsClass = "grid-cols-2 sm:grid-cols-3 xl:grid-cols-5",
  showStoreBadge = false,
  ordersTabKey = "orders",
  pageSize = 50,
  ordersSubtext = "Live queue from Cloud Firestore",
}: DashboardOrdersOverviewProps) {
  const cached = dashboardCacheByEndpoint[endpoint];

  const [timeRange, setTimeRange] = useState("all");
  const [customStartDate, setCustomStartDate] = useState("");
  const [customEndDate, setCustomEndDate] = useState("");
  const [dashboardPage, setDashboardPage] = useState(1);
  const [totalOrdersCount, setTotalOrdersCount] = useState(
    cached?.range === "all" ? cached.totalItems || 0 : 0
  );
  const [kpis, setKpis] = useState<any[]>(cached?.range === "all" ? cached.kpis : []);
  const [latestOrders, setLatestOrders] = useState<any[]>(
    cached?.range === "all" ? cached.latestOrders : []
  );
  const [loading, setLoading] = useState(!cached || cached.range !== "all");
  const [trackTarget, setTrackTarget] = useState<TrackRiderTarget | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const loadData = useCallback(
    (
      range = timeRange,
      start = customStartDate,
      end = customEndDate,
      p = dashboardPage,
      silent = false
    ) => {
      const currentCached = dashboardCacheByEndpoint[endpoint];
      if (!silent && (!currentCached || currentCached.range !== range || currentCached.page !== p)) {
        setLoading(true);
      }

      api
        .get<{
          success: boolean;
          kpis: any[];
          latestOrders: any[];
          pagination?: { page: number; pageSize: number; totalItems: number; totalPages: number };
        }>(endpoint, {
          params: {
            timeRange: range,
            startDate: start || undefined,
            endDate: end || undefined,
            page: p,
            limit: pageSize,
          },
        })
        .then((res) => {
          if (!isMountedRef.current || !res.data?.success) return;
          const freshKpis = res.data.kpis || [];
          const freshOrders = res.data.latestOrders || [];
          const total = res.data.pagination?.totalItems ?? freshOrders.length;

          dashboardCacheByEndpoint[endpoint] = {
            range,
            page: p,
            kpis: freshKpis,
            latestOrders: freshOrders,
            totalItems: total,
          };
          setKpis(freshKpis);
          setLatestOrders(freshOrders);
          setTotalOrdersCount(total);
        })
        .catch((err) => console.warn(`Failed to load dashboard (${endpoint}):`, err))
        .finally(() => {
          if (isMountedRef.current) setLoading(false);
        });
    },
    [endpoint, pageSize, timeRange, customStartDate, customEndDate, dashboardPage]
  );

  useEffect(() => {
    loadData(timeRange, customStartDate, customEndDate, dashboardPage);
    const socket = getSocket();
    const handleUpdate = () => {
      loadData(timeRange, customStartDate, customEndDate, dashboardPage, true);
    };
    socket.on("orders:refreshed", handleUpdate);
    socket.on("order:created", handleUpdate);
    socket.on("order:status_updated", handleUpdate);
    socket.on("order:status_changed", handleUpdate);
    socket.on("inventory:updated", handleUpdate);

    // 60-second silent backup polling (keeps scroll position intact)
    const pollTimer = setInterval(() => {
      if (typeof document === "undefined" || !document.hidden) {
        loadData(timeRange, customStartDate, customEndDate, dashboardPage, true);
      }
    }, 60000);

    return () => {
      clearInterval(pollTimer);
      socket.off("orders:refreshed", handleUpdate);
      socket.off("order:created", handleUpdate);
      socket.off("order:status_updated", handleUpdate);
      socket.off("order:status_changed", handleUpdate);
      socket.off("inventory:updated", handleUpdate);
    };
  }, [loadData, timeRange, customStartDate, customEndDate, dashboardPage]);

  const displayKpis = kpis.length > 0 ? kpis : placeholderKpis;

  return (
    <div>
      {/* Top Header: Orders title + Date Range Dropdown Filter */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: "18px",
          flexWrap: "wrap",
          gap: "12px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
          <h2 style={{ fontSize: "1.45rem", fontWeight: 800, color: "#171410", margin: 0 }}>
            Orders
          </h2>
          <DateFilterDropdown
            selectedRange={timeRange}
            customStartDate={customStartDate}
            customEndDate={customEndDate}
            onApply={(range, start, end) => {
              setTimeRange(range);
              setCustomStartDate(start || "");
              setCustomEndDate(end || "");
              setDashboardPage(1);
              loadData(range, start || "", end || "", 1);
            }}
          />
        </div>
      </div>

      {/* KPI Cards Grid (5 cards for Store Admin, 6 cards including Active stores for Super Admin) */}
      <div
        className={`grid ${gridColsClass}`}
        style={{
          gap: "14px",
          marginBottom: "32px",
        }}
      >
        {displayKpis.map((k) => {
          const targetTab = labelToTab[k.label] || (k.tab === "slots" ? "riders" : k.tab);
          return (
            <AdminKPICard
              key={k.label}
              {...k}
              onClick={targetTab ? () => onNavigateTab(targetTab) : undefined}
            />
          );
        })}
      </div>

      {/* Live order summary mini-list */}
      <AdminSectionTitle title="Latest Incoming Orders" sub={ordersSubtext} />
      <div style={{ background: "#fff", border: "1px solid #ede8e0", borderRadius: "14px", overflow: "hidden" }}>
        {loading ? (
          <div style={{ padding: "30px", textAlign: "center", color: "#73695b" }}>
            Loading live orders from server…
          </div>
        ) : latestOrders.length === 0 ? (
          <div style={{ padding: "30px", textAlign: "center", color: "#73695b" }}>
            No active orders in queue for selected period
          </div>
        ) : (
          latestOrders.map((o, i, arr) => (
            <div
              key={o.orderId || o.id}
              onClick={() => onNavigateTab(ordersTabKey)}
              title="Click to view in Orders"
              className="cursor-pointer transition-colors hover:bg-[#faf7f2]"
              style={{
                padding: "14px 18px",
                borderBottom: i < arr.length - 1 ? "1px solid #ede8e0" : "none",
                display: "flex",
                alignItems: "center",
                gap: "14px",
                flexWrap: "wrap",
                cursor: "pointer",
              }}
            >
              <div style={{ flex: 1, minWidth: "220px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                  <span style={{ fontWeight: 800, color: "#171410", fontSize: "0.92rem" }}>
                    #{o.orderId || o.id}
                  </span>
                  <span style={{ color: "#423b32", fontWeight: 700, fontSize: "0.88rem" }}>
                    — {o.customer?.name || "Customer"}
                  </span>
                  {o.customer?.phone && (
                    <span
                      style={{
                        color: "#0284c7",
                        fontSize: "0.82rem",
                        fontWeight: 600,
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "2px",
                      }}
                    >
                      · <span className="material-symbols-outlined text-[14px]">call</span> {o.customer.phone}
                    </span>
                  )}
                  {(o.receiverPhone ||
                    o.alternatePhone ||
                    o.customer?.receiverPhone ||
                    o.customer?.alternatePhone) &&
                    (() => {
                      const altPhone =
                        o.receiverPhone ||
                        o.alternatePhone ||
                        o.customer?.receiverPhone ||
                        o.customer?.alternatePhone;
                      const altName =
                        o.receiverName ||
                        o.alternateName ||
                        o.customer?.receiverName ||
                        o.customer?.alternateName;
                      return (
                        <span
                          style={{
                            color: "#059669",
                            background: "#ecfdf5",
                            border: "1px solid #a7f3d0",
                            padding: "2px 7px",
                            borderRadius: "6px",
                            fontSize: "0.75rem",
                            fontWeight: 700,
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "3px",
                            maxWidth: "100%",
                            wordBreak: "break-word",
                          }}
                        >
                          <span className="material-symbols-outlined text-[13px]">contact_phone</span>
                          Alt: {altName ? `${altName} (${altPhone})` : altPhone}
                        </span>
                      );
                    })()}
                  {showStoreBadge && (o.storeName || o.storeId) && (
                    <span
                      style={{
                        fontSize: "0.72rem",
                        color: "#941717",
                        background: "#fef2f2",
                        border: "1px solid #fecaca",
                        padding: "2px 7px",
                        borderRadius: "6px",
                        fontWeight: 700,
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "3px",
                      }}
                    >
                      <span className="material-symbols-outlined text-[12px]">storefront</span>
                      {o.storeName || o.storeId}
                    </span>
                  )}
                  {o.createdAt && (
                    <span
                      style={{
                        fontSize: "0.72rem",
                        color: "#78716c",
                        background: "#f5f5f4",
                        padding: "2px 7px",
                        borderRadius: "6px",
                        fontWeight: 600,
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "3px",
                      }}
                    >
                      <span className="material-symbols-outlined text-[12px]">schedule</span>
                      {formatOrderDateTime(o.createdAt)}
                    </span>
                  )}
                </div>
                {(() => {
                  const displayItems = getOrderDisplayItems(o);
                  if (displayItems.length === 0) {
                    return (
                      <div style={{ color: "#73695b", fontSize: "0.8rem", marginTop: "3px" }}>
                        {o.itemSummary || "Fresh Meat Items"}
                      </div>
                    );
                  }
                  return (
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        flexWrap: "wrap",
                        gap: "6px",
                        marginTop: "6px",
                        marginBottom: "2px",
                      }}
                    >
                      {displayItems.map((item, idx) => (
                        <div
                          key={idx}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "6px",
                            background: "#faf7f2",
                            border: "1px solid #ebd9c8",
                            borderRadius: "8px",
                            padding: "3px 8px 3px 3px",
                            maxWidth: "100%",
                            boxShadow: "0 1px 2px rgba(0,0,0,0.03)",
                          }}
                        >
                          <img
                            src={item.image}
                            alt={item.name}
                            style={{
                              width: "34px",
                              height: "34px",
                              borderRadius: "6px",
                              objectFit: "cover",
                              flexShrink: 0,
                              border: "1px solid #e2dcd4",
                              background: "#f5f5f4",
                            }}
                            onError={(e) => {
                              (e.target as HTMLImageElement).src =
                                "https://images.unsplash.com/photo-1587593810167-a84920ea0781?auto=format&fit=crop&w=200&q=80";
                            }}
                          />
                          <div style={{ display: "flex", flexDirection: "column", minWidth: 0, lineHeight: 1.2 }}>
                            <span
                              style={{
                                fontWeight: 700,
                                fontSize: "0.8rem",
                                color: "#292524",
                                whiteSpace: "nowrap",
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                maxWidth: "200px",
                              }}
                            >
                              {item.name}
                            </span>
                            <span style={{ fontSize: "0.72rem", color: "#941717", fontWeight: 800 }}>
                              Qty: {item.quantity}
                              {item.netWeight ? ` (${item.netWeight})` : ""}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  );
                })()}
                {(o.deliveryInstruction ||
                  o.customer?.deliveryInstruction ||
                  o.instruction ||
                  o.specialInstructions) && (
                  <div
                    style={{
                      marginTop: "6px",
                      background: "#fffbeb",
                      border: "1.5px solid #fde68a",
                      borderRadius: "8px",
                      padding: "5px 10px",
                      fontSize: "0.78rem",
                      color: "#92400e",
                      fontWeight: 600,
                      display: "flex",
                      alignItems: "flex-start",
                      gap: "6px",
                      width: "fit-content",
                      maxWidth: "100%",
                      wordBreak: "break-word",
                      whiteSpace: "normal",
                      lineHeight: 1.45,
                      boxShadow: "0 1px 2px rgba(180, 83, 9, 0.05)",
                    }}
                  >
                    <span className="material-symbols-outlined text-[15px] text-amber-700 flex-shrink-0 mt-0.5">
                      edit_note
                    </span>
                    <div style={{ flex: 1, minWidth: 0, wordBreak: "break-word", whiteSpace: "normal" }}>
                      <span style={{ fontWeight: 800, color: "#78350f" }}>Customer Instruction: </span>
                      <span style={{ color: "#92400e", fontWeight: 600 }}>
                        {o.deliveryInstruction ||
                          o.customer?.deliveryInstruction ||
                          o.instruction ||
                          o.specialInstructions}
                      </span>
                    </div>
                  </div>
                )}
              </div>
              <div style={{ textAlign: "right", display: "flex", flexDirection: "column", alignItems: "flex-end" }}>
                <div style={{ fontWeight: 900, color: "#941717", fontSize: "1rem", fontFamily: "Outfit, sans-serif" }}>
                  ₹{o.amount}
                </div>
                <div style={{ color: "#73695b", fontSize: "0.75rem", fontWeight: 600 }}>
                  {formatOrderDeliverySlotDisplay(o)}
                </div>
                <OrderPriceBreakdownPills order={o} align="right" />
              </div>
              <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "4px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  {o.rider?.name && ["Ready", "Out for Delivery"].includes(o.status) && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setTrackTarget({
                          riderId: o.rider.riderId || o.rider.id,
                          riderName: o.rider.name,
                          riderPhone: o.rider.phone,
                          orderId: o.orderId || o.id,
                          storeId: o.storeId,
                        });
                      }}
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
                  )}
                  <AdminStatusBadge
                    label={o.status}
                    color={
                      o.status === "Cancelled" || o.status === "Rejected"
                        ? "#dc2626"
                        : o.status === "Delivered" || o.status === "Completed"
                        ? "#059669"
                        : o.status === "Pending"
                        ? "#941717"
                        : o.status === "Cutting"
                        ? "#d97706"
                        : o.status === "Ready"
                        ? "#2563eb"
                        : o.status === "Out for Delivery"
                        ? "#0284c7"
                        : "#7c3aed"
                    }
                  />
                  <span className="material-symbols-outlined text-[18px] text-gray-400">chevron_right</span>
                </div>
                {(o.status === "Delivered" || o.status === "Completed") &&
                  (o.deliveredAt ||
                    o.timeline?.find((t: any) => t.status === "Delivered")?.timestamp ||
                    o.updatedAt) && (
                    <span
                      style={{
                        fontSize: "0.7rem",
                        color: "#059669",
                        fontWeight: 600,
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "3px",
                      }}
                    >
                      <span className="material-symbols-outlined text-[12px]">task_alt</span>
                      Delivered:{" "}
                      {formatOrderDateTime(
                        o.deliveredAt ||
                          o.timeline?.find((t: any) => t.status === "Delivered")?.timestamp ||
                          o.updatedAt
                      )}
                    </span>
                  )}
              </div>
            </div>
          ))
        )}
      </div>

      {totalOrdersCount > 0 && (
        <div style={{ marginTop: "16px" }}>
          <Pagination
            currentPage={dashboardPage}
            totalItems={totalOrdersCount}
            pageSize={pageSize}
            onPageChange={(newPage) => {
              setDashboardPage(newPage);
              loadData(timeRange, customStartDate, customEndDate, newPage);
            }}
            itemLabel="orders"
          />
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
