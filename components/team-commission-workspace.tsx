"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import AppSidebar from "@/components/app-sidebar";
import { apiRequest, type ApiEnvelope } from "@/lib/api";
import styles from "./team-commission-workspace.module.css";

type TeamRow = {
  userId: string;
  firstName: string;
  lastName: string;
  status: string;
  paymentCount: number;
  baseAmount: string;
  commissionAmount: string;
};

type TeamMeta = NonNullable<ApiEnvelope<unknown>["meta"]> & {
  from: string;
  to: string;
  totalPaymentCount: number;
  totalCommissionAmount: string;
  totalBaseAmount: string;
};

type PaymentRow = {
  paymentId: string;
  paymentNo: string;
  saleNo: string;
  paidAt: string;
  baseAmount: string;
  commissionAmount: string;
};

const currency = new Intl.NumberFormat("th-TH", { style: "currency", currency: "THB" });
const dateTime = new Intl.DateTimeFormat("th-TH", { timeZone: "Asia/Bangkok", dateStyle: "medium", timeStyle: "short" });
const money = (amount: string) => currency.format(Number(amount));
const currentMonth = () => new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Bangkok",
  year: "numeric",
  month: "2-digit",
}).format(new Date());

function useReport<T>(token: string, path: string | null) {
  const [state, setState] = useState<{ path: string; token: string; result?: ApiEnvelope<T[]>; error?: string }>();
  useEffect(() => {
    if (!path || !token) return;
    const abort = new AbortController();
    apiRequest<T[]>(path, { token, signal: abort.signal })
      .then((result) => { if (!abort.signal.aborted) setState({ path, token, result }); })
      .catch((error: unknown) => {
        if (!abort.signal.aborted) {
          setState({ path, token, error: error instanceof Error ? error.message : "โหลดรายงานไม่สำเร็จ" });
        }
      });
    return () => abort.abort();
  }, [path, token]);
  return state?.path === path && state.token === token ? state : undefined;
}

function Pages({ page, totalPages, onChange }: { page: number; totalPages: number; onChange: (page: number) => void }) {
  if (totalPages <= 1) return null;
  return <nav className={styles.pagination} aria-label="เปลี่ยนหน้ารายงาน">
    <button type="button" className="ghost-button" disabled={page <= 1} onClick={() => onChange(page - 1)}>ก่อนหน้า</button>
    <span>หน้า {page} / {totalPages}</span>
    <button type="button" className="ghost-button" disabled={page >= totalPages} onClick={() => onChange(page + 1)}>ถัดไป</button>
  </nav>;
}

export default function TeamCommissionWorkspace() {
  const [token, setToken] = useState<string | null>(null);
  const [month, setMonth] = useState(currentMonth);
  const [page, setPage] = useState(1);
  const [member, setMember] = useState<TeamRow | null>(null);
  const [detailPage, setDetailPage] = useState(1);
  const detailRef = useRef<HTMLElement>(null);

  useEffect(() => {
    queueMicrotask(() => setToken(localStorage.getItem("klinic-test-token") ?? ""));
  }, []);
  useEffect(() => {
    if (member) detailRef.current?.focus();
  }, [member]);

  const team = useReport<TeamRow>(token ?? "", month ? `/commissions/team?month=${encodeURIComponent(month)}&page=${page}` : null);
  const summary = team?.result?.meta as TeamMeta | undefined;
  const detailQuery = summary && new URLSearchParams({
    from: summary.from, to: summary.to, page: String(detailPage),
  });
  const detail = useReport<PaymentRow>(token ?? "", member && detailQuery
    ? `/commissions/users/${encodeURIComponent(member.userId)}?${detailQuery}`
    : null);

  if (token === null) return <p className="catalog-loading">กำลังโหลด…</p>;
  if (!token) return <main className="catalog-auth"><Link href="/login" className="primary-button">เข้าสู่ระบบเพื่อดูรายงาน</Link></main>;

  return <main className="app-shell">
    <AppSidebar active="commissions" />
    <section className="workspace">
      <header className="topbar">
        <h1>ค่าคอมมิชชันทีม</h1>
        <label className={styles.month}>
          เดือนที่รับชำระ
          <input type="month" value={month} onInput={(event) => {
            if (!event.currentTarget.value) return;
            setMonth(event.currentTarget.value);
            setPage(1);
            setMember(null);
            setDetailPage(1);
          }} />
        </label>
      </header>
      <div className={`content ${styles.content}`}>
        {team?.error && <p role="alert" className="notice error">{team.error}</p>}
        {!team && <p role="status">กำลังโหลดค่าคอมมิชชันทีม…</p>}
        {summary && <section className={styles.metrics} aria-label="ยอดรวมสาขา">
          <div className="panel">ค่าคอมมิชชันรวม<strong>{money(summary.totalCommissionAmount)}</strong></div>
          <div className="panel">ฐานคิดค่าคอมรวม<strong>{money(summary.totalBaseAmount)}</strong></div>
          <div className="panel">รายการรับชำระที่มีค่าคอม<strong>{summary.totalPaymentCount}</strong></div>
        </section>}
        {team?.result && <section className="panel">
          <h2>ค่าคอมแยกตามพนักงาน</h2>
          {team.result.data.length ? <div className={styles.overflow}>
            <table className={styles.table}>
              <thead><tr><th>พนักงาน</th><th>รายการ</th><th>ฐานคิดค่าคอม</th><th>ค่าคอมมิชชัน</th><th>รายละเอียด</th></tr></thead>
              <tbody>{team.result.data.map((row) => <tr key={row.userId}>
                <th scope="row">{row.firstName} {row.lastName}</th>
                <td>{row.paymentCount}</td><td>{money(row.baseAmount)}</td><td>{money(row.commissionAmount)}</td>
                <td><button type="button" className="ghost-button" aria-label={`ดูรายละเอียด ${row.firstName} ${row.lastName}`} onClick={() => {
                  setDetailPage(1);
                  setMember(row);
                }}>ดูรายละเอียด</button></td>
              </tr>)}</tbody>
            </table>
          </div> : <p className="muted">ไม่มีพนักงานในเดือนที่เลือก</p>}
          <Pages page={page} totalPages={summary?.totalPages ?? 0} onChange={setPage} />
        </section>}
        {member && <section className="panel" tabIndex={-1} ref={detailRef}>
          <div className={styles.detail}>
            <h2>ค่าคอมมิชชันของ {member.firstName} {member.lastName}</h2>
            <button type="button" className="ghost-button" onClick={() => setMember(null)}>ปิดรายละเอียด</button>
          </div>
          {detail?.error && <p role="alert" className="notice error">{detail.error}</p>}
          {!detail && <p role="status">กำลังโหลดรายการรับชำระ…</p>}
          {detail?.result && (detail.result.data.length ? <div className={styles.overflow}>
            <table className={styles.table}>
              <thead><tr><th>รับชำระเมื่อ</th><th>เลขชำระ</th><th>เลขบิล</th><th>ฐานคิดค่าคอม</th><th>ค่าคอมมิชชัน</th></tr></thead>
              <tbody>{detail.result.data.map((row) => <tr key={row.paymentId}>
                <td>{dateTime.format(new Date(row.paidAt))}</td><td>{row.paymentNo}</td><td>{row.saleNo}</td>
                <td>{money(row.baseAmount)}</td><td>{money(row.commissionAmount)}</td>
              </tr>)}</tbody>
            </table>
          </div> : <p className="muted">ไม่มีรายการค่าคอมสำหรับเดือนนี้</p>)}
          <Pages page={detailPage} totalPages={detail?.result?.meta?.totalPages ?? 0} onChange={setDetailPage} />
        </section>}
      </div>
    </section>
  </main>;
}
