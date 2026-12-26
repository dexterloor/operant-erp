// Every Overview sentence (overview-design.md Revision 1 §4, as amended by overview-o1-final-red.md §4, which wins). An item is
// counted when it is not archived, its reorder point or its reorder quantity is above 0, and stock on hand plus what's on
// order is at or below the reorder point. `countNote` says, in both states, which items that leaves out and that promised
// stock counts; `needsBody` adds drafts and quarantine.

/** The headline's words after the figure, with the space that separates them from it. */
const needsReorderingRest = (count: number): string => (count === 1 ? ' item needs reordering' : ' items need reordering');

const listFailed = "The reorder suggestions couldn't be loaded.";

export const OVERVIEW = {
  heading: 'Overview',
  /** "You don't have access to the overview." */
  resourcePlural: 'the overview',
  needsReorderingRest,
  /** The whole headline as one sentence (what Retry announces). Built from `needsReorderingRest`, so the two cannot differ. */
  needsReordering: (count: number): string => `${count}${needsReorderingRest(count)}`,
  /**
   * Never shown without `nothingBody` and `countNote` under it, except in a workspace with no items, where `noItems` replaces
   * both: alone it would praise a workspace with no reorder numbers set.
   */
  nothing: 'Nothing needs reordering',
  needsBody: "Stock on hand plus what's on order is at or below the reorder point. Draft purchase orders and stock in quarantine don't count.",
  nothingBody: "Stock on hand plus what's on order is above the reorder point for every item you reorder.",
  /** Shown in both states. */
  countNote: "On hand includes stock already promised on confirmed sales orders. Items whose reorder point and reorder quantity are both 0 aren't counted.",
  summaryFailed: "The number of items to reorder couldn't be loaded.",
  /** For an owner who manages roles. Never a name or a number, and nothing is said when none are waiting (role-requests-sec.md C5-5). */
  proposalsWaiting: 'Role proposals are waiting for an owner.',
  viewProposals: 'View role proposals',
  // The list behind the number (overview-o2-roles.md §2b; UX, and PO where a sentence states a rule).
  listHeading: 'Reorder suggestions',
  /** Describes the Suggested quantity column. */
  suggestedHint:
    "Suggested quantity is enough to get back to the reorder point, and never less than the reorder quantity or the preferred supplier's minimum order. An item stays listed until stock on hand plus what's on order is above its reorder point.",
  /** Describes the Reorder quantity and Lead time columns. */
  columnsHint: "Reorder quantity is the amount set on the item to order when it's due; the suggestion can be larger. Lead time is how many days the goods usually take to arrive after you order.",
  listFailed,
  /** What Retry announces when the number came and the list didn't. `headline` is the headline's own sentence. */
  withListFailed: (headline: string): string => `${headline}. ${listFailed}`,
  /** Under `nothing`, in a workspace with no items at all. */
  noItems: 'There are no items in this workspace yet.',
  viewItems: 'View items',
  /** Above the links that start a purchase order, one for each supplier with something to order. */
  orderFromLabel: 'Start a purchase order with the suggested quantities:',
  orderFrom: (supplier: string, n: number): string => `Order from ${supplier} (${n === 1 ? '1 item' : `${n} items`})`,
  showAllSuppliers: 'Show all suppliers',
  item: 'Item',
  onHand: 'On hand',
  onOrder: 'On order',
  reorderPoint: 'Reorder point',
  reorderQuantity: 'Reorder quantity',
  suggestedQuantity: 'Suggested quantity',
  unit: 'Unit',
  preferredSupplier: 'Preferred supplier',
  leadTime: 'Lead time',
  unitCost: 'Unit cost',
  itemCell: (sku: string, name: string): string => `${sku} — ${name}`,
  /** Under a suggestion of 0: the item is exactly at its point, and nothing says how much to order. */
  zeroSuggested: 'At its reorder point, with no reorder quantity set.',
  /** After `zeroSuggested`, only for people who may edit items. */
  zeroSuggestedEdit: 'Set a reorder quantity to get a suggestion.',
  /** The Preferred supplier cell only. An archived supplier is served as none; the page never says "archived". */
  noSupplier: 'None',
  /** Lead time and Unit cost without a supplier: "None" there could read as "at once" and "free". */
  noSupplierTerms: 'No supplier',
  /** Lead time and Unit cost when the supplier's catalogue has no entry for the item. */
  notInCatalogue: 'Not in their catalogue',
  days: (n: number): string => (n === 1 ? '1 day' : `${n} days`),
} as const;
