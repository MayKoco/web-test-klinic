import { redirect } from "next/navigation";

export default async function LegacyOwnerSubscriptionsPage({
  searchParams,
}: PageProps<"/owner/subscriptions">) {
  const params = await searchParams;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === "string") query.append(key, value);
    else value?.forEach((entry) => query.append(key, entry));
  }
  const suffix = query.size ? `?${query}` : "";
  redirect(`/organization/subscriptions${suffix}`);
}
