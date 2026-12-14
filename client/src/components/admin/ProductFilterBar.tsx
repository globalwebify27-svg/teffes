"use client";

import React, { useMemo } from "react";

export interface CategoryOption {
  id?: string;
  slug?: string;
  label?: string;
  name?: string;
}

export type StockFilterValue = "all" | "in_stock" | "out_of_stock";

/**
 * Normalizes a category string for case-insensitive matching.
 */
function normalizeCatToken(val: unknown): string {
  return String(val ?? "").trim().toLowerCase();
}

/**
 * Resolves a product's category slug & label tokens against loaded CategoryOption entries.
 */
export function buildCategoryTokenSet(
  selectedCategory: string,
  categories: CategoryOption[] = []
): Set<string> {
  const target = normalizeCatToken(selectedCategory);
  const tokens = new Set<string>();
  if (!target || target === "all") return tokens;

  tokens.add(target);
  for (const c of categories) {
    const slug = normalizeCatToken(c.slug || c.id);
    const label = normalizeCatToken(c.label || c.name);
    if (slug === target || label === target) {
      if (slug) tokens.add(slug);
      if (label) tokens.add(label);
    }
  }
  return tokens;
}

/**
 * Shared client-side product filter used by both Store Admin (Products & Stock)
 * and Super Admin (Products). Handles category slug/label equivalence, stock state,
 * and optional text search uniformly.
 */
export function filterAdminProducts<T extends Record<string, any>>(
  products: T[],
  options: {
    category?: string;
    stock?: StockFilterValue;
    search?: string;
    categories?: CategoryOption[];
  }
): T[] {
  const { category = "all", stock = "all", search = "", categories = [] } = options;
  const catTokens = buildCategoryTokenSet(category, categories);
  const query = search.trim().toLowerCase();

  return (products || []).filter((p) => {
    // 1. Category filter
    if (catTokens.size > 0) {
      const pCat = normalizeCatToken(p.category);
      const pSlug = normalizeCatToken(p.categorySlug);
      const pLabel = normalizeCatToken(p.categoryLabel);
      if (!catTokens.has(pCat) && !catTokens.has(pSlug) && !catTokens.has(pLabel)) {
        return false;
      }
    }

    // 2. Stock status filter
    const isInStock = Boolean(p.inStock);
    if (stock === "in_stock" && !isInStock) return false;
    if (stock === "out_of_stock" && isInStock) return false;

    // 3. Search filter
    if (query) {
      const haystack = `${p.name || ""} ${p.categoryLabel || ""} ${p.category || ""} ${p.netWeight || ""}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }

    return true;
  });
}

interface ProductFilterBarProps {
  products: any[];
  categories: CategoryOption[];
  selectedCategory: string;
  onCategoryChange: (category: string) => void;
  selectedStock: StockFilterValue;
  onStockChange: (stock: StockFilterValue) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  filteredCount: number;
  rightSlot?: React.ReactNode;
}

/**
 * Shared DRY toolbar for filtering admin product catalogs by Category,
 * Stock availability (All / In Stock / Out of Stock), and Search query.
 */
export default function ProductFilterBar({
  products,
  categories,
  selectedCategory,
  onCategoryChange,
  selectedStock,
  onStockChange,
  searchQuery,
  onSearchChange,
  filteredCount,
  rightSlot,
}: ProductFilterBarProps) {
  // Build clean deduplicated category dropdown options from API categories + product fallback
  const categoryOptions = useMemo(() => {
    const map = new Map<string, { value: string; label: string }>();

    for (const c of categories || []) {
      const slug = String(c.slug || c.id || "").trim();
      const label = String(c.label || c.name || slug).trim();
      if (!slug || slug.toLowerCase() === "all") continue;
      map.set(slug.toLowerCase(), { value: slug, label });
    }

    // Include any product category missing from fetched /categories list
    for (const p of products || []) {
      const raw = String(p.category || p.categorySlug || p.categoryLabel || "").trim();
      if (!raw) continue;
      const key = raw.toLowerCase();
      const label = String(p.categoryLabel || p.category || raw).trim();
      const alreadyMatched = Array.from(map.values()).some(
        (opt) => opt.value.toLowerCase() === key || opt.label.toLowerCase() === key
      );
      if (!alreadyMatched) {
        map.set(key, { value: raw, label });
      }
    }

    return Array.from(map.values());
  }, [categories, products]);

  // Stock pill counts reflect currently selected category & search so users see exact counts
  const stockScopedProducts = useMemo(
    () =>
      filterAdminProducts(products, {
        category: selectedCategory,
        stock: "all",
        search: searchQuery,
        categories,
      }),
    [products, selectedCategory, searchQuery, categories]
  );

  const inStockCount = useMemo(
    () => stockScopedProducts.filter((p) => Boolean(p.inStock)).length,
    [stockScopedProducts]
  );
  const outOfStockCount = stockScopedProducts.length - inStockCount;

  const hasActiveFilters =
    selectedCategory !== "all" || selectedStock !== "all" || searchQuery.trim().length > 0;

  const stockOptions: { key: StockFilterValue; label: string; count: number; activeBg: string; activeColor: string; activeBorder: string }[] = [
    {
      key: "all",
      label: "All",
      count: stockScopedProducts.length,
      activeBg: "#941717",
      activeColor: "#ffffff",
      activeBorder: "#941717",
    },
    {
      key: "in_stock",
      label: "In Stock",
      count: inStockCount,
      activeBg: "#059669",
      activeColor: "#ffffff",
      activeBorder: "#059669",
    },
    {
      key: "out_of_stock",
      label: "Out of Stock",
      count: outOfStockCount,
      activeBg: "#d97706",
      activeColor: "#ffffff",
      activeBorder: "#d97706",
    },
  ];

  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "12px",
        marginBottom: "18px",
        background: "#ffffff",
        border: "1px solid #ede8e0",
        borderRadius: "14px",
        padding: "12px 14px",
      }}
    >
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "10px", flex: 1, minWidth: "240px" }}>
        {/* Search box */}
        <div
          style={{
            position: "relative",
            display: "flex",
            alignItems: "center",
            flex: "1 1 200px",
            maxWidth: "280px",
            minWidth: "170px",
          }}
        >
          <span
            className="material-symbols-outlined text-[18px]"
            style={{ position: "absolute", left: "10px", color: "#73695b", pointerEvents: "none" }}
          >
            search
          </span>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search product..."
            aria-label="Search products"
            style={{
              width: "100%",
              padding: "8px 28px 8px 34px",
              borderRadius: "9px",
              border: "1px solid #d9d1c5",
              fontSize: "0.84rem",
              color: "#171410",
              background: "#faf8f5",
              outline: "none",
            }}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange("")}
              aria-label="Clear search"
              style={{
                position: "absolute",
                right: "8px",
                background: "transparent",
                border: "none",
                cursor: "pointer",
                color: "#73695b",
                display: "inline-flex",
                padding: 0,
              }}
            >
              <span className="material-symbols-outlined text-[16px]">close</span>
            </button>
          )}
        </div>

        {/* Category dropdown */}
        <select
          value={selectedCategory}
          onChange={(e) => onCategoryChange(e.target.value)}
          aria-label="Filter by category"
          style={{
            padding: "8px 12px",
            borderRadius: "9px",
            border: "1px solid #d9d1c5",
            fontSize: "0.84rem",
            fontWeight: 600,
            color: "#2b251e",
            background: "#faf8f5",
            cursor: "pointer",
            outline: "none",
            minWidth: "160px",
          }}
        >
          <option value="all">All Categories</option>
          {categoryOptions.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        {/* Stock filter pills */}
        <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
          {stockOptions.map((opt) => {
            const isSelected = selectedStock === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                onClick={() => onStockChange(opt.key)}
                style={{
                  padding: "7px 12px",
                  borderRadius: "99px",
                  border: `1px solid ${isSelected ? opt.activeBorder : "#d9d1c5"}`,
                  background: isSelected ? opt.activeBg : "#faf8f5",
                  color: isSelected ? opt.activeColor : "#423b32",
                  fontSize: "0.8rem",
                  fontWeight: 700,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                  whiteSpace: "nowrap",
                  transition: "all 150ms ease",
                }}
              >
                <span>{opt.label}</span>
                <span
                  style={{
                    fontSize: "0.72rem",
                    fontWeight: 800,
                    padding: "1px 6px",
                    borderRadius: "99px",
                    background: isSelected ? "rgba(255,255,255,0.22)" : "#ede8e0",
                    color: isSelected ? "#ffffff" : "#423b32",
                  }}
                >
                  {opt.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Count summary + Clear link */}
        <div style={{ display: "inline-flex", alignItems: "center", gap: "8px", fontSize: "0.78rem", color: "#73695b", fontWeight: 600 }}>
          <span>
            Showing {filteredCount} of {products.length}
          </span>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                onCategoryChange("all");
                onStockChange("all");
                onSearchChange("");
              }}
              style={{
                background: "transparent",
                border: "none",
                color: "#941717",
                fontWeight: 700,
                fontSize: "0.78rem",
                cursor: "pointer",
                textDecoration: "underline",
                padding: 0,
              }}
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {rightSlot && <div style={{ flexShrink: 0 }}>{rightSlot}</div>}
    </div>
  );
}
