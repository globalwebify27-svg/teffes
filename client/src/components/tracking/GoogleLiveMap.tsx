"use client";

import React, { useEffect, useRef, useState } from "react";
import { setOptions, importLibrary } from "@googlemaps/js-api-loader";

export interface MapTrailPoint {
  lat: number;
  lng: number;
  event?: string;
  label?: string;
  ts?: string;
  orderId?: string | null;
}

export interface MapStopPoint {
  orderId: string;
  sequence?: number;
  status: string;
  customerName?: string;
  address?: string;
  lat?: number | null;
  lng?: number | null;
}

interface GoogleLiveMapProps {
  riderLat?: number;
  riderLng?: number;
  riderName?: string;
  storeName?: string;
  storeLat?: number;
  storeLng?: number;
  customerLat?: number;
  customerLng?: number;
  customerAddress?: string;
  orderStatus?: string;
  trail?: MapTrailPoint[];
  stops?: MapStopPoint[];
  routePolyline?: string;
  hideSingleCustomerPin?: boolean;
  showRiderMarker?: boolean;
  lastGpsTimestamp?: string | null;
  className?: string;
}

/**
 * Decodes a Google Encoded Polyline string into LatLng literal pairs.
 */
function decodeEncodedPolyline(encoded: string): Array<{ lat: number; lng: number }> {
  if (!encoded || typeof encoded !== "string") return [];
  const points: Array<{ lat: number; lng: number }> = [];
  let index = 0;
  const len = encoded.length;
  let lat = 0;
  let lng = 0;
  while (index < len) {
    let b: number;
    let shift = 0;
    let result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && index < len);
    lat += (result & 1) !== 0 ? ~(result >> 1) : result >> 1;

    shift = 0;
    result = 0;
    if (index < len) {
      do {
        b = encoded.charCodeAt(index++) - 63;
        result |= (b & 0x1f) << shift;
        shift += 5;
      } while (b >= 0x20 && index < len);
    }
    lng += (result & 1) !== 0 ? ~(result >> 1) : result >> 1;

    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return points;
}

let isGoogleMapsOptionsConfigured = false;

export default function GoogleLiveMap({
  riderLat = 23.3512,
  riderLng = 85.3154,
  riderName = "Delivery Rider",
  storeName = "Fulfillment Store",
  storeLat = 23.371071,
  storeLng = 85.3124648,
  customerLat = 23.3644,
  customerLng = 85.3243,
  customerAddress = "Your Kitchen",
  orderStatus = "Out for Delivery",
  trail,
  stops,
  routePolyline = "",
  hideSingleCustomerPin = false,
  showRiderMarker = true,
  lastGpsTimestamp = null,
  className = "h-52 w-full rounded-2xl overflow-hidden",
}: GoogleLiveMapProps) {
  const mapRef = useRef<HTMLDivElement>(null);
  const [isGoogleMapLoaded, setIsGoogleMapLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [clientRoadPath, setClientRoadPath] = useState<Array<{ lat: number; lng: number }>>([]);

  const googleMapInstance = useRef<any>(null);
  const riderMarkerInstance = useRef<any>(null);
  const routePolylineInstance = useRef<any>(null);
  const trailPolylineInstance = useRef<any>(null);
  const stopMarkersRef = useRef<any[]>([]);
  const markerAnimRef = useRef<number | null>(null);
  const directionsFetchRef = useRef<{
    lat: number;
    lng: number;
    destLat: number;
    destLng: number;
    fetchedAt: number;
  } | null>(null);
  const latestCoordsRef = useRef({ riderLat, riderLng, trail, stops, routePolyline });
  latestCoordsRef.current = { riderLat, riderLng, trail, stops, routePolyline };

  const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;

  useEffect(() => {
    if (!apiKey || apiKey.trim() === "" || apiKey === "your_google_maps_api_key_here") {
      return;
    }

    let isMounted = true;

    const loadMaps = async () => {
      try {
        if (!isGoogleMapsOptionsConfigured) {
          setOptions({ key: apiKey, v: "weekly" });
          isGoogleMapsOptionsConfigured = true;
        }

        await importLibrary("maps");
        await importLibrary("marker");
        await importLibrary("routes").catch(() => null);

        if (!isMounted) return;

        const google = (window as any).google;
        if (!google || !mapRef.current) return;

        const cur = latestCoordsRef.current;
        const decodedInitialRoad = cur.routePolyline ? decodeEncodedPolyline(cur.routePolyline) : [];
        const bounds = new google.maps.LatLngBounds();
        const storePos = { lat: storeLat, lng: storeLng };
        const riderPos = { lat: cur.riderLat, lng: cur.riderLng };
        const custPos = { lat: customerLat, lng: customerLng };

        bounds.extend(storePos);
        bounds.extend(riderPos);
        if (!hideSingleCustomerPin) {
          bounds.extend(custPos);
        }
        (cur.stops || []).forEach((s) => {
          if (s.lat && s.lng) bounds.extend({ lat: Number(s.lat), lng: Number(s.lng) });
        });
        (cur.trail || []).forEach((t) => {
          if (t.lat && t.lng) bounds.extend({ lat: Number(t.lat), lng: Number(t.lng) });
        });
        decodedInitialRoad.forEach((pt) => bounds.extend(pt));

        const map = new google.maps.Map(mapRef.current, {
          center: riderPos,
          zoom: 14,
          disableDefaultUI: false,
          zoomControl: true,
          streetViewControl: false,
          mapTypeControl: false,
          fullscreenControl: true,
          styles: [
            {
              featureType: "poi",
              elementType: "labels",
              stylers: [{ visibility: "off" }],
            },
          ],
        });
        map.fitBounds(bounds, 45);
        googleMapInstance.current = map;

        // Store Marker (Always clearly visible at Shop Hub)
        const storeMarker = new google.maps.Marker({
          position: storePos,
          map,
          title: `${storeName} (Shop Hub)`,
          zIndex: 960,
          label: { text: "HUB", color: "#ffffff", fontSize: "9px", fontWeight: "800" },
          icon: {
            path: google.maps.SymbolPath.CIRCLE,
            scale: 14,
            fillColor: "#b91c1c",
            fillOpacity: 1,
            strokeColor: "#ffffff",
            strokeWeight: 2.5,
          },
        });
        const storeInfo = new google.maps.InfoWindow({
          content: `<div style="font-family:sans-serif;font-size:12px;"><strong>${storeName}</strong><br/><span style="color:#64748b;">Origin Shop Hub</span></div>`,
        });
        storeMarker.addListener("click", () => storeInfo.open(map, storeMarker));

        // Single Customer Marker (Customer tracking view)
        if (!hideSingleCustomerPin) {
          new google.maps.Marker({
            position: custPos,
            map,
            title: customerAddress || "Delivery Destination",
            icon: {
              path: google.maps.SymbolPath.CIRCLE,
              scale: 8,
              fillColor: "#059669",
              fillOpacity: 1,
              strokeColor: "#ffffff",
              strokeWeight: 2,
            },
          });
        }

        // Live Rider Marker (hidden in Admin view when rider hasn't sent live GPS yet)
        const riderMarker = new google.maps.Marker({
          position: riderPos,
          map: showRiderMarker ? map : null,
          title: riderName,
          zIndex: 999,
          icon: {
            path: google.maps.SymbolPath.CIRCLE,
            scale: 10,
            fillColor: "#f59e0b",
            fillOpacity: 1,
            strokeColor: "#1e293b",
            strokeWeight: 2.5,
          },
        });
        riderMarkerInstance.current = riderMarker;

        // Traveled Breadcrumb Trail Polyline (Admin Shop-to-Doorstep history)
        const trailPath = (cur.trail && cur.trail.length > 0)
          ? [storePos, ...cur.trail.map((pt) => ({ lat: Number(pt.lat), lng: Number(pt.lng) }))]
          : [];
        trailPolylineInstance.current = new google.maps.Polyline({
          path: trailPath,
          geodesic: true,
          strokeColor: "#2563eb",
          strokeOpacity: 0.9,
          strokeWeight: 4,
          map,
        });

        // Active Road Route Line (prefers backend Google Routes polyline; never draws fake straight jump if road path exists)
        const initialActiveRoad = decodedInitialRoad.length >= 2
          ? decodedInitialRoad
          : hideSingleCustomerPin
          ? []
          : [riderPos, custPos];
        routePolylineInstance.current = new google.maps.Polyline({
          path: initialActiveRoad,
          geodesic: true,
          strokeColor: "#941717",
          strokeOpacity: 0.85,
          strokeWeight: 4,
          map,
        });

        if (isMounted) {
          setIsGoogleMapLoaded(true);
        }
      } catch (err: any) {
        console.warn("[Google Maps] Failed to load, using interactive route radar:", err?.message || err);
        if (isMounted) {
          setLoadError(true);
        }
      }
    };

    loadMaps();

    return () => {
      isMounted = false;
    };
  }, [apiKey, storeLat, storeLng, customerLat, customerLng, hideSingleCustomerPin, riderName, storeName, customerAddress]);

  // Smoothly update rider marker, breadcrumb trail, and customer doorstep pins without tearing down map
  useEffect(() => {
    const google = (window as any).google;
    const map = googleMapInstance.current;
    if (!google || !map || !isGoogleMapLoaded) return;

    const storePos = { lat: storeLat, lng: storeLng };
    const newPos = { lat: riderLat, lng: riderLng };

    if (riderMarkerInstance.current) {
      const marker = riderMarkerInstance.current;
      marker.setMap(showRiderMarker ? map : null);
      if (showRiderMarker) {
        const currentPos = marker.getPosition?.();
        const startLat = currentPos ? currentPos.lat() : newPos.lat;
        const startLng = currentPos ? currentPos.lng() : newPos.lng;
        const deltaLat = newPos.lat - startLat;
        const deltaLng = newPos.lng - startLng;

        if (markerAnimRef.current !== null) {
          cancelAnimationFrame(markerAnimRef.current);
          markerAnimRef.current = null;
        }

        if (Math.abs(deltaLat) > 0.000005 || Math.abs(deltaLng) > 0.000005) {
          const startTime = performance.now();
          const durationMs = 800;
          const animate = (now: number) => {
            const progress = Math.min(1, (now - startTime) / durationMs);
            const eased = 1 - Math.pow(1 - progress, 3);
            marker.setPosition({
              lat: startLat + deltaLat * eased,
              lng: startLng + deltaLng * eased,
            });
            if (progress < 1) {
              markerAnimRef.current = requestAnimationFrame(animate);
            } else {
              markerAnimRef.current = null;
            }
          };
          markerAnimRef.current = requestAnimationFrame(animate);
        } else {
          marker.setPosition(newPos);
        }
      }
    }

    // Client-side Google Directions fallback whenever backend encoded road polyline isn't supplied yet
    const nextStop = hideSingleCustomerPin
      ? (stops || []).find((s) => s.status === "Out for Delivery" && s.lat && s.lng)
      : null;
    const targetDest = !hideSingleCustomerPin
      ? { lat: customerLat, lng: customerLng }
      : nextStop
      ? { lat: Number(nextStop.lat), lng: Number(nextStop.lng) }
      : null;
    const originPos = showRiderMarker ? newPos : storePos;

    const decodedServerRoad = routePolyline ? decodeEncodedPolyline(routePolyline) : [];

    if (
      decodedServerRoad.length < 2 &&
      targetDest &&
      targetDest.lat !== 0 &&
      targetDest.lng !== 0 &&
      google.maps.DirectionsService
    ) {
      const prev = directionsFetchRef.current;
      const now = Date.now();
      const movedLatM = prev ? Math.abs(prev.lat - originPos.lat) * 111000 : Infinity;
      const movedLngM = prev ? Math.abs(prev.lng - originPos.lng) * 111000 : Infinity;
      const movedM = Math.sqrt(movedLatM * movedLatM + movedLngM * movedLngM);
      const destChanged =
        !prev ||
        Math.abs(prev.destLat - targetDest.lat) > 0.0002 ||
        Math.abs(prev.destLng - targetDest.lng) > 0.0002;

      if (!prev || destChanged || (now - prev.fetchedAt > 45000 && movedM > 80) || movedM > 150) {
        directionsFetchRef.current = {
          lat: originPos.lat,
          lng: originPos.lng,
          destLat: targetDest.lat,
          destLng: targetDest.lng,
          fetchedAt: now,
        };
        const dirService = new google.maps.DirectionsService();
        dirService.route(
          {
            origin: originPos,
            destination: targetDest,
            travelMode: google.maps.TravelMode.DRIVING,
          },
          (result: any, status: string) => {
            if (status === "OK" && result?.routes?.[0]?.overview_path) {
              const pts = result.routes[0].overview_path.map((p: any) => ({
                lat: p.lat(),
                lng: p.lng(),
              }));
              if (pts.length >= 2) {
                setClientRoadPath(pts);
              }
            }
          }
        );
      }
    }

    if (routePolylineInstance.current) {
      if (decodedServerRoad.length >= 2) {
        routePolylineInstance.current.setPath(decodedServerRoad);
      } else if (clientRoadPath.length >= 2) {
        routePolylineInstance.current.setPath(clientRoadPath);
      } else if (!hideSingleCustomerPin) {
        routePolylineInstance.current.setPath([originPos, { lat: customerLat, lng: customerLng }]);
      } else if (showRiderMarker && nextStop) {
        routePolylineInstance.current.setPath([newPos, { lat: Number(nextStop.lat), lng: Number(nextStop.lng) }]);
      } else {
        routePolylineInstance.current.setPath([]);
      }
    }

    if (trailPolylineInstance.current && Array.isArray(trail)) {
      const path = trail.length > 0
        ? [storePos, ...trail.map((pt) => ({ lat: Number(pt.lat), lng: Number(pt.lng) })), ...(showRiderMarker ? [newPos] : [])]
        : [];
      trailPolylineInstance.current.setPath(path);
    }

    // Re-sync doorstep stop markers in Admin mode
    stopMarkersRef.current.forEach((m) => m.setMap(null));
    stopMarkersRef.current = [];
    if (Array.isArray(stops) && stops.length > 0) {
      const infoWindow = new google.maps.InfoWindow();
      stops.forEach((stop, idx) => {
        if (!stop.lat || !stop.lng) return;
        const isDelivered = stop.status === "Delivered";
        const marker = new google.maps.Marker({
          position: { lat: Number(stop.lat), lng: Number(stop.lng) },
          map,
          title: `#${stop.sequence || idx + 1} ${stop.customerName || "Customer"} (${stop.status})`,
          label: {
            text: String(stop.sequence || idx + 1),
            color: "#ffffff",
            fontSize: "11px",
            fontWeight: "800",
          },
          icon: {
            path: google.maps.SymbolPath.CIRCLE,
            scale: 12,
            fillColor: isDelivered ? "#059669" : "#0284c7",
            fillOpacity: 1,
            strokeColor: "#ffffff",
            strokeWeight: 2,
          },
        });
        marker.addListener("click", () => {
          infoWindow.setContent(
            `<div style="font-family:sans-serif;font-size:12px;max-width:210px;">
              <strong>#${stop.sequence || idx + 1} · ${stop.customerName || "Customer"}</strong><br/>
              <span style="color:#64748b;">Order #${stop.orderId} · <b>${stop.status}</b></span><br/>
              <span style="color:#334155;">${stop.address || ""}</span>
            </div>`
          );
          infoWindow.open(map, marker);
        });
        stopMarkersRef.current.push(marker);
      });
    }
  }, [riderLat, riderLng, trail, stops, routePolyline, clientRoadPath, isGoogleMapLoaded, storeLat, storeLng, customerLat, customerLng, hideSingleCustomerPin, showRiderMarker]);

  // If Google Maps loaded successfully, render the map container
  if (apiKey && !loadError) {
    return (
      <div className={`relative border border-gray-200 shadow-inner ${className}`}>
        <div ref={mapRef} className="w-full h-full" />
        <div className="absolute top-2 left-2 bg-white/90 backdrop-blur-xs px-2.5 py-1 rounded-lg border border-gray-200 text-[10px] font-bold text-gray-700 flex items-center gap-1.5 shadow-xs">
          <span className={`w-2 h-2 rounded-full ${showRiderMarker ? "bg-emerald-500 animate-pulse" : "bg-amber-500"}`} />
          <span>{showRiderMarker ? "Live Google Maps GPS Active" : "Awaiting Live Rider GPS Ping"}</span>
        </div>
      </div>
    );
  }

  // Non-simulated Fallback Telemetry Card (Never fabricates or projects a rider position)
  const isValidCoord = (lat?: number, lng?: number) =>
    typeof lat === "number" && typeof lng === "number" && Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0;

  const hasValidHub = isValidCoord(storeLat, storeLng);
  const hasVerifiedRiderGps = Boolean(showRiderMarker && isValidCoord(riderLat, riderLng));

  let formattedLastGps: string | null = null;
  if (lastGpsTimestamp) {
    const dt = new Date(lastGpsTimestamp);
    if (!Number.isNaN(dt.getTime())) {
      formattedLastGps = dt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", hour12: true });
    }
  }
  const gpsStatusLine = formattedLastGps ? `Last GPS: ${formattedLastGps}` : "Awaiting live GPS";

  return (
    <div className={`relative border border-gray-200 bg-slate-50 flex flex-col justify-between p-4 shadow-inner ${className}`}>
      {/* Subtle Grid Backdrop */}
      <div
        className="absolute inset-0 opacity-15 pointer-events-none"
        style={{
          backgroundImage: "radial-gradient(#941717 1px, transparent 1px)",
          backgroundSize: "20px 20px",
        }}
      />

      {/* Header Status Pill */}
      <div className="relative z-10 flex items-center justify-between gap-2 flex-wrap">
        <div className="bg-white/95 px-2.5 py-1 rounded-lg border border-gray-200 text-[10px] font-bold text-gray-700 flex items-center gap-1.5 shadow-2xs">
          <span className={`w-2 h-2 rounded-full ${hasVerifiedRiderGps ? "bg-emerald-500 animate-pulse" : "bg-amber-500"}`} />
          <span>{hasVerifiedRiderGps ? `Live GPS Verified · ${orderStatus}` : gpsStatusLine}</span>
        </div>
        {formattedLastGps && hasVerifiedRiderGps && (
          <span className="bg-white/95 px-2 py-0.5 rounded-md border border-gray-200 text-[10px] font-semibold text-gray-600">
            Last GPS: {formattedLastGps}
          </span>
        )}
      </div>

      {/* Waypoints & Verified Telemetry (No projected rider marker) */}
      <div className="relative z-10 grid grid-cols-1 sm:grid-cols-3 gap-2.5 my-auto py-2">
        {hasValidHub && (
          <div className="bg-white/95 border border-gray-200 rounded-xl p-2.5 shadow-2xs flex items-start gap-2">
            <div className="w-7 h-7 rounded-full bg-primary text-white flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[15px]">storefront</span>
            </div>
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-wider text-gray-500">Hub</div>
              <div className="text-[11px] font-extrabold text-gray-900 truncate">{storeName}</div>
              <div className="text-[10px] font-mono text-gray-500">
                {storeLat.toFixed(5)}, {storeLng.toFixed(5)}
              </div>
            </div>
          </div>
        )}

        <div className="bg-white/95 border border-amber-200 rounded-xl p-2.5 shadow-2xs flex items-start gap-2">
          <div
            className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${
              hasVerifiedRiderGps ? "bg-amber-500 text-white" : "bg-amber-100 text-amber-800"
            }`}
          >
            <span className="material-symbols-outlined text-[15px]">two_wheeler</span>
          </div>
          <div className="min-w-0">
            <div className="text-[10px] font-bold uppercase tracking-wider text-amber-800">{riderName}</div>
            {hasVerifiedRiderGps ? (
              <>
                <div className="text-[11px] font-extrabold text-gray-900">Verified GPS</div>
                <div className="text-[10px] font-mono text-gray-600">
                  {riderLat.toFixed(5)}, {riderLng.toFixed(5)}
                </div>
              </>
            ) : (
              <div className="text-[11px] font-bold text-amber-900">{gpsStatusLine}</div>
            )}
          </div>
        </div>

        {!hideSingleCustomerPin && isValidCoord(customerLat, customerLng) && (
          <div className="bg-white/95 border border-emerald-200 rounded-xl p-2.5 shadow-2xs flex items-start gap-2">
            <div className="w-7 h-7 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[15px]">home</span>
            </div>
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">Destination</div>
              <div className="text-[11px] font-extrabold text-gray-900 truncate">
                {customerAddress || "Your Kitchen"}
              </div>
              <div className="text-[10px] font-mono text-gray-500">
                {customerLat.toFixed(5)}, {customerLng.toFixed(5)}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
