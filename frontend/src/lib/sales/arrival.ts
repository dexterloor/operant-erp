// R14-3's built-page table for the back link's `order` and `shipment` targets (the R11-4 `LINKED_SOURCES` shape): a
// closed table, held to the files on disk by test, never read from the file system at run time, and consumed only by
// sales files. `queue` and `fulfilments` use `BUILT_PAGE_HREFS` instead.

/** The pages a back-link target opens, and whether each is built. Each slice that builds one flips its entry and the test. */
export const BUILT_TARGET_PAGES = {
  /** `src/app/(app)/sales-orders/[id]/page.tsx` (built at S-2). */
  order: true,
  /** `src/app/(app)/fulfilments/[id]/page.tsx` (built at Shipments F-1a). */
  shipment: true,
} as const satisfies Readonly<Record<'order' | 'shipment', boolean>>;
