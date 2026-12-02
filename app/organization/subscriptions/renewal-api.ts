import { ApiClientError, apiRequest } from "@/lib/api";
import { readOwnerDirectoryPages } from "@/lib/owner-directory-pages";
import { readOwnerSession, renewOwnerSession } from "@/lib/owner-session";

export const ownerOrganizationPath = (id: string) => `/owner/organizations/${encodeURIComponent(id)}`;

async function withOwnerToken<T>(request: (token: string) => Promise<T>) {
  const session = readOwnerSession();
  if (!session) throw new ApiClientError("กรุณาเข้าสู่ระบบ Owner", 401, "UNAUTHORIZED");
  try {
    return await request(session.accessToken);
  } catch (cause) {
    if (!(cause instanceof ApiClientError) || cause.status !== 401) throw cause;
    const refreshed = readOwnerSession();
    const active = refreshed && refreshed.accessToken !== session.accessToken
      ? refreshed : await renewOwnerSession(session);
    return request(active.accessToken);
  }
}

export function ownerRequest<T>(path: string, init: RequestInit = {}) {
  return withOwnerToken(async (token) => (await apiRequest<T>(path, { ...init, token })).data);
}

export function ownerDirectory<T>(path: string) {
  return withOwnerToken((token) => readOwnerDirectoryPages<T>(path, token));
}

export const errorText = (cause: unknown) => cause instanceof Error ? cause.message : "เชื่อมต่อระบบไม่สำเร็จ";

const dateFormatter = new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeZone: "Asia/Bangkok" });
const dateTimeFormatter = new Intl.DateTimeFormat("th-TH", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Bangkok",
});
export const formatDate = (value: string) => dateFormatter.format(new Date(value));
export const formatDateTime = (value: string) => dateTimeFormatter.format(new Date(value));
export const money = (amountMinor: number, currency: string) => new Intl.NumberFormat("th-TH", {
  style: "currency",
  currency: currency.toUpperCase(),
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
}).format(amountMinor / 100);
