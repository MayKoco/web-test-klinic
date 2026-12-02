"use client";

import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { ApiClientError } from "@/lib/api";
import { createClientId } from "@/lib/client-id";
import { readOwnerSession } from "@/lib/owner-session";
import { packageDurationLabel } from "@/lib/package-duration";
import { errorText, formatDate, formatDateTime, money, ownerRequest } from "./renewal-api";
import styles from "./renewal.module.css";

type Group = "same" | "increase" | "decrease";
type Branch = { slotId: string; branchId: string | null; name: string };
type Offer = {
  id: string;
  packageName: string;
  kind: "RENEW_ORIGINAL" | "CHANGE_PACKAGE";
  branchLimit: number;
  subscriptionDays: number;
  durationMinutes?: number | null;
  amountMinor: number;
  currency: string;
  averageMonthlyAmountMinor: number;
  projectedExpiresAt: string | null;
  requiresBranchSelection: boolean;
  blockedByProvisioning: boolean;
  comparison?: { subscriptionDays: number; branchLimit: number; durationMinutes?: number | null } | null;
};
type BillingDefaults = {
  name?: string;
  email?: string;
  address?: string;
  taxId?: string;
  buyerType?: "INDIVIDUAL" | "JURISTIC";
  vatRegistered?: boolean;
  officeType?: "HEAD_OFFICE" | "BRANCH";
  branchNumber?: string;
  branch?: string;
};
type Quote = {
  billingDefaults?: BillingDefaults | null;
  current: {
    packageName: string;
    branchLimit: number;
    allocated: number;
    subscriptionDays: number;
    expiresAt: string | null;
    trial: boolean;
    daysRemaining: number | null;
  };
  branches: Branch[];
  opensAt: string | null;
  effectiveAt: string | null;
  eligible: boolean;
  unavailableReason: string | null;
  originalUnavailableReason: string | null;
  original: Offer | null;
  recommendedOfferId: string | null;
  groups: Record<Group, Offer[]>;
  openOrder: { id: string } | null;
};
type Order = {
  id: string;
  purpose: string;
  packageName: string;
  requestStatus: string;
  paymentStatus: string;
  status: string;
  renewalEffectiveAt: string | null;
  renewalStartsAt: string | null;
  renewalExpiresAt: string | null;
  ticketExpiresAt: string | null;
  createdAt: string;
};
type TicketLink = { id: string; ticketUrl: string };

const groups: { id: Group; label: string }[] = [
  { id: "same", label: "คงโควตา" },
  { id: "increase", label: "เพิ่มสาขา" },
  { id: "decrease", label: "ลดสาขา" },
];
const offerReasons: Record<string, string> = {
  PACKAGE_NOT_STARTED: "แพ็กเกจนี้ยังไม่เริ่มใช้งาน",
  RENEWAL_ALREADY_OPEN: "มีคำขอสำหรับแพ็กเกจนี้แล้ว กรุณาติดตามสถานะด้านล่าง",
  RENEWAL_WINDOW_NOT_OPEN: "เปิดให้ต่ออายุ 35 วันก่อนหมดอายุ",
  TRIAL_REQUIRES_PAID_OFFER: "เลือกแพ็กเกจจ่ายเงินเพื่อใช้งานต่อหลังหมด Trial",
  ORIGINAL_RENEWAL_DISABLED: "แพ็กเกจเดิมปิดต่ออายุ เลือกแพ็กเกจทดแทนได้ด้านล่าง",
  ORIGINAL_BELOW_MINIMUM_DURATION: "แพ็กเกจเดิมสั้นกว่ารอบขั้นต่ำ 90 วัน กรุณาเลือกข้อเสนอใหม่",
  ORIGINAL_TERMS_UNAVAILABLE: "เงื่อนไขต่อแพ็กเกจเดิมไม่พร้อมใช้งาน",
};
const startText = (quote: Quote) => quote.effectiveAt
  ? formatDateTime(quote.effectiveAt) : "เมื่อระบบเปิดสิทธิ์สำเร็จ";

function remainingTime(expiresAt: string, now: number) {
  const minutes = Math.ceil((Date.parse(expiresAt) - now) / 60_000);
  if (minutes <= 1) return "เหลือไม่เกิน 1 นาที";
  if (minutes < 60) return `เหลือ ${minutes} นาที`;
  if (minutes < 1440) return `เหลือ ${Math.floor(minutes / 60)} ชม. ${minutes % 60} นาที`;
  return `เหลือ ${Math.ceil(minutes / 1440)} วัน`;
}

function statusText(order: Order) {
  if (order.status === "READY") return "พร้อมใช้งาน";
  if (order.status === "WAITING_EFFECTIVE") return "ชำระแล้ว · รอวันมีผล";
  if (order.status === "NEEDS_REVIEW") return "รอเจ้าหน้าที่ตรวจสอบเงื่อนไขรอบใหม่";
  if (order.status === "FAILED") return "ชำระแล้ว · ระบบกำลังติดตามการเปิดสิทธิ์";
  if (order.paymentStatus === "VERIFIED") return "ยืนยันยอดแล้ว · กำลังเปิดสิทธิ์";
  if (order.paymentStatus === "UNDER_REVIEW") return "กำลังตรวจหลักฐานการโอน";
  if (order.paymentStatus === "NEEDS_RESUBMISSION") return "กรุณาส่งหลักฐานใหม่";
  if (order.requestStatus === "ACCEPTED") return "รับเรื่องแล้ว · ติดตามใบแจ้งหนี้ใน Ticket";
  return "ส่งคำขอแล้ว · รอเจ้าหน้าที่รับเรื่อง";
}

export default function RenewalPanel({ base, subscriptionId, onUnauthorized }: {
  base: string;
  subscriptionId: string;
  onUnauthorized: () => void;
}) {
  const [quote, setQuote] = useState<Quote | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [group, setGroup] = useState<Group | null>(null);
  const [offerId, setOfferId] = useState("");
  const [retainedIds, setRetainedIds] = useState<string[]>([]);
  const [reviewing, setReviewing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [checkedAt, setCheckedAt] = useState(0);
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [submitted, setSubmitted] = useState<TicketLink | null>(null);
  const [openingTicket, setOpeningTicket] = useState("");
  const requests = useRef<AbortController | null>(null);
  const submitKey = useRef<{ body: string; key: string } | null>(null);
  const submittingNow = useRef(false);
  const renewalPath = `${base}/subscriptions/${encodeURIComponent(subscriptionId)}`;

  const load = useCallback(async (showLoading = false) => {
    requests.current?.abort();
    const request = new AbortController();
    requests.current = request;
    if (showLoading) setLoading(true);
    try {
      const [options, history] = await Promise.all([
        ownerRequest<Quote>(`${renewalPath}/renewal-options`, { signal: request.signal }),
        ownerRequest<Order[]>(`${base}/package-orders?limit=20`, { signal: request.signal }),
      ]);
      if (request.signal.aborted) return;
      setQuote(options);
      setCheckedAt(Date.now());
      setOrders(history.filter((order) => order.purpose === "PACKAGE_RENEWAL"));
      setError("");
    } catch (cause) {
      if (request.signal.aborted) return;
      if (cause instanceof ApiClientError && cause.status === 401) onUnauthorized();
      else setError(errorText(cause));
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }, [base, renewalPath, onUnauthorized]);

  useEffect(() => {
    void Promise.resolve().then(() => load());
    return () => requests.current?.abort();
  }, [load]);

  const trackingOpenOrder = !!quote?.openOrder;
  useEffect(() => {
    if (!trackingOpenOrder) return;
    const timer = window.setInterval(() => void load(), 8000);
    return () => window.clearInterval(timer);
  }, [load, trackingOpenOrder]);

  const activeExpiry = quote?.effectiveAt;
  useEffect(() => {
    if (!activeExpiry) return;
    const boundary = Date.parse(activeExpiry);
    const timer = window.setInterval(() => {
      const now = Date.now();
      setCheckedAt(now);
      if (now >= boundary && !trackingOpenOrder) void load();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [activeExpiry, load, trackingOpenOrder]);

  async function openTicket(order: Order) {
    setError("");
    setOpeningTicket(order.id);
    try {
      const { ticketUrl } = await ownerRequest<TicketLink>(`${base}/package-orders/${encodeURIComponent(order.id)}`);
      window.location.assign(ticketUrl);
    } catch (cause) {
      if (cause instanceof ApiClientError && cause.status === 401) onUnauthorized();
      else setError(errorText(cause));
    } finally {
      setOpeningTicket("");
    }
  }

  if (!quote) return (
    <section className={styles.panel}>
      <p role={error ? "alert" : "status"}>{error || "กำลังโหลดข้อเสนอแพ็กเกจ…"}</p>
      {!!error && <div className={styles.actions}><button type="button" className={styles.secondary} disabled={loading}
        onClick={() => void load(true)}>ลองอีกครั้ง</button></div>}
    </section>
  );

  const allOffers = groups.flatMap((item) => quote.groups[item.id]);
  const recommended = [quote.original, ...allOffers].find((item) => item?.id === quote.recommendedOfferId);
  const fallbackGroup = groups.find((item) => quote.groups[item.id].some((offer) => offer.id === recommended?.id))?.id ?? "same";
  const activeGroup = group ?? fallbackGroup;
  const picked = offerId ? [quote.original, ...allOffers].find((offer) => offer?.id === offerId) : recommended;
  const requiresSelection = !!picked?.requiresBranchSelection;
  const kept = requiresSelection
    ? quote.branches.filter((branch) => branch.branchId && retainedIds.includes(branch.branchId))
    : quote.branches;
  const stopped = quote.branches.filter((branch) => !kept.includes(branch));
  const selectionValid = !requiresSelection || (!!picked && kept.length > 0 && kept.length <= picked.branchLimit);
  const canSubmit = !!picked && quote.eligible && selectionValid && !picked.blockedByProvisioning;

  function choose(offer: Offer) {
    setOfferId(offer.id);
    setRetainedIds([]);
    setSubmitted(null);
  }

  function changeBranch(id: string, selected: boolean) {
    setRetainedIds((current) => selected ? [...current, id] : current.filter((item) => item !== id));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!picked || !canSubmit || submittingNow.current) return;
    const fields = new FormData(event.currentTarget);
    const text = (name: string) => String(fields.get(name) ?? "").trim();
    const taxId = text("taxId");
    const { buyerType, vatRegistered, officeType, branchNumber, branch } = quote?.billingDefaults ?? {};
    const billing = {
      name: text("name"),
      email: text("email"),
      address: text("address"),
      ...(taxId && { taxId }),
      buyerType,
      vatRegistered,
      officeType,
      branchNumber,
      branch,
    };
    if (!billing.name || !billing.address) {
      setFormError("กรุณากรอกชื่อผู้ซื้อและที่อยู่");
      return;
    }
    const body = JSON.stringify({
      offerId: picked.id,
      ...(requiresSelection && { retainedBranchIds: kept.flatMap((branch) => branch.branchId ? [branch.branchId] : []).sort() }),
      billing,
    });
    if (submitKey.current?.body !== body) submitKey.current = { body, key: createClientId() };
    submittingNow.current = true;
    setSubmitting(true);
    setFormError("");
    try {
      const data = await ownerRequest<TicketLink>(`${renewalPath}/renewal-orders`, {
        method: "POST", body, headers: { "Idempotency-Key": submitKey.current.key },
      });
      setSubmitted(data);
      setReviewing(false);
      submitKey.current = null;
      await load();
    } catch (cause) {
      if (cause instanceof ApiClientError && cause.status === 401) onUnauthorized();
      else if (cause instanceof ApiClientError && cause.status === 409) {
        setReviewing(false);
        await load();
        setError(offerReasons[cause.message] ?? cause.message);
      } else setFormError(errorText(cause));
    } finally {
      submittingNow.current = false;
      setSubmitting(false);
    }
  }

  function renderOffer(offer: Offer) {
    const original = offer.kind === "RENEW_ORIGINAL";
    return (
      <button className={styles.offer} type="button" key={offer.id} aria-pressed={offer.id === picked?.id}
        disabled={!quote?.eligible || offer.blockedByProvisioning} onClick={() => choose(offer)}>
        <span className={styles.offerTop}>
          <span className={styles.radio} aria-hidden="true" />
          {offer.id === recommended?.id && <span className={styles.recommended}>แนะนำ</span>}
        </span>
        <strong>{original ? "ต่อแพ็กเกจเดิม" : offer.packageName}</strong>
        <span>{offer.branchLimit} สาขา · {packageDurationLabel(offer)}</span>
        <span className={styles.offerPrice}>{money(offer.amountMinor, offer.currency)} <small>/ รอบ</small></span>
        {offer.durationMinutes == null && <span>เฉลี่ย {money(offer.averageMonthlyAmountMinor, offer.currency)} / เดือน</span>}
        {offer.comparison && offer.durationMinutes == null && <span className={styles.saving}>
          เฉลี่ยถูกกว่าแผน {offer.comparison.subscriptionDays} วัน · {offer.comparison.branchLimit} สาขา
        </span>}
        {offer.blockedByProvisioning && <span>รอสาขาที่กำลังเตรียมให้พร้อมใช้งาน</span>}
      </button>
    );
  }

  const current = quote.current;
  const expired = !!current.expiresAt && !quote.effectiveAt;
  return (
    <>
      <section className={styles.hero} aria-label="แพ็กเกจปัจจุบัน">
        <div className={styles.heroMain}>
          <p>แพ็กเกจปัจจุบัน</p>
          <h2>{current.packageName}</h2>
          {current.trial && <span className={styles.badge}>Trial</span>}
          <span className={`${styles.badge} ${expired ? styles.expired : ""}`}>
            {expired ? "หมดอายุแล้ว" : current.expiresAt ? "กำลังใช้งาน" : "รอเริ่มใช้งาน"}
          </span>
        </div>
        <div className={styles.heroStat}><span>ใช้โควตา</span><strong>{current.allocated} / {current.branchLimit}</strong><small>สาขา</small></div>
        <div className={styles.heroStat}><span>วันหมดอายุ</span><strong>{current.expiresAt ? formatDateTime(current.expiresAt) : "—"}</strong>
          {activeExpiry && <small>{remainingTime(activeExpiry, checkedAt)}</small>}
        </div>
      </section>
      {error && <div className={styles.notice} role="alert">{error}</div>}
      {submitted && <div className={styles.success} role="status">
        ส่งคำขอแล้ว <a href={submitted.ticketUrl}>เปิด Ticket เพื่อติดตามใบแจ้งหนี้ →</a>
      </div>}
      <div className={styles.layout}>
        <div className={styles.content}>
          <section className={styles.panel} aria-labelledby="offers-title">
            <h2 id="offers-title">เลือกแพ็กเกจรอบถัดไป</h2>
            {quote.unavailableReason && <div className={styles.notice}>
              {offerReasons[quote.unavailableReason] ?? quote.unavailableReason}
              {quote.unavailableReason === "RENEWAL_WINDOW_NOT_OPEN" && quote.opensAt && ` · ${formatDate(quote.opensAt)}`}
            </div>}
            {quote.originalUnavailableReason && <p>{offerReasons[quote.originalUnavailableReason]}</p>}
            {quote.original && <div className={styles.original}>{renderOffer(quote.original)}</div>}
            <div className={styles.filters} aria-label="จัดกลุ่มตามโควตา">
              {groups.map((item) => <button type="button" key={item.id} aria-pressed={activeGroup === item.id}
                onClick={() => setGroup(item.id)}>{item.label}</button>)}
            </div>
            <div className={styles.offers}>
              {quote.groups[activeGroup].length ? quote.groups[activeGroup].map(renderOffer) : <p>ไม่มีแพ็กเกจเปิดขายในกลุ่มนี้</p>}
            </div>
          </section>

          {requiresSelection && picked && (
            <section className={styles.panel} aria-labelledby="branches-title">
              <h2 id="branches-title">เลือกสาขาที่จะใช้งานต่อ</h2>
              <p>เลือก 1–{picked.branchLimit} สาขา ข้อมูลของสาขาที่หยุดใช้งานจะยังอยู่ครบ</p>
              <div className={styles.branches}>
                {quote.branches.map(({ slotId, branchId, name }) => {
                  const checked = branchId !== null && retainedIds.includes(branchId);
                  return <label key={slotId}>
                    <input type="checkbox" checked={checked}
                      disabled={!branchId || !quote.eligible || picked.blockedByProvisioning || (kept.length >= picked.branchLimit && !checked)}
                      onChange={(event) => { if (branchId) changeBranch(branchId, event.target.checked); }} />
                    <span><strong>{name}</strong>{!branchId && <small>กำลังเตรียมสาขา</small>}</span>
                  </label>;
                })}
              </div>
            </section>
          )}
        </div>

        <aside className={styles.summary} aria-labelledby="summary-title">
          <h2 id="summary-title">สรุปรอบถัดไป</h2>
          {picked ? <>
            <p>{picked.kind === "RENEW_ORIGINAL" ? "ต่อแพ็กเกจเดิม" : picked.packageName} · {packageDurationLabel(picked)}</p>
            <dl>
              <div><dt>โควตาสาขา</dt><dd>{current.branchLimit} → {picked.branchLimit} สาขา</dd></div>
              <div><dt>เริ่มรอบใหม่</dt><dd>{startText(quote)}</dd></div>
              <div><dt>วันหมดอายุใหม่</dt><dd>{picked.projectedExpiresAt ? formatDate(picked.projectedExpiresAt) : "คำนวณเมื่อเปิดสิทธิ์"}</dd></div>
              <div><dt>โควตาว่างเมื่อมีผล</dt><dd>{selectionValid ? `${picked.branchLimit - kept.length} สาขา` : "รอเลือกสาขา"}</dd></div>
            </dl>
            <div className={styles.impact} aria-live="polite">
              {selectionValid ? <>
                <strong>ใช้งานต่อ</strong><p>{kept.map((item) => item.name).join(" · ") || "ยังไม่มีสาขาในแพ็กเกจนี้"}</p>
                {!!stopped.length && <><strong className={styles.stop}>หยุดใช้งานเมื่อรอบใหม่มีผล</strong>
                  <p>{stopped.map((item) => item.name).join(" · ")}</p></>}
              </> : <p>เลือกสาขาที่จะใช้งานต่อเพื่อดูผลกระทบ</p>}
            </div>
            <div className={styles.total}><span>ยอดชำระทั้งรอบ</span><strong>{money(picked.amountMinor, picked.currency)}</strong></div>
            <button className={styles.primary} type="button" disabled={!canSubmit || !!submitted}
              onClick={() => { setFormError(""); setReviewing(true); }}>ตรวจสอบคำขอ <span aria-hidden="true">→</span></button>
          </> : <p>เลือกแพ็กเกจเพื่อดูราคาและผลต่อสาขา</p>}
        </aside>
      </div>

      <section className={`${styles.panel} ${styles.history}`} aria-labelledby="history-title">
        <div className={styles.sectionHeader}>
          <h2 id="history-title">คำขอต่ออายุแพ็กเกจล่าสุดขององค์กร</h2>
          <button type="button" className={styles.secondary} disabled={loading} onClick={() => void load(true)}>รีเฟรชสถานะ</button>
        </div>
        {orders.length ? <ul>
          {orders.map((order) => {
            const validTicket = !!order.ticketExpiresAt && Date.parse(order.ticketExpiresAt) > checkedAt;
            const scheduled = order.status === "WAITING_EFFECTIVE" ? order.renewalEffectiveAt : order.renewalStartsAt;
            return <li key={order.id}>
              <div><strong>{order.packageName}</strong>
                <p>{formatDate(order.createdAt)} · {statusText(order)}{scheduled && ` · มีผล ${formatDateTime(scheduled)}`}</p>
              </div>
              <button type="button" className={styles.secondary} disabled={!validTicket || !!openingTicket}
                onClick={() => void openTicket(order)}>{openingTicket === order.id ? "กำลังเปิด…" : validTicket ? "เปิด Ticket" : "Ticket หมดอายุ"}</button>
            </li>;
          })}
        </ul> : <p>ยังไม่มีคำขอ</p>}
      </section>

      {reviewing && picked && <ReviewDialog offer={picked} kept={kept} stopped={stopped}
        start={startText(quote)} billingDefaults={quote.billingDefaults} error={formError} busy={submitting} canSubmit={canSubmit}
        onCancel={() => setReviewing(false)} onSubmit={(event) => void submit(event)} />}
    </>
  );
}

function ReviewDialog({ offer, kept, stopped, start, billingDefaults, error, busy, canSubmit, onCancel, onSubmit }: {
  offer: Offer; kept: Branch[]; stopped: Branch[]; start: string; error: string;
  billingDefaults?: BillingDefaults | null;
  busy: boolean; canSubmit: boolean; onCancel: () => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return <dialog ref={(element) => { if (element && !element.open) element.showModal(); }} className={styles.dialog}
    onCancel={(event) => { event.preventDefault(); if (!busy) onCancel(); }} aria-labelledby="review-title">
    <h2 id="review-title">ยืนยันคำขอต่ออายุแพ็กเกจ</h2>
    <p>{offer.packageName} · {offer.branchLimit} สาขา · {packageDurationLabel(offer)} · {money(offer.amountMinor, offer.currency)}</p>
    <dl>
      <div><dt>เริ่มรอบใหม่</dt><dd>{start}</dd></div>
      <div><dt>สาขาที่ใช้งานต่อ</dt><dd>{kept.map((branch) => branch.name).join(" · ") || "—"}</dd></div>
      {!!stopped.length && <div><dt>สาขาที่หยุดใช้งาน</dt><dd>{stopped.map((branch) => branch.name).join(" · ")}</dd></div>}
    </dl>
    <form onSubmit={onSubmit}>
      <fieldset className={styles.billing} disabled={busy}>
        <legend>ข้อมูลสำหรับออกใบแจ้งหนี้</legend>
        {billingDefaults && <p className={styles.billingNote}>เติมข้อมูลจากคำสั่งซื้อก่อนหน้า ตรวจแก้ได้ก่อนส่ง</p>}
        <label>ชื่อผู้ซื้อ / ชื่อบริษัท<input name="name" autoComplete="organization" maxLength={200} defaultValue={billingDefaults?.name} required /></label>
        <label>อีเมลรับเอกสาร<input name="email" type="email" autoComplete="email" defaultValue={billingDefaults?.email || readOwnerSession()?.owner.email} required /></label>
        <label>ที่อยู่<textarea name="address" autoComplete="street-address" maxLength={500} rows={2} defaultValue={billingDefaults?.address} required /></label>
        <label>เลขผู้เสียภาษี{!billingDefaults?.vatRegistered && " (ถ้ามี)"}<input name="taxId" inputMode="numeric" maxLength={30} defaultValue={billingDefaults?.taxId} required={billingDefaults?.vatRegistered} /></label>
      </fieldset>
      {error && <p className={styles.notice} role="alert">{error}</p>}
      {!canSubmit && <p className={styles.notice}>ข้อเสนอเปลี่ยนแล้ว กรุณากลับไปเลือกใหม่</p>}
      <div className={styles.actions}>
        <button className={styles.secondary} type="button" onClick={onCancel} disabled={busy}>กลับไปแก้ไข</button>
        <button className={styles.primary} type="submit" disabled={busy || !canSubmit}>{busy ? "กำลังส่ง…" : "ยืนยันส่งคำขอ"}</button>
      </div>
    </form>
  </dialog>;
}
