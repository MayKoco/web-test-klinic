export function packageDurationLabel(packageInfo: {
  subscriptionDays: number;
  durationMinutes?: number | null;
}) {
  return packageInfo.durationMinutes != null
    ? `${packageInfo.durationMinutes} นาที`
    : `${packageInfo.subscriptionDays} วัน`;
}
