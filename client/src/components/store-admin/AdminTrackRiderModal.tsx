"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import api from "@/lib/api";
import { getSocket } from "@/lib/socket";
import GoogleLiveMap, { MapStopPoint, MapTrailPoint } from "@/components/tracking/GoogleLiveMap";

export interface TrackRiderTarget {
  riderId?: string;
  riderName?: string;
  riderPhone?: string;
  orderId?: string;
  storeId?: string;
}

interface AdminTrackRiderModalProps {
  target: TrackRiderTarget;
  onClose: () => void;
}

export default function AdminTrackRiderModal({ target, onClose }: AdminTrackRiderModalProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rider, setRider] = useState<any>(null);
  const [store, setStore] = useState<any>(null);
  const [trail, setTrail] = useState<MapTrailPoint[]>([]);
  const [stops, setStops] = useState<MapStopPoint[]>([]);
  const [routePolyline, setRoutePolyline] = useState<string>("");
  const [hasLiveGps, setHasLiveGps] = useState(false);
  const [livePos, setLivePos] = useState<{ lat: number; lng: number; updatedAt?: string } | null>(null);

  const lookupKey = useMemo(
    () => target.riderId || target.riderPhone || target.riderName || "",
    [target.riderId, target.riderPhone, target.riderName]
  );

  const fetchTracking = useCallback(async () => {
    if (!lookupKey) {
      setError("Rider identifier is missing.");
      setLoading(false);
      return;
    }
    try {
      const q = target.storeId ? `?storeId=${encodeURIComponent(target.storeId)}` : "";
      const res = await api.get<{
        success: boolean;
        hasLiveGps?: boolean;
        routePolyline?: string;
        rider: any;
        store: any;
        trail: MapTrailPoint[];
        stops: any[];
      }>(`/store-admin/riders/${encodeURIComponent(lookupKey)}/tracking${q}`);

      if (res.data?.success) {
        setRider(res.data.rider);
        setStore(res.data.store);
        const serverTrail = Array.isArray(res.data.trail) ? res.data.trail : [];
        const serverStops = Array.isArray(res.data.stops) ? res.data.stops : [];
        setTrail(serverTrail);
        setStops(serverStops);
        const activeStopPoly = serverStops.find((s: any) => s.status === "Out for Delivery" && s.routePolyline)?.routePolyline;
        setRoutePolyline(res.data.routePolyline || activeStopPoly || "");
        const gpsLive = Boolean(
          res.data.hasLiveGps ?? (res.data.rider?.lastLocation?.lat && res.data.rider?.lastLocation?.lng)
        );
        setHasLiveGps(gpsLive);
        if (gpsLive && res.data.rider?.lastLocation?.lat && res.data.rider?.lastLocation?.lng) {
          setLivePos({
            lat: Number(res.data.rider.lastLocation.lat),
            lng: Number(res.data.rider.lastLocation.lng),
            updatedAt: res.data.rider.lastLocation.updatedAt || undefined,
          });
        } else {
          setLivePos(null);
        }
        setError(null);
      } else {
        setError("Failed to load rider tracking details.");
      }
    } catch (err: any) {
      setError(err?.response?.data?.message || "Failed to load rider tracking data.");
    } finally {
      setLoading(false);
    }
  }, [lookupKey, target.storeId]);

  useEffect(() => {
    fetchTracking();
    // Safety fallback poll every 15s while modal is open so GPS & trail stay fresh even if socket drops
    const interval = setInterval(() => {
      if (typeof document === "undefined" || !document.hidden) {
        fetchTracking();
      }
    }, 15000);
    return () => clearInterval(interval);
  }, [fetchTracking]);

  useEffect(() => {
    const socket = getSocket();
    const storeIdToJoin = target.storeId || store?.storeId;
    const joinRooms = () => {
      if (storeIdToJoin) {
        socket.emit("join:store", storeIdToJoin);
      }
      if (typeof window !== "undefined") {
        try {
          const rawUser = window.localStorage.getItem("user");
          const parsedUser = rawUser ? JSON.parse(rawUser) : null;
          const role = String(parsedUser?.role || "").toLowerCase();
          if (role === "superadmin" || role === "admin") {
            socket.emit("join:role", "superadmin");
          }
        } catch {
          // Ignore malformed localStorage state
        }
      }
    };

    joinRooms();
    socket.on("connect", joinRooms);

    const handleStoreRiderLocation = (data: any) => {
      if (!data) return;
      const resolvedId = rider?.id ? String(rider.id) : target.riderId ? String(target.riderId) : "";
      const resolvedName = (rider?.name || target.riderName || "").trim().toLowerCase();
      const eventRiderId = data.riderId ? String(data.riderId) : "";
      const eventRiderName = (data.riderName || "").trim().toLowerCase();
      const matchesRider =
        (resolvedId && eventRiderId === resolvedId) ||
        (resolvedName && eventRiderName === resolvedName) ||
        (target.orderId && data.orderId === target.orderId);

      if (!matchesRider) return;
      const lat = Number(data.lat ?? data.latitude);
      const lng = Number(data.lng ?? data.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat === 0 || lng === 0) return;

      const ts = data.timestamp || new Date().toISOString();
      setHasLiveGps(true);
      setLivePos({ lat, lng, updatedAt: ts });
      if (typeof data.polyline === "string" && data.polyline.length > 0) {
        setRoutePolyline(data.polyline);
      }
      setTrail((prev) => {
        const last = prev[prev.length - 1];
        if (last && Math.abs(last.lat - lat) < 0.0001 && Math.abs(last.lng - lng) < 0.0001 && data.event === "ping") {
          return prev;
        }
        return [
          ...prev,
          {
            lat,
            lng,
            ts,
            orderId: data.orderId || null,
            event: data.event || "ping",
          },
        ];
      });

      if (data.event === "delivered") {
        fetchTracking();
      }
    };

    const handleStatusChange = () => {
      fetchTracking();
    };

    socket.on("store:rider:location_changed", handleStoreRiderLocation);
    socket.on("order:status_changed", handleStatusChange);

    return () => {
      socket.off("connect", joinRooms);
      socket.off("store:rider:location_changed", handleStoreRiderLocation);
      socket.off("order:status_changed", handleStatusChange);
    };
  }, [target.storeId, target.riderId, target.riderName, target.orderId, rider?.id, rider?.name, store?.storeId, fetchTracking]);

  const formatTime = (iso?: string | null) => {
    if (!iso) return "—";
    try {
      const d = new Date(iso);
      if (isNaN(d.getTime())) return "—";
      return d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true });
    } catch {
      return "—";
    }
  };

  const storeLat = Number(store?.lat) || 23.371071;
  const storeLng = Number(store?.lng) || 85.3124648;
  const currentLat = livePos?.lat || storeLat;
  const currentLng = livePos?.lng || storeLng;
  const deliveredCount = stops.filter((s) => s.status === "Delivered").length;

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(15, 23, 42, 0.72)",
        backdropFilter: "blur(4px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 9999,
        padding: "16px",
      }}
    >
      <div
        style={{
          background: "#fff",
          borderRadius: "16px",
          width: "100%",
          maxWidth: "880px",
          maxHeight: "92vh",
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
          boxShadow: "0 25px 50px -12px rgba(0,0,0,0.3)",
          border: "1px solid #e2e8f0",
        }}
      >
        {/* Modal Header */}
        <div
          style={{
            padding: "16px 20px",
            borderBottom: "1px solid #ede8e0",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            background: "#faf8f5",
            gap: "12px",
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <div
              style={{
                width: "38px",
                height: "38px",
                borderRadius: "10px",
                background: "#941717",
                color: "#fff",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <span className="material-symbols-outlined text-[20px]">two_wheeler</span>
            </div>
            <div>
              <div style={{ fontWeight: 800, fontSize: "1.02rem", color: "#171410", display: "flex", alignItems: "center", gap: "8px" }}>
                <span>Live Rider Tracking: {rider?.name || target.riderName || "Rider"}</span>
                {rider?.riderStatus && (
                  <span
                    style={{
                      fontSize: "0.7rem",
                      fontWeight: 800,
                      padding: "2px 8px",
                      borderRadius: "99px",
                      background:
                        rider.riderStatus === "On Delivery"
                          ? "#e0f2fe"
                          : rider.riderStatus === "Available"
                          ? "#ecfdf5"
                          : "#f1f5f9",
                      color:
                        rider.riderStatus === "On Delivery"
                          ? "#0284c7"
                          : rider.riderStatus === "Available"
                          ? "#059669"
                          : "#475569",
                    }}
                  >
                    {rider.riderStatus}
                  </span>
                )}
              </div>
              <div style={{ fontSize: "0.75rem", color: "#64748b", marginTop: "2px" }}>
                {rider?.vehicleNumber ? `Vehicle: ${rider.vehicleNumber} · ` : ""}
                {hasLiveGps && livePos?.updatedAt
                  ? `Last GPS: ${formatTime(livePos.updatedAt)} · ${trail.length} trail points today`
                  : "Live GPS: Not shared yet (Rider app offline or awaiting GPS ping)"}
              </div>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            {(() => {
              const rawPhone = String(rider?.phone || "");
              const cleanPhone = rawPhone.replace(/[^\d+]/g, "");
              const hasPhone = cleanPhone.replace(/\D/g, "").length >= 7;
              if (!hasPhone) {
                return (
                  <button
                    type="button"
                    disabled
                    title="Rider phone number not available"
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "4px",
                      padding: "6px 12px",
                      borderRadius: "8px",
                      border: "1px solid #e2e8f0",
                      background: "#f1f5f9",
                      color: "#94a3b8",
                      fontSize: "0.76rem",
                      fontWeight: 700,
                      cursor: "not-allowed",
                      opacity: 0.75,
                    }}
                  >
                    <span className="material-symbols-outlined text-[15px]">call</span>
                    <span>Call Rider</span>
                  </button>
                );
              }
              return (
                <a
                  href={`tel:${cleanPhone}`}
                  title={`Call ${rawPhone}`}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "4px",
                    padding: "6px 12px",
                    borderRadius: "8px",
                    border: "1px solid #cbd5e1",
                    background: "#fff",
                    color: "#0f172a",
                    fontSize: "0.76rem",
                    fontWeight: 700,
                    textDecoration: "none",
                  }}
                >
                  <span className="material-symbols-outlined text-[15px]">call</span>
                  <span>Call Rider</span>
                </a>
              );
            })()}
            <button
              type="button"
              onClick={fetchTracking}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "4px",
                padding: "6px 12px",
                borderRadius: "8px",
                border: "1px solid #cbd5e1",
                background: "#fff",
                color: "#334155",
                fontSize: "0.76rem",
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              <span className="material-symbols-outlined text-[15px]">refresh</span>
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              style={{
                padding: "6px 10px",
                borderRadius: "8px",
                border: "1px solid #e2e8f0",
                background: "#fff",
                color: "#475569",
                fontWeight: 800,
                cursor: "pointer",
                fontSize: "0.8rem",
              }}
            >
              ✕
            </button>
          </div>
        </div>

        {/* Body */}
        <div style={{ padding: "16px 20px", overflowY: "auto", flex: 1 }}>
          {loading ? (
            <div style={{ padding: "48px 0", textAlign: "center", color: "#64748b", fontWeight: 700 }}>
              Loading live GPS route & customer doorstep history...
            </div>
          ) : error ? (
            <div style={{ padding: "24px", background: "#fef2f2", border: "1px solid #fecaca", borderRadius: "12px", color: "#991b1b", fontWeight: 700 }}>
              {error}
            </div>
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: "16px" }}>
              {/* Live Google Map + Legend */}
              <div>
                <GoogleLiveMap
                  riderLat={currentLat}
                  riderLng={currentLng}
                  riderName={rider?.name || "Delivery Rider"}
                  storeName={store?.name || "TeFFe's Hub"}
                  storeLat={storeLat}
                  storeLng={storeLng}
                  hideSingleCustomerPin={true}
                  showRiderMarker={hasLiveGps}
                  lastGpsTimestamp={livePos?.updatedAt || rider?.lastLocation?.updatedAt || null}
                  trail={trail}
                  stops={stops}
                  routePolyline={routePolyline}
                  orderStatus={rider?.riderStatus || "Live"}
                  className="h-80 w-full rounded-xl overflow-hidden"
                />
                <div
                  style={{
                    marginTop: "10px",
                    display: "flex",
                    flexWrap: "wrap",
                    gap: "12px",
                    fontSize: "0.72rem",
                    fontWeight: 700,
                    color: "#475569",
                    background: "#f8fafc",
                    padding: "8px 12px",
                    borderRadius: "8px",
                    border: "1px solid #e2e8f0",
                  }}
                >
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
                    <span style={{ width: "10px", height: "10px", borderRadius: "99px", background: "#941717" }} /> Shop Hub
                  </span>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
                    <span style={{ width: "10px", height: "10px", borderRadius: "99px", background: "#f59e0b", border: "1.5px solid #1e293b" }} /> Live Rider
                  </span>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
                    <span style={{ width: "14px", height: "3px", background: "#2563eb" }} /> Path Traveled
                  </span>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
                    <span style={{ width: "14px", height: "3px", background: "#941717" }} /> Road Route
                  </span>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
                    <span style={{ width: "10px", height: "10px", borderRadius: "99px", background: "#059669" }} /> Delivered Doorstep
                  </span>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
                    <span style={{ width: "10px", height: "10px", borderRadius: "99px", background: "#0284c7" }} /> Upcoming/Active Stop
                  </span>
                </div>
              </div>

              {/* Doorstep Journey Timeline */}
              <div
                style={{
                  border: "1px solid #ede8e0",
                  borderRadius: "12px",
                  padding: "14px",
                  background: "#faf8f5",
                  maxHeight: "390px",
                  overflowY: "auto",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
                  <div style={{ fontWeight: 800, fontSize: "0.86rem", color: "#171410" }}>
                    Shop to Customer Doorsteps ({stops.length})
                  </div>
                  <span style={{ fontSize: "0.7rem", fontWeight: 700, color: "#059669", background: "#ecfdf5", padding: "2px 8px", borderRadius: "99px" }}>
                    {deliveredCount} Delivered Today
                  </span>
                </div>

                {/* Origin Shop */}
                <div style={{ display: "flex", gap: "10px", marginBottom: "12px", paddingBottom: "10px", borderBottom: "1px dashed #cbd5e1" }}>
                  <div
                    style={{
                      width: "24px",
                      height: "24px",
                      borderRadius: "99px",
                      background: "#941717",
                      color: "#fff",
                      fontSize: "0.68rem",
                      fontWeight: 800,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                    }}
                  >
                    HUB
                  </div>
                  <div>
                    <div style={{ fontWeight: 800, fontSize: "0.8rem", color: "#1e293b" }}>
                      {store?.name || "TeFFe's Store Hub"}
                    </div>
                    <div style={{ fontSize: "0.72rem", color: "#64748b" }}>{store?.address || "Origin Shop"}</div>
                  </div>
                </div>

                {stops.length === 0 ? (
                  <div style={{ fontSize: "0.78rem", color: "#64748b", padding: "12px 0" }}>
                    No assigned or delivered orders found for this rider today. Live GPS dot still reflects current position.
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                    {stops.map((stop: any, idx: number) => {
                      const isDone = stop.status === "Delivered";
                      return (
                        <div
                          key={stop.orderId || idx}
                          style={{
                            background: "#fff",
                            border: `1px solid ${isDone ? "#bbf7d0" : "#bae6fd"}`,
                            borderLeft: `4px solid ${isDone ? "#059669" : "#0284c7"}`,
                            borderRadius: "8px",
                            padding: "10px",
                          }}
                        >
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px" }}>
                            <span style={{ fontWeight: 800, fontSize: "0.78rem", color: "#0f172a" }}>
                              #{stop.sequence || idx + 1} · {stop.customerName}
                            </span>
                            <span
                              style={{
                                fontSize: "0.66rem",
                                fontWeight: 800,
                                padding: "2px 6px",
                                borderRadius: "99px",
                                background: isDone ? "#dcfce7" : "#e0f2fe",
                                color: isDone ? "#166534" : "#0369a1",
                              }}
                            >
                              {stop.status}
                            </span>
                          </div>
                          <div style={{ fontSize: "0.72rem", color: "#64748b", fontWeight: 700, marginTop: "2px" }}>
                            Order #{stop.orderId} · ₹{Number(stop.amount || 0).toFixed(0)} ({stop.paymentMethod})
                          </div>
                          <div style={{ fontSize: "0.73rem", color: "#334155", marginTop: "4px", lineHeight: 1.35 }}>
                            {stop.address}
                          </div>
                          <div style={{ fontSize: "0.69rem", color: "#64748b", marginTop: "5px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                            <span>
                              {isDone
                                ? `Delivered at ${formatTime(stop.deliveredAt || stop.updatedAt)}`
                                : stop.pickedUpAt
                                ? `Picked up ${formatTime(stop.pickedUpAt)}${stop.remainingTransitMinutes ? ` · ~${stop.remainingTransitMinutes} min` : ""}`
                                : `Assigned · ${stop.status}`}
                            </span>
                            {stop.lat && stop.lng && (
                              <a
                                href={`https://www.google.com/maps/search/?api=1&query=${stop.lat},${stop.lng}`}
                                target="_blank"
                                rel="noreferrer"
                                style={{ color: "#2563eb", fontWeight: 700, textDecoration: "none" }}
                              >
                                Pin ↗
                              </a>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
