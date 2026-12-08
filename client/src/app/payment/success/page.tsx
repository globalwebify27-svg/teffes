"use client";
import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import api from "@/lib/api";
import { useCart } from "@/lib/cart";
import { trackEvent, formatMetaCatalogId } from "@/lib/metaPixel";
import { trackGaPurchase } from "@/lib/gaTracking";

export default function PaymentSuccessPage() {
  const router = useRouter();
  const { clearCart } = useCart();
  const [status, setStatus] = useState<"processing" | "success" | "error">("processing");

  useEffect(() => {
    const createOrder = async () => {
      try {
        const raw = sessionStorage.getItem("pendingOrderPayload");
        if (!raw) { router.replace("/dashboard"); return; }
        const orderPayload = JSON.parse(raw);
        sessionStorage.removeItem("pendingOrderPayload");
        const res = await api.post<{ success: boolean; order?: { orderId?: string } }>("/orders", orderPayload);
        const placedOrderId = res.data?.order?.orderId || "";
        if (typeof window !== "undefined") {
          sessionStorage.setItem("justPlacedOrderId", placedOrderId);
        }
        const orderItems: any[] = Array.isArray(orderPayload?.items) ? orderPayload.items : [];
        const contentIds = orderItems.map((i: any) => formatMetaCatalogId(i.productId || i.id));
        trackEvent("Purchase", {
          content_ids: contentIds,
          content_type: "product",
          currency: "INR",
          value: Number(orderPayload?.amount || orderPayload?.total || 0),
          num_items: orderItems.length,
          order_id: placedOrderId,
        });
        trackGaPurchase({
          transactionId: placedOrderId,
          value: Number(orderPayload?.amount || orderPayload?.total || 0),
        });
        clearCart();
        setStatus("success");
        setTimeout(() => router.replace(`/dashboard?orderPlaced=true&orderId=${placedOrderId}`), 1500);
      } catch (e) {
        setStatus("error");
        setTimeout(() => router.replace("/dashboard"), 3000);
      }
    };
    createOrder();
  }, []);

  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", background: "#f9fafb", gap: 16 }}>
      {status === "processing" && <><div style={{ fontSize: 48 }}>?</div><h2 style={{ color: "#800020" }}>Processing your order...</h2></>}
      {status === "success" && <><div style={{ fontSize: 48 }}>?</div><h2 style={{ color: "#16a34a" }}>Payment Successful!</h2><p>Your order has been placed. Redirecting...</p></>}
      {status === "error" && <><div style={{ fontSize: 48 }}>??</div><h2 style={{ color: "#dc2626" }}>Order creation issue</h2><p>Payment received but order may need attention. Redirecting...</p></>}
    </div>
  );
}
