"use client";

import { useEffect, useState } from "react";
import AppSidebar from "@/components/app-sidebar";
import { type ClinicSessionProfile } from "@/lib/clinic-session";
import { getStockStatuses, loadStock, stockStatusLabels, type Stock, type StockStatus } from "@/lib/inventory-balances";
import { count, dashboardError, Drawer, Empty, FeedState, localDay, Metric, money, Panel, useDashboardData, useDashboardRefresh } from "./dashboard-ui";
import styles from "./dashboard.module.css";

type Person = { id: string; name: string };
type Appointment = {
  appointmentId: string; appointmentNo: string; startTime: string; endTime: string; status: string;
  patient: Person & { hn: string }; doctor: Person; room: Person; items: { name: string }[];
};
type Rows<T> = { count: number; items: T[] };
type Reversed = Appointment & { lastReversal: { reason: string | null; occurredAt: string } };
type RoomBlock = { roomId: string; roomCode: string; name: string; status: string; blocks: { type: string; startTime: string; endTime: string }[] };
type Shift = { doctor: Person; room: Person; startTime: string; endTime: string; appointmentCount: number };
type Operations = {
  date: string; timezone: string;
  summary: { appointments: number; checkedInVisits: number; waitingCheckIn: number; waiting: number; inProgress: number; pendingClose: number; awaitingPayment: number; completed: number };
  upcoming: Rows<Appointment>; reversedQueues: Rows<Reversed>; roomsUnavailable?: Rows<RoomBlock>; doctorShifts?: Shift[];
  stockCounts?: Record<"lowStock" | "outOfStock" | "expiring" | "expired", number>;
};
type Doctor = {
  date: string; timezone: string;
  summary: { appointments: number; waiting: number; finished: number; awaitingTreatmentRecord?: number };
  currentTreatments: Rows<Appointment & { startedAt: string | null; treatmentRecorded?: boolean }>;
  appointments: Rows<Appointment>; nextAppointmentId: string | null; mayOpenTreatment: boolean;
};
type Month = { month: string; netSales: string; totalCollected: string; patientsServed?: number; newCustomers?: number };
type Business = { current: Month; previous: Month; changePercent: Partial<Record<Exclude<keyof Month, "month">, number | null>>; totalCommissionAmount?: string };
type Access = { roles: string[]; permissions: string[] };
type Issue = "reversed" | "rooms" | StockStatus;

const titles: Record<string, string> = { OWNER: "เจ้าของคลินิก", ADMIN: "ผู้ดูแลสาขา", MANAGER: "ผู้จัดการสาขา", STAFF: "พนักงานหน้าคลินิก", DOCTOR: "แพทย์" };
const statusLabels: Record<string, string> = { SCHEDULED: "รอ Check-in", WAITING: "รอรักษา", IN_PROGRESS: "กำลังรักษา", PENDING_NOTE: "รอปิดบริการ", COMPLETED: "สำเร็จ" };
const availabilityLabels: Record<string, string> = { MAINTENANCE: "ซ่อมบำรุง", UNAVAILABLE: "ไม่พร้อมใช้งาน", INACTIVE: "ปิดใช้งาน" };
const stockKeys = { low: "lowStock", empty: "outOfStock", expiring: "expiring", expired: "expired" } as const;

function queueHref(date: string, appointment?: Appointment, treatment = false) {
  return `/queue?${new URLSearchParams({ date, ...(appointment ? { search: appointment.appointmentNo } : {}), ...(treatment && appointment ? { treatment: appointment.appointmentId } : {}) })}`;
}

export default function ClinicDashboard() {
  const [session, setSession] = useState<{ token: string; profile: ClinicSessionProfile | null } | null>(null);
  const [date, setDate] = useState("");
  const [month, setMonth] = useState(() => localDay().slice(0, 7));
  const { revision, reload } = useDashboardRefresh();
  const [issue, setIssue] = useState<Issue | null>(null);

  useEffect(() => {
    const token = localStorage.getItem("klinic-test-token") ?? "";
    let profile: ClinicSessionProfile | null = null;
    try { profile = JSON.parse(localStorage.getItem("klinic-test-profile") ?? "null"); } catch {}
    queueMicrotask(() => setSession({ token, profile }));
  }, []);

  const token = session?.token ?? "";
  const access = useDashboardData<Access>(token, "/auth/me/permissions", revision);
  const permissions = access.data?.permissions ?? [];
  const can = (...required: string[]) => required.every(code => permissions.includes(code));
  const roles = access.data?.roles ?? [];
  const role = Object.keys(titles).find(code => roles.includes(code));
  const mayBusiness = can("REPORT_VIEW", "FINANCE_VIEW");
  const mayOperate = can("QUEUE_VIEW", "QUEUE_MANAGE", "APPOINTMENT_CHECK_IN", "APPOINTMENT_COMPLETE");
  const mayDoctor = can("QUEUE_VIEW", "APPOINTMENT_START", "APPOINTMENT_FINISH");
  const mode = role === "DOCTOR" && mayDoctor ? "doctor"
    : role === "OWNER" && mayBusiness ? "business"
    : mayOperate ? "operations" : mayDoctor ? "doctor" : mayBusiness ? "business" : null;

  const daily = date ? `?date=${encodeURIComponent(date)}` : "";
  const operations = useDashboardData<Operations>(token, mode === "operations" ? `/dashboard/operations${daily}` : null, revision);
  const doctor = useDashboardData<Doctor>(token, mode === "doctor" ? `/dashboard/doctor${daily}` : null, revision);
  const business = useDashboardData<Business>(token, mode === "business" && month ? `/dashboard/business?month=${encodeURIComponent(month)}` : null, revision);
  const data = mode === "operations" ? operations : mode === "doctor" ? doctor : business;
  const selectedDay = date || operations.data?.date || doctor.data?.date || localDay();

  if (session && !session.token) return <main className="login-required"><div><b>เข้าสู่ระบบเพื่อดูแดชบอร์ดคลินิก</b><p><a href="/login">เข้าสู่ระบบคลินิก</a> · <a href="/dashboard/platform">Platform Dashboard</a></p></div></main>;

  return <main className="app-shell">
    <AppSidebar active="dashboard" profile={session?.profile} />
    <section className="workspace">
      <div className={`content ${styles.main}`}>
        <header className={styles.hero}>
          <div><p>{role ? titles[role] : "คลินิก"}{session?.profile?.clinicCode ? ` · ${session.profile.clinicCode}` : ""}</p><h1>แดชบอร์ดคลินิก</h1></div>
          <div className={styles.filters}>
            {mode === "business" && <label>เดือนรายงาน<input type="month" value={month} required onInput={event => { if (event.currentTarget.validity.valid) setMonth(event.currentTarget.value); }} /></label>}
            {(mode === "operations" || mode === "doctor") && <label>วันที่<input type="date" value={selectedDay} required onInput={event => { if (event.currentTarget.validity.valid) { setIssue(null); setDate(event.currentTarget.value); } }} /></label>}
            <button type="button" onClick={reload} disabled={!session || access.loading || data.loading}>รีเฟรช</button>
          </div>
        </header>
        <FeedState loading={!session || access.loading || data.loading} error={access.error ?? data.error} retry={reload} />
        {access.data && !mode && <Panel title="สิทธิ์การเข้าถึง"><Empty>บัญชีนี้ยังไม่มีสิทธิ์ดูแดชบอร์ด</Empty></Panel>}
        {mode === "business" && business.data && <BusinessView data={business.data} />}
        {mode === "operations" && operations.data && <OperationsView data={operations.data} role={role} can={can} openIssue={setIssue} />}
        {mode === "doctor" && doctor.data && <DoctorView data={doctor.data} canViewAppointments={can("APPOINTMENT_VIEW")} />}
        {issue && mode === "operations" && operations.data &&
          <ClinicIssueDrawer issue={issue} data={operations.data} token={token} close={() => setIssue(null)} />}
      </div>
    </section>
  </main>;
}

function BusinessView({ data }: { data: Business }) {
  const { current, previous } = data;
  const metrics = [
    { label: "ยอดขายสุทธิ", key: "netSales", tone: "blue" },
    { label: "ยอดรับชำระสำเร็จ", key: "totalCollected", tone: "green" },
    { label: "ผู้รับบริการ", key: "patientsServed", tone: "violet" },
    { label: "ลูกค้าใหม่", key: "newCustomers", tone: "amber" },
  ] as const;

  return <>
    <section className={styles.metrics} aria-label="สรุปธุรกิจ">
      {metrics.map(({ label, key, tone }) => {
        const value = current[key];
        const change = data.changePercent[key];
        return value === undefined ? null : <Metric key={key} label={label} value={typeof value === "string" ? money(value) : count(value)} tone={tone}
          note={change === null ? "เดือนก่อนมียอดเป็นศูนย์" : change === undefined ? undefined : `${change > 0 ? "+" : ""}${change}% เทียบเดือนก่อน`} />;
      })}
      {data.totalCommissionAmount !== undefined && <Metric label="ค่าคอมมิชชันสาขา" value={money(data.totalCommissionAmount)} tone="violet" href="/commissions" />}
    </section>
    <div className={styles.columns}>
      <Panel title="ยอดขายและยอดรับชำระรายเดือน">
        <div className={styles.chart}>
          <MonthChart title="ยอดขายสุทธิ" previous={previous} current={current} field="netSales" />
          <MonthChart title="ยอดรับชำระสำเร็จ" previous={previous} current={current} field="totalCollected" />
        </div>
      </Panel>
      {current.patientsServed !== undefined && <Panel title="แนวโน้มผู้รับบริการ">
        <MonthChart title="ผู้รับบริการไม่ซ้ำในแต่ละเดือน" previous={previous} current={current} field="patientsServed" />
      </Panel>}
    </div>
  </>;
}

function MonthChart({ title, previous, current, field }: { title: string; previous: Month; current: Month; field: "netSales" | "totalCollected" | "patientsServed" }) {
  const entries = [previous, current];
  const values = entries.map(item => Number(item[field] ?? 0));
  const min = Math.min(0, ...values);
  const max = Math.max(1, ...values);
  return <div className={styles.chartLine}><b>{title}</b>{entries.map((entry, index) =>
    <div key={entry.month}><time dateTime={entry.month}>{entry.month}</time>
      <meter aria-label={`${title} ${entry.month}`} min={min} max={max} value={values[index]} />
      <strong>{field === "patientsServed" ? count(values[index]) : money(values[index])}</strong></div>)}</div>;
}

function OperationsView({ data, role, can, openIssue }: { data: Operations; role?: string; can: (...codes: string[]) => boolean; openIssue: (issue: Issue) => void }) {
  const { summary, date } = data;
  const queue = queueHref(date);
  const timeline = `/appointments/mock?date=${encodeURIComponent(date)}`;
  const staff = role === "STAFF";
  const mayBook = can("APPOINTMENT_VIEW", "APPOINTMENT_CREATE", "APPOINTMENT_UPDATE", "APPOINTMENT_CANCEL", "APPOINTMENT_ITEM_MANAGE");
  const actions = [
    { name: "เพิ่มลูกค้า", href: "/appointments#patient-form", show: can("PATIENT_VIEW", "PATIENT_CREATE", "PATIENT_UPDATE") },
    { name: "สร้างนัดหมาย", href: "/appointments#appointment-form", show: mayBook },
    { name: "Check-in", href: queue, show: can("APPOINTMENT_CHECK_IN") },
    { name: "สร้างรายการขาย", href: "/sales", show: can("SALE_VIEW", "SALE_CREATE") },
  ].filter(action => action.show);
  return <>
    <section className={styles.metrics} aria-label="ภาพรวมหน้างาน">
      <Metric label="นัดหมาย" value={count(summary.appointments)} href={can("APPOINTMENT_VIEW") ? timeline : undefined} />
      {staff
        ? <Metric label="รอ Check-in" value={count(summary.waitingCheckIn)} href={queue} />
        : <Metric label="เข้ารับบริการ" value={count(summary.checkedInVisits)} href={queue} tone="green" note="จำนวนครั้งที่ Check-in" />}
      <Metric label="รอรักษา" value={count(summary.waiting)} href={queue} tone="violet" />
      <Metric label="รอชำระ" value={count(summary.awaitingPayment)} href={queue} tone="amber" />
    </section>
    {staff && actions.length > 0 && <Panel title="ทางลัดหน้างาน"><div className={styles.links}>{actions.map(action => <a key={action.name} href={action.href}>{action.name}</a>)}</div></Panel>}
    {!staff && <Panel title="สถานะคิว" action={<a href={queue}>เปิดบอร์ดคิว ↗</a>}>
      <div className={styles.metrics}>
        <Metric label="รอ Check-in" value={count(summary.waitingCheckIn)} />
        <Metric label="รอรักษา" value={count(summary.waiting)} tone="violet" />
        <Metric label="กำลังรักษา" value={count(summary.inProgress)} tone="violet" />
        <Metric label="รอชำระ" value={count(summary.awaitingPayment)} tone="amber" note={`รอปิดบริการทั้งหมด ${count(summary.pendingClose)}`} />
        <Metric label="สำเร็จ" value={count(summary.completed)} tone="green" />
      </div>
    </Panel>}
    <div className={styles.columns}>
      <Panel title={`นัดหมายที่กำลังจะมาถึง (${count(data.upcoming.count)})`} action={<a href={can("APPOINTMENT_VIEW") ? timeline : queue}>ดูทั้งหมด ↗</a>}>
        <AppointmentList items={data.upcoming.items} date={date} />
      </Panel>
      <Panel title={staff ? "แจ้งเตือนหน้างาน" : "รายการที่ต้องติดตาม"}>
        <div className={styles.issues}>
          <IssueButton label="คิวที่ถูกย้อนกลับ" value={data.reversedQueues.count} onClick={() => openIssue("reversed")} />
          {data.roomsUnavailable && <IssueButton label="ห้องไม่พร้อมใช้งาน" value={data.roomsUnavailable.count} onClick={() => openIssue("rooms")} />}
          {data.stockCounts && (Object.keys(stockKeys) as StockStatus[]).map(key =>
            <IssueButton key={key} label={stockStatusLabels[key]} value={data.stockCounts![stockKeys[key]]} onClick={() => openIssue(key)} />)}
        </div>
      </Panel>
    </div>
    {!staff && data.doctorShifts && <Panel title="ตารางแพทย์ประจำวัน" action={<a href={timeline}>เปิดตาราง ↗</a>}>
      {data.doctorShifts.length ? <ul className={styles.list}>{data.doctorShifts.map(shift => <li key={`${shift.doctor.id}-${shift.room.id}-${shift.startTime}`}>
        <div><strong>{shift.doctor.name}</strong><small>{shift.room.name} · {shift.startTime}–{shift.endTime}</small></div>
        <span className={styles.badge}>{count(shift.appointmentCount)} นัด</span></li>)}</ul> : <Empty>ไม่มีเวรในวันที่เลือก</Empty>}
    </Panel>}
  </>;
}

function DoctorView({ data, canViewAppointments }: { data: Doctor; canViewAppointments: boolean }) {
  const { date, summary } = data;
  const timeline = `/appointments/mock?date=${encodeURIComponent(date)}`;
  const queue = queueHref(date);
  return <>
    <section className={styles.metrics} aria-label="สรุปคิวของแพทย์">
      <Metric label="นัดหมายของฉัน" value={count(summary.appointments)} href={canViewAppointments ? timeline : queue} />
      <Metric label="คนไข้รอรักษา" value={count(summary.waiting)} href={queue} tone="violet" />
      <Metric label="รักษาเสร็จแล้ว" value={count(summary.finished)} href={queue} tone="green" />
      {summary.awaitingTreatmentRecord !== undefined && <Metric label="ยังไม่ได้บันทึกการรักษา" value={count(summary.awaitingTreatmentRecord)} href={queue} tone="amber" />}
    </section>
    <div className={styles.columns}>
      <Panel title="กำลังรักษา" action={<a href={queue}>เปิดบอร์ดคิว ↗</a>}>
        <AppointmentList items={data.currentTreatments.items} date={date} timezone={data.timezone} openTreatment={data.mayOpenTreatment} />
      </Panel>
      <Panel title={`ตารางนัดและคิวของฉัน (${count(data.appointments.count)})`} action={<a href={canViewAppointments ? timeline : queue}>ดูทั้งหมด ↗</a>}>
        <AppointmentList items={data.appointments.items} date={date} nextId={data.nextAppointmentId} showDoctor={false} />
      </Panel>
    </div>
  </>;
}

function AppointmentList({ items, date, nextId, openTreatment, timezone, showDoctor = true }: {
  items: (Appointment & { startedAt?: string | null; treatmentRecorded?: boolean })[]; date: string; nextId?: string | null; openTreatment?: boolean; timezone?: string; showDoctor?: boolean;
}) {
  if (!items.length) return <Empty>ไม่มีนัดในรายการนี้</Empty>;
  return <ul className={styles.list}>{items.map(item => <li key={item.appointmentId} data-next={item.appointmentId === nextId}>
    <div><strong>{item.patient.name} {item.appointmentId === nextId && <span className={styles.badge}>คนไข้ถัดไป</span>}</strong>
      <small>{item.startTime}–{item.endTime} · {item.patient.hn} · {item.room.name}{showDoctor ? ` · ${item.doctor.name}` : ""}</small>
      {item.startedAt && timezone && <small>เริ่มรักษา {new Intl.DateTimeFormat("th-TH", { timeStyle: "short", timeZone: timezone }).format(new Date(item.startedAt))}</small>}
      <small>{[statusLabels[item.status] ?? item.status, ...item.items.map(line => line.name)].join(" · ")}</small>
    </div>
    <a href={queueHref(date, item, openTreatment && !item.treatmentRecorded)}>{openTreatment && !item.treatmentRecorded ? "เปิดบันทึก" : "เปิดคิว"} ↗</a>
  </li>)}</ul>;
}

function IssueButton({ label, value, onClick }: { label: string; value: number; onClick: () => void }) {
  return <button className={styles.issue} type="button" onClick={onClick}><span>{label}</span><strong>{count(value)}</strong></button>;
}

function ClinicIssueDrawer({ issue, data, token, close }: { issue: Issue; data: Operations; token: string; close: () => void }) {
  if (issue === "reversed") return <Drawer title="คิวที่ถูกย้อนกลับ" close={close}>
    {!data.reversedQueues.items.length ? <Empty /> : <ul className={styles.list}>{data.reversedQueues.items.map(item => <li key={item.appointmentId}>
      <div><strong>{item.patient.name}</strong><small>{item.appointmentNo} · {statusLabels[item.status] ?? item.status}</small>
        <small>{item.lastReversal.reason || "ไม่พบเหตุผล"}</small>
        <small>{new Intl.DateTimeFormat("th-TH", { dateStyle: "short", timeStyle: "short", timeZone: data.timezone }).format(new Date(item.lastReversal.occurredAt))}</small></div>
      <a href={queueHref(data.date, item)}>เปิดคิว ↗</a>
    </li>)}</ul>}
    <a href={queueHref(data.date)}>เปิดบอร์ดคิวทั้งหมด ↗</a>
  </Drawer>;
  if (issue === "rooms") return <Drawer title="ห้องไม่พร้อมใช้งาน" close={close}>
    {!data.roomsUnavailable?.items.length ? <Empty /> : <ul className={styles.list}>{data.roomsUnavailable.items.map(room => <li key={room.roomId}>
      <div><strong>{room.name}</strong><small>{room.roomCode} · {availabilityLabels[room.status] ?? "มีช่วงไม่พร้อมใช้งาน"}</small>
        {room.blocks.map(block => <small key={`${block.type}-${block.startTime}-${block.endTime}`}>{block.startTime ?? "ทั้งวัน"}{block.endTime ? `–${block.endTime}` : ""} · {availabilityLabels[block.type] ?? block.type}</small>)}</div>
    </li>)}</ul>}
    <a href={`/appointments/mock?date=${encodeURIComponent(data.date)}`}>เปิดตารางนัดหมาย ↗</a>
  </Drawer>;
  return <StockDrawer key={issue} status={issue} token={token} close={close} />;
}

function StockDrawer({ status, token, close }: { status: StockStatus; token: string; close: () => void }) {
  const [items, setItems] = useState<Stock[] | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    loadStock(token, undefined, controller.signal).then(rows => {
      if (!controller.signal.aborted) {
        const now = Date.now();
        setItems(rows.filter(item => getStockStatuses(item, now).includes(status)));
      }
    }).catch((failure: unknown) => { if (!controller.signal.aborted) setError(dashboardError(failure)); });
    return () => controller.abort();
  }, [token, status, revision]);
  return <Drawer title={stockStatusLabels[status]} close={close}>
    <FeedState loading={!items && !error} error={error} retry={() => { setError(""); setRevision(value => value + 1); }} />
    {items && (items.length ? <ul className={styles.list}>{items.slice(0, 10).map(item => <li key={item.productId}>
      <div><strong>{item.name}</strong><small>{item.code} · พร้อมเบิก {item.availableStock ?? item.totalOnHand} {item.unit}</small></div>
      <a href={`/inventory?productId=${encodeURIComponent(item.productId)}`}>เปิด Lot ↗</a>
    </li>)}</ul> : <Empty />)}
    <a href="/inventory?tab=stock">เปิดคลังสินค้า ↗</a>
  </Drawer>;
}
