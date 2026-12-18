// Every Overview sentence (overview-design.md Revision 1 §4, as amended by overview-o1-final-red.md §4, which wins). An item is
// counted when it is not archived, its reorder point or its reorder quantity is above 0, and stock on hand plus what's on
// order is at or below the reorder point. `countNote` says, in both states, which items that leaves out and that promised
// stock counts; `needsBody` adds drafts and quarantine.

/** The headline's words after the figure, with the space that separates them from it. */
const needsReorderingRest = (count: number): string => (count === 1 ? ' item needs reordering' : ' items need reordering');

export const OVERVIEW = {
  heading: 'Overview',
  /** "You don't have access to the overview." */
  resourcePlural: 'the overview',
  needsReorderingRest,
  /** The whole headline as one sentence (what Retry announces). Built from `needsReorderingRest`, so the two cannot differ. */
  needsReordering: (count: number): string => `${count}${needsReorderingRest(count)}`,
  /** Never shown without `nothingBody` and `countNote` under it: alone it would praise a workspace with no reorder numbers set. */
  nothing: 'Nothing needs reordering',
  needsBody: "Stock on hand plus what's on order is at or below the reorder point. Draft purchase orders and stock in quarantine don't count.",
  nothingBody: "Stock on hand plus what's on order is above the reorder point for every item you reorder.",
  /** Shown in both states. PO TO CONFIRM (final RED M-3). */
  countNote: "On hand includes stock already promised on confirmed sales orders. Items whose reorder point and reorder quantity are both 0 aren't counted.",
  summaryFailed: "The number of items to reorder couldn't be loaded.",
} as const;
