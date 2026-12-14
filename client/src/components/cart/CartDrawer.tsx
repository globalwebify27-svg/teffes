"use client";

import React, { useState, useEffect, useMemo } from "react";
import { useCart, type CartItem } from "@/lib/cart";
import type { Product } from "@/lib/products";
import { isAuthenticated, getStoredUser, updateUserInStorage } from "@/lib/auth";
import api from "@/lib/api";
import { useLocation } from "@/context/LocationContext";
import { toast } from "@/lib/toast";
import { trackEvent, formatMetaCatalogId } from "@/lib/metaPixel";
import { queueGaPurchase } from "@/lib/gaTracking";
import { resolveHolidayDeliveryContext } from "@/lib/deliverySlotDisplay";

interface CrossSellItemData {
  id: string;
  name: string;
  price: number;
  originalPrice?: number;
  image: string;
  weight: string;
  category?: string;
  inStock?: boolean;
}



interface Address {
  _id: string;
  id?: string;
  tag: string;
  line1: string;
  line2?: string;
  city: string;
  pincode: string;
  isDefault?: boolean;
  lat?: number | null;
  lng?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  locationPrecision?: string;
  isApproximate?: boolean;
}

interface LocationVerificationState {
  status: "verified" | "approximate" | "unverified";
  precision?: string;
  isApproximate?: boolean;
  requiresConfirmation?: boolean;
  resolvedLat?: number | null;
  resolvedLng?: number | null;
  source?: string;
  message?: string | null;
}

const hasValidCoord = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v !== 0;

// PayU: Submit a hidden form to PayU payment gateway
const submitPayUForm = (payuParams: Record<string, string>, payuUrl: string) => {
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = payuUrl;
  form.style.display = 'none';
  Object.entries(payuParams).forEach(([key, value]) => {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = key;
    input.value = String(value);
    form.appendChild(input);
  });
  document.body.appendChild(form);
  form.submit();
};

interface StoreOption {
  _id?: string;
  storeId: string;
  name: string;
  city?: string;
  address: string;
  phone?: string;
  timings?: string;
  distance?: string;
  distanceKm?: number;
  status?: string;
  pickupEnabled?: boolean;
  deliveryEnabled?: boolean;
  isOpen?: boolean;
  isAvailable?: boolean;
  isInventoryAvailable?: boolean;
  stockStatus?: string;
  outOfStockItems?: string[];
  outOfStockProductIds?: string[];
  freeDeliveryThreshold?: number;
  standardDeliveryFee?: number;
  expressDeliveryFee?: number;
  expressDeliveryEnabled?: boolean;
  rainSurgeEnabled?: boolean;
  rainSurgeFee?: number;
  freeGiftThreshold?: number;
  freeGiftName?: string;
  deliveryRadiusKm?: number;
  isWithinRadius?: boolean;
  isDeliverable?: boolean;
  requiresLocationConfirmation?: boolean;
  locationPrecision?: string;
  isApproximateLocation?: boolean;
  locationStatus?: string;
  todaySpecialSchedule?: {
    date: string;
    mode: "half_day" | "late_opening" | "custom_hours" | "closed";
    openTime?: string;
    closeTime?: string;
    customerNote?: string;
  } | null;
  specialSchedules?: Record<string, {
    date?: string;
    mode: "half_day" | "late_opening" | "custom_hours" | "closed";
    openTime?: string;
    closeTime?: string;
    customerNote?: string;
  }> | null;
}

export default function CartDrawer() {
  const {
    items,
    isOpen,
    closeCart,
    addToCart,
    getItemQuantity,
    updateQuantity,
    removeFromCart,
    clearCart,
    subtotal,
    deliveryFee,
    total,
    freeDeliveryThreshold,
    totalItemsCount,
    appliedCoupon,
    couponDiscount,
    couponError,
    isApplyingCoupon,
    applyCoupon,
    syncCouponContext,
    removeCoupon,
  } = useCart();

  const {
    currentLocation,
    selectSavedAddress,
    refreshSavedAddresses,
    clearLocation,
    isLocationSet,
    openLocationModal,
  } = useLocation();

  // Top fulfillment mode: "delivery" (auto-selected by default) or "pickup"
  const [fulfillmentType, setFulfillmentType] = useState<"delivery" | "pickup">("delivery");

  // Stores for fulfillment (both Delivery and Pickup)
  const [stores, setStores] = useState<StoreOption[]>([]);
  const [selectedStoreId, setSelectedStoreId] = useState<string>("");
  const [pickupNote, setPickupNote] = useState<string>("");

  // Navigation views: "cart" -> "payment" -> "success" | "address"
  const [view, setView] = useState<"cart" | "payment" | "success" | "address">("cart");
  // 3 Delivery Slot options: Express 60-min (+₹50), 90 Min Standard, Custom Delivery (8 AM - 8 PM hourly)
  const [slot, setSlot] = useState<"express60" | "standard90" | "custom">("standard90");
  const [customSlotTime, setCustomSlotTime] = useState<string>("");
  const [crossSellItems, setCrossSellItems] = useState<CrossSellItemData[]>([]);
  const [isLoadingCrossSell, setIsLoadingCrossSell] = useState<boolean>(false);
  const [isLoggedIn, setIsLoggedIn] = useState(false);

  // Effective fulfilling store
  const selectedStore =
    stores.find((s) => s.storeId === selectedStoreId) || stores[0] || null;

  // Hourly slots from 8 AM to 8 PM (IST) with past hours and special hours respected
  const hourlySlots = useMemo(() => {
    const currentHour = new Date(Date.now() + 5.5 * 60 * 60 * 1000).getUTCHours();
    const todaySpecial = selectedStore?.todaySpecialSchedule;
    let specialOpenH = 8;
    let specialCloseH = 20;

    if (todaySpecial) {
      if (todaySpecial.mode === "closed") {
        specialOpenH = 24;
        specialCloseH = 0;
      } else {
        if (todaySpecial.openTime) {
          const [h] = todaySpecial.openTime.split(":").map(Number);
          if (!isNaN(h)) specialOpenH = h;
        }
        if (todaySpecial.closeTime) {
          const [h] = todaySpecial.closeTime.split(":").map(Number);
          if (!isNaN(h)) specialCloseH = h;
        }
      }
    }

    const allSlots = [
      { start: 8, label: "08:00 AM - 09:00 AM" },
      { start: 9, label: "09:00 AM - 10:00 AM" },
      { start: 10, label: "10:00 AM - 11:00 AM" },
      { start: 11, label: "11:00 AM - 12:00 PM" },
      { start: 12, label: "12:00 PM - 01:00 PM" },
      { start: 13, label: "01:00 PM - 02:00 PM" },
      { start: 14, label: "02:00 PM - 03:00 PM" },
      { start: 15, label: "03:00 PM - 04:00 PM" },
      { start: 16, label: "04:00 PM - 05:00 PM" },
      { start: 17, label: "05:00 PM - 06:00 PM" },
      { start: 18, label: "06:00 PM - 07:00 PM" },
      { start: 19, label: "07:00 PM - 08:00 PM" },
    ];

    return allSlots.map((s) => ({
      ...s,
      isPassed: s.start <= currentHour || s.start < specialOpenH || s.start >= specialCloseH,
    }));
  }, [selectedStore]);

  const allCustomSlotsPassed = useMemo(
    () => hourlySlots.every((s) => s.isPassed),
    [hourlySlots]
  );

  // Ensure an available custom slot is pre-selected, and disable custom slot when all today's slots have passed
  useEffect(() => {
    const firstAvailable = hourlySlots.find((s) => !s.isPassed);
    if (!firstAvailable) {
      if (customSlotTime) setCustomSlotTime("");
      if (slot === "custom") setSlot("standard90");
    } else if (!customSlotTime || !hourlySlots.some((s) => s.label === customSlotTime && !s.isPassed)) {
      setCustomSlotTime(firstAvailable.label);
    }
  }, [hourlySlots, customSlotTime, slot]);

  // Fetch cross-sell items from database on cart open
  useEffect(() => {
    if (isOpen) {
      setIsLoadingCrossSell(true);
      const q = selectedStoreId ? `?storeId=${selectedStoreId}` : "";
      api.get<{ success: boolean; data?: CrossSellItemData[]; items?: CrossSellItemData[]; crossSellItems?: CrossSellItemData[] }>(`/cross-sell${q}`)
        .then((res) => {
          const list = res.data?.data || res.data?.items || res.data?.crossSellItems;
          if (res.data?.success && Array.isArray(list)) {
            setCrossSellItems(list);
          } else {
            setCrossSellItems([]);
          }
        })
        .catch(() => {
          setCrossSellItems([]);
        })
        .finally(() => {
          setIsLoadingCrossSell(false);
        });
    }
  }, [isOpen, selectedStoreId]);

  // Handler for cross-selling product addition
  const handleAddCrossSell = (cs: CrossSellItemData) => {
    const product: Product = {
      id: cs.id,
      name: cs.name,
      category: cs.category || "Essentials",
      categoryLabel: cs.category || "Essentials",
      price: cs.price,
      originalPrice: cs.originalPrice || cs.price,
      image: cs.image,
      netWeight: cs.weight || "1 unit",
      inStock: cs.inStock !== false,
      badge: "Add-on",
      description: "Recipe essential add-on",
      rating: 4.9,
      ratingCount: 120,
      images: [cs.image],
    };
    addToCart(product, cs.weight);
    toast.success(`Added ${cs.name} to cart!`);
  };

  // Addresses state
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [addressesLoaded, setAddressesLoaded] = useState<boolean>(false);
  const [locationVerification, setLocationVerification] = useState<LocationVerificationState | null>(null);
  const [selectedAddressId, setSelectedAddressId] = useState<string>("");

  // Fetch available stores verifying active status, delivery/pickup flag, and cart items inventory
  const fetchAvailableStores = async (addrs?: Address[], selectedAddrId?: string) => {
    try {
      const addrList = addrs || addresses;
      const isLiveGps = !currentLocation?.addressId && Boolean(currentLocation?.isSet && (currentLocation?.fullAddress || (currentLocation?.lat && currentLocation?.lng)));

      let activeAddr: any = null;
      if (isLiveGps) {
        activeAddr = {
          line1: currentLocation.fullAddress,
          city: "Ranchi",
          pincode: (currentLocation.fullAddress?.match(/\b\d{6}\b/) || [])[0] || "",
          lat: currentLocation.lat,
          lng: currentLocation.lng,
        };
      } else {
        const addrId = selectedAddrId !== undefined ? selectedAddrId : (currentLocation?.addressId || selectedAddressId);
        activeAddr = addrId ? addrList.find((a) => (a._id || a.id) === addrId) : null;
        // On cold-start before saved addresses load, wait for fetchAddresses instead of submitting stale currentLocation GPS
        if (addrId && !activeAddr && !addrs && !addressesLoaded) {
          return;
        }
      }

      const fullAddressStr = [
        activeAddr?.line1 || (activeAddr as any)?.street || (activeAddr as any)?.address,
        activeAddr?.line2 || (activeAddr as any)?.landmark,
        activeAddr?.city,
        activeAddr?.pincode,
      ].filter(Boolean).join(", ");

      // Fallback to currentLocation.fullAddress ONLY when Live GPS or address record already missing from list
      let effectiveAddress = fullAddressStr;
      if (!effectiveAddress && isLiveGps && currentLocation?.fullAddress) {
        effectiveAddress = currentLocation.fullAddress;
      }

      const rawPincode = activeAddr?.pincode || (effectiveAddress ? (effectiveAddress.match(/\b\d{6}\b/) || [])[0] : undefined);
      const activePincode = rawPincode ? String(rawPincode).replace(/\D/g, "") : undefined;

      // Saved addresses use ONLY their own persisted coordinates (never stale GPS fallback)
      const addrCoordLat = activeAddr?.lat ?? activeAddr?.latitude;
      const addrCoordLng = activeAddr?.lng ?? activeAddr?.longitude;
      const validLat = isLiveGps
        ? (hasValidCoord(currentLocation?.lat) ? currentLocation.lat : undefined)
        : (hasValidCoord(addrCoordLat) ? addrCoordLat : undefined);
      const validLng = isLiveGps
        ? (hasValidCoord(currentLocation?.lng) ? currentLocation.lng : undefined)
        : (hasValidCoord(addrCoordLng) ? addrCoordLng : undefined);

      const payload = {
        type: fulfillmentType,
        fulfillmentType,
        items: items.map((i) => ({
          id: i.product.id,
          name: i.product.name,
          quantity: i.quantity,
          category: i.product.category,
          badge: i.product.badge,
          netWeight: i.selectedWeight || i.product.netWeight,
        })),
        customerLat: validLat,
        customerLng: validLng,
        lat: validLat,
        lng: validLng,
        locationPrecision: activeAddr?.locationPrecision,
        isApproximate: activeAddr?.isApproximate,
        city: activeAddr?.city || undefined,
        pincode: activePincode,
        address: effectiveAddress,
        shippingAddress: effectiveAddress,
      };

      const res = await api.post<{
        success: boolean;
        locationVerification?: LocationVerificationState;
        stores: StoreOption[];
        eligibleStores: StoreOption[];
        suggestedStore: StoreOption;
      }>("/stores/available", payload);

      if (res.data.locationVerification) {
        setLocationVerification(res.data.locationVerification);
        if (
          res.data.locationVerification.status === "verified" &&
          !isLiveGps &&
          activeAddr &&
          (activeAddr._id || activeAddr.id) &&
          hasValidCoord(res.data.locationVerification.resolvedLat) &&
          hasValidCoord(res.data.locationVerification.resolvedLng) &&
          (activeAddr.isApproximate === true || !hasValidCoord(activeAddr.lat ?? activeAddr.latitude))
        ) {
          const verifiedId = activeAddr._id || activeAddr.id;
          const rLat = res.data.locationVerification.resolvedLat as number;
          const rLng = res.data.locationVerification.resolvedLng as number;
          setAddresses((prev) =>
            prev.map((a) =>
              (a._id || a.id) === verifiedId
                ? {
                    ...a,
                    lat: rLat,
                    lng: rLng,
                    latitude: rLat,
                    longitude: rLng,
                    locationPrecision: res.data.locationVerification?.precision || "exact",
                    isApproximate: false,
                  }
                : a
            )
          );
        }
      }

      if (res.data.success && Array.isArray(res.data.stores)) {
        setStores(res.data.stores);

        // Auto-select nearest shop among filtered shop list (eligible stores are sorted by distance)
        const bestStore = res.data.suggestedStore || res.data.eligibleStores?.[0] || res.data.stores[0];
        if (bestStore) {
          if (fulfillmentType === "delivery") {
            // For delivery: strictly auto-select nearest shop based on customer's address; user cannot change it
            setSelectedStoreId(bestStore.storeId);
          } else {
            setSelectedStoreId((prev) => {
              const isPrevStillEligible = res.data.eligibleStores?.some((s) => s.storeId === prev);
              if (!prev || !isPrevStillEligible) {
                return bestStore.storeId;
              }
              return prev;
            });
          }
        }
      }
    } catch (err) {
      console.warn("Failed to fetch available stores for fulfillment:", err);
    }
  };

  useEffect(() => {
    if (isOpen) {
      setIsLoggedIn(isAuthenticated());
      fetchAddresses();
      fetchAvailableStores();
    } else {
      setView("cart");
      setShowAddAddressForm(false);
    }
  }, [isOpen]);

  // Synchronize cart drawer address selection when location changes (e.g. user selected an address in LocationModal or clicked GPS)
  useEffect(() => {
    if (currentLocation?.addressId) {
      if (currentLocation.addressId !== selectedAddressId) {
        setSelectedAddressId(currentLocation.addressId);
      }
    } else {
      setSelectedAddressId("");
    }
  }, [currentLocation?.addressId, currentLocation?.isSet]);

  // Synchronize addresses immediately on global events (address deleted, added, or location cleared)
  useEffect(() => {
    const handleSync = () => {
      fetchAddresses();
    };
    window.addEventListener("teffes:addresses_updated", handleSync);
    window.addEventListener("teffes:location_cleared", handleSync);
    return () => {
      window.removeEventListener("teffes:addresses_updated", handleSync);
      window.removeEventListener("teffes:location_cleared", handleSync);
    };
  }, []);

  useEffect(() => {
    if (isOpen) {
      fetchAvailableStores();
    }
  }, [fulfillmentType, items, selectedAddressId, currentLocation]);

  // Tip Delivery Partner state
  const [selectedTip, setSelectedTip] = useState<number>(0);
  const [customTipInput, setCustomTipInput] = useState<string>("");
  const [showCustomInput, setShowCustomInput] = useState<boolean>(false);
  const [deliveryNote, setDeliveryNote] = useState<string>("");

  // Alternate / Receiver Phone state ("Ordering for someone else?")
  const [isOrderingForSomeoneElse, setIsOrderingForSomeoneElse] = useState<boolean>(false);
  const [receiverPhone, setReceiverPhone] = useState<string>("");
  const [receiverName, setReceiverName] = useState<string>("");

  // Payment method state ("cod" | "razorpay" | "wallet")
  const [selectedPayment, setSelectedPayment] = useState<string>("cod");
  const [walletBalance, setWalletBalance] = useState<number>(0);
  const [paymentSettings, setPaymentSettings] = useState<{
    codEnabled: boolean;
    onlineEnabled: boolean;
    walletEnabled: boolean;
    payuConfigured: boolean;
  }>({
    codEnabled: true,
    onlineEnabled: true,
    walletEnabled: true,
    payuConfigured: true,
  });

  const fetchPaymentSettings = async () => {
    try {
      const res = await api.get<{ success: boolean; paymentSettings: any }>("/payment/settings");
      if (res.data?.success && res.data.paymentSettings) {
        const ps = res.data.paymentSettings;
        setPaymentSettings(ps);
        // Automatic Fallback: ensure selected payment is an active, enabled method
        setSelectedPayment((current) => {
          const isCurrentActive =
            (current === "cod" && ps.codEnabled !== false) ||
            (current === "razorpay" && ps.onlineEnabled !== false && ps.payuConfigured) ||
            (current === "wallet" && ps.walletEnabled !== false);

          if (!isCurrentActive) {
            if (ps.codEnabled !== false) return "cod";
            if (ps.onlineEnabled !== false && ps.payuConfigured) return "razorpay";
            if (ps.walletEnabled !== false) return "wallet";
          }
          return current;
        });
      }
    } catch (err) {
      console.warn("Could not fetch payment settings:", err);
    }
  };
  const [showAddAddressForm, setShowAddAddressForm] = useState<boolean>(false);
  const [isSavingAddress, setIsSavingAddress] = useState<boolean>(false);
  const [newAddress, setNewAddress] = useState({ tag: "Home", line1: "", line2: "", city: "", pincode: "" });
  const [isPlacingOrder, setIsPlacingOrder] = useState<boolean>(false);
  const [showSimulatedPaymentModal, setShowSimulatedPaymentModal] = useState<boolean>(false);
  const [simulatedOrderData, setSimulatedOrderData] = useState<any>(null);

  // Mandatory Customer Name Modal state
  const [showNameModal, setShowNameModal] = useState<boolean>(false);
  const [customerNameInput, setCustomerNameInput] = useState<string>("");
  const [savingName, setSavingName] = useState<boolean>(false);
  const [postNameAction, setPostNameAction] = useState<"confirm" | "razorpay" | null>(null);

  const checkCustomerName = (action: "confirm" | "razorpay"): boolean => {
    const user = getStoredUser();
    const name = (user?.name || "").trim();
    if (!name || name.toLowerCase() === "valued customer" || name.toLowerCase() === "customer") {
      setPostNameAction(action);
      setCustomerNameInput(name && name.toLowerCase() !== "valued customer" ? name : "");
      setShowNameModal(true);
      return false;
    }
    return true;
  };

  const handleSaveCustomerName = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = customerNameInput.trim();
    if (!cleanName) {
      toast.warning("Please enter your full name to proceed.", "Name Required");
      return;
    }
    setSavingName(true);
    try {
      const res = await api.put<{ success: boolean; user?: any }>("/auth/me", { name: cleanName });
      const updated = res.data?.user || { ...getStoredUser(), name: cleanName };
      updateUserInStorage(updated);
      setShowNameModal(false);
      toast.success("Name saved to your profile", "Profile Updated");

      const actionToRun = postNameAction;
      setPostNameAction(null);
      if (actionToRun === "confirm") {
        setTimeout(() => handleConfirmOrder(), 50);
      } else if (actionToRun === "razorpay") {
        setTimeout(() => handleRazorpayPayment(), 50);
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || "Failed to save your name", "Error");
    } finally {
      setSavingName(false);
    }
  };

  const [orderSummary, setOrderSummary] = useState<{
    id: string;
    totalAmount: number;
    tipAmount: number;
    itemsCount: number;
    paymentType: string;
    fulfillmentType: "delivery" | "pickup";
    storeName?: string;
    storeAddress?: string;
    storePhone?: string;
  } | null>(null);

  const [inputCouponCode, setInputCouponCode] = useState<string>("");
  const [availableCoupons, setAvailableCoupons] = useState<any[]>([]);
  const [loadingCoupons, setLoadingCoupons] = useState(false);
  const [isCouponsExpanded, setIsCouponsExpanded] = useState<boolean>(false);

  useEffect(() => {
    if (isOpen) {
      fetchPaymentSettings();
      setLoadingCoupons(true);
      api.get<{ success: boolean; coupons: any[] }>("/coupons/active")
        .then((res) => {
          if (res.data?.success && Array.isArray(res.data.coupons)) {
            setAvailableCoupons(res.data.coupons);
          }
        })
        .catch(() => { })
        .finally(() => setLoadingCoupons(false));
    }
  }, [isOpen]);

  const handleApplyCoupon = async (codeToApply?: string) => {
    const targetCode = (codeToApply || inputCouponCode).trim().toUpperCase();
    if (!targetCode) return;
    const isPickupCtx = fulfillmentType === "pickup";
    const thresh = selectedStore?.freeDeliveryThreshold ?? freeDeliveryThreshold;
    const stdFee = selectedStore?.standardDeliveryFee ?? 40;
    const effFee = isPickupCtx ? 0 : (subtotal >= thresh ? 0 : stdFee);
    const res = await applyCoupon(targetCode, {
      isPickup: isPickupCtx,
      deliveryFee: effFee,
      storeId: selectedStore?.storeId,
    });
    if (res.success) {
      setInputCouponCode("");
    }
  };

  useEffect(() => {
    const isPickupCtx = fulfillmentType === "pickup";
    const thresh = selectedStore?.freeDeliveryThreshold ?? freeDeliveryThreshold;
    const stdFee = selectedStore?.standardDeliveryFee ?? 40;
    const effFee = isPickupCtx ? 0 : (subtotal >= thresh ? 0 : stdFee);
    syncCouponContext({
      isPickup: isPickupCtx,
      deliveryFee: effFee,
      storeId: selectedStore?.storeId,
    });
  }, [fulfillmentType, subtotal, selectedStore?.storeId, selectedStore?.freeDeliveryThreshold, selectedStore?.standardDeliveryFee, freeDeliveryThreshold, syncCouponContext]);

  if (!isOpen) return null;

  const isPickup = fulfillmentType === "pickup";

  const isLiveGps = !currentLocation?.addressId && Boolean(currentLocation?.isSet && (currentLocation?.fullAddress || (currentLocation?.lat && currentLocation?.lng)));

  const activeAddress = isLiveGps
    ? {
      _id: "loc-selected",
      tag: currentLocation.label || "Current Location",
      line1: currentLocation.fullAddress,
      city: "Ranchi",
      pincode: (currentLocation.fullAddress?.match(/\b\d{6}\b/) || [])[0] || "",
      lat: currentLocation.lat,
      lng: currentLocation.lng,
    }
    : (currentLocation?.addressId ? addresses.find((a) => (a._id || a.id) === currentLocation.addressId) : null) ||
    (selectedAddressId ? addresses.find((a) => (a._id || a.id) === selectedAddressId) : null) ||
    (currentLocation?.addressId && currentLocation?.fullAddress
      ? {
        _id: currentLocation.addressId,
        tag: currentLocation.label || "Saved Address",
        line1: currentLocation.fullAddress,
        city: "Ranchi",
        pincode: (currentLocation.fullAddress?.match(/\b\d{6}\b/) || [])[0] || "",
        // Cold-start safety: never copy stale currentLocation GPS coords into an unloaded saved address
        lat: undefined,
        lng: undefined,
      }
      : null);

  // Store is operational only if stores are present and selectedStore is active & not paused
  const isStoreOperational = Boolean(
    selectedStore &&
    stores.length > 0 &&
    (selectedStore as any).isOpen !== false &&
    (selectedStore as any).status !== "Closed" &&
    (selectedStore as any).status !== "Inactive"
  );

  // Dynamic store-configurable delivery fees, thresholds, express fee, and rain surge
  const storeFreeDeliveryThreshold = selectedStore?.freeDeliveryThreshold ?? freeDeliveryThreshold;
  const storeStandardDeliveryFee = selectedStore?.standardDeliveryFee ?? 40;
  const storeExpressDeliveryFee = selectedStore?.expressDeliveryFee ?? 50;
  const storeExpressEnabled = isStoreOperational && selectedStore?.expressDeliveryEnabled !== false;
  const storeRainSurgeEnabled = isStoreOperational && selectedStore?.rainSurgeEnabled === true;
  const storeRainSurgeFee = storeRainSurgeEnabled ? (selectedStore?.rainSurgeFee ?? 15) : 0;
  const storeDeliveryRadiusKm = selectedStore?.deliveryRadiusKm ?? 10;
  const savedAddrLat = (activeAddress as any)?.lat ?? (activeAddress as any)?.latitude;
  const savedAddrLng = (activeAddress as any)?.lng ?? (activeAddress as any)?.longitude;
  const hasSavedAddressCoords = hasValidCoord(savedAddrLat) && hasValidCoord(savedAddrLng);
  const savedAddrIsApprox = Boolean(
    (activeAddress as any)?.isApproximate === true ||
    (activeAddress as any)?.locationPrecision === "approximate" ||
    (activeAddress as any)?.locationPrecision === "pincode_cache"
  );
  const serverVerified = Boolean(
    locationVerification?.status === "verified" &&
    selectedStore &&
    !selectedStore.requiresLocationConfirmation
  );
  const needsLocationConfirmation = Boolean(
    fulfillmentType === "delivery" &&
    Boolean(activeAddress) &&
    isLocationSet &&
    !serverVerified &&
    (
      locationVerification?.requiresConfirmation ||
      selectedStore?.requiresLocationConfirmation ||
      (!isLiveGps && (!hasSavedAddressCoords || savedAddrIsApprox))
    )
  );
  const isOutOfDeliveryRadius = Boolean(
    fulfillmentType === "delivery" &&
    Boolean(activeAddress) &&
    isLocationSet &&
    selectedStore &&
    (
      (typeof selectedStore.distanceKm === "number" && selectedStore.distanceKm > storeDeliveryRadiusKm) ||
      ((selectedStore as any).isWithinRadius === false && !needsLocationConfirmation)
    )
  );

  // Format 24-hr time string (HH:MM) to 12-hr
  const formatTime12 = (t?: string) => {
    if (!t) return "";
    const [hStr, mStr] = t.split(":");
    let h = parseInt(hStr, 10);
    const m = mStr || "00";
    if (isNaN(h)) return t;
    const ampm = h >= 12 ? "PM" : "AM";
    if (h > 12) h -= 12;
    if (h === 0) h = 12;
    return `${h}:${m} ${ampm}`;
  };

  // Check special operating schedule for today
  const todaySpecial = selectedStore?.todaySpecialSchedule || null;
  const isSpecialClosedToday = todaySpecial?.mode === "closed";

  const isPastSpecialClose = () => {
    if (!todaySpecial?.closeTime) return false;
    const now = new Date();
    const ist = new Date(now.getTime() + (now.getTimezoneOffset() * 60000) + 5.5 * 3600 * 1000);
    const [cH, cM] = todaySpecial.closeTime.split(":").map(Number);
    const currentMins = ist.getHours() * 60 + ist.getMinutes();
    const closeMins = cH * 60 + (isNaN(cM) ? 0 : cM);
    return currentMins >= closeMins;
  };

  const isBeforeSpecialOpen = () => {
    if (!todaySpecial?.openTime) return false;
    const now = new Date();
    const ist = new Date(now.getTime() + (now.getTimezoneOffset() * 60000) + 5.5 * 3600 * 1000);
    const [oH, oM] = todaySpecial.openTime.split(":").map(Number);
    const currentMins = ist.getHours() * 60 + ist.getMinutes();
    const openMins = oH * 60 + (isNaN(oM) ? 0 : oM);
    return currentMins < openMins;
  };

  const isSpecialCutoffPassed = Boolean(
    todaySpecial &&
    (todaySpecial.mode === "half_day" || todaySpecial.mode === "custom_hours") &&
    isPastSpecialClose()
  );

  // Authoritative IST time components (UTC+5:30) independent of device timezone
  const getISTComponents = () => {
    const now = new Date();
    const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
    return {
      year: ist.getUTCFullYear(),
      month: ist.getUTCMonth(),
      date: ist.getUTCDate(),
      hours: ist.getUTCHours(),
      minutes: ist.getUTCMinutes(),
    };
  };

  // Night after 8:00 PM closing (20:00 to 23:59 IST) -> Delivery TOMORROW by 9:00 AM
  const isNightAfter8PM = () => {
    const comp = getISTComponents();
    return comp.hours >= 20 || (comp.hours === 19 && comp.minutes >= 59);
  };

  // Early morning before 8:00 AM opening (00:00 to 07:59 IST) -> Delivery TODAY by 9:00 AM
  const isEarlyMorningBefore8AM = () => {
    const comp = getISTComponents();
    return comp.hours < 8;
  };

  // Check if current time in IST is outside standard hours (after 7:59 PM or before 8:00 AM)
  const isAfter8PM = () => {
    return isNightAfter8PM() || isEarlyMorningBefore8AM();
  };

  const isPreSpecialOpen = Boolean(
    !isPickup &&
    !isSpecialClosedToday &&
    !isSpecialCutoffPassed &&
    !isNightAfter8PM() &&
    todaySpecial &&
    (todaySpecial.mode === "late_opening" || todaySpecial.mode === "custom_hours") &&
    (todaySpecial.openTime || "08:00") > "08:00" &&
    isBeforeSpecialOpen()
  );
  const isAfterHours = !isPickup && (
    isSpecialClosedToday ||
    isSpecialCutoffPassed ||
    isNightAfter8PM() ||
    (isEarlyMorningBefore8AM() && !isPreSpecialOpen)
  );

  const holidayDeliveryCtx = resolveHolidayDeliveryContext({
    isSpecialClosedToday,
    isSpecialCutoffPassed,
    isNightAfter8PM: isNightAfter8PM(),
    isEarlyMorningBefore8AM: isEarlyMorningBefore8AM(),
    specialSchedules: selectedStore?.specialSchedules || null,
    todaySpecial,
    formatTime12,
  });

  const isFreeDelivery = subtotal >= storeFreeDeliveryThreshold;
  const effectiveDeliveryFee = isPickup ? 0 : (isFreeDelivery ? 0 : storeStandardDeliveryFee);
  const expressFee = (!isPickup && !isAfterHours && !isPreSpecialOpen && slot === "express60" && storeExpressEnabled) ? storeExpressDeliveryFee : 0;
  const rainSurgeFee = (!isPickup && storeRainSurgeEnabled) ? storeRainSurgeFee : 0;
  const effectiveTip = isPickup ? 0 : selectedTip;
  const discountAmount = couponDiscount;
  const finalPayable = Math.max(0, subtotal + effectiveDeliveryFee + expressFee + rainSurgeFee + effectiveTip - discountAmount);
  const resolvedDeliverySlot = isPickup
    ? "Store Pickup"
    : isAfterHours
      ? holidayDeliveryCtx.scheduledDeliverySlot
      : isPreSpecialOpen
        ? `Delivering Today After ${formatTime12(todaySpecial?.openTime)}`
        : slot === "express60" && storeExpressEnabled
          ? "Express Delivery (60 min)"
          : slot === "custom" && !allCustomSlotsPassed && customSlotTime
            ? `Custom Delivery: ${customSlotTime}`
            : "90 Min Delivery";

  const amountForFreeDelivery = Math.max(0, storeFreeDeliveryThreshold - subtotal);
  const MIN_ORDER_AMOUNT = 200;
  const isUnderMinOrder = subtotal < MIN_ORDER_AMOUNT;
  const amountForMinOrder = Math.max(0, MIN_ORDER_AMOUNT - subtotal);

  // Helper to determine if an individual cart item is out of stock at current store (strictly ID-based)
  const isCartItemOutOfStock = (item: CartItem) => {
    if (item.product.inStock === false) return true;
    if (selectedStore?.outOfStockProductIds && selectedStore.outOfStockProductIds.includes(item.product.id)) return true;
    return false;
  };

  const hasOutOfStockItems = items.some(isCartItemOutOfStock) || (Boolean(selectedStore) && selectedStore?.isInventoryAvailable === false);

  // Overall check if checkout should be genuinely blocked by stock, operational status, minimum order, or out-of-range address
  // If not logged in, user is never blocked (button allows clicking "Login to proceed")
  // If delivery location is missing, user is never blocked (button allows clicking "Select Delivery Location")
  const isCheckoutBlocked = Boolean(
    hasOutOfStockItems ||
    !isStoreOperational ||
    isUnderMinOrder ||
    (isLoggedIn && isLocationSet && (isOutOfDeliveryRadius || needsLocationConfirmation))
  );

  // Tip handler
  const handleSelectTip = (amount: number) => {
    setShowCustomInput(false);
    if (selectedTip === amount) {
      setSelectedTip(0);
    } else {
      setSelectedTip(amount);
    }
  };

  const handleCustomTipSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const parsed = parseInt(customTipInput, 10);
    if (!isNaN(parsed) && parsed > 0) {
      setSelectedTip(parsed);
      setShowCustomInput(false);
    } else {
      setSelectedTip(0);
    }
  };

  // Fetch user addresses from backend
  const fetchAddresses = async () => {
    if (!isAuthenticated()) {
      setAddresses([]);
      setAddressesLoaded(true);
      return;
    }
    try {
      const res = await api.get<{ success: boolean; addresses: Address[] }>("/user/addresses");
      if (res.data.success && Array.isArray(res.data.addresses)) {
        const fetchedAddrs = res.data.addresses.map((a: any) => ({
          ...a,
          _id: a._id || a.id,
          id: a.id || a._id,
          tag: String(a.tag || "Home").trim() || "Home",
          line1: String(a.line1 || a.street || a.address || "").trim(),
          line2: String(a.line2 || a.landmark || "").trim() || undefined,
          city: String(a.city || "").trim(),
          pincode: String(a.pincode || "").trim(),
        }));
        setAddresses(fetchedAddrs);
        setAddressesLoaded(true);

        if (fetchedAddrs.length === 0) {
          setSelectedAddressId("");
          if (currentLocation?.addressId) {
            clearLocation();
          }
        } else {
          // Re-evaluate with loaded database addresses
          fetchAvailableStores(fetchedAddrs);
        }
      }
    } catch (err) {
      console.warn("Could not fetch addresses:", err);
      setAddressesLoaded(true);
    }
  };

  const handleAddNewAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAddress.line1.trim()) {
      toast.warning("Please enter your house/street address.", "Missing Address");
      return;
    }
    if (!newAddress.city.trim()) {
      toast.warning("Please enter your city.", "Missing City");
      return;
    }
    if (!newAddress.pincode.trim() || newAddress.pincode.length < 6) {
      toast.warning("Please enter a valid 6-digit pincode.", "Invalid Pincode");
      return;
    }

    setIsSavingAddress(true);
    try {
      if (!isAuthenticated()) {
        closeCart();
        window.dispatchEvent(new CustomEvent("open-login"));
        setIsSavingAddress(false);
        return;
      }

      const res = await api.post<{ success: boolean; address?: Address; addresses: Address[] }>("/user/addresses", {
        ...newAddress,
        isDefault: true,
      });

      if (res.data.success && Array.isArray(res.data.addresses)) {
        updateUserInStorage({ addresses: res.data.addresses });
        setAddresses(res.data.addresses);
        setLocationVerification(null);
        const newest = res.data.address || res.data.addresses[res.data.addresses.length - 1];
        const addrId = newest ? (newest._id || (newest as any).id || "") : "";
        if (newest) {
          setSelectedAddressId(addrId);
          selectSavedAddress({
            _id: addrId,
            tag: newest.tag,
            line1: newest.line1,
            line2: newest.line2,
            city: newest.city,
            pincode: newest.pincode,
            lat: (newest as any).lat ?? (newest as any).latitude ?? undefined,
            lng: (newest as any).lng ?? (newest as any).longitude ?? undefined,
            locationPrecision: (newest as any).locationPrecision,
            isApproximate: (newest as any).isApproximate,
            isDefault: newest.isDefault,
          });
        }
        await refreshSavedAddresses(res.data.addresses as any);
        await fetchAvailableStores(res.data.addresses, addrId || undefined);
        setShowAddAddressForm(false);
        if (view === "address") {
          setView("cart");
        }
        setNewAddress({ tag: "Home", line1: "", line2: "", city: "", pincode: "" });
        toast.success("Delivery address saved and selected!", "Address Saved");
      }
    } catch (err: any) {
      console.error("Failed to add address:", err);
      toast.error(err.response?.data?.message || "Failed to save address. Please try again.", "Address Error");
    } finally {
      setIsSavingAddress(false);
    }
  };

  // Shared helper: build effective delivery/pickup address & authoritative coordinates
  const getEffectiveAddressDetails = () => {
    if (fulfillmentType === "pickup") {
      const storeAddr = selectedStore?.address
        ? `Store Pickup: ${selectedStore.name}, ${selectedStore.address}`
        : "Store Pickup: Store Takeaway Counter, Ranchi";
      return {
        addressString: storeAddr,
        lat: undefined as number | undefined,
        lng: undefined as number | undefined,
        pincode: undefined as string | undefined,
        addressId: undefined as string | undefined,
      };
    }

    let addrText = "";
    if (activeAddress?.line1) {
      addrText = activeAddress.line1.includes(activeAddress.city || "Ranchi")
        ? activeAddress.line1
        : [activeAddress.line1, activeAddress.line2, activeAddress.city].filter(Boolean).join(", ");
      if (activeAddress.pincode && !addrText.includes(activeAddress.pincode)) {
        addrText += ` - ${activeAddress.pincode}`;
      }
    }
    if (!addrText && isLiveGps && currentLocation?.fullAddress) {
      addrText = currentLocation.fullAddress;
    }

    // Saved addresses MUST use only their own persisted coordinates (or server-verified address coords, never stale GPS fallback)
    const rawSavedLat = (activeAddress as any)?.lat ?? (activeAddress as any)?.latitude;
    const rawSavedLng = (activeAddress as any)?.lng ?? (activeAddress as any)?.longitude;
    const verifiedServerLat = serverVerified && hasValidCoord(locationVerification?.resolvedLat) ? locationVerification?.resolvedLat : undefined;
    const verifiedServerLng = serverVerified && hasValidCoord(locationVerification?.resolvedLng) ? locationVerification?.resolvedLng : undefined;
    const effectiveLat = isLiveGps
      ? (hasValidCoord(currentLocation?.lat) ? currentLocation.lat : verifiedServerLat)
      : (hasValidCoord(rawSavedLat) ? rawSavedLat : verifiedServerLat);
    const effectiveLng = isLiveGps
      ? (hasValidCoord(currentLocation?.lng) ? currentLocation.lng : verifiedServerLng)
      : (hasValidCoord(rawSavedLng) ? rawSavedLng : verifiedServerLng);

    const rawPin = activeAddress?.pincode || (addrText ? (addrText.match(/\b\d{6}\b/) || [])[0] : undefined);
    const effectivePincode = rawPin ? String(rawPin).replace(/\D/g, "") : undefined;
    const resolvedAddrId = !isLiveGps ? (selectedAddressId || (activeAddress as any)?._id || (activeAddress as any)?.id || undefined) : undefined;

    return {
      addressString: addrText.trim(),
      lat: effectiveLat,
      lng: effectiveLng,
      pincode: effectivePincode,
      addressId: resolvedAddrId && resolvedAddrId !== "loc-selected" ? resolvedAddrId : undefined,
    };
  };

  // Shared fail-closed pre-checkout verification helper
  const validateDeliveryEligibilityBeforeOrder = (): boolean => {
    if (isOutOfDeliveryRadius) {
      toast.warning(
        `We accept delivery orders within ${storeDeliveryRadiusKm} km of our shop. Your location is ${selectedStore?.distanceKm ? `${selectedStore.distanceKm.toFixed(1)} km` : "beyond range"} away. You can switch to Store Pickup!`,
        "Outside Delivery Range"
      );
      return false;
    }

    if (fulfillmentType === "delivery") {
      if (!activeAddress || (!isLiveGps && !selectedAddressId && !activeAddress._id)) {
        toast.warning("Please select or confirm a delivery address before placing your order.", "Address Required");
        openLocationModal();
        return false;
      }

      const details = getEffectiveAddressDetails();
      const hasResolvedCoords = (hasValidCoord(details.lat) && hasValidCoord(details.lng)) || serverVerified;
      if (!hasResolvedCoords || needsLocationConfirmation) {
        toast.warning(
          locationVerification?.message ||
            "Please confirm your exact street delivery address or detect your GPS location before placing your order.",
          "Confirm Delivery Location"
        );
        if (!isLiveGps) {
          setShowAddAddressForm(false);
          setView("address");
        } else {
          openLocationModal();
        }
        return false;
      }
    }

    return true;
  };

  // Proceed from cart to payment view inside drawer
  const handleProceedToPayment = async () => {
    if (!isLoggedIn) {
      closeCart();
      window.dispatchEvent(new CustomEvent("open-login"));
      return;
    }

    if (fulfillmentType === "delivery" && !isLocationSet && !activeAddress) {
      openLocationModal();
      return;
    }

    const outOfStockItem = items.find(isCartItemOutOfStock);
    if (outOfStockItem) {
      toast.error(`"${outOfStockItem.product.name}" is out of stock. Please remove it from your cart before proceeding.`, "Out of Stock");
      return;
    }

    if (selectedStore && selectedStore.isInventoryAvailable === false) {
      toast.error(`Selected store (${selectedStore.name}) is currently out of stock for items in your cart.`, "Store Out of Stock");
      return;
    }

    if (isUnderMinOrder) {
      toast.warning(`Minimum cart order value is ₹${MIN_ORDER_AMOUNT}. Please add ₹${amountForMinOrder} more to proceed.`, "Minimum Order Amount");
      return;
    }

    if (fulfillmentType === "delivery" && isOrderingForSomeoneElse) {
      const cleanReceiver = receiverPhone.replace(/\D/g, "");
      if (cleanReceiver.length !== 10) {
        toast.warning("Please enter a valid 10-digit mobile number for the receiver.", "Receiver Phone Required");
        return;
      }
      if (!receiverName.trim()) {
        toast.warning("Please enter the receiver's name.", "Receiver Name Required");
        return;
      }
    }

    if (!isStoreOperational) {
      toast.error("Our fulfilling store is currently paused and not accepting new orders. Please check back shortly.", "Store Paused");
      return;
    }

    if (fulfillmentType === "delivery") {
      await fetchAddresses();

      // Enforce location selection: cannot proceed if no location or address has been chosen
      if (!isLocationSet && !activeAddress) {
        toast.warning("Please select or detect your delivery location before proceeding to checkout.", "Location Required");
        openLocationModal();
        return;
      }

      if (!activeAddress) {
        toast.warning("Please add a delivery address to proceed.", "Address Required");
        setShowAddAddressForm(true);
        setView("address");
        return;
      }

      if (!validateDeliveryEligibilityBeforeOrder()) {
        return;
      }

      if (!selectedAddressId && activeAddress?._id && activeAddress._id !== "loc-selected") {
        setSelectedAddressId(activeAddress._id);
      }
    } else {
      if (!selectedStoreId && stores.length > 0) {
        const eligible = stores.find((s) => s.isAvailable !== false) || stores[0];
        setSelectedStoreId(eligible.storeId);
      }
    }

    try {
      await fetchPaymentSettings();
      const res = await api.get<{ success: boolean; balance: number }>("/wallet/details");
      if (res.data.success) {
        setWalletBalance(res.data.balance || 0);
      }
    } catch (err) {
      console.warn("Failed to fetch wallet balance:", err);
    }

    try {
      trackEvent("InitiateCheckout", {
        content_ids: items.map((i) => formatMetaCatalogId(i.product.id)),
        content_type: "product",
        currency: "INR",
        value: finalPayable,
        num_items: items.length,
      });
    } catch (e) {
      console.warn("Failed to track InitiateCheckout:", e);
    }

    setView("payment");
  };

  // Final Order Confirmation (Cash on Delivery / Pay at Counter)
  const handleConfirmOrder = async () => {
    if (isPlacingOrder) return;
    if (isUnderMinOrder) {
      toast.warning(`Minimum cart order value is ₹${MIN_ORDER_AMOUNT}. Please add ₹${amountForMinOrder} more to proceed.`, "Minimum Order Amount");
      return;
    }
    if (!validateDeliveryEligibilityBeforeOrder()) return;

    if (fulfillmentType === "delivery" && isOrderingForSomeoneElse) {
      const cleanReceiver = receiverPhone.replace(/\D/g, "");
      if (cleanReceiver.length !== 10) {
        toast.warning("Please enter a valid 10-digit mobile number for the receiver.", "Receiver Phone Required");
        return;
      }
      if (!receiverName.trim()) {
        toast.warning("Please enter the receiver's name.", "Receiver Name Required");
        return;
      }
    }

    if (!isStoreOperational) {
      toast.error("Our fulfilling store is currently paused and not accepting new orders. Please check back shortly.", "Store Paused");
      return;
    }
    if (!checkCustomerName("confirm")) return;
    const outOfStockItem = items.find((i) => i.product.inStock === false);
    if (outOfStockItem) {
      toast.error(`"${outOfStockItem.product.name}" is out of stock. Please remove it from your cart.`, "Out of Stock");
      return;
    }

    setIsPlacingOrder(true);
    try {
      const addrDetails = getEffectiveAddressDetails();
      const orderPayload = {
        items: items.map((i) => ({
          productId: i.product.id,
          name: i.product.name,
          price: i.product.price,
          quantity: i.quantity,
          netWeight: i.selectedWeight,
          image: i.product.image,
        })),
        amount: finalPayable,
        addressId: addrDetails.addressId,
        shippingAddress: addrDetails.addressString,
        address: addrDetails.addressString,
        customerLat: addrDetails.lat,
        customerLng: addrDetails.lng,
        lat: addrDetails.lat,
        lng: addrDetails.lng,
        pincode: addrDetails.pincode,
        pickupMode: fulfillmentType === "pickup",
        storeId: selectedStore?.storeId || "S001",
        deliverySlot: resolvedDeliverySlot,
        expressFee: expressFee,
        tip: effectiveTip,
        deliveryInstruction: (fulfillmentType === "pickup" ? pickupNote : deliveryNote).trim() || undefined,
        receiverPhone: fulfillmentType === "delivery" && isOrderingForSomeoneElse && receiverPhone ? receiverPhone.replace(/\D/g, "").slice(-10) : undefined,
        alternatePhone: fulfillmentType === "delivery" && isOrderingForSomeoneElse && receiverPhone ? receiverPhone.replace(/\D/g, "").slice(-10) : undefined,
        receiverName: fulfillmentType === "delivery" && isOrderingForSomeoneElse && receiverName ? receiverName.trim() : undefined,
        paymentMethod: selectedPayment === "wallet" ? "wallet" : fulfillmentType === "pickup" ? "Pay at Store Counter" : "Cash on Delivery",
        couponCode: appliedCoupon?.code,
        discountAmount: appliedCoupon?.discountValue || 0,
      };

      const res = await api.post<{ success: boolean; order: { orderId: string } }>("/orders", orderPayload);
      if (res.data.success) {
        const placedOrderId = res.data.order?.orderId || "";
        trackEvent("Purchase", {
          content_ids: items.map((i) => formatMetaCatalogId(i.product.id)),
          content_type: "product",
          currency: "INR",
          value: finalPayable,
          num_items: items.length,
          order_id: placedOrderId,
        });
        clearCart();
        closeCart();
        if (typeof window !== "undefined") {
          sessionStorage.setItem("justPlacedOrderId", placedOrderId);
          queueGaPurchase({ transactionId: placedOrderId, value: finalPayable });
        }
        window.location.href = `/dashboard?orderPlaced=true&orderId=${placedOrderId}`;
      }
    } catch (err: any) {
      console.error("Failed to place order:", err);
      toast.error(err.response?.data?.message || "Failed to place order. Please try again.", "Order Failed");
      if (err.response?.data?.requiresLocationConfirmation) {
        if (!isLiveGps) {
          setShowAddAddressForm(false);
          setView("address");
        } else {
          openLocationModal();
        }
      }
    } finally {
      setIsPlacingOrder(false);
    }
  };

  // Razorpay Online Payment
  const handleRazorpayPayment = async () => {
    if (isPlacingOrder) return;
    if (isUnderMinOrder) {
      toast.warning(`Minimum cart order value is ₹${MIN_ORDER_AMOUNT}. Please add ₹${amountForMinOrder} more to proceed.`, "Minimum Order Amount");
      return;
    }
    if (!validateDeliveryEligibilityBeforeOrder()) return;

    if (fulfillmentType === "delivery" && isOrderingForSomeoneElse) {
      const cleanReceiver = receiverPhone.replace(/\D/g, "");
      if (cleanReceiver.length !== 10) {
        toast.warning("Please enter a valid 10-digit mobile number for the receiver.", "Receiver Phone Required");
        return;
      }
      if (!receiverName.trim()) {
        toast.warning("Please enter the receiver's name.", "Receiver Name Required");
        return;
      }
    }

    if (!isStoreOperational) {
      toast.error("Our fulfilling store is currently paused and not accepting new orders. Please check back shortly.", "Store Paused");
      return;
    }
    if (!checkCustomerName("razorpay")) return;
    const outOfStockItem = items.find((i) => i.product.inStock === false);
    if (outOfStockItem) {
      toast.error(`"${outOfStockItem.product.name}" is out of stock. Please remove it from your cart.`, "Out of Stock");
      return;
    }

    setIsPlacingOrder(true);
    try {
      const addrDetails = getEffectiveAddressDetails();
      const orderPayload = {
        items: items.map((i) => ({
          productId: i.product.id,
          name: i.product.name,
          price: i.product.price,
          quantity: i.quantity,
          netWeight: i.selectedWeight,
          image: i.product.image,
        })),
        amount: finalPayable,
        addressId: addrDetails.addressId,
        shippingAddress: addrDetails.addressString,
        address: addrDetails.addressString,
        customerLat: addrDetails.lat,
        customerLng: addrDetails.lng,
        lat: addrDetails.lat,
        lng: addrDetails.lng,
        pincode: addrDetails.pincode,
        pickupMode: fulfillmentType === "pickup",
        storeId: selectedStore?.storeId || "S001",
        storeName: selectedStore?.name || "Central Store",
        deliverySlot: resolvedDeliverySlot,
        expressFee: expressFee,
        tip: effectiveTip,
        deliveryInstruction: (fulfillmentType === "pickup" ? pickupNote : deliveryNote).trim() || undefined,
        receiverPhone: fulfillmentType === "delivery" && isOrderingForSomeoneElse && receiverPhone ? receiverPhone.replace(/\D/g, "").slice(-10) : undefined,
        alternatePhone: fulfillmentType === "delivery" && isOrderingForSomeoneElse && receiverPhone ? receiverPhone.replace(/\D/g, "").slice(-10) : undefined,
        receiverName: fulfillmentType === "delivery" && isOrderingForSomeoneElse && receiverName ? receiverName.trim() : undefined,
        couponCode: appliedCoupon?.code,
        discountAmount: appliedCoupon?.discountValue || 0,
      };

      // Create PayU order params on backend (also validates & reserves limited coupon slots)
      const payuRes = await api.post<{ success: boolean; payuParams: any; payuUrl: string; keyId: string }>("/payment/create-order", {
        amount: finalPayable,
        firstname: getStoredUser()?.name || 'Customer',
        email: getStoredUser()?.email || 'customer@teffes.com',
        phone: getStoredUser()?.phone?.replace(/\D/g, '').slice(-10) || '9999999999',
        couponCode: appliedCoupon?.code,
        itemsSubtotal: subtotal,
        isPickup: fulfillmentType === "pickup",
        deliveryFee: effectiveDeliveryFee,
        storeId: selectedStore?.storeId || "S001",
      });

      if (!payuRes.data.success || !payuRes.data.payuParams) {
        throw new Error('Failed to initiate PayU payment');
      }

      // Store order payload in sessionStorage so /payment/success page can create the order
      sessionStorage.setItem('pendingOrderPayload', JSON.stringify({
        ...orderPayload,
        paymentMethod: 'Online Payment (PayU)',
        paymentStatus: 'Paid',
        transactionId: payuRes.data.payuParams.txnid,
      }));

      trackEvent("InitiateCheckout", {
        content_ids: items.map((i) => formatMetaCatalogId(i.product.id)),
        content_type: "product",
        currency: "INR",
        value: finalPayable,
        num_items: items.length,
      });

      // Redirect to PayU payment page via hidden form POST
      submitPayUForm(payuRes.data.payuParams, payuRes.data.payuUrl);
      // Note: setIsPlacingOrder stays true — page will redirect
    } catch (err: any) {
      console.error("PayU error:", err);
      toast.error(
        err.response?.data?.message || "Payment initiation failed. Please try again or choose Cash on Delivery.",
        "Payment Failed"
      );
      setIsPlacingOrder(false);
    }
  };

  const handleResetAndClose = () => {
    setSelectedTip(0);
    setShowCustomInput(false);
    setView("cart");
    setOrderSummary(null);
    closeCart();
  };

  const handleCloseCart = () => {
    setView("cart");
    setShowAddAddressForm(false);
    closeCart();
  };

  return (
    <>
      {/* Backdrop */}
      <div className="drawer-backdrop" onClick={handleCloseCart} />

      {/* Slide-over Drawer */}
      <div className="cart-drawer" role="dialog" aria-modal="true" aria-label="Shopping Cart">
        {/* ─── VIEW 1: CART / BASKET VIEW ────────────────────────────────────────── */}
        {view === "cart" && (
          <>
            {/* Drawer Header */}
            <div className="px-5 py-4 border-b border-gray-200 flex items-center justify-between bg-white shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-full bg-primary/10 flex items-center justify-center text-primary">
                  <span className="material-symbols-outlined text-[22px]">shopping_bag</span>
                </div>
                <div>
                  <h2 className="font-headline-sm text-on-surface font-extrabold m-0 text-[1.1rem]">My Basket</h2>
                  <span className="font-body-sm text-slate-body text-[12px] block">
                    {totalItemsCount} {totalItemsCount === 1 ? "item" : "items"} from TeFFe&apos;s
                  </span>
                </div>
              </div>
              <button
                onClick={handleCloseCart}
                className="bg-gray-100 hover:bg-gray-200 text-gray-700 w-8 h-8 rounded-full flex items-center justify-center cursor-pointer border-none transition-colors"
                aria-label="Close Cart"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            {items.length === 0 ? (
              /* Empty Cart */
              <div className="flex-1 p-8 flex flex-col items-center justify-center text-center">
                <div className="w-16 h-16 rounded-full bg-surface-container-low flex items-center justify-center text-slate-subtle mb-4">
                  <span className="material-symbols-outlined text-[36px]">shopping_basket</span>
                </div>
                <h3 className="font-headline-sm text-on-surface font-extrabold mb-1">Your basket is empty</h3>
                <p className="font-body-sm text-slate-body max-w-[260px] mb-6 text-[13px]">
                  Explore our freshly cut chicken, tender mutton, freshwater fish, and farm eggs.
                </p>
                <button onClick={handleCloseCart} className="btn btn-primary px-6 py-2.5 rounded-full text-white font-bold">
                  Browse Fresh Cuts
                </button>
              </div>
            ) : (
              <>
                {/* Scrollable Body: Everything scrolls smoothly from top to bottom */}
                <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
                  {/* ─── TOP TABS: DELIVERY VS STORE PICKUP (Scrollable) ─────────────── */}
                  <div className="bg-gray-200/80 p-1 rounded-xl flex items-center gap-1.5 shadow-2xs">
                    {/* Tab 1: Normal Delivery Flow (Auto-selected by default) */}
                    <button
                      type="button"
                      id="tab-delivery-flow"
                      onClick={() => setFulfillmentType("delivery")}
                      className={`flex-1 py-2 px-3 rounded-lg flex items-center justify-center gap-2 font-bold text-[13px] transition-all border-none cursor-pointer ${fulfillmentType === "delivery"
                        ? "bg-white text-primary shadow-xs ring-1 ring-black/5"
                        : "bg-transparent text-slate-body hover:text-on-surface"
                        }`}
                    >
                      <span className="material-symbols-outlined text-[18px]">two_wheeler</span>
                      <span>Home Delivery</span>
                    </button>

                    {/* Tab 2: Store Pickup Flow */}
                    <button
                      type="button"
                      id="tab-pickup-flow"
                      onClick={() => setFulfillmentType("pickup")}
                      className={`flex-1 py-2 px-3 rounded-lg flex items-center justify-center gap-1.5 font-bold text-[13px] transition-all border-none cursor-pointer ${fulfillmentType === "pickup"
                        ? "bg-white text-primary shadow-xs ring-1 ring-black/5"
                        : "bg-transparent text-slate-body hover:text-on-surface"
                        }`}
                    >
                      <span className="material-symbols-outlined text-[18px]">storefront</span>
                      <span>Store Pickup</span>
                    </button>
                  </div>

                  {/* ─── FULFILLMENT BANNER / ADDRESS CARD (Scrollable) ─── */}
                  {fulfillmentType === "delivery" ? (
                    activeAddress ? (
                      /* Delivery Address Block (with CHANGE button and active customer address) */
                      <div className="bg-white p-3.5 rounded-2xl border border-gray-200 shadow-2xs flex items-start gap-3">
                        <span className="material-symbols-outlined text-primary text-[22px] mt-0.5 shrink-0">location_on</span>
                        <div className="flex-1 text-left min-w-0">
                          <div className="flex items-center justify-between">
                            <span className="font-label-badge uppercase text-tertiary font-bold tracking-wider text-[10px]">
                              Deliver to {activeAddress.tag} (90 Mins)
                            </span>
                            <button
                              type="button"
                              onClick={() => openLocationModal()}
                              className="text-primary font-black text-[11.5px] uppercase tracking-wider hover:underline bg-transparent border-none cursor-pointer py-0.5 px-2 rounded-md hover:bg-primary/10 transition-colors"
                            >
                              CHANGE
                            </button>
                          </div>
                          <p className="font-label-md text-on-surface font-semibold text-[13px] leading-tight mt-0.5 truncate">
                            {(activeAddress.line1 || "").includes(activeAddress.city || "")
                              ? (activeAddress.line1 || "")
                              : `${activeAddress.line1 || ""}${activeAddress.line2 ? `, ${activeAddress.line2}` : ""}, ${activeAddress.city || ""}`}
                          </p>
                          <p className="font-body-sm text-slate-body text-[11px] leading-tight mt-0.5 truncate">
                            {activeAddress.pincode ? `Pincode: ${activeAddress.pincode} • ${storeDeliveryRadiusKm}km Delivery Radius` : `${storeDeliveryRadiusKm}km Delivery Radius`}
                          </p>
                        </div>
                      </div>
                    ) : (
                      /* No Saved Address Banner */
                      <div className="bg-primary/5 p-3.5 rounded-2xl border border-primary/20 flex items-center justify-between gap-3 shadow-2xs">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center text-primary shrink-0">
                            <span className="material-symbols-outlined text-[20px]">add_location_alt</span>
                          </div>
                          <div className="min-w-0">
                            <span className="font-label-badge uppercase text-primary font-bold tracking-wider text-[10px] block">
                              Delivery Address Needed
                            </span>
                            <p className="font-label-md text-on-surface font-semibold text-[12px] leading-tight mt-0.5 truncate">
                              Please add a delivery address to order
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => openLocationModal()}
                          className="bg-primary hover:bg-primary-dark text-white font-bold text-[11px] uppercase tracking-wider py-1.5 px-3 rounded-lg border-none cursor-pointer shadow-xs transition-colors shrink-0"
                        >
                          + ADD
                        </button>
                      </div>
                    )
                  ) : (
                    /* Store Pickup Selected Banner */
                    <div className="bg-emerald-50/90 p-3.5 rounded-2xl border border-emerald-200/70 flex items-start gap-3 shadow-2xs">
                      <span className="material-symbols-outlined text-emerald-700 text-[22px] mt-0.5 shrink-0">storefront</span>
                      <div className="flex-1 text-left">
                        <div className="flex items-center justify-between">
                          <span className="font-label-badge uppercase text-emerald-800 font-extrabold tracking-wider text-[10px]">
                            Pickup At Store (Zero Fee)
                          </span>
                          <span className="font-label-badge text-[11px] text-emerald-800 font-black bg-emerald-100 px-2 py-0.5 rounded-full">
                            Ready in 15 mins
                          </span>
                        </div>
                        <p className="font-label-md text-on-surface font-extrabold text-[13px] leading-tight mt-0.5">
                          {selectedStore?.name}
                        </p>
                        <p className="font-body-sm text-slate-body text-[11px] leading-tight mt-0.5">
                          {selectedStore?.address}
                        </p>
                      </div>
                    </div>
                  )}
                  {/* ─── TAB 2 CONTENT: STORE SELECTION LIST (PICKUP) ─── */}
                  {fulfillmentType === "pickup" && (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <div className="font-store-name-sm font-extrabold text-on-surface text-[13.5px] flex items-center gap-1.5">
                          <span className="material-symbols-outlined text-primary text-[18px]">location_searching</span>
                          <span>Select Pickup Store nearby you</span>
                        </div>
                        <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${stores.filter((s) => s.isInventoryAvailable !== false).length > 0 ? "text-emerald-700 bg-emerald-50 border-emerald-200/60" : "text-rose-700 bg-rose-50 border-rose-200"}`}>
                          {stores.filter((s) => s.isInventoryAvailable !== false).length} Available
                        </span>
                      </div>

                      {stores.filter((s) => s.isInventoryAvailable !== false).length === 0 && (
                        <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 text-amber-900 text-xs flex items-start gap-2">
                          <span className="material-symbols-outlined text-amber-700 text-[18px] shrink-0 mt-0.5">storefront</span>
                          <div>
                            <p className="font-bold text-amber-950">No Pickup Stores Available</p>
                            <p className="text-[11px] text-amber-800 mt-0.5">Stores are currently paused or outside operating hours.</p>
                          </div>
                        </div>
                      )}

                      <div className="space-y-2">
                        {stores.map((store, idx) => {
                          const isSelected = store.storeId === selectedStoreId;
                          const isNearest = idx === 0;
                          const isOutOfStock = store.isInventoryAvailable === false;

                          return (
                            <div
                              key={store.storeId}
                              onClick={() => {
                                if (!isOutOfStock) {
                                  setSelectedStoreId(store.storeId);
                                }
                              }}
                              className={`p-3 rounded-2xl border transition-all text-left ${isOutOfStock
                                ? "border-gray-200 bg-gray-50/80 opacity-60 cursor-not-allowed"
                                : isSelected
                                  ? "border-primary bg-crimson-soft shadow-xs ring-1 ring-primary/20 cursor-pointer"
                                  : "border-gray-200 bg-white hover:border-gray-300 hover:bg-gray-50/60 cursor-pointer"
                                }`}
                            >
                              <div className="flex items-start gap-2.5">
                                {/* Radio Indicator */}
                                <div
                                  className={`w-5 h-5 rounded-full border-2 mt-0.5 flex items-center justify-center shrink-0 transition-colors ${isSelected ? "border-primary bg-primary" : "border-gray-300 bg-white"
                                    }`}
                                >
                                  {isSelected && <div className="w-2 h-2 rounded-full bg-white" />}
                                </div>

                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center justify-between gap-1 flex-wrap">
                                    <div className="flex items-center gap-1.5">
                                      <span className="font-store-name-sm font-extrabold text-on-surface text-[13.5px]">
                                        {store.name}
                                      </span>
                                      {/* {isNearest && (
                                        <span className="text-[9.5px] uppercase font-black px-1.5 py-0.2 bg-emerald-700 text-white rounded-full">
                                          Nearest
                                        </span>
                                      )} */}
                                    </div>
                                    {/* {isSelected && (
                                      <span className="text-[10px] uppercase font-black px-1.5 py-0.2 bg-primary text-white rounded-full shrink-0">
                                        Selected
                                      </span>
                                    )} */}
                                  </div>

                                  <p className="font-body-sm text-slate-body text-[11.5px] mt-0.5 leading-snug">
                                    {store.address}
                                  </p>

                                  <div className="flex items-center gap-2 mt-1.5 text-[11px] text-slate-body flex-wrap">
                                    <span
                                      className={`flex items-center gap-1 font-bold ${isOutOfStock ? "text-red-700" : "text-emerald-700"
                                        }`}
                                    >
                                      <span
                                        className={`w-1.5 h-1.5 rounded-full ${isOutOfStock ? "bg-red-600" : "bg-emerald-600 animate-pulse"
                                          }`}
                                      ></span>
                                      <span>{isOutOfStock ? "Out of Stock" : "In Stock • Open"}</span>
                                    </span>
                                    <span>•</span>
                                    <span>{store.timings || "08:00 AM - 08:30 PM"}</span>
                                    {store.distance && (typeof store.distanceKm !== "number" || store.distanceKm < 9000) && activeAddress && (
                                      <>
                                        <span>•</span>
                                        <span className="font-bold text-primary">{store.distance}</span>
                                      </>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Pickup Info Alert */}
                      <div className="p-3 bg-amber-50/80 border border-amber-200/70 rounded-xl flex items-start gap-2.5 text-[11.5px] text-amber-900">
                        <span className="material-symbols-outlined text-amber-600 text-[18px] shrink-0 mt-0.2">schedule</span>
                        <div>
                          <strong>Quick Pickup:</strong> Order will be freshly carved and packaged within <strong>15 minutes</strong>. Collect anytime before 8:30 PM today!
                        </div>
                      </div>
                    </div>
                  )}

                  {/* ─── TAB 1 CONTENT: DELIVERY SPEED SLOTS & FULFILLING STORE HUB ─── */}
                  {fulfillmentType === "delivery" && (
                    <div className="space-y-3">
                      {/* Fulfilling Store Hub Card (Nearest Auto-Selected; User cannot change it) */}
                      <div className="p-3 bg-white rounded-2xl border border-gray-200 shadow-xs space-y-2">
                        <div className="flex items-center justify-between">
                          <div className="font-label-badge uppercase font-bold text-slate-body text-[10.5px] flex items-center gap-1.5">
                            <span className="material-symbols-outlined text-primary text-[16px]">store</span>
                            <span>Fulfilling Hub</span>
                          </div>
                        </div>

                        {/* Selected Store Summary */}
                        {isStoreOperational && selectedStore ? (
                          <div className="flex items-start gap-2.5 p-2.5 bg-slate-50/90 rounded-xl border border-gray-200/80">
                            <span className="material-symbols-outlined text-primary text-[20px] shrink-0 mt-0.5">location_on</span>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between gap-1">
                                <span className="font-store-name-sm font-extrabold text-on-surface text-[13px] truncate">
                                  {selectedStore.name}
                                </span>
                                <span
                                  className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full shrink-0 ${isOutOfDeliveryRadius
                                    ? "text-amber-800 bg-amber-100/90 border border-amber-200"
                                    : selectedStore.isInventoryAvailable !== false
                                      ? "text-emerald-800 bg-emerald-100/90"
                                      : "text-red-700 bg-red-100"
                                    }`}
                                >
                                  {isOutOfDeliveryRadius
                                    ? "Outside Range"
                                    : selectedStore.isInventoryAvailable !== false
                                      ? "Nearest • In Stock"
                                      : "Out of Stock"}
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-body truncate mt-0.5">{selectedStore.address}</p>
                              <div className="flex items-center gap-2 mt-1 text-[11px] text-slate-body">
                                {activeAddress && selectedStore.distance && (typeof selectedStore.distanceKm !== "number" || selectedStore.distanceKm < 9000) ? (
                                  <>
                                    <span className="font-bold text-primary">{selectedStore.distance}</span>
                                    <span>•</span>
                                    <span>{isOutOfDeliveryRadius ? "Beyond 10km delivery range" : "Dispatching to your address"}</span>
                                  </>
                                ) : (
                                  <span>Dispatching to your address</span>
                                )}
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-start gap-2.5 p-3 bg-amber-50/90 rounded-xl border border-amber-200/90 text-amber-950">
                            <span className="material-symbols-outlined text-amber-700 text-[20px] shrink-0 mt-0.5">storefront</span>
                            <div>
                              <p className="font-bold text-[12.5px] text-amber-950 leading-tight">
                                Store Paused / Temporarily Offline
                              </p>
                              <p className="text-[11px] text-amber-800 leading-relaxed mt-1">
                                Our fulfilling store hub is currently paused and not accepting delivery orders. Please check back shortly.
                              </p>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* ─── ORDERING FOR SOMEONE ELSE / ALTERNATE PHONE (DELIVERY ONLY) ─── */}
                      <div className="bg-white rounded-2xl border border-gray-200 p-3.5 space-y-2.5 shadow-2xs">
                        <label className="flex items-center justify-between cursor-pointer select-none">
                          <div className="flex items-center gap-2">
                            <span className="material-symbols-outlined text-primary text-[19px]">contact_phone</span>
                            <div>
                              <span className="font-label-md font-bold text-on-surface text-[13px] block">
                                Ordering for someone else?
                              </span>
                              <span className="text-[11px] text-gray-500 block">
                                Add alternate contact / receiver number
                              </span>
                            </div>
                          </div>
                          <input
                            type="checkbox"
                            checked={isOrderingForSomeoneElse}
                            onChange={(e) => setIsOrderingForSomeoneElse(e.target.checked)}
                            className="w-4 h-4 rounded text-primary focus:ring-primary border-gray-300 cursor-pointer accent-[#91000a]"
                          />
                        </label>

                        {isOrderingForSomeoneElse && (
                          <div className="pt-2 border-t border-gray-100 space-y-2">
                            <div>
                              <label className="block text-[11px] font-bold text-gray-700 mb-1">
                                Receiver Mobile Number <span className="text-red-500">*</span>
                              </label>
                              <div className="flex items-center rounded-xl border border-gray-200 bg-gray-50 px-3 focus-within:border-primary focus-within:bg-white transition-all">
                                <span className="text-xs font-bold text-gray-500 mr-2">+91</span>
                                <input
                                  type="tel"
                                  maxLength={10}
                                  value={receiverPhone}
                                  onChange={(e) => setReceiverPhone(e.target.value.replace(/\D/g, "").slice(0, 10))}
                                  placeholder="10-digit mobile number"
                                  className="w-full py-2 bg-transparent text-xs text-on-surface outline-none font-medium"
                                />
                              </div>
                            </div>
                            <div>
                              <label className="block text-[11px] font-bold text-gray-700 mb-1">
                                Receiver Name <span className="text-red-500">*</span>
                              </label>
                              <input
                                type="text"
                                value={receiverName}
                                onChange={(e) => setReceiverName(e.target.value)}
                                placeholder="Family member / friend's name"
                                className="w-full p-2 bg-gray-50 rounded-xl border border-gray-200 text-xs text-on-surface outline-none focus:border-primary focus:bg-white transition-all"
                              />
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Delivery Speed Slots: After 8 PM Notice or Normal 3 Options */}
                      <div className="p-3 bg-slate-50 rounded-2xl border border-gray-200">
                        {isAfterHours ? (
                          <div className="p-3.5 bg-amber-50/90 rounded-xl border border-amber-200/90 shadow-2xs">
                            <div className="flex items-start gap-3">
                              <div className="w-9 h-9 rounded-full bg-amber-100 flex items-center justify-center text-amber-700 shrink-0 mt-0.5">
                                <span className="material-symbols-outlined text-[20px]">
                                  {isSpecialClosedToday
                                    ? "store"
                                    : isSpecialCutoffPassed
                                      ? "hourglass_bottom"
                                      : isEarlyMorningBefore8AM()
                                        ? "wb_twilight"
                                        : "nightlight"}
                                </span>
                              </div>
                              <div className="flex-1">
                                <h4 className="font-headline-sm font-extrabold text-amber-950 text-[13px] leading-tight">
                                  {holidayDeliveryCtx.bannerHeadline}
                                </h4>
                                <p className="font-body-sm text-amber-900/90 text-[11.5px] leading-relaxed mt-1">
                                  {holidayDeliveryCtx.bannerDescription}
                                </p>
                                <div className="mt-2.5 inline-flex items-center gap-1.5 px-2.5 py-1 bg-emerald-100/90 border border-emerald-200 rounded-lg text-emerald-900 text-[11px] font-bold">
                                  <span className="material-symbols-outlined text-[15px] text-emerald-700">wb_sunny</span>
                                  <span>{holidayDeliveryCtx.badgeText}</span>
                                </div>
                              </div>
                            </div>
                          </div>
                        ) : isPreSpecialOpen ? (
                          <div className="p-3 bg-sky-50 border border-sky-200 rounded-xl flex items-start gap-2.5 text-sky-950 text-xs shadow-2xs">
                            <span className="material-symbols-outlined text-[18px] text-sky-600 mt-0.5 shrink-0">schedule</span>
                            <div className="flex-1">
                              <span className="font-extrabold block text-[12.5px]">Store Opens at {formatTime12(todaySpecial?.openTime)} Today</span>
                              <span className="text-[11px] text-sky-800 block mt-0.5 leading-relaxed">
                                {todaySpecial?.customerNote || `Deliveries will commence once the kitchen opens at ${formatTime12(todaySpecial?.openTime)}.`}
                              </span>
                              <div className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 bg-emerald-100/90 border border-emerald-200 rounded-lg text-emerald-900 text-[11px] font-bold">
                                <span className="material-symbols-outlined text-[15px] text-emerald-700">schedule</span>
                                <span>Scheduled: Delivering Today After {formatTime12(todaySpecial?.openTime)}</span>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <>
                            {/* Live Bad Weather / Rain Surge Alert if enabled by Store Admin */}
                            {storeRainSurgeEnabled && (
                              <div className="mb-2 px-2.5 py-1.5 bg-amber-50 border border-amber-200/90 rounded-xl flex items-center justify-between text-[11px] text-amber-950 font-semibold shadow-xs">
                                <span className="flex items-center gap-1.5">
                                  <span className="material-symbols-outlined text-[16px] text-amber-600">rainy</span>
                                  <span>Bad Weather / Rain Surge Active in your area</span>
                                </span>
                                <span className="font-extrabold text-amber-900">+₹{storeRainSurgeFee}</span>
                              </div>
                            )}

                            <div className="flex items-center justify-between mb-2">
                              <div className="font-label-badge uppercase font-bold text-slate-body text-[10.5px]">
                                Select Delivery Speed (Ranchi Only)
                              </div>
                            </div>

                            {/* 3 Slot Buttons Grid */}
                            <div className="grid grid-cols-3 gap-2">
                              {/* 1. Express Delivery (60 min) */}
                              <button
                                type="button"
                                disabled={!isStoreOperational || !storeExpressEnabled}
                                onClick={() => isStoreOperational && storeExpressEnabled && setSlot("express60")}
                                style={slot === "express60" && isStoreOperational && storeExpressEnabled ? { borderColor: "#91000a", borderWidth: "1.5px" } : undefined}
                                className={`p-2.5 rounded-xl border text-left transition-all flex flex-col justify-between ${!isStoreOperational || !storeExpressEnabled
                                  ? "border-gray-200 bg-gray-100/70 opacity-50 cursor-not-allowed"
                                  : slot === "express60"
                                    ? "border-[#91000a] bg-red-50/60 shadow-xs ring-1 ring-[#91000a]/25 cursor-pointer"
                                    : "border-gray-200 bg-white hover:border-gray-300 cursor-pointer"
                                  }`}
                                title={!isStoreOperational ? "Store is currently paused" : !storeExpressEnabled ? "Express 60-min delivery temporarily paused by store hub" : undefined}
                              >
                                <div className="flex items-center justify-between gap-1">
                                  <span className={`font-bold text-[12px] leading-tight ${!isStoreOperational ? "text-gray-400" : "text-gray-900"}`}>Express</span>
                                  <span className={`text-[9.5px] font-black px-1.5 py-0.5 rounded-md leading-none whitespace-nowrap ${isStoreOperational && storeExpressEnabled ? "bg-amber-100 text-amber-900" : "bg-gray-200 text-gray-500"}`}>
                                    {isStoreOperational && storeExpressEnabled ? `+₹${storeExpressDeliveryFee}` : "Paused"}
                                  </span>
                                </div>
                                <div className="mt-1.5">
                                  <div className={`text-[11px] font-bold leading-tight ${isStoreOperational && storeExpressEnabled ? "text-[#91000a]" : "text-gray-400"}`}>60 Mins</div>
                                  <div className="text-[9.5px] text-gray-500 font-medium leading-tight mt-0.5">
                                    {!isStoreOperational ? "Store Offline" : storeExpressEnabled ? "Priority Rush" : "Kitchen Backlog"}
                                  </div>
                                </div>
                              </button>

                              {/* 2. 90 Min Delivery */}
                              <button
                                type="button"
                                disabled={!isStoreOperational}
                                onClick={() => isStoreOperational && setSlot("standard90")}
                                style={slot === "standard90" && isStoreOperational ? { borderColor: "#91000a", borderWidth: "1.5px" } : undefined}
                                className={`p-2.5 rounded-xl border text-left transition-all flex flex-col justify-between ${!isStoreOperational
                                  ? "border-gray-200 bg-gray-100/70 opacity-50 cursor-not-allowed"
                                  : slot === "standard90"
                                    ? "border-[#91000a] bg-red-50/60 shadow-xs ring-1 ring-[#91000a]/25 cursor-pointer"
                                    : "border-gray-200 bg-white hover:border-gray-300 cursor-pointer"
                                  }`}
                                title={!isStoreOperational ? "Store is currently paused" : undefined}
                              >
                                <div className="flex items-center justify-between gap-1">
                                  <span className={`font-bold text-[12px] leading-tight ${!isStoreOperational ? "text-gray-400" : "text-gray-900"}`}>90 Min</span>
                                  <span className={`text-[9.5px] font-bold px-1.5 py-0.5 rounded-md leading-none whitespace-nowrap ${isStoreOperational ? "text-emerald-800 bg-emerald-100/70" : "bg-gray-200 text-gray-500"}`}>
                                    {isStoreOperational ? "Free" : "Paused"}
                                  </span>
                                </div>
                                <div className="mt-1.5">
                                  <div className={`text-[11px] font-bold leading-tight ${isStoreOperational ? "text-gray-900" : "text-gray-400"}`}>Fresh Cut</div>
                                  <div className="text-[9.5px] text-gray-500 font-medium leading-tight mt-0.5">
                                    {!isStoreOperational ? "Store Offline" : "Standard"}
                                  </div>
                                </div>
                              </button>

                              {/* 3. Custom Delivery */}
                              <button
                                type="button"
                                disabled={!isStoreOperational || allCustomSlotsPassed}
                                onClick={() => isStoreOperational && !allCustomSlotsPassed && setSlot("custom")}
                                style={slot === "custom" && isStoreOperational && !allCustomSlotsPassed ? { borderColor: "#91000a", borderWidth: "1.5px" } : undefined}
                                className={`p-2.5 rounded-xl border text-left transition-all flex flex-col justify-between ${!isStoreOperational || allCustomSlotsPassed
                                  ? "border-gray-200 bg-gray-100/70 opacity-50 cursor-not-allowed"
                                  : slot === "custom"
                                    ? "border-[#91000a] bg-red-50/60 shadow-xs ring-1 ring-[#91000a]/25 cursor-pointer"
                                    : "border-gray-200 bg-white hover:border-gray-300 cursor-pointer"
                                  }`}
                                title={!isStoreOperational ? "Store is currently paused" : allCustomSlotsPassed ? "All today's custom hourly slots have passed — please choose 90 Min or Express" : undefined}
                              >
                                <div className="flex items-center justify-between gap-1">
                                  <span className={`font-bold text-[12px] leading-tight ${!isStoreOperational || allCustomSlotsPassed ? "text-gray-400" : "text-gray-900"}`}>Custom</span>
                                  <span className={`text-[9.5px] font-bold px-1.5 py-0.5 rounded-md leading-none whitespace-nowrap ${!isStoreOperational ? "bg-gray-200 text-gray-500" : allCustomSlotsPassed ? "bg-gray-200 text-gray-600" : "text-sky-800 bg-sky-100/70"}`}>
                                    {!isStoreOperational ? "Paused" : allCustomSlotsPassed ? "Closed" : "Free"}
                                  </span>
                                </div>
                                <div className="mt-1.5">
                                  <div className={`text-[11px] font-bold leading-tight ${!isStoreOperational || allCustomSlotsPassed ? "text-gray-400" : "text-sky-900"}`}>
                                    {allCustomSlotsPassed ? "Slots Over" : "Choose"}
                                  </div>
                                  <div className="text-[9.5px] text-gray-500 font-medium leading-tight mt-0.5">
                                    {!isStoreOperational ? "Store Offline" : allCustomSlotsPassed ? "Use 90 Min" : "8 AM - 8 PM"}
                                  </div>
                                </div>
                              </button>
                            </div>

                            {!isStoreOperational && (
                              <p className="text-[11px] text-rose-700 font-semibold mt-2 flex items-center gap-1.5">
                                <span className="material-symbols-outlined text-[15px]">pause_circle</span>
                                <span>Delivery speeds disabled — store hub is currently paused / offline.</span>
                              </p>
                            )}

                            {/* Custom Delivery Dropdown when Custom is selected and slots are available */}
                            {slot === "custom" && !allCustomSlotsPassed && (
                              <div className="mt-3 pt-2.5 border-t border-gray-200/80">
                                <label className="block text-[11px] font-bold text-slate-700 mb-1.5 flex items-center justify-between">
                                  <span>Select 1-Hour Time Slot (8:00 AM – 8:00 PM):</span>
                                  <span className="text-[10px] text-slate-400 font-normal">Past hours disabled</span>
                                </label>
                                <div className="relative">
                                  <select
                                    value={customSlotTime}
                                    onChange={(e) => setCustomSlotTime(e.target.value)}
                                    className="w-full py-2 pl-3 pr-8 text-[12px] font-semibold bg-white border border-gray-300 rounded-xl outline-none focus:border-primary text-gray-900 shadow-2xs cursor-pointer appearance-none"
                                  >
                                    {hourlySlots.map((s) => (
                                      <option
                                        key={s.label}
                                        value={s.label}
                                        disabled={s.isPassed}
                                        className={s.isPassed ? "text-gray-400 bg-gray-50" : "text-gray-900 font-medium"}
                                      >
                                        {s.label} {s.isPassed ? "— (Passed)" : "• Available"}
                                      </option>
                                    ))}
                                  </select>
                                  <span className="material-symbols-outlined absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none text-gray-400 text-[18px]">
                                    expand_more
                                  </span>
                                </div>
                                {customSlotTime && (
                                  <p className="text-[10.5px] text-sky-700 font-medium mt-1 flex items-center gap-1">
                                    <span className="material-symbols-outlined text-[13px]">check_circle</span>
                                    <span>Order will be delivered during <strong>{customSlotTime}</strong></span>
                                  </p>
                                )}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  )}

                  {/* ─── ITEMS LIST (Shared by both flows) ─── */}
                  <div className="space-y-3">
                    <div className="font-label-md font-bold text-on-surface text-[13px] flex items-center justify-between">
                      <span>Selected Items</span>
                      <span className="text-slate-body text-[12px] font-normal">{totalItemsCount} {totalItemsCount === 1 ? "item" : "items"}</span>
                    </div>
                    {items.map((item) => {
                      const isItemOutOfStock = isCartItemOutOfStock(item);

                      return (
                        <div
                          key={item.product.id}
                          className={`flex gap-3 pb-3 border-b border-gray-100 items-start transition-all ${isItemOutOfStock ? "bg-red-50/50 p-2.5 rounded-2xl border border-red-200/80" : ""
                            }`}
                        >
                          <div className="relative w-16 h-16 rounded-xl overflow-hidden shrink-0 bg-gray-100 border border-gray-200/60">
                            <img
                              src={item.product.image}
                              alt={item.product.name}
                              className={`w-full h-full object-cover ${isItemOutOfStock ? "opacity-60 grayscale-[50%]" : ""}`}
                            />
                            {isItemOutOfStock && (
                              <div className="absolute inset-0 bg-red-950/70 flex items-center justify-center p-0.5">
                                <span className="text-[8.5px] font-black text-white text-center leading-tight uppercase tracking-wider">Out of Stock</span>
                              </div>
                            )}
                          </div>

                          <div className="flex-1 min-w-0">
                            <div className="flex items-start justify-between gap-2">
                              <h4 className={`font-store-name-sm font-bold text-[13.5px] leading-snug line-clamp-1 ${isItemOutOfStock ? "text-gray-500 line-through decoration-red-500/80" : "text-on-surface"
                                }`}>
                                {item.product.name}
                              </h4>
                              <button
                                onClick={() => removeFromCart(item.product.id)}
                                className={`transition-all border-none cursor-pointer p-1 rounded-lg flex items-center justify-center ${isItemOutOfStock
                                  ? "text-red-600 bg-red-100 hover:bg-red-200 ring-1 ring-red-300"
                                  : "text-gray-400 hover:text-error bg-transparent"
                                  }`}
                                title="Remove item"
                                aria-label="Remove item"
                              >
                                <span className="material-symbols-outlined text-[17px]">delete</span>
                              </button>
                            </div>

                            <div className="font-body-sm text-slate-body text-[11.5px] mb-2 mt-0.5">
                              {item.selectedWeight} {item.product.cutType ? `• ${item.product.cutType}` : ""}
                            </div>

                            <div className="flex items-center justify-between">
                              <div className="flex items-baseline gap-1.5">
                                <span className={`font-headline-sm font-extrabold text-[14px] ${isItemOutOfStock ? "text-gray-400" : "text-primary"}`}>
                                  ₹{item.product.price * item.quantity}
                                </span>
                                {item.product.originalPrice > item.product.price && (
                                  <span className="font-body-sm text-slate-subtle line-through decoration-primary [text-decoration-color:#800020] decoration-[1.5px] text-[11px]">
                                    ₹{item.product.originalPrice * item.quantity}
                                  </span>
                                )}
                              </div>

                              {/* Spaced Quantity Stepper */}
                              <div className={`flex items-center rounded-full px-1 py-0.5 border ${isItemOutOfStock ? "bg-gray-100 border-gray-200 opacity-40 cursor-not-allowed" : "bg-gray-100/90 border-gray-200"
                                }`}>
                                <button
                                  type="button"
                                  disabled={isItemOutOfStock}
                                  className={`w-7 h-7 rounded-full flex items-center justify-center transition-all shadow-xs border-none font-bold text-base ${isItemOutOfStock ? "bg-gray-200 text-gray-400 cursor-not-allowed" : "bg-white hover:bg-primary hover:text-white text-gray-700 cursor-pointer"
                                    }`}
                                  onClick={() => !isItemOutOfStock && updateQuantity(item.product.id, item.quantity - 1)}
                                  aria-label="Decrease quantity"
                                >
                                  −
                                </button>
                                <span className="px-3 font-extrabold text-sm text-gray-900 min-w-[24px] text-center">
                                  {item.quantity}
                                </span>
                                <button
                                  type="button"
                                  disabled={isItemOutOfStock}
                                  className={`w-7 h-7 rounded-full flex items-center justify-center transition-all shadow-xs border-none font-bold text-base ${isItemOutOfStock ? "bg-gray-200 text-gray-400 cursor-not-allowed" : "bg-white hover:bg-primary hover:text-white text-gray-700 cursor-pointer"
                                    }`}
                                  onClick={() => !isItemOutOfStock && updateQuantity(item.product.id, item.quantity + 1)}
                                  aria-label="Increase quantity"
                                >
                                  +
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* ─── CROSS-SELLING SECTION (Recipe Essentials & Add-ons) ─── */}
                  <div className="bg-gradient-to-r from-amber-50/70 via-orange-50/30 to-amber-50/70 border border-amber-200/80 rounded-2xl p-3.5 shadow-2xs">
                    <div className="flex items-center justify-between mb-2.5">
                      <div className="flex items-center gap-1.5">
                        <span className="material-symbols-outlined text-amber-700 text-[18px]">shopping_basket</span>
                        <span className="font-store-name-sm font-extrabold text-on-surface text-[13px] tracking-tight">
                          Add Cooking Essentials
                        </span>
                      </div>
                      <span className="text-[10px] font-bold text-amber-900 bg-amber-100/90 px-2 py-0.5 rounded-full">
                        Recipe Add-ons
                      </span>
                    </div>

                    {isLoadingCrossSell ? (
                      <div className="py-4 text-center text-xs text-slate-body flex items-center justify-center gap-2">
                        <span className="inline-block w-3.5 h-3.5 border-2 border-amber-600 border-t-transparent rounded-full animate-spin" />
                        <span>Loading cooking essentials…</span>
                      </div>
                    ) : crossSellItems && crossSellItems.length > 0 ? (
                      /* Horizontal Compact Scroll Strip */
                      <div className="flex gap-2.5 overflow-x-auto pb-1.5 pt-0.5 scrollbar-thin scrollbar-thumb-gray-200">
                        {crossSellItems.map((cs) => {
                          const qty = getItemQuantity(cs.id);
                          return (
                            <div
                              key={cs.id}
                              className="w-[124px] shrink-0 bg-white rounded-xl border border-gray-200/80 p-2 flex flex-col justify-between shadow-2xs hover:shadow-xs transition-all"
                            >
                              <div className="relative w-full h-[72px] rounded-lg overflow-hidden bg-white mb-1.5 border border-gray-100 flex items-center justify-center p-1">
                                <img
                                  src={cs.image}
                                  alt={cs.name}
                                  className="w-full h-full object-contain"
                                  loading="lazy"
                                />
                              </div>

                              <div className="mb-2">
                                <h5 className="font-bold text-gray-900 text-[11.5px] leading-tight line-clamp-1" title={cs.name}>
                                  {cs.name}
                                </h5>
                                <div className="flex items-center gap-1.5 mt-0.5">
                                  <span className="font-extrabold text-primary text-[12px]">₹{cs.price}</span>
                                  {cs.originalPrice && cs.originalPrice > cs.price && (
                                    <span className="line-through text-gray-400 text-[10px]">₹{cs.originalPrice}</span>
                                  )}
                                </div>
                              </div>

                              {/* Action: + Add or Disabled Added Button */}
                              {qty > 0 ? (
                                <button
                                  type="button"
                                  disabled
                                  className="w-full py-1 px-2 rounded-lg font-bold text-[11.5px] cursor-not-allowed flex items-center justify-center gap-1 bg-gray-100 text-gray-500 border border-gray-200 select-none shadow-2xs opacity-90"
                                  title="Item already in cart. Manage quantity in the cart list above."
                                >
                                  <span className="material-symbols-outlined text-[13px] text-emerald-600 font-bold">check</span>
                                  <span className="tracking-wide text-gray-600">Added</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleAddCrossSell(cs)}
                                  className="btn-hover-fill w-full py-1 px-2 rounded-lg font-bold text-[11.5px] cursor-pointer flex items-center justify-center gap-1 shadow-xs active:scale-[0.98] select-none touch-manipulation transition-all"
                                >
                                  <span className="material-symbols-outlined text-[13px]">add_shopping_cart</span>
                                  <span className="tracking-wide">+ ADD</span>
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="py-3 px-3 text-center bg-white/70 rounded-xl border border-dashed border-amber-200/80">
                        <div className="flex items-center justify-center gap-1.5 text-amber-900/80 text-[12px] font-medium">
                          <span className="material-symbols-outlined text-[16px] text-amber-700">inventory_2</span>
                          <span>No add-on products available at the moment</span>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* ─── TIP FOR RIDER & INSTRUCTIONS (Delivery Flow) ─── */}
                  {fulfillmentType === "delivery" ? (
                    <div className="bg-white rounded-2xl border border-gray-200 p-3.5 space-y-3 shadow-2xs">
                      {/* Tip for Rider */}
                      <div>
                        <div className="flex items-center justify-between">
                          <h4 className="font-store-name-sm font-extrabold text-on-surface text-[13.5px]">
                            Tip for Rider
                          </h4>
                          {selectedTip > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedTip(0);
                                setShowCustomInput(false);
                              }}
                              className="text-primary text-[11px] hover:underline font-bold bg-transparent border-none cursor-pointer"
                            >
                              Clear Tip
                            </button>
                          )}
                        </div>
                        <p className="text-slate-body text-[11px] mt-0.5">
                          100% of this tip goes to your delivery partner.
                        </p>

                        {/* 4 Selectable Options (10, 35, 50, Custom) */}
                        <div className="grid grid-cols-4 gap-2 mt-2.5">
                          {/* Option 10 */}
                          <button
                            type="button"
                            onClick={() => handleSelectTip(10)}
                            className={`py-2 px-1 rounded-xl flex items-center justify-center transition-all border cursor-pointer ${selectedTip === 10 && !showCustomInput
                              ? "bg-primary/5 border-primary ring-1 ring-primary/20 text-primary font-black"
                              : "bg-slate-50/90 hover:bg-slate-100 border-gray-200 text-on-surface font-bold"
                              }`}
                          >
                            <span className="text-[13px]">₹10</span>
                          </button>

                          {/* Option 35 */}
                          <button
                            type="button"
                            onClick={() => handleSelectTip(35)}
                            className={`py-2 px-1 rounded-xl flex items-center justify-center transition-all border cursor-pointer ${selectedTip === 35 && !showCustomInput
                              ? "bg-primary/5 border-primary ring-1 ring-primary/20 text-primary font-black"
                              : "bg-slate-50/90 hover:bg-slate-100 border-gray-200 text-on-surface font-bold"
                              }`}
                          >
                            <span className="text-[13px]">₹35</span>
                          </button>

                          {/* Option 50 */}
                          <button
                            type="button"
                            onClick={() => handleSelectTip(50)}
                            className={`py-2 px-1 rounded-xl flex items-center justify-center transition-all border cursor-pointer ${selectedTip === 50 && !showCustomInput
                              ? "bg-primary/5 border-primary ring-1 ring-primary/20 text-primary font-black"
                              : "bg-slate-50/90 hover:bg-slate-100 border-gray-200 text-on-surface font-bold"
                              }`}
                          >
                            <span className="text-[13px]">₹50</span>
                          </button>

                          {/* Option Custom */}
                          <button
                            type="button"
                            onClick={() => setShowCustomInput((prev) => !prev)}
                            className={`py-2 px-1 rounded-xl flex items-center justify-center transition-all border cursor-pointer ${showCustomInput || (selectedTip > 0 && selectedTip !== 10 && selectedTip !== 35 && selectedTip !== 50)
                              ? "bg-primary/5 border-primary ring-1 ring-primary/20 text-primary font-black"
                              : "bg-slate-50/90 hover:bg-slate-100 border-gray-200 text-on-surface font-bold"
                              }`}
                          >
                            <span className="text-[12.5px]">
                              {selectedTip > 0 && selectedTip !== 10 && selectedTip !== 35 && selectedTip !== 50
                                ? `₹${selectedTip}`
                                : "Custom"}
                            </span>
                          </button>
                        </div>

                        {/* Custom Input Field */}
                        {showCustomInput && (
                          <form
                            onSubmit={handleCustomTipSubmit}
                            className="mt-2.5 flex items-center gap-2 bg-slate-50/80 p-2 rounded-xl border border-primary/40 shadow-xs"
                          >
                            <span className="text-gray-500 font-bold text-xs pl-1">₹</span>
                            <input
                              type="number"
                              min="1"
                              max="1000"
                              autoFocus
                              placeholder="Enter amount (e.g. 25)"
                              value={customTipInput}
                              onChange={(e) => setCustomTipInput(e.target.value)}
                              className="flex-1 py-1 px-1 text-xs font-bold text-on-surface outline-none border-none bg-transparent"
                            />
                            <button
                              type="submit"
                              className="bg-primary text-white text-xs font-bold px-3 py-1.5 rounded-lg border-none cursor-pointer hover:bg-primary-dark transition-colors"
                            >
                              Add
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setShowCustomInput(false);
                                if (![10, 35, 50].includes(selectedTip)) {
                                  setSelectedTip(0);
                                }
                              }}
                              className="text-gray-400 hover:text-gray-600 border-none bg-transparent cursor-pointer text-xs px-1"
                            >
                              ✕
                            </button>
                          </form>
                        )}
                      </div>

                      {/* Instructions */}
                      <div className="pt-2 border-t border-gray-100">
                        <h4 className="font-store-name-sm font-extrabold text-on-surface text-[13.5px] mb-1.5">
                          Instructions
                        </h4>
                        <input
                          type="text"
                          value={deliveryNote}
                          onChange={(e) => setDeliveryNote(e.target.value)}
                          placeholder="E.g. Leave at door, Don't ring bell"
                          className="w-full px-3 py-2 bg-slate-50/80 rounded-xl border border-gray-200 text-xs text-on-surface outline-none focus:border-primary focus:bg-white transition-all placeholder:text-gray-400"
                        />
                      </div>
                    </div>
                  ) : (
                    /* ─── STORE PICKUP NOTES BOX (Only in Store Pickup Flow) ─── */
                    <div className="bg-white rounded-2xl border border-gray-200 p-3.5 space-y-2 shadow-2xs">
                      <div className="flex items-center gap-1.5 font-label-md font-bold text-on-surface text-[12.5px]">
                        <span className="material-symbols-outlined text-primary text-[18px]">edit_note</span>
                        <span>Pickup Instructions / Notes (Optional)</span>
                      </div>
                      <input
                        type="text"
                        value={pickupNote}
                        onChange={(e) => setPickupNote(e.target.value)}
                        placeholder="e.g. Keep marinated separately / Pack in double bag"
                        className="w-full p-2.5 bg-gray-50 rounded-xl border border-gray-200 text-xs text-on-surface outline-none focus:border-primary focus:bg-white transition-all"
                      />
                      <div className="text-[11px] text-slate-body flex items-center gap-1">
                        <span className="material-symbols-outlined text-[15px] text-emerald-600">verified</span>
                        <span>Your order will be packed and ready to collect at the counter!</span>
                      </div>
                    </div>
                  )}

                  {/* ─── COLLAPSIBLE COUPON / PROMO SECTION (Below instructions, inside scrollable area) ─── */}
                  <div className="bg-white rounded-2xl border border-gray-200 shadow-2xs overflow-hidden transition-all">
                    {/* Collapsible Header Button */}
                    <button
                      type="button"
                      onClick={() => setIsCouponsExpanded((prev) => !prev)}
                      className="w-full p-3.5 flex items-center justify-between gap-3 text-left bg-transparent border-none cursor-pointer hover:bg-gray-50/70 transition-colors"
                      aria-expanded={isCouponsExpanded}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${appliedCoupon
                          ? "bg-emerald-100 text-emerald-700"
                          : "bg-primary/10 text-primary"
                          }`}>
                          <span className="material-symbols-outlined text-[18px]">
                            {appliedCoupon ? "check_circle" : "sell"}
                          </span>
                        </div>
                        <div className="min-w-0">
                          {appliedCoupon ? (
                            <div>
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-extrabold text-[12.5px] text-emerald-900 font-headline-sm">
                                  {appliedCoupon.code} Applied
                                </span>
                                <span className="text-[10px] bg-emerald-100 text-emerald-800 font-black px-1.5 py-0.2 rounded">
                                  SAVING ₹{appliedCoupon.discountAmount}
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-500 font-medium truncate mt-0.5">
                                {appliedCoupon.description || "Coupon discount applied to order"}
                              </p>
                            </div>
                          ) : (
                            <div>
                              <span className="font-store-name-sm font-extrabold text-on-surface text-[13px] block">
                                Apply Coupon / Promo Code
                              </span>
                              <p className="font-body-sm text-slate-body text-[11px] mt-0.5">
                                {availableCoupons.length > 0
                                  ? `${availableCoupons.length} offers available to save more`
                                  : "Tap to enter promo code"}
                              </p>
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {appliedCoupon && !isCouponsExpanded && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeCoupon();
                            }}
                            className="text-[11px] font-bold text-red-600 hover:text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 px-2 py-1 rounded-md transition-colors cursor-pointer"
                          >
                            Remove
                          </button>
                        )}
                        <span className={`material-symbols-outlined text-[20px] text-slate-400 transition-transform duration-200 ${isCouponsExpanded ? "rotate-90 text-primary" : ""
                          }`}>
                          chevron_right
                        </span>
                      </div>
                    </button>

                    {/* Collapsible Content Body */}
                    {isCouponsExpanded && (
                      <div className="px-3.5 pb-3.5 pt-1 border-t border-gray-100 space-y-3">
                        {appliedCoupon ? (
                          /* Full Applied Coupon Card inside expanded view */
                          <div className="bg-gradient-to-r from-emerald-50 to-teal-50 border border-emerald-200 rounded-xl p-3 flex items-center justify-between gap-3 shadow-2xs">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-black text-emerald-900 text-[13px] tracking-wide font-headline-sm">
                                  {appliedCoupon.code}
                                </span>
                                <span className="text-[10px] bg-emerald-200 text-emerald-900 font-extrabold px-1.5 py-0.5 rounded">
                                  APPLIED
                                </span>
                              </div>
                              <div className="text-[11px] text-emerald-800 font-medium mt-0.5 truncate">
                                {appliedCoupon.description || `Discount: -₹${appliedCoupon.discountAmount}`}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="text-emerald-700 font-black text-[13px]">
                                -₹{appliedCoupon.discountAmount}
                              </span>
                              <button
                                type="button"
                                onClick={removeCoupon}
                                className="text-[11px] font-bold text-red-600 hover:text-red-700 bg-white hover:bg-red-50 border border-red-200 px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer"
                              >
                                Remove
                              </button>
                            </div>
                          </div>
                        ) : (
                          /* Coupon Input Field */
                          <div className="space-y-2">
                            <div className="flex items-center gap-2">
                              <input
                                type="text"
                                placeholder="Enter Promo Code (e.g. MEAT25)"
                                value={inputCouponCode}
                                onChange={(e) => setInputCouponCode(e.target.value.toUpperCase())}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    handleApplyCoupon();
                                  }
                                }}
                                className="flex-1 p-2.5 rounded-xl border border-gray-300 text-[12.5px] font-bold text-gray-800 uppercase focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/20"
                              />
                              <button
                                type="button"
                                onClick={() => handleApplyCoupon()}
                                disabled={!inputCouponCode.trim() || isApplyingCoupon}
                                className="bg-primary hover:bg-primary-dark text-white border border-primary rounded-xl px-4 py-2.5 font-bold text-[12.5px] transition-colors cursor-pointer disabled:opacity-50"
                              >
                                {isApplyingCoupon ? "Checking…" : "Apply"}
                              </button>
                            </div>

                            {couponError && (
                              <div className="text-red-500 text-[11px] font-bold flex items-center gap-1">
                                <span className="material-symbols-outlined text-[14px]">error</span>
                                <span>{couponError}</span>
                              </div>
                            )}
                          </div>
                        )}

                        {/* Available Coupons list */}
                        {!appliedCoupon && availableCoupons.length > 0 && (
                          <div className="pt-2 border-t border-dashed border-gray-200">
                            <div className="text-[10.5px] font-extrabold text-slate-500 uppercase tracking-wider mb-2">
                              Available Offers
                            </div>
                            <div className="flex flex-col gap-2 max-h-48 overflow-y-auto pr-1">
                              {availableCoupons.map((c) => {
                                const isPercent = c.discountType === "percentage";
                                const desc = c.description || c.discount || `${c.discountValue}${isPercent ? "% OFF" : "₹ OFF"}`;
                                const minOrder = c.minOrderAmount !== undefined ? c.minOrderAmount : (c.minOrder || 0);

                                return (
                                  <div
                                    key={c.code || c.id}
                                    className="flex items-center justify-between bg-slate-50 border border-slate-200/80 rounded-xl p-2.5 gap-2 hover:bg-slate-100/60 transition-colors"
                                  >
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <span className="font-extrabold text-[12px] text-gray-800 tracking-wide font-headline-sm">
                                          {c.code}
                                        </span>
                                        {c.isSuperOffer && (
                                          <span className="text-[9.5px] bg-amber-100 text-amber-900 font-black px-1.5 py-0.2 rounded">
                                            SUPER OFFER
                                          </span>
                                        )}
                                        {c.firstOrderOnly && (
                                          <span className="text-[9.5px] bg-indigo-100 text-indigo-900 font-black px-1.5 py-0.2 rounded">
                                            1ST ORDER
                                          </span>
                                        )}
                                      </div>
                                      <div className="text-[11px] text-gray-500 mt-0.5 truncate">
                                        {desc} · Min order ₹{minOrder}
                                      </div>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => handleApplyCoupon(c.code)}
                                      disabled={isApplyingCoupon}
                                      className="bg-white hover:bg-emerald-50 text-emerald-700 hover:text-emerald-800 border border-emerald-300 font-extrabold text-[11px] px-3 py-1.5 rounded-lg transition-colors shrink-0 cursor-pointer"
                                    >
                                      Claim
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* ─── BILL SUMMARY (Scrollable inside cart) ────────────────────────── */}
                    <div className="rounded-2xl border border-gray-200/80 bg-white p-4 shadow-2xs mt-2">
                      <h4 className="font-store-name-sm font-extrabold text-on-surface text-sm mb-3">Bill Details</h4>
                      <div className="flex flex-col gap-2 font-body-sm text-[13px]">
                        <div className="flex justify-between text-slate-body">
                          <span>Item Total</span>
                          <span>₹{subtotal}</span>
                        </div>

                        {/* Delivery Fee or Store Pickup Free indicator */}
                        {fulfillmentType === "delivery" ? (
                          <>
                            <div className="flex justify-between text-slate-body">
                              <span>Delivery Fee</span>
                              <span>
                                {effectiveDeliveryFee === 0 ? (
                                  <strong className="text-tertiary">Free</strong>
                                ) : (
                                  `₹${effectiveDeliveryFee}`
                                )}
                              </span>
                            </div>
                            {effectiveDeliveryFee > 0 && (
                              <div className="text-[11.5px] text-primary font-medium">
                                Add ₹{amountForFreeDelivery} more for FREE delivery
                              </div>
                            )}
                            {selectedTip > 0 && (
                              <div className="flex justify-between text-[#0284c7] font-semibold">
                                <span className="flex items-center gap-1">
                                  <span>Delivery Partner Tip</span>
                                  <span className="text-[11px] bg-sky-100 text-sky-800 px-1.5 py-0.2 rounded">100% to partner</span>
                                </span>
                                <span>₹{selectedTip}</span>
                              </div>
                            )}
                            {expressFee > 0 && (
                              <div className="flex justify-between text-slate-body">
                                <span>Express 60-Min Priority Delivery</span>
                                <span>+₹{expressFee}</span>
                              </div>
                            )}
                            {rainSurgeFee > 0 && (
                              <div className="flex justify-between items-center text-amber-900 bg-amber-50/80 px-2 py-1 rounded font-semibold text-xs border border-amber-200/60">
                                <span className="flex items-center gap-1">
                                  <span className="material-symbols-outlined text-[15px] text-amber-700">rainy</span>
                                  <span>Bad Weather / Rain Surge</span>
                                </span>
                                <span>+₹{rainSurgeFee}</span>
                              </div>
                            )}
                          </>
                        ) : (
                          <></>
                        )}

                        <div className="flex justify-between text-slate-body">
                          <span>Hygienic Temperature-Controlled Packing</span>
                          <strong className="text-tertiary">Free</strong>
                        </div>

                        {discountAmount > 0 && (
                          <div className="flex justify-between text-emerald-700 font-bold bg-emerald-50 px-2 py-1 rounded-md">
                            <span className="flex items-center gap-1">
                              <span className="material-symbols-outlined text-[15px]">local_offer</span>
                              <span>Coupon Discount {appliedCoupon ? `(${appliedCoupon.code})` : ""}</span>
                            </span>
                            <span>-₹{discountAmount}</span>
                          </div>
                        )}

                        <div className="flex justify-between pt-2.5 border-t border-dashed border-gray-200 font-headline-sm font-extrabold text-on-surface text-[15px]">
                          <span>To Pay</span>
                          <span className="text-primary font-black text-[17px]">₹{finalPayable}</span>
                        </div>

                        {/* Delivery Timing Confirmation Line */}
                        {fulfillmentType === "delivery" && isStoreOperational && (
                          <div className="mt-1 px-3 py-1.5 rounded-xl bg-[#faf8f5] border border-[#ede8e0] flex items-center justify-between text-xs text-[#524538]">
                            <span className="flex items-center gap-1.5 font-bold text-gray-700">
                              <span className="material-symbols-outlined text-[16px] text-primary">schedule</span>
                              <span>Delivery Timing:</span>
                            </span>
                            <span className="font-extrabold text-[#941717]">{resolvedDeliverySlot}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* ─── STICKY BOTTOM CHECKOUT FOOTER (Always visible at bottom of drawer) ─── */}
                <div className="bg-white/95 backdrop-blur-md px-5 py-3 border-t border-gray-200/90 shadow-[0_-4px_16px_rgba(0,0,0,0.06)] shrink-0 space-y-2">
                  {/* Location Confirmation Required Warning Banner */}
                  {needsLocationConfirmation && !isOutOfDeliveryRadius && (
                    <div className="bg-amber-50 border border-amber-300 rounded-xl p-2.5 flex items-start gap-2 text-left">
                      <span className="material-symbols-outlined text-amber-700 text-[18px] shrink-0 mt-0.5">edit_location_alt</span>
                      <div className="text-[11px] text-amber-900 leading-snug flex-1">
                        <span className="font-bold">Confirm Delivery Location</span>
                        <p className="mt-0.5 text-amber-800 text-[10.5px]">
                          {locationVerification?.message || "Please confirm a complete street address with landmark or detect GPS to verify delivery range."}
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            if (!isLiveGps) {
                              setShowAddAddressForm(false);
                              setView("address");
                            } else {
                              openLocationModal();
                            }
                          }}
                          className="mt-1 text-[10.5px] font-bold text-[#91000a] underline bg-transparent border-none p-0 cursor-pointer"
                        >
                          Update / Confirm Location
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Delivery Radius Restriction Warning Banner */}
                  {isOutOfDeliveryRadius && (
                    <div className="bg-amber-50 border border-amber-300 rounded-xl p-2.5 flex items-start gap-2 text-left">
                      <span className="material-symbols-outlined text-amber-700 text-[18px] shrink-0 mt-0.5">location_off</span>
                      <div className="text-[11px] text-amber-900 leading-snug flex-1">
                        <span className="font-bold">
                          Outside Delivery Range ({selectedStore?.distanceKm ? `${selectedStore.distanceKm.toFixed(1)} km away` : "Beyond limit"})
                        </span>
                        <p className="mt-0.5 text-amber-800 text-[10.5px]">
                          We deliver orders within {storeDeliveryRadiusKm} km of our shop. Switch to <strong>Store Pickup</strong> or select a closer address.
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Out of Stock Warning Banner */}
                  {hasOutOfStockItems && (
                    <div className="bg-amber-50 border border-amber-300 rounded-xl p-2.5 flex items-start gap-2 text-left">
                      <span className="material-symbols-outlined text-amber-700 text-[18px] shrink-0 mt-0.5">remove_shopping_cart</span>
                      <div className="text-[11px] text-amber-900 leading-snug flex-1">
                        <span className="font-bold">Item(s) Out of Stock</span>
                        <p className="mt-0.5 text-amber-800 text-[10.5px]">
                          One or more items in your cart are out of stock. Please remove them using the delete icon to proceed.
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Store Paused Warning Banner */}
                  {!isStoreOperational && selectedStore && (
                    <div className="bg-amber-50 border border-amber-300 rounded-xl p-2.5 flex items-start gap-2 text-left">
                      <span className="material-symbols-outlined text-amber-700 text-[18px] shrink-0 mt-0.5">storefront</span>
                      <div className="text-[11px] text-amber-900 leading-snug flex-1">
                        <span className="font-bold">Store Paused / Temporarily Offline</span>
                        <p className="mt-0.5 text-amber-800 text-[10.5px]">
                          Our fulfilling hub is currently paused and not accepting orders. Please check back shortly.
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Minimum Order Helper Banner (only shown when below minimum order amount) */}
                  {isUnderMinOrder && (
                    <div className="flex items-center justify-center gap-1.5 text-[11px] font-bold text-amber-900 bg-amber-50 py-1 px-3 rounded-xl border border-amber-200 text-center">
                      <span className="material-symbols-outlined text-[14px] text-amber-700">info</span>
                      <span>Minimum cart order is ₹{MIN_ORDER_AMOUNT}. Add ₹{amountForMinOrder} more items to proceed.</span>
                    </div>
                  )}

                  {/* Checkout CTA Button - NEVER removed, ALWAYS same button text, clearly visible & disabled when blocked */}
                  <button
                    id="cart-checkout-btn"
                    type="button"
                    disabled={isCheckoutBlocked}
                    onClick={isCheckoutBlocked ? undefined : handleProceedToPayment}
                    style={{
                      backgroundColor: isCheckoutBlocked ? "#e2e8f0" : "#91000a",
                      color: isCheckoutBlocked ? "#475569" : "#ffffff",
                      border: isCheckoutBlocked ? "1.5px solid #cbd5e1" : "none",
                      cursor: isCheckoutBlocked ? "not-allowed" : "pointer",
                      width: "100%",
                      padding: "13px 16px",
                      borderRadius: "9999px",
                      fontWeight: 700,
                      fontSize: "14px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: "8px",
                      boxShadow: isCheckoutBlocked ? "none" : "0 4px 14px rgba(145, 0, 10, 0.25)",
                      userSelect: "none",
                      transition: "all 150ms ease",
                    }}
                  >
                    {!isLoggedIn ? (
                      <>
                        <span className="material-symbols-outlined text-[18px]">login</span>
                        <span>Login to proceed</span>
                      </>
                    ) : fulfillmentType === "delivery" && !isLocationSet && !selectedAddressId ? (
                      <>
                        <span className="material-symbols-outlined text-[18px]">location_on</span>
                        <span>Select Delivery Location</span>
                      </>
                    ) : fulfillmentType === "pickup" ? (
                      <>
                        <span>Proceed to Store Pickup</span>
                        <span>•</span>
                        <span>₹{finalPayable}</span>
                      </>
                    ) : (
                      <>
                        <span>Proceed to Checkout</span>
                        <span>•</span>
                        <span>₹{finalPayable}</span>
                      </>
                    )}
                  </button>
                </div>
              </>
            )}
          </>
        )}

        {/* ─── VIEW 2: PAYMENT & CHECKOUT VIEW ──────────────────────────────────── */}
        {view === "payment" && (
          <div className="flex-1 flex flex-col bg-[#f4f6f8] overflow-y-auto">
            {/* Payment Header with Back Arrow & Subtext */}
            <div className="bg-white px-5 py-3.5 border-b border-gray-200 flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setView("cart")}
                className="w-9 h-9 rounded-full hover:bg-gray-100 flex items-center justify-center cursor-pointer border-none bg-transparent text-gray-700 transition-colors"
                aria-label="Back to Cart"
              >
                <span className="material-symbols-outlined text-[24px]">arrow_back</span>
              </button>
              <div className="flex-1 min-w-0 text-left">
                <h2 className="font-headline-sm font-extrabold text-on-surface text-[16px] leading-tight">
                  {isPickup ? "Confirm Store Pickup & Payment" : "Checkout & Payment"}
                </h2>
                <p className="font-body-sm text-slate-body text-[11.5px] truncate mt-0.5">
                  {isPickup
                    ? `Self Pickup: ${selectedStore?.name} — ${selectedStore?.address}`
                    : activeAddress
                      ? `${activeAddress.line1}, ${activeAddress.city}`
                      : "Select or add your delivery address below"}
                </p>
              </div>
            </div>

            {/* To Pay Summary Banner */}
            <div className="bg-white px-5 py-3 border-b border-gray-200 flex items-center justify-between shrink-0 shadow-2xs">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-headline-sm font-bold text-gray-800 text-[15px]">To Pay:</span>
                {isPickup ? (
                  <span className="text-[11px] font-bold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full">
                    Store Pickup (₹0 Delivery)
                  </span>
                ) : isAfterHours ? (
                  <span className="text-[11px] font-bold bg-amber-100 text-amber-900 px-2 py-0.5 rounded-full">
                    {holidayDeliveryCtx.badgeText}
                  </span>
                ) : isPreSpecialOpen ? (
                  <span className="text-[11px] font-bold bg-sky-100 text-sky-900 px-2 py-0.5 rounded-full">
                    Delivering Today After {formatTime12(todaySpecial?.openTime)}
                  </span>
                ) : null}
              </div>
              <span className="font-headline-md font-black text-emerald-600 text-[18px]">
                ₹{finalPayable}
              </span>
            </div>

            {/* Payment Options Body */}
            <div className="flex-1 p-4 space-y-4">
              {/* 1. DELIVERY ADDRESS SELECTOR (Only in Delivery Flow) */}
              {!isPickup && (
                <div className="bg-white rounded-2xl border border-gray-200/80 p-4 shadow-2xs">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <span className="material-symbols-outlined text-primary text-[20px]">location_on</span>
                      <h3 className="font-label-md font-bold text-gray-800 text-[14px]">Delivery Address</h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowAddAddressForm(!showAddAddressForm)}
                      className="text-primary font-bold text-xs flex items-center gap-1 hover:underline bg-transparent border-none cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[16px]">add</span>
                      {showAddAddressForm ? "Cancel" : "Add New"}
                    </button>
                  </div>

                  {/* Add New Address Form */}
                  {showAddAddressForm && (
                    <form onSubmit={handleAddNewAddress} className="bg-gray-50 p-3.5 rounded-xl border border-gray-200 space-y-2.5 mb-3 text-xs">
                      <div>
                        <label className="text-[11px] font-bold text-gray-600 block mb-1">Save Address As</label>
                        <div className="flex gap-2">
                          {["Home", "Work", "Other"].map((tag) => (
                            <button
                              key={tag}
                              type="button"
                              onClick={() => setNewAddress({ ...newAddress, tag })}
                              className={`flex-1 py-1.5 px-2.5 rounded-lg text-xs font-bold transition-all border cursor-pointer ${
                                newAddress.tag === tag
                                  ? "bg-primary text-white border-primary shadow-xs"
                                  : "bg-white text-gray-700 border-gray-300 hover:border-gray-400"
                              }`}
                            >
                              {tag}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <label className="text-[11px] font-bold text-gray-600 block mb-1">
                          House / Flat / Block / Street *
                        </label>
                        <input
                          type="text"
                          required
                          placeholder="e.g. Flat 302, Shivalik Heights, Harmu Road"
                          value={newAddress.line1}
                          onChange={(e) => setNewAddress({ ...newAddress, line1: e.target.value })}
                          className="w-full p-2 rounded-lg border border-gray-300 bg-white focus:border-primary focus:outline-none"
                        />
                      </div>

                      <div>
                        <label className="text-[11px] font-bold text-gray-600 block mb-1">
                          Landmark / Area (Optional)
                        </label>
                        <input
                          type="text"
                          placeholder="e.g. Near Kishore Ganj Chowk"
                          value={newAddress.line2}
                          onChange={(e) => setNewAddress({ ...newAddress, line2: e.target.value })}
                          className="w-full p-2 rounded-lg border border-gray-300 bg-white focus:border-primary focus:outline-none"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="text-[11px] font-bold text-gray-600 block mb-1">City *</label>
                          <input
                            type="text"
                            required
                            placeholder="e.g. Ranchi"
                            value={newAddress.city}
                            onChange={(e) => setNewAddress({ ...newAddress, city: e.target.value })}
                            className="w-full p-2 rounded-lg border border-gray-300 bg-white focus:border-primary focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] font-bold text-gray-600 block mb-1">Pincode *</label>
                          <input
                            type="text"
                            required
                            maxLength={6}
                            placeholder="e.g. 834001"
                            value={newAddress.pincode}
                            onChange={(e) => setNewAddress({ ...newAddress, pincode: e.target.value.replace(/\D/g, "") })}
                            className="w-full p-2 rounded-lg border border-gray-300 bg-white focus:border-primary focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="flex justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setShowAddAddressForm(false)}
                          className="px-3 py-1.5 bg-gray-200 text-gray-700 font-bold rounded-lg cursor-pointer border-none"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={isSavingAddress}
                          className="px-3 py-1.5 bg-primary text-white font-bold rounded-lg cursor-pointer border-none disabled:opacity-50"
                        >
                          {isSavingAddress ? "Saving…" : "Save Address"}
                        </button>
                      </div>
                    </form>
                  )}

                  {/* Saved Addresses List */}
                  <div className="space-y-2">
                    {addresses.map((addr) => (
                      <label
                        key={addr._id}
                        className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-all ${selectedAddressId === addr._id
                          ? "border-primary bg-primary/5 ring-1 ring-primary/20"
                          : "border-gray-200 hover:border-gray-300 bg-white"
                          }`}
                      >
                        <input
                          type="radio"
                          name="delivery-addr"
                          value={addr._id}
                          checked={selectedAddressId === addr._id}
                          onChange={() => {
                            setSelectedAddressId(addr._id);
                            selectSavedAddress(addr);
                          }}
                          className="mt-0.5 text-primary focus:ring-primary"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-gray-900 text-xs">{addr.tag}</span>
                            {addr.isDefault && (
                              <span className="text-[9px] bg-gray-200 text-gray-700 px-1 py-0.2 rounded font-bold uppercase">
                                Default
                              </span>
                            )}
                          </div>
                          <p className="text-[11.5px] text-slate-600 truncate mt-0.5">
                            {addr.line1}, {addr.line2 ? `${addr.line2}, ` : ""}{addr.city} - {addr.pincode}
                          </p>
                        </div>
                      </label>
                    ))}
                    {addresses.length === 0 && !showAddAddressForm && (
                      <div className="text-center py-4 text-xs text-gray-500 bg-gray-50 rounded-xl border border-dashed border-gray-300">
                        No addresses saved yet. Click &quot;Add New&quot; to add your delivery address.
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* 2. PICKUP STORE INFO (Only in Pickup Flow) */}
              {isPickup && (
                <div className="bg-emerald-50/70 rounded-2xl border border-emerald-200 p-4 shadow-2xs flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-emerald-100 flex items-center justify-center text-emerald-800 shrink-0">
                    <span className="material-symbols-outlined text-[22px]">storefront</span>
                  </div>
                  <div className="flex-1">
                    <h4 className="font-bold text-emerald-950 text-sm">{selectedStore?.name}</h4>
                    <p className="text-xs text-emerald-800 mt-0.5">{selectedStore?.address}</p>
                    <p className="text-[11px] text-emerald-700 font-medium mt-1">Timings: {selectedStore?.timings || "08:00 AM - 08:00 PM"}</p>
                  </div>
                </div>
              )}

              {/* 3. PAYMENT METHOD SELECTION */}
              <div>
                <h3 className="font-label-md font-bold text-gray-700 text-[13px] mb-2 px-1">
                  Choose Payment Method
                </h3>

                <div className="space-y-3">
                  {/* Method A: Cash on Delivery / Pay at Counter */}
                  <label
                    onClick={() => {
                      if (!paymentSettings.codEnabled) {
                        toast.warning("Cash on Delivery is currently disabled by store management.");
                        return;
                      }
                      setSelectedPayment("cod");
                    }}
                    className={`p-4 rounded-2xl border-2 flex items-center justify-between transition-all bg-white shadow-2xs ${!paymentSettings.codEnabled
                      ? "opacity-50 cursor-not-allowed bg-gray-50/90 border-gray-200"
                      : selectedPayment === "cod"
                        ? "border-primary ring-1 ring-primary/20 cursor-pointer"
                        : "border-gray-200 hover:border-gray-300 cursor-pointer"
                      }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${!paymentSettings.codEnabled ? "bg-gray-100 text-gray-400" : "bg-pink-50 text-primary"}`}>
                        <span className="material-symbols-outlined text-[24px]">
                          {isPickup ? "storefront" : "payments"}
                        </span>
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className={`font-bold text-sm ${!paymentSettings.codEnabled ? "text-gray-400 line-through" : "text-gray-900"}`}>
                            {isPickup ? "Pay at Store Counter" : "Cash on Delivery (COD)"}
                          </span>
                          {!paymentSettings.codEnabled && (
                            <span className="text-[9px] font-extrabold bg-gray-200 text-gray-600 px-1.5 py-0.5 rounded uppercase">Currently Disabled</span>
                          )}
                        </div>
                        <span className="text-[11.5px] text-slate-500">
                          {!paymentSettings.codEnabled
                            ? "Temporarily unavailable for new orders"
                            : isPickup ? "Pay cash, card or UPI when picking up" : "Pay cash or scan QR at doorstep via UPI"}
                        </span>
                      </div>
                    </div>
                    <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${!paymentSettings.codEnabled ? "border-gray-200 bg-gray-100" : selectedPayment === "cod" ? "border-primary" : "border-gray-300"}`}>
                      {selectedPayment === "cod" && paymentSettings.codEnabled && <div className="w-2.5 h-2.5 rounded-full bg-primary" />}
                    </div>
                  </label>

                  {/* Method B: Pay Online (PayU / UPI, Cards, Netbanking) */}
                  <label
                    onClick={() => {
                      if (!paymentSettings.onlineEnabled || !paymentSettings.payuConfigured) {
                        toast.warning("Online payment is currently disabled or unconfigured by store administration.");
                        return;
                      }
                      setSelectedPayment("razorpay");
                    }}
                    className={`p-4 rounded-2xl border-2 flex items-center justify-between transition-all bg-white shadow-2xs ${(!paymentSettings.onlineEnabled || !paymentSettings.payuConfigured)
                      ? "opacity-50 cursor-not-allowed bg-gray-50/90 border-gray-200"
                      : selectedPayment === "razorpay"
                        ? "border-primary ring-1 ring-primary/20 cursor-pointer"
                        : "border-gray-200 hover:border-gray-300 cursor-pointer"
                      }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${(!paymentSettings.onlineEnabled || !paymentSettings.payuConfigured) ? "bg-gray-100 text-gray-400" : "bg-blue-50 text-blue-600"}`}>
                        <span className="material-symbols-outlined text-[24px]">credit_card</span>
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className={`font-bold text-sm ${(!paymentSettings.onlineEnabled || !paymentSettings.payuConfigured) ? "text-gray-400 line-through" : "text-gray-900"}`}>
                            Pay Online (PayU)
                          </span>
                          {paymentSettings.onlineEnabled && paymentSettings.payuConfigured ? (
                            <span className="text-[9.5px] font-extrabold bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded uppercase">Instant</span>
                          ) : (
                            <span className="text-[9px] font-extrabold bg-gray-200 text-gray-600 px-1.5 py-0.5 rounded uppercase">Currently Disabled</span>
                          )}
                        </div>
                        <span className="text-[11.5px] text-slate-500">
                          {paymentSettings.onlineEnabled && paymentSettings.payuConfigured
                            ? "UPI, Debit/Credit Cards & Netbanking via PayU"
                            : "Online payments temporarily paused by store"}
                        </span>
                      </div>
                    </div>
                    <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${(!paymentSettings.onlineEnabled || !paymentSettings.payuConfigured) ? "border-gray-200 bg-gray-100" : selectedPayment === "razorpay" ? "border-primary" : "border-gray-300"}`}>
                      {selectedPayment === "razorpay" && paymentSettings.onlineEnabled && paymentSettings.payuConfigured && <div className="w-2.5 h-2.5 rounded-full bg-primary" />}
                    </div>
                  </label>

                  {/* Method C: Teffes Cash / Wallet */}
                  <label
                    onClick={() => {
                      if (!paymentSettings.walletEnabled) {
                        toast.warning("Wallet payment is currently disabled by store management.");
                        return;
                      }
                      if (walletBalance < finalPayable) {
                        toast.warning(`Insufficient wallet balance (₹${walletBalance}). Required: ₹${finalPayable}. Please choose another payment method.`);
                        return;
                      }
                      setSelectedPayment("wallet");
                    }}
                    className={`p-4 rounded-2xl border-2 flex items-center justify-between transition-all bg-white shadow-2xs ${!paymentSettings.walletEnabled
                      ? "opacity-50 cursor-not-allowed bg-gray-50/90 border-gray-200"
                      : walletBalance < finalPayable
                        ? "opacity-60 cursor-not-allowed border-gray-200"
                        : "cursor-pointer " + (selectedPayment === "wallet" ? "border-primary ring-1 ring-primary/20" : "border-gray-200 hover:border-gray-300")
                      }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${!paymentSettings.walletEnabled ? "bg-gray-100 text-gray-400" : "bg-purple-50 text-purple-600"}`}>
                        <span className="material-symbols-outlined text-[24px]">account_balance_wallet</span>
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className={`font-bold text-sm ${!paymentSettings.walletEnabled ? "text-gray-400 line-through" : "text-gray-900"}`}>
                            Teffes Cash
                          </span>
                          {!paymentSettings.walletEnabled ? (
                            <span className="text-[9px] font-extrabold bg-gray-200 text-gray-600 px-1.5 py-0.5 rounded uppercase">Currently Disabled</span>
                          ) : walletBalance >= finalPayable ? (
                            <span className="text-[9.5px] font-extrabold bg-purple-100 text-purple-800 px-1.5 py-0.5 rounded uppercase">Available</span>
                          ) : (
                            <span className="text-[9.5px] font-extrabold bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded uppercase">Low Balance</span>
                          )}
                        </div>
                        <span className="text-[11.5px] text-slate-500">
                          {!paymentSettings.walletEnabled
                            ? "Wallet payment is temporarily unavailable"
                            : `Balance: ₹${walletBalance} ${walletBalance >= finalPayable ? "• Instant 1-click checkout" : `(Need ₹${finalPayable})`}`}
                        </span>
                      </div>
                    </div>
                    <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${!paymentSettings.walletEnabled ? "border-gray-200 bg-gray-100" : selectedPayment === "wallet" ? "border-primary" : "border-gray-300"}`}>
                      {selectedPayment === "wallet" && paymentSettings.walletEnabled && <div className="w-2.5 h-2.5 rounded-full bg-primary" />}
                    </div>
                  </label>
                </div>
              </div>

              {/* Action Button */}
              <div className="pt-2">
                {needsLocationConfirmation && !isOutOfDeliveryRadius && (
                  <div className="mb-2.5 flex items-start gap-2 text-xs font-semibold text-amber-900 bg-amber-50 p-3 rounded-xl border border-amber-300">
                    <span className="material-symbols-outlined text-[18px] text-amber-700 shrink-0">edit_location_alt</span>
                    <div className="flex-1">
                      <p>{locationVerification?.message || "Please confirm your exact street delivery address or detect your GPS location before placing your order."}</p>
                      <button
                        type="button"
                        onClick={() => {
                          if (!isLiveGps) {
                            setShowAddAddressForm(false);
                            setView("address");
                          } else {
                            openLocationModal();
                          }
                        }}
                        className="mt-1 text-xs font-bold text-[#91000a] underline bg-transparent border-none p-0 cursor-pointer"
                      >
                        Confirm / Update Address
                      </button>
                    </div>
                  </div>
                )}
                {isOutOfDeliveryRadius && (
                  <div className="mb-2.5 flex items-start gap-2 text-xs font-semibold text-amber-900 bg-amber-50 p-3 rounded-xl border border-amber-300">
                    <span className="material-symbols-outlined text-[18px] text-amber-700 shrink-0">location_off</span>
                    <span>Cannot place delivery order: Your address is {selectedStore?.distanceKm ? `${selectedStore.distanceKm.toFixed(1)} km away` : "outside radius"} (Store delivery range: max {storeDeliveryRadiusKm} km). Please switch to Store Pickup.</span>
                  </div>
                )}
                {isUnderMinOrder && (
                  <div className="mb-2.5 flex items-center justify-center gap-1.5 text-[11.5px] font-bold text-amber-900 bg-amber-50 py-1.5 px-3 rounded-xl border border-amber-200 text-center">
                    <span className="material-symbols-outlined text-[15px] text-amber-700">info</span>
                    <span>Minimum cart order is ₹{MIN_ORDER_AMOUNT}. Please add ₹{amountForMinOrder} more to proceed.</span>
                  </div>
                )}
                {selectedPayment === "cod" ? (
                  <button
                    type="button"
                    disabled={isPlacingOrder || isUnderMinOrder || isOutOfDeliveryRadius || needsLocationConfirmation || !isStoreOperational || (!isPickup && !activeAddress)}
                    onClick={handleConfirmOrder}
                    className="w-full py-4 rounded-xl bg-primary hover:bg-primary-dark text-white font-bold text-[15px] shadow-md transition-all cursor-pointer border-none flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isPlacingOrder ? (
                      <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    ) : (
                      <span>{isPickup ? `Confirm Store Pickup • Pay ₹${finalPayable}` : `Place Order • Pay ₹${finalPayable} on Delivery`}</span>
                    )}
                  </button>
                ) : selectedPayment === "wallet" ? (
                  <button
                    type="button"
                    disabled={isPlacingOrder || isUnderMinOrder || isOutOfDeliveryRadius || needsLocationConfirmation || !isStoreOperational || (!isPickup && !activeAddress)}
                    onClick={async () => {
                      // Let's use the handleConfirmOrder but set the paymentMethod to Wallet on backend
                      await handleConfirmOrder();
                    }}
                    className="w-full py-4 rounded-xl bg-[#7c3aed] hover:bg-[#6d28d9] text-white font-bold text-[15px] shadow-md transition-all cursor-pointer border-none flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isPlacingOrder ? (
                      <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    ) : (
                      <>
                        <span className="material-symbols-outlined text-[19px]">account_balance_wallet</span>
                        <span>Pay via Teffes Cash • ₹{finalPayable}</span>
                      </>
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isPlacingOrder || isUnderMinOrder || isOutOfDeliveryRadius || needsLocationConfirmation || !isStoreOperational || (!isPickup && !activeAddress)}
                    onClick={handleRazorpayPayment}
                    className="w-full py-4 rounded-xl bg-primary hover:bg-primary-dark text-white font-bold text-[15px] shadow-md transition-all cursor-pointer border-none flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isPlacingOrder ? (
                      <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    ) : (
                      <>
                        <span className="material-symbols-outlined text-[19px]">lock</span>
                        <span>Pay Online with PayU • ₹{finalPayable}</span>
                      </>
                    )}
                  </button>
                )}
                <p className="text-center text-[11px] text-gray-400 mt-2 flex items-center justify-center gap-1">
                  <span className="material-symbols-outlined text-[13px] text-gray-400">lock</span>
                  <span>100% Secure Transaction • Live Tracking on Dashboard</span>
                </p>
              </div>

            </div>
          </div>
        )}

        {/* ─── VIEW 3: ORDER RECEIVED SUCCESS VIEW ──────────────────────────────── */}
        {view === "success" && (
          <div className="flex-1 p-8 flex flex-col items-center justify-center text-center bg-white overflow-y-auto">
            <div className="w-16 h-16 rounded-full bg-tertiary/15 border-2 border-tertiary flex items-center justify-center text-tertiary mb-4 animate-scale-up">
              <span className="material-symbols-outlined text-[34px]">
                {orderSummary?.fulfillmentType === "pickup" ? "storefront" : "check"}
              </span>
            </div>

            <span className="font-label-badge text-tertiary bg-tertiary-fixed-dim/20 px-3 py-1 rounded-full font-bold uppercase text-[11px] mb-2">
              {orderSummary?.fulfillmentType === "pickup" ? "Store Pickup Confirmed" : "Delivery Confirmed"} • #{orderSummary?.id || "TEF-892144"}
            </span>

            <h3 className="font-headline-lg text-on-surface font-black mb-2 text-[1.45rem]">
              {orderSummary?.fulfillmentType === "pickup" ? "Pickup Order Placed!" : "Order Received!"}
            </h3>

            <p className="font-body-md text-slate-body max-w-xs leading-relaxed mb-6 text-[13.5px]">
              {orderSummary?.fulfillmentType === "pickup" ? (
                <>
                  Thank you! Our team at <strong>{orderSummary?.storeName || "TeFFe's"}</strong> is cutting and packing your order.
                </>
              ) : (
                <>
                  Thank you! Our store team is cutting your order fresh right now.
                </>
              )}
            </p>

            {/* Order Details Card */}
            <div className="bg-surface-container-low border border-gray-200/80 rounded-2xl p-4 w-full mb-6 text-left space-y-2.5 text-xs">
              <div className="flex items-center justify-between pb-2 border-b border-gray-200/60">
                <span className="text-slate-body">Fulfillment Mode</span>
                <span className="font-bold text-gray-900 inline-flex items-center gap-1">
                  <span className="material-symbols-outlined text-[15px] text-primary">
                    {orderSummary?.fulfillmentType === "pickup" ? "storefront" : "delivery_dining"}
                  </span>
                  <span>{orderSummary?.fulfillmentType === "pickup" ? "Self Store Pickup" : "Express Home Delivery"}</span>
                </span>
              </div>

              {orderSummary?.fulfillmentType === "pickup" ? (
                <>
                  <div className="flex flex-col gap-0.5 pb-2 border-b border-gray-200/60">
                    <span className="text-slate-body">Pickup Store</span>
                    <span className="font-bold text-gray-900">{orderSummary?.storeName}</span>
                    <span className="text-[11px] text-slate-body">{orderSummary?.storeAddress}</span>
                    {orderSummary?.storePhone && (
                      <span className="text-[11px] text-primary font-medium">Phone: {orderSummary?.storePhone}</span>
                    )}
                  </div>
                  <div className="flex items-center justify-between pb-2 border-b border-gray-200/60">
                    <span className="text-slate-body">Estimated Readiness</span>
                    <span className="font-extrabold text-emerald-700">Ready in ~15-20 Mins</span>
                  </div>
                </>
              ) : null}

              <div className="flex items-center justify-between pb-2 border-b border-gray-200/60">
                <span className="text-slate-body">Payment Method</span>
                <span className="font-bold text-gray-900">{orderSummary?.paymentType}</span>
              </div>

              <div className="flex items-center justify-between pb-2 border-b border-gray-200/60">
                <span className="text-slate-body">Amount to Pay</span>
                <span className="font-extrabold text-primary text-sm">₹{orderSummary?.totalAmount}</span>
              </div>

              {orderSummary?.tipAmount ? (
                <div className="flex items-center justify-between pb-2 border-b border-gray-200/60 text-sky-700">
                  <span>Rider Tip Included</span>
                  <span className="font-bold">₹{orderSummary.tipAmount}</span>
                </div>
              ) : null}

              <div className="flex items-center gap-1.5 text-tertiary font-bold pt-1">
                <span className="material-symbols-outlined text-[18px]">
                  {orderSummary?.fulfillmentType === "pickup" ? "verified" : "timer"}
                </span>
                <span>
                  {orderSummary?.fulfillmentType === "pickup"
                    ? "Collect directly at the store counter. No delivery fee!"
                    : "Express 90-Min Delivery dispatched from Kacheri Chowk"}
                </span>
              </div>
            </div>

            {/* Action buttons */}
            <div className="w-full space-y-2">
              {orderSummary?.fulfillmentType === "pickup" && orderSummary?.storeAddress && (
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                    orderSummary.storeAddress + " " + (orderSummary.storeName || "")
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full py-3 rounded-full border border-primary text-primary font-bold text-xs flex items-center justify-center gap-2 hover:bg-primary/5 transition-all text-decoration-none"
                >
                  <span className="material-symbols-outlined text-[16px]">directions</span>
                  <span>Get Directions to Store on Google Maps</span>
                </a>
              )}

              <button
                type="button"
                onClick={handleResetAndClose}
                className="btn btn-primary w-full py-3.5 rounded-full text-white font-bold text-sm shadow-md"
              >
                Order More Fresh Cuts
              </button>
            </div>
          </div>
        )}

        {/* ─── VIEW 3: IN-DRAWER ADDRESS SELECTION & MANAGEMENT VIEW ─────────────── */}
        {view === "address" && (
          <div className="flex-1 flex flex-col bg-[#f8f9fa] overflow-hidden">
            {/* Address Header */}
            <div className="bg-white px-5 py-3.5 border-b border-gray-200 flex items-center justify-between shrink-0 shadow-2xs">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    setView("cart");
                    setShowAddAddressForm(false);
                  }}
                  className="w-8 h-8 rounded-full hover:bg-gray-100 flex items-center justify-center cursor-pointer border-none bg-transparent text-gray-700 transition-colors shrink-0"
                  aria-label="Back to Cart"
                >
                  <span className="material-symbols-outlined text-[22px]">arrow_back</span>
                </button>
                <div className="min-w-0">
                  <h2 className="font-headline-sm font-extrabold text-on-surface text-[15px] leading-tight">
                    Delivery Address
                  </h2>
                  <p className="font-body-sm text-slate-body text-[11px] truncate">
                    {addresses.length} saved {addresses.length === 1 ? "address" : "addresses"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCloseCart}
                className="w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 text-gray-600 flex items-center justify-center border-none cursor-pointer transition-colors shrink-0"
                aria-label="Close"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            {/* Address Content List */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
              {/* Add New Address Button / Inline Form */}
              {!showAddAddressForm ? (
                <button
                  type="button"
                  onClick={() => {
                    if (!isAuthenticated()) {
                      closeCart();
                      window.dispatchEvent(new CustomEvent("open-login"));
                      return;
                    }
                    setShowAddAddressForm(true);
                  }}
                  className="w-full py-3 px-4 rounded-2xl border-2 border-dashed border-primary/40 hover:border-primary bg-primary/5 hover:bg-primary/10 text-primary font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition-all shadow-2xs"
                >
                  <span className="material-symbols-outlined text-[18px]">add_location_alt</span>
                  <span>+ Add New Delivery Address</span>
                </button>
              ) : (
                <form
                  onSubmit={handleAddNewAddress}
                  className="bg-white p-4 rounded-2xl border border-primary/30 shadow-xs space-y-3 animate-fade-in"
                >
                  <div className="flex items-center justify-between pb-1 border-b border-gray-100">
                    <span className="font-bold text-gray-900 text-xs uppercase tracking-wider flex items-center gap-1.5">
                      <span className="material-symbols-outlined text-primary text-[18px]">add_location_alt</span>
                      Add New Address
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowAddAddressForm(false)}
                      className="text-xs text-slate-500 hover:text-slate-800 bg-transparent border-none cursor-pointer font-semibold"
                    >
                      Cancel
                    </button>
                  </div>

                  {/* Address Tag Selector */}
                  <div>
                    <label className="text-[11px] font-bold text-gray-600 block mb-1">Save Address As</label>
                    <div className="flex gap-2">
                      {["Home", "Work", "Other"].map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => setNewAddress({ ...newAddress, tag })}
                          className={`flex-1 py-1.5 px-3 rounded-xl text-xs font-bold transition-all border cursor-pointer ${newAddress.tag === tag
                            ? "bg-primary text-white border-primary shadow-xs"
                            : "bg-gray-50 text-gray-700 border-gray-200 hover:border-gray-300"
                            }`}
                        >
                          {tag}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* House / Flat / Street */}
                  <div>
                    <label className="text-[11px] font-bold text-gray-600 block mb-1">
                      House / Flat / Block / Street *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Flat 302, Shivalik Heights, Harmu Road"
                      value={newAddress.line1}
                      onChange={(e) => setNewAddress({ ...newAddress, line1: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-gray-300 bg-white text-xs font-medium focus:border-primary focus:outline-none"
                    />
                  </div>

                  {/* Area / Landmark */}
                  <div>
                    <label className="text-[11px] font-bold text-gray-600 block mb-1">
                      Landmark / Area (Optional)
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Near Kishore Ganj Chowk"
                      value={newAddress.line2}
                      onChange={(e) => setNewAddress({ ...newAddress, line2: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-gray-300 bg-white text-xs font-medium focus:border-primary focus:outline-none"
                    />
                  </div>

                  {/* City & Pincode */}
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[11px] font-bold text-gray-600 block mb-1">City *</label>
                      <input
                        type="text"
                        required
                        placeholder="e.g. Ranchi"
                        value={newAddress.city}
                        onChange={(e) => setNewAddress({ ...newAddress, city: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl border border-gray-300 bg-white text-xs font-medium focus:border-primary focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-gray-600 block mb-1">Pincode *</label>
                      <input
                        type="text"
                        required
                        placeholder="e.g. 834001"
                        maxLength={6}
                        value={newAddress.pincode}
                        onChange={(e) => setNewAddress({ ...newAddress, pincode: e.target.value.replace(/\D/g, "") })}
                        className="w-full px-3 py-2 rounded-xl border border-gray-300 bg-white text-xs font-medium focus:border-primary focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setShowAddAddressForm(false)}
                      className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold text-xs rounded-xl cursor-pointer border-none transition-colors"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={isSavingAddress || !newAddress.line1.trim() || !newAddress.city.trim() || newAddress.pincode.length < 6}
                      className="px-4 py-2 bg-primary hover:bg-primary-dark text-white font-bold text-xs rounded-xl cursor-pointer border-none shadow-xs transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
                    >
                      {isSavingAddress ? (
                        <span>Saving…</span>
                      ) : (
                        <>
                          <span>Save &amp; Select</span>
                          <span className="material-symbols-outlined text-[16px]">check</span>
                        </>
                      )}
                    </button>
                  </div>
                </form>
              )}

              {/* Saved Addresses Cards */}
              <div className="space-y-2.5">
                <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wider px-1">
                  Saved Addresses ({addresses.length})
                </div>

                {addresses.length === 0 ? (
                  <div className="text-center py-8 px-4 bg-white rounded-2xl border border-dashed border-gray-200">
                    <span className="material-symbols-outlined text-slate-300 text-[36px] mb-1">home_pin</span>
                    <p className="font-bold text-slate-700 text-xs">No saved addresses yet</p>
                    <p className="text-[11px] text-slate-500 mt-1 max-w-[220px] mx-auto">
                      Click &quot;+ Add New Delivery Address&quot; above to save your first address.
                    </p>
                  </div>
                ) : (
                  addresses.map((addr) => {
                    const isSelected = selectedAddressId === addr._id;
                    const tagLower = (addr.tag || "home").toLowerCase();
                    const icon =
                      tagLower.includes("work") || tagLower.includes("office")
                        ? "business"
                        : tagLower.includes("home")
                          ? "home"
                          : "location_on";

                    return (
                      <div
                        key={addr._id}
                        onClick={() => {
                          const addrId = addr._id || (addr as any).id || "";
                          setSelectedAddressId(addrId);
                          setLocationVerification(null);
                          selectSavedAddress({
                            _id: addrId,
                            tag: addr.tag,
                            line1: addr.line1,
                            line2: addr.line2,
                            city: addr.city,
                            pincode: addr.pincode,
                            lat: addr.lat ?? addr.latitude ?? undefined,
                            lng: addr.lng ?? addr.longitude ?? undefined,
                            locationPrecision: addr.locationPrecision,
                            isApproximate: addr.isApproximate,
                            isDefault: addr.isDefault,
                          });
                          setView("cart");
                          toast.success(`Delivering to ${addr.tag} (${addr.city})`, "Address Selected");
                        }}
                        className={`p-3.5 rounded-2xl border transition-all cursor-pointer flex items-start gap-3 ${isSelected
                          ? "border-primary bg-primary/5 ring-2 ring-primary/20 shadow-xs"
                          : "border-gray-200 bg-white hover:border-gray-300 hover:bg-slate-50/60"
                          }`}
                      >
                        <div
                          className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${isSelected ? "bg-primary text-white" : "bg-slate-100 text-slate-600"
                            }`}
                        >
                          <span className="material-symbols-outlined text-[20px]">{icon}</span>
                        </div>

                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-gray-900 text-xs">{addr.tag}</span>
                            {addr.isDefault && (
                              <span className="text-[9.5px] bg-emerald-100 text-emerald-800 px-1.5 py-0.2 rounded font-bold uppercase">
                                Default
                              </span>
                            )}
                            {isSelected && (
                              <span className="text-[9.5px] bg-primary/15 text-primary px-1.5 py-0.2 rounded font-extrabold uppercase ml-auto">
                                Active
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-gray-700 font-medium mt-1 leading-snug">
                            {addr.line1}
                            {addr.line2 ? `, ${addr.line2}` : ""}
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {addr.city} - {addr.pincode}
                          </p>
                        </div>

                        <div className="pt-1 shrink-0">
                          <div
                            className={`w-5 h-5 rounded-full border flex items-center justify-center transition-colors ${isSelected
                              ? "border-primary bg-primary text-white"
                              : "border-gray-300 bg-white"
                              }`}
                          >
                            {isSelected && <span className="w-2 h-2 rounded-full bg-white"></span>}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        )}

        {/* ─── RAZORPAY SANDBOX TEST SIMULATOR MODAL ─── */}
        {showSimulatedPaymentModal && simulatedOrderData && (
          <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
            <div className="bg-white rounded-3xl max-w-md w-full shadow-2xl border border-gray-100 overflow-hidden">
              {/* Header */}
              <div className="bg-[#0c2340] text-white p-5 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center font-black text-lg text-emerald-400">
                    ₹
                  </div>
                  <div>
                    <h3 className="font-bold text-[15px] leading-tight">Razorpay Sandbox Gateway</h3>
                    <p className="text-white/60 text-xs">TeFFe&apos;s • Development Mode</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowSimulatedPaymentModal(false);
                    setIsPlacingOrder(false);
                  }}
                  className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white/80 hover:text-white transition-colors cursor-pointer border-none"
                >
                  <span className="material-symbols-outlined text-[18px]">close</span>
                </button>
              </div>

              {/* Amount Bar */}
              <div className="bg-emerald-50 border-b border-emerald-100 px-5 py-3 flex items-center justify-between">
                <span className="text-xs font-semibold text-emerald-800">Total Payable Amount:</span>
                <span className="text-lg font-black text-emerald-700">₹{simulatedOrderData.orderPayload.amount}</span>
              </div>

              {/* Body */}
              <div className="p-5 space-y-4">
                <div className="bg-amber-50 border border-amber-200/80 rounded-xl p-3 text-xs text-amber-900 leading-relaxed">
                  <strong>Sandbox Notice:</strong> Live Razorpay API keys are not yet configured in the environment. This interactive simulator lets you test the end-to-end payment confirmation, order dispatch, and store admin workflows seamlessly.
                </div>

                <div className="space-y-2 text-xs">
                  <div className="font-bold text-gray-700 mb-1">Available Payment Channels</div>
                  <div className="p-3 rounded-xl border border-gray-200 bg-gray-50/50 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="material-symbols-outlined text-[18px] text-[#0c2340]">qr_code_2</span>
                      <span className="font-medium text-gray-800">UPI / QR (Google Pay, PhonePe, Paytm)</span>
                    </div>
                    <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full">Test Ready</span>
                  </div>
                  <div className="p-3 rounded-xl border border-gray-200 bg-gray-50/50 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="material-symbols-outlined text-[18px] text-[#0c2340]">credit_card</span>
                      <span className="font-medium text-gray-800">Credit / Debit Cards (Visa, Mastercard, RuPay)</span>
                    </div>
                    <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full">Test Ready</span>
                  </div>
                  <div className="p-3 rounded-xl border border-gray-200 bg-gray-50/50 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="material-symbols-outlined text-[18px] text-[#0c2340]">account_balance</span>
                      <span className="font-medium text-gray-800">Net Banking (SBI, HDFC, ICICI, Axis)</span>
                    </div>
                    <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full">Test Ready</span>
                  </div>
                </div>

                {/* Actions */}
                <div className="pt-2 space-y-2">
                  <button
                    type="button"
                    disabled={isPlacingOrder}
                    onClick={async () => {
                      setIsPlacingOrder(true);
                      try {
                        const randomSuffix = Math.floor(100000 + Math.random() * 900000);
                        const res = await api.post<{ success: boolean; order?: { orderId?: string } }>("/orders", {
                          ...simulatedOrderData.orderPayload,
                          paymentMethod: "Online Payment (Razorpay)",
                          paymentStatus: "Paid",
                          razorpayOrderId: simulatedOrderData.rzpOrder?.id || `order_sim_${Date.now()}`,
                          razorpayPaymentId: `pay_sim_${randomSuffix}`,
                        });
                        const placedOrderId = res.data?.order?.orderId || "";
                        if (typeof window !== "undefined") {
                          sessionStorage.setItem("justPlacedOrderId", placedOrderId);
                        }
                        toast.success("Payment verified! Order placed successfully.", "Order Confirmed");
                        setShowSimulatedPaymentModal(false);
                        clearCart();
                        closeCart();
                        window.location.href = `/dashboard?orderPlaced=true&orderId=${placedOrderId}`;
                      } catch (err: any) {
                        toast.error(err.response?.data?.message || "Failed to confirm simulated order", "Order Error");
                      } finally {
                        setIsPlacingOrder(false);
                      }
                    }}
                    className="w-full py-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm shadow-md transition-all cursor-pointer border-none flex items-center justify-center gap-2"
                  >
                    {isPlacingOrder ? (
                      <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    ) : (
                      <>
                        <span className="material-symbols-outlined text-[18px]">verified</span>
                        <span>Simulate Successful Payment (₹{simulatedOrderData.orderPayload.amount})</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      toast.info("Payment was cancelled by user.", "Cancelled");
                      setShowSimulatedPaymentModal(false);
                      setIsPlacingOrder(false);
                    }}
                    className="w-full py-2.5 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-700 font-semibold text-xs transition-colors cursor-pointer border-none"
                  >
                    Cancel Transaction
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
        {/* Mandatory Customer Name Modal */}
        {showNameModal && (
          <div className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl w-full max-w-sm shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
              <div className="p-5 border-b border-gray-100 flex items-center justify-between bg-primary/5">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-full bg-primary/10 flex items-center justify-center text-primary">
                    <span className="material-symbols-outlined text-[20px]">person</span>
                  </div>
                  <div>
                    <h3 className="font-extrabold text-sm text-gray-900">Your Full Name</h3>
                    <p className="text-[11px] text-gray-500">Required for delivery and order receipt</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowNameModal(false)}
                  className="text-gray-400 hover:text-gray-600 border-none bg-transparent cursor-pointer p-1"
                >
                  <span className="material-symbols-outlined text-[20px]">close</span>
                </button>
              </div>

              <form onSubmit={handleSaveCustomerName} className="p-5 space-y-4">
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1.5">
                    Enter Full Name *
                  </label>
                  <input
                    type="text"
                    required
                    autoFocus
                    placeholder="e.g. Satyam Kumar"
                    value={customerNameInput}
                    onChange={(e) => setCustomerNameInput(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-primary focus:border-primary"
                  />
                  <p className="text-[11px] text-gray-500 mt-1">
                    This will be saved to your profile so you won&apos;t have to enter it again.
                  </p>
                </div>

                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowNameModal(false)}
                    className="flex-1 py-2.5 rounded-xl border border-gray-200 bg-white text-gray-700 font-bold text-xs hover:bg-gray-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingName || !customerNameInput.trim()}
                    className="flex-1 py-2.5 rounded-xl bg-primary hover:bg-primary-dark text-white font-bold text-xs disabled:opacity-50 cursor-pointer border-none flex items-center justify-center gap-1.5"
                  >
                    {savingName && <div className="w-3.5 h-3.5 border-2 border-white/40 border-t-white rounded-full animate-spin" />}
                    <span>{savingName ? "Saving…" : "Save & Proceed"}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
