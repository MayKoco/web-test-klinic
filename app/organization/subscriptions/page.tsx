import type { Metadata } from "next";
import OwnerSubscriptions from "./owner-subscriptions";

export const metadata: Metadata = { title: "จัดการแพ็กเกจ | Klinic" };

export default async function OwnerSubscriptionsPage({ searchParams }: PageProps<"/organization/subscriptions">) {
  const { organizationId, subscriptionId } = await searchParams;
  return <OwnerSubscriptions
    preferredOrganization={typeof organizationId === "string" ? organizationId : undefined}
    preferredSubscription={typeof subscriptionId === "string" ? subscriptionId : undefined}
  />;
}
