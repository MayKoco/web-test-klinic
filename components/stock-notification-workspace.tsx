"use client";

import { useEffect, useState } from "react";
import AppSidebar from "@/components/app-sidebar";
import { ApiClientError } from "@/lib/api";
import type { ClinicSessionProfile } from "@/lib/clinic-session";
import { STOCK_NOTIFICATION_CHANGE_EVENT, stockNotifications, type StockNotification } from "@/lib/stock-notifications";

const labels = {
  OUT_OF_STOCK: "หมดสต็อก",
  LOW_STOCK: "ถึงจุดแจ้งเตือนสต็อกต่ำ",
  LOT_EXPIRING: "Lot ใกล้หมดอายุ",
  LOT_EXPIRED: "Lot หมดอายุ",
} satisfies Record<StockNotification["type"], string>;

const quantity = new Intl.NumberFormat("th-TH", { maximumFractionDigits: 3 });
const calendarDate = new Intl.DateTimeFormat("th-TH", {
  dateStyle: "medium",
  timeZone: "Asia/Bangkok",
});

function stockHref(item: StockNotification) {
  const query = new URLSearchParams({ productId: item.productId });
  if (item.lotId) query.set("lotId", item.lotId);
  return `/inventory?${query}`;
}

function loadError(error: unknown) {
  if (error instanceof ApiClientError) {
    if (error.status === 403) return "บัญชีนี้ไม่มีสิทธิ์ดูแจ้งเตือนคลังสินค้า";
    return `${error.code} · ${error.message}`;
  }
  return "โหลดแจ้งเตือนคลังไม่สำเร็จ";
}

export default function StockNotificationWorkspace() {
  const [session, setSession] = useState<{ token: string; profile: ClinicSessionProfile | null }>();
  const [page, setPage] = useState(1);
  const [refreshKey, setRefreshKey] = useState(0);
  const [result, setResult] = useState<{ page: number; refreshKey: number; items: StockNotification[]; totalPages: number; error?: string }>();
  const [reading, setReading] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const token = session?.token;
  const current = result?.page === page && result.refreshKey === refreshKey ? result : undefined;

  useEffect(() => {
    let profile: ClinicSessionProfile | null = null;
    try {
      profile = JSON.parse(localStorage.getItem("klinic-test-profile") ?? "null") as ClinicSessionProfile | null;
    } catch {}
    const token = localStorage.getItem("klinic-test-token") ?? "";
    queueMicrotask(() => setSession({ token, profile }));
  }, []);

  useEffect(() => {
    if (!token) return;
    const request = new AbortController();
    stockNotifications.list(token, page, request.signal)
      .then(({ data, meta }) => {
        if (request.signal.aborted) return;
        setResult({ page, refreshKey, items: data, totalPages: meta?.totalPages ?? 1 });
      })
      .catch((error: unknown) => {
        if (request.signal.aborted) return;
        setResult({ page, refreshKey, items: [], totalPages: 0, error: loadError(error) });
      });
    return () => request.abort();
  }, [token, page, refreshKey]);

  async function markRead(id: string) {
    if (!token) return;
    setReading(id);
    setReadError(null);
    try {
      const { data } = await stockNotifications.markRead(token, id);
      setResult((previous) => previous && ({
        ...previous,
        items: previous.items.map((item) => item.id === id ? { ...item, readAt: data.readAt } : item),
      }));
      window.dispatchEvent(new Event(STOCK_NOTIFICATION_CHANGE_EVENT));
    } catch (error) {
      setReadError(loadError(error));
    } finally {
      setReading(null);
    }
  }

  if (session && !token) {
    return (
      <main className="login-required">
        <div><strong>ต้องเข้าสู่ระบบก่อน</strong><p>เข้าสู่ระบบคลินิกเพื่อดูแจ้งเตือนของสาขา</p><a href="/login">ไปหน้าเข้าสู่ระบบ</a></div>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <AppSidebar active="stock-alerts" profile={session?.profile} />
      <section className="workspace">
        <header className="topbar inventory-topbar">
          <div><h1>แจ้งเตือนคลังสินค้า</h1></div>
          <div className="inventory-header-actions">
            <a className="ghost-button" href="/inventory">เปิดคลังสินค้า</a>
            <button className="ghost-button" type="button" disabled={!current || reading !== null} onClick={() => setRefreshKey((key) => key + 1)}>รีเฟรช</button>
          </div>
        </header>
        <div className="content stock-notification-content">
          {readError && <p className="notice error" role="alert">{readError}</p>}
          <section className="panel stock-notification-panel" aria-label="แจ้งเตือนของสาขา" aria-busy={!current}>
            {!current && <p className="stock-notification-state" role="status">กำลังโหลดแจ้งเตือน…</p>}
            {current?.error && <p className="stock-notification-state" role="alert">{current.error}</p>}
            {current && !current.error && current.items.length === 0 && <p className="stock-notification-state">ยังไม่มีแจ้งเตือนสำหรับสาขานี้</p>}
            {!!current?.items.length && (
              <ul className="stock-notification-list">
                {current.items.map((item) => (
                  <li key={item.id} className={!item.readAt && !item.resolvedAt ? "unread" : undefined}>
                    <div>
                      <a className="stock-notification-link" href={stockHref(item)}>{item.productName}</a>
                      <p>
                        {labels[item.type]}
                        {item.lotNumber && ` · ${item.lotNumber}`}
                        {item.expiresAt && ` · หมดอายุ ${calendarDate.format(new Date(item.expiresAt))}`}
                      </p>
                      <small>
                        {item.lotId ? "คงเหลือตอนแจ้ง " : "พร้อมเบิกตอนแจ้ง "}
                        {quantity.format(Number(item.quantity))} {item.unit}
                        {item.minimumQuantity != null && ` · ขั้นต่ำ ${quantity.format(Number(item.minimumQuantity))} ${item.unit}`}
                        {item.resolvedAt && " · สิ้นสุดแล้ว"}
                      </small>
                    </div>
                    <div className="stock-notification-actions">
                      <time dateTime={item.createdAt}>{calendarDate.format(new Date(item.createdAt))}</time>
                      {!item.readAt ? (
                        <button className="ghost-button" type="button" disabled={reading !== null} onClick={() => void markRead(item.id)} aria-label={`ทำเครื่องหมายว่าอ่านแล้ว ${item.productName}`}>
                          {reading === item.id ? "กำลังบันทึก…" : "ทำเครื่องหมายว่าอ่านแล้ว"}
                        </button>
                      ) : <small>อ่านแล้ว</small>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {current && current.totalPages > 1 && (
              <nav className="stock-notification-pagination" aria-label="หน้ารายการแจ้งเตือน">
                <button type="button" className="ghost-button" disabled={page <= 1 || reading !== null} onClick={() => setPage(page - 1)}>ก่อนหน้า</button>
                <span>หน้า {page} / {current.totalPages}</span>
                <button type="button" className="ghost-button" disabled={page >= current.totalPages || reading !== null} onClick={() => setPage(page + 1)}>ถัดไป</button>
              </nav>
            )}
          </section>
        </div>
      </section>
    </main>
  );
}
