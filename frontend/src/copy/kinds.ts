/**
 * B-5 location kind labels, keyed by the served value (`LocationKinds::ALL`), family-free (b4-architecture.md Revision 17
 * R17-7, executing Revision 12 R12-5 (c)): any family may import it, and it holds no family's wording. A served value with
 * no entry renders as sent (R12-5 (f)). The keys are held equal to the served enum (`wireEnum('StorageLocation','kind')`)
 * by `test/warehouses/kinds.test.ts` (A-21). Kind-dependent hints stay in the warehouses copy (`KIND_HINTS`).
 */
export const LOCATION_KIND_LABELS: Readonly<Record<string, { label: string }>> = {
  bin: { label: 'Bin' },
  shelf: { label: 'Shelf' },
  zone: { label: 'Zone' },
  staging: { label: 'Staging' },
  quarantine: { label: 'Quarantine' },
};

/** The label for a served kind (B-5: a value with no entry renders as sent). */
export const locationKindLabel = (kind: string): string => LOCATION_KIND_LABELS[kind]?.label ?? kind;
