import QueueBoard from "@/components/queue-board";

export default async function QueuePage({ searchParams }: {
  searchParams: Promise<{ date?: string | string[]; search?: string | string[]; treatment?: string | string[] }>;
}) {
  const { date, search, treatment } = await searchParams;
  const dateValue = typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null;
  const initialDate = dateValue && Number.isFinite(dateValue.getTime()) && dateValue.toISOString().slice(0, 10) === date ? date : undefined;
  const initialSearch = typeof search === "string" ? search.trim().slice(0, 100) : "";
  const initialTreatment = typeof treatment === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(treatment) ? treatment : undefined;
  return <QueueBoard key={`${initialDate}:${initialSearch}:${initialTreatment}`} initialDate={initialDate} initialSearch={initialSearch} initialTreatment={initialTreatment} />;
}
