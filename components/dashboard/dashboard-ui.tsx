"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ApiClientError, apiRequest } from "@/lib/api";
import styles from "./dashboard.module.css";

export function useDashboardData<T>(token: string, path: string | null, revision = 0) {
  const requestKey = token && path ? `${token}:${path}:${revision}` : "";
  const [state, setState] = useState<{ key: string; data?: T; totalPages?: number; error?: string }>({ key: "" });
  useEffect(() => {
    if (!token || !path) return;
    const controller = new AbortController();
    apiRequest<T>(path, { token, signal: controller.signal }).then(({ data, meta }) => {
      if (!controller.signal.aborted) setState({ key: requestKey, data, totalPages: meta?.totalPages });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setState({ key: requestKey, error: dashboardError(error) });
    });
    return () => controller.abort();
  }, [token, path, requestKey]);
  return state.key === requestKey ? { ...state, loading: false } : { loading: Boolean(requestKey), data: undefined, totalPages: undefined, error: undefined };
}

export function useDashboardRefresh() {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const refreshOnReturn = () => {
      if (document.visibilityState === "visible") setRevision(value => value + 1);
    };
    document.addEventListener("visibilitychange", refreshOnReturn);
    return () => document.removeEventListener("visibilitychange", refreshOnReturn);
  }, []);
  return { revision, reload: () => setRevision(value => value + 1) };
}

export function dashboardError(error: unknown) {
  if (error instanceof ApiClientError) {
    if (error.status === 401) return "เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง";
    if (error.status === 403) return "บัญชีนี้ไม่มีสิทธิ์เข้าถึงข้อมูลส่วนนี้";
    return error.message;
  }
  return "เชื่อมต่อระบบไม่สำเร็จ กรุณาลองอีกครั้ง";
}

export const count = (value: number) => new Intl.NumberFormat("th-TH").format(value);
export const money = (value: string | number, currency = "THB") =>
  new Intl.NumberFormat("th-TH", { style: "currency", currency: currency.toUpperCase() }).format(Number(value));
export function localDay(timeZone = "Asia/Bangkok", date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

export function Metric({ label, value, tone = "blue", note, href }: {
  label: string; value: ReactNode; tone?: "blue" | "green" | "amber" | "violet"; note?: ReactNode; href?: string;
}) {
  const body = <><span>{label}</span><strong>{value}</strong>{note && <small>{note}</small>}</>;
  return href
    ? <a className={styles.metric} data-tone={tone} href={href}>{body}<span className={styles.arrow} aria-hidden="true">↗</span></a>
    : <article className={styles.metric} data-tone={tone}>{body}</article>;
}

export function Panel({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return <section className={styles.panel}><header><h2>{title}</h2>{action}</header>{children}</section>;
}

export function FeedState({ loading, error, retry }: { loading?: boolean; error?: string; retry?: () => void }) {
  if (loading) return <p className={styles.state} role="status">กำลังโหลดข้อมูล…</p>;
  if (error) return <div className={styles.state} role="alert"><p>{error}</p>{retry && <button type="button" onClick={retry}>ลองอีกครั้ง</button>}</div>;
  return null;
}

export function Empty({ children = "ไม่มีรายการ" }: { children?: ReactNode }) {
  return <p className={styles.empty}>{children}</p>;
}

export function Drawer({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const current = dialog.current;
    current?.showModal();
    return () => current?.close();
  }, []);
  return <dialog ref={dialog} aria-label={title} className={styles.drawer} onCancel={(event) => { event.preventDefault(); close(); }}
    onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
    <div className={styles.drawerBody}>
      <header><h2>{title}</h2><button type="button" onClick={close} aria-label="ปิดรายละเอียด" autoFocus>×</button></header>
      {children}
    </div>
  </dialog>;
}
