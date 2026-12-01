"use client";

import React, { useState, useEffect } from "react";
import api from "@/lib/api";
import ThermalKOTModal from "@/components/store-admin/ThermalKOTModal";
import { OrderPriceBreakdownPills } from "@/app/store-admin/page";

interface CustomerOrderHistoryModalProps {
  customer: {
    name?: string;
    phone?: string;
    address?: string;
    segment?: string;
    totalOrders?: number;
    orders?: number;
    totalSpent?: number;
  };
  storeId?: string;
  isSuperAdmin?: boolean;
  onClose: () => void;
}

export default function CustomerOrderHistoryModal({
  customer,
  isSuperAdmin = false,
  onClose,
}: CustomerOrderHistoryModalProps) {
  const [orders, setOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedReceiptOrder, setSelectedReceiptOrder] = useState<any | null>(null);

  const cleanPhone = String(customer.phone || "").replace(/\D/g, "").slice(-10);

  useEffect(() => {
    if (!cleanPhone) {
      setError("No valid phone number for this customer.");
      setLoading(false);
      return;
    }

    let isMounted = true;
    setLoading(true);
    setError(null);

    const endpoint = isSuperAdmin
      ? `/super-admin/customers/${cleanPhone}/orders`
      : `/store-admin/customers/${cleanPhone}/orders`;

    api.get<{
      success: boolean;
      orders: any[];
      totalOrders: number;
      totalSpent: number;
      customerName?: string;
      customerAddress?: string;
    }>(endpoint)
      .then((res) => {
        if (!isMounted) return;
        if (res.data.success) {
          setOrders(res.data.orders || []);
        } else {
          setError("Failed to load customer orders.");
        }
      })
      .catch((err) => {
        if (!isMounted) return;
        console.error("Failed to fetch customer order history:", err);
        setError("Unable to load orders. Please try again.");
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [cleanPhone, isSuperAdmin]);

  // Format date helper: "29 Nov 2026, 10:42 AM"
  const formatDateTime = (dateVal?: string | Date | number) => {
    if (!dateVal) return "—";
    try {
      const d = new Date(dateVal);
      if (isNaN(d.getTime())) return String(dateVal);
      return d.toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      });
    } catch {
      return String(dateVal);
    }
  };

  const validOrders = orders.filter(
    (o) => o.status !== "Cancelled" && o.status !== "Rejected" && o.paymentStatus !== "Failed"
  );
  const cancelledCount = orders.length - validOrders.length;

  const totalCount = loading
    ? Number(customer.totalOrders ?? customer.orders ?? 0)
    : validOrders.length;
  const lifetimeSpent = loading
    ? Number(customer.totalSpent) || 0
    : validOrders.reduce((sum, o) => sum + (Number(o.amount != null ? o.amount : o.totalAmount) || 0), 0);

  const aov = totalCount > 0 ? Math.round(lifetimeSpent / totalCount) : 0;

  const seg = customer.segment || "active";
  const segLabel =
    seg === "active" ? "Active Repeat" : seg === "new" ? "New Customer" : "Inactive";
  const segColor =
    seg === "active" ? "#047857" : seg === "new" ? "#1d4ed8" : "#b91c1c";
  const segBg =
    seg === "active" ? "#ecfdf5" : seg === "new" ? "#eff6ff" : "#fef2f2";

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl max-w-3xl w-full max-h-[92vh] flex flex-col overflow-hidden border border-[#e5e7eb] animate-in fade-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header */}
        <div className="flex items-center justify-between px-4 sm:px-6 py-3.5 border-b border-[#ede8e0] bg-[#faf8f5] flex-shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-full bg-[#941717]/10 text-[#941717] flex items-center justify-center font-bold text-base flex-shrink-0">
              {customer.name ? customer.name.charAt(0).toUpperCase() : "C"}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-extrabold text-[#171410] text-base sm:text-lg truncate">
                  {customer.name || "Customer"}
                </h3>
                <span
                  style={{
                    color: segColor,
                    background: segBg,
                    fontSize: "0.7rem",
                    fontWeight: 800,
                    padding: "1.5px 8px",
                    borderRadius: "99px",
                  }}
                >
                  {segLabel}
                </span>
              </div>
              <div className="mt-1">
                <div className="text-xs font-bold text-[#44403c] whitespace-nowrap">
                  +91 {cleanPhone}
                </div>
                {customer.address && (
                  <div
                    className="text-[11px] text-[#78716c] font-normal mt-0.5 line-clamp-2 leading-tight"
                    title={customer.address}
                  >
                    {customer.address}
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-shrink-0 ml-2">
            {cleanPhone && (
              <>
                <a
                  href={`https://wa.me/91${cleanPhone}?text=${encodeURIComponent(
                    `Hello ${customer.name || "Customer"}, this is TeFFe's regarding your orders.`
                  )}`}
                  target="_blank"
                  rel="noreferrer"
                  title="Chat on WhatsApp"
                  className="w-8 h-8 rounded-lg bg-[#ecfdf5] text-[#16a34a] border border-[#a7f3d0] flex items-center justify-center hover:bg-[#dcfce7] transition-colors"
                >
                  <svg className="w-4 h-4 fill-currentColor" viewBox="0 0 24 24">
                    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
                  </svg>
                </a>
                <a
                  href={`tel:${cleanPhone}`}
                  title="Call Customer"
                  className="w-8 h-8 rounded-lg bg-[#eff6ff] text-[#0284c7] border border-[#bae6fd] flex items-center justify-center hover:bg-[#e0f2fe] transition-colors"
                >
                  <span className="material-symbols-outlined text-[16px]">call</span>
                </a>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-lg text-gray-500 hover:text-gray-800 hover:bg-gray-100 flex items-center justify-center transition-colors cursor-pointer"
              title="Close modal"
            >
              <span className="material-symbols-outlined text-[20px]">close</span>
            </button>
          </div>
        </div>

        {/* Quick KPI Strip */}
        <div className="grid grid-cols-3 gap-2 px-4 sm:px-6 py-2.5 bg-[#fdfcfb] border-b border-[#ede8e0] text-center flex-shrink-0">
          <div className="bg-white rounded-lg p-2 border border-[#ede8e0]">
            <div className="text-[11px] font-semibold text-[#73695b] uppercase tracking-wider">Total Orders</div>
            <div className="text-base sm:text-lg font-black text-[#941717]">{totalCount}</div>
          </div>
          <div className="bg-white rounded-lg p-2 border border-[#ede8e0]">
            <div className="text-[11px] font-semibold text-[#73695b] uppercase tracking-wider">Total Spent</div>
            <div className="text-base sm:text-lg font-black text-[#059669]">
              ₹{Number(lifetimeSpent).toLocaleString("en-IN")}
            </div>
          </div>
          <div className="bg-white rounded-lg p-2 border border-[#ede8e0]">
            <div className="text-[11px] font-semibold text-[#73695b] uppercase tracking-wider">Avg Order Value</div>
            <div className="text-base sm:text-lg font-black text-[#1e3a8a]">
              ₹{Number(aov).toLocaleString("en-IN")}
            </div>
          </div>
        </div>

        {/* Orders Scrollable List */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-5 bg-[#f8fafc]/50">
          {loading ? (
            <div className="py-16 text-center text-[#73695b] flex flex-col items-center justify-center gap-3">
              <span className="material-symbols-outlined text-[32px] text-[#941717] animate-spin">
                progress_activity
              </span>
              <p className="font-semibold text-sm">Fetching complete order history…</p>
            </div>
          ) : error ? (
            <div className="py-12 text-center text-red-600 bg-red-50 rounded-xl border border-red-200 p-4">
              <p className="font-semibold text-sm">{error}</p>
            </div>
          ) : orders.length === 0 ? (
            <div className="py-16 text-center text-[#73695b] bg-white rounded-xl border border-[#ede8e0] p-6">
              <span className="material-symbols-outlined text-[36px] text-gray-400 mb-1">
                receipt_long
              </span>
              <p className="font-bold text-gray-700">No order records found for this customer</p>
              <p className="text-xs text-gray-500 mt-1">
                Orders placed under +91 {cleanPhone} will appear here chronologically.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs text-[#73695b] px-1 font-semibold flex-wrap gap-1">
                <span>
                  All Placed Orders ({orders.length})
                  {cancelledCount > 0 && (
                    <span className="ml-1.5 text-[11px] font-medium text-[#78716c]">
                      ({validOrders.length} Valid • {cancelledCount} Cancelled/Failed)
                    </span>
                  )}
                </span>
                <span className="text-[11px]">Sorted: Newest First</span>
              </div>

              {orders.map((o, idx) => {
                const orderKey = o.orderId || o.id || `ORD-${idx}`;
                const isPickup =
                  o.fulfillmentType === "pickup" ||
                  o.pickupMode === true ||
                  o.deliverySlot?.toLowerCase().includes("pickup") ||
                  o.customer?.address?.toLowerCase().includes("pickup");

                const finalAmt = Number(o.amount != null ? o.amount : o.totalAmount) || 0;
                const status = o.status || "Completed";

                const isCancelled = status === "Cancelled" || status === "Rejected";
                const isDelivered = status === "Delivered" || status === "Completed";
                const isPending = status === "Pending";
                const isOutForDelivery = status === "Out for Delivery";

                const statusColor = isCancelled
                  ? "bg-red-50 text-red-700 border-red-200"
                  : isDelivered
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : isOutForDelivery
                  ? "bg-sky-50 text-sky-700 border-sky-200"
                  : isPending
                  ? "bg-amber-50 text-amber-800 border-amber-200"
                  : "bg-blue-50 text-blue-700 border-blue-200";

                // Build item text summary
                let itemNames: string[] = [];
                if (Array.isArray(o.items) && o.items.length > 0) {
                  itemNames = o.items.map(
                    (it: any) =>
                      `${it.name || it.itemName || "Item"}${it.netWeight ? ` (${it.netWeight})` : ""}${
                        it.quantity ? ` ×${it.quantity}` : ""
                      }`
                  );
                } else if (o.itemSummary) {
                  itemNames = [o.itemSummary];
                }

                return (
                  <div
                    key={`${orderKey}-${idx}`}
                    className="bg-white rounded-xl border border-[#ede8e0] p-3.5 sm:p-4 hover:border-[#d6d3d1] transition-all shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
                  >
                    {/* Top Row: Order ID, Date/Time, Slot, Status */}
                    <div className="flex items-center justify-between flex-wrap gap-2 pb-2.5 border-b border-[#f3f0ea]">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-extrabold text-[#171410] text-sm sm:text-base">
                          #{orderKey}
                        </span>
                        <span className="text-xs font-semibold text-[#73695b] flex items-center gap-1 bg-[#f5f5f4] px-2 py-0.5 rounded border border-[#e7e5e4]">
                          <span className="material-symbols-outlined text-[13px]">schedule</span>
                          {formatDateTime(o.createdAt || o.created_at || o.orderDate)}
                        </span>
                        <span
                          className={`text-[11px] font-bold px-2 py-0.5 rounded border flex items-center gap-1 ${
                            isPickup
                              ? "bg-amber-50 text-amber-800 border-amber-200"
                              : "bg-sky-50 text-sky-800 border-sky-200"
                          }`}
                        >
                          <span className="material-symbols-outlined text-[12px]">
                            {isPickup ? "storefront" : "delivery_dining"}
                          </span>
                          {o.deliverySlot || (isPickup ? "Store Pickup" : "Home Delivery")}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className={`text-[11px] font-extrabold px-2.5 py-0.5 rounded-full border ${statusColor}`}>
                          {status}
                        </span>
                      </div>
                    </div>

                    {/* Middle: Items summary */}
                    <div className="py-2.5 text-xs text-[#292524]">
                      {itemNames.length > 0 ? (
                        <div className="flex items-start gap-1.5 flex-wrap">
                          <span className="text-[#78716c] font-medium flex items-center gap-1 flex-shrink-0">
                            <span className="material-symbols-outlined text-[14px]">shopping_bag</span>
                            Items:
                          </span>
                          <span className="font-semibold text-[#1c1917]">
                            {itemNames.join(", ")}
                          </span>
                        </div>
                      ) : (
                        <span className="text-[#a8a29e] italic">Fresh Meat / Chicken Items</span>
                      )}

                      {/* Delivery address if different or present */}
                      {(o.customer?.address || o.shippingAddress?.address) && (
                        <div className="text-[11px] text-[#78716c] mt-1 flex items-center gap-1 truncate" title={o.customer?.address || o.shippingAddress?.address}>
                          <span className="material-symbols-outlined text-[12px] flex-shrink-0">location_on</span>
                          <span className="truncate">{o.customer?.address || o.shippingAddress?.address}</span>
                        </div>
                      )}

                      {/* Customer Instruction if present */}
                      {(o.deliveryInstruction || o.customer?.deliveryInstruction || o.instruction || o.specialInstructions) && (
                        <div className="mt-2 bg-[#fffbeb] border border-[#fde68a] rounded-lg p-2 text-xs flex items-start gap-1.5 w-fit max-w-full shadow-[0_1px_2px_rgba(180,83,9,0.05)]">
                          <span className="material-symbols-outlined text-[15px] text-amber-700 flex-shrink-0 mt-0.5">edit_note</span>
                          <div className="flex-1 min-w-0 break-words whitespace-normal leading-relaxed">
                            <span className="font-extrabold text-[#78350f]">Customer Instruction: </span>
                            <span className="font-semibold text-[#92400e]">
                              {o.deliveryInstruction || o.customer?.deliveryInstruction || o.instruction || o.specialInstructions}
                            </span>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Bottom Row: Amount + Breakdown Pills + Payment Mode + View Bill Button */}
                    <div className="pt-2.5 border-t border-[#f3f0ea] flex items-center justify-between flex-wrap gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <div className="text-base sm:text-lg font-black text-[#941717] font-['Outfit',sans-serif]">
                          ₹{finalAmt}
                        </div>
                        {/* Compact Price Breakdown Pills for added/reduced charges */}
                        <OrderPriceBreakdownPills order={o} align="left" />
                      </div>

                      <div className="flex items-center gap-2 flex-wrap">
                        {/* Payment mode badge */}
                        <span className="text-[11px] font-semibold text-[#44403c] bg-[#fafaf9] px-2 py-1 rounded border border-[#e7e5e4] flex items-center gap-1">
                          <span className="material-symbols-outlined text-[13px] text-[#78716c]">payments</span>
                          {o.paymentMethod || "COD"}
                          <span
                            className={`ml-1 font-bold ${
                              o.paymentStatus?.toLowerCase() === "paid" ? "text-emerald-700" : "text-amber-800"
                            }`}
                          >
                            • {o.paymentStatus || "Pending"}
                          </span>
                        </span>

                        {/* View Bill / KOT button */}
                        <button
                          type="button"
                          onClick={() => setSelectedReceiptOrder(o)}
                          className="inline-flex items-center gap-1 text-xs font-bold text-[#171410] bg-[#faf8f5] hover:bg-[#ede8e0] px-2.5 py-1 rounded-lg border border-[#d6d3d1] transition-colors cursor-pointer"
                          title="View thermal bill receipt / KOT"
                        >
                          <span className="material-symbols-outlined text-[15px] text-[#941717]">
                            receipt_long
                          </span>
                          <span>View Bill</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-6 py-3 border-t border-[#ede8e0] bg-white flex items-center justify-between flex-shrink-0 text-xs text-[#73695b]">
          <span>Customer Phone: <strong>+91 {cleanPhone}</strong></span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-[#f3f4f6] hover:bg-[#e5e7eb] text-[#374151] font-bold text-xs transition-colors cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>

      {/* Embedded Thermal KOT / Receipt modal if clicked */}
      {selectedReceiptOrder && (
        <ThermalKOTModal
          order={selectedReceiptOrder}
          onClose={() => setSelectedReceiptOrder(null)}
        />
      )}
    </div>
  );
}
