// Export CSV, the same words on every list (csv-export-design.md §8 and Revision 1; csv-export-sec.md L-1). Confirmed by UX 2026-12-25 (csv-export-words-sec.md).
// Shared copy: it names no family, except `narrowByItem`, which only stock movements says. More than 10,000 rows, or a view the server finds too large, is refused with the server's own sentence, shown as served.

export const EXPORT_LIST = {
  action: 'Export CSV',
  /** Under the button, on every list. */
  note: 'Exports every row in this view. The file has more details than this page.',
  working: 'Preparing the file…',
  saved: (fileName: string) => `Saved ${fileName}.`,
  tooLarge: 'This file is too large to export. Narrow the filters and try again.',
  forbidden: 'You no longer have permission to export this view. Your workspace administrator can grant it.',
  rateLimited: 'Too many requests just now. Wait a moment and try again.',
  noAnswer: "We didn't get the file. Nothing was saved. Try again.",
  failed: 'Something went wrong and no file was saved. Try again.',
  /** A list whose search box and the server's search match different rows: no file while the box has text. */
  clearSearchFirst: 'Clear the search to export this list.',
  /** A file whose rows name stock locations: it can't say which ones hold stock that isn't for sale. */
  locationCodesOnly: "The file shows locations by code only. It doesn't say which ones are in quarantine, so don't add it up to work out what can be sold.",
  /**
   * Said after "too many rows" and "too large", which advise narrowing the filters, by a page with none that reach the file.
   * `narrowByItem`: every stock movement, for a viewer who may open an item. `cantNarrow`: every other such page.
   */
  narrowByItem: 'To export fewer rows, open an item and follow the link to its stock movements.',
  cantNarrow: "This page has no filter that makes the file smaller, so this view can't be exported.",
} as const;
