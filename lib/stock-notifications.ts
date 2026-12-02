import { apiRequest } from "@/lib/api";

export const STOCK_EXPIRING_WINDOW_MS = 7 * 86_400_000;
export const STOCK_NOTIFICATION_CHANGE_EVENT = "klinic:stock-notification-change";

export type StockNotification = {
  id: string;
  productId: string;
  productName: string;
  lotId: string | null;
  lotNumber: string | null;
  type: "OUT_OF_STOCK" | "LOW_STOCK" | "LOT_EXPIRING" | "LOT_EXPIRED";
  quantity: string;
  minimumQuantity?: string | null;
  unit: string;
  expiresAt: string | null;
  createdAt: string;
  resolvedAt: string | null;
  readAt: string | null;
};

export const stockNotifications = {
  list(token: string, page: number, signal?: AbortSignal) {
    return apiRequest<StockNotification[]>(`/inventory/alerts?page=${page}&limit=20`, { token, signal });
  },
  unreadCount(token: string, signal: AbortSignal) {
    return apiRequest<{ unreadCount: number }>("/inventory/alerts/unread-count", { token, signal });
  },
  markRead(token: string, id: string) {
    return apiRequest<{ id: string; readAt: string }>(`/inventory/alerts/${encodeURIComponent(id)}/read`, {
      token,
      method: "POST",
    });
  },
};
