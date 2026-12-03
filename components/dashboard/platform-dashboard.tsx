"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ApiClientError, apiRequest } from "@/lib/api";
import { count, dashboardError, Drawer, Empty, FeedState, localDay, Metric, money, Panel, useDashboardData, useDashboardRefresh } from "./dashboard-ui";
import styles from "./dashboard.module.css";

type Action = "request-review" | "transfer-review" | "package-renewal";
type Overview = {
  summary: { organizations: number; activeOrganizations: number; enabledBranches: number };
  provisioning: { inProgress: number; succeeded: number; failed: number };
  actions?: { type: Action; count: number }[];
  collections?: { currency: string; paymentMethod: string; count: number; grossAmountMinor: number }[];
};
type Order = { id: string; clinicName: string; packageName: string; requestStatus: string; paymentStatus: string; status: string; purpose: string };
const labels: Record<Action, string> = { "request-review": "คำขอรอรับเรื่องหรืออนุมัติ Free", "transfer-review": "รอตรวจสอบเงินโอน", "package-renewal": "คำขอต่ออายุแพ็กเกจ" };
const statuses: Record<string, string> = { SUBMITTED: "รอรับเรื่อง", ACCEPTED: "รับเรื่องแล้ว", UNDER_REVIEW: "รอตรวจหลักฐาน", VERIFIED: "ยืนยันแล้ว", APPROVED: "อนุมัติแล้ว", AWAITING_TRANSFER: "รอโอน", NOT_REQUIRED: "ไม่ต้องชำระ", READY: "พร้อมใช้งาน", PENDING: "รอดำเนินการ", PROVISIONING: "กำลังสร้างสาขา", PAID: "ชำระแล้ว", FAILED: "สร้างสาขาไม่สำเร็จ", WAITING_EFFECTIVE: "รอวันเริ่มต้น", NEEDS_RESUBMISSION: "รอส่งหลักฐานใหม่" };
const storageKey = "klinic-web-test-platform-token";

function nextDay(day: string) {
  const value = new Date(`${day}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + 1);
  return value.toISOString().slice(0, 10);
}
function consoleLink(origin: string, workspace: string, id?: string) {
  const url = new URL("/", origin);
  url.searchParams.set("workspace", workspace);
  if (id) url.searchParams.set("checkoutId", id);
  return url.toString();
}

export default function PlatformDashboard({ consoleOrigin }: { consoleOrigin: string }) {
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [action, setAction] = useState<Action | null>(null);
  const { revision, reload } = useDashboardRefresh();
  const [today] = useState(() => localDay());
  const [from, setFrom] = useState(() => `${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const valid = Boolean(from && to && from <= to);
  const query = valid ? new URLSearchParams({ from: `${from}T00:00:00+07:00`, to: `${nextDay(to)}T00:00:00+07:00` }) : null;
  const result = useDashboardData<Overview>(token ?? "", query ? `/platform/dashboard?${query}` : null, revision);

  useEffect(() => {
    const saved = sessionStorage.getItem(storageKey) ?? "";
    queueMicrotask(() => setToken(saved));
  }, []);

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setLoginError("");
    try {
      const { data } = await apiRequest<{ accessToken: string }>("/platform/auth/login", {
        method: "POST", body: JSON.stringify({ email: form.get("email"), password: form.get("password") }),
      });
      sessionStorage.setItem(storageKey, data.accessToken);
      setToken(data.accessToken);
    } catch (error) {
      setLoginError(error instanceof ApiClientError && error.status === 401
        ? "อีเมลหรือรหัสผ่าน Platform ไม่ถูกต้อง" : dashboardError(error));
    } finally {
      setBusy(false);
    }
  }

  function logout() {
    sessionStorage.removeItem(storageKey);
    setAction(null);
    setToken("");
  }

  if (token === null) return <main className={styles.platform}><FeedState loading /></main>;
  if (!token) return <main className={styles.login}>
    <Panel title="เข้าสู่ Platform Dashboard">
      <form onSubmit={login}>
        <label>อีเมล Platform Admin<input name="email" type="email" autoComplete="username" required /></label>
        <label>รหัสผ่าน<input name="password" type="password" autoComplete="current-password" required /></label>
        <button type="submit" disabled={busy}>{busy ? "กำลังเข้าสู่ระบบ…" : "เข้าสู่ระบบ Platform"}</button>
        {loginError && <p role="alert">{loginError}</p>}
        <a href="/login">เข้าสู่ระบบคลินิก ↗</a>
      </form>
    </Panel>
  </main>;

  return <main className={`${styles.platform} ${styles.main}`}>
    <header className={styles.hero}>
      <div><p>ผู้ดูแลแพลตฟอร์ม</p><h1>แดชบอร์ด Platform</h1></div>
      <div className={styles.filters}>
        <label>ตั้งแต่<input type="date" value={from} onInput={event => setFrom(event.currentTarget.value)} required /></label>
        <label>ถึงวันที่<input type="date" value={to} onInput={event => setTo(event.currentTarget.value)} required /></label>
        <button type="button" onClick={reload} disabled={result.loading || !valid}>รีเฟรช</button>
        <button type="button" onClick={logout}>ออกจากระบบ</button>
      </div>
    </header>
    {!valid && <FeedState error="กรุณาเลือกวันที่เริ่มต้นและวันสิ้นสุดให้ถูกต้อง" />}
    <FeedState error={result.error} loading={result.loading} retry={reload} />
    {result.data && <>
      <section className={styles.metrics} aria-label="ภาพรวมองค์กรและสาขา">
        <Metric label="องค์กรทั้งหมด" value={count(result.data.summary.organizations)} href={consoleLink(consoleOrigin, "องค์กรและสาขา")} />
        <Metric label="องค์กรที่เปิดใช้งาน" value={count(result.data.summary.activeOrganizations)} tone="violet" />
        <Metric label="สาขาพร้อมใช้งาน" value={count(result.data.summary.enabledBranches)} tone="green" />
      </section>
      <div className={styles.columns}>
        <Panel title="งานสร้างสาขาในช่วงที่เลือก" action={<a href={consoleLink(consoleOrigin, "Provisioning")}>ดูงาน ↗</a>}>
          <div className={styles.metrics}>
            <Metric label="กำลังดำเนินการ" value={count(result.data.provisioning.inProgress)} />
            <Metric label="สำเร็จ" value={count(result.data.provisioning.succeeded)} tone="green" />
            <Metric label="ล้มเหลว" value={count(result.data.provisioning.failed)} tone="amber" />
          </div>
        </Panel>
        {result.data.actions && <Panel title="รายการที่ต้องดำเนินการ">
          <div className={styles.issues}>{result.data.actions.map(item => <button key={item.type} type="button" className={styles.issue} onClick={() => setAction(item.type)}>
            <span>{labels[item.type]}</span><strong>{count(item.count)}</strong>
          </button>)}</div>
        </Panel>}
      </div>
      {result.data.collections && <Panel title="ยอดรับชำระ Subscription">
        {result.data.collections.length ? <ul className={styles.list}>{result.data.collections.map(row => <li key={`${row.currency}-${row.paymentMethod}`}>
          <div><strong>{row.paymentMethod === "BANK_TRANSFER" ? "โอนธนาคารที่ยืนยันแล้ว" : "Stripe"}</strong><small>{count(row.count)} รายการ · {row.currency.toUpperCase()}</small></div>
          <strong>{money(row.grossAmountMinor / 100, row.currency)}</strong>
        </li>)}</ul> : <Empty>ไม่มีการชำระสำเร็จในช่วงนี้</Empty>}
      </Panel>}
      {action && <OrderDrawer key={action} action={action} token={token} consoleOrigin={consoleOrigin} close={() => setAction(null)} />}
    </>}
  </main>;
}

function OrderDrawer({ action, token, consoleOrigin, close }: { action: Action; token: string; consoleOrigin: string; close: () => void }) {
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const source = useDashboardData<Order[]>(token, `/platform/dashboard/actions/${action}?page=${page}&limit=10`, revision);
  return <Drawer title={labels[action]} close={close}>
    <FeedState error={source.error} loading={source.loading} retry={() => setRevision(value => value + 1)} />
    {source.data && (source.data.length ? <ul className={styles.list}>{source.data.map(order => <li key={order.id}>
      <div><strong>{order.clinicName}</strong><small>{order.packageName} · {order.id.slice(0, 12)}</small>
      <small>{[order.requestStatus, order.paymentStatus, order.status].map(status => statuses[status] ?? status).join(" · ")}</small></div>
      <a href={consoleLink(consoleOrigin, "คำขอโอนชำระ", order.id)}>เปิดคำขอ ↗</a>
    </li>)}</ul> : <Empty />)}
    {source.totalPages !== undefined && source.totalPages > 1 && <nav className={styles.pager} aria-label="หน้ารายการคำขอ">
      <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>ก่อนหน้า</button>
      <span>หน้า {page} / {source.totalPages}</span>
      <button type="button" disabled={page >= source.totalPages} onClick={() => setPage(page + 1)}>ถัดไป</button>
    </nav>}
  </Drawer>;
}
