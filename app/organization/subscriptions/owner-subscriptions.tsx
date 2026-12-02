"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ApiClientError } from "@/lib/api";
import { errorText, formatDate, ownerDirectory, ownerOrganizationPath } from "./renewal-api";
import RenewalPanel from "./renewal-panel";
import styles from "./renewal.module.css";

type Organization = { id: string; name: string };
type Plan = { id: string; packageName: string; expiresAt: string | null };
type LoadState<T> = { data: T; error?: never } | { data?: never; error: string };

export default function OwnerSubscriptions({
  preferredOrganization,
  preferredSubscription,
}: {
  preferredOrganization?: string;
  preferredSubscription?: string;
}) {
  const [directory, setDirectory] = useState<LoadState<Organization[]> | null>(null);
  const [organizationId, setOrganizationId] = useState(preferredOrganization ?? "");
  const [revision, setRevision] = useState(0);
  const [loginRequired, setLoginRequired] = useState(false);

  const requireLogin = useCallback(() => setLoginRequired(true), []);
  useEffect(() => {
    let active = true;
    void ownerDirectory<Organization>("/owner/organizations?sortBy=name&sortOrder=asc")
      .then((organizations) => {
        if (!active) return;
        setDirectory({ data: organizations });
        setOrganizationId((current) => organizations.find((org) => org.id === current)?.id ?? organizations[0]?.id ?? "");
      })
      .catch((cause: unknown) => {
        if (!active) return;
        if (cause instanceof ApiClientError && cause.status === 401) requireLogin();
        else setDirectory({ error: errorText(cause) });
      });
    return () => { active = false; };
  }, [revision, requireLogin]);

  const organization = directory?.data?.find((item) => item.id === organizationId);
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <Link href="/organization" className={styles.brand}><span>K+</span> Klinic</Link>
          {!loginRequired && !!directory?.data?.length && (
            <div className={styles.selector}>
              <label htmlFor="renewal-organization">องค์กร</label>
              <select id="renewal-organization" value={organizationId} onChange={(event) => setOrganizationId(event.target.value)}>
                {directory.data.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </div>
          )}
        </div>
      </header>
      <div className={styles.shell}>
        <nav aria-label="เส้นทาง" className={styles.breadcrumb}>
          <Link href="/organization">องค์กรและสาขา</Link><span aria-hidden="true"> / </span><span>จัดการแพ็กเกจ</span>
        </nav>
        <div className={styles.title}>
          <h1>จัดการแพ็กเกจ</h1>
          {organization && <p>{organization.name}</p>}
        </div>
        {loginRequired ? (
          <section className={styles.panel}>
            <h2>เข้าสู่ระบบ Owner</h2>
            <p>เข้าสู่ระบบเพื่อดูแพ็กเกจขององค์กร แม้แพ็กเกจหมดอายุแล้วก็ยังส่งคำขอต่ออายุได้</p>
            <div className={styles.actions}><Link className={styles.primary} href="/login">ไปหน้าเข้าสู่ระบบ</Link></div>
          </section>
        ) : organization ? (
          <OrganizationPlans key={organization.id} organizationId={organization.id}
            preferredSubscription={organization.id === preferredOrganization ? preferredSubscription : undefined}
            onUnauthorized={requireLogin} />
        ) : directory?.error ? (
          <section className={styles.panel}>
            <p role="alert">{directory.error}</p>
            <div className={styles.actions}><button type="button" className={styles.secondary}
              onClick={() => { setDirectory(null); setRevision((value) => value + 1); }}>ลองอีกครั้ง</button></div>
          </section>
        ) : (
          <section className={styles.panel}><p role="status">{directory ? "ยังไม่มีองค์กรในบัญชีนี้" : "กำลังโหลดองค์กร…"}</p></section>
        )}
      </div>
    </main>
  );
}

function OrganizationPlans({ organizationId, preferredSubscription, onUnauthorized }: {
  organizationId: string;
  preferredSubscription?: string;
  onUnauthorized: () => void;
}) {
  const [plans, setPlans] = useState<LoadState<Plan[]> | null>(null);
  const [subscriptionId, setSubscriptionId] = useState(preferredSubscription ?? "");
  const [revision, setRevision] = useState(0);
  const base = ownerOrganizationPath(organizationId);

  useEffect(() => {
    let active = true;
    void ownerDirectory<Plan>(`${base}/subscriptions`)
      .then((data) => {
        if (!active) return;
        setPlans({ data });
        setSubscriptionId((current) => data.find((plan) => plan.id === current)?.id ?? data[0]?.id ?? "");
      })
      .catch((cause: unknown) => {
        if (!active) return;
        if (cause instanceof ApiClientError && cause.status === 401) onUnauthorized();
        else setPlans({ error: errorText(cause) });
      });
    return () => { active = false; };
  }, [base, revision, onUnauthorized]);

  if (!plans?.data?.length) return (
    <section className={styles.panel}>
      {plans?.error ? (
        <>
          <p role="alert">{plans.error}</p>
          <div className={styles.actions}><button type="button" className={styles.secondary}
            onClick={() => { setPlans(null); setRevision((value) => value + 1); }}>ลองอีกครั้ง</button></div>
        </>
      ) : <p role="status">{plans ? "องค์กรนี้ยังไม่มีแพ็กเกจที่จัดการได้" : "กำลังโหลดแพ็กเกจ…"}</p>}
    </section>
  );

  return (
    <>
      {plans.data.length > 1 && (
        <div className={`${styles.selector} ${styles.planSelector}`}>
          <label htmlFor="renewal-subscription">แพ็กเกจปัจจุบัน</label>
          <select id="renewal-subscription" value={subscriptionId} onChange={(event) => setSubscriptionId(event.target.value)}>
            {plans.data.map((plan) => (
              <option key={plan.id} value={plan.id}>{plan.packageName}{plan.expiresAt ? ` · หมดอายุ ${formatDate(plan.expiresAt)}` : ""}</option>
            ))}
          </select>
        </div>
      )}
      {subscriptionId && <RenewalPanel key={subscriptionId}
        base={base} subscriptionId={subscriptionId} onUnauthorized={onUnauthorized} />}
    </>
  );
}
