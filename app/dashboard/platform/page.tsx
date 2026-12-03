import PlatformDashboard from "@/components/dashboard/platform-dashboard";

export default function PlatformDashboardPage() {
  return <PlatformDashboard consoleOrigin={process.env.KLINIC_PLATFORM_URL ?? "http://localhost:3000"} />;
}
