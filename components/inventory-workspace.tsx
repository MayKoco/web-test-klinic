"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import AppSidebar from "@/components/app-sidebar";
import { ApiClientError, apiRequest } from "@/lib/api";
import { createClientId } from "@/lib/client-id";
import { STOCK_EXPIRING_WINDOW_MS, STOCK_NOTIFICATION_CHANGE_EVENT } from "@/lib/stock-notifications";

type ProductClass = "GENERAL" | "MEDICINE" | "MEDICAL_SUPPLY";
type Product = {
  id: string;
  code: string;
  name: string;
  status: "DRAFT" | "ACTIVE" | "INACTIVE";
  productDetail?: {
    unit: string;
    currentStock: string | number;
    minStock: string | number;
    productClass: ProductClass;
    trackLot: boolean;
    trackExpiry: boolean;
  };
};
type Lot = { id: string; lotNumber: string; manufacturedAt?: string; expiresAt?: string; onHand: string };
type Stock = {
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
type StockSummary = {
  availableStock: string;
  totalOnHand: string;
  expiredStock: string;
  counts: { total: number; lowStock: number; outOfStock: number; expiring: number; expired: number };
};
type ReceiptLine = { id: string; quantity: string; unitCost: string };
type Receipt = {
  id: string;
  receiptNo: string;
  receivedAt: string;
  externalDocumentNo?: string;
  sourceName?: string;
  note?: string;
  status: "POSTED" | "REVERSED";
  totalCost: string;
  reversalReason?: string;
  lines: ReceiptLine[];
};
type Adjustment = {
  id: string;
  adjustmentNo: string;
  occurredAt: string;
  reason: string;
  note?: string;
  createdByName: string;
  lines: {
    id: string;
    previousQuantity: string;
    countedQuantity: string;
    quantityDelta: string;
    product: { id: string; code: string; name: string };
    lot: { id: string; lotNumber: string };
  }[];
};
type DraftLine = {
  key: string;
  productMode: "EXISTING" | "NEW";
  productId: string;
  productSearch: string;
  lotChoice: string;
  quantity: string;
  unitCost: string;
  lotNumber: string;
  manufacturedAt: string;
  expiresAt: string;
  newProduct: {
    code: string;
    name: string;
    productClass: ProductClass;
    unit: string;
    barcode: string;
    basePrice: string;
    minStock: string;
  };
};

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
const blankLine = (): DraftLine => ({ key: createClientId(), productMode: "EXISTING", productId: "", productSearch: "", lotChoice: "NEW", quantity: "1", unitCost: "", lotNumber: "", manufacturedAt: "", expiresAt: "", newProduct: { code: "", name: "", productClass: "GENERAL", unit: "ชิ้น", barcode: "", basePrice: "0", minStock: "0" } });
const money = (value: string | number) => new Intl.NumberFormat("th-TH", { style: "currency", currency: "THB", minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(value));
const qty = (value: string | number) => new Intl.NumberFormat("th-TH", { maximumFractionDigits: 3 }).format(Number(value));
const summaryQty = new Intl.NumberFormat("th-TH", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const date = (value?: string) => value ? new Intl.DateTimeFormat("th-TH", { dateStyle: "medium" }).format(new Date(value)) : "—";
const errorText = (error: unknown) => { const value = error as ApiClientError; return value.code ? `${value.code}: ${value.message}` : value.message || "เกิดข้อผิดพลาด"; };

const stockStatusLabels = {
  low: "สินค้าใกล้หมด",
  empty: "สินค้าหมด",
  expiring: "มี Lot ใกล้หมดอายุ",
  expired: "มี Lot หมดอายุ",
} as const;

type StockStatus = keyof typeof stockStatusLabels;
const stockStatuses = Object.keys(stockStatusLabels) as StockStatus[];
const stockFilters = ["all", ...stockStatuses] as const;

function lotExpiryStatus(lot: Lot, now: number) {
  if (!lot.expiresAt || Number(lot.onHand) <= 0 || lot.lotNumber === "SYSTEM-UNALLOCATED") return null;
  const expiresAt = new Date(lot.expiresAt).getTime();
  if (expiresAt <= now) return "expired";
  if (expiresAt <= now + STOCK_EXPIRING_WINDOW_MS) return "expiring";
  return null;
}

function getStockStatuses(item: Stock, now: number): StockStatus[] {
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

async function loadStock(token: string, productId?: string) {
  const params = new URLSearchParams({ includeZero: "true", limit: "100", sortBy: "name", sortOrder: "asc" });
  if (productId) params.set("productId", productId);
  const firstPage = await apiRequest<Stock[]>(`/inventory/stock?${params}`, { token });
  const items = [...firstPage.data];
  const totalPages = firstPage.meta?.totalPages ?? 1;
  for (let page = 2; page <= totalPages; page += 1) {
    params.set("page", String(page));
    const result = await apiRequest<Stock[]>(`/inventory/stock?${params}`, { token });
    items.push(...result.data);
  }
  return items;
}

export default function InventoryWorkspace({ focusedProductId, focusedLotId, initialStock }: { focusedProductId?: string; focusedLotId?: string; initialStock?: boolean }) {
  const [token, setToken] = useState("");
  const [permissions, setPermissions] = useState<string[]>([]);
  const [expandedProductIds, setExpandedProductIds] = useState(() => new Set(focusedProductId ? [focusedProductId] : []));
  const removalDialog = useRef<HTMLDialogElement>(null);
  const removalRequest = useRef<{ payload: string; key: string } | null>(null);
  const [removal, setRemoval] = useState<{ product: Stock; lot: Lot; quantity: string; reason: string } | null>(null);
  const [removalError, setRemovalError] = useState<string | null>(null);
  const [profile, setProfile] = useState<{ name: string; clinicCode: string } | null>(null);
  const [tab, setTab] = useState<"RECEIVE" | "STOCK" | "ADJUST" | "HISTORY">(focusedProductId || initialStock ? "STOCK" : "RECEIVE");
  const [products, setProducts] = useState<Product[]>([]);
  const [stock, setStock] = useState<Stock[]>([]);
  const [stockSummary, setStockSummary] = useState<StockSummary | null>(null);
  const [stockNow, setStockNow] = useState(0);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [adjustments, setAdjustments] = useState<Adjustment[]>([]);
  const [lots, setLots] = useState<Record<string, Lot[]>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");
  const [stockFilter, setStockFilter] = useState<(typeof stockFilters)[number]>("all");
  const stockSearch = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [header, setHeader] = useState({ receivedAt: today(), externalDocumentNo: "", sourceName: "", note: "" });
  const [lines, setLines] = useState<DraftLine[]>([blankLine()]);
  const [adjustment, setAdjustment] = useState({ occurredAt: today(), productId: "", lotId: "", countedQuantity: "", reason: "", note: "" });

  const load = useCallback(async (activeToken: string) => {
    setLoading(true);
    try {
      const [catalogResult, stockResult, receiptResult, adjustmentResult, summaryResult] = await Promise.all([
        apiRequest<Product[]>("/catalog/items?type=PRODUCT&limit=100&sortBy=name&sortOrder=asc", { token: activeToken }),
        loadStock(activeToken, focusedProductId),
        apiRequest<Receipt[]>("/inventory/receipts?limit=30&sortBy=createdAt&sortOrder=desc", { token: activeToken }),
        apiRequest<Adjustment[]>("/inventory/adjustments?limit=30&sortBy=createdAt&sortOrder=desc", { token: activeToken }),
        focusedProductId ? null : apiRequest<StockSummary>("/inventory/stock/summary", { token: activeToken }).catch(() => null),
      ]);
      setProducts(catalogResult.data.filter(item => item.status !== "INACTIVE"));
      setStock(stockResult);
      setStockSummary(summaryResult?.data ?? null);
      setStockNow(Date.now());
      setReceipts(receiptResult.data);
      setAdjustments(adjustmentResult.data);
    } catch (error) {
      setNotice({ kind: "error", text: errorText(error) });
    } finally {
      setLoading(false);
    }
  }, [focusedProductId]);

  useEffect(() => {
    const savedToken = localStorage.getItem("klinic-test-token");
    const savedProfile = localStorage.getItem("klinic-test-profile");
    queueMicrotask(() => {
      if (!savedToken) { setLoading(false); return; }
      setToken(savedToken);
      if (savedProfile) try { setProfile(JSON.parse(savedProfile)); } catch { setProfile(null); }
      void load(savedToken);
    });
  }, [load]);

  const loadLots = useCallback(async (productId: string) => {
    if (!productId || lots[productId]) return;
    try {
      const response = await apiRequest<Lot[]>(`/inventory/products/${productId}/lots?limit=100`, { token });
      setLots(current => ({ ...current, [productId]: response.data }));
    } catch (error) { setNotice({ kind: "error", text: errorText(error) }); }
  }, [lots, token]);

  const stockRows = useMemo(() => stock.map(item => ({ item, statuses: getStockStatuses(item, stockNow) })), [stock, stockNow]);
  const stockCounts = { all: stockRows.length, low: 0, empty: 0, expiring: 0, expired: 0 };
  for (const { statuses } of stockRows) {
    for (const status of statuses) stockCounts[status] += 1;
  }
  const filterCounts = stockSummary ? {
    all: stockSummary.counts.total,
    low: stockSummary.counts.lowStock,
    empty: stockSummary.counts.outOfStock,
    expiring: stockSummary.counts.expiring,
    expired: stockSummary.counts.expired,
  } : stockCounts;
  const query = search.trim().toLowerCase();
  const filteredStock = stockRows.filter(({ item, statuses }) =>
    (stockFilter === "all" || statuses.includes(stockFilter)) &&
    (item.code.toLowerCase().includes(query) || item.name.toLowerCase().includes(query)),
  );
  const totals = useMemo(() => lines.reduce((result, line) => ({ quantity: result.quantity + Number(line.quantity || 0), cost: result.cost + Number(line.quantity || 0) * Number(line.unitCost || 0) }), { quantity: 0, cost: 0 }), [lines]);
  const adjustmentProduct = stock.find(item => item.productId === adjustment.productId);
  const adjustmentLot = adjustmentProduct?.lots.find(lot => lot.id === adjustment.lotId);
  const adjustmentDelta = adjustmentLot && adjustment.countedQuantity !== "" ? Number(adjustment.countedQuantity) - Number(adjustmentLot.onHand) : null;

  function updateLine(key: string, patch: Partial<DraftLine>) {
    setLines(current => current.map(line => line.key === key ? { ...line, ...patch } : line));
  }

  async function submitReceipt(event: FormEvent) {
    event.preventDefault();
    if (lines.some(line => line.productMode === "EXISTING" && !line.productId)) return setNotice({ kind: "error", text: "กรุณาเลือกสินค้าให้ครบทุกรายการ" });
    if (lines.some(line => line.productMode === "NEW" && (!line.newProduct.code.trim() || !line.newProduct.name.trim() || !line.newProduct.unit.trim()))) return setNotice({ kind: "error", text: "สินค้าใหม่ต้องมีรหัส ชื่อ และหน่วย" });
    if (lines.some(line => line.lotChoice === "NEW" && !line.lotNumber.trim())) return setNotice({ kind: "error", text: "กรุณากรอกเลข Lot ใหม่ให้ครบ" });
    setSaving(true); setNotice(null);
    try {
      const resolvedLines = [...lines];
      for (let index = 0; index < resolvedLines.length; index += 1) {
        const line = resolvedLines[index];
        if (line.productMode !== "NEW" || line.productId) continue;
        const draft = line.newProduct;
        const trackExpiry = draft.productClass !== "GENERAL";
        const response = await apiRequest<Product>("/catalog/products", { method: "POST", token, body: JSON.stringify({ code: draft.code.trim().toUpperCase(), name: draft.name.trim(), basePrice: Number(draft.basePrice || 0), unit: draft.unit.trim(), barcode: draft.barcode.trim() || undefined, minStock: Number(draft.minStock || 0), productClass: draft.productClass, trackLot: true, trackExpiry }) });
        const created = response.data;
        resolvedLines[index] = { ...line, productId: created.id, productSearch: `${created.code} · ${created.name}` };
        updateLine(line.key, { productId: created.id, productSearch: `${created.code} · ${created.name}` });
        setProducts(current => [...current, created].sort((left, right) => left.name.localeCompare(right.name, "th")));
        setLots(current => ({ ...current, [created.id]: [] }));
      }
      const duplicate = new Set(resolvedLines.map(line => `${line.productId}:${line.lotChoice === "NEW" ? line.lotNumber.trim().toUpperCase() : line.lotChoice}`));
      if (duplicate.size !== resolvedLines.length) throw new Error("สินค้าและ Lot เดียวกันใส่ซ้ำในเอกสารไม่ได้");
      await apiRequest("/inventory/receipts", {
        method: "POST", token, headers: { "Idempotency-Key": createClientId() },
        body: JSON.stringify({
          receivedAt: new Date(`${header.receivedAt}T12:00:00+07:00`).toISOString(),
          externalDocumentNo: header.externalDocumentNo.trim() || undefined,
          sourceName: header.sourceName.trim() || undefined,
          note: header.note.trim() || undefined,
          lines: resolvedLines.map(line => ({
            productId: line.productId,
            ...(line.lotChoice === "NEW" ? { newLot: { lotNumber: line.lotNumber.trim(), manufacturedAt: line.manufacturedAt ? new Date(`${line.manufacturedAt}T00:00:00+07:00`).toISOString() : undefined, expiresAt: line.expiresAt ? new Date(`${line.expiresAt}T23:59:59+07:00`).toISOString() : undefined } } : { lotId: line.lotChoice }),
            quantity: Number(line.quantity), unitCost: Number(line.unitCost),
          })),
        }),
      });
      const newProductsInReceipt = resolvedLines.filter(line => line.productMode === "NEW").map(line => line.productId);
      const activations = await Promise.allSettled(newProductsInReceipt.map(id => apiRequest(`/catalog/items/${id}`, { method: "PATCH", token, body: JSON.stringify({ status: "ACTIVE" }) })));
      const activationFailures = activations.filter(result => result.status === "rejected").length;
      setNotice({ kind: activationFailures ? "error" : "success", text: activationFailures ? `รับสินค้าเข้าคลังแล้ว แต่มีสินค้าใหม่ ${activationFailures} รายการที่ยังเปิดใช้งานไม่สำเร็จ` : `รับสินค้า ${lines.length} รายการ รวม ${qty(totals.quantity)} หน่วยเข้าคลังแล้ว${newProductsInReceipt.length ? ` และเปิดใช้งานสินค้าใหม่ ${newProductsInReceipt.length} รายการ` : ""}` });
      setHeader({ receivedAt: today(), externalDocumentNo: "", sourceName: "", note: "" });
      setLines([blankLine()]); setLots({});
      await load(token);
    } catch (error) { setNotice({ kind: "error", text: errorText(error) }); }
    finally { setSaving(false); }
  }

  async function reverse(receipt: Receipt) {
    const reason = window.prompt(`เหตุผลที่กลับรายการ ${receipt.receiptNo}`)?.trim();
    if (!reason) return;
    setSaving(true); setNotice(null);
    try {
      await apiRequest(`/inventory/receipts/${receipt.id}/reverse`, { method: "POST", token, body: JSON.stringify({ reason }) });
      setNotice({ kind: "success", text: `กลับรายการ ${receipt.receiptNo} แล้ว` });
      await load(token);
    } catch (error) { setNotice({ kind: "error", text: errorText(error) }); }
    finally { setSaving(false); }
  }

  async function submitAdjustment(event: FormEvent) {
    event.preventDefault();
    if (!adjustment.productId || !adjustment.lotId || adjustment.countedQuantity === "" || !adjustment.reason.trim()) return;
    if (adjustmentDelta === 0) return setNotice({ kind: "error", text: "ยอดตรวจนับเท่ากับยอดในระบบ จึงไม่มีส่วนต่างให้ปรับปรุง" });
    setSaving(true); setNotice(null);
    try {
      await apiRequest("/inventory/adjustments", {
        method: "POST",
        token,
        headers: { "Idempotency-Key": createClientId() },
        body: JSON.stringify({
          occurredAt: new Date(`${adjustment.occurredAt}T12:00:00+07:00`).toISOString(),
          reason: adjustment.reason.trim(),
          note: adjustment.note.trim() || undefined,
          lines: [{ productId: adjustment.productId, lotId: adjustment.lotId, countedQuantity: Number(adjustment.countedQuantity) }],
        }),
      });
      setNotice({ kind: "success", text: `ปรับยอด ${adjustmentProduct?.name ?? "สินค้า"} ${adjustmentDelta && adjustmentDelta > 0 ? "+" : ""}${qty(adjustmentDelta ?? 0)} หน่วยแล้ว` });
      setAdjustment({ occurredAt: today(), productId: "", lotId: "", countedQuantity: "", reason: "", note: "" });
      await load(token);
    } catch (error) { setNotice({ kind: "error", text: errorText(error) }); }
    finally { setSaving(false); }
  }

  function openExpiredRemoval(product: Stock, lot: Lot) {
    removalRequest.current = null;
    setRemovalError(null);
    setRemoval({ product, lot, quantity: lot.onHand, reason: "" });
    removalDialog.current?.showModal();
  }

  async function submitExpiredRemoval(event: FormEvent) {
    event.preventDefault();
    if (!removal || saving) return;
    const quantity = Number(removal.quantity);
    const reason = removal.reason.trim();
    if (!reason || quantity <= 0 || quantity > Number(removal.lot.onHand)) return;
    const payload = JSON.stringify({ productId: removal.product.productId, lotId: removal.lot.id, quantity, reason });
    if (removalRequest.current?.payload !== payload) {
      removalRequest.current = { payload, key: createClientId() };
    }
    setSaving(true);
    setRemovalError(null);
    try {
      const response = await apiRequest<{ adjustmentNo: string }>("/inventory/expired-lot-removals", {
        method: "POST",
        token,
        headers: { "Idempotency-Key": removalRequest.current.key },
        body: payload,
      });
      setNotice({ kind: "success", text: `นำออก ${qty(quantity)} ${removal.product.unit} จาก Lot ${removal.lot.lotNumber} แล้ว · ${response.data.adjustmentNo}` });
      removalDialog.current?.close();
      window.dispatchEvent(new Event(STOCK_NOTIFICATION_CHANGE_EVENT));
      setLots({});
      await load(token);
    } catch (error) {
      setRemovalError(errorText(error));
    } finally {
      setSaving(false);
    }
  }

  if (!token && !loading) return <main className="login-required"><div><b>ต้องเข้าสู่ระบบก่อน</b><p>หน้า Inventory ใช้ token และ clinic scope เดียวกับระบบทดสอบ</p><a href="/login">ไปหน้าเข้าสู่ระบบ</a></div></main>;

  return <main className="app-shell inventory-app">
    <AppSidebar active="inventory" profile={profile} onPermissionsResolved={setPermissions} />
    <section className="workspace">
      <header className="topbar inventory-topbar"><div><p className="eyebrow">INVENTORY LITE</p><h1>คลังสินค้าและ Lot</h1></div><div className="inventory-header-actions"><span className="inventory-api-dot">● API connected</span><button className="ghost-button" onClick={() => void load(token)} disabled={loading}>↻ รีเฟรช</button></div></header>
      <div className="content inventory-content">
        {notice && <div className={`notice ${notice.kind} inventory-notice`}><span>{notice.kind === "success" ? "✓" : "!"}</span>{notice.text}<button onClick={() => setNotice(null)}>×</button></div>}
        {tab !== "STOCK" && <section className="inventory-hero">
          <div><p className="eyebrow light">STOCK OPERATIONS</p><h2>รับเข้าเป็นเอกสาร ตรวจสอบได้ถึง Lot</h2><p>บันทึกยอดทันทีเมื่อรับเข้า และใช้ประวัติ Movement เป็นหลักฐานทุกการเปลี่ยนแปลง</p></div>
          <div className="inventory-metrics"><div><small>สินค้า</small><b>{stock.length}</b></div><div><small>Lot ที่มีอยู่</small><b>{stock.reduce((sum, item) => sum + item.lots.length, 0)}</b></div><div><small>เอกสารล่าสุด</small><b>{receipts.length}</b></div></div>
        </section>}
        <nav className="inventory-tabs" aria-label="ส่วนงานคลังสินค้า">
          <button className={tab === "RECEIVE" ? "active" : ""} onClick={() => setTab("RECEIVE")}><span>＋</span><b>รับสินค้าเข้า</b><small>สร้างเอกสารและ Lot</small></button>
          <button className={tab === "STOCK" ? "active" : ""} onClick={() => setTab("STOCK")}><span>▦</span><b>ยอดคงเหลือ</b><small>แยกสินค้าและ Lot</small></button>
          <button className={tab === "ADJUST" ? "active" : ""} onClick={() => setTab("ADJUST")}><span>±</span><b>ปรับปรุงสต็อก</b><small>บันทึกผลตรวจนับจริง</small></button>
          <button className={tab === "HISTORY" ? "active" : ""} onClick={() => setTab("HISTORY")}><span>↗</span><b>ประวัติรับเข้า</b><small>ตรวจสอบและกลับรายการ</small></button>
        </nav>

        {tab === "RECEIVE" && <form className="inventory-receive" onSubmit={submitReceipt}>
          <section className="panel inventory-document"><header><div><p className="eyebrow">RECEIPT INFORMATION</p><h3>ข้อมูลการรับเข้า</h3></div><span>POSTED ทันที</span></header><div className="inventory-header-grid">
            <label>วันที่รับเข้า *<input type="date" value={header.receivedAt} onChange={event => setHeader(value => ({ ...value, receivedAt: event.target.value }))} required /></label>
            <label>เลขที่เอกสาร<input value={header.externalDocumentNo} onChange={event => setHeader(value => ({ ...value, externalDocumentNo: event.target.value }))} placeholder="เช่น INV-2569-0925" /></label>
            <label>ที่มา / ผู้จำหน่าย<input value={header.sourceName} onChange={event => setHeader(value => ({ ...value, sourceName: event.target.value }))} placeholder="ชื่อบริษัทหรือแหล่งที่มา" /></label>
            <label className="wide">หมายเหตุ<input value={header.note} onChange={event => setHeader(value => ({ ...value, note: event.target.value }))} placeholder="รายละเอียดเพิ่มเติม (ถ้ามี)" /></label>
          </div></section>
          <section className="panel inventory-lines">
            <header>
              <div><p className="eyebrow">RECEIPT LINES</p><h3>รายการรับเข้า</h3><p>แต่ละแถวคือสินค้า 1 รายการและ Lot ที่รับเข้าครั้งนี้</p></div>
              <button type="button" className="secondary-button" onClick={() => setLines(current => [...current, blankLine()])}>＋ เพิ่มสินค้า</button>
            </header>
            <datalist id="inventory-products">{products.map(product => <option key={product.id} value={`${product.code} · ${product.name}`} />)}</datalist>
            <div className="inventory-line-list">{lines.map((line, index) => {
              const product = products.find(item => item.id === line.productId);
              const productLots = lots[line.productId] ?? [];
              const requiresExpiry = line.productMode === "NEW" ? line.newProduct.productClass !== "GENERAL" : product?.productDetail?.trackExpiry;
              return <article className={`inventory-line ${line.productMode === "NEW" ? "new-product" : ""}`} key={line.key}>
                <div className="inventory-line-heading">
                  <div className="inventory-line-number">{index + 1}</div>
                  <div><b>สินค้า #{index + 1}</b><small>{line.productMode === "EXISTING" ? "เลือกจากทะเบียนสินค้า" : "ลงทะเบียนพร้อมรับเข้า"}</small></div>
                  <div className="inventory-product-mode"><button type="button" className={line.productMode === "EXISTING" ? "active" : ""} onClick={() => updateLine(line.key, { productMode: "EXISTING", productId: "", productSearch: "", lotChoice: "NEW" })}>สินค้าที่มีอยู่</button><button type="button" className={line.productMode === "NEW" ? "active" : ""} onClick={() => updateLine(line.key, { productMode: "NEW", productId: "", productSearch: "", lotChoice: "NEW" })}>＋ ลงทะเบียนใหม่</button></div>
                  {lines.length > 1 && <button type="button" className="inventory-remove" onClick={() => setLines(current => current.filter(item => item.key !== line.key))}>×</button>}
                </div>
                {line.productMode === "EXISTING" ? <div className="inventory-line-main">
                  <label>สินค้า *<input list="inventory-products" value={line.productSearch} placeholder="ค้นหาชื่อหรือรหัสสินค้า…" onChange={event => { const selected = products.find(item => `${item.code} · ${item.name}` === event.target.value); if (selected) { updateLine(line.key, { productId: selected.id, productSearch: event.target.value, lotChoice: "NEW", lotNumber: "", manufacturedAt: "", expiresAt: "" }); void loadLots(selected.id); } else updateLine(line.key, { productId: "", productSearch: event.target.value }); }} required /></label>
                  <label>Lot *<select value={line.lotChoice} disabled={!line.productId} onChange={event => updateLine(line.key, { lotChoice: event.target.value })}><option value="NEW">＋ สร้าง Lot ใหม่</option>{productLots.map(lot => <option key={lot.id} value={lot.id}>{lot.lotNumber} · คงเหลือ {qty(lot.onHand)}</option>)}</select></label>
                  <label>จำนวน *<input type="number" min="0.001" step="0.001" value={line.quantity} onChange={event => updateLine(line.key, { quantity: event.target.value })} required /></label>
                  <label>ต้นทุน/หน่วย *<input type="number" min="0" step="0.01" value={line.unitCost} onChange={event => updateLine(line.key, { unitCost: event.target.value })} placeholder="0.00" required /></label>
                </div> : <div className="inventory-inline-product">
                  <label className="inline-product-code">รหัสสินค้า *<input value={line.newProduct.code} onChange={event => updateLine(line.key, { newProduct: { ...line.newProduct, code: event.target.value.toUpperCase() } })} placeholder="เช่น MED-001" required /></label>
                  <label className="inline-product-name">ชื่อสินค้า *<input value={line.newProduct.name} onChange={event => updateLine(line.key, { newProduct: { ...line.newProduct, name: event.target.value } })} placeholder="ชื่อยาหรือสินค้า" required /></label>
                  <label className="inline-product-class">ประเภท *<select value={line.newProduct.productClass} onChange={event => updateLine(line.key, { newProduct: { ...line.newProduct, productClass: event.target.value as ProductClass } })}><option value="GENERAL">สินค้าทั่วไป</option><option value="MEDICINE">ยา</option><option value="MEDICAL_SUPPLY">เวชภัณฑ์</option></select></label>
                  <label className="inline-product-unit">หน่วย *<input value={line.newProduct.unit} onChange={event => updateLine(line.key, { newProduct: { ...line.newProduct, unit: event.target.value } })} required /></label>
                  <label className="inline-product-barcode">Barcode<input value={line.newProduct.barcode} onChange={event => updateLine(line.key, { newProduct: { ...line.newProduct, barcode: event.target.value } })} /></label>
                  <label className="inline-product-price">ราคาขาย<input type="number" min="0" step="0.01" value={line.newProduct.basePrice} onChange={event => updateLine(line.key, { newProduct: { ...line.newProduct, basePrice: event.target.value } })} /></label>
                  <label className="inline-product-min-stock">Stock ขั้นต่ำ<input type="number" min="0" step="0.001" value={line.newProduct.minStock} onChange={event => updateLine(line.key, { newProduct: { ...line.newProduct, minStock: event.target.value } })} /><small>0 = ไม่แจ้งเตือน</small></label>
                  <p>{requiresExpiry ? "ยา/เวชภัณฑ์: บังคับวันหมดอายุ" : "สินค้าทั่วไป: วันหมดอายุไม่บังคับ"}</p>
                </div>}
                {line.productMode === "NEW" && <div className="inventory-quantity-strip">
                  <div><span>LOT RECEIVING</span><b>{line.lotChoice === "NEW" ? "Lot ใหม่" : "Lot ที่มีอยู่"}</b></div>
                  <label>จำนวน *<input type="number" min="0.001" step="0.001" value={line.quantity} onChange={event => updateLine(line.key, { quantity: event.target.value })} required /></label>
                  <label>ต้นทุน/หน่วย *<input type="number" min="0" step="0.01" value={line.unitCost} onChange={event => updateLine(line.key, { unitCost: event.target.value })} placeholder="0.00" required /></label>
                </div>}
                {line.lotChoice === "NEW" && <div className="inventory-new-lot"><div><b>ข้อมูล Lot</b><small>{requiresExpiry ? "รายการนี้บังคับระบุวันหมดอายุ" : "Lot จะถูกสร้างพร้อมเอกสารรับเข้า"}</small></div><label>เลข Lot *<input value={line.lotNumber} onChange={event => updateLine(line.key, { lotNumber: event.target.value.toUpperCase() })} placeholder="LOT-2026-09D" required /></label><label>วันที่ผลิต<input type="date" value={line.manufacturedAt} max={header.receivedAt} onChange={event => updateLine(line.key, { manufacturedAt: event.target.value })} /></label><label>วันหมดอายุ {requiresExpiry ? "*" : ""}<input type="date" value={line.expiresAt} min={header.receivedAt} onChange={event => updateLine(line.key, { expiresAt: event.target.value })} required={Boolean(requiresExpiry)} /></label></div>}
              </article>;
            })}</div>
            <footer className="inventory-submit"><div><span>{lines.length} รายการ · {qty(totals.quantity)} หน่วย</span><b>มูลค่ารับเข้า {money(totals.cost)}</b></div><button className="primary-button" disabled={saving || loading}>{saving ? "กำลังบันทึก…" : "ยืนยันรับสินค้าเข้าคลัง"}</button></footer>
          </section>
        </form>}

        {tab === "STOCK" && !focusedProductId && (
          <section className="stock-summary" aria-label="สรุปยอดคลังของสาขา" aria-busy={loading}>
            <div><h3>ยอดพร้อมเบิกได้รวม</h3><strong>{stockSummary ? summaryQty.format(Number(stockSummary.availableStock)) : "—"}</strong><p>ผลรวมยอดที่เบิกได้จริงในสาขา</p></div>
            <div><h3>ยอดคงคลังรวม</h3><strong>{stockSummary ? summaryQty.format(Number(stockSummary.totalOnHand)) : "—"}</strong><p>ยอดคงคลังตามระบบของสาขาปัจจุบัน</p></div>
            <div><h3>ยอด Lot หมดอายุ</h3><strong>{stockSummary ? summaryQty.format(Number(stockSummary.expiredStock)) : "—"}</strong><p>แยกจากยอดพร้อมเบิกขายหรือใช้งาน</p></div>
            <div><h3>สินค้าถึงขั้นต่ำ / หมดสต็อก</h3><strong>{stockSummary ? `${stockSummary.counts.lowStock} / ${stockSummary.counts.outOfStock}` : "—"}</strong><p>เทียบยอดพร้อมเบิกกับขั้นต่ำของสินค้า</p></div>
            {!loading && !stockSummary && <p role="status">โหลดสรุปยอดคลังไม่สำเร็จ</p>}
          </section>
        )}

        {tab === "STOCK" && (
          <section className="panel inventory-stock">
            <header>
              <div className="stock-title">
                <h3>ยอดคงเหลือสินค้า</h3>
                {!loading && <span className="stock-result-count" role="status">{filteredStock.length} รายการ</span>}
              </div>
              {focusedProductId ? (
                <a className="ghost-button" href="/inventory?tab=stock">ดูคลังทั้งหมด</a>
              ) : (
                <div className="stock-search">
                  <span className="stock-search-icon" aria-hidden="true" />
                  <input ref={stockSearch} type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="ค้นหาชื่อสินค้าหรือ SKU…" aria-label="ค้นหาชื่อสินค้าหรือ SKU" />
                  {search && <button type="button" aria-label="ล้างคำค้นหา" onClick={() => { setSearch(""); stockSearch.current?.focus(); }}>×</button>}
                </div>
              )}
            </header>
            <div className="stock-status-legend" role="group" aria-label="กรองตามสถานะสินค้า">
              {stockFilters.map(status => (
                <button key={status} type="button" aria-pressed={stockFilter === status} disabled={loading}
                  onClick={() => setStockFilter(status)}>
                  {status !== "all" && <span className={`stock-status-dot ${status}`} aria-hidden="true" />}
                  {status === "all" ? "ทั้งหมด" : stockStatusLabels[status]}
                  {!loading && <span className="stock-filter-count">{filterCounts[status]}</span>}
                </button>
              ))}
            </div>
            {loading ? <Empty text="กำลังโหลดยอดคงเหลือ…" /> : !filteredStock.length ? (
              <div className="stock-empty">
                <Empty text={query || stockFilter !== "all" ? "ไม่พบสินค้าตามเงื่อนไข" : "ยังไม่มีข้อมูลสินค้า"} />
                {(query || stockFilter !== "all") && <button type="button" className="ghost-button" onClick={() => { setSearch(""); setStockFilter("all"); }}>ล้างตัวกรอง</button>}
              </div>
            ) : (
              <div className="stock-table">
                <div className="stock-table-head"><span>สินค้า</span><span>ประเภท</span><span>พร้อมเบิก / ยอดรวม</span><span>สถานะ / Lot</span></div>
                {filteredStock.map(({ item, statuses: activeStatuses }) => {
                  const usable = Number(item.availableStock ?? item.totalOnHand);
                  const physicalLots = item.lots.filter(lot => lot.lotNumber !== "SYSTEM-UNALLOCATED");
                  const lotsExpanded = expandedProductIds.has(item.productId);
                  return (
                    <article key={item.productId}>
                      <button
                        type="button"
                        className="stock-row-summary"
                        aria-controls={`stock-lots-${item.productId}`}
                        aria-expanded={lotsExpanded}
                        onClick={() => setExpandedProductIds(current => {
                          const next = new Set(current);
                          if (next.has(item.productId)) next.delete(item.productId);
                          else next.add(item.productId);
                          return next;
                        })}
                      >
                        <span className="stock-row-product">
                          <span className="stock-product-icon" aria-hidden="true">◇</span>
                          <span><b>{item.name}</b><small>{item.code} · {item.unit}</small></span>
                        </span>
                        <span className={`class-pill ${item.productClass.toLowerCase()}`}>
                          {item.productClass === "MEDICINE" ? "ยา" : item.productClass === "MEDICAL_SUPPLY" ? "เวชภัณฑ์" : "ทั่วไป"}
                        </span>
                        <span className="stock-row-balance">
                          <span className="sr-only">พร้อมเบิก </span><strong>{qty(usable)}</strong><small> / <span className="sr-only">ยอดรวม </span>{qty(item.totalOnHand)} {item.unit}</small>
                        </span>
                        <span className="stock-row-end">
                          <span className="stock-status-dots">
                            <span className="sr-only">{activeStatuses.map(status => stockStatusLabels[status]).join(", ") || "ปกติ"}</span>
                            {activeStatuses.map(status => <span className={`stock-status-dot ${status}`} key={status} title={stockStatusLabels[status]} aria-hidden="true" />)}
                          </span>
                          <span className="stock-row-lots">{physicalLots.length} Lot <span className="stock-row-chevron" aria-hidden="true">⌄</span></span>
                        </span>
                      </button>
                      <div className="stock-row-details" id={`stock-lots-${item.productId}`} hidden={!lotsExpanded}>
                        {lotsExpanded && (
                          <div className="stock-row-details-summary">
                            <div className="stock-list-tags">
                              {activeStatuses.map(status => <span key={status} className={`stock-list-tag ${status}`}>{stockStatusLabels[status]}</span>)}
                            </div>
                            <small>
                              ขั้นต่ำ {qty(item.minStock)}{Number(item.shortage) > 0 ? ` · ขาด ${qty(item.shortage)}` : ""}
                              {Number(item.expiredStock) > 0 && item.expiredStock && ` · หมดอายุ ${qty(item.expiredStock)} ${item.unit}`}
                              {item.systemLotBalance && Number(item.systemLotBalance) !== 0 && ` · Lot ระบบ ${qty(item.systemLotBalance)} ${item.unit}`}
                              {Number(item.unallocatedOnHand) !== 0 && ` · ไม่ได้จัดสรร Lot ${qty(item.unallocatedOnHand)} ${item.unit}`}
                            </small>
                          </div>
                        )}
                        {lotsExpanded && (physicalLots.length > 0 ? (
                          <div className="stock-lot-panel">
                            <h4>รายละเอียดสต็อกแยกตาม Lot <small>({physicalLots.length} รายการ)</small></h4>
                            <table aria-label={`รายการ Lot ของ ${item.name}`}>
                              <thead><tr>
                                <th scope="col">เลข Lot</th><th scope="col">วันหมดอายุ</th><th scope="col">ยอดคงเหลือ</th>
                                <th scope="col">สถานะ</th><th scope="col">จัดการ</th>
                              </tr></thead>
                              <tbody>{physicalLots.map(lot => (
                                <StockLotRow
                                  key={lot.id}
                                  lot={lot}
                                  unit={item.unit}
                                  highlighted={lot.id === focusedLotId}
                                  now={stockNow}
                                  expiryStatus={lotExpiryStatus(lot, stockNow)}
                                  onRemove={permissions.includes("CATALOG_UPDATE") ? () => openExpiredRemoval(item, lot) : undefined}
                                />
                              ))}</tbody>
                            </table>
                          </div>
                        ) : <p className="stock-row-empty">ยังไม่มี Lot</p>)}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {tab === "ADJUST" && <div className="adjustment-layout">
          <form className="panel adjustment-form" onSubmit={submitAdjustment}>
            <header><div><p className="eyebrow">PHYSICAL COUNT</p><h3>ปรับปรุงสต็อก</h3><p>ระบุยอดที่ตรวจนับจริง ระบบจะคำนวณส่วนต่างและบันทึก Movement ให้</p></div><span>ADJ</span></header>
            <div className="adjustment-fields">
              <label>วันที่ตรวจนับ *<input type="date" value={adjustment.occurredAt} onChange={event => setAdjustment(value => ({ ...value, occurredAt: event.target.value }))} required /></label>
              <label>สินค้า *<select value={adjustment.productId} onChange={event => setAdjustment(value => ({ ...value, productId: event.target.value, lotId: "", countedQuantity: "" }))} required><option value="">เลือกสินค้า</option>{stock.filter(item => item.lots.length).map(item => <option key={item.productId} value={item.productId}>{item.code} · {item.name}</option>)}</select></label>
              <label>Lot *<select value={adjustment.lotId} disabled={!adjustmentProduct} onChange={event => { const lot = adjustmentProduct?.lots.find(item => item.id === event.target.value); setAdjustment(value => ({ ...value, lotId: event.target.value, countedQuantity: lot?.onHand ?? "" })); }} required><option value="">เลือก Lot</option>{adjustmentProduct?.lots.map(lot => <option key={lot.id} value={lot.id}>{lot.lotNumber} · ระบบ {qty(lot.onHand)} {adjustmentProduct.unit}</option>)}</select></label>
              <label>ยอดตรวจนับจริง *<input type="number" min="0" step="0.001" value={adjustment.countedQuantity} disabled={!adjustmentLot} onChange={event => setAdjustment(value => ({ ...value, countedQuantity: event.target.value }))} required /></label>
              <label className="wide">เหตุผล *<textarea value={adjustment.reason} onChange={event => setAdjustment(value => ({ ...value, reason: event.target.value }))} placeholder="เช่น ตรวจนับประจำเดือนพบสินค้าขาด" required /></label>
              <label className="wide">หมายเหตุ<input value={adjustment.note} onChange={event => setAdjustment(value => ({ ...value, note: event.target.value }))} placeholder="ข้อมูลประกอบเพิ่มเติม (ถ้ามี)" /></label>
            </div>
            <div className="adjustment-preview"><div><span>ยอดในระบบ</span><b>{adjustmentLot ? `${qty(adjustmentLot.onHand)} ${adjustmentProduct?.unit}` : "—"}</b></div><div><span>ยอดตรวจนับ</span><b>{adjustment.countedQuantity === "" ? "—" : `${qty(adjustment.countedQuantity)} ${adjustmentProduct?.unit}`}</b></div><div className={adjustmentDelta && adjustmentDelta < 0 ? "negative" : ""}><span>ส่วนต่าง</span><b>{adjustmentDelta === null ? "—" : `${adjustmentDelta > 0 ? "+" : ""}${qty(adjustmentDelta)} ${adjustmentProduct?.unit}`}</b></div></div>
            <button className="primary-button" disabled={saving || adjustmentDelta === null || adjustmentDelta === 0}>{saving ? "กำลังบันทึก…" : "ยืนยันการปรับปรุงสต็อก"}</button>
          </form>
          <section className="panel adjustment-history"><header><div><p className="eyebrow">AUDIT HISTORY</p><h3>ประวัติการปรับปรุง</h3></div><span>{adjustments.length} รายการล่าสุด</span></header>{loading ? <Empty text="กำลังโหลดประวัติ…" /> : !adjustments.length ? <Empty text="ยังไม่มีการปรับปรุงสต็อก" /> : <div>{adjustments.map(item => <article key={item.id}><div className="adjustment-id"><b>{item.adjustmentNo}</b><small>{date(item.occurredAt)} · {item.createdByName}</small></div><p>{item.reason}</p>{item.lines.map(line => <div className="adjustment-line" key={line.id}><span><b>{line.product.name}</b><small>{line.product.code} · Lot {line.lot.lotNumber}</small></span><span>{qty(line.previousQuantity)} → {qty(line.countedQuantity)}</span><em className={Number(line.quantityDelta) < 0 ? "negative" : ""}>{Number(line.quantityDelta) > 0 ? "+" : ""}{qty(line.quantityDelta)}</em></div>)}</article>)}</div>}</section>
        </div>}

        {tab === "HISTORY" && <section className="panel inventory-history"><header><div><p className="eyebrow">RECEIPT HISTORY</p><h3>ประวัติเอกสารรับเข้า</h3></div><span>{receipts.length} เอกสารล่าสุด</span></header>{loading ? <Empty text="กำลังโหลดประวัติ…" /> : !receipts.length ? <Empty text="ยังไม่มีเอกสารรับเข้า" /> : <div>{receipts.map(receipt => <article key={receipt.id}><div className="receipt-identity"><span>RCV</span><div><b>{receipt.receiptNo}</b><small>{date(receipt.receivedAt)} · {receipt.sourceName || "ไม่ระบุที่มา"}</small></div></div><div><small>เอกสารอ้างอิง</small><b>{receipt.externalDocumentNo || "—"}</b></div><div><small>จำนวน</small><b>{receipt.lines.length} รายการ / {qty(receipt.lines.reduce((sum, line) => sum + Number(line.quantity), 0))} หน่วย</b></div><div><small>มูลค่า</small><b>{money(receipt.totalCost)}</b></div><span className={`receipt-status ${receipt.status.toLowerCase()}`}>{receipt.status === "POSTED" ? "รับเข้าแล้ว" : "กลับรายการแล้ว"}</span>{receipt.status === "POSTED" ? <button disabled={saving} onClick={() => void reverse(receipt)}>กลับรายการ</button> : <small className="reversal-note">{receipt.reversalReason}</small>}</article>)}</div>}</section>}
      </div>
    </section>
    <dialog ref={removalDialog} className="expired-removal-dialog" aria-labelledby="expired-removal-title"
      onCancel={event => { if (saving) event.preventDefault(); }}
      onClose={() => setRemoval(null)}>
      {removal && (
        <form onSubmit={submitExpiredRemoval}>
          <header>
            <h2 id="expired-removal-title">นำสินค้าออกจากคลัง</h2>
            <p>{removal.product.name} · Lot {removal.lot.lotNumber}</p>
            <small>หมดอายุ {date(removal.lot.expiresAt)} · คงเหลือ {qty(removal.lot.onHand)} {removal.product.unit}</small>
          </header>
          <label>จำนวนนำออก <input type="number" min="0.001" max={removal.lot.onHand} step="0.001" value={removal.quantity} onChange={event => setRemoval({ ...removal, quantity: event.target.value })} disabled={saving} required /></label>
          <label>เหตุผล <textarea value={removal.reason} onChange={event => setRemoval({ ...removal, reason: event.target.value })} maxLength={500} disabled={saving} required /></label>
          {removalError && <p role="alert">{removalError}</p>}
          <footer>
            <button type="button" className="ghost-button" disabled={saving} onClick={() => removalDialog.current?.close()}>ยกเลิก</button>
            <button type="submit" className="primary-button" disabled={saving || !removal.reason.trim()}>{saving ? "กำลังบันทึก…" : "ยืนยันนำออก"}</button>
          </footer>
        </form>
      )}
    </dialog>
  </main>;
}

function StockLotRow({ lot, unit, highlighted, now, expiryStatus, onRemove }: { lot: Lot; unit: string; highlighted: boolean; now: number; expiryStatus: ReturnType<typeof lotExpiryStatus>; onRemove?: () => void }) {
  const balance = Number(lot.onHand);
  const status = balance <= 0 ? "ไม่มียอดคงเหลือ" : expiryStatus === "expired" ? "หมดอายุแล้ว" : expiryStatus === "expiring" ? "ใกล้หมดอายุ ≤ 7 วัน" : "พร้อมเบิก";
  const tone = expiryStatus === "expired" ? "expired" : expiryStatus === "expiring" ? "expiring" : balance <= 0 ? "neutral" : "available";
  const expiryDistance = lot.expiresAt && balance > 0 ? new Date(lot.expiresAt).getTime() - now : null;
  const daysToExpiry = expiryDistance === null ? null : Math.ceil(expiryDistance / 86_400_000);
  const expiryNote = daysToExpiry === null ? null
    : expiryStatus !== "expired" ? `เหลือ ${daysToExpiry} วัน`
      : daysToExpiry === 0 ? "หมดอายุไม่ถึง 1 วัน" : `หมดอายุแล้ว ${-daysToExpiry} วัน`;

  return (
    <tr className={highlighted ? "stock-notification-lot-focus" : undefined}>
      <th scope="row">{lot.lotNumber}{highlighted && <small>จากแจ้งเตือน</small>}</th>
      <td>{date(lot.expiresAt)}{expiryNote && <small>{expiryNote}</small>}</td>
      <td>{qty(lot.onHand)} {unit}</td>
      <td><span className={`stock-list-tag ${tone}`}>{status}</span></td>
      <td>{expiryStatus === "expired" && onRemove ? (
        <button type="button" className="ghost-button stock-lot-remove" onClick={onRemove} aria-label={`นำออกจากคลัง Lot ${lot.lotNumber}`}>นำออกจากคลัง</button>
      ) : "—"}</td>
    </tr>
  );
}

function Empty({ text }: { text: string }) { return <div className="inventory-empty"><span>▦</span><p>{text}</p></div>; }
