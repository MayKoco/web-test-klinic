"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "@/lib/api";
import { ClinicSessionProfile, hasOwnerRole } from "@/lib/clinic-session";
import { clearOwnerSession } from "@/lib/owner-session";
import { STOCK_NOTIFICATION_CHANGE_EVENT, stockNotifications } from "@/lib/stock-notifications";

type SidebarProps = {
  active: "dashboard" | "patients" | "queue" | "scheduling" | "timeline-mock" | "treatments" | "catalog" | "promotions" | "inventory" | "stock-alerts" | "sales" | "payments" | "resources" | "settings" | "users" | "organization" | "commissions";
  profile?: ClinicSessionProfile | null;
  onPermissionsResolved?: (permissions: string[]) => void;
};

type MenuItem = {
  id: SidebarProps["active"];
  href: string;
  icon: string;
  label: string;
  anyPermission?: string[];
  allPermissions?: string[];
};

const groups: Array<{ label: string; ownerOnly?: boolean; items: MenuItem[] }> = [
  { label: "Design lab", items: [{ id: "timeline-mock", href: "/appointments/mock", icon: "▦", label: "นัดหมาย · Timeline API" }] },
  {
    label: "ภาพรวมและบริการ",
    items: [
      { id: "dashboard", href: "/dashboard", icon: "⌂", label: "แดชบอร์ด" },
      { id: "patients", href: "/patients", icon: "○", label: "ลูกค้า", anyPermission: ["PATIENT_VIEW"] },
      { id: "users", href: "/users", icon: "♙", label: "พนักงาน", anyPermission: ["USER_VIEW"] },
      { id: "scheduling", href: "/appointments", icon: "▦", label: "นัดหมาย", anyPermission: ["APPOINTMENT_VIEW"] },
      { id: "queue", href: "/queue", icon: "≋", label: "คิว / Check-in", anyPermission: ["QUEUE_VIEW"] },
      { id: "treatments", href: "/treatments", icon: "+", label: "การรักษา", anyPermission: ["TREATMENT_VIEW"] },
    ],
  },
  {
    label: "สินค้าและการเงิน",
    items: [
      { id: "catalog", href: "/catalog", icon: "◇", label: "ผลิตภัณฑ์และบริการ", anyPermission: ["CATALOG_VIEW"] },
      { id: "promotions", href: "/catalog?tab=BUNDLES", icon: "%", label: "แพ็กเกจและโปรโมชัน", anyPermission: ["CATALOG_VIEW"] },
      { id: "inventory", href: "/inventory", icon: "▤", label: "คลังสินค้า / Lot", anyPermission: ["CATALOG_VIEW"] },
      { id: "stock-alerts", href: "/inventory/alerts", icon: "🔔", label: "แจ้งเตือนคลัง", anyPermission: ["CATALOG_VIEW"] },
      { id: "sales", href: "/sales", icon: "฿", label: "การขาย", anyPermission: ["SALE_VIEW"] },
      { id: "payments", href: "/payments", icon: "▭", label: "การชำระเงิน", anyPermission: ["PAYMENT_VIEW"] },
      { id: "commissions", href: "/commissions", icon: "%", label: "ค่าคอมมิชชันทีม", allPermissions: ["COMMISSION_VIEW", "COMMISSION_MANAGE"] },
    ],
  },
  {
      label: "ตั้งค่าคลินิก",
      items: [
      { id: "resources", href: "/resources", icon: "✚", label: "แพทย์และห้องตรวจ", anyPermission: ["DOCTOR_VIEW", "DOCTOR_SCHEDULE_VIEW"] },
      { id: "settings", href: "/settings", icon: "⚙", label: "ข้อมูลพื้นฐานและตั้งค่า", anyPermission: ["SETTING_VIEW"] },
    ],
  },
  {
    label: "สำหรับเจ้าของ",
    ownerOnly: true,
    items: [
      { id: "organization", href: "/organization", icon: "⌘", label: "องค์กรและสาขา" },
    ],
  },
];

export default function AppSidebar({ active, profile, onPermissionsResolved }: SidebarProps) {
  const [ownerResolved, setOwnerResolved] = useState(false);
  const [permissions, setPermissions] = useState<string[] | null>(null);

  useEffect(() => {
    const token = window.localStorage.getItem("klinic-test-token");
    if (!token) {
      return;
    }

    let cancelled = false;
    apiRequest<{ roles: string[]; permissions: string[] }>("/auth/me/permissions", { token })
      .then((result) => {
        if (cancelled) return;
        setPermissions(result.data.permissions);
        onPermissionsResolved?.(result.data.permissions);
        setOwnerResolved(result.data.roles.includes("OWNER"));
        const saved = window.localStorage.getItem("klinic-test-profile");
        if (!saved) return;
        const current = JSON.parse(saved) as ClinicSessionProfile;
        window.localStorage.setItem(
          "klinic-test-profile",
          JSON.stringify({ ...current, roles: result.data.roles }),
        );
      })
      .catch(() => {
        if (!cancelled) {
          setPermissions([]);
          onPermissionsResolved?.([]);
          setOwnerResolved(false);
        }
      });

    return () => { cancelled = true; };
  }, [profile, onPermissionsResolved]);

  const [unreadCount, setUnreadCount] = useState(0);
  const canViewStockAlerts = permissions?.includes("CATALOG_VIEW") ?? false;

  useEffect(() => {
    const token = localStorage.getItem("klinic-test-token");
    if (!canViewStockAlerts || !token) return;

    let request: AbortController | undefined;
    const refresh = () => {
      if (document.visibilityState === "hidden") return;
      request?.abort();
      const current = new AbortController();
      request = current;
      void stockNotifications.unreadCount(token, current.signal)
        .then(({ data }) => {
          if (!current.signal.aborted) setUnreadCount(data.unreadCount);
        })
        .catch(() => {});
    };

    refresh();
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener(STOCK_NOTIFICATION_CHANGE_EVENT, refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      request?.abort();
      window.clearInterval(timer);
      window.removeEventListener(STOCK_NOTIFICATION_CHANGE_EVENT, refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [canViewStockAlerts]);

  const unreadLabel = unreadCount > 99 ? "99+" : unreadCount;
  const alertLabel = unreadCount > 0 ? `แจ้งเตือนคลัง ยังไม่อ่าน ${unreadCount} รายการ` : "แจ้งเตือนคลัง";
  const ownerVisible = profile?.roles ? hasOwnerRole(profile) : ownerResolved;
  const visibleGroups = groups
    .filter((group) => !group.ownerOnly || ownerVisible)
    .map((group) => ({
      ...group,
      items: group.items.filter((item) =>
        (!item.anyPermission || item.anyPermission.some((permission) => permissions?.includes(permission))) &&
        (!item.allPermissions || item.allPermissions.every((permission) => permissions?.includes(permission))),
      ),
    }))
    .filter((group) => group.items.length > 0);

  function logout() {
    window.localStorage.removeItem("klinic-test-token");
    window.localStorage.removeItem("klinic-test-profile");
    clearOwnerSession();
    window.location.replace("/login");
  }

  return (
    <>
      <aside className="sidebar app-sidebar">
        <a className="brand sidebar-brand" href="/dashboard">
          <div className="brand-mark small">K<span>+</span></div>
          <div><strong>Klinic</strong><small>CLINIC OS</small></div>
        </a>

        <nav className="sidebar-menu" aria-label="เมนูหลัก">
          {visibleGroups.map(group => (
            <section className="sidebar-group" key={group.label}>
              <p>{group.label}</p>
              {group.items.map(item => (
                <a
                  key={`${item.href}-${item.label}`}
                  href={item.href}
                  className={active === item.id ? "active" : ""}
                  aria-current={active === item.id ? "page" : undefined}
                  aria-label={item.id === "stock-alerts" ? alertLabel : undefined}
                >
                  <span className="sidebar-icon" aria-hidden="true">{item.icon}</span>
                  <span>{item.label}</span>
                  {item.id === "queue" && <i>LIVE</i>}
                  {item.id === "stock-alerts" && unreadCount > 0 && <i aria-hidden="true">{unreadLabel}</i>}
                </a>
              ))}
            </section>
          ))}
        </nav>

        <div className="sidebar-session">
          <div className="sidebar-foot">
            <span className="profile-avatar">{(profile?.name ?? "K").slice(0, 1).toUpperCase()}</span>
            <div><b>{profile?.clinicCode ?? "Connected"}</b><small>{profile?.name ?? "Authenticated session"}</small></div>
            <span className="online-dot" />
          </div>
          <button className="sidebar-logout" type="button" onClick={logout}>
            <span aria-hidden="true">↪</span>
            ออกจากระบบ
          </button>
        </div>
      </aside>
      <nav className="mobile-app-nav" aria-label="เมนูหลักบนมือถือ">
        {visibleGroups.map((group) => group.items.map((item) => (
          <a key={`mobile-${item.href}`} href={item.href} className={active === item.id ? "active" : ""} aria-current={active === item.id ? "page" : undefined} aria-label={item.id === "stock-alerts" ? alertLabel : undefined}>
            <span aria-hidden="true">{item.icon}</span><b>{item.id === "stock-alerts" && unreadCount > 0 ? `แจ้งเตือน ${unreadLabel}` : item.label.replace(" / Check-in", "")}</b>
          </a>
        )))}
        <button className="mobile-logout" type="button" onClick={logout}>
          <span aria-hidden="true">↪</span><b>ออกจากระบบ</b>
        </button>
      </nav>
    </>
  );
}
