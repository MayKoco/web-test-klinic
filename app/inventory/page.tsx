import InventoryWorkspace from "@/components/inventory-workspace";

const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export default async function InventoryPage({ searchParams }: {
  searchParams: Promise<{ productId?: string | string[]; lotId?: string | string[]; tab?: string | string[] }>;
}) {
  const { productId, lotId, tab } = await searchParams;
  const focusedProductId = typeof productId === "string" && idPattern.test(productId) ? productId : undefined;
  const focusedLotId = focusedProductId && typeof lotId === "string" && idPattern.test(lotId) ? lotId : undefined;

  return <InventoryWorkspace key={focusedProductId ?? tab?.toString()} focusedProductId={focusedProductId} focusedLotId={focusedLotId} initialStock={tab === "stock"} />;
}
