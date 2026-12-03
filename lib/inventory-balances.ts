import { apiRequest } from "@/lib/api";
import { STOCK_EXPIRING_WINDOW_MS } from "@/lib/stock-notifications";

export type ProductClass = "GENERAL" | "MEDICINE" | "MEDICAL_SUPPLY";
export type Lot = { id: string; lotNumber: string; manufacturedAt?: string; expiresAt?: string; onHand: string };
export type Stock = {
  productId: string;
  code: string;
  name: string;
  unit: string;
  productClass: ProductClass;
  trackLot: boolean;
  trackExpiry: boolean;
  totalOnHand: string;
  availableStock?: string;
  expiredStock?: string;
  minStock: string;
  shortage: string;
  unallocatedOnHand: string;
  systemLotBalance?: string;
  lots: Lot[];
};
export type StockSummary = {
  availableStock: string;
  totalOnHand: string;
  expiredStock: string;
  counts: { total: number; lowStock: number; outOfStock: number; expiring: number; expired: number };
};
export const stockStatusLabels = {
  low: "สินค้าใกล้หมด",
  empty: "สินค้าหมด",
  expiring: "มี Lot ใกล้หมดอายุ",
  expired: "มี Lot หมดอายุ",
} as const;

export type StockStatus = keyof typeof stockStatusLabels;
const stockStatuses = Object.keys(stockStatusLabels) as StockStatus[];
export const stockFilters = ["all", ...stockStatuses] as const;

export function lotExpiryStatus(lot: Lot, now: number) {
  if (!lot.expiresAt || Number(lot.onHand) <= 0 || lot.lotNumber === "SYSTEM-UNALLOCATED") return null;
  const expiresAt = new Date(lot.expiresAt).getTime();
  if (expiresAt <= now) return "expired";
  if (expiresAt <= now + STOCK_EXPIRING_WINDOW_MS) return "expiring";
  return null;
}

export function getStockStatuses(item: Stock, now: number): StockStatus[] {
  const available = Number(item.availableStock ?? item.totalOnHand);
  const minimum = Number(item.minStock);
  const expiryStatuses = new Set(item.lots.map(lot => lotExpiryStatus(lot, now)));
  const matches = {
    low: available > 0 && minimum > 0 && available <= minimum,
    empty: available <= 0,
    expiring: expiryStatuses.has("expiring"),
    expired: Number(item.expiredStock ?? 0) > 0 || expiryStatuses.has("expired"),
  };
  return stockStatuses.filter(status => matches[status]);
}

export async function loadStock(token: string, productId?: string, signal?: AbortSignal) {
  const params = new URLSearchParams({ includeZero: "true", limit: "100", sortBy: "name", sortOrder: "asc" });
  if (productId) params.set("productId", productId);
  const firstPage = await apiRequest<Stock[]>(`/inventory/stock?${params}`, { token, signal });
  const items = [...firstPage.data];
  const totalPages = firstPage.meta?.totalPages ?? 1;
  for (let page = 2; page <= totalPages; page += 1) {
    params.set("page", String(page));
    const result = await apiRequest<Stock[]>(`/inventory/stock?${params}`, { token, signal });
    items.push(...result.data);
  }
  return items;
}

