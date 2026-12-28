// The app's built pages, and the start page's choice (b3b-design.md §10a, ruling Q-6; ux-copy-b3b.md C2-1).
// Deliberately outside the literal-scanned folders (final RED M-5): DECLARED_ROUTES is DERIVED — the first segments of
// the built pages' navigation hrefs, plus '' for the `/` start page — so no route segment that equals a role name is
// ever typed under a scanned folder, and no exemption is ever added for one. Test C-2c holds BUILT_PAGE_HREFS ∪
// ACCOUNT_PAGE_HREFS ∪ CHILD_PAGE_HREFS equal to the page folders under src/app/(app) on disk, both ways, and each BUILT_PAGE_HREFS entry to a
// navigation item; no ACCOUNT_PAGE_HREFS entry is one (b4-architecture.md Revision 6 A-13).
import { NAVIGATION, type PermissionCodes } from './navigation';

/**
 * The navigation hrefs whose page exists under src/app/(app). Each commit that adds a page adds its href here. The
 * sidebar, rail and 320 px menu read it too (b3b-followup C-3): they offer only these pages.
 */
export const BUILT_PAGE_HREFS: readonly string[] = ['/overview', '/purchase-orders', '/goods-receipts', '/suppliers', '/items', '/stock', '/stock-movements', '/warehouses', '/sales-orders', '/pick-queue', '/fulfilments', '/invoices', '/credit-notes', '/sales-returns', '/customers', '/admin/users', '/admin/roles', '/admin/audit-log', '/admin/settings'];

/**
 * Pages inside the signed-in frame reached from the user menu, not from navigation (Revision 6 A-13). Never navigation
 * items, never in DECLARED_ROUTES, never a start destination; a return path to one falls back to `/`.
 */
export const ACCOUNT_PAGE_HREFS: readonly string[] = ['/account/password'];

/**
 * Static pages below a built page, reached from that page, never from navigation (Revision 7 C-2c; §2 step 4.3). Never
 * navigation items, never in DECLARED_ROUTES, never a start destination.
 */
export const CHILD_PAGE_HREFS: readonly string[] = ['/warehouses/new', '/items/new', '/suppliers/new', '/purchase-orders/new', '/customers/new', '/sales-orders/new', '/admin/users/new', '/admin/users/role-proposals', '/admin/roles/new'];

const NAV_ITEMS = NAVIGATION.flatMap((g) => g.items);

for (const href of BUILT_PAGE_HREFS) if (!NAV_ITEMS.some((i) => i.href === href)) throw new Error(`${href} is not a navigation item.`);

/** First path segments a return path may name (SD-1 step 4): built pages only, and '' for `/`. */
export const DECLARED_ROUTES: readonly string[] = ['', ...new Set(BUILT_PAGE_HREFS.map((h) => h.split('/')[1]!))];

/**
 * Codes a page needs beyond its menu entry's before it has anything to show. `/stock` starts from an item, or from a warehouse
 * for a person who holds these two. Whoever may see items lands on Items, which comes first, so only these two are named. Data,
 * not a gate: the page decides for itself (`stockRowsVisible`, server pages only), and test/wired/start.test.ts holds the two
 * equal.
 */
const START_ALSO_NEEDS: Readonly<Record<string, readonly string[]>> = { '/stock': ['storage_location.view', 'warehouse.view'] };

/**
 * Where `/` sends a viewer: the first built page, in navigation order, that they may open and that has something to show them,
 * else the first they may open; null, only when no built page is open to them → the start page itself. Overview is first in the
 * menu, so everyone who may open it lands there (owner, 2026-12-23), and anyone else on the first page of their own work. Never
 * a page whose gate (the item's one permission code, C-2b) the viewer lacks (SEC condition 2).
 */
export function startDestination(codes: PermissionCodes, built: readonly string[] = BUILT_PAGE_HREFS): string | null {
  const held = codes instanceof Set ? codes : new Set(codes as readonly string[]);
  const open = NAV_ITEMS.filter((i) => built.includes(i.href) && held.has(i.permission));
  const item = open.find((i) => (START_ALSO_NEEDS[i.href] ?? []).every((c) => held.has(c))) ?? open[0];
  return item ? item.href : null;
}
