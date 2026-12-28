// @vitest-environment node
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { AUDIT_EVENT_GROUPS } from '@/copy/audit';
import { EMAIL_LABELLED } from '@/lib/audit/load';
import { bulkMaxIds, bulkResources } from '@/lib/bff/surface';

// Mechanical guards for docs/design/b4-architecture.md (Revision 6 > Revision 5 > Revision 4 > Revision 3 > Revision 2 FINAL > Revision 1 >
// Response to RED > RED H-5). Revision 5 A-8's G-2 and G-3 are at the end of this file; G-1 and G-4…G-7 arrive with B-3b C2/C3.
// Never weaken a guard to get green (FRONTEND-HANDOFF.md). Every guard is a pure function over {file, source} pairs,
// run once over the real tree (must find nothing) and once over a planted in-memory source (must go red), so a guard
// that silently matches nothing cannot pass. Scanned-file counts are pinned: a B-4 step that adds files updates
// EXPECTED_COUNTS deliberately, and a directory that does not exist yet is counted as 0, not skipped.
//
// Here: import direction (H-5 item 5 as amended by Revision 2 C-2, plus Revision 4 A-6's lib ↛ copy), the AST literal
// backstop (H-5 item 4 + C-2) and Revision 4 A-6's no-network rule for the component dirs.
// DOM fitness lives in test/dom-fitness.test.tsx (the binding tree's file). Step 5 adds no-clock expiry and no-identity
// Withdraw (RED H-5 items 6–7): a static backstop here (no clock read, no `proposed_by` comparison in the picker dirs) plus
// the behavioural checks, which render, are in test/roles/RoleProposals.test.tsx ("no clock" and "Withdraw for every viewer"). The `__FIXTURE_ONLY__` post-build check (L-2) is
// `scripts/check-fixtures-absent.mjs`, run by `postbuild` (it reads `.next/static`, which a unit test cannot).

const ROOT = path.resolve(__dirname, '..');

interface SourceFile {
  /** Path relative to the frontend root, POSIX separators, e.g. `src/lib/results.ts`. */
  file: string;
  source: string;
}

// How the files reach the guards (it changes nothing about what any guard checks). `src` and `test` are read from disk
// ONCE, eagerly, while this module loads, into a frozen snapshot; every `walk(dir)` returns a fresh array filtered from it,
// in the same depth-first, name-sorted order the disk walk produces. Measured 2026-11-02: under four concurrent full
// suites a file open here becomes ~40× slower, and re-reading the tree in every guard (~10× the files needed) pushed the
// first tests past vitest's 5 s limit. The reads now happen during collection, which vitest does not time: that is a
// relocation of the cost, not a weakening, and a refused read now fails the whole file loudly instead of one test.
// `walk` throws for any directory outside `src`/`test` or not in normal form (`src/../x`, `src/x/`), so a walk can never
// silently see nothing because the snapshot does not hold it. A directory under `src`/`test` that does not exist yet still
// counts as 0. This file needs no DOM, so it runs in the node environment.
// A file's import specifiers and AST download terms are worked out once per file object too (SPECIFIERS, DOWNLOAD_TERMS,
// under PARSED's rule), so a closure scan walks each tree once instead of once per surface that reaches it.
//
// The same walk also records, for `src` only, EVERY entry it meets (any extension, directories and symlinks included)
// into ALL_SRC_ENTRIES, with the contents of every regular file — a file reached through a symlink included, as the
// backend reads it. A FIFO, socket or device is recorded but never read, so it cannot hang or fail the walk for every guard
// here (twin RED L-1). The backend twins at the end of this file (FE-R2 pick route, G-47 stock rows; G-51 stock counts and
// transfers until its retirement on 2026-12-14) read
// ALL_SRC_ENTRIES: Next.js serves `page.js`/`page.jsx` too, and the backend checks they twin search every file under
// frontend/src for their tokens. The guard-enrolment check (items I-0a, M-2) reads only its directory entries. SNAPSHOT is unchanged by it: same files, same order, same contents.
interface DiskEntry {
  /** Path relative to the frontend root, POSIX separators. */
  file: string;
  /** Contents of a regular file (through a symlink too); null for a directory or a non-regular file. */
  source: string | null;
  link: boolean;
  dir: boolean;
}

function walkDisk(dirRel: string, everything?: DiskEntry[]): SourceFile[] {
  const abs = path.join(ROOT, dirRel);
  if (!existsSync(abs)) return [];
  const out: SourceFile[] = [];
  for (const name of readdirSync(abs).sort()) {
    const childRel = `${dirRel}/${name}`;
    const childAbs = path.join(abs, name);
    const stat = statSync(childAbs);
    const isDir = stat.isDirectory();
    const tsSource = !isDir && /\.(ts|tsx)$/.test(name) && !name.endsWith('.d.ts');
    let source: string | null = null;
    if (everything) {
      const link = lstatSync(childAbs).isSymbolicLink();
      if (stat.isFile()) source = readFileSync(childAbs, 'utf8');
      everything.push({ file: childRel, source, link, dir: isDir });
    }
    if (isDir) out.push(...walkDisk(childRel, everything));
    else if (tsSource) out.push({ file: childRel, source: source ?? readFileSync(childAbs, 'utf8') });
  }
  return out;
}

const SRC_ENTRIES: DiskEntry[] = [];
const SNAPSHOT: readonly SourceFile[] = Object.freeze([...walkDisk('src', SRC_ENTRIES), ...walkDisk('test')].map((f) => Object.freeze(f)));
const ALL_SRC_ENTRIES: readonly DiskEntry[] = Object.freeze(SRC_ENTRIES.map((e) => Object.freeze(e)));

function walk(dirRel: string): SourceFile[] {
  const inSnapshot = dirRel === 'src' || dirRel === 'test' || dirRel.startsWith('src/') || dirRel.startsWith('test/');
  const normal = path.posix.normalize(dirRel) === dirRel && !dirRel.endsWith('/') && !dirRel.split('/').includes('..');
  if (!inSnapshot || !normal) throw new Error(`walk('${dirRel}'): only normalised directories under src/ or test/ are in the snapshot`);
  return SNAPSHOT.filter((f) => f.file.startsWith(`${dirRel}/`));
}

// Parsed once per file object: the snapshot's objects are frozen, and a planted control is always a different object, so a
// real file's tree can never answer for a planted source (or the other way round).
const PARSED = new WeakMap<SourceFile, ts.SourceFile>();
const parse = (sf: SourceFile): ts.SourceFile => {
  let tree = PARSED.get(sf);
  if (!tree) {
    tree = ts.createSourceFile(sf.file, sf.source, ts.ScriptTarget.Latest, true, sf.file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    PARSED.set(sf, tree);
  }
  return tree;
};

// ---------------------------------------------------------------------------------------------------------------------
// Import direction
// ---------------------------------------------------------------------------------------------------------------------

// Import specifiers, computed once per file object (the PARSED rule: snapshot objects are frozen and a planted control
// is always a different object, so a real file's answer can never stand in for a planted source). Frozen, so a caller
// cannot change the answer for the next guard.
const SPECIFIERS = new WeakMap<SourceFile, readonly string[]>();
/** Every module specifier in a file: static imports, re-exports, `import()` and `require()`. */
function specifiersOf(sf: SourceFile): readonly string[] {
  const cached = SPECIFIERS.get(sf);
  if (cached !== undefined) return cached;
  const tree = parse(sf);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      found.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.arguments.length > 0) {
      const arg = node.arguments[0]!;
      const isImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require';
      if ((isImport || isRequire) && ts.isStringLiteralLike(arg)) found.push(arg.text);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      // `type W = import('x').T` (items I-0a RED M-2): an inline type import names a module too.
      found.push(node.argument.literal.text);
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference) && ts.isStringLiteral(node.moduleReference.expression)) {
      // `import x = require('x')` (items I-0a RED M-2 / L-5; tsc also refuses it under module esnext, TS1202).
      found.push(node.moduleReference.expression.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  const frozen = Object.freeze(found);
  SPECIFIERS.set(sf, frozen);
  return frozen;
}

/**
 * `@/x` → `src/x`; `./x` → resolved against the file; anything else is a package name, returned as `pkg:<name>`. Both
 * path forms are normalised, so `@/../test/x` is `test/x` and cannot slip past a rule (b4-final-red L-3).
 */
function targetOf(file: string, spec: string): string {
  if (spec.startsWith('@/')) return path.posix.normalize(`src/${spec.slice(2)}`);
  if (spec.startsWith('.')) return path.posix.normalize(path.posix.join(path.posix.dirname(file), spec));
  return `pkg:${spec}`;
}

const isFramework = (t: string) => /^pkg:(react|react-dom|next)(\/|$)/.test(t);
const under = (t: string, dir: string) => t === dir || t.startsWith(`${dir}/`);

interface Violation {
  file: string;
  detail: string;
}

/** The only importers of `src/lib/api/problems.ts` (A-18 S-1): a new one is a deliberate edit here. */
// Revision 8 R8-4: one importer per family, each pinned. Items I-1 (items-i1-red.md L-3, second option) added lib/items/wired.ts.
// Suppliers S-1 (suppliers-plan.md Revision 0 §3, PROBLEMS_IMPORTERS row) added lib/suppliers/wired.ts (P1 on Save/Restore).
// Purchase orders PO-4a (plan Revision 0 §3 PROBLEMS_IMPORTERS row, moved from PO-2 by po-2-progress.md D-2: the first
// action that must tell P1 apart) added lib/purchasing/wired.ts (P1 on the draft header's Save).
// Customers C-4b (K-1 (a′)): P1 on Remove only, after the customer re-read; pinned to CUSTOMER_P1_ACTIONS (C-4b
// contactDelete, and at C-5 addressDelete).
// Sales S-3 (R8-4; sales-plan.md §5.2's planned row): lib/sales/wired.ts, P1 on Create sales order (s3-s2c-ux-copy.md F-3:
// the contention 409 shows its served sentence, selected by rule).
const PROBLEMS_IMPORTERS: readonly string[] = ['src/lib/customers/wired.ts', 'src/lib/items/wired.ts', 'src/lib/purchasing/wired.ts', 'src/lib/sales/wired.ts', 'src/lib/suppliers/wired.ts', 'src/lib/warehouses/wired.ts'];

/** The import rules. `files` is any set of {file, source}; returns every breach. */
function importViolations(files: readonly SourceFile[]): Violation[] {
  const out: Violation[] = [];
  for (const sf of files) {
    for (const spec of specifiersOf(sf)) {
      const t = targetOf(sf.file, spec);
      const breach = (rule: string) => out.push({ file: sf.file, detail: `${rule}: imports '${spec}'` });
      // CSS Modules are a component's own styles, never a layer edge.
      if (/\.css$/.test(spec)) continue;
      if (under(sf.file, 'src/lib/api')) breach('lib/api imports nothing');
      else if (under(sf.file, 'src/copy') && !under(t, 'src/lib/api')) breach('copy/* may import only from lib/api/*');
      if (under(sf.file, 'src/lib') && (isFramework(t) || under(t, 'src/components'))) breach('lib/** never imports react, next or components');
      if (under(sf.file, 'src/lib') && under(t, 'src/copy')) breach('lib/** never imports copy/** (Revision 4 A-6)');
      if (under(sf.file, 'src') && under(t, 'test')) breach('src never imports test/**');
      // A-18 S-1 (RED M-2 of step 4.6): the platform refusal rule is compared in one place, so only that file imports it.
      // A comparison through the constant holds no literal, which REFUSAL_HOMES cannot see; this pin can.
      if (t.replace(/\.ts$/, '') === 'src/lib/api/problems' && !PROBLEMS_IMPORTERS.includes(sf.file)) breach('only the pinned family wired.ts files import lib/api/problems (A-18 S-1, R8-4)');
      if (under(t, 'src/components/preview/fixtures') && !under(sf.file, 'src/components/preview')) {
        breach('only components/preview (and tests) import the preview fixtures (RED L-1)');
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// AST literal backstop
// ---------------------------------------------------------------------------------------------------------------------

/** H-5 item 4 + C-2: the B-4 logic and component dirs, plus `lib/api` (type positions exempt there). */
const LITERAL_SCAN_DIRS = [
  'src/lib/api',
  'src/lib/roles',
  'src/lib/permissions',
  'src/lib/bulk',
  'src/lib/people',
  // Revision 7 step 3 (§5 ledger, LITERAL_SCAN_DIRS row): the forms helpers.
  'src/lib/forms',
  // Revision 7 step 4.1 (A-18 guards): the warehouse logic and components.
  'src/lib/warehouses',
  // Revision 8 R8-3 (items I-1): the item logic and components.
  'src/lib/items',
  'src/components/items',
  // Suppliers S-1 (Revision 8 R8-2, R8-3 completeness): the supplier logic and components.
  'src/lib/suppliers',
  'src/components/suppliers',
  // Purchase orders PO-1 (Revision 8 R8-2, R8-3 completeness; Revision 10 R10-2): the purchasing family's logic.
  'src/lib/purchasing',
  // Customers C-1 (customers-plan.md Revision 1 R1-8; R8-3 completeness): the customer family's logic. Customers C-2a: the
  // family's components (CustomerForm, the page's editor), enrolled with the folder's first file.
  'src/lib/customers',
  'src/components/customers',
  // Purchase orders PO-3 (R8-3 completeness): the family's components (NewOrderForm, the create page's form).
  'src/components/purchasing',
  // Stock ST-1 (stock-plan.md §3.1; Revision 11 R11-1): the stock family's logic.
  'src/lib/stock',
  // Sales S-1a (sales-plan.md Revision 1c §1c-5 item 9; Revision 14 R14-1): the sales family's logic. Sales S-1b: the
  // family's components (FulfilForm, the Ship form), enrolled with the folder's first file.
  'src/lib/sales',
  // Overview O-1: the page's reads.
  'src/lib/overview',
  // Workspace settings: the family's logic.
  'src/lib/settings',
  // Audit log: the page's one read and the record table.
  'src/lib/audit',
  // CSV export: the button, its request and the save.
  'src/lib/exports',
  // Ask: its calls, the check of an answer and its links; then the button and the panel.
  'src/lib/ask',
  'src/components/ask',
  'src/components/exports',
  'src/components/sales',
  'src/components/roles',
  'src/components/permissions',
  'src/components/bulk',
  'src/components/people',
  'src/components/warehouses',
  // Revision 8 R8-3 (items I-0a): the shared record dialogs, moved out of src/components/warehouses.
  'src/components/records',
  // items I-0a RED M-3: folders that already passed this scan, enrolled so a literal typed there later goes red.
  'src/components/auth',
  'src/components/shell',
  'src/components/states',
  'src/components/theme',
  'src/components/ui',
  'src/lib/auth',
  'src/lib/format',
  // Revision 5 A-8 G-7 (B-3b C2): the pages and route handlers, and the BFF's own code.
  'src/app',
  'src/lib/bff',
] as const;

/** A served code shape: `user_role.separation_of_duty`, `invoice.view`. */
const CODE_SHAPE = /^[a-z_]+\.[a-z_]+$/;

/**
 * Built-in role names, read from the ONE fixture copy's header (RED H-5 item 4, L-1), never typed here (a typed list
 * would be another copy of the backend's catalogue). The header line is `BUILT_IN_ROLE_NAMES: owner, admin, …`. The
 * fixture folder arrives with step 2; until then the list is empty and the test below pins that the folder is absent,
 * so the role-name half cannot go quietly vacuous once fixtures exist.
 */
const FIXTURE_DIR = 'src/components/preview/fixtures';
const BFF_SERVER_DIR = 'src/lib/bff/server';
function builtInRoleNames(): string[] {
  const names = new Set<string>();
  for (const sf of walk(FIXTURE_DIR)) {
    const m = /BUILT_IN_ROLE_NAMES:\s*([a-z_, ]+)/.exec(sf.source);
    if (m) for (const n of m[1]!.split(',')) if (n.trim()) names.add(n.trim());
  }
  return [...names];
}

function inTypePosition(node: ts.Node): boolean {
  for (let p: ts.Node | undefined = node.parent; p; p = p.parent) if (ts.isTypeNode(p)) return true;
  return false;
}

function inTopLevelDeclaration(node: ts.Node): boolean {
  for (let p: ts.Node | undefined = node.parent; p; p = p.parent) {
    if (ts.isVariableStatement(p) && ts.isSourceFile(p.parent)) return true;
    if (ts.isFunctionLike(p)) return false;
  }
  return false;
}

/**
 * The refusal homes (Revision 7 A-18 S-2, R3-4): the only files whose top-level declarations may hold code-shaped
 * literals, each pinned to exactly the literals it holds (`exemptedLiterals` must equal its list). A new constant in a
 * home is a deliberate edit here. `problems.ts` joined at §2 step 4.6 (its first consumer, Delete warehouse/location).
 */
const REFUSAL_HOMES: Record<string, readonly string[]> = {
  'src/lib/api/roles.ts': [
    'user_role.already_held',
    'user_role.separation_of_duty',
    'user_role.marker_needs_owner',
    'user_role.exceeds_actor_permissions',
    'user_role.actor_is_subject',
    'user_role.subject_is_inactive',
    'user_role.subject_is_deleted',
    'role.is_not_archived',
    'tenant_settings.edit',
  ],
  'src/lib/api/problems.ts': ['transaction.contention'],
  // CSV export (csv-export-code-red.md M-2): too many rows, and a view the server finds too large. `EXPORT_REFUSAL`, compared in
  // lib/exports/request.ts only.
  'src/lib/api/exports.ts': ['export.too_many_rows', 'export.too_large'],
  // Ask: the two limits that end at a set time, `ASK_DAY_LIMIT`, compared in lib/ask/results.ts only. Every other limit's sentence
  // is shown without a time.
  'src/lib/api/ask.ts': ['ask.person_day', 'ask.workspace_day'],
  // Edit person (edit-person-rename-design.md D-8) and the account switch (person-switch-design.md R19-3): `UpdateUser`'s
  // archived rule, `PERSON_SAVE_REFUSAL`, compared in lib/people/wired.ts only, by `renamePerson` and `switchPerson`. ARCH TO
  // CONFIRM this home (the customers family's precedent).
  'src/lib/api/users.ts': ['app_user.is_archived'],
  // Stock ST-3a-1: Record count's six rules, `STOCK_COUNT_REFUSAL`, in source order; compared in lib/stock/wired.ts only.
  // Stock ST-3c-1: then Move's six, `STOCK_MOVE_REFUSAL`, in source order; compared in lib/stock/wired.ts only.
  'src/lib/api/stock.ts': ['stock_level.count_matches_on_hand', 'stock_level.count_down_needs_owner', 'stock_level.held_item_needs_owner', 'inventory_item.is_archived', 'warehouse.is_archived', 'storage_location.is_archived', 'inventory_item.is_archived', 'warehouse.is_archived', 'storage_location.is_archived', 'stock_level.release_needs_owner', 'stock_level.on_hand_covers_the_transfer', 'stock_level.on_hand_fits'],
  // Purchase orders PO-4a (UX D-2: a status refusal is matched by rule code): P9's rule, compared in lib/purchasing/wired.ts.
  // Purchase orders PO-5 (plan R1-5 PO-5 "L1 → … catalogue re-read"): L1's rule, compared in lib/purchasing/wired.ts.
  // Purchase orders PO-7 (plan §2.2 "Stale page", C2 → re-read): the status guard's rule, compared in lib/purchasing/wired.ts.
  // Purchase orders PO-8 (po-8-red.md L-1, A1 → re-read): DSoD-1's Approve rule, compared in lib/purchasing/wired.ts.
  // Purchase orders PO-9 (po-9-red.md L-1, W24 → already restored): the line restore's not-archived rule, compared in lib/purchasing/wired.ts.
  // Purchase orders PO-4b (po-4b-red.md L-4): the line update's archived-line rule, compared in lib/purchasing/wired.ts.
  // Purchase orders GR-2 (plan §2.6 R1 → lines re-read, X-15; final RED M-1, R3 → the client's sentence): the over-receipt
  // and the on-hand-fits rules, compared in lib/purchasing/wired.ts.
  // Purchase orders, Delete after a lost answer (FE-R58): the archived rule, compared in lib/purchasing/wired.ts.
  // Purchase orders, Restore after a lost answer (FE-R58): the not-archived rule, compared in lib/purchasing/wired.ts.
  // Customers C-2a (customers-c2a-ux-copy.md D-6): the Save's archived rule, compared in lib/customers/wired.ts
  // (`CUSTOMER_SAVE_REFUSAL`, CustomerWriter's result).
  // Customers C-4a (customers-plan-c4c5.md Revision 0 F-1): Add contact's archived rule, `CONTACT_ADD_REFUSAL`
  // (CustomerContactWriter::ARCHIVED_ON_CREATE's result), compared in contactCreate only.
  // Customers C-4a: Edit contact's archived rule, `CONTACT_SAVE_REFUSAL` (CustomerContactWriter::ARCHIVED_ON_UPDATE's
  // result), compared in contactSave only. One constant per writer result (R1c-2 item 7): no shared rule→copy table.
  // Customers C-4b: Remove contact's archived rule, `CONTACT_REMOVE_REFUSAL` (CustomerContactWriter::ARCHIVED_ON_DELETE's
  // result), compared in contactDelete only.
  // Customers C-5a (customers-plan-c4c5.md Revision 0 J-6): Add address's archived rule, `ADDRESS_ADD_REFUSAL`
  // (CustomerAddressWriter::ARCHIVED_ON_CREATE's result), compared in addressCreate only.
  // Customers C-5a: Edit address's archived rule, `ADDRESS_SAVE_REFUSAL` (CustomerAddressWriter::ARCHIVED_ON_UPDATE's
  // result), compared in addressSave only.
  // Customers C-5b: Remove address's archived rule, `ADDRESS_REMOVE_REFUSAL` (CustomerAddressWriter::ARCHIVED_ON_DELETE's
  // result), compared in addressDelete only.
  // Customers C-2b (BK-47, b4-architecture.md Revision 13 R13-1; r13-red L-4: one entry per constant that holds the rule):
  // the shared-name rule in `CUSTOMER_SAVE_REFUSAL.sharedName` and `CUSTOMER_RESTORE_REFUSAL.sharedName`, compared in
  // customerSave / customerRestore only, and only on a first send (a confirmed resend takes the ordinary path).
  // Customers C-3: the same rule in `CUSTOMER_CREATE_REFUSAL.sharedName`, compared in customerCreate only, first send only.
  'src/lib/api/customers.ts': ['customer.is_archived', 'customer.name_is_shared', 'customer.name_is_shared', 'customer.name_is_shared', 'customer.is_archived', 'customer.is_archived', 'customer.is_archived', 'customer.is_archived', 'customer.is_archived', 'customer.is_archived'],
  // Suppliers: the same rule of theirs, one constant per operation (`SUPPLIER_CREATE_REFUSAL`, `SUPPLIER_SAVE_REFUSAL`,
  // `SUPPLIER_RESTORE_REFUSAL`), compared in lib/suppliers/wired.ts only, first send only.
  'src/lib/api/suppliers.ts': ['supplier.name_is_shared', 'supplier.name_is_shared', 'supplier.name_is_shared'],
  'src/lib/api/purchasing.ts': ['purchase_order.is_editable_only_while_draft', 'purchase_order_line.supplier_lists_the_item', 'purchase_order.status_transition_is_legal', 'purchase_order.changed_since_read', 'purchase_order.is_awaiting_delivery', 'purchase_order.approver_is_not_the_creator', 'purchase_order_line.is_not_archived', 'purchase_order_line.is_archived', 'purchase_order_line.is_not_over_received', 'stock_level.on_hand_fits', 'purchase_order.is_archived', 'purchase_order.is_not_archived'],
  // Sales S-1b (s1b-ux-copy.md Revision 1 — FINAL §R1-6): Ship's refusal rules, `FULFILMENT_REFUSAL`, compared in
  // lib/sales/wired.ts `fulfilmentCreate` only. F1, F2, F3 re-read and are said in the client's words; F5, F7a, F7b render
  // as served.
  // Sales S-3 (s3-s2c-ux-copy.md Revision 1 — FINAL F-3): Create sales order's two shown rules, `SALES_ORDER_CREATE_REFUSAL`,
  // compared in lib/sales/wired.ts `salesOrderCreate` only (with P1); their served sentences are shown, every other refusal
  // is the generic sentence.
  // Sales S-4a (s4a-ux-copy.md F-E): the Save's two stale rules, `SALES_ORDER_REFUSAL`, compared in lib/sales/wired.ts
  // `salesOrderSave` only (with P1). sales_order.is_archived appears twice: SALES_ORDER_REFUSAL.archived repeats FULFILMENT_REFUSAL.orderArchived's code (the list is compared in source order).
  // Sales S-4b1 (s4b-fe-lead-confirms.md F-2 item 17, G-14): the line writes' two rules, `SALES_ORDER_LINE_REFUSAL`, compared in
  // lib/sales/wired.ts `salesOrderLineSave` (lineArchived) and `salesOrderLineCreate` (numberRace, served with P1) only.
  // Sales S-4b2 (F-3 item 7, G-14): Restore line's four rules, in source order.
  // Sales S-5b (s5-fe-lead-design.md A-11): the status guard's rule, `SALES_ORDER_TRANSITION_REFUSAL.illegalTransition`,
  // compared in lib/sales/wired.ts `salesOrderCancel` only (with SALES_ORDER_REFUSAL.archived and P1).
  // Sales S-5a (A-11, T-29a): Confirm's two preconditions, `SALES_ORDER_TRANSITION_REFUSAL.noLiveLine` and `.customerArchived`,
  // in source order; compared in lib/sales/wired.ts `salesOrderConfirm` only (with the status guard, the archived rule and P1); S-6a: also by the order page's Restore wrapper.
  // Sales S-6a (s6-fe-lead-design.md R1-3, T-A20): Restore order's six rules, `SALES_ORDER_RESTORE_REFUSAL`, in source order;
  // `notArchived` compared in lib/sales/wired.ts `salesOrderRestore`; `itemArchived` (BK-62) there and in `salesOrderLineRestore`; the other four, with `SALES_ORDER_TRANSITION_REFUSAL.customerArchived`, by the order page (by code, never text).
  // Invoices F-2c (D-8 as replaced by Revision 1 R-3): Record and Reverse payment's six rules, `INVOICE_PAYMENT_REFUSAL`, in source order.
  // Invoices F-2b (f2-fe-lead-design.md D-6, Revision 1 H-3): Issue invoice's seven 409 rules, `INVOICE_ISSUE_REFUSAL`, in source
  // order; compared in lib/sales/wired.ts `invoiceIssue` only (with P1), by code, never by the served text.
  // Invoices F-2d (D-8 as replaced by Revision 1 R-3): Void invoice's three 409 rules, `INVOICE_VOID_REFUSAL` (the status guard,
  // V2-R-17, B′), in source order; compared in lib/sales/wired.ts `invoiceVoid` only (with P1), by code, never by the served text.
  // Deciding whether returned goods are units already credited: twelve 409 rules, `ADJUSTMENT_DECISION_REFUSAL`, in source order;
  // compared in lib/sales/wired.ts only (with P1), by code, never by the served text.
  // Credit without a return: twelve 409 rules, `ADJUSTMENT_CREDIT_REFUSAL`, in source order; compared in lib/sales/wired.ts only
  // (with P1), by code, never by the served text.
  'src/lib/api/sales.ts': ['sales_order_line.is_not_over_fulfilled', 'stock_level.on_hand_covers_the_depletion', 'warehouse.is_live', 'sales_order.is_archived', 'fulfilment.fulfilment_number_is_unique_per_workspace', 'fulfilment.number_series_is_exhausted', 'sales_order.order_number_is_unique_per_workspace', 'sales_order.number_series_is_exhausted', 'sales_order.is_editable_only_while_draft', 'sales_order.is_archived', 'sales_order_line.is_archived', 'sales_order_line.line_number_is_unique_per_order', 'sales_order_line.is_not_archived', 'sales_order_line.line_number_is_taken_by_a_live_line', 'sales_order_line.retry_key_is_held_by_a_live_line', 'sales_order.total_would_exceed_the_limit_on_restore', 'sales_order.status_transition_is_legal', 'sales_order.has_a_live_line', 'sales_order.customer_is_live', 'sales_order.changed_since_read', 'sales_order.is_not_archived', 'sales_order.warehouse_is_live', 'sales_order.retry_key_is_held_by_a_live_order', 'sales_order.line_retry_key_is_held_by_another_order', 'sales_order.line_number_is_taken_on_this_order', 'sales_order.item_is_live', 'invoice.fulfilment_is_not_already_invoiced', 'invoice.payment_terms_are_usable', 'invoice.fulfilment_has_something_to_bill', 'invoice.total_is_not_negative', 'invoice.total_fits', 'invoice.number_series_is_exhausted', 'invoice.invoice_number_is_unique_per_workspace', 'invoice.status_transition_is_legal', 'invoice.has_an_amount_due', 'invoice.has_no_uncredited_return', 'invoice.error_return_cannot_be_acknowledged', 'invoice.paid_after_issue', 'invoice.reverser_is_not_the_recorder', 'invoice.changed_since_read', 'invoice.status_transition_is_legal', 'invoice.is_not_credited', 'invoice.is_not_payment_reversed', 'invoice.is_not_paid', 'invoice.is_not_void', 'credit_note.return_is_against_this_invoice', 'credit_note.quantity_within_returned', 'credit_note.quantity_within_billed', 'credit_note.line_is_creditable', 'credit_note.amount_is_positive', 'credit_note.adjustment_decision_owed', 'credit_note.number_series_is_exhausted', 'credit_note.credit_note_number_is_unique_per_workspace', 'invoice.is_not_paid', 'invoice.is_not_void', 'invoice.is_not_payment_reversed', 'credit_note.quantity_within_billed', 'credit_note.line_is_creditable', 'credit_note.amount_is_positive', 'credit_note.adjustment_within_pending_returns', 'credit_note.has_no_pending_return', 'credit_note.error_return_cannot_be_acknowledged', 'adjustment_decision.distinct_needs_the_owner', 'credit_note.number_series_is_exhausted', 'credit_note.credit_note_number_is_unique_per_workspace', 'adjustment_decision.within_returned', 'adjustment_decision.within_adjusted', 'adjustment_decision.distinct_needs_the_owner', 'adjustment_decision.distinct_is_impossible', 'adjustment_decision.already_decided', 'adjustment_decision.nothing_to_decide', 'adjustment_decision.return_is_against_this_invoice', 'invoice.is_not_void', 'adjustment_decision.reversal_needs_the_owner', 'adjustment_decision.already_reversed', 'adjustment_decision.reverses_a_decision', 'adjustment_decision.reversal_unmasks_a_credited_return', 'sales_return.quantity_within_shipped', 'sales_return.recorded_in_error_before_invoice', 'sales_return.error_returns_to_its_bin', 'sales_return.origin_bin_is_live', 'warehouse.is_live', 'stock_level.on_hand_fits', 'sales_return.number_series_is_exhausted', 'sales_return.sales_return_number_is_unique_per_workspace', 'stock_level.returned_quantity_fits'],
};

/** The code-shaped literals a home's top-level declarations hold (the ones `literalViolations` exempts there). */
function exemptedLiterals(sf: SourceFile): string[] {
  const out: string[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && CODE_SHAPE.test(node.text) && inTopLevelDeclaration(node) && !inTypePosition(node)) out.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(parse(sf));
  return out;
}

/** Every string literal / template text in the scanned files that looks like a served code or a built-in role name. */
function literalViolations(files: readonly SourceFile[], roleNames: readonly string[]): Violation[] {
  const out: Violation[] = [];
  for (const sf of files) {
    const inApi = under(sf.file, 'src/lib/api');
    const isRefusalHome = Object.hasOwn(REFUSAL_HOMES, sf.file);
    const visit = (node: ts.Node) => {
      let text: string | null = null;
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) text = node.text;
      else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) text = node.text;
      const isSpecifier = node.parent && (ts.isImportDeclaration(node.parent) || ts.isExportDeclaration(node.parent) || ts.isExternalModuleReference(node.parent));
      if (text !== null && !isSpecifier) {
        const exempt = (inApi && inTypePosition(node)) || (isRefusalHome && inTopLevelDeclaration(node));
        const hit = CODE_SHAPE.test(text) || roleNames.includes(text);
        if (hit && !exempt) out.push({ file: sf.file, detail: `literal '${text}'` });
      }
      ts.forEachChild(node, visit);
    };
    visit(parse(sf));
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------

/**
 * Files each guard reads today. Update deliberately when a step adds files; an unexpected count means a guard is
 * reading more or less than its author thought. B-4 dirs that do not exist yet are 0 here, not missing.
 */
const EXPECTED_COUNTS: Record<string, number> = {
  // Step 2 added: copy/{people,headings}.ts; lib/api/users.ts, lib/people/{results,unwired}.ts; components/people/
  // {PersonLifecycleActions,DeletePersonDialog,RestorePersonDialog,ArchivedPersonBanner}.tsx; preview/fixtures/people.ts.
  // Step 3 added: copy/bulk.ts; lib/bulk/{results,selection,unwired}.ts (unwired gave way to wired with bulk delete on the lists); components/bulk/{useBulkSelection.ts,
  // BulkHeaderCheckbox,BulkRowCheckbox,BulkBar,BulkArchiveDialog,BulkResultMessage}.tsx; preview/fixtures/bulk.ts.
  // Step 4 added: copy/{permissionLabels,sod}.ts; lib/api/{permissions,roles}.ts, lib/permissions/{checklist,results,
  // unwired}.ts; components/permissions/{PermissionChecklist,PermissionGroup}.tsx; preview/fixtures/permissions.ts.
  // Step 5 added: copy/roles.ts; lib/api/{envelope,proposals}.ts, lib/roles/{availability,conflictLines,effectivePreview,
  // intents,margin,results,save,statusLine,unwired}.ts; components/roles/{RolePicker,RoleOption,EffectivePermissions,
  // RoleProposals}.tsx; preview/fixtures/roles.ts.
  // Revision 7 step 4.1 added: copy/warehouses.ts.
  // Items I-1 (Revision 8 R8-2) added: copy/items.ts.
  // Suppliers S-1 (Revision 8 R8-2) added: copy/suppliers.ts.
  // Customers C-1 (Revision 8 R8-2) added: copy/customers.ts.
  // Purchase orders PO-1 (Revision 8 R8-2; Revision 10 R10-2) added: copy/purchasing.ts.
  // delete-swap-arch-red.md H-1 added: copy/units.ts (the unit vocabulary, moved out of copy/items.ts).
  // Stock ST-1 (Revision 11 R11-1) added: copy/stock.ts.
  // Sales S-1a (Revision 14 R14-1) added: copy/sales.ts.
  // Credit family F-3b (Revision 17 R17-7) added: copy/kinds.ts.
  // Overview O-1 added: copy/overview.ts.
  // Workspace settings added: copy/settings.ts.
  // Audit log added: copy/audit.ts.
  // CSV export added: copy/exports.ts.
  // Ask added: copy/ask.ts.
  'src/copy': 22,
  // c10 commit B removed: lib/auth/unwired.ts (change password is wired).
  // Revision 7 step 3 (A-19 item 4) added: lib/forms/fieldErrors.ts.
  // Revision 7 step 4.1 added: lib/api/warehouses.ts, lib/warehouses/{load,results,wired}.ts.
  // Revision 7 step 4.6 added: lib/api/problems.ts (PLATFORM_REFUSAL, its first consumer is Delete; A-18 S-1).
  // Items I-1 (Revision 8 R8-2) added: lib/api/items.ts, lib/format/quantity.ts, lib/items/{load,results,wired}.ts.
  // Suppliers S-1 added: lib/api/suppliers.ts, lib/suppliers/{load,results,wired}.ts (R8-2) and
  // lib/forms/wholeNumberOrText.ts (Revision 9 R9-2).
  // Suppliers S-3 added: lib/format/money.ts (renderMoney, Revision 9 R9-2).
  // Purchase orders PO-1 added: lib/api/purchasing.ts, lib/purchasing/load.ts (R8-2; no results or wired before PO-2's
  // first action). PO-2 added: lib/purchasing/results.ts, lib/purchasing/wired.ts (Restore purchase order). PO-3 added
  // nothing here (Create purchase order joins the three files).
  // Purchase orders GR-2 H-1 added: lib/bff/heldKey.ts (the held Idempotency-Key of a stock- or money-moving create).
  // Stock ST-1 (Revision 11 R11-1) added: lib/api/stock.ts, lib/stock/{load,source}.ts (no results or wired until ST-3a-1: nothing was written).
  // Stock ST-2 (stock-st2-plan.md §4) added: lib/stock/{levels,visibility,marker}.ts (G-47's row loader and two helpers).
  // Customers C-1 added: lib/api/customers.ts, lib/customers/load.ts (no results or wired: C-1 writes nothing).
  // Customers C-2a added: lib/customers/{results,wired}.ts (the editor's Save).
  // Customers UX-1 added: lib/customers/addressKinds.ts (the Kind select's order, `orderKinds`).
  // Sales S-1a (Revision 14 R14-1) added: lib/api/sales.ts, lib/sales/{load,results,arrival}.ts (no wired: S-1a writes nothing).
  // Sales S-1b (R14-6) added: lib/sales/wired.ts (Ship, `fulfilmentCreate`).
  // Sales S-2 (L-1) added: lib/sales/orders.ts (the order list, the order and its lines: the money-carrying reads, apart).
  // Sales S-3 added no lib file (orders.ts and wired.ts grew).
  // Shipments F-1a (f1-fe-lead-design.md D-8) added: lib/sales/shipments.ts (the register's and shipment page's reads).
  // Invoices F-2a (f2-fe-lead-design.md FA-6) added: lib/sales/invoices.ts (the invoice gate sets, reads and status key).
  // Credit family F-3a added: lib/sales/returns.ts (the return gate sets, reads, credit and reason keys; money-free, R17-3).
  // Credit family F-3c added: lib/sales/creditNotes.ts (the credit-note gate sets, reads and reason key; money-free, R17-2).
  // Stock ST-3a-1 added: lib/stock/{results,wired}.ts (Record count, the family's first write; no screen yet).
  // Stock ST-3c-1 added: lib/bff/tabStore.ts and lib/stock/pendingMoves.ts (Move's per-tab pending moves; no screen yet).
  // Add person commit B added: lib/bff/server/publicOrigin.ts (the public origin and the sign-in address).
  // Overview O-1 added: lib/api/overview.ts and lib/overview/load.ts.
  // Workspace settings, the top bar's name, added: lib/api/settings.ts and lib/settings/load.ts.
  // Workspace settings, the page, added: lib/settings/{results,wired}.ts.
  // Audit log added: lib/api/audit.ts and lib/audit/{load,subject}.ts. Its filters added: lib/audit/filter.ts.
  // New role added: lib/permissions/roleName.ts.
  // Role proposals added: lib/roles/owner.ts.
  // CSV export added: lib/exports/{request,save}.ts and lib/api/exports.ts.
  // Ask's calls added: lib/ask/wired.ts.
  // The Ask panel added: lib/api/ask.ts and lib/ask/{results,links}.ts.
  'src/lib': 126,
  // b3b-followup C-2 added: components/shell/PageError.tsx. C-9 added: components/shell/RootNotFound.tsx.
  // Restore role added: components/permissions/RoleRestoreActions.tsx.
  // Revision 7 step 3 (A-19 item 1) added: components/ui/TextField.tsx.
  // Revision 7 step 4.1 added: components/warehouses/WarehouseForm.tsx.
  // Revision 7 step 4.2 added: components/warehouses/WarehouseRestoreActions.tsx.
  // Revision 7 step 4.3 added: components/warehouses/WarehouseCreateForm.tsx.
  // Revision 7 step 4.4 added: components/warehouses/LocationForm.tsx.
  // Revision 7 step 4.5 added: components/warehouses/AddLocationForm.tsx (the Add location dialog) and KindField.tsx
  // (the Kind select both location dialogs use).
  // Revision 7 step 4.6 added: components/warehouses/DeleteDialog.tsx (Delete warehouse and Delete location, B-7).
  // Revision 8 R8-3 (items I-0a) MOVED, count unchanged: components/warehouses/{DeleteDialog,WarehouseRestoreActions}.tsx
  // → components/records/{DeleteDialog,RestoreActions}.tsx.
  // Items I-1 added: components/items/ItemForm.tsx.
  // Items I-2 (Revision 8 R8-5) added: components/ui/SelectField.tsx (KindField.tsx stays, a thin caller) and
  // components/items/ItemCreateForm.tsx.
  // Suppliers S-1 added: components/suppliers/SupplierForm.tsx. Suppliers S-2 added: components/suppliers/SupplierCreateForm.tsx.
  // Suppliers S-4 added: components/suppliers/EntryForm.tsx (the catalogue entry's Edit dialog, suppliers-plan.md §3).
  // Suppliers S-5 added: components/suppliers/AddEntryForm.tsx (Add to catalogue's dialog, suppliers-plan.md §R1-3).
  // Purchase orders PO-3 added: components/purchasing/NewOrderForm.tsx (the create page's form, plan §3).
  // Purchase orders PO-4a added: components/purchasing/OrderHeaderForm.tsx (the draft header's editor, plan §3).
  // Purchase orders PO-5 added: components/purchasing/AddLineRow.tsx (the lines table's new line row, plan §3).
  // Purchase orders PO-7 added: components/purchasing/CancelOrderDialog.tsx (Cancel order's reason dialog, plan §3).
  // Purchase orders PO-8 added: components/purchasing/PlaceOrderDialog.tsx (Approve's confirm dialog, plan §3).
  // Purchase orders PO-4b added: components/purchasing/EditLineRow.tsx (a live line's edit row, R10-6).
  // Changing the day after approval added: components/purchasing/ChangeExpectedDialog.tsx.
  // Purchase orders GR-2 added: components/purchasing/ReceiveForm.tsx (the receive page's form, plan R1-4: the M-6 map lives here).
  // Customers C-2a added: components/customers/CustomerForm.tsx (the customer page's editor).
  // Customers C-4a added: components/customers/AddContactForm.tsx (Add contact's dialog) and ContactForm.tsx (Edit contact's).
  // Customers C-5a added: components/customers/AddAddressForm.tsx (Add address's dialog) and AddressForm.tsx (Edit address's).
  // Customers C-3 added: components/customers/CustomerCreateForm.tsx (New customer's form).
  // Sales S-1b added: components/sales/FulfilForm.tsx (the Ship form).
  // Sales S-3 added: components/sales/NewSalesOrderForm.tsx (New sales order's form).
  // Sales S-4a added: components/sales/OrderHeaderForm.tsx (the draft order's header editor).
  // Sales S-4b1 added: components/sales/AddSalesLineRow.tsx and EditSalesLineRow.tsx (the draft lines' rows, R10-6).
  // Sales S-5b added: components/sales/CancelSalesOrderDialog.tsx (Cancel order's reason dialog).
  // Sales S-5a added: components/sales/ConfirmSalesOrderDialog.tsx (Confirm order's dialog).
  // Shipments F-0 (R15-4) added: components/ui/SpokenQuantity.tsx (the one spoken-quantity markup).
  // Invoices F-2b (FA-6) added: components/sales/IssueInvoiceDialog.tsx (Issue invoice's dialog).
  // Invoices F-2c (FA-6) added: components/sales/RecordPaymentDialog.tsx and ReversePaymentDialog.tsx.
  // Invoices F-2d (FA-6) added: components/sales/VoidInvoiceDialog.tsx (Void invoice's reason dialog).
  // Credit family F-3b added: components/sales/RecordReturnForm.tsx (the Record return form).
  // Credit family F-3d added: components/sales/IssueCreditNoteDialog.tsx (Issue credit note's confirm).
  // Return decisions added: components/sales/RecordDecisionDialog.tsx and UndoDecisionDialog.tsx.
  // Edit person (rename) added: components/people/PersonNameForm.tsx.
  // Add person commit B added: components/people/NoPasswordNotice.tsx.
  // Add person commit C added: components/people/PersonCreateForm.tsx.
  // Switch a person off and on added: components/people/SwitchPersonDialog.tsx.
  // Wide lists (Revision 24) added: components/ui/TableScroll.tsx (the box every table sits in).
  // New role added: components/permissions/{PermissionBoxes,RoleCreateForm}.tsx.
  // Roles: components/permissions/RoleDetailsForm.tsx added.
  // CSV export added: components/exports/ExportButton.tsx (its CSS module is not counted).
  // Credit without a return added: components/sales/{CreditWithoutReturnForm,CreditWithoutReturnDialog}.tsx.
  // Bulk delete on the lists added: components/ui/focusWasLost.ts.
  // Ask added: components/ask/{Ask,AskPanel,AskAnswer}.tsx (Ask.module.css is not counted).
  // The item's preferred supplier added: components/items/PreferredSupplierField.tsx.
  // The token and component sheet: five files in components/preview.
  'src/components': 123,
  'src/components/ask': 3,
  'src/components/exports': 1,
  'src/lib/exports': 2,
  // Ask: wired.ts (its two calls), results.ts (what the server said, checked) and links.ts (where Ask leads).
  'src/lib/ask': 3,
  // Revision 7 step 4.6 added: lib/api/problems.ts. Items I-1 added: lib/api/items.ts. Suppliers S-1 added: lib/api/suppliers.ts.
  // Purchase orders PO-1 added: lib/api/purchasing.ts. Stock ST-1 added: lib/api/stock.ts. Customers C-1: lib/api/customers.ts.
  // Sales S-1a added: lib/api/sales.ts. Overview O-1 added: lib/api/overview.ts.
  // Workspace settings added: lib/api/settings.ts. Audit log added: lib/api/audit.ts.
  // CSV export added: lib/api/exports.ts. Ask added: lib/api/ask.ts.
  // Shared supplier names added: lib/api/sharedName.ts (the switch, moved out of customers.ts).
  'src/lib/api': 19,
  // Role proposals added: lib/roles/owner.ts.
  // Give a role to several people added: lib/roles/bulkOffer.ts, lib/bulk/roles.ts, components/bulk/{BulkRoleBar,BulkRoleDialog}.tsx.
  'src/lib/roles': 13,
  // New role added: lib/permissions/roleName.ts.
  'src/lib/permissions': 6,
  'src/lib/bulk': 4,
  'src/lib/people': 4,
  // Revision 7 step 3 (A-19 item 4): the forms helpers. Revision 9 R9-2 (suppliers S-1) added: wholeNumberOrText.ts.
  'src/lib/forms': 2,
  // Revision 7 step 4.1 added: the warehouse loaders, results and Save.
  'src/lib/warehouses': 3,
  // Items I-1 (Revision 8 R8-2, R8-3) added: the item loaders, results, Save and Restore; the item page's editor.
  'src/lib/items': 3,
  // Items I-2 added: ItemCreateForm.tsx (the create page's form).
  // The preferred supplier added: PreferredSupplierField.tsx.
  'src/components/items': 3,
  // Suppliers S-1 (Revision 8 R8-2) added: the supplier loaders, results, Save and Restore; the supplier page's editor.
  'src/lib/suppliers': 3,
  // Customers C-1 (Revision 8 R8-2) added: the customer loaders. Customers C-2a added: results.ts and wired.ts (Save).
  // Customers UX-1 added: addressKinds.ts (`orderKinds`).
  'src/lib/customers': 4,
  // Customers C-2a added: CustomerForm.tsx (the customer page's editor; Customers.module.css is not counted).
  // Customers C-4a added: AddContactForm.tsx and ContactForm.tsx (Add and Edit contact's dialogs, customers-plan-c4c5.md
  // Revision 0 F-7: create and edit split, the AddEntryForm / EntryForm precedent).
  // Customers C-5a added: components/customers/{AddAddressForm,AddressForm}.tsx (Add and Edit address's dialogs, the same split).
  // SharedNameDialog.tsx is in components/records/, because suppliers ask too.
  'src/components/customers': 6,
  // Purchase orders PO-1 (Revision 8 R8-2; Revision 10 R10-2) added: the purchasing loaders. PO-2 added: results and
  // wired (Restore purchase order, the family's first action).
  // An order from the reorder list added: gates.ts (the operations a new order needs).
  'src/lib/purchasing': 4,
  // Stock ST-1 (Revision 11 R11-1) added: the movement loaders (with the two narrow cross-family reads) and the source table.
  // Stock ST-2 added: levels.ts (the one lib row file), visibility.ts (the gate helper), marker.ts (the pure row marker).
  // Stock ST-3a-1 added: results.ts (the count's closed answer) and wired.ts (Record count, one held key per item and location).
  // Stock ST-3c-1 added: pendingMoves.ts (Move's pending moves and the last outcome, per tab).
  'src/lib/stock': 8,
  // Sales S-1a (Revision 14 R14-1) added: the sales loaders (the queue, the pick list, the warehouse links, the bounded unit
  // join), results.ts (the gate sets, the zero helper, the sent search) and arrival.ts (R14-3's built-page table).
  // Sales S-1b added: wired.ts (Ship under its held key, and the GetPickList re-read).
  // Sales S-2 (L-1) added: orders.ts (ListSalesOrders, GetSalesOrder, ListSalesOrderLines; outside load.ts, R14-4).
  // Sales S-3 added no file: the create page's three choice loaders are in orders.ts, Create sales order in wired.ts.
  // Sales S-4a added no file: the save is in wired.ts, the lines-with-units read in orders.ts.
  // Shipments F-1a added: shipments.ts (ListFulfilments, GetFulfilment and the row map; a shipment surface, R15-3).
  // Invoices F-2a added: invoices.ts (ListInvoices, GetInvoice, ListInvoiceLines, the gate sets and the status key; money-free, R16-3).
  // Credit family F-3a added: returns.ts (ListSalesReturns, GetSalesReturn, the shipment section's cut; money-free, R17-3).
  // Credit family F-3c added: creditNotes.ts (ListCreditNotes, GetCreditNote, the gate sets, the reason key; money-free, R17-2).
  'src/lib/sales': 9,
  // Overview O-1: load.ts. An order from the reorder list added: orderable.ts.
  'src/lib/overview': 2,
  // Workspace settings: load.ts, then results.ts and wired.ts (the page).
  'src/lib/settings': 3,
  // Audit log: load.ts and subject.ts, then filter.ts.
  'src/lib/audit': 3,
  // Sales S-1b (R14-6) added: FulfilForm.tsx (the Ship form; Sales.module.css is not counted).
  // Sales S-3 added: NewSalesOrderForm.tsx (New sales order's form).
  // Sales S-4a added: OrderHeaderForm.tsx (the draft order's header editor).
  // Sales S-4b1 added: AddSalesLineRow.tsx (the new line row) and EditSalesLineRow.tsx (a live line's edit row).
  // Sales S-5b added: CancelSalesOrderDialog.tsx (Cancel order's reason dialog).
  // Sales S-5a added: ConfirmSalesOrderDialog.tsx (Confirm order's dialog).
  // Invoices F-2b added: IssueInvoiceDialog.tsx (Issue invoice's dialog).
  // Invoices F-2c (R-13) added: RecordPaymentDialog.tsx and ReversePaymentDialog.tsx (Record / Reverse payment's dialogs).
  // Invoices F-2d added: VoidInvoiceDialog.tsx (Void invoice's reason dialog).
  // Credit family F-3b added: RecordReturnForm.tsx (the Record return form).
  // Credit family F-3d added: IssueCreditNoteDialog.tsx (Issue credit note's confirm).
  // Return decisions added: RecordDecisionDialog.tsx and UndoDecisionDialog.tsx.
  // Credit without a return added: CreditWithoutReturnForm.tsx (its page's form) and CreditWithoutReturnDialog.tsx (its confirm).
  'src/components/sales': 17,
  // Suppliers S-2 added: SupplierCreateForm.tsx (the create page's form). Suppliers S-4 added: EntryForm.tsx (Edit entry).
  // Suppliers S-5 added: AddEntryForm.tsx (Add to catalogue).
  'src/components/suppliers': 4,
  // Purchase orders PO-3 added: NewOrderForm.tsx (the create page's form, with the supplier choice dialog).
  // Purchase orders PO-4a added: OrderHeaderForm.tsx (the draft header's editor).
  // Purchase orders PO-5 added: AddLineRow.tsx (the lines table's new line row).
  // Purchase orders PO-7 added: CancelOrderDialog.tsx (Cancel order's reason dialog).
  // Purchase orders PO-8 added: PlaceOrderDialog.tsx (Approve's confirm dialog).
  // Purchase orders PO-4b added: EditLineRow.tsx (a live line's edit row, R10-6).
  // Changing the day after approval added: ChangeExpectedDialog.tsx.
  // Purchase orders GR-2 added: ReceiveForm.tsx (the receive page's form and its confirm dialog).
  // An order from the reorder list added: ReorderLines.tsx.
  'src/components/purchasing': 10, // + ExpectedDate.tsx
  'src/components/roles': 4,
  // Restore role added: components/permissions/RoleRestoreActions.tsx.
  // New role added: components/permissions/{PermissionBoxes,RoleCreateForm}.tsx.
  // Roles: RoleDetailsForm.tsx (a role's name and description) added.
  'src/components/permissions': 6,
  'src/components/bulk': 8,
  // Edit person (rename) added: components/people/PersonNameForm.tsx.
  // Add person commit B added: components/people/NoPasswordNotice.tsx.
  // Add person commit C added: components/people/PersonCreateForm.tsx.
  // Switch a person off and on added: components/people/SwitchPersonDialog.tsx.
  'src/components/people': 8,
  // Revision 7 step 4.1 added: WarehouseForm.tsx. Step 4.2 added: WarehouseRestoreActions.tsx. Step 4.3 added:
  // WarehouseCreateForm.tsx. Step 4.4 added: LocationForm.tsx (the code-only Edit location dialog). Step 4.5 added:
  // AddLocationForm.tsx and KindField.tsx. Revision 8 R8-3 (items I-0a) moved out: DeleteDialog.tsx and
  // WarehouseRestoreActions.tsx (now components/records/).
  'src/components/warehouses': 5,
  // Revision 8 R8-3 (items I-0a) added: DeleteDialog.tsx, RestoreActions.tsx (moved from components/warehouses/).
  // Shared supplier names added: SharedNameDialog.tsx (moved from components/customers/).
  'src/components/records': 3,
  // items I-0a RED M-3: per-folder counts for the folders enrolled in the scans above (contents unchanged).
  'src/components/auth': 5,
  'src/components/shell': 11,
  'src/components/states': 1,
  'src/components/theme': 2,
  // The token and component sheet added: TokenSheet, FieldsPreview, BannersPreview, TablePreview and fixtures/stock.ts.
  'src/components/preview': 10,
  'src/lib/auth': 2,
  // Items I-1 (Revision 8 R8-2) added: lib/format/quantity.ts (renderQuantity, the one screen-side QR-2).
  // Suppliers S-3 added: lib/format/money.ts (renderMoney, the QR-6 interim's one home; Revision 9 R9-2).
  'src/lib/format': 5,
  // Revision 7 step 3 (A-19 item 1) added: TextField.tsx. Items I-2 (Revision 8 R8-5) added: SelectField.tsx.
  // Shipments F-0 (R15-4) added: SpokenQuantity.tsx. Wide lists (Revision 24) added: TableScroll.tsx.
  // Bulk delete on the lists added: focusWasLost.ts.
  'src/components/ui': 16,
  [FIXTURE_DIR]: 5,
  // B-3b C1 added: src/generated/api-surface.{server,client}.ts; lib/bff/surface.ts, lib/bff/server/surface.ts.
  'src/generated': 2,
  // B-3b C2 added: lib/bff/{loopback,transport,authCalls}.ts, lib/bff/server/{session,origin,apiClient,handlers}.ts,
  // lib/routes.ts; app/bff/session/{route,sign-out/route}.ts, app/(auth)/login/{page,LoginRoute}.tsx, app/(app)/page.tsx
  // (replacing app/page.tsx); components/shell/{StartPage,DocumentArrival}.tsx.
  // B-3b C3 added: lib/bff/{paths,problem,deadline,apiCall}.ts, lib/bff/server/apiProxy.ts; app/bff/api/[...path]/route.ts,
  // app/(app)/{layout,BffProvider,AppShell}.tsx, app/(app)/currentViewer.ts.
  // B-3b C8 added: lib/auth/wired.ts; app/bff/password-resets/{route,redemption/route}.ts.
  // B-3b C5 added: lib/bff/reads.ts, lib/bff/server/reads.ts, lib/people/{load,wired}.ts; app/(app)/useCommittedState.ts,
  // app/(app)/admin/users/{page,UsersList,PeopleStates}.tsx, app/(app)/admin/users/[id]/{page,PersonPage,not-found}.tsx.
  // B-3b C6 added: lib/roles/{load,wired}.ts.
  // B-3b C7 added: lib/permissions/{load,wired}.ts; app/(app)/ArchivableList.tsx (the list both pages share; moved from admin/ by Revision 7 A-16, count unchanged),
  // app/(app)/admin/roles/{page,RolesList,RoleStates}.tsx, app/(app)/admin/roles/[id]/{page,RolePage,not-found}.tsx.
  // Purchase orders GR-2 H-1 added: lib/bff/heldKey.ts (gr-2-h1-spar.md converged text; its guard is at the end of this file).
  // Stock ST-3c-1 added: lib/bff/tabStore.ts (the per-tab store under pending stock moves; stock-st3c-design.md R1 §2.2).
  // Add person commit B added: lib/bff/server/publicOrigin.ts. walk() is recursive, so it moves both keys (final RED L-3):
  // 'src/lib/bff' 18 → 19 (11 own + 8 under server/) and 'src/lib/bff/server' 7 → 8.
  'src/lib/bff': 19,
  'src/lib/bff/server': 8,
  // b3b-followup C-2 added: app/error.tsx, app/(app)/error.tsx, app/not-found.tsx.
  // c10 commit B added: app/bff/me/password/route.ts; moved (count unchanged) app/account/password/{page,
  // ChangePasswordRoute}.tsx → app/(app)/account/password/ (Revision 6 A-13).
  // Session-expiry return path added: app/(app)/SessionEndedReturn.tsx.
  // Revision 7 step 2 (A-17 item 1) added: app/(app)/useArchivedAddress.ts (the list's only address writer).
  // Revision 7 step 4.1 added: app/(app)/warehouses/{page,WarehousesList,WarehouseStates}.tsx, app/(app)/warehouses/[id]/{page,WarehousePage,
  // not-found}.tsx.
  // Revision 7 step 4.3 added: app/(app)/arrivalMessage.ts, app/(app)/warehouses/new/{page,NewWarehousePage}.tsx.
  // Revision 7 step 4.4 added: app/(app)/warehouses/[id]/LocationsSection.tsx (a section of the page, no route).
  // Items I-1 added: app/(app)/items/{page,ItemsList,ItemStates}.tsx, app/(app)/items/[id]/{page,ItemPage,not-found}.tsx.
  // Items I-2 added: app/(app)/items/new/{page,NewItemPage}.tsx.
  // Suppliers S-1 added: app/(app)/suppliers/{page,SuppliersList,SupplierStates}.tsx,
  // app/(app)/suppliers/[id]/{page,SupplierPage,not-found}.tsx.
  // Suppliers S-2 added: app/(app)/suppliers/new/{page,NewSupplierPage}.tsx.
  // Suppliers S-3 added: app/(app)/suppliers/[id]/CatalogueSection.tsx (a section of the page, no route; ARCH (a)).
  // Purchase orders PO-1 added: app/(app)/useSegmentAddress.ts (Revision 10 R10-1, a segmented list's address writer),
  // app/(app)/purchase-orders/{page,PurchaseOrdersList,PurchaseOrderStates}.tsx,
  // app/(app)/purchase-orders/[id]/{page,PurchaseOrderPage,LinesSection,not-found}.tsx.
  // Purchase orders PO-3 added: app/(app)/purchase-orders/new/{page,NewPurchaseOrderPage}.tsx.
  // Goods receipts GR-1 (Revision 10 R10-2: the purchasing family's second route folder) added:
  // app/(app)/goods-receipts/{page,GoodsReceiptsList,GoodsReceiptStates}.tsx,
  // app/(app)/goods-receipts/[id]/{page,GoodsReceiptPage,not-found}.tsx, and app/(app)/purchase-orders/[id]/ReceiptsSection.tsx
  // (the order page's Receipts section, no route).
  // Purchase orders GR-2 added: app/(app)/purchase-orders/[id]/receive/{page,ReceivePage}.tsx.
  // Stock ST-1 (Revision 11 R11-1) added: app/(app)/stock-movements/{page,StockMovementsList,StockMovementStates}.tsx,
  // app/(app)/stock-movements/[id]/{page,StockMovementPage,not-found}.tsx (its CSS module is not counted: .ts/.tsx only).
  // Stock ST-2 (stock-st2-plan.md §4) added: app/(app)/stock/{page,StockLevelsView,StockPicker,LocationLinks,StockStates}.tsx
  // (Stock.module.css is not counted).
  // Customers C-1 (customers-plan.md Revision 1 R1-5) added: app/(app)/customers/{page,CustomersList,CustomerStates}.tsx,
  // app/(app)/customers/[id]/{page,CustomerPage,not-found,ContactsSection,AddressesSection}.tsx (Customers.module.css is
  // not counted).
  // Customers C-3 added: app/(app)/customers/new/{page,NewCustomerPage}.tsx.
  // Sales S-1a (Revision 14 R14-1, R14-3) added: app/(app)/arrivalTarget.ts, app/(app)/pick-queue/{page,PickQueueList,
  // PickQueueStates}.tsx and app/(app)/sales-orders/[id]/fulfil/{page,FulfilPage,FulfilStates,not-found}.tsx
  // (PickQueue.module.css is not counted).
  // Sales S-1b added: app/(app)/sales-orders/[id]/fulfil/{PickListParts,ShipPage}.tsx (the shared pick list pieces, and
  // the page for a viewer the server lets ship).
  // Sales S-2 added: app/(app)/sales-orders/{page,SalesOrdersList,SalesOrderStates}.tsx and
  // app/(app)/sales-orders/[id]/{page,SalesOrderPage,LinesSection,not-found}.tsx (SalesOrder.module.css is not counted).
  // Sales S-3 added: app/(app)/sales-orders/new/{page,NewSalesOrderPage}.tsx.
  // Sales S-4a added: app/(app)/sales-orders/CustomerChoiceList.tsx (S-3's customer choice list, moved out of new/ and shared).
  // Sales S-4b1 added: app/(app)/sales-orders/ItemChoiceList.tsx (Add line's item choice list, beside the customer one).
  // Shipments F-1a added: app/(app)/fulfilments/{page,ShipmentsList,ShipmentStates}.tsx and
  // app/(app)/fulfilments/[id]/{page,ShipmentPage,not-found}.tsx, the goods-receipts twin's six (Shipments.module.css is not counted).
  // Shipments F-1b (test 40′) moved this pin: app/(app)/sales-orders/[id]/ShipmentsSection.tsx (the order page's Shipments section).
  // Invoices F-2a added: app/(app)/invoices/{page,InvoicesList,InvoiceStates}.tsx and app/(app)/invoices/[id]/{page,InvoicePage,not-found}.tsx
  // (Invoices.module.css is not counted).
  // Invoices F-2b added: app/(app)/fulfilments/[id]/InvoicesSection.tsx (the shipment page's Invoices section).
  // Credit family F-3a added: app/(app)/sales-returns/{page,SalesReturnsList,ReturnStates}.tsx, app/(app)/sales-returns/[id]/
  // {page,ReturnPage,not-found}.tsx and app/(app)/fulfilments/[id]/ReturnsSection.tsx (Returns.module.css is not counted).
  // Credit family F-3b added: app/(app)/fulfilments/[id]/return/{page,RecordReturnPage,not-found}.tsx (the Record return page).
  // Credit family F-3c added: app/(app)/credit-notes/{page,CreditNotesList,CreditNoteStates}.tsx, app/(app)/credit-notes/[id]/
  // {page,CreditNotePage,not-found}.tsx, app/(app)/invoices/[id]/CreditNotesSection.tsx and
  // app/(app)/sales-returns/[id]/ReturnCreditNotesSection.tsx (CreditNotes.module.css is not counted).
  // Stock ST-3a-2 added: app/(app)/stock/CountDialog.tsx (Count's form on a row of /stock).
  // Add person commit C added: app/(app)/admin/users/new/{page,NewPersonPage}.tsx (the Add person page).
  // Overview O-1 added: app/(app)/overview/{page,OverviewView,OverviewStates}.tsx (Overview.module.css is not counted).
  // Workspace settings, the top bar's name, added: app/(app)/workspaceSettings.ts (the one settings read per request).
  // Workspace settings, the page, added: app/(app)/admin/settings/{page,SettingsPage,SettingsStates,WorkspaceNameForm}.tsx
  // (Settings.module.css is not counted).
  // Audit log added: app/(app)/admin/audit-log/{page,AuditLogList,AuditLogStates}.tsx (AuditLog.module.css is not counted).
  // Its filters added: AuditLogView.tsx (one list per filter, and focus to its heading), since moved to app/(app)/FilteredView.tsx for the
  // registers filtered to one customer or supplier.
  // Overview O-2 added: app/(app)/overview/SuggestionsTable.tsx (the list behind the number).
  // New role added: app/(app)/admin/roles/new/{page,NewRolePage}.tsx.
  // A record's History (Revision 31) added: app/(app)/{HistorySection.tsx, recordHistory.ts, useStateRefresh.ts} (History.module.css is
  // not counted).
  // Role proposals added: app/(app)/admin/users/role-proposals/{page,RoleProposalsList,RoleProposalsStates}.tsx.
  // CSV export added: app/(app)/goods-receipts/receiptColumns.tsx (a receipt row's columns, out of the register's file, so the
  // order page's section doesn't bring the register's Export CSV with it), then app/(app)/fulfilments/shipmentColumns.tsx (the
  // same, for a shipment row).
  // Credit without a return added: app/(app)/invoices/[id]/credit/{page,CreditWithoutReturnPage,not-found}.tsx.
  // An order from the reorder list added: app/(app)/overview/OrderLinks.tsx and app/(app)/purchase-orders/new/ReorderOrderPage.tsx.
  // Ask added: app/(app)/AskHost.tsx (beside every signed-in page; no route).
  // The item's preferred supplier added: app/(app)/items/SupplierChoiceList.tsx.
  // Stock by item only: + stock/StockItemStep.tsx.
  'src/app': 199, // Stock ST-3b: + CountItemChoices.tsx, CountLocationChoices.tsx. Stock ST-3c-2: + MoveDialog.tsx, StockMoveHost.tsx
};

describe('architecture — scanned file counts (no vacuous guard)', () => {
  it('each guard reads exactly the files expected at this step', () => {
    const got = Object.fromEntries(Object.keys(EXPECTED_COUNTS).map((d) => [d, walk(d).length]));
    expect(got).toEqual(EXPECTED_COUNTS);
    expect(walk('src').length).toBeGreaterThan(40);
  });
});

describe('architecture — import direction (RED H-5 item 5, Revision 2 C-2)', () => {
  it('the real tree has no breach', () => {
    expect(importViolations(walk('src'))).toEqual([]);
  });

  it('positive controls: each rule goes red on a planted import', () => {
    const planted: SourceFile[] = [
      { file: 'src/copy/roles.ts', source: "import { formatList } from '@/lib/format/lists';" },
      { file: 'src/copy/bulk.ts', source: "import { REFUSAL } from '@/lib/api/roles';\nimport type { X } from '../lib/api/users';" },
      { file: 'src/lib/api/users.ts', source: "import type { Refused } from '../results';" },
      { file: 'src/lib/roles/save.ts', source: "import { useState } from 'react';" },
      { file: 'src/lib/bulk/selection.ts', source: "export { x } from 'next/navigation';" },
      { file: 'src/lib/people/x.ts', source: "const m = await import('@/components/ui/Chip');" },
      { file: 'src/components/ui/Chip.tsx', source: "import { built } from '../../../test/fixtures/x';" },
      { file: 'src/components/roles/RolePicker.tsx', source: "import { ROLES } from '@/components/preview/fixtures/roles';" },
      { file: 'src/components/preview/ComponentPreview.tsx', source: "import { ROLES } from './fixtures/roles';\nimport styles from './x.module.css';" },
      { file: 'src/lib/roles/margin.ts', source: "import { PICKER } from '@/copy/roles';\nimport { PICKER_BANNERS } from '../../copy/roles';" },
      { file: 'src/components/ui/Banner.tsx', source: "import { x } from '@/../test/fixtures/x';" },
    ];
    const got = importViolations(planted).map((v) => `${v.file} — ${v.detail}`);
    expect(got).toEqual([
      "src/copy/roles.ts — copy/* may import only from lib/api/*: imports '@/lib/format/lists'",
      "src/lib/api/users.ts — lib/api imports nothing: imports '../results'",
      "src/lib/roles/save.ts — lib/** never imports react, next or components: imports 'react'",
      "src/lib/bulk/selection.ts — lib/** never imports react, next or components: imports 'next/navigation'",
      "src/lib/people/x.ts — lib/** never imports react, next or components: imports '@/components/ui/Chip'",
      "src/components/ui/Chip.tsx — src never imports test/**: imports '../../../test/fixtures/x'",
      "src/components/roles/RolePicker.tsx — only components/preview (and tests) import the preview fixtures (RED L-1): imports '@/components/preview/fixtures/roles'",
      "src/lib/roles/margin.ts — lib/** never imports copy/** (Revision 4 A-6): imports '@/copy/roles'",
      "src/lib/roles/margin.ts — lib/** never imports copy/** (Revision 4 A-6): imports '../../copy/roles'",
      "src/components/ui/Banner.tsx — src never imports test/**: imports '@/../test/fixtures/x'",
    ]);
  });

  it('an inline type import is an import too (items I-0a RED M-2)', () => {
    const planted: SourceFile[] = [{ file: 'src/lib/roles/margin.ts', source: "export type R = import('@/copy/roles').RoleCopy;" }];
    expect(importViolations(planted).map((v) => `${v.file} — ${v.detail}`)).toEqual([
      "src/lib/roles/margin.ts — lib/** never imports copy/** (Revision 4 A-6): imports '@/copy/roles'",
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Revision 7 A-17 item 1 (RED M-1): the list core holds its view in state and never touches the address. The one address
// writer is `useArchivedAddress.ts` beside it; a list that keeps no view in the address (a section) simply does not call it.
// Checked on module specifiers (static imports, re-exports, `import()`, `require()`), never by substring.
// ---------------------------------------------------------------------------------------------------------------------

const LIST_CORE = 'src/app/(app)/ArchivableList.tsx';

function listCoreNavigationViolations(files: readonly SourceFile[]): Violation[] {
  const out: Violation[] = [];
  for (const sf of files) {
    if (sf.file !== LIST_CORE) continue;
    for (const spec of specifiersOf(sf)) if (spec === 'next/navigation' || spec.startsWith('next/navigation/')) out.push({ file: sf.file, detail: `imports '${spec}'` });
  }
  return out;
}

describe('architecture — the list core never imports next/navigation (Revision 7 A-17 item 1)', () => {
  it('the real core imports no next/navigation, and the real core is the file the guard reads (not vacuous)', () => {
    const files = walk('src');
    expect(files.filter((f) => f.file === LIST_CORE)).toHaveLength(1);
    expect(files.some((f) => f.file === 'src/app/(app)/useArchivedAddress.ts' && specifiersOf(f).includes('next/navigation'))).toBe(true);
    expect(listCoreNavigationViolations(files)).toEqual([]);
  });

  it('planted: the core importing next/navigation (static or dynamic) goes red; useArchivedAddress.ts importing it does not', () => {
    const planted: SourceFile[] = [
      { file: LIST_CORE, source: "import { useRouter } from 'next/navigation';" },
      { file: LIST_CORE, source: "const nav = await import('next/navigation');" },
      { file: 'src/app/(app)/useArchivedAddress.ts', source: "import { useRouter, usePathname } from 'next/navigation';" },
    ];
    expect(listCoreNavigationViolations(planted).map((v) => `${v.file} — ${v.detail}`)).toEqual([
      "src/app/(app)/ArchivableList.tsx — imports 'next/navigation'",
      "src/app/(app)/ArchivableList.tsx — imports 'next/navigation'",
    ]);
  });
});

describe('architecture — AST literal backstop (RED H-5 item 4, Revision 2 C-2)', () => {
  const scanned = () => LITERAL_SCAN_DIRS.flatMap((d) => walk(d));

  it('the real B-4 dirs hold no served-code or role-name literal', () => {
    expect(literalViolations(scanned(), builtInRoleNames())).toEqual([]);
  });

  it('role names come from the fixture header, which now exists (step 2)', () => {
    expect(existsSync(path.join(ROOT, FIXTURE_DIR))).toBe(true);
    expect(builtInRoleNames().length).toBeGreaterThan(0);
  });

  it('every fixture file opens with the __FIXTURE_ONLY__ marker and the BUILT_IN_ROLE_NAMES header on line 1 (RED L-1, L-2)', () => {
    const files = walk(FIXTURE_DIR);
    expect(files.length).toBeGreaterThan(0);
    for (const sf of files) {
      const first = sf.source.split('\n')[0] ?? '';
      expect(first, sf.file).toContain("'__FIXTURE_ONLY__'");
      expect(first, sf.file).toMatch(/BUILT_IN_ROLE_NAMES:\s*[a-z_]+/);
    }
  });

  it('REFUSAL_HOMES: each home holds exactly its pinned literals (A-18 S-2), and every home exists', () => {
    for (const [file, pinned] of Object.entries(REFUSAL_HOMES)) {
      const sf = walk('src/lib/api').find((f) => f.file === file);
      expect(sf, file).toBeDefined();
      expect(exemptedLiterals(sf!), file).toEqual([...pinned]);
    }
  });

  it('problems.ts import pin (RED M-2): wired.ts may import it; a component importing it is red', () => {
    const planted: SourceFile[] = [
      { file: 'src/lib/warehouses/wired.ts', source: "import { PLATFORM_REFUSAL } from '../api/problems';" },
      { file: 'src/components/warehouses/x.tsx', source: "import { PLATFORM_REFUSAL } from '@/lib/api/problems';" },
      { file: 'src/lib/warehouses/y.ts', source: "import { PLATFORM_REFUSAL } from '../api/problems.ts';" },
      // Items I-1 (R8-4, L-3): the items family's wired.ts may import it; its other lib files and its components may not.
      { file: 'src/lib/items/wired.ts', source: "import { PLATFORM_REFUSAL } from '../api/problems';" },
      { file: 'src/lib/items/load.ts', source: "import { PLATFORM_REFUSAL } from '../api/problems';" },
      { file: 'src/components/items/ItemForm.tsx', source: "import { PLATFORM_REFUSAL } from '@/lib/api/problems';" },
    ];
    expect(importViolations(planted).map((v) => v.file)).toEqual(['src/components/warehouses/x.tsx', 'src/lib/warehouses/y.ts', 'src/lib/items/load.ts', 'src/components/items/ItemForm.tsx']);
  });

  it('REFUSAL_HOMES planted controls (§2 step 4.6): only a home\'s top-level declarations are exempt', () => {
    const planted: SourceFile[] = [
      { file: 'src/lib/api/problems.ts', source: "export const PLATFORM_REFUSAL = { contention: 'transaction.contention' } as const;\nexport function f() { return 'transaction.contention'; }" },
      { file: 'src/components/warehouses/x.tsx', source: "export const c = 'transaction.contention';" },
      { file: 'src/lib/api/warehouses.ts', source: "export const R = { held: 'warehouse.holds_stock' } as const;" },
    ];
    expect(literalViolations(planted, []).map((v) => `${v.file} — ${v.detail}`)).toEqual([
      "src/lib/api/problems.ts — literal 'transaction.contention'",
      "src/components/warehouses/x.tsx — literal 'transaction.contention'",
      "src/lib/api/warehouses.ts — literal 'warehouse.holds_stock'",
    ]);
  });

  it('positive controls: code-shaped and role-name literals go red; only lib/api declarations and types are exempt', () => {
    const planted: SourceFile[] = [
      { file: 'src/lib/roles/availability.ts', source: "export const bad = (r: { rule: string }) => r.rule === 'user_role.separation_of_duty';" },
      { file: 'src/components/roles/RoleOption.tsx', source: 'export const t = `invoice.view`;\nexport const u = (x: string) => `${x}finance.view${x}`;' },
      { file: 'src/lib/bulk/selection.ts', source: "export const isOwner = (n: string) => n === 'owner';" },
      { file: 'src/lib/api/roles.ts', source: "export const REFUSAL = { separationOfDuty: 'user_role.separation_of_duty' } as const;\nexport type K = 'user_role.already_held';\nexport function f() { return 'user_role.leak'; }" },
      // Edit person (rename) made lib/api/users.ts a refusal home; the non-home lib/api control moved to lib/api/items.ts.
      { file: 'src/lib/api/items.ts', source: "export type Code = 'invoice.view' | 'invoice.issue';\nexport const leak = 'invoice.pay';" },
      { file: 'src/lib/people/x.ts', source: "import y from 'a.b';\nexport const ok = 'Delete person';" },
    ];
    const got = literalViolations(planted, ['owner']).map((v) => `${v.file} — ${v.detail}`);
    expect(got).toEqual([
      "src/lib/roles/availability.ts — literal 'user_role.separation_of_duty'",
      "src/components/roles/RoleOption.tsx — literal 'invoice.view'",
      "src/components/roles/RoleOption.tsx — literal 'finance.view'",
      "src/lib/bulk/selection.ts — literal 'owner'",
      "src/lib/api/roles.ts — literal 'user_role.leak'",
      "src/lib/api/items.ts — literal 'invoice.pay'",
    ]);
  });

  it('documents its limit: a code built by concatenation evades it (caught only by the invariance test, C-2)', () => {
    const evasive: SourceFile[] = [{ file: 'src/lib/roles/x.ts', source: "export const c = 'user_role' + '.' + 'separation_of_duty';" }];
    expect(literalViolations(evasive, [])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Customers C-4a0 (customers-plan-c4c5.md Revision 1 R1-1 P-1, as fixed by customers-plan-c4a-final-red.md L-1 and cut by
// its M-5; ARCH customers-c4c5-arch.md §5.1): the customers family's `*_REFUSAL` constants. A comparison through a constant
// holds no literal, so REFUSAL_HOMES cannot see one made in the wrong place; this pin can.
// (i) Importer clause. In `src`, outside `src/lib/api/customers.ts`, an import from it may not bring in a name matching
//     /_REFUSAL$/ (the imported name, `propertyName ?? name`, so `import { CUSTOMER_SAVE_REFUSAL as R }` is red too). Only
//     `src/lib/customers/wired.ts` is exempt, and only for named imports by the constant's own name. A namespace import, a
//     default import, an `export … from`, an `import x = require(…)`, a `require(…)` or an `import(…)` of the module is a
//     violation everywhere, `wired.ts` included, and so is a renamed refusal import in `wired.ts` (commit RED M-2). An inline
//     `import('…').X` type is checked by its name like a named import. A `type`-only import of a non-refusal name stays
//     legal. Outside `wired.ts`, importing a `*_REFUSAL` name from `wired.ts` is a violation too. The specifier is matched
//     with any of .ts/.tsx/.js/.jsx/.mjs/.cjs and a trailing /index stripped (commit RED L-5).
// (ii) Action clause. In `src/lib/customers/wired.ts`, each refusal constant imported from the home, other than at its
//     import specifier, is referenced only inside its mapped top-level `export function`; a reference in a type position
//     (`typeof X`) counts as a reference, and a local re-export is a violation. A constant imported from the home with no
//     entry in the map is a violation. A `*_REFUSAL` name from another module (`PLATFORM_REFUSAL`) is not read here: it is
//     P-2's (commit RED M-3). The map is a deliberate edit per commit:
//     C-4a0 holds C-2a's one entry; C-4a adds `CONTACT_ADD_REFUSAL → contactCreate`, `CONTACT_SAVE_REFUSAL → contactSave`;
//     C-4b `CONTACT_REMOVE_REFUSAL → contactDelete`; C-5a `ADDRESS_ADD_REFUSAL → addressCreate`, `ADDRESS_SAVE_REFUSAL →
//     addressSave`; C-5b `ADDRESS_REMOVE_REFUSAL → addressDelete`.
// (iii) Declaration form. A reference whose top-level ancestor is not a `FunctionDeclaration` is reported with its own
//     message. `topLevelFunctionOf` is the one enclosing-function helper; C-4b's `CUSTOMER_P1_ACTIONS` pin (P-2) reuses it.
// Scope (ARCH §5.1 stated limit): the customers home only. Roles' and purchasing's refusal constants are not pinned here.
// The home itself is not read: it owns the constants, so a constant re-exported there under another name, or a comparing
// helper exported from it, is not seen (a stated limit, commit RED §4).
// ---------------------------------------------------------------------------------------------------------------------

const CUSTOMERS_API = 'src/lib/api/customers';
const CUSTOMERS_WIRED = 'src/lib/customers/wired.ts';
// The map is a deliberate edit per commit (customers-plan-c4c5.md Revision 1 R1-1 P-1 (ii)): C-2a's Save; C-4a adds the
// two contact actions; C-4b adds Remove contact; C-5a adds the two address actions; C-2b adds Restore customer; C-3 adds
// New customer.
const CUSTOMER_REFUSAL_ACTIONS: Readonly<Record<string, string>> = { CUSTOMER_SAVE_REFUSAL: 'customerSave', CONTACT_ADD_REFUSAL: 'contactCreate', CONTACT_SAVE_REFUSAL: 'contactSave', CONTACT_REMOVE_REFUSAL: 'contactDelete', ADDRESS_ADD_REFUSAL: 'addressCreate', ADDRESS_SAVE_REFUSAL: 'addressSave', ADDRESS_REMOVE_REFUSAL: 'addressDelete', CUSTOMER_RESTORE_REFUSAL: 'customerRestore', CUSTOMER_CREATE_REFUSAL: 'customerCreate' };
const REFUSAL_NAME = /_REFUSAL$/;
const DECLARATION_FORM = 'each action is a top-level `export function`, as every shipped `wired.ts` is (customers-plan-c4c5.md R1-0 F-1)';

/** The node's top-level statement, and the name of that statement when it is an exported function declaration. */
function topLevelFunctionOf(node: ts.Node): { declaration: boolean; exported: boolean; name: string | null } {
  let top: ts.Node = node;
  while (top.parent && !ts.isSourceFile(top.parent)) top = top.parent;
  if (!ts.isFunctionDeclaration(top)) return { declaration: false, exported: false, name: null };
  const exported = (ts.getModifiers(top) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
  return { declaration: true, exported, name: top.name?.text ?? null };
}

const moduleOf = (file: string, spec: string) => targetOf(file, spec).replace(/\.(ts|tsx|js|jsx|mjs|cjs)$/, '').replace(/\/index$/, '');
const isCustomersApi = (file: string, spec: string) => moduleOf(file, spec) === CUSTOMERS_API;
const isCustomersWired = (file: string, spec: string) => moduleOf(file, spec) === CUSTOMERS_WIRED.replace(/\.ts$/, '');

/**
 * P-1: every breach of the customers refusal pin, plus what the check saw (for anti-vacuity): the files importing the home,
 * and, per map key, the references made inside its own action. The action clause reads only the refusal names `wired.ts`
 * imports from the home by their own name (commit RED M-3), so a platform constant such as `PLATFORM_REFUSAL`, owned by
 * the `CUSTOMER_P1_ACTIONS` pin (P-2), is not this check's to refuse.
 */
function customerRefusalViolations(files: readonly SourceFile[], map: Readonly<Record<string, string>>): { violations: Violation[]; importers: string[]; references: Record<string, number> } {
  const violations: Violation[] = [];
  const importers = new Set<string>();
  const references: Record<string, number> = Object.fromEntries(Object.keys(map).map((k) => [k, 0]));
  for (const sf of files) {
    if (!under(sf.file, 'src') || sf.file === `${CUSTOMERS_API}.ts`) continue;
    const tree = parse(sf);
    const breach = (detail: string) => violations.push({ file: sf.file, detail });
    const isWired = sf.file === CUSTOMERS_WIRED;
    // The refusal names wired.ts imports from the home, each by its own name.
    const homeNames = new Set<string>();
    const visitImports = (node: ts.Node) => {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && isCustomersApi(sf.file, node.moduleSpecifier.text)) {
        importers.add(sf.file);
        const clause = node.importClause;
        if (clause) {
          if (clause.name) breach(`a default import of ${CUSTOMERS_API}`);
          const bindings = clause.namedBindings;
          if (bindings && ts.isNamespaceImport(bindings)) breach(`a namespace import of ${CUSTOMERS_API}`);
          if (bindings && ts.isNamedImports(bindings)) {
            for (const el of bindings.elements) {
              const imported = (el.propertyName ?? el.name).text;
              if (!REFUSAL_NAME.test(imported)) continue;
              if (!isWired) breach(`imports ${imported} from ${CUSTOMERS_API}: only ${CUSTOMERS_WIRED} may`);
              else if (el.propertyName) breach(`renames ${imported}: import it by its own name`);
              else homeNames.add(imported);
            }
          }
        }
      } else if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && !isWired && isCustomersWired(sf.file, node.moduleSpecifier.text)) {
        const bindings = node.importClause?.namedBindings;
        if (bindings && ts.isNamedImports(bindings)) {
          for (const el of bindings.elements) {
            const imported = (el.propertyName ?? el.name).text;
            if (REFUSAL_NAME.test(imported)) breach(`imports ${imported} from ${CUSTOMERS_WIRED.replace(/\.ts$/, '')}: only ${CUSTOMERS_WIRED} may hold it`);
          }
        }
      } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier) && isCustomersApi(sf.file, node.moduleSpecifier.text)) {
        importers.add(sf.file);
        breach(`re-exports from ${CUSTOMERS_API}`);
      } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference) && ts.isStringLiteral(node.moduleReference.expression) && isCustomersApi(sf.file, node.moduleReference.expression.text)) {
        importers.add(sf.file);
        breach(`an import = require of ${CUSTOMERS_API}`);
      } else if (ts.isCallExpression(node) && node.arguments.length > 0 && ts.isStringLiteralLike(node.arguments[0]!) && isCustomersApi(sf.file, node.arguments[0]!.text)) {
        const isImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
        const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require';
        if (isImport || isRequire) {
          importers.add(sf.file);
          breach(`a dynamic ${isImport ? 'import()' : 'require()'} of ${CUSTOMERS_API}`);
        }
      } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal) && isCustomersApi(sf.file, node.argument.literal.text)) {
        importers.add(sf.file);
        const q = node.qualifier;
        const first = q === undefined ? null : ts.isIdentifier(q) ? q.text : (() => {
          let e: ts.EntityName = q;
          while (ts.isQualifiedName(e)) e = e.left;
          return e.text;
        })();
        if (!isWired && (first === null || REFUSAL_NAME.test(first))) breach(`an inline import('${CUSTOMERS_API}')${first === null ? '' : `.${first}`} type`);
      }
      ts.forEachChild(node, visitImports);
    };
    visitImports(tree);
    if (!isWired) continue;
    const visitRefs = (node: ts.Node) => {
      if (ts.isIdentifier(node) && homeNames.has(node.text) && !(node.parent && ts.isImportSpecifier(node.parent))) {
        const name = node.text;
        const mapped = map[name];
        const at = topLevelFunctionOf(node);
        if (node.parent && ts.isExportSpecifier(node.parent)) breach(`re-exports ${name}`);
        else if (mapped === undefined) breach(`${name} has no mapped action: the map is a deliberate edit`);
        else if (!at.declaration) breach(`${name} is referenced outside a function declaration: ${DECLARATION_FORM}`);
        else if (at.name === mapped && !at.exported) breach(`${name} is referenced in ${at.name}, which is not exported`);
        else if (at.name !== mapped) breach(`${name} is referenced in ${at.name ?? 'an anonymous function'}, not in its mapped export function ${mapped}`);
        else references[name] = (references[name] ?? 0) + 1;
      }
      ts.forEachChild(node, visitRefs);
    };
    visitRefs(tree);
  }
  return { violations, importers: [...importers].sort(), references };
}

describe('architecture — the customers refusal constants: importers and actions (customers C-4a0, P-1)', () => {
  it('the real tree has no breach, and the check sees the real importers and the real reference (not vacuous)', () => {
    const got = customerRefusalViolations(walk('src'), CUSTOMER_REFUSAL_ACTIONS);
    expect(got.violations).toEqual([]);
    expect(got.importers).toEqual(expect.arrayContaining([CUSTOMERS_WIRED, 'src/app/(app)/customers/[id]/CustomerPage.tsx', 'src/components/customers/CustomerForm.tsx']));
    for (const [constant, action] of Object.entries(CUSTOMER_REFUSAL_ACTIONS)) expect(got.references[constant], `${constant} is referenced inside ${action}`).toBeGreaterThan(0);
  });

  it('green controls: a type import of a non-refusal name, the import specifier, and typeof inside the mapped action', () => {
    const planted: SourceFile[] = [
      { file: 'src/app/(app)/customers/[id]/CustomerPage.tsx', source: "import type { Customer } from '@/lib/api/customers';" },
      { file: 'src/components/customers/X.tsx', source: "type C = import('@/lib/api/customers').Customer;" },
      { file: CUSTOMERS_WIRED, source: "import { CUSTOMER_SAVE_REFUSAL } from '../api/customers';\nexport function customerSave() { type R = typeof CUSTOMER_SAVE_REFUSAL; return async (r: { rule: string }) => r.rule === CUSTOMER_SAVE_REFUSAL.archived; }" },
      // Commit RED M-3: a platform constant in wired.ts is P-2's (CUSTOMER_P1_ACTIONS), not this pin's, so C-4b's
      // PLATFORM_REFUSAL inside its listed action is no breach here.
      { file: CUSTOMERS_WIRED, source: "import { PLATFORM_REFUSAL } from '../api/problems';\nexport function customerSave() { return PLATFORM_REFUSAL.contention; }" },
    ];
    expect(customerRefusalViolations(planted, CUSTOMER_REFUSAL_ACTIONS).violations).toEqual([]);
  });

  it('planted: the arrow-form action is reported with the declaration-form message (iii)', () => {
    const planted: SourceFile[] = [
      { file: CUSTOMERS_WIRED, source: "import { CUSTOMER_SAVE_REFUSAL } from '../api/customers';\nexport const customerSave = (w: unknown) => async (r: { rule: string }) => r.rule === CUSTOMER_SAVE_REFUSAL.archived;" },
    ];
    expect(customerRefusalViolations(planted, CUSTOMER_REFUSAL_ACTIONS).violations).toEqual([{ file: CUSTOMERS_WIRED, detail: `CUSTOMER_SAVE_REFUSAL is referenced outside a function declaration: ${DECLARATION_FORM}` }]);
  });

  it('planted: each importer and action breach goes red with its own message', () => {
    const planted: SourceFile[] = [
      { file: 'src/components/customers/CustomerForm.tsx', source: "import { CUSTOMER_SAVE_REFUSAL } from '@/lib/api/customers';" },
      { file: 'src/components/customers/A.tsx', source: "import { CUSTOMER_SAVE_REFUSAL as R } from '@/lib/api/customers';" },
      { file: 'src/components/customers/B.tsx', source: "import * as api from '@/lib/api/customers';" },
      { file: 'src/components/customers/C.tsx', source: "import api from '@/lib/api/customers';" },
      { file: 'src/lib/customers/load.ts', source: "export * from '../api/customers';" },
      { file: 'src/lib/customers/results.ts', source: "import type { CUSTOMER_SAVE_REFUSAL } from '../api/customers.ts';" },
      { file: 'src/components/customers/D.tsx', source: "const m = import('@/lib/api/customers');" },
      { file: 'src/components/customers/E.tsx', source: "type R = import('@/lib/api/customers').CUSTOMER_SAVE_REFUSAL;" },
      // Customers C-4a: the map now holds CONTACT_ADD_REFUSAL, so the unmapped-name case used C-4b's CONTACT_REMOVE_REFUSAL;
      // C-4b maps that one, so the case used C-5's ADDRESS_ADD_REFUSAL (C-4a progress D-1); C-5a maps that one, so the
      // case used C-5b's ADDRESS_REMOVE_REFUSAL (C-4b progress Owed); C-5b maps that one, so the case uses a name no commit
      // has built, CUSTOMER_DELETE_REFUSAL (C-6's Delete customer compares no customer refusal constant, so the name stays
      // unbuilt and this control stays valid).
      { file: CUSTOMERS_WIRED, source: "import { CUSTOMER_SAVE_REFUSAL, CUSTOMER_DELETE_REFUSAL } from '../api/customers';\nexport function contactCreate() { return CUSTOMER_SAVE_REFUSAL.archived; }\nexport function customerSave() { return CUSTOMER_DELETE_REFUSAL.archived; }\nfunction customerSave2() { return 1; }\nconst helper = () => CUSTOMER_SAVE_REFUSAL;\ntype T = typeof CUSTOMER_SAVE_REFUSAL;" },
      { file: CUSTOMERS_WIRED, source: "import { CUSTOMER_SAVE_REFUSAL } from '../api/customers';\nfunction customerSave() { return CUSTOMER_SAVE_REFUSAL; }" },
      // Commit RED M-2: wired.ts may not launder a constant (alias, export *, namespace, a re-export, a dynamic load), and a
      // component may not take one from wired.ts.
      { file: CUSTOMERS_WIRED, source: "import { CUSTOMER_SAVE_REFUSAL as SAVE } from '../api/customers';\nexport function contactCreate() { return SAVE.archived; }" },
      { file: CUSTOMERS_WIRED, source: "export * from '../api/customers';" },
      { file: CUSTOMERS_WIRED, source: "import * as api from '../api/customers';\nexport function contactCreate() { return api['CUSTOMER_SAVE_REFUSAL'].archived; }" },
      { file: CUSTOMERS_WIRED, source: "import { CUSTOMER_SAVE_REFUSAL } from '../api/customers';\nexport { CUSTOMER_SAVE_REFUSAL };" },
      { file: CUSTOMERS_WIRED, source: "export function customerSave() { return import('../api/customers'); }" },
      { file: 'src/components/customers/H.tsx', source: "import { CUSTOMER_SAVE_REFUSAL } from '@/lib/customers/wired';" },
      // Commit RED L-4 and L-5: require(), import = require and a .js specifier.
      { file: 'src/components/customers/F.tsx', source: "const m = require('@/lib/api/customers');" },
      { file: 'src/components/customers/G.tsx', source: "import m = require('@/lib/api/customers');" },
      { file: 'src/components/customers/I.tsx', source: "import { CUSTOMER_SAVE_REFUSAL } from '@/lib/api/customers.js';" },
    ];
    expect(customerRefusalViolations(planted, CUSTOMER_REFUSAL_ACTIONS).violations).toEqual([
      { file: 'src/components/customers/CustomerForm.tsx', detail: `imports CUSTOMER_SAVE_REFUSAL from ${CUSTOMERS_API}: only ${CUSTOMERS_WIRED} may` },
      { file: 'src/components/customers/A.tsx', detail: `imports CUSTOMER_SAVE_REFUSAL from ${CUSTOMERS_API}: only ${CUSTOMERS_WIRED} may` },
      { file: 'src/components/customers/B.tsx', detail: `a namespace import of ${CUSTOMERS_API}` },
      { file: 'src/components/customers/C.tsx', detail: `a default import of ${CUSTOMERS_API}` },
      { file: 'src/lib/customers/load.ts', detail: `re-exports from ${CUSTOMERS_API}` },
      { file: 'src/lib/customers/results.ts', detail: `imports CUSTOMER_SAVE_REFUSAL from ${CUSTOMERS_API}: only ${CUSTOMERS_WIRED} may` },
      { file: 'src/components/customers/D.tsx', detail: `a dynamic import() of ${CUSTOMERS_API}` },
      { file: 'src/components/customers/E.tsx', detail: `an inline import('${CUSTOMERS_API}').CUSTOMER_SAVE_REFUSAL type` },
      { file: CUSTOMERS_WIRED, detail: 'CUSTOMER_SAVE_REFUSAL is referenced in contactCreate, not in its mapped export function customerSave' },
      { file: CUSTOMERS_WIRED, detail: 'CUSTOMER_DELETE_REFUSAL has no mapped action: the map is a deliberate edit' },
      { file: CUSTOMERS_WIRED, detail: `CUSTOMER_SAVE_REFUSAL is referenced outside a function declaration: ${DECLARATION_FORM}` },
      { file: CUSTOMERS_WIRED, detail: `CUSTOMER_SAVE_REFUSAL is referenced outside a function declaration: ${DECLARATION_FORM}` },
      { file: CUSTOMERS_WIRED, detail: 'CUSTOMER_SAVE_REFUSAL is referenced in customerSave, which is not exported' },
      { file: CUSTOMERS_WIRED, detail: 'renames CUSTOMER_SAVE_REFUSAL: import it by its own name' },
      { file: CUSTOMERS_WIRED, detail: `re-exports from ${CUSTOMERS_API}` },
      { file: CUSTOMERS_WIRED, detail: `a namespace import of ${CUSTOMERS_API}` },
      { file: CUSTOMERS_WIRED, detail: 're-exports CUSTOMER_SAVE_REFUSAL' },
      { file: CUSTOMERS_WIRED, detail: `a dynamic import() of ${CUSTOMERS_API}` },
      { file: 'src/components/customers/H.tsx', detail: `imports CUSTOMER_SAVE_REFUSAL from src/lib/customers/wired: only ${CUSTOMERS_WIRED} may hold it` },
      { file: 'src/components/customers/F.tsx', detail: `a dynamic require() of ${CUSTOMERS_API}` },
      { file: 'src/components/customers/G.tsx', detail: `an import = require of ${CUSTOMERS_API}` },
      { file: 'src/components/customers/I.tsx', detail: `imports CUSTOMER_SAVE_REFUSAL from ${CUSTOMERS_API}: only ${CUSTOMERS_WIRED} may` },
    ]);
  });

  it('documents its scope: a test file and the home itself are not read', () => {
    const planted: SourceFile[] = [
      { file: 'test/wired/x.test.tsx', source: "import { CUSTOMER_SAVE_REFUSAL } from '@/lib/api/customers';" },
      { file: `${CUSTOMERS_API}.ts`, source: "export const CUSTOMER_SAVE_REFUSAL = { archived: 'customer.is_archived' } as const;\nconst x = CUSTOMER_SAVE_REFUSAL;" },
    ];
    expect(customerRefusalViolations(planted, CUSTOMER_REFUSAL_ACTIONS).violations).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Customers C-4b (customers-plan-c4c5.md Revision 1 R1-1 P-2, as fixed by customers-plan-c4b-c5-final-red.md M-1; ARCH
// customers-c4c5-arch.md §4): the `CUSTOMER_P1_ACTIONS` pin. `src/lib/customers/wired.ts` joins PROBLEMS_IMPORTERS for
// Remove's P1 alone (K-1 (a′)), so D-1's protection moves from the file to the function: nothing in `customerSave`,
// `contactCreate` or `contactSave` may tell P1 apart. Its own function and its own describe block, never merged into P-1
// (final RED §3: P-1's green control below is this pin's planted red, which pins the split between the two).
// (1) Domain: the names `wired.ts` imports from `src/lib/api/problems` by a named import under their own name (`p1Names`,
//     P-1's `homeNames` pattern), not the text `PLATFORM_REFUSAL`, so a later second export of `problems.ts` is covered too.
// (2) In `wired.ts`, each is a violation with its own detail: a renamed import from it; a default or namespace import of it;
//     `export … from` it, `import()`, `require()`, `import =`; a re-export of a `p1Names` member.
// (3) Every `p1Names` reference other than its import specifier sits in an exported top-level function declaration whose
//     name is in `CUSTOMER_P1_ACTIONS` (P-1's message order, with the list in place of the map).
// (4) Anti-vacuity per action: on the real tree each listed action references a `p1Names` member at least once (so C-5's
//     `addressDelete` entry forces its comparison to exist, I-10b's order).
// Reuses `topLevelFunctionOf`, `DECLARATION_FORM` and `moduleOf`. Reads only `wired.ts`: which FILE may import
// `lib/api/problems` is PROBLEMS_IMPORTERS' (`importViolations`).
// The list is a deliberate edit per commit: C-4b `['contactDelete']`; C-5b `+ 'addressDelete'`; C-6 `+ 'customerDelete'`.
// Not covered (a name scan, like P-1): a value laundered through any module-level binding (a `const` object filled in a
// listed action and read elsewhere passes too, C-4b commit RED-2 N-2) or returned from a listed action and compared
// elsewhere; `wired.ts` holds no module-level `let`, `var` or mutable `const` today (review check), and T5f is
// `customerSave`'s behavioural backstop.
// ---------------------------------------------------------------------------------------------------------------------

const PROBLEMS_API = 'src/lib/api/problems';
const CUSTOMER_P1_ACTIONS: readonly string[] = ['contactDelete', 'addressDelete', 'customerDelete'];
const isProblemsApi = (file: string, spec: string) => moduleOf(file, spec) === PROBLEMS_API;

/** P-2: every breach of the `CUSTOMER_P1_ACTIONS` pin in `wired.ts`, plus, per listed action, the references made inside it. */
function customerP1Violations(files: readonly SourceFile[], actions: readonly string[]): { violations: Violation[]; references: Record<string, number> } {
  const violations: Violation[] = [];
  const references: Record<string, number> = Object.fromEntries(actions.map((a) => [a, 0]));
  for (const sf of files) {
    if (sf.file !== CUSTOMERS_WIRED) continue;
    const tree = parse(sf);
    const breach = (detail: string) => violations.push({ file: sf.file, detail });
    const p1Names = new Set<string>();
    const visitImports = (node: ts.Node) => {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && isProblemsApi(sf.file, node.moduleSpecifier.text)) {
        const clause = node.importClause;
        if (clause) {
          if (clause.name) breach(`a default import of ${PROBLEMS_API}`);
          const bindings = clause.namedBindings;
          if (bindings && ts.isNamespaceImport(bindings)) breach(`a namespace import of ${PROBLEMS_API}`);
          if (bindings && ts.isNamedImports(bindings)) {
            for (const el of bindings.elements) {
              const imported = (el.propertyName ?? el.name).text;
              if (el.propertyName) breach(`renames ${imported}: import it by its own name`);
              else p1Names.add(imported);
            }
          }
        }
      } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier) && isProblemsApi(sf.file, node.moduleSpecifier.text)) {
        breach(`re-exports from ${PROBLEMS_API}`);
      } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference) && ts.isStringLiteral(node.moduleReference.expression) && isProblemsApi(sf.file, node.moduleReference.expression.text)) {
        breach(`an import = require of ${PROBLEMS_API}`);
      } else if (ts.isCallExpression(node) && node.arguments.length > 0 && ts.isStringLiteralLike(node.arguments[0]!) && isProblemsApi(sf.file, node.arguments[0]!.text)) {
        const isImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
        const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require';
        if (isImport || isRequire) breach(`a dynamic ${isImport ? 'import()' : 'require()'} of ${PROBLEMS_API}`);
      }
      ts.forEachChild(node, visitImports);
    };
    visitImports(tree);
    const visitRefs = (node: ts.Node) => {
      if (ts.isIdentifier(node) && p1Names.has(node.text) && !(node.parent && ts.isImportSpecifier(node.parent))) {
        const name = node.text;
        const at = topLevelFunctionOf(node);
        if (node.parent && ts.isExportSpecifier(node.parent)) breach(`re-exports ${name}`);
        else if (!at.declaration) breach(`${name} is referenced outside a function declaration: ${DECLARATION_FORM}`);
        else if (!at.exported) breach(`${name} is referenced in ${at.name ?? 'an anonymous function'}, which is not exported`);
        else if (at.name === null || !actions.includes(at.name)) breach(`${name} is referenced in ${at.name ?? 'an anonymous function'}, which is not in CUSTOMER_P1_ACTIONS`);
        else references[at.name] = (references[at.name] ?? 0) + 1;
      }
      ts.forEachChild(node, visitRefs);
    };
    visitRefs(tree);
  }
  return { violations, references };
}

describe('architecture — the customers platform rule: only the listed Remove actions compare P1 (customers C-4b, P-2)', () => {
  it('the real tree has no breach, and each listed action compares P1 (not vacuous)', () => {
    const got = customerP1Violations(walk('src'), CUSTOMER_P1_ACTIONS);
    expect(got.violations).toEqual([]);
    for (const action of CUSTOMER_P1_ACTIONS) expect(got.references[action], `${action} references a lib/api/problems name`).toBeGreaterThan(0);
  });

  it('planted green: P1 compared inside the listed Remove action, after its import specifier', () => {
    const planted: SourceFile[] = [
      { file: CUSTOMERS_WIRED, source: "import { PLATFORM_REFUSAL } from '../api/problems';\nexport function contactDelete() { return async (r: { rule: string }) => r.rule === PLATFORM_REFUSAL.contention; }" },
    ];
    // Customers C-5b: the list gains addressDelete, which this planted file does not hold (0 references, no violation).
    // Customers C-6: the list gains customerDelete (Delete customer's P1, the supplierDelete shape), likewise not held here.
    expect(customerP1Violations(planted, CUSTOMER_P1_ACTIONS)).toEqual({ violations: [], references: { contactDelete: 1, addressDelete: 0, customerDelete: 0 } });
  });

  it('planted: each laundering and placement breach goes red with its own message, P-1\'s green control included', () => {
    const planted: SourceFile[] = [
      // (a) the alias, T5f's supplier ternary inside customerSave.
      { file: CUSTOMERS_WIRED, source: "import { PLATFORM_REFUSAL as P1 } from '../api/problems';\nexport function customerSave() { return async (r: { rule: string }) => (r.rule === P1.contention ? 1 : 2); }" },
      // (b) a namespace import, then element access by a string.
      { file: CUSTOMERS_WIRED, source: "import * as problems from '../api/problems';\nexport function contactCreate() { return problems['PLATFORM_REFUSAL'].contention; }" },
      // (c) export * from it.
      { file: CUSTOMERS_WIRED, source: "export * from '../api/problems';" },
      // A named re-export.
      { file: CUSTOMERS_WIRED, source: "import { PLATFORM_REFUSAL } from '../api/problems';\nexport { PLATFORM_REFUSAL };" },
      // The arrow-form contactDelete.
      { file: CUSTOMERS_WIRED, source: "import { PLATFORM_REFUSAL } from '../api/problems';\nexport const contactDelete = () => async (r: { rule: string }) => r.rule === PLATFORM_REFUSAL.contention;" },
      // A top-level const.
      { file: CUSTOMERS_WIRED, source: "import { PLATFORM_REFUSAL } from '../api/problems';\nconst P = PLATFORM_REFUSAL;\nexport function contactDelete() { return P; }" },
      // P-1's own green control, verbatim: green under P-1, red here (the split between the two checks).
      { file: CUSTOMERS_WIRED, source: "import { PLATFORM_REFUSAL } from '../api/problems';\nexport function customerSave() { return PLATFORM_REFUSAL.contention; }" },
      // An unexported function of the listed name; a default import; the dynamic and require forms.
      { file: CUSTOMERS_WIRED, source: "import { PLATFORM_REFUSAL } from '../api/problems';\nfunction contactDelete() { return PLATFORM_REFUSAL; }" },
      { file: CUSTOMERS_WIRED, source: "import problems from '../api/problems';" },
      { file: CUSTOMERS_WIRED, source: "export function contactDelete() { return import('../api/problems'); }" },
      { file: CUSTOMERS_WIRED, source: "export function contactDelete() { return require('../api/problems.ts'); }" },
      { file: CUSTOMERS_WIRED, source: "import m = require('../api/problems');" },
    ];
    expect(customerP1Violations(planted, CUSTOMER_P1_ACTIONS).violations).toEqual([
      { file: CUSTOMERS_WIRED, detail: 'renames PLATFORM_REFUSAL: import it by its own name' },
      { file: CUSTOMERS_WIRED, detail: `a namespace import of ${PROBLEMS_API}` },
      { file: CUSTOMERS_WIRED, detail: `re-exports from ${PROBLEMS_API}` },
      { file: CUSTOMERS_WIRED, detail: 're-exports PLATFORM_REFUSAL' },
      { file: CUSTOMERS_WIRED, detail: `PLATFORM_REFUSAL is referenced outside a function declaration: ${DECLARATION_FORM}` },
      { file: CUSTOMERS_WIRED, detail: `PLATFORM_REFUSAL is referenced outside a function declaration: ${DECLARATION_FORM}` },
      { file: CUSTOMERS_WIRED, detail: 'PLATFORM_REFUSAL is referenced in customerSave, which is not in CUSTOMER_P1_ACTIONS' },
      { file: CUSTOMERS_WIRED, detail: 'PLATFORM_REFUSAL is referenced in contactDelete, which is not exported' },
      { file: CUSTOMERS_WIRED, detail: `a default import of ${PROBLEMS_API}` },
      { file: CUSTOMERS_WIRED, detail: `a dynamic import() of ${PROBLEMS_API}` },
      { file: CUSTOMERS_WIRED, detail: `a dynamic require() of ${PROBLEMS_API}` },
      { file: CUSTOMERS_WIRED, detail: `an import = require of ${PROBLEMS_API}` },
    ]);
    // The same P-1 control is no breach of P-1 (it stays green there, unedited): no double count and no gap.
    expect(customerRefusalViolations([planted[6]!], CUSTOMER_REFUSAL_ACTIONS).violations).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// An order's expected delivery is a calendar day kept in an instant column: read in the viewer's zone, it can be the day before
// or after (lib/format/dates.ts `dayOf`, `instantOfDay`).
// ---------------------------------------------------------------------------------------------------------------------

/** `expected_at` (or a prop named for it) handed to something that reads an instant: `DateTime`, a `format…` helper, `Date`. */
function expectedDayViolations(files: readonly SourceFile[]): Violation[] {
  const shape = /<DateTime\b[^>]*expected_?at|\b(?:formatDate|formatDateTime|formatInstant|Date\.parse|Date|date)\([^()]*expected_?at/i;
  return files.filter((f) => shape.test(f.source)).map((f) => ({ file: f.file, detail: shape.exec(f.source)![0] }));
}

describe("architecture — an order's expected delivery is never read in the viewer's zone", () => {
  it('no file hands expected_at to DateTime, a format helper or Date', () => {
    expect(expectedDayViolations(walk('src'))).toEqual([]);
    expect(walk('src').filter((f) => /<ExpectedDay\b/.test(f.source)).map((f) => f.file).sort()).toEqual(['src/app/(app)/purchase-orders/PurchaseOrdersList.tsx', 'src/app/(app)/purchase-orders/[id]/PurchaseOrderPage.tsx']);
  });

  it('positive controls: each shape goes red, and the day helpers stay green', () => {
    const f = (source: string): SourceFile => ({ file: 'src/x.tsx', source });
    for (const s of ['<DateTime value={o.expected_at} form="date" timeZone={tz} />', 'formatDate(o.expected_at, tz)', 'formatDateTime(order.expected_at, tz)', 'new Date(o.expected_at)', 'Date.parse(o.expected_at)', 'date(o.expected_at, none)', 'formatDate(openedExpectedAt, tz)']) {
      expect(expectedDayViolations([f(s)]), s).toHaveLength(1);
    }
    expect(expectedDayViolations([f('<ExpectedDay value={o.expected_at} />; dayOf(o.expected_at)')])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// RED H-5 items 6–7 (step 5): no clock in expiry, no identity comparison but the two named ones. Static backstop over the picker
// dirs; the behavioural checks render below.
// ---------------------------------------------------------------------------------------------------------------------

const PICKER_DIRS = ['src/lib/roles', 'src/components/roles'] as const;

/** A clock read (`Date.now()`, `new Date(…)`, `performance.now()`) or a comparison against `proposed_by` / `expires_at`. */
function clockAndIdentityViolations(files: readonly SourceFile[]): Violation[] {
  const out: Violation[] = [];
  for (const sf of files) {
    const visit = (node: ts.Node) => {
      if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'Date') out.push({ file: sf.file, detail: 'new Date(…)' });
      if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && ['Date', 'performance'].includes(node.expression.text) && node.name.text === 'now') {
        out.push({ file: sf.file, detail: `${node.expression.text}.now()` });
      }
      if (ts.isBinaryExpression(node) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.LessThanToken, ts.SyntaxKind.GreaterThanToken].includes(node.operatorToken.kind)) {
        const text = node.getText(parse(sf));
        if (/proposed_by|expires_at/.test(text)) out.push({ file: sf.file, detail: `compares ${text}` });
      }
      ts.forEachChild(node, visit);
    };
    visit(parse(sf));
  }
  return out;
}

describe('architecture — no clock in expiry, only the named identity comparisons (RED H-5 items 6–7, step 5)', () => {
  it('the picker dirs read no clock and compare no proposer / expiry, with two exact exceptions', () => {
    // owner.ts (role-requests-final-red.md H-1) leaves a row out of Overview's line. RoleProposals.tsx draws Withdraw for the proposer
    // alone (STATES ST-3; expected-date-design.md T-2). Neither decides what the server allows.
    expect(clockAndIdentityViolations(PICKER_DIRS.flatMap((d) => walk(d)))).toEqual([
      { file: 'src/lib/roles/owner.ts', detail: 'compares p.proposed_by.id !== viewer.id' },
      { file: 'src/components/roles/RoleProposals.tsx', detail: 'compares p.proposed_by.id === viewerId' },
    ]);
  });

  it('positive controls: the excepted comparison in another file, and an expiry comparison beside it, are reported', () => {
    expect(
      clockAndIdentityViolations([
        { file: 'src/lib/roles/load.ts', source: 'const a = p.proposed_by.id !== viewer.id;' },
        { file: 'src/lib/roles/owner.ts', source: 'const b = p.expires_at < x;' },
      ]),
    ).toEqual([
      { file: 'src/lib/roles/load.ts', detail: 'compares p.proposed_by.id !== viewer.id' },
      { file: 'src/lib/roles/owner.ts', detail: 'compares p.expires_at < x' },
    ]);
  });

  it('positive controls: each shape goes red', () => {
    const planted: SourceFile[] = [
      { file: 'src/components/roles/RoleProposals.tsx', source: 'export const e = (p: { expires_at: string }) => new Date(p.expires_at) < new Date();' },
      { file: 'src/lib/roles/x.ts', source: 'export const t = Date.now();' },
      { file: 'src/components/roles/Y.tsx', source: 'export const mine = (p: { proposed_by: { id: string } }, v: string) => p.proposed_by.id === v;' },
    ];
    expect(clockAndIdentityViolations(planted).map((v) => `${v.file} — ${v.detail}`)).toEqual([
      'src/components/roles/RoleProposals.tsx — compares new Date(p.expires_at) < new Date()',
      'src/components/roles/RoleProposals.tsx — new Date(…)',
      'src/components/roles/RoleProposals.tsx — new Date(…)',
      'src/lib/roles/x.ts — Date.now()',
      'src/components/roles/Y.tsx — compares p.proposed_by.id === v',
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Revision 4 A-6: no network or request-scoped server access in the component dirs (props in, callbacks out). Matched on
// the AST — identifier references, property and element access, import specifiers — never by substring, so a comment or
// a sentence that mentions fetch does not trip it. Hardened by b4-final-red L-D2: ANY reference to an unshadowed global
// `fetch`/`XMLHttpRequest`/`EventSource`/`WebSocket` counts (so `(fetch)()` and `const f = fetch` do), `self` joins
// `window`/`globalThis` (dot or string-literal bracket access), and `document['cookie']` counts with `document.cookie`.
// Limit, stated as the other guards state theirs: a computed key (`window[k]`) or a global reached through a value this
// file did not name (`Reflect.get`, an injected object) is not seen. `src/lib/**` stays open: B-3b chooses where its
// wired actions live.
// ---------------------------------------------------------------------------------------------------------------------

// Revision 7 step 4.1 (A-18): + src/components/warehouses. Revision 8 R8-3 (items I-0a): + src/components/records.
// items I-0a RED M-3: + auth, shell, states, theme and preview, which already passed it.
const NETWORK_SCAN_DIRS = [
  'src/components/ui',
  'src/components/roles',
  'src/components/permissions',
  'src/components/bulk',
  'src/components/people',
  'src/components/warehouses',
  'src/components/records',
  // Items I-1 (Revision 8 R8-3): the item page's editor.
  'src/components/items',
  // Suppliers S-1 (Revision 8 R8-3 completeness): the supplier page's editor.
  'src/components/suppliers',
  // Purchase orders PO-3 (Revision 8 R8-3 completeness): the create page's form, props-only (its reads are the page's).
  'src/components/purchasing',
  // Customers C-2a (Revision 8 R8-3 completeness): the customer page's editor, props-only.
  'src/components/customers',
  // Sales S-1b (Revision 8 R8-3 completeness; R14-6): the Ship form, props-only (its call is the page's, through lib/sales).
  'src/components/sales',
  // CSV export: props-only as the rest; its one call goes through the caller it is given.
  'src/components/exports',
  // Ask: props-only too; `AskHost` makes its calls.
  'src/components/ask',
  'src/components/auth',
  'src/components/shell',
  'src/components/states',
  'src/components/theme',
  'src/components/preview',
] as const;
const GLOBAL_OBJECTS = ['window', 'globalThis', 'self'];
const NETWORK_GLOBALS = ['fetch', 'XMLHttpRequest', 'EventSource', 'WebSocket'];

/** The member name of `x.name` or `x['name']` (string literal only), else null. */
function memberName(node: ts.Node): string | null {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) return node.argumentExpression.text;
  return null;
}

/** `(x)` → `x`, any depth. */
function unwrap(expr: ts.Expression): ts.Expression {
  let e = expr;
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  return e;
}

/** `window` / `globalThis` / `self`, parentheses unwrapped. */
function isGlobalObject(expr: ts.Expression): boolean {
  const e = unwrap(expr);
  return ts.isIdentifier(e) && GLOBAL_OBJECTS.includes(e.text);
}

/** `document`, or `window.document` / `self['document']` etc., parentheses unwrapped. */
function isDocument(expr: ts.Expression): boolean {
  const e = unwrap(expr);
  if (ts.isIdentifier(e)) return e.text === 'document';
  return (ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) && memberName(e) === 'document' && isGlobalObject(e.expression);
}

/** Every name this file binds (variables, parameters, functions, classes, imports): such a name is not the global. */
function boundNames(tree: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  const addBinding = (n: ts.BindingName) => {
    if (ts.isIdentifier(n)) names.add(n.text);
    else for (const el of n.elements) if (!ts.isOmittedExpression(el)) addBinding(el.name);
  };
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) || ts.isParameter(node)) addBinding(node.name);
    else if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isFunctionExpression(node)) && node.name) names.add(node.name.text);
    else if (ts.isImportClause(node) && node.name) names.add(node.name.text);
    else if (ts.isImportSpecifier(node) || ts.isNamespaceImport(node)) names.add(node.name.text);
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return names;
}

/** True when this identifier is a value reference (not a member name, a key, a declaration name or a type). */
function isValueReference(id: ts.Identifier): boolean {
  const p = id.parent;
  if (ts.isPropertyAccessExpression(p) && p.name === id) return false;
  if ((ts.isPropertyAssignment(p) || ts.isPropertySignature(p) || ts.isPropertyDeclaration(p) || ts.isMethodDeclaration(p) || ts.isMethodSignature(p)) && p.name === id) return false;
  if (ts.isJsxAttribute(p) || ts.isQualifiedName(p)) return false;
  return !inTypePosition(id);
}

function networkViolations(files: readonly SourceFile[]): Violation[] {
  const out: Violation[] = [];
  for (const sf of files) {
    for (const spec of specifiersOf(sf)) if (spec === 'next/headers' || spec.startsWith('next/headers/')) out.push({ file: sf.file, detail: `imports '${spec}'` });
    const tree = parse(sf);
    const local = boundNames(tree);
    const visit = (node: ts.Node) => {
      if (ts.isIdentifier(node) && NETWORK_GLOBALS.includes(node.text) && !local.has(node.text) && isValueReference(node)) {
        out.push({ file: sf.file, detail: `references ${node.text}` });
      }
      const member = memberName(node);
      if (member !== null && (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node))) {
        if (NETWORK_GLOBALS.includes(member) && isGlobalObject(node.expression)) out.push({ file: sf.file, detail: `references ${node.getText(tree)}` });
        if (member === 'cookie' && isDocument(node.expression)) out.push({ file: sf.file, detail: `references ${node.getText(tree)}` });
      }
      ts.forEachChild(node, visit);
    };
    visit(tree);
  }
  return out;
}

describe('architecture — no network in the component dirs (Revision 4 A-6)', () => {
  it('the real component dirs make no request and read no cookie or request header', () => {
    const files = NETWORK_SCAN_DIRS.flatMap((d) => walk(d));
    expect(files.length).toBe(NETWORK_SCAN_DIRS.reduce((n, d) => n + EXPECTED_COUNTS[d]!, 0));
    expect(networkViolations(files)).toEqual([]);
  });

  it('positive controls: each shape goes red; a comment, a sentence, another object\'s fetch or a local binding does not', () => {
    const planted: SourceFile[] = [
      { file: 'src/components/roles/RolePicker.tsx', source: "export const a = () => fetch('/api/x');" },
      { file: 'src/components/bulk/BulkBar.tsx', source: "export const b = () => window.fetch('/api/x');\nexport const c = () => globalThis.fetch('/api/x');" },
      { file: 'src/components/people/X.tsx', source: "export const d = new XMLHttpRequest();\nexport const e = new EventSource('/s');\nexport const f = new window.WebSocket('ws://x');" },
      { file: 'src/components/permissions/Y.tsx', source: 'export const g = document.cookie;' },
      { file: 'src/components/ui/Z.tsx', source: "import { cookies } from 'next/headers';\nexport const h = () => import('next/headers');" },
      // b4-final-red L-D2: the four escapes, plus self / bracket / parenthesised forms.
      { file: 'src/components/roles/RoleOption.tsx', source: "export const i = () => (fetch)('/x');\nconst f = fetch;\nexport const j = () => f('/x');" },
      { file: 'src/components/roles/Effective.tsx', source: "export const k = () => self.fetch('/x');\nexport const l = () => self['fetch']('/x');\nexport const m = () => (globalThis)['WebSocket'];" },
      { file: 'src/components/bulk/C.tsx', source: "export const n = document['cookie'];\nexport const o = window.document.cookie;" },
      { file: 'src/components/people/W.tsx', source: 'export const p = [EventSource];' },
      {
        file: 'src/components/ui/Ok.tsx',
        source:
          "// the fetch wrapper navigates; new WebSocket is not used\nexport const s = 'fetch(the list) document.cookie';\nexport const t = (api: { fetch: () => void }) => api.fetch();\nexport const u = (fetch: () => void) => fetch();\nexport type V = typeof WebSocket;\nexport const w = { fetch: 1 };",
      },
    ];
    expect(networkViolations(planted).map((v) => `${v.file} — ${v.detail}`)).toEqual([
      'src/components/roles/RolePicker.tsx — references fetch',
      'src/components/bulk/BulkBar.tsx — references window.fetch',
      'src/components/bulk/BulkBar.tsx — references globalThis.fetch',
      'src/components/people/X.tsx — references XMLHttpRequest',
      'src/components/people/X.tsx — references EventSource',
      'src/components/people/X.tsx — references window.WebSocket',
      'src/components/permissions/Y.tsx — references document.cookie',
      "src/components/ui/Z.tsx — imports 'next/headers'",
      "src/components/ui/Z.tsx — imports 'next/headers'",
      'src/components/roles/RoleOption.tsx — references fetch',
      'src/components/roles/RoleOption.tsx — references fetch',
      'src/components/roles/Effective.tsx — references self.fetch',
      "src/components/roles/Effective.tsx — references self['fetch']",
      "src/components/roles/Effective.tsx — references (globalThis)['WebSocket']",
      "src/components/bulk/C.tsx — references document['cookie']",
      'src/components/bulk/C.tsx — references window.document.cookie',
      'src/components/people/W.tsx — references EventSource',
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// B-3b (b4-architecture.md Revision 5 A-8). G-2: the generated modules import nothing, and each is read by exactly one
// module — the server map by lib/bff/server/surface.ts, the client projection by lib/bff/surface.ts. Tests are held to
// the same rule (they go through the readers), so nothing else learns the generated shape. G-3: no TS/TSX string or
// numeric literal equal to a bulk resource key or to the bulk cap under the bulk-facing dirs; the keys and the cap are
// read from the generated surface, never typed here. Closes b4-architecture.md §5's "no bare 50/10000 in bulk code".
// ---------------------------------------------------------------------------------------------------------------------

const GENERATED_DIR = 'src/generated';
const GENERATED_READERS: Record<string, string> = {
  'src/generated/api-surface.server': 'src/lib/bff/server/surface.ts',
  'src/generated/api-surface.client': 'src/lib/bff/surface.ts',
};
const withoutExtension = (t: string) => t.replace(/\.(ts|tsx|js|mjs)$/, '');

function generatedImportViolations(files: readonly SourceFile[]): Violation[] {
  const out: Violation[] = [];
  for (const sf of files) {
    for (const spec of specifiersOf(sf)) {
      if (under(sf.file, GENERATED_DIR)) {
        out.push({ file: sf.file, detail: `generated modules import nothing: imports '${spec}'` });
        continue;
      }
      const t = withoutExtension(targetOf(sf.file, spec));
      if (!under(t, GENERATED_DIR)) continue;
      if (GENERATED_READERS[t] !== sf.file) out.push({ file: sf.file, detail: `only its one reader imports ${t}: imports '${spec}'` });
    }
  }
  return out;
}

describe('architecture — G-2: the generated surface is read through its two readers only (A-8)', () => {
  it('the real tree (src and test) has no breach, and both generated modules exist', () => {
    expect(walk(GENERATED_DIR).map((f) => f.file)).toEqual(['src/generated/api-surface.client.ts', 'src/generated/api-surface.server.ts']);
    expect(generatedImportViolations([...walk('src'), ...walk('test')])).toEqual([]);
  });

  it('planted controls: a generated module importing, a third reader, a test reading directly, a bad path form all go red', () => {
    const planted: SourceFile[] = [
      { file: 'src/generated/api-surface.client.ts', source: "import type { X } from '../lib/api/users';" },
      { file: 'src/components/bulk/BulkBar.tsx', source: "import { BULK } from '@/generated/api-surface.client';" },
      { file: 'src/lib/bff/surface.ts', source: "import { OPERATIONS } from '@/generated/api-surface.server';" },
      { file: 'src/lib/bff/server/apiClient.ts', source: "import { OPERATIONS } from './../../../generated/api-surface.server.ts';" },
      { file: 'test/contract/x.test.ts', source: "import { BULK } from '../../src/generated/api-surface.client';" },
      { file: 'src/lib/bff/server/surface.ts', source: "import { OPERATIONS } from '@/generated/api-surface.server';\nimport { BULK } from '@/generated/api-surface.client';" },
      { file: 'src/lib/bff/surface.ts', source: "import { BULK } from '@/generated/api-surface.client';" },
    ];
    expect(generatedImportViolations(planted).map((v) => `${v.file} — ${v.detail}`)).toEqual([
      "src/generated/api-surface.client.ts — generated modules import nothing: imports '../lib/api/users'",
      "src/components/bulk/BulkBar.tsx — only its one reader imports src/generated/api-surface.client: imports '@/generated/api-surface.client'",
      "src/lib/bff/surface.ts — only its one reader imports src/generated/api-surface.server: imports '@/generated/api-surface.server'",
      "src/lib/bff/server/apiClient.ts — only its one reader imports src/generated/api-surface.server: imports './../../../generated/api-surface.server.ts'",
      "test/contract/x.test.ts — only its one reader imports src/generated/api-surface.client: imports '../../src/generated/api-surface.client'",
      "src/lib/bff/server/surface.ts — only its one reader imports src/generated/api-surface.client: imports '@/generated/api-surface.client'",
    ]);
  });
});

// Revision 7 step 4.1 (A-18): + src/lib/warehouses (bulk for this family comes later).
// items I-0a RED M-3: + src/lib/{api,auth,format,forms,people,permissions}, which already passed it (src/lib/roles: see
// GUARD_EXEMPT.bulk).
const BULK_LITERAL_DIRS = [
  'src/components',
  'src/app',
  'src/lib/bulk',
  'src/lib/bff',
  'src/lib/warehouses',
  // Items I-1 (Revision 8 R8-3): the item family's logic (`inventory_item` is a bulk key, G-3).
  'src/lib/items',
  // Suppliers S-1 (suppliers-plan.md Revision 0 §1.5, G-3): `supplier` is a bulk key.
  'src/lib/suppliers',
  // Purchase orders PO-1 (purchase-orders-plan.md §1.5, G-3): `purchase_order` is a bulk key.
  'src/lib/purchasing',
  // Customers C-1 (customers-plan.md Revision 1 R1-8): the customer family's logic, scanned like every family's.
  'src/lib/customers',
  // Stock ST-1 (stock-plan.md §3.1, G-3): `inventory_item` and `storage_location` are bulk keys; the movement reads name neither.
  'src/lib/stock',
  // Sales S-1a (sales-plan.md Revision 1c §1c-5 item 9, G-3): the sales family's logic, scanned like every family's.
  'src/lib/sales',
  // Overview O-1: the page's reads.
  'src/lib/overview',
  // Workspace settings: the family's logic.
  'src/lib/settings',
  // Audit log: the record table names bulk types as unquoted keys, never as literals.
  'src/lib/audit',
  // CSV export (G-3): six of the resources a file is asked for under are bulk keys, so none may be typed.
  'src/lib/exports',
  // Ask: its calls.
  'src/lib/ask',
  'src/lib/api',
  'src/lib/auth',
  'src/lib/format',
  'src/lib/forms',
  'src/lib/people',
  'src/lib/permissions',
] as const;
const BULK_LITERAL_EXCLUDED = [FIXTURE_DIR] as const;

function bulkLiteralViolations(files: readonly SourceFile[], keys: readonly string[], cap: number): Violation[] {
  const out: Violation[] = [];
  for (const sf of files) {
    if (!BULK_LITERAL_DIRS.some((d) => under(sf.file, d)) || BULK_LITERAL_EXCLUDED.some((d) => under(sf.file, d))) continue;
    const tree = parse(sf);
    const visit = (node: ts.Node) => {
      const isSpecifier = node.parent && (ts.isImportDeclaration(node.parent) || ts.isExportDeclaration(node.parent) || ts.isExternalModuleReference(node.parent));
      let text: string | null = null;
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) text = node.text;
      else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) text = node.text;
      if (text !== null && !isSpecifier && (keys.includes(text) || text === String(cap))) out.push({ file: sf.file, detail: `literal '${text}'` });
      if (ts.isNumericLiteral(node) && Number(node.text) === cap) out.push({ file: sf.file, detail: `number ${node.getText(tree)}` });
      ts.forEachChild(node, visit);
    };
    visit(tree);
  }
  return out;
}

describe('architecture — G-3: no typed bulk resource key or bulk cap (A-8)', () => {
  const keys = bulkResources();
  const cap = bulkMaxIds();

  // Suppliers S-1 test 13 (suppliers-plan.md Revision 0 §1.5): `supplier` is a bulk key, so lib/suppliers is scanned and
  // a typed 'supplier' there goes red; the real lib/suppliers holds none.
  it("suppliers S-1: lib/suppliers is scanned, holds no 'supplier' literal, and a planted one goes red", () => {
    expect(keys).toContain('supplier');
    const real = walk('src/lib/suppliers');
    expect(real.map((f) => f.file)).toEqual(['src/lib/suppliers/load.ts', 'src/lib/suppliers/results.ts', 'src/lib/suppliers/wired.ts']);
    expect(bulkLiteralViolations(real, keys, cap)).toEqual([]);
    const planted: SourceFile[] = [{ file: 'src/lib/suppliers/load.ts', source: "export const r = 'supplier';" }];
    expect(bulkLiteralViolations(planted, keys, cap).map((v) => `${v.file} — ${v.detail}`)).toEqual(["src/lib/suppliers/load.ts — literal 'supplier'"]);
  });

  // Purchase orders PO-1 test 13 (purchase-orders-plan.md §4 PO-1, §1.5): `purchase_order` is a bulk key, so
  // lib/purchasing is scanned and a typed 'purchase_order' there goes red; the real lib/purchasing holds none. PO-2 added
  // results.ts and wired.ts (Restore purchase order); the planted control now also covers wired.ts.
  it("purchase orders PO-1: lib/purchasing is scanned, holds no 'purchase_order' literal, and a planted one goes red", () => {
    expect(keys).toContain('purchase_order');
    const real = walk('src/lib/purchasing');
    expect(real.map((f) => f.file)).toEqual(['src/lib/purchasing/gates.ts', 'src/lib/purchasing/load.ts', 'src/lib/purchasing/results.ts', 'src/lib/purchasing/wired.ts']);
    expect(bulkLiteralViolations(real, keys, cap)).toEqual([]);
    const planted: SourceFile[] = [
      { file: 'src/lib/purchasing/load.ts', source: "export const r = 'purchase_order';" },
      { file: 'src/lib/purchasing/wired.ts', source: "export const r = 'purchase_order';" },
    ];
    expect(bulkLiteralViolations(planted, keys, cap).map((v) => `${v.file} — ${v.detail}`)).toEqual(["src/lib/purchasing/load.ts — literal 'purchase_order'", "src/lib/purchasing/wired.ts — literal 'purchase_order'"]);
  });

  it('reads a non-empty key set and a cap from the generated surface', () => {
    expect(keys.length).toBeGreaterThan(0);
    expect(cap).toBeGreaterThan(0);
  });

  it('the real bulk-facing dirs hold no such literal (preview fixtures excluded: dev-only, notFound() in production)', () => {
    const files = BULK_LITERAL_DIRS.flatMap((d) => walk(d));
    expect(files.length).toBeGreaterThan(50);
    expect(bulkLiteralViolations(files, keys, cap)).toEqual([]);
  });

  it('planted controls: keys and the cap in every scanned dir go red; the fixtures folder, other dirs and near misses do not', () => {
    const k = keys[0]!;
    const planted: SourceFile[] = [
      { file: 'src/components/preview/x.ts', source: `export const r = '${k}';` },
      { file: `${FIXTURE_DIR}/bulk.ts`, source: `export const r = '${k}';` },
      { file: 'src/app/x.tsx', source: `export const m = ${cap};` },
      { file: 'src/lib/bff/x.ts', source: `export const m = 0x${cap.toString(16)};\nexport const s = '${cap}';` },
      { file: 'src/lib/bulk/x.ts', source: `export const r = \`${k}\`;\nexport const t = (x: string) => \`\${x}${k}\${x}\`;` },
      { file: 'src/components/bulk/y.tsx', source: `export const m = ${cap}.0;` },
      { file: 'src/lib/roles/x.ts', source: `export const r = '${k}';` },
      { file: 'src/components/ui/z.tsx', source: `export const a = '${k}s';\nexport const b = ${cap + 0.5};\nimport y from '${k}';` },
    ];
    expect(bulkLiteralViolations(planted, keys, cap).map((v) => `${v.file} — ${v.detail}`)).toEqual([
      `src/components/preview/x.ts — literal '${k}'`,
      `src/app/x.tsx — number ${cap}`,
      `src/lib/bff/x.ts — number 0x${cap.toString(16)}`,
      `src/lib/bff/x.ts — literal '${cap}'`,
      `src/lib/bulk/x.ts — literal '${k}'`,
      `src/lib/bulk/x.ts — literal '${k}'`,
      `src/components/bulk/y.tsx — number ${cap}.0`,
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// B-3b C2 (b4-architecture.md Revision 5 A-8; b3b-design.md §14). G-4: every lib/bff/server module opens with
// `import 'server-only'`, and nothing reached by import from a 'use client' file reaches lib/bff/server. G-5: the BFF's
// environment variables are named only in lib/bff/server, and ERP_API_BASE_URL is never read there at module scope
// (`next build` loads every route module). G-6 / T-TK (b): no client-reachable module imports the Session type or tokenOf.
// T-TK (c): a server component under src/app passes session-derived props only as clientSessionView(session). G-7: the
// literal backstop also reads src/app and src/lib/bff. T-AL: the server-only test alias lives in the vitest config only.
// ---------------------------------------------------------------------------------------------------------------------


/** `import 'server-only'` is the module's first statement. */
function serverOnlyViolations(files: readonly SourceFile[]): Violation[] {
  const out: Violation[] = [];
  for (const sf of files) {
    if (!under(sf.file, BFF_SERVER_DIR)) continue;
    const first = parse(sf).statements[0];
    const ok = first && ts.isImportDeclaration(first) && !first.importClause && ts.isStringLiteral(first.moduleSpecifier) && first.moduleSpecifier.text === 'server-only';
    if (!ok) out.push({ file: sf.file, detail: "does not open with import 'server-only'" });
  }
  return out;
}

const isUseClient = (sf: SourceFile) => {
  const first = parse(sf).statements[0];
  return !!first && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression) && first.expression.text === 'use client';
};

/** Resolve an import target (`src/x/y`, no extension) to a file in `files`, as the bundler would. */
function resolveIn(byFile: Map<string, SourceFile>, target: string): string | null {
  for (const cand of [target, `${target}.ts`, `${target}.tsx`, `${target}/index.ts`, `${target}/index.tsx`]) if (byFile.has(cand)) return cand;
  return null;
}

/** For each 'use client' file, every file it reaches by import, with the first chain that reached it. */
function clientChains(files: readonly SourceFile[]): string[][] {
  const byFile = new Map(files.map((f) => [f.file, f]));
  const chains: string[][] = [];
  for (const start of files.filter(isUseClient)) {
    const queue: string[][] = [[start.file]];
    const seen = new Set([start.file]);
    while (queue.length) {
      const chain = queue.shift()!;
      const sf = byFile.get(chain[chain.length - 1]!)!;
      for (const spec of specifiersOf(sf)) {
        const t = targetOf(sf.file, spec);
        if (t.startsWith('pkg:')) continue;
        const hit = resolveIn(byFile, withoutExtension(t));
        if (!hit || seen.has(hit)) continue;
        seen.add(hit);
        chains.push([...chain, hit]);
        queue.push([...chain, hit]);
      }
    }
  }
  return chains;
}

/** Every file reachable from some 'use client' file. */
const clientReachable = (files: readonly SourceFile[]) => new Set(clientChains(files).map((c) => c[c.length - 1]!));

function clientReachesServerViolations(files: readonly SourceFile[]): Violation[] {
  const out: Violation[] = [];
  for (const chain of clientChains(files)) {
    const file = chain[chain.length - 1]!;
    if (under(file, BFF_SERVER_DIR)) out.push({ file: chain[0]!, detail: `reaches ${file} via ${chain.join(' → ')}` });
  }
  return out;
}

/** T-TK (b) / G-6: a client-reachable module (or a 'use client' file) imports `Session` or `tokenOf` from the session module. */
function sessionImportViolations(files: readonly SourceFile[]): Violation[] {
  const reach = clientReachable(files);
  const out: Violation[] = [];
  for (const sf of files) {
    if (!isUseClient(sf) && !reach.has(sf.file)) continue;
    for (const st of parse(sf).statements) {
      if (!(ts.isImportDeclaration(st) || ts.isExportDeclaration(st)) || !st.moduleSpecifier || !ts.isStringLiteral(st.moduleSpecifier)) continue;
      if (withoutExtension(targetOf(sf.file, st.moduleSpecifier.text)) !== `${BFF_SERVER_DIR}/session`) continue;
      const names: string[] = [];
      if (ts.isImportDeclaration(st)) {
        const b = st.importClause?.namedBindings;
        if (b && ts.isNamedImports(b)) for (const e of b.elements) names.push((e.propertyName ?? e.name).text);
        if (b && ts.isNamespaceImport(b)) names.push('*');
      } else if (st.exportClause && ts.isNamedExports(st.exportClause)) for (const e of st.exportClause.elements) names.push((e.propertyName ?? e.name).text);
      else names.push('*');
      for (const n of names) if (n === 'Session' || n === 'tokenOf' || n === '*') out.push({ file: sf.file, detail: `client-reachable import of ${n}` });
    }
  }
  return out;
}

const BFF_ENV = ['ERP_API_BASE_URL', 'BFF_SESSION_KEY', 'APP_PUBLIC_ORIGIN', 'BFF_CLIENT_IP_SOURCE', 'BFF_API_IP_KEY', 'BFF_API_IP_KEYS'];

const insideFunction = (node: ts.Node) => {
  for (let p: ts.Node | undefined = node.parent; p; p = p.parent) if (ts.isFunctionLike(p)) return true;
  return false;
};

/** G-5: the BFF's variables are named only in lib/bff/server; there, ERP_API_BASE_URL only inside a function body. */
function envViolations(files: readonly SourceFile[]): Violation[] {
  const out: Violation[] = [];
  for (const sf of files) {
    const inServer = under(sf.file, BFF_SERVER_DIR);
    const visit = (node: ts.Node) => {
      const text = ts.isIdentifier(node) || ts.isStringLiteralLike(node) ? node.text : null;
      if (text !== null && BFF_ENV.includes(text)) {
        if (!inServer) out.push({ file: sf.file, detail: `names ${text} outside ${BFF_SERVER_DIR}` });
        else if (text === 'ERP_API_BASE_URL' && !insideFunction(node)) out.push({ file: sf.file, detail: 'reads ERP_API_BASE_URL at module scope' });
      }
      ts.forEachChild(node, visit);
    };
    visit(parse(sf));
  }
  return out;
}

/**
 * T-TK (c): in a server file under src/app, an identifier bound to the session — `readSession(…)` / `unsealSession(…)`,
 * or the `session` member destructured from `currentViewer()` — may reach a JSX prop only as `clientSessionView(<it>)`,
 * or as `<it>.workspaceTyped`: the one named exception, the workspace name the person typed, which the top bar shows
 * (bff-auth-note.md §9, D14; deviation D-9, TO CONFIRM — SEC). `tokenOf(…)` never reaches JSX.
 */
function sessionPropViolations(files: readonly SourceFile[]): Violation[] {
  const out: Violation[] = [];
  for (const sf of files) {
    if (!under(sf.file, 'src/app') || isUseClient(sf)) continue;
    const tree = parse(sf);
    const bound = new Set<string>();
    const collect = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && node.initializer && /\b(readSession|unsealSession|currentViewer)\s*\(/.test(node.initializer.getText(tree))) {
        if (ts.isIdentifier(node.name)) bound.add(node.name.text);
        else if (ts.isObjectBindingPattern(node.name)) {
          for (const el of node.name.elements) {
            const key = el.propertyName && ts.isIdentifier(el.propertyName) ? el.propertyName.text : ts.isIdentifier(el.name) ? el.name.text : '';
            if (key === 'session' && ts.isIdentifier(el.name)) bound.add(el.name.text);
          }
        }
      }
      ts.forEachChild(node, collect);
    };
    collect(tree);
    const mentions = (e: ts.Node): boolean => {
      let hit = false;
      const v = (n: ts.Node) => {
        if (ts.isIdentifier(n) && (bound.has(n.text) || n.text === 'tokenOf')) hit = true;
        ts.forEachChild(n, v);
      };
      v(e);
      return hit;
    };
    const isBound = (e: ts.Node) => ts.isIdentifier(e) && bound.has(e.text);
    const allowed = (e: ts.Expression) =>
      (ts.isCallExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === 'clientSessionView' && e.arguments.length === 1 && isBound(e.arguments[0]!)) ||
      (ts.isPropertyAccessExpression(e) && isBound(e.expression) && e.name.text === 'workspaceTyped');
    const visit = (node: ts.Node) => {
      if (ts.isJsxAttribute(node) && node.initializer && ts.isJsxExpression(node.initializer) && node.initializer.expression) {
        const e = node.initializer.expression;
        if (mentions(e) && !allowed(e)) out.push({ file: sf.file, detail: `prop ${node.name.getText(tree)}={${e.getText(tree)}}` });
      }
      if (ts.isJsxSpreadAttribute(node) && mentions(node.expression) && !allowed(node.expression)) out.push({ file: sf.file, detail: `spread {...${node.expression.getText(tree)}}` });
      ts.forEachChild(node, visit);
    };
    visit(tree);
  }
  return out;
}

describe('architecture — G-4: lib/bff/server is server-only and unreachable from client code (A-8)', () => {
  it('the real tree: every lib/bff/server module opens with the import, and no client file reaches the folder', () => {
    expect(walk(BFF_SERVER_DIR).length).toBeGreaterThan(0);
    expect(serverOnlyViolations(walk('src'))).toEqual([]);
    expect(clientReachesServerViolations(walk('src'))).toEqual([]);
  });

  it('planted controls: a server module without the import, and a client file reaching the folder directly or through a hop, go red', () => {
    const planted: SourceFile[] = [
      { file: 'src/lib/bff/server/x.ts', source: "import { a } from './y';\nexport const b = a;" },
      { file: 'src/lib/bff/server/y.ts', source: "import 'server-only';\nexport const a = 1;" },
      { file: 'src/lib/bff/server/z.ts', source: "import type { S } from './y';\nimport 'server-only';" },
      { file: 'src/app/A.tsx', source: "'use client';\nimport { a } from '@/lib/bff/server/y';" },
      { file: 'src/app/B.tsx', source: "'use client';\nimport { h } from '../lib/hop';" },
      { file: 'src/lib/hop.ts', source: "export { a as h } from './bff/server/y';" },
      { file: 'src/app/C.tsx', source: "import { a } from '@/lib/bff/server/y';\nexport const c = a;" },
    ];
    expect(serverOnlyViolations(planted).map((v) => `${v.file} — ${v.detail}`)).toEqual([
      "src/lib/bff/server/x.ts — does not open with import 'server-only'",
      "src/lib/bff/server/z.ts — does not open with import 'server-only'",
    ]);
    expect(clientReachesServerViolations(planted).map((v) => v.detail).sort()).toEqual([
      'reaches src/lib/bff/server/y.ts via src/app/A.tsx → src/lib/bff/server/y.ts',
      'reaches src/lib/bff/server/y.ts via src/app/B.tsx → src/lib/hop.ts → src/lib/bff/server/y.ts',
    ]);
  });
});

describe('architecture — G-5: the BFF environment is read only in lib/bff/server, the API base never at module scope (A-8)', () => {
  it('the real tree has no breach', () => {
    expect(envViolations(walk('src'))).toEqual([]);
  });

  it('planted controls: a module-scope base read in lib/bff/server and any mention outside it go red', () => {
    const planted: SourceFile[] = [
      { file: 'src/lib/bff/server/x.ts', source: 'export const base = process.env.ERP_API_BASE_URL;' },
      { file: 'src/lib/bff/server/y.ts', source: "const { ERP_API_BASE_URL } = process.env;\nexport const k = () => process.env['BFF_SESSION_KEY'];" },
      { file: 'src/lib/bff/server/ok.ts', source: 'export const base = () => process.env.ERP_API_BASE_URL;\nexport const o = process.env.APP_PUBLIC_ORIGIN;' },
      { file: 'src/lib/bff/transport.ts', source: "export const k = process.env['BFF_SESSION_KEY'];" },
      { file: 'src/app/page.tsx', source: 'export const f = () => process.env.BFF_CLIENT_IP_SOURCE;' },
    ];
    expect(envViolations(planted).map((v) => `${v.file} — ${v.detail}`)).toEqual([
      'src/lib/bff/server/x.ts — reads ERP_API_BASE_URL at module scope',
      'src/lib/bff/server/y.ts — reads ERP_API_BASE_URL at module scope',
      'src/lib/bff/transport.ts — names BFF_SESSION_KEY outside src/lib/bff/server',
      'src/app/page.tsx — names BFF_CLIENT_IP_SOURCE outside src/lib/bff/server',
    ]);
  });
});

describe('architecture — G-6 / T-TK (b): no client-reachable import of Session or tokenOf (A-8)', () => {
  it('the real tree has no breach', () => {
    expect(sessionImportViolations(walk('src'))).toEqual([]);
  });

  it('planted controls: a client file importing tokenOf, a type-only Session import, and a reached helper re-exporting it go red', () => {
    const planted: SourceFile[] = [
      { file: 'src/app/A.tsx', source: "'use client';\nimport { tokenOf } from '@/lib/bff/server/session';" },
      { file: 'src/app/B.tsx', source: "'use client';\nimport type { Session } from '../lib/bff/server/session';\nimport { h } from '@/lib/hop';" },
      { file: 'src/lib/hop.ts', source: "export { tokenOf as h } from './bff/server/session';" },
      { file: 'src/lib/bff/server/session.ts', source: "import 'server-only';\nexport const tokenOf = 1;" },
      { file: 'src/app/page.tsx', source: "import { tokenOf } from '@/lib/bff/server/session';" },
    ];
    expect(sessionImportViolations(planted).map((v) => `${v.file} — ${v.detail}`)).toEqual([
      'src/app/A.tsx — client-reachable import of tokenOf',
      'src/app/B.tsx — client-reachable import of Session',
      'src/lib/hop.ts — client-reachable import of tokenOf',
    ]);
  });
});

describe('architecture — T-TK (c): a server component passes the session only as clientSessionView(session)', () => {
  it('the real src/app server files have no breach', () => {
    expect(sessionPropViolations(walk('src/app'))).toEqual([]);
  });

  it('planted controls: the session, a session field, a spread and tokenOf go red; clientSessionView(session) does not', () => {
    const planted: SourceFile[] = [
      {
        file: 'src/app/(app)/layout.tsx',
        source: [
          'export default async function L() {',
          '  const session = await readSession(v);',
          '  return (<>',
          '    <P a={session} />',
          '    <P b={session.tz} />',
          '    <P {...session} />',
          '    <P c={tokenOf(other)} />',
          '    <P ok={clientSessionView(session)} />',
          '    <P {...clientSessionView(session)} />',
          '  </>);',
          '}',
        ].join('\n'),
      },
    ];
    expect(sessionPropViolations(planted).map((v) => v.detail)).toEqual(['prop a={session}', 'prop b={session.tz}', 'spread {...session}', 'prop c={tokenOf(other)}']);
    const destructured: SourceFile[] = [
      {
        file: 'src/app/(app)/layout.tsx',
        source: [
          'export default async function L() {',
          '  const { session: s, viewer } = await currentViewer();',
          '  return (<>',
          '    <P a={s} />',
          '    <P b={{ x: s.sid }} />',
          '    <P w={s.workspaceTyped} />',
          '    <P v={viewer} />',
          '    <P ok={clientSessionView(s)} />',
          '  </>);',
          '}',
        ].join('\n'),
      },
    ];
    expect(sessionPropViolations(destructured).map((v) => v.detail)).toEqual(['prop a={s}', 'prop b={{ x: s.sid }}']);
  });
});

describe('architecture — G-7: the literal backstop reads src/app and src/lib/bff (A-8)', () => {
  it('both are in LITERAL_SCAN_DIRS, and their real files hold no served-code or role-name literal', () => {
    expect(LITERAL_SCAN_DIRS).toEqual(expect.arrayContaining(['src/app', 'src/lib/bff']));
    expect(literalViolations([...walk('src/app'), ...walk('src/lib/bff')], builtInRoleNames())).toEqual([]);
  });

  it("planted controls: 'user_role.x' in src/app and 'owner' in src/lib/bff go red", () => {
    const planted: SourceFile[] = [
      { file: 'src/app/x.tsx', source: "export const c = 'user_role.x';" },
      { file: 'src/lib/bff/x.ts', source: "export const r = 'owner';" },
    ];
    expect(literalViolations(planted, builtInRoleNames()).map((v) => `${v.file} — ${v.detail}`)).toEqual(["src/app/x.tsx — literal 'user_role.x'", "src/lib/bff/x.ts — literal 'owner'"]);
  });
});

describe('architecture — T-AL: the server-only alias is a test-only setting', () => {
  it('vitest aliases server-only to its empty module; next.config.ts and src do not', () => {
    const vitest = readFileSync(path.join(ROOT, 'vitest.config.mts'), 'utf8');
    expect(vitest).toMatch(/'server-only':\s*'next\/dist\/compiled\/server-only\/empty\.js'/);
    expect(readFileSync(path.join(ROOT, 'next.config.ts'), 'utf8')).not.toMatch(/server-only/);
    for (const sf of walk('src')) expect(sf.source, sf.file).not.toMatch(/compiled\/server-only/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// B-3b C3 (A-8 G-1): network access only in the two fetch modules — the browser's in lib/bff/transport.ts, the server's in
// lib/bff/server/apiClient.ts — over the whole of src, and no Node HTTP client imported anywhere else.
// ---------------------------------------------------------------------------------------------------------------------

const FETCH_HOMES = ['src/lib/bff/transport.ts', 'src/lib/bff/server/apiClient.ts'];
const HTTP_PACKAGES = ['undici', 'http', 'https', 'node:http', 'node:https'];

function fetchHomeViolations(files: readonly SourceFile[]): Violation[] {
  const out: Violation[] = [];
  for (const sf of files) {
    if (FETCH_HOMES.includes(sf.file)) continue;
    for (const spec of specifiersOf(sf)) if (HTTP_PACKAGES.some((p) => spec === p || spec.startsWith(`${p}/`))) out.push({ file: sf.file, detail: `imports '${spec}'` });
    const tree = parse(sf);
    const local = boundNames(tree);
    const visit = (node: ts.Node) => {
      if (ts.isIdentifier(node) && NETWORK_GLOBALS.includes(node.text) && !local.has(node.text) && isValueReference(node)) out.push({ file: sf.file, detail: `references ${node.text}` });
      const member = memberName(node);
      if (member !== null && (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && NETWORK_GLOBALS.includes(member) && isGlobalObject(node.expression)) {
        out.push({ file: sf.file, detail: `references ${node.getText(tree)}` });
      }
      ts.forEachChild(node, visit);
    };
    visit(tree);
  }
  return out;
}

describe('architecture — G-1: network access only in the two fetch modules (A-8)', () => {
  it('the real tree: both homes exist and use fetch; nothing else does', () => {
    for (const f of FETCH_HOMES) expect(readFileSync(path.join(ROOT, f), 'utf8')).toMatch(/\bfetch\(/);
    expect(fetchHomeViolations(walk('src'))).toEqual([]);
  });

  it('planted controls: fetch in a wired module, an RSC, a client route; XMLHttpRequest; node:http; undici — all red; the homes are not', () => {
    const planted: SourceFile[] = [
      { file: 'src/lib/people/wired.ts', source: "export const a = () => fetch('/bff/api/users');" },
      { file: 'src/app/(app)/page.tsx', source: "export default async function P() { await globalThis.fetch('http://x'); }" },
      { file: 'src/app/(auth)/login/LoginRoute.tsx', source: "'use client';\nexport const x = new XMLHttpRequest();" },
      { file: 'src/lib/bff/apiCall.ts', source: "import { request } from 'node:http';\nimport { Pool } from 'undici';" },
      { file: 'src/lib/bff/transport.ts', source: "export const t = () => fetch('/bff/x');" },
      { file: 'src/lib/bff/server/apiClient.ts', source: "export const t = () => fetch('http://127.0.0.1');" },
    ];
    expect(fetchHomeViolations(planted).map((v) => `${v.file} — ${v.detail}`)).toEqual([
      'src/lib/people/wired.ts — references fetch',
      'src/app/(app)/page.tsx — references globalThis.fetch',
      'src/app/(auth)/login/LoginRoute.tsx — references XMLHttpRequest',
      "src/lib/bff/apiCall.ts — imports 'node:http'",
      "src/lib/bff/apiCall.ts — imports 'undici'",
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// B-3b follow-up C-1 (G-F2, design b3b-followup §1 + RED L-2): a form submitted before hydration, or with JavaScript off,
// goes out natively. As a GET it puts every named field — a password included — in the address bar, history and request
// logs. So every <form> under src states method="post" literally and has no action (the default, the current URL, keeps
// the query string and stays off (app) paths); nothing may override the method or target per button (formMethod,
// formAction) or the encoding (encType); and next/form, which submits as GET, is not imported. Attribute names are
// compared case-insensitively. Limits: a form built with createElement, or a method given through an expression, is not
// read as post — the first evades the guard, the second is refused.
// ---------------------------------------------------------------------------------------------------------------------

const FORM_ONLY_FORBIDDEN = ['action', 'enctype'];
const ANY_ELEMENT_FORBIDDEN = ['formmethod', 'formaction'];

function formMethodViolations(files: readonly SourceFile[]): Violation[] {
  const out: Violation[] = [];
  for (const sf of files) {
    for (const spec of specifiersOf(sf)) if (spec === 'next/form') out.push({ file: sf.file, detail: "imports 'next/form'" });
    if (!sf.file.endsWith('.tsx')) continue;
    const tree = parse(sf);
    const visit = (node: ts.Node) => {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const tag = node.tagName.getText(tree);
        const isForm = tag === 'form';
        let method: string | null = null;
        for (const attr of node.attributes.properties) {
          if (ts.isJsxSpreadAttribute(attr)) {
            if (isForm) out.push({ file: sf.file, detail: 'spreads attributes onto <form>' });
            continue;
          }
          const name = attr.name.getText(tree);
          const lower = name.toLowerCase();
          if (ANY_ELEMENT_FORBIDDEN.includes(lower)) out.push({ file: sf.file, detail: `${name} on <${tag}>` });
          if (!isForm) continue;
          if (FORM_ONLY_FORBIDDEN.includes(lower)) out.push({ file: sf.file, detail: `${name} on <form>` });
          if (lower === 'method') method = attr.initializer && ts.isStringLiteral(attr.initializer) ? attr.initializer.text : '(not a literal)';
        }
        if (isForm && method !== 'post') out.push({ file: sf.file, detail: method === null ? '<form> without method="post"' : `<form> with method ${method}` });
      }
      ts.forEachChild(node, visit);
    };
    visit(tree);
  }
  return out;
}

describe('architecture — G-F2: every form posts, to its own page (b3b-followup C-1)', () => {
  it('the real tree has no breach, and the guard reads the four credential forms', () => {
    const files = walk('src');
    expect(formMethodViolations(files)).toEqual([]);
    const withForm = files.filter((sf) => /<form\b/.test(sf.source)).map((sf) => sf.file);
    expect(withForm).toEqual([
      // Audit log's filters (G-F2 row): the kind of event is a <form> (Enter shows it); it posts to its own page.
      'src/app/(app)/admin/audit-log/AuditLogList.tsx',
      // Workspace settings (G-F2 row): the display-name form posts to its own page.
      'src/app/(app)/admin/settings/WorkspaceNameForm.tsx',
      // Stock ST-3a-2 (G-F2 row): Count's dialog is a <form>; it posts to its own page.
      'src/app/(app)/stock/CountDialog.tsx',
      // Stock ST-3b: the location choice is a <form> too (Enter goes on to the count); it posts to its own page.
      'src/app/(app)/stock/CountLocationChoices.tsx',
      // Stock ST-3c-2 (G-F2 row): Move's form; it posts to its own page.
      'src/app/(app)/stock/MoveDialog.tsx',
      // Ask: the question; it posts to its own page, so a question sent without our script never lands in the address.
      'src/components/ask/AskPanel.tsx',
      'src/components/auth/ChangePasswordForm.tsx',
      'src/components/auth/ForgotPasswordForm.tsx',
      'src/components/auth/ResetPasswordForm.tsx',
      'src/components/auth/SignInCard.tsx',
      // Customers C-5a (G-F2 row; customers-plan-c4c5.md Revision 0 J-8): Add address's dialog.
      'src/components/customers/AddAddressForm.tsx',
      // Customers C-4a (G-F2 row; customers-plan-c4c5.md Revision 0 I-11): Add contact's dialog.
      'src/components/customers/AddContactForm.tsx',
      // Customers C-5a (G-F2 row): Edit address's dialog.
      'src/components/customers/AddressForm.tsx',
      // Customers C-4a (G-F2 row): Edit contact's dialog.
      'src/components/customers/ContactForm.tsx',
      // Customers C-3 (G-F2 row; customers-plan.md Revision 1 R1-8): New customer's form.
      'src/components/customers/CustomerCreateForm.tsx',
      // Customers C-2a (G-F2 row; customers-plan.md Revision 1 R1-8): the customer page's editor.
      'src/components/customers/CustomerForm.tsx',
      // Items I-1 (G-F2 row): the item page's editor.
      // Items I-2 (G-F2 row): the create page's form.
      'src/components/items/ItemCreateForm.tsx',
      'src/components/items/ItemForm.tsx',
      // Edit person (rename only; G-F2 row): the person page's Name form posts to its own page.
      // Add person commit C (G-F2 row): the create page's form posts to its own page.
      'src/components/people/PersonCreateForm.tsx',
      'src/components/people/PersonNameForm.tsx',
      // New role (G-F2 row): the create page's form posts to its own page.
      'src/components/permissions/RoleCreateForm.tsx',
      // Roles (G-F2 row): the role page's Name and Description form posts to its own page.
      'src/components/permissions/RoleDetailsForm.tsx',
      // Purchase orders PO-5 (G-F2 row; plan M-9's form-attribute mechanism): the new line row's form, in its last cell;
      // the row's fields join it with the `form` attribute, which this guard does not forbid.
      'src/components/purchasing/AddLineRow.tsx',
      // Purchase orders PO-4b (G-F2 row; R10-6): each live line's edit row's form, in its last cell, as Add line's.
      'src/components/purchasing/EditLineRow.tsx',
      // Purchase orders PO-3 (G-F2 row): the create page's form (its supplier dialog is a sibling after it, never in it).
      'src/components/purchasing/NewOrderForm.tsx',
      // Purchase orders PO-4a (G-F2 row): the draft header's editor.
      'src/components/purchasing/OrderHeaderForm.tsx',
      // Purchase orders GR-2 (G-F2 row): the receive page's form (its confirm dialog is a sibling after it, never in it).
      'src/components/purchasing/ReceiveForm.tsx',
      // Sales S-4b1 (G-F2 row; R10-6): the new line row's form, in its last cell; its fields join by `form`, and its item
      // dialog sits in the Item cell, never in the form.
      'src/components/sales/AddSalesLineRow.tsx',
      // Credit without a return (G-F2 row): the form on its own page (its confirm dialog is a sibling after it, never in it).
      'src/components/sales/CreditWithoutReturnForm.tsx',
      // Sales S-4b1 (G-F2 row; R10-6): each live draft line's edit row's form, in its last cell, as Add line's.
      'src/components/sales/EditSalesLineRow.tsx',
      // Sales S-1b (G-F2 row): the Ship form (its confirm dialog is a sibling after it, never in it).
      'src/components/sales/FulfilForm.tsx',
      // Sales S-3 (G-F2 row): the create page's form (its customer dialog is a sibling after it, never in it).
      'src/components/sales/NewSalesOrderForm.tsx',
      // Sales S-4a (G-F2 row): the draft order's header editor (its customer dialog is a sibling after it, never in it).
      'src/components/sales/OrderHeaderForm.tsx',
      // Credit family F-3b (G-F2 row): the Record return form, on its own page (posts to it; its confirm dialog is a sibling after it, never in it).
      'src/components/sales/RecordReturnForm.tsx',
      // Suppliers S-5 (G-F2 row): Add to catalogue's dialog is a <form> (its item list sits before it, never in it).
      'src/components/suppliers/AddEntryForm.tsx',
      // Suppliers S-4 (G-F2 row): the catalogue entry's Edit dialog is a <form>, so it joins here.
      'src/components/suppliers/EntryForm.tsx',
      // Suppliers S-2 (G-F2 row): the create page's form.
      'src/components/suppliers/SupplierCreateForm.tsx',
      // Suppliers S-1 (G-F2 row): the supplier page's editor.
      'src/components/suppliers/SupplierForm.tsx',
      // Revision 7 step 4.1 (A-19 G-F2 row): the warehouse page's editor.
      // Revision 7 step 4.3: the create page's form.
      // Revision 7 step 4.4 (R3-7 "Silent", G-F2 row): the code-only Edit location dialog is a <form>, so it joins here.
      // Revision 7 step 4.5 (G-F2 row): the Add location dialog is a <form>, so it joins here (KindField.tsx is a field, no form).
      'src/components/warehouses/AddLocationForm.tsx',
      'src/components/warehouses/LocationForm.tsx',
      'src/components/warehouses/WarehouseCreateForm.tsx',
      'src/components/warehouses/WarehouseForm.tsx',
    ]);
  });

  it('planted controls: no method, an action, an encType, a button formMethod, next/form — each red on its own; a post form is not', () => {
    const planted: SourceFile[] = [
      { file: 'src/components/a/NoMethod.tsx', source: 'export const A = () => <form onSubmit={f}><input name="p" /></form>;' },
      { file: 'src/components/a/Action.tsx', source: 'export const B = () => <form method="post" action="/elsewhere"></form>;' },
      { file: 'src/components/a/EncType.tsx', source: 'export const C = () => <form method="post" encType="multipart/form-data"></form>;' },
      { file: 'src/components/a/Button.tsx', source: 'export const D = () => <form method="post"><button formMethod="get">Go</button></form>;' },
      { file: 'src/app/x/page.tsx', source: "import Form from 'next/form';\nexport const E = () => null;" },
      { file: 'src/components/a/Ok.tsx', source: 'export const F = () => <form method="post" onSubmit={f} noValidate><button type="submit">Go</button></form>;' },
      // PO-5 (plan M-9): a field outside its form, joined by the `form` attribute, to a post form with no action — not a breach.
      { file: 'src/components/a/FormAttribute.tsx', source: 'export const G = () => <tr><td><input name="q" form="f1" /></td><td><form id="f1" method="post" onSubmit={f}><button type="submit">Go</button></form></td></tr>;' },
      // PO-5 (po-5-arch.md (a)): a per-control override is red wherever the control sits — here outside its form, joined by `form`.
      { file: 'src/components/a/FormAttributeOverride.tsx', source: 'export const H = () => <tr><td><input name="q" form="f1" /><button type="submit" form="f1" formMethod="get">Go</button></td><td><form id="f1" method="post" onSubmit={f}></form></td></tr>;' },
    ];
    expect(formMethodViolations(planted).map((v) => `${v.file} — ${v.detail}`)).toEqual([
      'src/components/a/NoMethod.tsx — <form> without method="post"',
      'src/components/a/Action.tsx — action on <form>',
      'src/components/a/EncType.tsx — encType on <form>',
      'src/components/a/Button.tsx — formMethod on <button>',
      "src/app/x/page.tsx — imports 'next/form'",
      'src/components/a/FormAttributeOverride.tsx — formMethod on <button>',
    ]);
  });

  it('planted controls: a GET or computed method, formAction, a spread on the form, and lowercase spellings go red', () => {
    const planted: SourceFile[] = [
      { file: 'src/components/b/Get.tsx', source: 'export const A = () => <form method="get"></form>;' },
      { file: 'src/components/b/Computed.tsx', source: 'export const B = () => <form method={m}></form>;' },
      { file: 'src/components/b/FormAction.tsx', source: 'export const C = () => <form method="post"><input type="submit" formAction="/x" /></form>;' },
      { file: 'src/components/b/Spread.tsx', source: 'export const D = (p: P) => <form method="post" {...p}></form>;' },
      { file: 'src/components/b/Lower.tsx', source: 'export const E = () => <form method="post" enctype="text/plain"><button formmethod="get" /></form>;' },
    ];
    expect(formMethodViolations(planted).map((v) => `${v.file} — ${v.detail}`)).toEqual([
      'src/components/b/Get.tsx — <form> with method get',
      'src/components/b/Computed.tsx — <form> with method (not a literal)',
      'src/components/b/FormAction.tsx — formAction on <input>',
      'src/components/b/Spread.tsx — spreads attributes onto <form>',
      'src/components/b/Lower.tsx — enctype on <form>',
      'src/components/b/Lower.tsx — formmethod on <button>',
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// B-3b follow-up C-5b (RED M-1, narrow): components never join copy (ux-confirm-b4.md §4). The ST-5 heading and body as one
// sentence pair is `PAGE_STATES.notFoundInline`; no template literal under src may rebuild it from the two keys. Scope is
// src only (final-red I-2): test/roles/RolePicker.test.tsx joins them on purpose, to pin notFoundInline's equality.
// ---------------------------------------------------------------------------------------------------------------------

const NOT_FOUND_PARTS = ['PAGE_STATES.notFoundHeading', 'PAGE_STATES.notFoundBody'];

function notFoundJoinViolations(files: readonly SourceFile[]): Violation[] {
  const out: Violation[] = [];
  for (const sf of files) {
    const tree = parse(sf);
    const visit = (node: ts.Node) => {
      if (ts.isTemplateExpression(node)) {
        const refs = node.templateSpans.map((span) => span.expression.getText(tree).replace(/\s+/g, ''));
        if (NOT_FOUND_PARTS.every((p) => refs.includes(p))) out.push({ file: sf.file, detail: `joins the ST-5 heading and body at line ${tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1}` });
      }
      ts.forEachChild(node, visit);
    };
    visit(tree);
  }
  return out;
}

describe('architecture — C-5b: the ST-5 sentence pair comes from notFoundInline, never a join (b3b-followup)', () => {
  it('the real src tree has no join', () => {
    expect(notFoundJoinViolations(walk('src'))).toEqual([]);
  });

  it('planted controls: the join goes red; one key alone, or notFoundInline, does not', () => {
    const planted: SourceFile[] = [
      { file: 'src/components/x/A.tsx', source: 'export const a = `${PAGE_STATES.notFoundHeading} ${PAGE_STATES.notFoundBody}`;' },
      { file: 'src/components/x/B.tsx', source: 'export const b = `${PAGE_STATES.notFoundHeading} more`;\nexport const c = PAGE_STATES.notFoundInline;' },
    ];
    expect(notFoundJoinViolations(planted).map((v) => `${v.file} — ${v.detail}`)).toEqual(['src/components/x/A.tsx — joins the ST-5 heading and body at line 1']);
  });
});

// Revision 6 A-14, G-8 (c10-final-red M-2): the frame's session id reaches only the account-page route. Every other
// authenticated browser call goes through useApiCaller(), which handles a 401 and a 409; a hand-rolled bffFetch with the
// sid would skip that. The identifier `useSessionId` may appear only in BffProvider.tsx and under src/app/(app)/account/.

const SESSION_ID_HOME = 'src/app/(app)/BffProvider.tsx';
const SESSION_ID_CONSUMERS = 'src/app/(app)/account/';

function sessionIdViolations(files: readonly SourceFile[]): Violation[] {
  const out: Violation[] = [];
  for (const sf of files) {
    if (sf.file === SESSION_ID_HOME || sf.file.startsWith(SESSION_ID_CONSUMERS)) continue;
    const tree = parse(sf);
    const visit = (node: ts.Node) => {
      if ((ts.isIdentifier(node) && node.text === 'useSessionId') || (ts.isStringLiteralLike(node) && node.text === 'useSessionId')) {
        out.push({ file: sf.file, detail: `names useSessionId at line ${tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1}` });
      }
      ts.forEachChild(node, visit);
    };
    visit(tree);
  }
  return out;
}

describe('architecture — G-8: the session id reaches only the account-page route (Revision 6 A-14)', () => {
  it('the real src tree has no breach, and the accessor and its one consumer exist', () => {
    const files = walk('src');
    expect(sessionIdViolations(files)).toEqual([]);
    const named = files.filter((f) => /\buseSessionId\b/.test(f.source)).map((f) => f.file);
    expect(named).toContain(SESSION_ID_HOME);
    expect(named.some((f) => f.startsWith(SESSION_ID_CONSUMERS))).toBe(true);
  });

  it('planted controls: a use in an (app) page, the shell, a component or lib goes red; the home and an account route do not', () => {
    const planted: SourceFile[] = [
      { file: 'src/app/(app)/x.tsx', source: "import { useSessionId } from './BffProvider';\nexport const X = () => useSessionId();" },
      { file: 'src/app/(app)/AppShell.tsx', source: "import { useSessionId as sid } from './BffProvider';" },
      { file: 'src/components/people/Y.tsx', source: 'export const y = (m: { useSessionId: () => string }) => m.useSessionId();' },
      { file: 'src/lib/bff/z.ts', source: "export const k = 'useSessionId';" },
      { file: 'src/app/(app)/BffProvider.tsx', source: 'export function useSessionId() { return "s"; }' },
      { file: 'src/app/(app)/account/password/R.tsx', source: "import { useSessionId } from '../../BffProvider';\nexport const R = () => useSessionId();" },
    ];
    expect(sessionIdViolations(planted).map((v) => `${v.file} — ${v.detail}`)).toEqual([
      'src/app/(app)/x.tsx — names useSessionId at line 1',
      'src/app/(app)/x.tsx — names useSessionId at line 2',
      'src/app/(app)/AppShell.tsx — names useSessionId at line 1',
      'src/components/people/Y.tsx — names useSessionId at line 1',
      'src/components/people/Y.tsx — names useSessionId at line 1',
      'src/lib/bff/z.ts — names useSessionId at line 1',
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// FE-R2 (a): the pick screen's trigger — twin of the backend's OwedAmendmentTripwireTest::noFrontendShipsWithoutThePickRouteCarry
// ---------------------------------------------------------------------------------------------------------------------
// V2-S-1b clause 5's FRONTEND half and B1N-12's screen (owner ruling R8, 2026-09-22; trigger re-anchored by the owner on
// 2026-11-03, docs/design/fe-merge-r8-ruling.md, to-do 2; docs/design/frontend-residuals.md FE-R2). The backend check runs
// only when this app reaches main; this twin runs on every frontend gate, so the trigger fires on the commit that crosses
// it. Same antecedents and the same four consequents, ported line for line (keep the two in step — a change to one is a
// change to both):
//   every page.{tsx,ts,jsx,js} under src/app gets the URL Next.js serves a static-segment page at (pageUrl). Antecedent (a): some page's URL
//   is /sales-orders or below. Antecedent (b): CreateFulfilment or GetPickList is named in a file under src outside
//   src/generated/. Either requires ALL of: a page at exactly /sales-orders/[<one param>]/fulfil; a use of GetPickList
//   outside src/generated/; and the operator's way in (BK-21; owner D-5 of 2026-11-03): (i) the spec carries
//   ListPickQueueEntries, keyed on the operationId, never on a path (`1076ba3`), and (ii) a page served at exactly
//   /pick-queue whose OWN page file (source key `app/<page>`) names that operation. Keyed on the URL (fixed by IA N-8a,
//   lib/navigation.ts and, for the queue, final review M-3), never on a guessed folder. If UX moves the queue URL, one
//   frontend commit plus its merge moves the constant here, the backend's, the IA.md §5.6 rows and both planted tables.
//   One stated difference: the backend reads the spec it regenerates; this twin reads the committed contract
//   ../contracts/openapi.json (as the G-47 twin does; `npm run surface -- --check` ties src/generated/ to that file).
//   Both BK-21 consequents are vacuous on the real tree until the screen's commit, as in the backend: the queue and the
//   screen come due together. A stub queue page that merely names the operation satisfies (ii) — the same residual the
//   GetPickList consequent carries; the screen commit's hand check covers it. PICK_ROUTE_MESSAGE below is the backend's
//   message byte for byte, held by the parity test in the "FE-R2 pick pin" block (R14-7).
// Not checkable here, and said so: R1 (on-hand per bin, never an available figure) and B1N-12 (show the order's resulting
// status after a CreateFulfilment 201). A stub page that names GetPickList satisfies the implication, and nothing here
// stops that. Nor can the URL model see a page that serves /sales-orders through a dynamic first segment (`[x]`, `[...x]`,
// `[[...x]]` at the app root), a middleware/proxy rewrite, a `rewrites()`/`redirects()` in next.config, or a config value
// imported from another module; the real-tree controls refuse the first three while none exists (twin RED M-2), and a
// person must teach the walk before adding one. Nor does antecedent (a) see an intercepting segment above `sales-orders`
// (`(app)/@modal/(.)sales-orders/[id]/page.tsx` → /(.)sales-orders/[id]; a limit shared with the backend twin and with
// G-89's, add-person-a-commit-red.md Info-1); antecedent (b) carries such a page once it names either operation. The walk reads file symlinks and refuses any symlink under src; the
// backend reads file links but does not descend into directory links. The old last control ("the trigger is still false")
// is REPLACED from sales S-1a by b4-architecture.md Revision 14 R14-7 (the block "FE-R2 pick pin" at the end of this file):
// an exact pin of the trigger lines (`pickRouteTriggers`), whose message is PICK_PIN_PREAMBLE then PICK_ROUTE_MESSAGE.
// R1 (on-hand per bin, never an available figure) was checked by hand at S-1a, the read-only pick screen; B1N-12 is checked
// by hand at S-1b, the commit that adds Ship and `src/components/sales/FulfilForm.tsx`. Each later commit that adds or
// removes a trigger line moves the pin deliberately and re-states R1. The preamble follows the tree (sentences 2 and 3, each
// on its own), the M-4 implication holds once a page other than the fulfil page is served at /sales-orders or below, and
// PICK_ROUTE_MESSAGE is compared byte for byte with the backend's `$message` by the parity test there (R-5 as amended at
// `0fa6bc6`, extended to FE-R2). The backend's control was replaced at the merge that brought S-1a and S-1b into main
// (BE-LEAD with FE-LEAD), by the same exact pin and by the ship-form implication `noSalesOrderPageShipsBeforeTheShipForm`.

const PAGE_FILES = ['page.tsx', 'page.ts', 'page.jsx', 'page.js'];
/** The identifiers that make the pick screen due (antecedent (b)); `GetPickList` alone is the consequent's use. */
const PICK_OPERATION_TOKEN = /\b(?:CreateFulfilment|GetPickList)\b/;
/** Exactly one single-segment dynamic parameter, then `fulfil`: no catch-all, no optional catch-all. */
const PICK_ROUTE_URL = /^\/sales-orders\/\[[A-Za-z][A-Za-z0-9]*\]\/fulfil$/;
/** BK-21: the queue's operationId (consequent (i)) and the token its page names (consequent (ii)). */
const QUEUE_OPERATION_ID = 'ListPickQueueEntries';
/** BK-21: the queue page's one exact URL (final review M-3: binding unless UX writes another before the commit). */
const QUEUE_PAGE_URL = '/pick-queue';
const QUEUE_OPERATION_TOKEN = new RegExp(`\\b${QUEUE_OPERATION_ID}\\b`);
const ROUTE_GROUP = /^\((?!\.)[^()]+\)$/;

/**
 * The URL Next.js serves a file at, or null when the file is not a page or is not routable. `page` is relative to
 * `src/app`. Only page.{tsx,ts,jsx,js} is a page. A `_` segment is a private folder. A route group `(name)` and a parallel
 * slot `@name` add nothing to the URL, at any depth. An intercepting segment (`(.)x`, `(..)x`) is kept verbatim: it can
 * make the screen due but never satisfy it (fail-closed).
 */
function pageUrl(page: string): string | null {
  const segments = page.replace(/\\/g, '/').split('/');
  if (!PAGE_FILES.includes(segments.pop()!)) return null;
  const url: string[] = [];
  for (const segment of segments) {
    if (segment.startsWith('_')) return null;
    if (ROUTE_GROUP.test(segment) || segment.startsWith('@')) continue;
    url.push(segment);
  }
  return `/${url.join('/')}`;
}

/** `pages`: files relative to src/app. `sources`: file contents keyed by path relative to src. */
function pickRouteIsDue(pages: readonly string[], sources: Readonly<Record<string, string>>): boolean {
  for (const page of pages) {
    const url = pageUrl(page);
    if (url !== null && (url === '/sales-orders' || url.startsWith('/sales-orders/'))) return true;
  }
  return Object.entries(sources).some(([file, text]) => !file.startsWith('generated/') && PICK_OPERATION_TOKEN.test(text));
}

/** As pickRouteIsDue; `specOperationIds`: the contract's operationIds (BK-21 consequent (i)). */
function pickRouteDefects(pages: readonly string[], sources: Readonly<Record<string, string>>, specOperationIds: readonly string[]): string[] {
  if (!pickRouteIsDue(pages, sources)) return [];
  const defects: string[] = [];
  if (!pages.some((page) => PICK_ROUTE_URL.test(pageUrl(page) ?? ''))) {
    defects.push('the frontend has a /sales-orders page or names a pick operation, but no page is served at exactly /sales-orders/[param]/fulfil');
  }
  if (!Object.entries(sources).some(([file, text]) => !file.startsWith('generated/') && /\bGetPickList\b/.test(text))) {
    defects.push('no frontend source outside src/generated/ uses GetPickList (the read the pick screen consumes)');
  }
  // BK-21 consequent (i): the operator's way in exists in the spec.
  if (!specOperationIds.includes(QUEUE_OPERATION_ID)) {
    defects.push(`the generated spec does not contain ${QUEUE_OPERATION_ID}`);
  }
  // BK-21 consequent (ii): a page at exactly the queue URL whose own page file names the operation.
  if (!pages.some((page) => pageUrl(page) === QUEUE_PAGE_URL && QUEUE_OPERATION_TOKEN.test(sources[`app/${page}`] ?? ''))) {
    defects.push(`no page served at exactly ${QUEUE_PAGE_URL} names ${QUEUE_OPERATION_ID}`);
  }
  return defects;
}

/** Every operationId in an OpenAPI document (the backend's builtOperationIds(), over the committed contract). */
function specOperationIdsOf(spec: Json): string[] {
  const ids: string[] = [];
  for (const item of Object.values(asObject(spec.paths))) {
    for (const [method, operation] of Object.entries(asObject(item))) {
      if (['parameters', 'summary', 'description', 'servers', '$ref'].includes(method)) continue;
      const id = asObject(operation).operationId;
      if (typeof id === 'string' && id !== '') ids.push(id);
    }
  }
  return ids;
}

/** Relative to `frontend/`: the committed contract the BK-21 consequent (i) reads. */
const CONTRACT_FILE = '../contracts/openapi.json';
const realSpecOperationIds = (): string[] => specOperationIdsOf(asObject(JSON.parse(readFileSync(path.join(ROOT, CONTRACT_FILE), 'utf8'))));

const PICK_ROUTE_MESSAGE =
  "V2-S-1b clause 5's FRONTEND half is met in code from S-1a and S-1b, brought into main by the merge of c4d5ab4\n" +
  '(owner ruling R8, 2026-09-22; trigger re-anchored by the owner on 2026-11-03, docs/design/fe-merge-r8-ruling.md:\n' +
  'a page at /sales-orders or below, or frontend source outside src/generated/ naming CreateFulfilment or\n' +
  'GetPickList; owner FE + UX). This check keeps it met: the trigger lines are pinned in both twins.\n\n' +
  '  - The pick screen lives on `/sales-orders/[id]/fulfil` -- the action on the parent order (IA N-3/N-8,\n' +
  '    N-8a), not a standalone `/new` route -- and consumes `GET /api/v1/sales-orders/{id}/pick-list`.\n' +
  '  - B1N-12 (UX): after a CreateFulfilment 201 the screen re-reads the pick list and says "The order is now\n' +
  '    partly shipped / fully shipped / cancelled"; if the re-read fails it keeps the shipment\'s success\n' +
  '    message and says the status could not be loaded (docs/ux/FLOWS.md F-5 step 6).\n' +
  '  - The pick read shows on-hand per candidate bin, never an available figure (owner ruling R1).\n' +
  "  - The operator's way in (BK-21; D-5, N-7): a page at exactly /pick-queue (its own Sales nav item, gated\n" +
  '    fulfilment.create) lists ListPickQueueEntries; a row opens the fulfil page only for a viewer who passes\n' +
  '    FULFIL_GATES (GetPickList and GetItem); the fulfil page gates on FULFIL_GATES; its back link goes first to\n' +
  '    where the person came from (the queue, the order, the fulfilments list or the shipment) if that page is\n' +
  '    built and they may still open it, else three-way -- ORDER_GATES (GetSalesOrder and GetItem) with the order\n' +
  '    page built -> the order, else the queue operation -> the queue, else /fulfilments if permitted, else none\n' +
  '    (D-5 as refined 2026-11-06, docs/session13/bk21-roles/f2-f7-recommendation.md; sales-plan.md M-2).\n' +
  '  - The order page /sales-orders/[id] (from S-2) is another way in, for a viewer who passes ORDER_GATES: it\n' +
  '    links to the fulfil page as Ship (FULFIL_GATES and CreateFulfilment) or Pick list (FULFIL_GATES alone),\n' +
  '    only while the order is confirmed or partly shipped, computed on the server (sales-plan.md M-2, M-6).\n' +
  '  - The shipment page /fulfilments/[id] (from F-1a) is a third way in, for a viewer who passes FULFIL_GATES but\n' +
  '    not ORDER_GATES: it links to the fulfil page as Pick list, computed on the server, and a plain click leaves\n' +
  "    the shipment as the back link's origin (b4-architecture.md R15-5).\n" +
  'The screen was built in two commits (S-1a read-only, R1 hand-checked; S-1b Ship, B1N-12 checked on a stubbed\n' +
  'render and, for partly and fully shipped, live at the merge window). Any later commit that adds or removes a\n' +
  'trigger line moves the pin in both twins deliberately. V2-S-1b was discharged on 2026-12-27 (SEC); this\n' +
  'check keeps clause 5 met.';

/** Pages under src/app allowed a dynamic first URL segment. Empty: none exists, and each one added needs a reason. */
const DYNAMIC_ROOT_PAGES_ALLOWED: readonly string[] = [];

/** Pages whose first URL segment is dynamic (`[x]`, `[...x]`, `[[...x]]`), so they may serve any first segment unseen by a check keyed on the derived URL. */
function dynamicRootPages(pages: readonly string[], allowed: readonly string[]): string[] {
  return pages.filter((page) => {
    const first = pageUrl(page)?.split('/')[1];
    return first !== undefined && first.startsWith('[') && !allowed.includes(page);
  });
}

const APP_PREFIX = 'src/app/';
const realAppEntries = () => ALL_SRC_ENTRIES.filter((e) => e.file.startsWith(APP_PREFIX));
const realPages = () => realAppEntries().filter((e) => !e.link && !e.dir).map((e) => e.file.slice(APP_PREFIX.length));
const realSources = (): Record<string, string> =>
  Object.fromEntries(ALL_SRC_ENTRIES.filter((e) => e.source !== null).map((e) => [e.file.slice('src/'.length), e.source!]));

/**
 * The controls that make the walk of the real tree trustworthy, shared by the frontend tripwire twins in this file
 * (FE-R2 and G-47; G-51's until it was retired on 2026-12-14), as the backend's OwedAmendmentTripwireTest::frontendTree() is shared by its methods. Pure walk: no
 * method-specific token control lives here (each block keeps its own generated-boundary control).
 */
function assertFrontendTreeIsWalkable(): void {
  expect(existsSync(path.join(ROOT, 'src/app')), 'Positive control: src/app is not where the walk looks, so it would find no page and pass on everything.').toBe(true);
  for (const router of ['app', 'pages', 'src/pages']) {
    expect(existsSync(path.join(ROOT, router)), `frontend/${router} exists: Next.js routes from it, and this check reads only src/app. Teach the walk that router before trusting it.`).toBe(false);
  }
  const configs = readdirSync(ROOT).filter((name) => name.startsWith('next.config.'));
  expect(configs.length, 'Positive control: no next.config.* found, so the pageExtensions check below reads nothing.').toBeGreaterThan(0);
  for (const config of configs) {
    const text = readFileSync(path.join(ROOT, config), 'utf8');
    expect(text, `${config} sets pageExtensions, so a page may now end in something the walk does not read. Make the walk read the configured extensions.`).not.toContain('pageExtensions');
    for (const key of ['rewrites', 'redirects']) {
      expect(text, `${config} sets ${key}, so a URL may now be served by a page this walk derives differently. Teach the walk before trusting it.`).not.toContain(key);
    }
  }
  expect(
    ALL_SRC_ENTRIES.filter((e) => e.link).map((e) => e.file),
    'A symlink under src: this walk reads file links and descends into directory links, while the backend check reads file links but never descends into a directory link, so the two would disagree about what is behind it. Remove the link, or teach both walks before trusting them.',
  ).toEqual([]);
  for (const dir of ['', 'src/']) {
    const routers = readdirSync(path.join(ROOT, dir)).filter((name) => /^(middleware|proxy)\./.test(name));
    expect(routers, `frontend/${dir}${routers[0] ?? ''} exists: a middleware or proxy can rewrite a URL to a page this walk derives differently. Teach the walk before trusting it.`).toEqual([]);
  }

  const pages = realPages();
  expect(
    dynamicRootPages(pages, DYNAMIC_ROOT_PAGES_ALLOWED),
    'A page whose first URL segment is dynamic can serve any first segment, and this walk would derive its URL as /[x]. Teach the walk before trusting it (or add the page to DYNAMIC_ROOT_PAGES_ALLOWED with a reason).',
  ).toEqual([]);
  const urls = pages.map(pageUrl).filter((u): u is string => u !== null);
  expect(urls.length, 'The walk found no page under src/app, so the implication would hold over nothing.').toBeGreaterThan(0);
  const underAGroup = pages.filter((p) => pageUrl(p) !== null && /(^|\/)\((?!\.)[^()/]+\)\//.test(p));
  expect(underAGroup.length, 'No real page sits under a route group, so the walk never exercised the group drop on the real tree.').toBeGreaterThan(0);
}

// ---------------------------------------------------------------------------------------------------------------------
// Revision 8 R8-3 (items plan I-0a): the shared record dialogs, and guard enrolment (items-red.md M-2, L-6)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * What `src/components/records/` may import (R8-3): packages, the design-system primitives, the shared (non-family) copy
 * and the shared result kinds. A family's `copy/<family>.ts`, `lib/<family>/*`, `lib/api/<family>.ts` or
 * `components/<family>/*` comes in as props instead, so one family's sentence or type cannot leak into another's dialog.
 */
const RECORDS_DIR = 'src/components/records';
const RECORDS_MAY_IMPORT: readonly string[] = ['src/components/ui', 'src/copy/headings', 'src/copy/permissionLabels', 'src/copy/shell', 'src/lib/results'];

/**
 * The same rule one step down (items I-0a RED L-4): what records may import must itself name no family, or a family
 * sentence could reach a records dialog through a `ui` primitive. Every file in this closure may import only packages and
 * the closure itself (today `ui/DateTime` reads `lib/format`, and `ui/StatusMessages` reads `styles/tokens`).
 */
// Shipments F-0 (R15-4): + src/copy/units, which `ui/SpokenQuantity` reads for the spoken unit word. It imports nothing and
// is one of SHARED_COPY (the unit vocabulary names no family). ARCH TO CONFIRM.
const SHARED_CLOSURE: readonly string[] = [...RECORDS_MAY_IMPORT, 'src/copy/units', 'src/lib/format', 'src/styles'];

function sharedClosureViolations(files: readonly SourceFile[]): Violation[] {
  const out: Violation[] = [];
  for (const sf of files) {
    if (!SHARED_CLOSURE.some((d) => under(sf.file.replace(/\.tsx?$/, ''), d))) continue;
    for (const spec of specifiersOf(sf)) {
      if (/\.css$/.test(spec)) continue;
      const t = targetOf(sf.file, spec).replace(/\.tsx?$/, '');
      if (t.startsWith('pkg:') || SHARED_CLOSURE.some((d) => under(t, d))) continue;
      out.push({ file: sf.file, detail: `what components/records may import names no family either (R8-3, RED L-4): imports '${spec}'` });
    }
  }
  return out;
}

function recordsImportViolations(files: readonly SourceFile[]): Violation[] {
  const out: Violation[] = [];
  for (const sf of files) {
    if (!under(sf.file, RECORDS_DIR)) continue;
    for (const spec of specifiersOf(sf)) {
      if (/\.css$/.test(spec)) continue;
      const t = targetOf(sf.file, spec).replace(/\.tsx?$/, '');
      if (t.startsWith('pkg:') || under(t, RECORDS_DIR) || RECORDS_MAY_IMPORT.some((d) => under(t, d))) continue;
      out.push({ file: sf.file, detail: `components/records imports no family copy, lib or component (R8-3): imports '${spec}'` });
    }
  }
  return out;
}

describe('architecture — R8-3: components/records is props-only and names no family (items I-0a)', () => {
  it('the real folder holds the three shared components and imports nothing family-specific', () => {
    const files = walk(RECORDS_DIR);
    expect(files.map((f) => f.file)).toEqual(['src/components/records/DeleteDialog.tsx', 'src/components/records/RestoreActions.tsx', 'src/components/records/SharedNameDialog.tsx']);
    expect(recordsImportViolations(files)).toEqual([]);
  });

  it('planted controls: a family copy, lib, api or component import goes red in every literal import spelling (a computed import() is out of reach); the shared ones do not', () => {
    const planted: SourceFile[] = [
      { file: 'src/components/records/A.tsx', source: "import { WAREHOUSE_FORBIDDEN } from '@/copy/warehouses';" },
      { file: 'src/components/records/B.tsx', source: "import type { DeleteWarehouseResult } from '@/lib/warehouses/results';" },
      { file: 'src/components/records/C.tsx', source: "import type { DeleteWarehouseResult } from '../../lib/warehouses/results.ts';" },
      { file: 'src/components/records/D.tsx', source: "import type { Warehouse } from '@/lib/api/warehouses';" },
      { file: 'src/components/records/E.tsx', source: "import { KindField } from '@/components/warehouses/KindField';" },
      { file: 'src/components/records/F.tsx', source: "export { ITEMS } from '@/copy/items';" },
      // RED M-2: an inline type import and an import-equals require.
      { file: 'src/components/records/T1.tsx', source: "type W = import('@/lib/api/warehouses').Warehouse;\nexport const w = (x: W) => x;" },
      { file: 'src/components/records/T2.tsx', source: "import W = require('@/copy/warehouses');\nexport const w = W;" },
      {
        file: 'src/components/records/G.tsx',
        source:
          "import { useState } from 'react';\nimport { Banner } from '@/components/ui/Banner';\nimport { NOT_DELETED } from '@/copy/headings';\nimport { PAGE_STATES } from '../../copy/shell';\nimport type { DeleteResult } from '@/lib/results';\nimport { RestoreActions } from './RestoreActions';",
      },
      { file: 'src/components/warehouses/H.tsx', source: "import { WAREHOUSE_FORBIDDEN } from '@/copy/warehouses';" },
    ];
    expect(recordsImportViolations(planted).map((v) => v.file)).toEqual([
      'src/components/records/A.tsx',
      'src/components/records/B.tsx',
      'src/components/records/C.tsx',
      'src/components/records/D.tsx',
      'src/components/records/E.tsx',
      'src/components/records/F.tsx',
      'src/components/records/T1.tsx',
      'src/components/records/T2.tsx',
    ]);
  });

  it('what records may import (ui, the shared copy, lib/results, and what they read) names no family either (RED L-4)', () => {
    const files = SNAPSHOT.filter((f) => f.file.startsWith('src/') && SHARED_CLOSURE.some((d) => under(f.file.replace(/\.tsx?$/, ''), d)));
    expect(files.map((f) => f.file)).toEqual(expect.arrayContaining(['src/components/ui/DateTime.tsx', 'src/copy/shell.ts', 'src/lib/results.ts', 'src/lib/format/dates.ts']));
    expect(sharedClosureViolations(files)).toEqual([]);
  });

  it('planted controls for the closure: a ui primitive or a shared copy file naming a family goes red', () => {
    const planted: SourceFile[] = [
      { file: 'src/components/ui/X.tsx', source: "import { WAREHOUSE_FORBIDDEN } from '@/copy/warehouses';" },
      { file: 'src/components/ui/Y.tsx', source: "type W = import('../../lib/api/warehouses').Warehouse;\nexport const y = (w: W) => w;" },
      { file: 'src/copy/shell.ts', source: "export { ROLE_PAGE } from './roles';" },
      { file: 'src/copy/headings.ts', source: "import type { Role } from '@/lib/api/roles';" },
      { file: 'src/lib/format/z.ts', source: "import { thing } from '@/lib/warehouses/load';" },
      { file: 'src/components/ui/Ok.tsx', source: "import { Spinner } from './Spinner';\nimport { PAGE_STATES } from '@/copy/shell';\nimport { formatDate } from '@/lib/format/dates';\nimport { tokens } from '@/styles/tokens';" },
      { file: 'src/components/warehouses/NotInClosure.tsx', source: "import { WAREHOUSE_FORBIDDEN } from '@/copy/warehouses';" },
    ];
    expect(sharedClosureViolations(planted).map((v) => v.file)).toEqual([
      'src/components/ui/X.tsx',
      'src/components/ui/Y.tsx',
      'src/copy/shell.ts',
      'src/copy/headings.ts',
      'src/lib/format/z.ts',
    ]);
  });
});

/**
 * Items I-1 (Revision 8 R8-2; items-plan.md R1-5 / M-5): a quantity is a decimal string rendered only by
 * `lib/format/quantity.ts` (QR-2), never through a number (13 + 6 digits exceed a double) and never by a fixed-scale or
 * locale formatter. The behaviour is pinned per display site in `test/wired/item-page.test.tsx`; this scan is the
 * BACKSTOP over the item dirs and the renderer. Tokens: `Number(` and `new Number(`, `BigInt(`, `Number.parse…`,
 * `parseFloat`, `parseInt`, a call whose callee is a member named `Number`, `parseFloat` or `parseInt` on anything
 * (`globalThis.Number(…)`, `window.parseFloat(…)`), `.toFixed`, `.toLocaleString`, `Intl.NumberFormat`, any `Math.<name>`
 * call (`Math.round`, `Math.trunc`, …), and a unary `+` or `-` on an identifier or member named like a quantity
 * (items-i1-red.md L-5 widened it). Limit, stated: an alias (`const N = Number`), a computed member (`x['toFixed']`),
 * binary arithmetic (`x * 1`, `x - 0`) or a quantity under another name is not seen; the per-site DOM tests are what
 * catch those.
 */
// Suppliers S-3 (suppliers-plan.md §R1-3 L-8, Revision 9 R9-2): the supplier dirs (the catalogue's minimum order is a
// served quantity, its unit cost a served decimal) and `lib/format/money.ts` join the scan.
// Purchase orders PO-1 (purchase-orders-plan.md §3 QUANTITY_SCAN_DIRS row): the purchasing dirs (order totals, line
// quantities and unit costs are served decimals); the receipt route dir joins at GR-1. PO-3: components/purchasing joins
// with its first file (plan §3 lists the three purchasing dirs; the folder exists from PO-3, so it is scanned from PO-3).
// Goods receipts GR-1: the receipt route dir joins (a receipt line's quantity is a served decimal).
// Stock ST-1 (stock-plan.md §3.1; Revision 11 R11-5): the stock logic and the movement route dir (a movement's quantity is a
// served signed decimal).
// Customers C-2a (customers-plan.md Revision 0 §6.2, Revision 1c R1c-4): the three customer dirs, from the first commit that
// converts a typed day count (terms go through `wholeNumberOrText`, which is outside the scan — the suppliers L-8 shape).
// Shipments F-1a (test 9): the shipments route dir (a shipment line's quantity is a served decimal).
// Invoices F-2a: the invoices route dir (an invoice line's quantities, prices and amounts are served decimals).
// Credit family F-3c (AC-6): the credit-notes route dir (a credit line's quantity and amount are served decimals).
// Overview O-2: the two overview dirs (a suggestion's five quantities and its unit cost are served decimals).
// Ask: its two folders (a row's quantities are served decimals).
const QUANTITY_SCAN_DIRS = ['src/lib/ask', 'src/components/ask', 'src/lib/items', 'src/components/items', 'src/app/(app)/items', 'src/lib/suppliers', 'src/components/suppliers', 'src/app/(app)/suppliers', 'src/lib/purchasing', 'src/components/purchasing', 'src/app/(app)/purchase-orders', 'src/app/(app)/goods-receipts', 'src/lib/stock', 'src/app/(app)/stock-movements', 'src/app/(app)/stock', 'src/lib/customers', 'src/components/customers', 'src/app/(app)/customers', 'src/lib/sales', 'src/components/sales', 'src/app/(app)/pick-queue', 'src/app/(app)/sales-orders', 'src/app/(app)/fulfilments', 'src/app/(app)/invoices', 'src/app/(app)/sales-returns', 'src/app/(app)/credit-notes', 'src/lib/overview', 'src/app/(app)/overview'] as const;
// Shipments F-0 commit RED L-1: + the shared spoken-quantity component, where the one quantity markup now lives.
const QUANTITY_SCAN_FILES = ['src/lib/format/quantity.ts', 'src/lib/format/money.ts', 'src/components/ui/SpokenQuantity.tsx'] as const;
// Suppliers S-3 RED L-7: widened to the money names (`amount`, `unit_cost`, `unitCost`) now that `money.ts` is scanned.
// Overview O-2: + `qty` (`qty_on_hand_total`, `qty_on_order`).
const QUANTITY_NAME = /quantity|qty|reorder_point|safety_stock|reorderPoint|safetyStock|served|amount|unit_cost|unitCost/i;

function quantityNumberViolations(files: readonly SourceFile[]): Violation[] {
  const out: Violation[] = [];
  for (const sf of files) {
    const tree = parse(sf);
    const visit = (node: ts.Node) => {
      const hit = (detail: string) => out.push({ file: sf.file, detail });
      if ((ts.isCallExpression(node) || ts.isNewExpression(node)) && ts.isIdentifier(node.expression)) {
        const name = node.expression.text;
        if (name === 'Number' || name === 'parseFloat' || name === 'parseInt' || name === 'BigInt') hit(`${name}(`);
      }
      if ((ts.isCallExpression(node) || ts.isNewExpression(node)) && ts.isPropertyAccessExpression(node.expression)) {
        const callee = node.expression;
        const target = ts.isIdentifier(callee.expression) ? callee.expression.text : null;
        const member = callee.name.text;
        if (member === 'Number' || member === 'parseFloat' || member === 'parseInt') hit(`.${member}(`);
        if (target === 'Math' && member !== 'round') hit(`Math.${member}(`);
      }
      if (ts.isPropertyAccessExpression(node)) {
        const target = ts.isIdentifier(node.expression) ? node.expression.text : null;
        const member = node.name.text;
        if (target === 'Number' && member.startsWith('parse')) hit('Number.parse');
        if (target === 'Intl' && member === 'NumberFormat') hit('Intl.NumberFormat');
        if (target === 'Math' && member === 'round') hit('Math.round');
        if (member === 'toFixed' || member === 'toLocaleString') hit(member);
      }
      if (ts.isPrefixUnaryExpression(node) && (node.operator === ts.SyntaxKind.PlusToken || node.operator === ts.SyntaxKind.MinusToken)) {
        const operand = node.operand;
        const named = ts.isIdentifier(operand) ? operand.text : ts.isPropertyAccessExpression(operand) ? operand.name.text : null;
        if (named !== null && QUANTITY_NAME.test(named)) hit(`unary ${node.operator === ts.SyntaxKind.PlusToken ? '+' : '-'} on ${named}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(tree);
  }
  return out;
}

/**
 * Shipments F-0 (b4-architecture.md Revision 15 R15-4; FE-R5's trigger, crossed and answered): a quantity said with its
 * unit is one `components/ui` component. Nothing outside it and `src/copy/` names `unitSpoken` (the bare word, comments
 * included, so an import rename or alias is seen too; F-0 commit RED L-2), so a hand-written copy of the shown-code,
 * spoken-word markup is red. The limit: a copy that inlines the vocabulary lookup (`UNIT_LABELS[code].spoken`) instead of
 * naming `unitSpoken` is not seen.
 */
const SPOKEN_QUANTITY_FILE = 'src/components/ui/SpokenQuantity.tsx';
const spokenUnitCopies = (files: readonly SourceFile[]) =>
  files.filter((f) => f.file !== SPOKEN_QUANTITY_FILE && !under(f.file, 'src/copy') && !under(f.file, 'src/generated') && /\bunitSpoken\b/.test(f.source)).map((f) => f.file);

describe('architecture — shipments F-0: one spoken-quantity component (R15-4)', () => {
  it('no file outside the component and src/copy names unitSpoken; the component does (positive control)', () => {
    const real = walk('src');
    expect(spokenUnitCopies(real)).toEqual([]);
    expect(real.find((f) => f.file === SPOKEN_QUANTITY_FILE)!.source).toMatch(/\bunitSpoken\s*\(/);
  });

  it('planted: a hand copy in ItemPage.tsx, or in a new file, is red; the copy vocabulary itself is green', () => {
    const real = walk('src');
    const item = real.find((f) => f.file === 'src/app/(app)/items/[id]/ItemPage.tsx')!;
    const handCopy = 'const own = (served: string, code: string) => (<>{served} <span aria-hidden="true">{code}</span><span className="visually-hidden">{unitSpoken(code)}</span></>);';
    expect(spokenUnitCopies([...real.filter((f) => f.file !== item.file), { file: item.file, source: `${item.source}\n${handCopy}` }])).toEqual([item.file]);
    expect(spokenUnitCopies([...real, { file: 'src/app/(app)/fulfilments/[id]/ShipmentPage.tsx', source: handCopy }])).toEqual(['src/app/(app)/fulfilments/[id]/ShipmentPage.tsx']);
    // F-0 commit RED L-2: a renamed import is a hand copy too.
    expect(spokenUnitCopies([{ file: 'src/app/(app)/x/Y.tsx', source: "import { unitSpoken as say } from '@/copy/units';\nexport const y = (c: string) => say(c);" }])).toEqual(['src/app/(app)/x/Y.tsx']);
    expect(spokenUnitCopies([{ file: 'src/copy/units.ts', source: 'export const unitSpoken = (code: string) => code;\nexport const again = (c: string) => unitSpoken(c);' }])).toEqual([]);
  });
});

describe('architecture — items I-1: no quantity goes through a number (QR-2 backstop, R8-2)', () => {
  const scanned = () => [...QUANTITY_SCAN_DIRS.flatMap((d) => walk(d)), ...[...walk('src/lib/format'), ...walk('src/components/ui')].filter((f) => (QUANTITY_SCAN_FILES as readonly string[]).includes(f.file))];

  it('the item dirs and the renderer hold no such token', () => {
    const files = scanned();
    // Positive control: the scan reads the item family and the renderer, not an empty set.
    expect(files.map((f) => f.file)).toEqual(expect.arrayContaining(['src/lib/format/quantity.ts', 'src/components/ui/SpokenQuantity.tsx', 'src/lib/items/load.ts', 'src/components/items/ItemForm.tsx', 'src/app/(app)/items/[id]/ItemPage.tsx', 'src/components/items/ItemCreateForm.tsx', 'src/app/(app)/items/new/NewItemPage.tsx', 'src/lib/format/money.ts', 'src/lib/suppliers/load.ts', 'src/app/(app)/suppliers/[id]/CatalogueSection.tsx', 'src/components/suppliers/EntryForm.tsx', 'src/components/suppliers/AddEntryForm.tsx', 'src/lib/purchasing/load.ts', 'src/app/(app)/purchase-orders/PurchaseOrdersList.tsx', 'src/app/(app)/purchase-orders/[id]/PurchaseOrderPage.tsx', 'src/app/(app)/purchase-orders/[id]/LinesSection.tsx', 'src/components/purchasing/NewOrderForm.tsx', 'src/app/(app)/purchase-orders/new/NewPurchaseOrderPage.tsx', 'src/components/purchasing/OrderHeaderForm.tsx', 'src/components/purchasing/AddLineRow.tsx', 'src/app/(app)/goods-receipts/GoodsReceiptsList.tsx', 'src/app/(app)/goods-receipts/[id]/GoodsReceiptPage.tsx', 'src/app/(app)/purchase-orders/[id]/ReceiptsSection.tsx', 'src/components/purchasing/ReceiveForm.tsx', 'src/app/(app)/purchase-orders/[id]/receive/ReceivePage.tsx', 'src/lib/purchasing/results.ts']));
    // src/app/(app)/items: 6 at I-1; Items I-2 added new/{page,NewItemPage}.tsx → 8. Suppliers S-3 added the supplier
    // dirs (src/app/(app)/suppliers: 9 files at S-3) and lib/format/money.ts (+1). Suppliers S-4: EntryForm.tsx (the Edit
    // dialog, which holds a cost and a minimum order) is in the positive control; it is counted by EXPECTED_COUNTS.
    // Suppliers S-5: AddEntryForm.tsx (the Add dialog, the same four fields) likewise. Purchase orders PO-1: lib/purchasing
    // and the order route dir (src/app/(app)/purchase-orders: 7 files at PO-1). PO-2: lib/purchasing gains results.ts and
    // wired.ts, counted by EXPECTED_COUNTS. PO-3: components/purchasing (counted by EXPECTED_COUNTS) and the order route
    // dir's new/{page,NewPurchaseOrderPage}.tsx → 9. PO-4a: components/purchasing/OrderHeaderForm.tsx (counted by
    // EXPECTED_COUNTS) is in the positive control. PO-5: components/purchasing/AddLineRow.tsx (the new line row, which holds a
    // quantity and a cost) likewise. Goods receipts GR-1: the order route dir gains [id]/ReceiptsSection.tsx → 10, and the
    // receipt route dir joins with its 6 files. GR-2: the order route dir gains [id]/receive/{page,ReceivePage}.tsx → 12; the
    // receive form (a quantity typed and sent as text) and the zero rule (`isNotReceived`, results.ts) are in the control.
    // Stock ST-1: lib/stock (counted by EXPECTED_COUNTS) and the movement route dir with its 6 files. Stock ST-2: the
    // stock-on-hand route dir with its 5 files (plan §7.1-2); Stock ST-3a-2: + CountDialog.tsx → 6 (a counted quantity typed
    // and sent as text; in the control). Customers C-2a: lib/customers and components/customers
    // (counted by EXPECTED_COUNTS) and the customer route dir with its 8 files. Customers C-5a: two address dialogs (counted
    // by EXPECTED_COUNTS['src/components/customers']). Customers C-3: the customer route dir's new/{page,NewCustomerPage}.tsx
    // → 10, and CustomerCreateForm.tsx (counted by EXPECTED_COUNTS['src/components/customers']). Sales S-1a: lib/sales
    // (counted by EXPECTED_COUNTS), the queue route dir with its 3 files and the fulfil route dir with its 4. Sales S-1b:
    // components/sales joins with its first file (the Ship form, a quantity typed and sent as text), counted by
    // EXPECTED_COUNTS, and the fulfil route dir gains PickListParts.tsx and ShipPage.tsx → 6. Sales S-2: lib/sales gains
    // orders.ts (counted by EXPECTED_COUNTS) and the sales-order route dir gains the list's 3 files and the order page's 4
    // → 13; the list, the order page and its lines (a served total, served quantities and prices) are in the control.
    // Sales S-3: the sales-order route dir gains new/{page,NewSalesOrderPage}.tsx → 15; components/sales gains
    // NewSalesOrderForm.tsx (counted by EXPECTED_COUNTS). The form and its page are in the control. Sales S-4a: the
    // sales-order route dir gains CustomerChoiceList.tsx → 16; components/sales gains OrderHeaderForm.tsx (counted by
    // EXPECTED_COUNTS). Sales S-4b1: the sales-order route dir gains ItemChoiceList.tsx → 17; components/sales gains
    // AddSalesLineRow.tsx and EditSalesLineRow.tsx (counted by EXPECTED_COUNTS; typed quantities and prices sent as text),
    // which join the control. Shipments F-1a: the shipments route dir joins with its 6 files (lib/sales/shipments.ts is
    // counted by EXPECTED_COUNTS['src/lib/sales']); the shipment page and the loaders are in the control.
    expect(files.map((f) => f.file)).toContain('src/app/(app)/stock/CountDialog.tsx');
    // Shipments F-0: the shared spoken-quantity component (+1, F-0 commit RED L-1). Shipments F-1b moved the sales-order route
    // dir's count: [id]/ShipmentsSection.tsx → 18 (served line counts only, never a quantity; in the control).
    // Invoices F-2a: the invoices route dir joins with its 6 files (lib/sales/invoices.ts is counted by
    // EXPECTED_COUNTS['src/lib/sales']); the invoice page and the register are in the control.
    // Invoices F-2b moved the shipments route dir's count: [id]/InvoicesSection.tsx → 7 (an invoice's number, status and issue
    // date only, never an amount or a quantity; in the control); components/sales gains IssueInvoiceDialog.tsx (counted by
    // EXPECTED_COUNTS['src/components/sales']). Invoices F-2c: components/sales gains RecordPaymentDialog.tsx and
    // ReversePaymentDialog.tsx (counted by EXPECTED_COUNTS['src/components/sales']; no quantity). Invoices F-2d: components/sales
    // gains VoidInvoiceDialog.tsx (a typed reason, no quantity; counted by EXPECTED_COUNTS['src/components/sales']).
    expect(files).toEqual(expect.arrayContaining(['src/app/(app)/fulfilments/[id]/InvoicesSection.tsx', 'src/app/(app)/sales-orders/[id]/ShipmentsSection.tsx', 'src/lib/sales/shipments.ts', 'src/app/(app)/fulfilments/[id]/ShipmentPage.tsx', 'src/lib/sales/orders.ts', 'src/app/(app)/sales-orders/SalesOrdersList.tsx', 'src/app/(app)/sales-orders/[id]/SalesOrderPage.tsx', 'src/app/(app)/sales-orders/[id]/LinesSection.tsx', 'src/components/sales/NewSalesOrderForm.tsx', 'src/app/(app)/sales-orders/new/NewSalesOrderPage.tsx', 'src/components/sales/AddSalesLineRow.tsx', 'src/components/sales/EditSalesLineRow.tsx', 'src/app/(app)/invoices/[id]/InvoicePage.tsx', 'src/app/(app)/invoices/InvoicesList.tsx', 'src/lib/sales/invoices.ts', 'src/app/(app)/fulfilments/[id]/ReturnsSection.tsx', 'src/app/(app)/sales-returns/[id]/ReturnPage.tsx', 'src/lib/sales/returns.ts', 'src/app/(app)/fulfilments/[id]/return/RecordReturnPage.tsx', 'src/components/sales/RecordReturnForm.tsx'].map((file) => expect.objectContaining({ file }))));
    // Credit family F-3a (ARCH R17-1 (3)): the sales-returns route dir joins with its 6 files, fulfilments/ gains ReturnsSection.tsx
    // (+1) and lib/sales gains returns.ts (counted by EXPECTED_COUNTS['src/lib/sales']). Credit family F-3b: fulfilments/ gains
    // [id]/return/{page,RecordReturnPage,not-found}.tsx (+3; typed quantities sent as text, served ones through SpokenQuantity)
    // and components/sales gains RecordReturnForm.tsx (counted by EXPECTED_COUNTS['src/components/sales']).
    // Credit family F-3c (AC-6): the credit-notes route dir joins with its 6 files; invoices/ gains CreditNotesSection.tsx and
    // sales-returns/ gains ReturnCreditNotesSection.tsx (+1 each); lib/sales gains creditNotes.ts (counted by
    // EXPECTED_COUNTS['src/lib/sales']). The credit-note page, the register and both sections are in the control.
    expect(files).toEqual(expect.arrayContaining(['src/app/(app)/credit-notes/CreditNotesList.tsx', 'src/app/(app)/credit-notes/[id]/CreditNotePage.tsx', 'src/app/(app)/invoices/[id]/CreditNotesSection.tsx', 'src/app/(app)/sales-returns/[id]/ReturnCreditNotesSection.tsx', 'src/lib/sales/creditNotes.ts'].map((file) => expect.objectContaining({ file }))));
    // Overview O-2: lib/overview (counted by EXPECTED_COUNTS) and the overview route dir with its 4 files; the loader, the view
    // and the table are in the control.
    expect(files).toEqual(expect.arrayContaining(['src/lib/overview/load.ts', 'src/app/(app)/overview/OverviewView.tsx', 'src/app/(app)/overview/SuggestionsTable.tsx'].map((file) => expect.objectContaining({ file }))));
    // Stock ST-3b: the /stock route dir gains CountItemChoices.tsx and CountLocationChoices.tsx (6 → 8; typed quantities only through the form).
    // Stock ST-3c-2: + MoveDialog.tsx and StockMoveHost.tsx (8 → 10; the move's preview is string arithmetic only).
    // CSV export: goods-receipts/ gains receiptColumns.tsx (6 → 7; a line count only), and fulfilments/ shipmentColumns.tsx (+1).
    // Credit without a return: invoices/ gains [id]/credit/{page,CreditWithoutReturnPage,not-found}.tsx (+3, last; typed quantities
    // sent as text, served ones through SpokenQuantity and compared as text).
    // Stock by item only: the stock route dir gains StockItemStep.tsx → 11 (a list of items, no quantity).
    // Ask: lib/ask and components/ask, counted by EXPECTED_COUNTS; the rows and their check are in the control.
    expect(files).toEqual(expect.arrayContaining(['src/lib/ask/results.ts', 'src/components/ask/AskAnswer.tsx'].map((file) => expect.objectContaining({ file }))));
    // The item's preferred supplier: items/ gains SupplierChoiceList.tsx (8 → 9; no quantity in it).
    expect(files.length).toBe(EXPECTED_COUNTS['src/lib/ask']! + EXPECTED_COUNTS['src/components/ask']! + EXPECTED_COUNTS['src/lib/items']! + EXPECTED_COUNTS['src/components/items']! + 9 + 1 + EXPECTED_COUNTS['src/lib/suppliers']! + EXPECTED_COUNTS['src/components/suppliers']! + 9 + 1 + EXPECTED_COUNTS['src/lib/purchasing']! + EXPECTED_COUNTS['src/components/purchasing']! + 13 + 7 + EXPECTED_COUNTS['src/lib/stock']! + 11 + 6 + EXPECTED_COUNTS['src/lib/customers']! + EXPECTED_COUNTS['src/components/customers']! + 10 + EXPECTED_COUNTS['src/lib/sales']! + EXPECTED_COUNTS['src/components/sales']! + 3 + 18 + 7 + 1 + 1 + 6 + 1 + 6 + 1 + 6 + 3 + EXPECTED_COUNTS['src/lib/overview']! + 5 + 1 + 3);
    expect(quantityNumberViolations(files)).toEqual([]);
  });

  it('planted controls: each token goes red on its own; the renderer and plain string work do not', () => {
    const planted: SourceFile[] = [
      { file: 'src/components/items/A.tsx', source: 'export const a = (q: string) => Number(q);' },
      { file: 'src/components/items/B.tsx', source: 'export const b = (q: string) => new Number(q);' },
      { file: 'src/components/items/C.tsx', source: 'export const c = (q: string) => Number.parseFloat(q);' },
      { file: 'src/components/items/D.tsx', source: 'export const d = (q: string) => parseFloat(q);' },
      { file: 'src/components/items/E.tsx', source: 'export const e = (q: string) => parseInt(q, 10);' },
      { file: 'src/components/items/F.tsx', source: 'export const f = (q: number) => q.toFixed(6);' },
      { file: 'src/components/items/G.tsx', source: 'export const g = (q: number) => q.toLocaleString();' },
      { file: 'src/components/items/H.tsx', source: "export const h = (q: number) => new Intl.NumberFormat('en-GB').format(q);" },
      { file: 'src/components/items/I.tsx', source: 'export const i = (q: number) => Math.round(q);' },
      { file: 'src/components/items/J.tsx', source: 'export const j = (item: { reorder_point: string }) => +item.reorder_point;' },
      { file: 'src/components/items/K.tsx', source: 'export const k = (safetyStock: string) => -safetyStock;' },
      // Overview O-2: the widened name.
      { file: 'src/app/(app)/overview/Q.tsx', source: 'export const q = (r: { qty_on_order: string }) => +r.qty_on_order;' },
      // items-i1-red.md L-5: the widened tokens.
      { file: 'src/lib/format/quantity.ts', source: 'export const t = (served: string) => String(Math.trunc(served as never));' },
      { file: 'src/components/items/L.tsx', source: 'export const l = (q: string) => globalThis.Number(q);' },
      { file: 'src/components/items/M.tsx', source: 'export const m = (q: string) => window.parseFloat(q);' },
      { file: 'src/components/items/N.tsx', source: 'export const n = (q: string) => self.parseInt(q, 10);' },
      { file: 'src/components/items/O.tsx', source: 'export const o = (q: string) => BigInt(q);' },
      { file: 'src/components/items/P.tsx', source: 'export const p = (q: number) => Math.floor(q);' },
      { file: 'src/lib/format/quantity.ts', source: 'export const renderQuantity = (served: string) => String(Number(served));' },
      // Suppliers S-3 RED L-7: a unary `+` on a money value is seen (the name pattern covers amount / unit_cost / unitCost).
      { file: 'src/lib/format/money.ts', source: 'export const r = (amount: string) => String(+amount);' },
      { file: 'src/components/items/Ok.tsx', source: "export const ok = (served: string, n: number) => served.slice(0, served.indexOf('.')) + String(n - 1);" },
    ];
    expect(quantityNumberViolations(planted).map((v) => `${v.file} — ${v.detail}`)).toEqual([
      'src/components/items/A.tsx — Number(',
      'src/components/items/B.tsx — Number(',
      // `Number.parseFloat(…)` is now seen twice: as `Number.parse…` and as a call to a member named parseFloat (L-5).
      'src/components/items/C.tsx — .parseFloat(',
      'src/components/items/C.tsx — Number.parse',
      'src/components/items/D.tsx — parseFloat(',
      'src/components/items/E.tsx — parseInt(',
      'src/components/items/F.tsx — toFixed',
      'src/components/items/G.tsx — toLocaleString',
      'src/components/items/H.tsx — Intl.NumberFormat',
      'src/components/items/I.tsx — Math.round',
      'src/components/items/J.tsx — unary + on reorder_point',
      'src/components/items/K.tsx — unary - on safetyStock',
      'src/app/(app)/overview/Q.tsx — unary + on qty_on_order',
      'src/lib/format/quantity.ts — Math.trunc(',
      'src/components/items/L.tsx — .Number(',
      'src/components/items/M.tsx — .parseFloat(',
      'src/components/items/N.tsx — .parseInt(',
      'src/components/items/O.tsx — BigInt(',
      'src/components/items/P.tsx — Math.floor(',
      'src/lib/format/quantity.ts — Number(',
      'src/lib/format/money.ts — unary + on amount',
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// CSV export on lists (csv-export-design.md Revision 1; csv-export-red.md M-1, L-3; csv-export-sec.md S-1, S-5, L-2). The
// two export folders are the only source outside src/generated/ that names the export operation, a Blob or an object URL, or
// that saves a file; comments count. The button is imported by exactly the list files named below, never by a family, so
// `/stock` can't reach it through the allowance its movement neighbour has. A list imports the button alone: lib/exports is
// the button's own. Both folders import no family: a list hands its filters in as props.
// ---------------------------------------------------------------------------------------------------------------------

const EXPORT_COMPONENTS_DIR = 'src/components/exports';
const EXPORT_LIB_DIR = 'src/lib/exports';
const isExportFile = (f: string) => under(f, EXPORT_COMPONENTS_DIR) || under(f, EXPORT_LIB_DIR);
/** The list files that show Export CSV, each a deliberate edit. */
const EXPORT_LISTS: readonly string[] = [
  'src/app/(app)/items/ItemsList.tsx',
  'src/app/(app)/customers/CustomersList.tsx',
  'src/app/(app)/suppliers/SuppliersList.tsx',
  'src/app/(app)/warehouses/WarehousesList.tsx',
  'src/app/(app)/admin/users/UsersList.tsx',
  'src/app/(app)/admin/roles/RolesList.tsx',
  'src/app/(app)/purchase-orders/PurchaseOrdersList.tsx',
  'src/app/(app)/goods-receipts/GoodsReceiptsList.tsx',
  'src/app/(app)/stock-movements/StockMovementsList.tsx',
  'src/app/(app)/sales-orders/SalesOrdersList.tsx',
  'src/app/(app)/fulfilments/ShipmentsList.tsx',
  'src/app/(app)/sales-returns/SalesReturnsList.tsx',
  'src/app/(app)/invoices/InvoicesList.tsx',
  'src/app/(app)/credit-notes/CreditNotesList.tsx',
];
/** The one import the family allow-lists below admit beyond their folders: a named list file and the export button's folder. */
const admitsExportButton = (file: string, target: string) => under(target, EXPORT_COMPONENTS_DIR) && EXPORT_LISTS.includes(file);
/** What an export file may import: the two folders themselves, the BFF, the shared controls and the shared words. */
const EXPORT_MAY_IMPORT = {
  [EXPORT_COMPONENTS_DIR]: [EXPORT_COMPONENTS_DIR, EXPORT_LIB_DIR, 'src/lib/bff', 'src/components/ui', 'src/copy/exports'],
  [EXPORT_LIB_DIR]: [EXPORT_LIB_DIR, 'src/lib/bff', 'src/lib/api/exports'],
} as const;

function exportImportViolations(files: readonly SourceFile[]): string[] {
  const out: string[] = [];
  for (const sf of files) {
    if (under(sf.file, 'src/generated')) continue;
    for (const spec of specifiersOf(sf)) {
      const t = targetOf(sf.file, spec);
      if (isExportFile(sf.file)) {
        const may: readonly string[] = EXPORT_MAY_IMPORT[under(sf.file, EXPORT_LIB_DIR) ? EXPORT_LIB_DIR : EXPORT_COMPONENTS_DIR];
        if (!t.startsWith('pkg:') && !(may.some((d) => under(t, d)) && !under(t, BFF_SERVER_DIR))) out.push(`${sf.file}: an export file imports only the shared folders: '${spec}'`);
      } else if (under(t, EXPORT_LIB_DIR)) out.push(`${sf.file}: only the export button imports lib/exports: '${spec}'`);
      else if (under(t, EXPORT_COMPONENTS_DIR) && !admitsExportButton(sf.file, t)) out.push(`${sf.file}: not one of the lists that show Export CSV: '${spec}'`);
    }
  }
  return out;
}

/** A file outside the two folders that names an export term or carries a download form. */
function exportTermViolations(files: readonly SourceFile[]): string[] {
  const out: string[] = [];
  for (const sf of files) {
    if (under(sf.file, 'src/generated') || isExportFile(sf.file)) continue;
    for (const [name, pattern] of STOCK_EXPORT_TEXT_TERMS) if (pattern.test(sf.source)) out.push(`${sf.file}: ${name}`);
    for (const term of downloadTerms(sf)) out.push(`${sf.file}: ${term}`);
  }
  return out;
}

describe('architecture — CSV export: the two folders, and the lists that may show the button', () => {
  it('the real tree: the three files, imported by the named lists and nobody else; no family inside; no term outside', () => {
    const files = walk('src');
    expect(files.filter((f) => isExportFile(f.file)).map((f) => f.file)).toEqual(['src/components/exports/ExportButton.tsx', 'src/lib/exports/request.ts', 'src/lib/exports/save.ts']);
    expect(exportImportViolations(files)).toEqual([]);
    expect(exportTermViolations(files)).toEqual([]);
    // A named list that no longer shows the button is a stale entry, and red.
    const importers = files.filter((f) => !isExportFile(f.file) && specifiersOf(f).some((s) => under(targetOf(f.file, s), EXPORT_COMPONENTS_DIR))).map((f) => f.file);
    expect(importers.sort()).toEqual([...EXPORT_LISTS].sort());
    // Positive control: the terms are really there to be found, in the one file that saves.
    const save = files.find((f) => f.file === 'src/lib/exports/save.ts')!;
    expect(exportTermViolations([{ ...save, file: 'src/lib/format/save.ts' }])).toEqual(['src/lib/format/save.ts: createObjectURL', 'src/lib/format/save.ts: Blob', 'src/lib/format/save.ts: an assignment to .download']);
  });

  it('planted controls: the button from /stock, lib/stock or any unnamed file, lib/exports from a list, and a family in an export file are red', () => {
    const button = "import { ExportButton } from '@/components/exports/ExportButton';";
    const refused = ['src/app/(app)/stock/StockLevelsView.tsx', 'src/lib/stock/levels.ts', 'src/app/(app)/stock-movements/[id]/StockMovementPage.tsx', 'src/app/(app)/ArchivableList.tsx', 'src/components/records/X.tsx'];
    expect(exportImportViolations(refused.map((file) => ({ file, source: button }))).map((v) => v.split(':')[0])).toEqual(refused);
    // The stock family's own list refuses it too, so neither rule stands alone.
    expect(stockFamilyViolations([{ file: refused[0]!, source: button }, { file: refused[1]!, source: button }, { file: refused[2]!, source: button }]).map((v) => v.file)).toEqual(refused.slice(0, 3));
    for (const [file, source] of [
      ['src/app/(app)/items/ItemsList.tsx', "import { requestExport } from '@/lib/exports/request';"],
      ['src/lib/items/load.ts', "import { saveFile } from '../exports/save';"],
      ['src/components/exports/X.tsx', "import { itemsQuery } from '@/lib/items/load';"],
      ['src/lib/exports/x.ts', "import type { Item } from '../api/items';"],
      ['src/lib/exports/y.ts', "import { apiFetch } from '../bff/server/apiClient';"],
      ['src/components/exports/Y.tsx', "import { ITEMS_LIST } from '@/copy/items';"],
    ] as const) {
      expect(exportImportViolations([{ file, source }]), `${file}: ${source}`).toHaveLength(1);
    }
    for (const source of ['// a Blob', "const j = 'CreateExport';", 'const u = URL.createObjectURL;', 'export const e = () => <a href="/x" download>Rows</a>;']) {
      expect(exportTermViolations([{ file: 'src/app/(app)/items/ItemsList.tsx', source }]), source).toHaveLength(1);
    }
  });

  it('S-2 (csv-export-sec.md): no other copy names a control Export, Download or Print, and only the export button and two lists read its words', () => {
    // A control's words come from src/copy (the literal rule), so a second such control would need a string here.
    const FILE_CONTROL = /^\s*(?:export|download|print)\b/i;
    const words = (sf: SourceFile): string[] => {
      const out: string[] = [];
      const visit = (node: ts.Node) => {
        if ((ts.isStringLiteralLike(node) || ts.isTemplateHead(node)) && FILE_CONTROL.test(node.text)) out.push(node.text);
        ts.forEachChild(node, visit);
      };
      visit(parse(sf));
      return out;
    };
    const files = walk('src');
    const copy = files.filter((f) => under(f.file, 'src/copy'));
    expect(copy.filter((f) => words(f).length > 0).map((f) => [f.file, words(f)])).toEqual([['src/copy/exports.ts', ['Export CSV']]]);
    expect(words({ file: 'src/copy/sales.ts', source: "export const X = { print: 'Print this invoice' };" })).toEqual(['Print this invoice']);
    expect(files.filter((f) => specifiersOf(f).some((s) => targetOf(f.file, s) === 'src/copy/exports')).map((f) => f.file)).toEqual([
      'src/app/(app)/stock-movements/StockMovementsList.tsx',
      'src/app/(app)/warehouses/WarehousesList.tsx',
      'src/components/exports/ExportButton.tsx',
    ]);
  });

  it('S-5: one route carries a file, the generic proxy; an export file holds nothing between presses', () => {
    const files = walk('src');
    const routes = files.filter((f) => under(f.file, 'src/app') && /\/route\.ts$/.test(f.file));
    expect(routes.length).toBeGreaterThan(3);
    expect(routes.filter((f) => /export(s|ed)?\b/i.test(path.posix.dirname(f.file))).map((f) => f.file)).toEqual([]);
    const held = (sf: SourceFile): string[] => [
      ...STORAGE_TERMS.filter(([, p]) => p.test(sf.source)).map(([name]) => name),
      ...topLevelNews(sf).map((n) => `new ${n.ctor}`),
      ...parse(sf).statements.flatMap((st) => (ts.isVariableStatement(st) && !(st.declarationList.flags & ts.NodeFlags.Const) ? ['a top-level let or var'] : [])),
    ];
    for (const f of files.filter((x) => isExportFile(x.file))) expect(held(f), f.file).toEqual([]);
    for (const source of ['let last: ArrayBuffer | null = null;', 'const files = new Map();', "sessionStorage.setItem('file', '');"]) expect(held({ file: 'src/lib/exports/save.ts', source }), source).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Goods receipts GR-1 — Revision 10 R10-2: the receipt pages import no other family's components or lib
// ---------------------------------------------------------------------------------------------------------------------

/** The receipt route folder (Revision 10 R10-2: the purchasing family's second folder). */
const RECEIPTS_ROUTE_DIR = 'src/app/(app)/goods-receipts';
/**
 * What a goods-receipts page may import under `src/components/` and `src/lib/`: its own family's (`purchasing`), and the
 * shared, family-free folders and files the other families' pages share. Anything else under those two roots belongs to
 * another family (items, suppliers, warehouses, people, roles, permissions, bulk, …) or to a family not built yet — a new
 * shared folder is a deliberate edit here, never a silent pass.
 */
const RECEIPTS_MAY_IMPORT = {
  components: ['purchasing', 'ui', 'states', 'records', 'shell'],
  lib: ['purchasing', 'bff', 'format', 'forms', 'results', 'routes', 'navigation', 'session'],
  libApi: ['purchasing'],
} as const;

/** R10-2's check: a goods-receipts file whose import reaches another family's `components/`, `lib/` or `lib/api/`. */
function receiptsFamilyViolations(files: readonly SourceFile[]): Violation[] {
  const out: Violation[] = [];
  for (const sf of files) {
    if (!under(sf.file, RECEIPTS_ROUTE_DIR)) continue;
    for (const spec of specifiersOf(sf)) {
      const t = targetOf(sf.file, spec).replace(/\.(ts|tsx|css)$/, '');
      const parts = t.split('/');
      let ok = true;
      if (parts[0] === 'src' && parts[1] === 'components') ok = (RECEIPTS_MAY_IMPORT.components as readonly string[]).includes(parts[2] ?? '') || admitsExportButton(sf.file, t);
      else if (parts[0] === 'src' && parts[1] === 'lib' && parts[2] === 'api') ok = (RECEIPTS_MAY_IMPORT.libApi as readonly string[]).includes(parts[3] ?? '');
      else if (parts[0] === 'src' && parts[1] === 'lib') ok = (RECEIPTS_MAY_IMPORT.lib as readonly string[]).includes(parts[2] ?? '');
      if (!ok) out.push({ file: sf.file, detail: `a goods-receipts page imports another family's components or lib (R10-2): '${spec}'` });
    }
  }
  return out;
}

describe('architecture — goods receipts GR-1: R10-2, the receipt pages stay inside the purchasing family', () => {
  it('the real receipt folder (7 files) imports only purchasing and shared components/lib', () => {
    const files = walk(RECEIPTS_ROUTE_DIR);
    expect(files.map((f) => f.file)).toEqual([
      'src/app/(app)/goods-receipts/GoodsReceiptStates.tsx',
      'src/app/(app)/goods-receipts/GoodsReceiptsList.tsx',
      'src/app/(app)/goods-receipts/[id]/GoodsReceiptPage.tsx',
      'src/app/(app)/goods-receipts/[id]/not-found.tsx',
      'src/app/(app)/goods-receipts/[id]/page.tsx',
      'src/app/(app)/goods-receipts/page.tsx',
      'src/app/(app)/goods-receipts/receiptColumns.tsx',
    ]);
    // Positive control: the check sees the folder's real family and shared imports and accepts them (not an empty domain).
    const targets = files.flatMap((f) => specifiersOf(f).map((s) => targetOf(f.file, s)));
    expect(targets).toEqual(expect.arrayContaining(['src/lib/purchasing/load', 'src/lib/api/purchasing', 'src/components/ui/DateTime', 'src/lib/bff/surface', 'src/lib/format/quantity']));
    expect(receiptsFamilyViolations(files)).toEqual([]);
  });

  it('planted controls: another family’s lib, components or api goes red in each spelling; its own and the shared ones do not', () => {
    const planted: SourceFile[] = [
      { file: 'src/app/(app)/goods-receipts/A.tsx', source: "import { loadItem } from '@/lib/items/load';" },
      { file: 'src/app/(app)/goods-receipts/B.tsx', source: "import { EntryForm } from '@/components/suppliers/EntryForm';" },
      { file: 'src/app/(app)/goods-receipts/C.tsx', source: "import type { Warehouse } from '@/lib/api/warehouses';" },
      { file: 'src/app/(app)/goods-receipts/[id]/D.tsx', source: "import { loadSuppliers } from '../../../../lib/suppliers/load';" },
      { file: 'src/app/(app)/goods-receipts/E.tsx', source: "export type P = import('@/lib/people/load').PersonLoad;" },
      { file: 'src/app/(app)/goods-receipts/Ok.tsx', source: "import { loadReceipts } from '@/lib/purchasing/load';\nimport { Button } from '@/components/ui/Button';\nimport { renderQuantity } from '@/lib/format/quantity';\nimport type { GoodsReceipt } from '@/lib/api/purchasing';\nimport { ArchivableList } from '../ArchivableList';" },
      // Outside the folder the rule does not apply (the order page's section is in the purchase-orders folder).
      { file: 'src/app/(app)/items/Z.tsx', source: "import { loadItem } from '@/lib/items/load';" },
    ];
    expect(receiptsFamilyViolations(planted).map((v) => v.file)).toEqual([
      'src/app/(app)/goods-receipts/A.tsx',
      'src/app/(app)/goods-receipts/B.tsx',
      'src/app/(app)/goods-receipts/C.tsx',
      'src/app/(app)/goods-receipts/[id]/D.tsx',
      'src/app/(app)/goods-receipts/E.tsx',
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Revision 10 R10-2 (amended, gr-1-followups-arch.md item 2 / A-3, as corrected by gr-1-followups-red.md L-4, L-5): route
// folders import only their own family's route folders and the shared (app)-root modules; nothing under src/app outside
// (app)/ is imported from (app)/ at all. CSS modules included (one of the two purchasing edges is a stylesheet), so unlike
// importViolations this check does not skip `.css` specifiers.
// ---------------------------------------------------------------------------------------------------------------------

const APP_ROOT = 'src/app/(app)';
/**
 * Families that own more than one route folder (R10-2). A new entry is a deliberate edit and needs an architecture line.
 * Shipments F-1b (b4-architecture.md Revision 15 R15-1 (a)): the sales family's `sales-orders` and `fulfilments` form the second
 * entry; `pick-queue` is in none (it imports neither and neither imports it). The family rule admits both directions; the
 * exact edge pin below (`CROSS_FOLDER_EDGES`) is what restricts each family to its pinned edges (R15-1 (b), test 45b).
 */
const ROUTE_FAMILIES: readonly (readonly string[])[] = [
  ['purchase-orders', 'goods-receipts'],
  ['sales-orders', 'fulfilments'],
];
/** The route folder a path is in: the first folder under (app)/ (`admin/<folder>` for the admin pages); null for an (app)-root module. */
function routeFolderOf(p: string): string | null {
  if (!under(p, APP_ROOT)) return null;
  const parts = p.slice(APP_ROOT.length + 1).split('/');
  if (parts.length === 1) return null;
  return parts[0] === 'admin' ? `admin/${parts[1]}` : parts[0]!;
}
const sameFamily = (a: string, b: string) => a === b || ROUTE_FAMILIES.some((f) => f.includes(a) && f.includes(b));
/** A specifier naming a directory under (app)/ means that directory's index file (a barrel; gr-1b-red M-1). */
const isDirIn = (files: readonly SourceFile[], t: string) => files.some((f) => f.file.startsWith(`${t}/`));
const folderOfTarget = (files: readonly SourceFile[], t: string) => (isDirIn(files, t) ? routeFolderOf(`${t}/index.ts`) : routeFolderOf(t));

/**
 * The distinct cross-route-folder import edges of a tree (RED L-5: a second import statement between the same two files is
 * not a new edge), sorted. Extracted at Shipments F-1b (R15-1 (b), test 45b) so a planted tree can be fed to the same
 * derivation the real-tree pin uses.
 */
function crossFolderEdges(files: readonly SourceFile[]): string[] {
  return [
    ...new Set(
      files
        .flatMap((f) => specifiersOf(f).map((s) => `${f.file} -> ${targetOf(f.file, s)}`))
        .filter((e) => {
          const [a, b] = e.split(' -> ') as [string, string];
          return routeFolderOf(a) !== null && folderOfTarget(files, b) !== null && routeFolderOf(a) !== folderOfTarget(files, b);
        }),
    ),
  ].sort();
}
/**
 * An exact pin: a cross-folder edge not listed here, even inside a family and in either direction, is red on purpose, so
 * whoever adds it records it. The two goods-receipt edges (GR-1) and, from Shipments F-1b, the one sales edge (R15-1 (b)).
 */
const CROSS_FOLDER_EDGES: readonly string[] = [
  'src/app/(app)/goods-receipts/[id]/GoodsReceiptPage.tsx -> src/app/(app)/purchase-orders/PurchaseOrders.module.css',
  'src/app/(app)/purchase-orders/[id]/ReceiptsSection.tsx -> src/app/(app)/goods-receipts/receiptColumns',
  'src/app/(app)/sales-orders/[id]/ShipmentsSection.tsx -> src/app/(app)/fulfilments/shipmentColumns',
];

function routeFolderViolations(files: readonly SourceFile[]): Violation[] {
  const out: Violation[] = [];
  for (const sf of files) {
    if (!under(sf.file, APP_ROOT)) continue;
    const from = routeFolderOf(sf.file);
    for (const spec of specifiersOf(sf)) {
      const t = targetOf(sf.file, spec);
      if (!under(t, 'src/app')) continue;
      const to = folderOfTarget(files, t);
      let ok: boolean;
      if (!under(t, APP_ROOT)) ok = false; // src/app outside (app)/: (auth), (dev), bff, fonts, the root layout — from any (app) file
      else if (from === null) ok = to === null; // an (app)-root module imports no route folder
      else ok = to === null || sameFamily(from, to);
      if (!ok) out.push({ file: sf.file, detail: `a route folder imports another family's route folder, or an (app) file imports a route folder it may not or src/app outside (app)/ (R10-2): '${spec}'` });
    }
  }
  return out;
}

describe('architecture — R10-2: route folders import only their own family’s route folders and the (app)-root modules', () => {
  it('the real (app) tree has no violation, and the pinned cross-folder edges are really seen (not an empty domain)', () => {
    const files = walk('src/app');
    // Shipments F-1b (test 45′) moved this pin: the two purchasing edges plus the one sales edge (R15-1 (b)).
    expect(crossFolderEdges(files)).toEqual(CROSS_FOLDER_EDGES);
    expect(routeFolderViolations(files)).toEqual([]);
  });

  // Shipments F-1b test 45b (R15-1 (b)): the family rule admits both directions inside `sales-orders`/`fulfilments`, so a
  // fulfilments file importing an order-page file passes routeFolderViolations; the exact edge pin is what refuses it.
  it('45b — the edge pin, not the family rule, holds the reverse direction: a planted fulfilments → sales-orders edge passes the family rule and is an edge outside the pin', () => {
    const planted: SourceFile[] = [...walk('src/app'), { file: 'src/app/(app)/fulfilments/X.tsx', source: "import { LinesSection } from '../sales-orders/[id]/LinesSection';" }];
    expect(routeFolderViolations(planted).filter((v) => v.file === 'src/app/(app)/fulfilments/X.tsx')).toEqual([]);
    expect(crossFolderEdges(planted).filter((e) => !CROSS_FOLDER_EDGES.includes(e))).toEqual(['src/app/(app)/fulfilments/X.tsx -> src/app/(app)/sales-orders/[id]/LinesSection']);
  });

  it('planted controls: each clause goes red; its own family both ways, its own folder and the (app)-root modules do not', () => {
    const planted: SourceFile[] = [
      { file: 'src/app/(app)/goods-receipts/F.tsx', source: "import '../items/ItemsList';" }, // gr-1-red P-1 / L-9
      { file: 'src/app/(app)/goods-receipts/[id]/G.tsx', source: "import styles from '@/app/(app)/suppliers/Suppliers.module.css';" }, // CSS counts
      { file: 'src/app/(app)/purchase-orders/H.tsx', source: "export type W = import('../warehouses/WarehousesList').X;" },
      { file: 'src/app/(app)/admin/users/I.tsx', source: "import { RolesList } from '../roles/RolesList';" }, // admin/<x> are separate folders
      { file: 'src/app/(app)/items/J.tsx', source: "import { LoginRoute } from '@/app/(auth)/login/LoginRoute';" }, // outside (app)/
      { file: 'src/app/(app)/K.tsx', source: "import { ItemsList } from './items/ItemsList';" }, // (app)-root → route folder
      { file: 'src/app/(app)/L.tsx', source: "import { x } from '../fonts';" }, // (app)-root → src/app outside (app)/ (RED L-4)
      { file: 'src/app/(app)/items/index.ts', source: "export * from './ItemsList';" }, // allowed: its own folder
      { file: 'src/app/(app)/goods-receipts/B.tsx', source: "import { ItemsList } from '../items';" }, // a barrel import of another family (gr-1b-red M-1)
      // Allowed: own family both ways, own folder, (app)-root modules, other roots.
      { file: 'src/app/(app)/goods-receipts/Ok.tsx', source: "import s from '../purchase-orders/PurchaseOrders.module.css';\nimport { ArchivableList } from '../ArchivableList';\nimport { GoodsReceiptsDenied } from './GoodsReceiptStates';\nimport { loadReceipts } from '@/lib/purchasing/load';" },
      { file: 'src/app/(app)/purchase-orders/[id]/Ok2.tsx', source: "import { receiptColumns } from '../../goods-receipts/receiptColumns';" },
    ];
    expect(routeFolderViolations(planted).map((v) => v.file)).toEqual([
      'src/app/(app)/goods-receipts/F.tsx',
      'src/app/(app)/goods-receipts/[id]/G.tsx',
      'src/app/(app)/purchase-orders/H.tsx',
      'src/app/(app)/admin/users/I.tsx',
      'src/app/(app)/items/J.tsx',
      'src/app/(app)/K.tsx',
      'src/app/(app)/L.tsx',
      'src/app/(app)/goods-receipts/B.tsx',
    ]);
  });
});

// A-3 copy clause (delete-swap-arch-red.md H-1): a family's route folder(s) and components/<family>/ import only that family's
// copy files and the shared ones; admin is one group (R8-2 is for non-admin families); foreign edges are named exceptions.
// Scope: `src/app/(app)` and `src/components`; `(auth)`, `(dev)` and the `src/app` root files are outside it; `src/lib` imports no copy (A-6).
const COPY_DIR = 'src/copy';
// Credit family F-3b (Revision 17 R17-7): the family-free location kind labels join the shared copy.
// CSV export: fourteen lists in many copy groups say the same words.
const SHARED_COPY: readonly string[] = ['headings', 'shell', 'permissionLabels', 'units', 'kinds', 'exports'];
const COPY_GROUPS: Readonly<Record<string, readonly string[]>> = {
  items: ['items'], warehouses: ['warehouses'], suppliers: ['suppliers'], purchasing: ['purchasing'],
  account: ['password'], admin: ['people', 'roles', 'sod', 'bulk'],
  // Stock ST-1 (Revision 11 R11-1).
  stock: ['stock'],
  // Customers C-1 (customers-plan.md Revision 1 R1-8, RED L-1).
  customers: ['customers'],
  // Sales S-1a (Revision 14 R14-1): one `sales` family over both route folders.
  sales: ['sales'],
  // Overview O-1 (R20-1).
  overview: ['overview'],
  // Workspace settings (R21-1).
  settings: ['settings'],
  // Audit log (R22-1).
  audit: ['audit'],
  // Ask: its rows say what the pages say. Overview's words for a suggestion, the purchase order's and the sales order's
  // statuses, and the order page's "Still to ship".
  ask: ['ask', 'overview', 'purchasing', 'sales'],
};
const GROUP_OF_FOLDER: Readonly<Record<string, string>> = {
  items: 'items', warehouses: 'warehouses', suppliers: 'suppliers', 'purchase-orders': 'purchasing', 'goods-receipts': 'purchasing',
  // Stock ST-1 (Revision 11 R11-1, RED L-6): the movement folder. Stock ST-2 (Revision 12 R12-1) adds `stock`;
  // there is no `components/stock` (plan D-5).
  'stock-movements': 'stock',
  stock: 'stock',
  // Customers C-1: the route folder. Customers C-2a: components/customers (the editor's form) joins.
  customers: 'customers',
  'components/customers': 'customers',
  // Sales S-1a (Revision 14 R14-1): the two route folders (no ROUTE_FAMILIES entry) and, once it exists, components/sales.
  // Shipments F-1a (R14-1 [final RED L-5], pre-authorised): `fulfilments` joins, edited with SALES_ROUTE_DIRS. Shipments F-1b
  // (R15-1): `sales-orders` and `fulfilments` form one ROUTE_FAMILIES entry; `pick-queue` is in none.
  'sales-orders': 'sales',
  'pick-queue': 'sales',
  fulfilments: 'sales',
  // Invoices F-2a (R16-1 as proposed): `invoices` joins, edited with SALES_ROUTE_DIRS; it forms no ROUTE_FAMILIES entry.
  invoices: 'sales',
  // Credit family F-3a (R17-1): `sales-returns` joins, edited with SALES_ROUTE_DIRS; it forms no ROUTE_FAMILIES entry.
  'sales-returns': 'sales',
  // Credit family F-3c (R17-1): `credit-notes` joins, edited with SALES_ROUTE_DIRS; it forms no ROUTE_FAMILIES entry.
  'credit-notes': 'sales',
  'components/sales': 'sales',
  // Overview O-1 (R20-1): the route folder; there is no components/overview.
  overview: 'overview',
  account: 'account', 'admin/users': 'admin', 'admin/roles': 'admin',
  // Workspace settings (R21-1): its own group, not admin's; there is no components/settings.
  'admin/settings': 'settings',
  // Audit log (R22-1): its own group too; there is no components/audit.
  'admin/audit-log': 'audit',
  'components/items': 'items', 'components/warehouses': 'warehouses', 'components/suppliers': 'suppliers',
  // Ask: the button and the panel. AskHost, an (app)-root module, has no group and imports no words.
  'components/ask': 'ask',
  'components/purchasing': 'purchasing', 'components/auth': 'account', 'components/people': 'admin', 'components/roles': 'admin',
  'components/permissions': 'admin', 'components/preview': 'admin', 'components/bulk': 'admin',
};
/** One file → one foreign copy file, each a deliberate edit with its reason. */
// Credit family F-3b (Revision 17 R17-7, executing R12-5 (c)): the two kind-label exceptions into copy/warehouses (GR-2's
// ReceiveForm, ST-2's LocationLinks) are gone: both take the label from the shared copy/kinds.
// A record's History (Revision 31) says its events in the audit log's words, and it is the one shared section that does: the section
// belongs to no record's group, so it reads that group's copy by name. The pages that show it don't import it.
// The component preview, a development page, shows the product's own words in its empty lists, its "someone else changed it" and its
// status chips, so that it can't show words the product no longer has.
const COPY_EXCEPTIONS: readonly string[] = [
  'src/app/(app)/HistorySection.tsx -> src/copy/audit',
  'src/components/preview/BannersPreview.tsx -> src/copy/items',
  'src/components/preview/BannersPreview.tsx -> src/copy/overview',
  'src/components/preview/BannersPreview.tsx -> src/copy/stock',
  'src/components/preview/TablePreview.tsx -> src/copy/purchasing',
  'src/components/preview/TablePreview.tsx -> src/copy/sales',
  'src/components/preview/fixtures/stock.ts -> src/copy/stock',
];
function copyFolderKey(p: string): string | null {
  if (under(p, APP_ROOT)) return routeFolderOf(p);
  const m = /^src\/components\/([^/]+)\//.exec(p);
  return m ? `components/${m[1]}` : null;
}
function copyViolations(files: readonly SourceFile[]): Violation[] {
  const out: Violation[] = [];
  for (const sf of files) {
    if (!under(sf.file, APP_ROOT) && !under(sf.file, 'src/components')) continue;
    const key = copyFolderKey(sf.file);
    const own = key !== null ? (COPY_GROUPS[GROUP_OF_FOLDER[key] ?? ''] ?? []) : [];
    for (const spec of specifiersOf(sf)) {
      const t = targetOf(sf.file, spec);
      if (!under(t, COPY_DIR)) continue;
      const name = t.slice(COPY_DIR.length + 1).replace(/\.tsx?$/, '');
      if (SHARED_COPY.includes(name) || own.includes(name) || COPY_EXCEPTIONS.includes(`${sf.file} -> ${COPY_DIR}/${name}`)) continue;
      out.push({ file: sf.file, detail: `imports another family's copy file (A-3 copy clause): '${spec}'` });
    }
  }
  return out;
}

describe('architecture — A-3 copy clause: a family imports only its own copy files and the shared ones', () => {
  it('the real tree has no violation; each named exception is a real edge; the scan sees real copy edges', () => {
    const files = walk('src');
    expect(copyViolations(files)).toEqual([]);
    const edges = new Set(files.flatMap((f) => specifiersOf(f).map((s) => `${f.file} -> ${targetOf(f.file, s)}`)));
    for (const e of COPY_EXCEPTIONS) expect(edges.has(e)).toBe(true); // a stale exception is red
    expect(edges.has('src/app/(app)/suppliers/[id]/CatalogueSection.tsx -> src/copy/units')).toBe(true); // the move landed and is seen
  });

  it('planted controls: foreign copy is red from a route folder, a component, a relative specifier and records/; the group and shared copy are not', () => {
    const planted: SourceFile[] = [
      { file: 'src/app/(app)/goods-receipts/P1.tsx', source: "import { ITEMS_LIST } from '@/copy/items';" }, // gr-1-followups L-7's case
      { file: 'src/components/purchasing/P2.tsx', source: "import { ITEMS_LIST } from '@/copy/items';" }, // the component hop
      { file: 'src/app/(app)/suppliers/P3.tsx', source: "import { X } from '../../../copy/purchasing';" }, // relative specifier
      { file: 'src/components/records/P4.tsx', source: "import { X } from '@/copy/warehouses';" }, // no family
      { file: 'src/app/(app)/items/P5.tsx', source: "import { X } from '@/copy/sod';" }, // admin copy outside admin
      { file: 'src/app/(app)/admin/users/Ok.tsx', source: "import { X } from '@/copy/roles';\nimport { Y } from '@/copy/units';" },
      { file: 'src/components/purchasing/Ok2.tsx', source: "import { X } from '@/copy/purchasing';\nimport { Y } from '@/copy/units';\nimport { Z } from '@/copy/headings';" },
    ];
    expect(copyViolations(planted).map((v) => v.file)).toEqual([
      'src/app/(app)/goods-receipts/P1.tsx',
      'src/components/purchasing/P2.tsx',
      'src/app/(app)/suppliers/P3.tsx',
      'src/components/records/P4.tsx',
      'src/app/(app)/items/P5.tsx',
    ]);
  });
});

// Goods receipts GR-1 (purchase-orders-plan.md §4 GR-1: "no money rendered on any receipt surface"; UX D-6), Revision 10
// A-5 (gr-1-followups-arch.md item 6, as corrected by gr-1-followups-red.md M-1): no receipt surface — the receipt folder and
// the order page's Receipts section, and the receive page (`purchase-orders/[id]/receive/`, `components/purchasing/ReceiveForm.tsx`;
// GR-2, UX D-6; delete-swap-arch-red.md) — reaches `lib/format/money.ts` through ANY chain of imports. This holds the money
// helper only; the receipt wire types carrying no cost is held by `wireParity.test.ts`.
const RECEIPT_SURFACES = (files: readonly SourceFile[]) => files.filter((f) => under(f.file, RECEIPTS_ROUTE_DIR) || f.file === 'src/app/(app)/purchase-orders/[id]/ReceiptsSection.tsx' || under(f.file, 'src/app/(app)/purchase-orders/[id]/receive') || f.file === 'src/components/purchasing/ReceiveForm.tsx');
const MONEY = 'src/lib/format/money.ts';
/**
 * Every src file reachable from `from` through any import kind specifiersOf sees (type imports included: conservative).
 * An import that resolves to no scanned file throws: a silent unresolved import would be a hole in the closure.
 */
function reachableFrom(files: readonly SourceFile[], from: SourceFile): Set<string> {
  const byFile = new Map(files.map((f) => [f.file, f] as const)); // later entries (planted) override real ones
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length > 0) {
    const sf = stack.pop()!;
    for (const spec of specifiersOf(sf)) {
      const t = targetOf(sf.file, spec);
      if (t.startsWith('pkg:') || /\.css$/.test(t)) continue;
      const hit = [t, `${t}.ts`, `${t}.tsx`, `${t}/index.ts`, `${t}/index.tsx`].map((c) => byFile.get(c)).find((x) => x !== undefined);
      if (hit === undefined) throw new Error(`reachableFrom: ${sf.file} imports '${spec}', which resolves to no scanned file`);
      if (!seen.has(hit.file)) {
        seen.add(hit.file);
        stack.push(hit);
      }
    }
  }
  return seen;
}
const moneyOnReceipts = (files: readonly SourceFile[]) => RECEIPT_SURFACES(files).filter((f) => reachableFrom(files, f).has(MONEY)).map((f) => f.file);

describe('architecture — goods receipts GR-1: no money reachable from any receipt surface', () => {
  it('no receipt surface reaches lib/format/money through any chain of imports (11 surfaces)', () => {
    const files = walk('src'); // the closure leaves src/app
    expect(RECEIPT_SURFACES(files).length).toBe(11);
    expect(moneyOnReceipts(files)).toEqual([]);
    // Positive controls on real files: the closure is not empty, and it really follows chains.
    const section = files.find((f) => f.file === 'src/app/(app)/purchase-orders/[id]/ReceiptsSection.tsx')!;
    expect([...reachableFrom(files, section)]).toEqual(expect.arrayContaining(['src/app/(app)/goods-receipts/receiptColumns.tsx', 'src/lib/purchasing/load.ts', 'src/app/(app)/ArchivableList.tsx']));
    // CSV export: the section shows an order's receipts, not a list with a file, so it must not reach the export folders.
    expect([...reachableFrom(files, section)].filter(isExportFile)).toEqual([]);
    const orderPage = files.find((f) => f.file === 'src/app/(app)/purchase-orders/[id]/page.tsx')!;
    expect(specifiersOf(orderPage).map((s) => targetOf(orderPage.file, s))).not.toContain('src/lib/format/money'); // not a direct import…
    expect(reachableFrom(files, orderPage).has(MONEY)).toBe(true); // …yet reached (page → PurchaseOrderPage → money)
    expect([...reachableFrom(files, files.find((f) => f.file === 'src/app/(app)/purchase-orders/[id]/receive/page.tsx')!)]).toContain('src/components/purchasing/ReceiveForm.tsx');
  });

  /**
   * Plants never reuse a real file's path: a planted file replaces the real one for every importer, so a real surface
   * importing it would reach money through the plant.
   */
  it('planted controls: a direct import, a components hop, a route-folder hop and a two-hop chain go red; family logic does not', () => {
    const real = walk('src');
    const planted: SourceFile[] = [
      { file: 'src/app/(app)/goods-receipts/[id]/Direct.tsx', source: "import { renderMoney } from '@/lib/format/money';" },
      { file: 'src/components/purchasing/CostCell.tsx', source: "import { renderMoney } from '@/lib/format/money';" },
      { file: 'src/app/(app)/goods-receipts/X.tsx', source: "import { CostCell } from '@/components/purchasing/CostCell';" },
      { file: 'src/app/(app)/goods-receipts/Y.tsx', source: "import { LinesSection } from '../purchase-orders/[id]/LinesSection';" }, // real file, real money import
      { file: 'src/lib/purchasing/costText.ts', source: "import { renderMoney } from '@/lib/format/money';" },
      { file: 'src/components/purchasing/Two.tsx', source: "import { costText } from '@/lib/purchasing/costText';" },
      { file: 'src/app/(app)/goods-receipts/W.tsx', source: "import { Two } from '@/components/purchasing/Two';" },
      { file: 'src/app/(app)/goods-receipts/Z.tsx', source: "import { loadReceipts } from '@/lib/purchasing/load';\nimport { ArchivableList } from '../ArchivableList';" },
      { file: 'src/app/(app)/purchase-orders/[id]/receive/Direct2.tsx', source: "import { renderMoney } from '@/lib/format/money';" },
    ];
    expect(moneyOnReceipts([...real, ...planted]).sort()).toEqual(['src/app/(app)/goods-receipts/W.tsx', 'src/app/(app)/goods-receipts/X.tsx', 'src/app/(app)/goods-receipts/Y.tsx', 'src/app/(app)/goods-receipts/[id]/Direct.tsx', 'src/app/(app)/purchase-orders/[id]/receive/Direct2.tsx']);
  });
});

/**
 * Guard enrolment (items-red.md M-2): LITERAL_SCAN_DIRS, NETWORK_SCAN_DIRS (component dirs only), BULK_LITERAL_DIRS and
 * EXPECTED_COUNTS are hand lists, so a new folder under `src/components` or `src/lib` used to be unscanned unless someone
 * remembered it. Every such folder must now be enrolled in each applicable list, or named below with the fact that keeps
 * it out (the scan would be red for a reason that is not a defect). A reason shorter than ten characters is a gap, and a
 * stale exemption is red too. Limit, stated: the domain is the direct folders of `src/components` and `src/lib`; loose
 * files there (`src/lib/results.ts`, `src/lib/routes.ts`, …) and other top-level `src/*` folders are outside it.
 */
type GuardList = 'literal' | 'network' | 'bulk' | 'counts';
const GUARD_EXEMPT: Readonly<Record<GuardList, Readonly<Record<string, string>>>> = {
  literal: {
    'src/components/preview': 'red if scanned: its fixtures carry the built-in role names by design (the BUILT_IN_ROLE_NAMES header this backstop reads)',
  },
  network: {},
  bulk: {
    'src/lib/roles': 'red if scanned: lib/roles/load.ts PENDING_WALK_MAX_PAGES = 50 equals the bulk cap, and the guard cannot tell a page cap from the bulk cap',
  },
  counts: {},
};

/** The folders each list applies to: every direct sub-folder of `src/components` and `src/lib` (network: components only). */
function guardedFolders(entries: readonly DiskEntry[]): string[] {
  return entries.filter((e) => e.dir && /^src\/(components|lib)\/[^/]+$/.test(e.file)).map((e) => e.file);
}

interface GuardLists {
  literal: readonly string[];
  network: readonly string[];
  bulk: readonly string[];
  counts: readonly string[];
}

/** Every folder missing from an applicable list without an exemption, and every exemption that is stale. */
function enrolmentGaps(folders: readonly string[], lists: GuardLists, exempt: typeof GUARD_EXEMPT): string[] {
  const out: string[] = [];
  const covered: Record<GuardList, (d: string) => boolean> = {
    literal: (d) => lists.literal.includes(d),
    network: (d) => lists.network.includes(d),
    bulk: (d) => lists.bulk.some((b) => under(d, b)),
    counts: (d) => lists.counts.includes(d),
  };
  for (const list of ['literal', 'network', 'bulk', 'counts'] as const) {
    const applies = folders.filter((d) => list !== 'network' || under(d, 'src/components'));
    for (const d of applies) {
      const reason = exempt[list][d];
      if (!covered[list](d)) {
        if (reason === undefined) out.push(`${list}: ${d} is in no list and has no exemption`);
        else if (reason.trim().length < 10) out.push(`${list}: ${d}'s exemption has no reason`);
      }
      if (covered[list](d) && reason !== undefined) out.push(`${list}: ${d} is enrolled, so its exemption is stale`);
    }
    for (const d of Object.keys(exempt[list])) {
      if (!applies.includes(d)) out.push(`${list}: exemption for ${d}, which is not a folder this list applies to`);
    }
  }
  return out;
}

const REAL_GUARD_LISTS: GuardLists = {
  literal: LITERAL_SCAN_DIRS,
  network: NETWORK_SCAN_DIRS,
  bulk: BULK_LITERAL_DIRS,
  counts: Object.keys(EXPECTED_COUNTS),
};

describe('architecture — guard enrolment is complete (items-red.md M-2, items I-0a)', () => {
  it('every folder under src/components and src/lib is in each applicable guard list, or exempt with a reason', () => {
    const folders = guardedFolders(ALL_SRC_ENTRIES);
    expect(folders).toEqual(expect.arrayContaining(['src/components/records', 'src/components/warehouses', 'src/lib/warehouses', 'src/components/items', 'src/lib/items', 'src/components/suppliers', 'src/lib/suppliers', 'src/lib/customers', 'src/components/customers']));
    expect(folders.length).toBeGreaterThan(15);
    expect(enrolmentGaps(folders, REAL_GUARD_LISTS, GUARD_EXEMPT)).toEqual([]);
  });

  it('planted controls: an unlisted new folder, a dropped enrolment and a stale exemption all go red', () => {
    const folders = guardedFolders(ALL_SRC_ENTRIES);
    // A new folder nobody enrolled. It was the items family's folders until I-1 enrolled them, then the suppliers family's
    // until S-1 enrolled those, then the customers family's until C-1 enrolled lib/customers; then the sales family's
    // until S-1a enrolled lib/sales; now `zz-unplanned`, a name no family can take (sales-plan.md Revision 1c §1c-5 item 9,
    // commit RED L-4), so the control still names folders absent from every list.
    expect(enrolmentGaps([...folders, 'src/components/zz-unplanned', 'src/lib/zz-unplanned'], REAL_GUARD_LISTS, GUARD_EXEMPT)).toEqual([
      'literal: src/components/zz-unplanned is in no list and has no exemption',
      'literal: src/lib/zz-unplanned is in no list and has no exemption',
      'network: src/components/zz-unplanned is in no list and has no exemption',
      'bulk: src/lib/zz-unplanned is in no list and has no exemption',
      'counts: src/components/zz-unplanned is in no list and has no exemption',
      'counts: src/lib/zz-unplanned is in no list and has no exemption',
    ]);
    // records/ dropped from one list (the move silently unscanning the dialogs, M-2's last bullet).
    const dropped: GuardLists = { ...REAL_GUARD_LISTS, network: NETWORK_SCAN_DIRS.filter((d) => d !== RECORDS_DIR) };
    expect(enrolmentGaps(folders, dropped, GUARD_EXEMPT)).toEqual(['network: src/components/records is in no list and has no exemption']);
    // An exemption with no reason (an empty or near-empty string) is a gap, not an exemption (RED L-1).
    const unreasoned = { ...GUARD_EXEMPT, literal: { ...GUARD_EXEMPT.literal, 'src/components/zz-unplanned': '' }, bulk: { ...GUARD_EXEMPT.bulk, 'src/lib/zz-unplanned': '  tbd  ' } };
    expect(enrolmentGaps([...folders, 'src/components/zz-unplanned', 'src/lib/zz-unplanned'], REAL_GUARD_LISTS, unreasoned)).toEqual([
      "literal: src/components/zz-unplanned's exemption has no reason",
      'literal: src/lib/zz-unplanned is in no list and has no exemption',
      'network: src/components/zz-unplanned is in no list and has no exemption',
      "bulk: src/lib/zz-unplanned's exemption has no reason",
      'counts: src/components/zz-unplanned is in no list and has no exemption',
      'counts: src/lib/zz-unplanned is in no list and has no exemption',
    ]);
    // An exemption left behind after enrolment, and one naming a folder that does not exist.
    const stale = { ...GUARD_EXEMPT, literal: { ...GUARD_EXEMPT.literal, 'src/components/records': 'x', 'src/lib/nowhere': 'y' } };
    expect(enrolmentGaps(folders, REAL_GUARD_LISTS, stale)).toEqual([
      'literal: src/components/records is enrolled, so its exemption is stale',
      'literal: exemption for src/lib/nowhere, which is not a folder this list applies to',
    ]);
  });
});

describe('architecture — FE-R2: no /sales-orders screen or pick operation without the pick screen (twin of the backend R8 check)', () => {
  it('planted controls: the predicate trips and passes on synthetic trees exactly as the backend check does', () => {
    const uses = { 'lib/api/pick.ts': "viewerMay('GetPickList')" };
    // BK-21: every tree states its spec set (default: with the queue); a due tree that passes also carries the queue
    // page, its source keyed `app/<page>` as realSources() keys it.
    const withQueue = [QUEUE_OPERATION_ID, 'GetPickList', 'CreateFulfilment'];
    const withoutQueue = ['GetPickList', 'CreateFulfilment'];
    const queuePage = '(app)/pick-queue/page.tsx';
    const queueUses = { ...uses, [`app/${queuePage}`]: `viewerMay('${QUEUE_OPERATION_ID}')` };
    const due = ['(app)/sales-orders/page.tsx', '(app)/sales-orders/[id]/fulfil/page.tsx'];
    const planted: [string, string[], Record<string, string>, boolean, string[]?][] = [
      ['a sales-orders list alone', ['(app)/sales-orders/page.tsx'], uses, false],
      ['the list and the fulfil page', ['(app)/sales-orders/page.tsx', '(app)/sales-orders/[id]/fulfil/page.tsx', queuePage], queueUses, true],
      ['the fulfil page under a nested group', ['(app)/sales-orders/[id]/(actions)/fulfil/page.tsx', queuePage], queueUses, true],
      ['the fulfil page under a parallel slot', ['(app)/sales-orders/[id]/@panel/fulfil/page.tsx', queuePage], queueUses, true],
      ['a component preview of the fulfil page', ['(dev)/component-preview/sales-orders/[id]/fulfil/page.tsx', '(app)/sales-orders/page.tsx'], uses, false],
      ['a catch-all under sales-orders', ['(app)/sales-orders/[...rest]/page.tsx'], uses, false],
      ['an optional catch-all as the param', ['(app)/sales-orders/page.tsx', '(app)/sales-orders/[[...id]]/fulfil/page.tsx'], uses, false],
      ['a route handler, not a page', ['(app)/sales-orders/page.tsx', '(app)/sales-orders/[id]/fulfil/route.ts'], uses, false],
      ['a layout, not a page', ['(app)/sales-orders/page.tsx', '(app)/sales-orders/[id]/fulfil/layout.tsx'], uses, false],
      ['a fulfil page in a private folder', ['_wip/sales-orders/[id]/fulfil/page.tsx', '(app)/sales-orders/page.tsx'], uses, false],
      ['an intercepting segment', ['(app)/sales-orders/page.tsx', '(app)/sales-orders/[id]/(.)fulfil/page.tsx'], uses, false],
      ['a fulfil page one level too deep', ['(app)/sales-orders/x/[id]/fulfil/page.tsx'], uses, false],
      ['the fulfil page without GetPickList', ['(app)/sales-orders/page.tsx', '(app)/sales-orders/[id]/fulfil/page.tsx'], {}, false],
      ['GetPickList only in generated code', ['(app)/admin/page.tsx'], { 'generated/api-surface.server.ts': 'GetPickList' }, true],
      ['CreateFulfilment used with no fulfil page', ['(app)/admin/page.tsx'], { 'components/Ship.tsx': 'CreateFulfilment' }, false],
      ['a frontend with no sales screens', ['(app)/admin/users/page.tsx', '(auth)/login/page.tsx'], {}, true],
      // Each tree below isolates ONE rule (empty or generated-only sources, so antecedent (b) cannot carry it; twin RED H-1).
      // Mirror them in the backend's planted set.
      ['a page.jsx counts as a page', ['(app)/sales-orders/page.jsx'], {}, false],
      ['a page.js counts as a page', ['(app)/sales-orders/page.js'], {}, false],
      ['a page below /sales-orders makes the screen due', ['(app)/sales-orders/[id]/page.tsx'], {}, false],
      ['GetPickList named only in generated code does not satisfy the screen', ['(app)/sales-orders/page.tsx', '(app)/sales-orders/[id]/fulfil/page.tsx'], { 'generated/api-surface.server.ts': 'GetPickList' }, false],
      ['a sales-orders page in a private folder is not routable', ['(app)/_wip/sales-orders/page.tsx'], {}, true],
      ['a private folder below sales-orders is not routable', ['(app)/sales-orders/_wip/page.tsx'], {}, true],
      // BK-21's two consequents (design R4; final review M-3), mirrored from the backend's planted set, same names and
      // verdicts. Each row below is due unless it says otherwise.
      ['the queue page names the queue operation', [...due, queuePage], queueUses, true, withQueue],
      ['the queue operation named only on the fulfilments page', [...due, '(app)/fulfilments/page.tsx'], { ...uses, 'app/(app)/fulfilments/page.tsx': QUEUE_OPERATION_ID }, false, withQueue],
      ['the queue page at the wrong URL', [...due, '(app)/admin/pick-queue/page.tsx'], { ...uses, 'app/(app)/admin/pick-queue/page.tsx': QUEUE_OPERATION_ID }, false, withQueue],
      ['the queue page source keyed without app/', [...due, queuePage], { ...uses, [queuePage]: QUEUE_OPERATION_ID }, false, withQueue],
      ['the spec without the queue operation', [...due, queuePage], queueUses, false, withoutQueue],
      ['no queue page', due, uses, false, withQueue],
      ['the queue operation only in generated code', [...due, queuePage], { ...uses, 'generated/api-surface.server.ts': QUEUE_OPERATION_ID }, false, withQueue],
      ['the queue operation only in a component', [...due, queuePage], { ...uses, 'components/PickQueue.tsx': QUEUE_OPERATION_ID }, false, withQueue],
      ['the queue page in a private folder', [...due, '(app)/_wip/pick-queue/page.tsx'], { ...uses, 'app/(app)/_wip/pick-queue/page.tsx': QUEUE_OPERATION_ID }, false, withQueue],
      ['the queue page in a component preview', [...due, '(dev)/component-preview/pick-queue/page.tsx'], { ...uses, 'app/(dev)/component-preview/pick-queue/page.tsx': QUEUE_OPERATION_ID }, false, withQueue],
      ['the queue page under a route group', [...due, '(app)/(ops)/pick-queue/page.tsx'], { ...uses, 'app/(app)/(ops)/pick-queue/page.tsx': QUEUE_OPERATION_ID }, true, withQueue],
      ['not due, no queue page, spec without the queue operation', ['(app)/admin/users/page.tsx'], {}, true, withoutQueue],
      // Twin-only so far (owed to the backend's planted set, filed via owed-to-backend.md BK-21): "exactly /pick-queue"
      // refuses a page below it or at another case; the queue operation is matched as a whole word in the page and as
      // an exact operationId in the spec.
      ['the queue page one level too deep', [...due, '(app)/pick-queue/x/page.tsx'], { ...uses, 'app/(app)/pick-queue/x/page.tsx': QUEUE_OPERATION_ID }, false, withQueue],
      ['the queue page names only a longer identifier', [...due, queuePage], { ...uses, [`app/${queuePage}`]: `${QUEUE_OPERATION_ID}Summary` }, false, withQueue],
      ['the queue page at another case', [...due, '(app)/Pick-Queue/page.tsx'], { ...uses, 'app/(app)/Pick-Queue/page.tsx': QUEUE_OPERATION_ID }, false, withQueue],
      ['the spec holds only a longer operationId', [...due, queuePage], queueUses, false, [`${QUEUE_OPERATION_ID}V2`, 'GetPickList', 'CreateFulfilment']],
    ];
    const verdicts = planted.map(([name, pages, sources, , spec]) => [name, pickRouteDefects(pages, sources, spec ?? withQueue).length === 0]);
    expect(verdicts).toEqual(planted.map(([name, , , passes]) => [name, passes]));
    expect(pickRouteDefects(['(app)/sales-orders/page.tsx'], {}, withQueue)).toEqual([
      'the frontend has a /sales-orders page or names a pick operation, but no page is served at exactly /sales-orders/[param]/fulfil',
      'no frontend source outside src/generated/ uses GetPickList (the read the pick screen consumes)',
      'no page served at exactly /pick-queue names ListPickQueueEntries',
    ]);
    // The backend's defect texts, all four in its order.
    expect(pickRouteDefects(['(app)/sales-orders/page.tsx'], {}, withoutQueue)).toEqual([
      'the frontend has a /sales-orders page or names a pick operation, but no page is served at exactly /sales-orders/[param]/fulfil',
      'no frontend source outside src/generated/ uses GetPickList (the read the pick screen consumes)',
      'the generated spec does not contain ListPickQueueEntries',
      'no page served at exactly /pick-queue names ListPickQueueEntries',
    ]);
  });

  it('planted controls: a page with a dynamic first segment is caught unless allowed; a deeper one is not', () => {
    const pages = ['(app)/[module]/page.tsx', '[...slug]/page.tsx', '(app)/[[...all]]/page.tsx', '(app)/admin/roles/[id]/page.tsx', '(app)/page.tsx', '_x/[y]/page.tsx', 'bff/[...p]/route.ts'];
    expect(dynamicRootPages(pages, [])).toEqual(['(app)/[module]/page.tsx', '[...slug]/page.tsx', '(app)/[[...all]]/page.tsx']);
    expect(dynamicRootPages(pages, ['[...slug]/page.tsx'])).toEqual(['(app)/[module]/page.tsx', '(app)/[[...all]]/page.tsx']);
  });

  it('real-tree controls: the walk sees what the routes it knows can serve, and the generated boundary is real', () => {
    assertFrontendTreeIsWalkable();

    const generatedNamesIt = Object.entries(realSources()).filter(([file, text]) => file.startsWith('generated/') && PICK_OPERATION_TOKEN.test(text));
    expect(generatedNamesIt.length, 'Positive control: src/generated/ no longer names GetPickList or CreateFulfilment, so excluding it proves nothing about where the boundary is. Re-derive the token or the folder.').toBeGreaterThan(0);

    // BK-21 real-tree controls (design R4, L-5): the source map keys a page file as `app/<page>`, so consequent (ii)'s
    // lookup has a real subject; and the contract read for consequent (i) really yields the spec's operationIds.
    expect(realPages(), 'Real-tree control: the known page (app)/page.tsx is gone; pick another.').toContain('(app)/page.tsx');
    expect(Object.keys(realSources()), 'Real-tree control: realSources() no longer keys page sources as app/<page>, so consequent (ii) reads nothing.').toContain('app/(app)/page.tsx');
    expect(existsSync(path.join(ROOT, CONTRACT_FILE)), `Positive control: ${CONTRACT_FILE} is not where consequent (i) looks, so it reads nothing.`).toBe(true);
    expect(realSpecOperationIds(), `Positive control: the operationIds read from ${CONTRACT_FILE} no longer include GetPickList, so consequent (i) reads the wrong list or none.`).toContain('GetPickList');
  });

  it('the real tree: a /sales-orders page or a pick operation brings the pick screen with it', () => {
    const defects = pickRouteDefects(realPages(), realSources(), realSpecOperationIds());
    expect(defects, `  ${defects.join('\n  ')}\n\n${PICK_ROUTE_MESSAGE}`).toEqual([]);
  });

});

// ---------------------------------------------------------------------------------------------------------------------
// G-47: no stock row on a screen without its badge — twin of the backend's
// OwedAmendmentTripwireTest::noFrontendShowsAStockRowUnmarked
// ---------------------------------------------------------------------------------------------------------------------
// G-47 (docs/RESIDUAL_GAPS.md, Low; owner UX + SEC): a ListStockLevels row did not say whether its bin can be picked --
// quarantine bins, archived bins and bins of an archived warehouse look like pickable ones. The row now says it
// itself (`place_status`), and this rule closed G-47: a viewer of locations and warehouses sees rows marked from those
// reads, anyone else sees rows by item only, marked from the row. Trigger re-put by the owner's delegation on 2026-11-03 (docs/design/g47-ruling.md;
// g47-owner-questions-recommendation.md FINAL R-1…R-3); implication re-keyed from C1 to C1′ on 2026-11-20
// (docs/design/stock-st2-plan.md §5, Revision 1 — FINAL), also under the owner's delegation. The backend check runs only
// when this app reaches main; this twin runs on every frontend gate. Same rule as the backend method (keep the two in
// step — a change to one is a change to both).
// The two messages are held equal, byte for byte, by the G-47 message-parity test below (it reads ../backend/, as the
// retired G-51 twin did), so the twins cannot drift apart unseen.
//   The trigger T (outside src/generated/), unchanged: (a) a page served at /stock or below (pageUrl, shared with FE-R2);
//   (b) source naming ListStockLevels, minus the one navigation-map `operation:` entry in lib/navigation.ts (path AND
//   shape, never path alone); (c) source naming the stock path /api/v1/stock or /bff/api/stock (not /stock-movements); (d)
//   scripts/api-surface.client-ops.json wiring ListStockLevels for the browser.
//   T ⇒ C1′ (plan §5.3–§5.4), one bracketed rule letter per defect line, rules in this order, files in byte order:
//   (a0) a page at /stock exists (fail closed); (a1) no /stock page is a client file; (a2) the page itself calls
//   stockRowsVisible( and imports lib/stock/visibility; (a3) some file of its import closure that is the page or lies under
//   app/(app)/stock/ calls stockRowMarker( and imports lib/stock/marker, and one calls servedRowMarker( the same way;
//   (a4) any other entry file (plan §5.4: a Next convention file, or a code file under app/ that nothing imports) whose closure reaches a row file (a file naming the read or the path, other than the two helpers) owes (a1)–(a3), lettered a4.aN; a route handler, metadata route or instrumentation file that does is refused under (b);
//   (b) a row file lives
//   only under app/(app)/stock/ (never as a route handler or a 'use server' file) or is lib/stock/levels.ts; (c1)
//   lib/stock/visibility.ts spells the four viewerMay( gates and holds nothing else (imports only the contract reader,
//   exports only stockRowsVisible / stockByItemVisible / missingMarkerCodes, names ListStockLevels only inside a gate, never the stock path);
//   (c2) lib/stock/marker.ts is pure (imports only lib/api/stock types, names no gate, read, fetch, require or stock path);
//   (c3) no other lib/stock file imports the contract reader; (d) frontend/test/wired/stock-gate.test.ts and (e)
//   frontend/test/stock/marker.test.ts exist, read by fixed path only while T holds, name their cases and preconditions,
//   and mock or spy on no G-47 input; (f) copy/stock.ts holds STOCK_LOCATION_MARKER with quarantine/archived/unknown
//   (closed by `} as const;` or `} as const satisfies …;`), and a file under app/(app)/stock/ that each /stock page reaches
//   uses it. The planted controls P-0…P-42j each assert their exact rule-letter set, identical in both twins.
// Limits (plan §5.7, stated in both docblocks):
//   1. Presence, not behaviour: a page that calls the helpers and shows rows anyway passes (P-30, P-31, P-31b are pinned as
//      passing). The gate test and the ten hand checks in the screen's commit carry behaviour.
//   2. The gate test is checked for presence, case labels, its three preconditions and no mock or spy, not for content; an
//      empty it('G-47 gate (i)', () => {}) passes. A mock is refused only for the helpers, the contract reader and the
//      generated surface.
//   3. A path or operation name built by concatenation or a template literal evades (b) and (c) (P-32); `Read` takes a
//      plain string.
//   4. Imports are resolved by text without checking that the target exists; a computed import() or a require is not
//      followed; `export … from` is.
//   5. A client or server-directive file is recognised by a leading directive only, after one leading U+FEFF is stripped.
//      A U+00A0 before the directive is whitespace here and not in the backend twin.
//   6. Hand checks 8–10 have partial mechanisms only: no mechanism sees a module-level memo, a BFF route elsewhere that does
//      not name the read, an Ask path, or an inline 'use server' action inside a file under app/(app)/stock/.
//   7. The helper files are a closed class; an aliased import beside a same-named local function is not seen (P-31b).
//   8. The old limits stay: a comment naming a token fires the trigger (loud and safe); a nav-driven generic page
//      (`[module]`) is held on its route half by the shared dynamic-segment refusal and on its client half by (d), not on its
//      server half; an intercepting `(..)stock` page that names nothing evades (a); a link to /stock from a caller of
//      deriveNavigation() without the built filter is not watched; this walk refuses every symlink under src (the backend
//      reads file links and does not descend into directory links).
//   9. Nothing compares the two twins' planted controls mechanically; the commit review compares their letter sets. P-20,
//      P-29, P-38, P-39d, P-39d2, P-39d3, P-39e, P-39h…P-39l, P-39l2, P-39l3, P-39n, P-39o, P-40, P-41 and P-41b pin exact
//      defect lines, so the text and order of those lines are held in each twin.
//      NEXT_ENTRY_NAMES and NEXT_ROUTE_NAMES must be identical in both twins; until the G-47 message-parity test covers
//      them, the commit review compares them.
//  10. (a4) checks entry files: a code file under src/app (.ts, .tsx, .js or .jsx, with no path segment starting `_`) whose
//      name is a Next convention (NEXT_ENTRY_NAMES) or that nothing under src imports. A route handler, metadata route or instrumentation
//      file that reaches a row file is refused under (b). A segment file under app/(app)/stock/ (layout, loading, error,
//      not-found, template, default) is an entry: it must not import StockStates.tsx or any other file naming the stock read,
//      or it owes (a1)-(a3); an error file never can (P-39c). Not seen: a convention newer than NEXT_ENTRY_NAMES, or a
//      numbered metadata file (icon1.tsx), that something imports; a frontend/instrumentation-client.* outside src, which
//      Next's webpack build loads when src/ has none (create-compiler-aliases.js:181-183) and neither walk reads.
//  11. Patterns read \s, which in JS matches Unicode spaces and in PHP matches ASCII only (byte mode) or Unicode spaces
//      but not U+FEFF (/u); a file holding one where a pattern reads whitespace may get different letters in the twins;
//      no control plants it (P-41 pins only the exports text).
// Movements (/stock-movements, GetStockMovement) are out of G-47's scope (FINAL R-4), but a new member on the shared
// location schema reaches them too.
// Row-shape control: the row's marks are `place_status`, exactly three required booleans; the location reference stays
// {id, code} here and on the movement rows. Read here from the committed contract ../contracts/openapi.json (the backend reads
// the spec it regenerates; `npm run surface -- --check` ties src/generated/ to the same file).

/** G-47 trigger (b): the stock read's operationId. */
const STOCK_OPERATION_TOKEN = /\bListStockLevels\b/;
/** G-47 trigger (c): the stock path the server (`/api/v1/stock`) or the browser (`/bff/api/stock`) uses. */
const STOCK_PATH_TOKEN = /(?:\/api\/v1|\/bff\/api)\/stock(?![-A-Za-z0-9_])/;
/** The one navigation-map entry excluded from (b), in STOCK_NAV_FILE only. Global: removed and counted at every occurrence. */
const STOCK_NAV_ENTRY = /operation:\s*'ListStockLevels'/g;
const STOCK_NAV_FILE = 'lib/navigation.ts';
/** G-47 trigger (d), relative to `frontend/`. */
const CLIENT_OPS_FILE = 'scripts/api-surface.client-ops.json';
/** C1′ (stock-st2-plan.md §5.3): the two helper files. A closed class ((c1), (c2)); never row files. Paths relative to `src`. */
const STOCK_HELPER_VISIBILITY = 'lib/stock/visibility.ts';
const STOCK_HELPER_MARKER = 'lib/stock/marker.ts';
const STOCK_HELPERS: readonly string[] = [STOCK_HELPER_VISIBILITY, STOCK_HELPER_MARKER];
/** The row homes: the stock-on-hand route folder (the trailing slash keeps app/(app)/stock-movements/ out) and one loader file. */
const STOCK_ROW_DIR = 'app/(app)/stock/';
const STOCK_ROW_LIB = 'lib/stock/levels.ts';
/** (d) and (e): the two mandatory tests, relative to `frontend/`, read by fixed path only while the trigger holds. */
const STOCK_GATE_TEST = 'test/wired/stock-gate.test.ts';
const STOCK_MARKER_TEST = 'test/stock/marker.test.ts';
/** (f): C2, the badge copy key. */
const STOCK_COPY_FILE = 'copy/stock.ts';
const STOCK_COPY_EXPORT = 'export const STOCK_LOCATION_MARKER';
const STOCK_COPY_KEYS: readonly string[] = ['quarantine', 'archived', 'unknown'];
/** The house forms `} as const;` and `} as const satisfies …;`. No match is a defect, never "to the end of the file". */
const STOCK_COPY_CLOSE = /\n\}(?:\s+as\s+const)?(?:\s+satisfies\s+[^;\n]+)?;/;
const STOCK_COPY_USE = /\bSTOCK_LOCATION_MARKER\b/;
/** (a2), (a3): the call shapes. A name alone (an import, a type) is not a call. */
const STOCK_GATE_CALL = /\bstockRowsVisible\s*\(/;
/** Both markers: one for a viewer who may see locations and warehouses, one for everyone else. */
const STOCK_MARKER_CALLS: readonly RegExp[] = [/\bstockRowMarker\s*\(/, /\bservedRowMarker\s*\(/];
/** (c1): what the gate helper must spell, each call written out (a list or a loop over names does not count). */
const STOCK_VISIBILITY_MUST: readonly (readonly [string, RegExp])[] = [
  ['export function stockRowsVisible', /export function stockRowsVisible\b/],
  ["viewerMay('ListStockLevels',", /export function stockRowsVisible\b[^}]*viewerMay\(\s*'ListStockLevels'\s*,/],
  ["viewerMay('ListStorageLocations',", /export function stockRowsVisible\b[^}]*viewerMay\(\s*'ListStorageLocations'\s*,/],
  ["viewerMay('GetWarehouse',", /export function stockRowsVisible\b[^}]*viewerMay\(\s*'GetWarehouse'\s*,/],
  ["viewerMay('ListWarehouses',", /export function stockRowsVisible\b[^}]*viewerMay\(\s*'ListWarehouses'\s*,/],
  ["viewerMay('ListStockLevels', in stockByItemVisible", /export function stockByItemVisible\b[^}]*viewerMay\(\s*'ListStockLevels'\s*,/],
];
const STOCK_VISIBILITY_IMPORTS: readonly string[] = ['../bff/surface', '@/lib/bff/surface'];
const STOCK_VISIBILITY_EXPORT = /\bexport\b/g;
/** What must follow every `export` in the gate helper. */
const STOCK_VISIBILITY_EXPORTS = /^\s+(?:async\s+)?function\s+(?:stockRowsVisible|stockByItemVisible|missingMarkerCodes)\b/;
const STOCK_OPERATION_WORD = /\bListStockLevels\b/g;
const STOCK_VISIBILITY_GATED_READ = /viewerMay\(\s*'ListStockLevels'\s*,/g;
/** (c2): the marker is pure. What it may never name, and what it may import. */
const STOCK_MARKER_EXPORTS: readonly (readonly [string, RegExp])[] = [
  ['export function stockRowMarker', /export function stockRowMarker\b/],
  ['export function servedRowMarker', /export function servedRowMarker\b/],
];
const STOCK_MARKER_FORBIDDEN: readonly (readonly [string, RegExp])[] = [
  ['viewerMay', /\bviewerMay\b/],
  ['stockRowsVisible', /\bstockRowsVisible\b/],
  ['ListStockLevels', /\bListStockLevels\b/],
  ['fetch(', /\bfetch\s*\(/],
  ['require(', /\brequire\s*\(/],
  ['read(', /\bread\s*\(/],
];
const STOCK_MARKER_IMPORTS: readonly string[] = ['../api/stock', '@/lib/api/stock'];
/** (c3): the contract reader, as `directImports` resolves it. */
const STOCK_SURFACE_FILE = 'lib/bff/surface.ts';
/** Every import specifier, bare packages included; `export … from` and `import(…)` count ((c1), (c2)). */
const IMPORT_SPECIFIER = /(?:\bfrom|\bimport)\s*\(?\s*['"]([^'"]+)['"]/g;
/** A leading directive, after one leading U+FEFF is stripped (the backend's PCRE is the same pattern with the `s` flag). */
const CLIENT_DIRECTIVE = /^\s*(?:\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*['"]use client['"]/;
const SERVER_DIRECTIVE = /^\s*(?:\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*['"]use server['"]/;
/** (d), (e): a mock of a helper, the contract reader or the generated surface, in any of the house forms. */
const STOCK_MOCK = /\bvi\.(?:do)?[mM]ock\s*\(\s*(?:import\s*\(\s*)?['"][^'"]*(?:lib\/stock\/(?:visibility|marker)|lib\/bff\/surface|generated\/api-surface)[^'"]*['"]/;
/** (d), (e): a spy on a helper or gate name only (a spy on `console` or `performance` is allowed). */
const STOCK_SPY = /\bvi\.spyOn\s*\(\s*[^,()]+,\s*['"](?:stockRowsVisible|stockByItemVisible|stockRowMarker|servedRowMarker|missingMarkerCodes|viewerMay|gateAllows|gateCode|operation)['"]/;
/** (d)'s "a call of stockRowsVisible(" is subsumed by the preconditions, which contain that text: it never fires alone (L-2). */
const STOCK_GATE_TEST_MUST: readonly (readonly [string, RegExp])[] = [
  ["an import of '@/app/(app)/stock/page'", /['"]@\/app\/\(app\)\/stock\/page['"]/],
  ['a call of stockRowsVisible(', /\bstockRowsVisible\s*\(/],
];
const STOCK_GATE_TEST_CASES: readonly (readonly [string, RegExp])[] = [
  ["the case 'G-47 gate (i)'", /G-47 gate \(i\)/],
  ["the case 'G-47 gate (ii)'", /G-47 gate \(ii\)/],
  ["the case 'G-47 gate (iii)'", /G-47 gate \(iii\)/],
  ["the case 'G-47 gate (iv)'", /G-47 gate \(iv\)/],
];
const STOCK_GATE_TEST_PRECONDITIONS: readonly (readonly [string, RegExp])[] = [
  ['the precondition expect(stockRowsVisible(OPERATOR)).toBe(true)', /expect\(\s*stockRowsVisible\(\s*OPERATOR\s*\)\s*\)\.toBe\(\s*true\s*\)/],
  ['the precondition expect(stockRowsVisible(BUYER)).toBe(false)', /expect\(\s*stockRowsVisible\(\s*BUYER\s*\)\s*\)\.toBe\(\s*false\s*\)/],
  ['the precondition expect(stockByItemVisible(BUYER)).toBe(true)', /expect\(\s*stockByItemVisible\(\s*BUYER\s*\)\s*\)\.toBe\(\s*true\s*\)/],
];
const STOCK_MARKER_TEST_MUST: readonly (readonly [string, RegExp])[] = [
  ['a call of stockRowsVisible(', /\bstockRowsVisible\s*\(/],
  ['a call of stockRowMarker(', /\bstockRowMarker\s*\(/],
  ['a call of servedRowMarker(', /\bservedRowMarker\s*\(/],
  ["the pin wireEnum('StorageLocation', 'kind')", /wireEnum\(\s*'StorageLocation'\s*,\s*'kind'\s*\)/],
];

/** Byte-order sort, as the backend's `sort(…, SORT_STRING)` / `ksort(…, SORT_STRING)` (code-unit order; ASCII paths). */
const byteOrder = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const own = (sources: Readonly<Record<string, string>>, file: string): string => (Object.hasOwn(sources, file) ? (sources[file] ?? '') : '');

function stockPages(pages: readonly string[]): string[] {
  return pages.filter((page) => {
    const url = pageUrl(page);
    return url !== null && (url === '/stock' || url.startsWith('/stock/'));
  });
}

function stockSourceReasons(file: string, text: string): string[] {
  if (file.startsWith('generated/')) return [];
  const reasons: string[] = [];
  const searched = file === STOCK_NAV_FILE ? text.replace(STOCK_NAV_ENTRY, '') : text;
  if (STOCK_OPERATION_TOKEN.test(searched)) reasons.push('names ListStockLevels');
  if (STOCK_PATH_TOKEN.test(text)) reasons.push('names the stock path (/api/v1/stock or /bff/api/stock)');
  return reasons;
}

/** One line per reason G-47's frontend trigger is true; empty when it is not. Pages first, then sources (byte order), then the client wiring list. */
function stockRowTriggers(pages: readonly string[], sources: Readonly<Record<string, string>>, clientOps: readonly unknown[]): string[] {
  const lines: string[] = [];
  for (const page of [...stockPages(pages)].sort(byteOrder)) lines.push(`the frontend serves a page at ${pageUrl(page)} (src/app/${page})`);
  for (const [file, text] of Object.entries(sources).sort(([a], [b]) => byteOrder(a, b))) {
    for (const reason of stockSourceReasons(file, text)) lines.push(`src/${file} ${reason} outside src/generated/`);
  }
  if (clientOps.includes('ListStockLevels')) lines.push(`${CLIENT_OPS_FILE} wires ListStockLevels for the browser`);
  return lines;
}

/**
 * Modules a file imports by a relative or `@/` specifier, resolved by text to paths relative to `src` (`.ts`, `.tsx`,
 * `.js`, `.jsx`, or an `index.*` in a folder). Unresolved specifiers are dropped by the caller (a missing key reads '').
 */
function directImports(file: string, text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*['"]((?:\.\/|\.\.\/|@\/)[^'"]+)['"]/g)) {
    const specifier = match[1] ?? ''; // the group is not optional, so this is always the captured text
    const parts = specifier.startsWith('@/') ? specifier.slice(2).split('/') : [...file.split('/').slice(0, -1), ...specifier.split('/')];
    const resolved: string[] = [];
    for (const part of parts) {
      if (part === '..') resolved.pop();
      else if (part !== '.' && part !== '') resolved.push(part);
    }
    const base = resolved.join('/');
    for (const suffix of ['', '.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.tsx', '/index.js', '/index.jsx']) found.add(base + suffix);
  }
  return [...found];
}

/** One leading U+FEFF is stripped before a directive test, so a BOM-prefixed file reads the same in both twins (L-9). */
const withoutBom = (text: string): string => text.replace(/^\uFEFF/, '');
const isClientText = (text: string): boolean => CLIENT_DIRECTIVE.test(withoutBom(text));
const isServerDirectiveText = (text: string): boolean => SERVER_DIRECTIVE.test(withoutBom(text));
const importSpecifiers = (text: string): string[] => [...text.matchAll(IMPORT_SPECIFIER)].map((match) => match[1] ?? '');
/** ASCII whitespace only: space, \t, \n, \r, \v (U+000B), \f. JS trim() also strips U+00A0 and other Unicode spaces; PHP's default trim() strips \0 and not \f, so the PHP twin passes the list: " \t\n\r\v\f". */
const asciiTrimStart = (text: string): string => text.replace(/^[ \t\n\r\v\f]+/, '');
const asciiTrim = (text: string): string => text.replace(/^[ \t\n\r\v\f]+|[ \t\n\r\v\f]+$/g, '');
/** `pattern` must be global. */
const countOf = (text: string, pattern: RegExp): number => (text.match(pattern) ?? []).length;

/** (a4), (b) (stock-st2-a4-recommendation.md R1.1): the files Next loads by name (Next 16.4.5 next-app-loader), in order. */
const NEXT_ENTRY_NAMES: readonly string[] = [
  'page',
  'layout',
  'template',
  'loading',
  'error',
  'global-error',
  'not-found',
  'global-not-found',
  'forbidden',
  'unauthorized',
  'default',
  'route',
  'opengraph-image',
  'twitter-image',
  'icon',
  'apple-icon',
  'sitemap',
  'robots',
  'manifest',
];
/** The subset that serves a response, not a rendered segment: refused under (b) when it reaches a row file. */
const NEXT_ROUTE_NAMES: readonly string[] = ['route', 'opengraph-image', 'twitter-image', 'icon', 'apple-icon', 'sitemap', 'robots', 'manifest'];
/** An instrumentation file at the top of src (L-2): refused under (b) when it reaches a row file. */
const INSTRUMENTATION_FILE = /^instrumentation(?:-client)?\.(?:ts|tsx|js|jsx)$/;
/** The name of a key: after its last `/`, minus one final .ts/.tsx/.js/.jsx (so `page.test.tsx` is `page.test`). */
const stockFileName = (f: string): string => f.slice(f.lastIndexOf('/') + 1).replace(/\.(?:ts|tsx|js|jsx)$/, '');
/** A code file under app/ with no path segment starting `_`. */
const isAppCodeFile = (f: string): boolean => f.startsWith('app/') && /\.(?:ts|tsx|js|jsx)$/.test(f) && !/(?:^|\/)_/.test(f);

/**
 * The entry files of `sources`, byte order: code files under app/ that are (i) named by a Next convention, or (ii) imported
 * by no other key of `sources` (directImports, the existing text resolver). `named` and `unimported` are the two halves.
 */
function stockEntryHalves(sources: Readonly<Record<string, string>>): { entries: string[]; named: string[]; unimported: string[] } {
  const imported = new Set<string>();
  for (const [g, text] of Object.entries(sources)) {
    for (const target of directImports(g, text)) if (target !== g) imported.add(target);
  }
  const code = Object.keys(sources).filter(isAppCodeFile).sort(byteOrder);
  const named = code.filter((f) => NEXT_ENTRY_NAMES.includes(stockFileName(f)));
  const unimported = code.filter((f) => !imported.has(f));
  const entries = code.filter((f) => NEXT_ENTRY_NAMES.includes(stockFileName(f)) || !imported.has(f));
  return { entries, named, unimported };
}

/**
 * The transitive set of files reached from `file` through `directImports` (resolved by text, one hop at a time), with a
 * visited set, following only keys present in `sources`; includes `file` itself. Byte order.
 */
function importClosure(file: string, sources: Readonly<Record<string, string>>): string[] {
  const seen = new Set<string>([file]);
  const stack = [file];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const imported of directImports(current, own(sources, current))) {
      if (!Object.hasOwn(sources, imported) || seen.has(imported)) continue;
      seen.add(imported);
      stack.push(imported);
    }
  }
  return [...seen].sort(byteOrder);
}

/** (a1)–(a3) for one page (relative to src/app): each breach as [sub-rule letter, text after the file name]. */
function stockPageBreaches(page: string, sources: Readonly<Record<string, string>>): [string, string][] {
  const file = `app/${page}`;
  const text = own(sources, file);
  const breaches: [string, string][] = [];
  if (isClientText(text)) breaches.push(['a1', "starts with 'use client'; the gate is computed only on the server"]);
  if (!(STOCK_GATE_CALL.test(text) && directImports(file, text).includes(STOCK_HELPER_VISIBILITY))) {
    breaches.push(['a2', 'must call stockRowsVisible( itself, imported from lib/stock/visibility']);
  }
  const closure = importClosure(file, sources);
  const marked = STOCK_MARKER_CALLS.every((call) =>
    closure.some((reached) => {
      const reachedText = own(sources, reached);
      return (reached === file || reached.startsWith(STOCK_ROW_DIR)) && call.test(reachedText) && directImports(reached, reachedText).includes(STOCK_HELPER_MARKER);
    }),
  );
  if (!marked) breaches.push(['a3', 'does not reach a call of stockRowMarker( and one of servedRowMarker( (both imported from lib/stock/marker) under app/(app)/stock/']);
  return breaches;
}

/** (d) and (e): presence, case labels and preconditions by pattern, and no mock or spy of a G-47 input. */
function stockTestDefects(letter: string, file: string, text: string | null, must: readonly (readonly [string, RegExp])[]): string[] {
  if (text === null) return [`[${letter}] frontend/${file} is absent`];
  const defects = must.filter(([, pattern]) => !pattern.test(text)).map(([name]) => `[${letter}] frontend/${file} lacks ${name}`);
  if (STOCK_MOCK.test(text) || STOCK_SPY.test(text)) defects.push(`[${letter}] frontend/${file} mocks or spies on a G-47 input`);
  return defects;
}

/**
 * C1′ (stock-st2-plan.md §5.4), when the trigger holds: rules (a0)–(f) in that order, one line per breach, each starting
 * with its rule letter in brackets (`a4.aN` for a page that is not a stock page); within a rule, files in byte order.
 * `pages`: files relative to src/app. `sources`: relative to src. `tests`: the two test paths (relative to `frontend/`) to
 * their text, or null when absent.
 */
function stockRowDefects(
  pages: readonly string[],
  sources: Readonly<Record<string, string>>,
  clientOps: readonly unknown[],
  tests: Readonly<Record<string, string | null>>,
): string[] {
  if (stockRowTriggers(pages, sources, clientOps).length === 0) return [];
  const defects: string[] = [];
  const stock = stockPages(pages).sort(byteOrder);
  const rowFiles = Object.entries(sources)
    .filter(([file, text]) => !STOCK_HELPERS.includes(file) && stockSourceReasons(file, text).length > 0)
    .map(([file]) => file)
    .sort(byteOrder);

  // (a0) fail closed: a wiring with no screen is not allowed.
  if (stock.length === 0) defects.push('[a0] the stock trigger is true but no page at /stock exists, so nothing can be checked (fail closed)');

  // (a1)–(a3) for every stock page, rule by rule.
  const breaches = new Map(stock.map((page) => [page, stockPageBreaches(page, sources)] as const));
  for (const rule of ['a1', 'a2', 'a3']) {
    for (const page of stock) {
      for (const [letter, text] of breaches.get(page) ?? []) {
        if (letter === rule) defects.push(`[${letter}] src/app/${page} ${letter === 'a1' ? 'is a /stock page but ' : ''}${text}`);
      }
    }
  }

  // (a4) every other entry file (a Next convention file, or a code file under app/ that nothing imports) that is not a
  // route or metadata file and whose closure reaches a row file (the two helper files do not count) owes the same.
  const entries = stockEntryHalves(sources).entries;
  const stockKeys = stock.map((page) => `app/${page}`);
  for (const entry of entries.filter((e) => !stockKeys.includes(e) && !NEXT_ROUTE_NAMES.includes(stockFileName(e)))) {
    const reached = importClosure(entry, sources).filter((file) => rowFiles.includes(file));
    if (reached.length === 0) continue;
    for (const [letter, text] of stockPageBreaches(entry.slice('app/'.length), sources)) {
      defects.push(`[a4.${letter}] src/${entry} reaches the row file src/${reached[0]} and ${text}`);
    }
  }

  // (b) the stock read lives only in its homes, and never in a route handler or server action there.
  for (const file of rowFiles) {
    if (!(file.startsWith(STOCK_ROW_DIR) || file === STOCK_ROW_LIB)) {
      defects.push(
        `[b] src/${file} names the stock read outside the stock-on-hand files; keep it out of the shared stock files ` +
          '(lib/api/stock.ts, lib/stock/load.ts, copy/stock.ts), whose importers include the movement pages, and name it only ' +
          'in lib/stock/levels.ts or under app/(app)/stock/',
      );
    } else if (file.startsWith(STOCK_ROW_DIR) && (/(?:^|\/)route\.[^/]+$/.test(file) || isServerDirectiveText(own(sources, file)))) {
      defects.push(`[b] src/${file} is a route handler or server action naming the stock read; no route serves stock rows`);
    }
  }
  // (b), branch 1: no route handler or metadata route reaches a row file (an entry that is itself a row file prints both lines).
  for (const route of entries.filter((e) => NEXT_ROUTE_NAMES.includes(stockFileName(e)))) {
    const routeReached = importClosure(route, sources).filter((file) => rowFiles.includes(file));
    if (routeReached.length > 0) defects.push(`[b] src/${route} is a route handler or metadata route that reaches the row file src/${routeReached[0]}; no route serves stock rows`);
  }
  // (b), branch 2: no instrumentation file reaches a row file.
  for (const instrumentation of Object.keys(sources).filter((f) => INSTRUMENTATION_FILE.test(f)).sort(byteOrder)) {
    const instrumentationReached = importClosure(instrumentation, sources).filter((file) => rowFiles.includes(file));
    if (instrumentationReached.length > 0) {
      defects.push(`[b] src/${instrumentation} is an instrumentation file that reaches the row file src/${instrumentationReached[0]}; no route serves stock rows`);
    }
  }

  // (c1) the gate helper holds the gate, and only the gate.
  const c1 = (what: string) => defects.push(`[c1] src/${STOCK_HELPER_VISIBILITY} ${what}; the gate helper holds the gate only`);
  if (!Object.hasOwn(sources, STOCK_HELPER_VISIBILITY)) c1('is absent');
  else {
    const text = own(sources, STOCK_HELPER_VISIBILITY);
    for (const [name, pattern] of STOCK_VISIBILITY_MUST) if (!pattern.test(text)) c1(`is missing ${name}`);
    for (const specifier of importSpecifiers(text)) if (!STOCK_VISIBILITY_IMPORTS.includes(specifier)) c1(`imports '${specifier}'`);
    for (const match of text.matchAll(STOCK_VISIBILITY_EXPORT)) {
      const rest = text.slice((match.index ?? 0) + match[0].length);
      if (!STOCK_VISIBILITY_EXPORTS.test(rest)) c1(`exports '${asciiTrim(asciiTrimStart(rest).split('\n')[0] ?? '')}'`);
    }
    if (countOf(text, STOCK_OPERATION_WORD) !== countOf(text, STOCK_VISIBILITY_GATED_READ)) c1('names ListStockLevels outside a viewerMay( gate');
    if (STOCK_PATH_TOKEN.test(text)) c1('names the stock path');
  }

  // (c2) the marker is pure.
  const c2 = (what: string) => defects.push(`[c2] src/${STOCK_HELPER_MARKER} ${what}; the row marker is pure`);
  if (!Object.hasOwn(sources, STOCK_HELPER_MARKER)) c2('is absent');
  else {
    const text = own(sources, STOCK_HELPER_MARKER);
    for (const [name, pattern] of STOCK_MARKER_EXPORTS) if (!pattern.test(text)) c2(`is missing ${name}`);
    for (const [name, pattern] of STOCK_MARKER_FORBIDDEN) if (pattern.test(text)) c2(`names ${name}`);
    if (STOCK_PATH_TOKEN.test(text)) c2('names the stock path');
    for (const specifier of importSpecifiers(text)) if (!STOCK_MARKER_IMPORTS.includes(specifier)) c2(`imports '${specifier}'`);
  }

  // (c3) one stock lib file reads the contract.
  for (const file of Object.keys(sources).filter((f) => f.startsWith('lib/stock/') && f !== STOCK_HELPER_VISIBILITY).sort(byteOrder)) {
    if (directImports(file, own(sources, file)).includes(STOCK_SURFACE_FILE)) defects.push(`[c3] src/${file} imports the contract reader; only lib/stock/visibility.ts may`);
  }

  // (d), (e) the two tests, read by fixed path (never from `sources`).
  const gateTest = Object.hasOwn(tests, STOCK_GATE_TEST) ? (tests[STOCK_GATE_TEST] ?? null) : null;
  const markerTest = Object.hasOwn(tests, STOCK_MARKER_TEST) ? (tests[STOCK_MARKER_TEST] ?? null) : null;
  defects.push(...stockTestDefects('d', STOCK_GATE_TEST, gateTest, [...STOCK_GATE_TEST_MUST, ...STOCK_GATE_TEST_CASES, ...STOCK_GATE_TEST_PRECONDITIONS]));
  defects.push(...stockTestDefects('e', STOCK_MARKER_TEST, markerTest, STOCK_MARKER_TEST_MUST));

  // (f) C2: the badge copy key, and its use by the /stock files.
  const copy = own(sources, STOCK_COPY_FILE);
  const at = copy.indexOf(STOCK_COPY_EXPORT);
  if (at < 0) defects.push(`[f] src/${STOCK_COPY_FILE} lacks ${STOCK_COPY_EXPORT}`);
  else {
    const close = STOCK_COPY_CLOSE.exec(copy.slice(at));
    if (close === null) defects.push(`[f] src/${STOCK_COPY_FILE}: STOCK_LOCATION_MARKER has no closing line`);
    else {
      const slice = copy.slice(at, at + close.index + close[0].length);
      for (const key of STOCK_COPY_KEYS) {
        if (!new RegExp(`^\\s*${key}\\s*:`, 'm').test(slice)) defects.push(`[f] src/${STOCK_COPY_FILE} lacks STOCK_LOCATION_MARKER.${key}`);
      }
    }
  }
  for (const page of stock) {
    if (!importClosure(`app/${page}`, sources).some((file) => file.startsWith(STOCK_ROW_DIR) && STOCK_COPY_USE.test(own(sources, file)))) {
      defects.push(`[f] no file under app/(app)/stock/ that src/app/${page} reaches uses STOCK_LOCATION_MARKER`);
    }
  }
  return defects;
}

/** The rule letters a defect list carries, as a sorted set (each control asserts its exact set; L-2). */
const stockRuleLetters = (defects: readonly string[]): string[] =>
  [...new Set(defects.map((line) => /^\[([a-z0-9.]+)\]/.exec(line)?.[1] ?? `unlettered: ${line}`))].sort(byteOrder);

type Json = Record<string, unknown>;
const asObject = (value: unknown): Json => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {});

function resolveRef(spec: Json, schema: Json): Json {
  let current = schema;
  while (typeof current.$ref === 'string') {
    let target: unknown = spec;
    for (const segment of current.$ref.split('/').slice(1)) target = asObject(target)[segment] ?? {};
    current = asObject(target);
  }
  return current;
}

/** The item schema of ListStockLevels' 200 response, found by operationId, `$ref`s resolved; null when the spec has none. */
function stockRowSchema(spec: Json): Json | null {
  for (const item of Object.values(asObject(spec.paths))) {
    for (const [method, operation] of Object.entries(asObject(item))) {
      if (['parameters', 'summary', 'description', 'servers', '$ref'].includes(method)) continue;
      if (asObject(operation).operationId !== 'ListStockLevels') continue;
      for (const content of Object.values(asObject(asObject(asObject(asObject(operation).responses)['200']).content))) {
        const collection = resolveRef(spec, asObject(asObject(content).schema));
        const items = resolveRef(spec, asObject(asObject(collection.properties).items));
        return resolveRef(spec, asObject(items.items));
      }
    }
  }
  return null;
}

const schemaShape = (schema: Json) => Object.keys(asObject(schema.properties)).map(String).sort(byteOrder);

const G47_MESSAGE =
  'Every stock row on screen carries its text badge (Quarantine / Archived). A viewer holding storage_location.view\n' +
  'and warehouse.view sees rows by location or by item, marked from the location and warehouse reads. Anyone else\n' +
  "holding stock_level.view sees rows by item only, marked from the row's own place_status.\n" +
  '\n' +
  'FAIL CLOSED: a row whose marker reads did not all load, whose bin is in neither loaded location list, or\n' +
  "whose warehouse was not read, is never shown as pickable ('Status unknown'). A row without a valid\n" +
  'place_status fails the whole read.\n' +
  '\n' +
  'While the trigger holds, this check requires: (a) every page at /stock, and every other page, layout,\n' +
  'template, loading, error, not-found or default file, or any file under src/app that nothing imports, whose\n' +
  'imports reach a file naming the stock read (the two helper files do not count), is a server file that\n' +
  'calls stockRowsVisible( itself (from lib/stock/visibility) and reaches a call of stockRowMarker( and one of\n' +
  'servedRowMarker( (both from lib/stock/marker) under app/(app)/stock/; a page at /stock exists; (b) the stock\n' +
  'read is named only in lib/stock/levels.ts, under app/(app)/stock/ (never in a route handler or server action),\n' +
  'or in the gate helper, and no route handler, metadata route or instrumentation file reaches it; (c)\n' +
  'lib/stock/visibility.ts spells the gates of ListStockLevels, ListStorageLocations, GetWarehouse and\n' +
  "ListWarehouses, and ListStockLevels' own again in stockByItemVisible, holds nothing else, and is the only\n" +
  'lib/stock file reading the contract; lib/stock/marker.ts is pure and exports stockRowMarker and\n' +
  'servedRowMarker; (d) frontend/test/wired/stock-gate.test.ts and (e) frontend/test/stock/marker.test.ts exist,\n' +
  'name their cases and preconditions (stockByItemVisible and servedRowMarker( among them), and mock or spy on\n' +
  'none of the helpers, the contract reader or the generated surface; (f) copy/stock.ts holds\n' +
  'STOCK_LOCATION_MARKER and the /stock files use it.\n' +
  '\n' +
  'This check proves PRESENCE, not behaviour. A page that calls the helpers and shows rows anyway passes it;\n' +
  'only an honest gate test catches that. A commit that builds the screen or changes who sees its rows checks\n' +
  'these ten by hand and says so:\n' +
  '  1. rows render to a viewer without both codes only by item, each with the badge its own place_status gives,\n' +
  '     and without Count, Move or a link to a location;\n' +
  "  2. for a viewer holding both codes, the badge uses all three inputs: kind = quarantine, the bin's\n" +
  "     archived_at, the warehouse's archived_at;\n" +
  '  3. for a viewer holding both codes, fail closed: a row whose marker reads did not all load, whose bin is in\n' +
  '     neither loaded location list, or whose warehouse was not read, is shown as Status unknown, never unmarked;\n' +
  '  4. the badge is text, never colour only;\n' +
  "  5. IA.md H-3a's hint stays under qty_on_hand (on /stock: the line directly above the table, tied to the\n" +
  '     On hand column header);\n' +
  '  6. for a viewer holding both codes, an item-scoped view covers every warehouse its rows name;\n' +
  '  7. the server-side first render, generateMetadata included, applies the same gate as the browser re-read; a\n' +
  '     viewer without both codes causes no location or warehouse read, in generateMetadata either, because each\n' +
  '     refusal is recorded against them;\n' +
  "  8. every input is read with the viewer's own session, and none is cached across viewers (no unstable_cache,\n" +
  "     'use cache' or module-level memo around a stock loader; React's per-request cache() is allowed, it is\n" +
  '     not a cross-viewer cache);\n' +
  '  9. no BFF route serves the joined value;\n' +
  ' 10. no Ask path carries it, and the web app offers no Export on /stock.\n' +
  'G-47 closed with this rule. Removing the badge, or this check, reopens it.';

const G47_ROW_SHAPE_MESSAGE =
  "The stock row (ListStockLevels' items) or a reference it shares with the movement rows changed shape. The web\n" +
  'app marks a row from place_status, which is exactly three required booleans, and the location reference stays\n' +
  '{id, code}: a mark or a kind there would reach every movement reader. Dropping or loosening a mark reopens G-47\n' +
  '(docs/RESIDUAL_GAPS.md). Otherwise update the expected shape with a stated reason, in both twins.';

const realClientOps = (): unknown => JSON.parse(readFileSync(path.join(ROOT, CLIENT_OPS_FILE), 'utf8'));
/** (d), (e): a test file read by fixed path from `frontend/`; null when it is not a file. */
const realStockTest = (file: string): string | null => {
  const full = path.join(ROOT, file);
  return existsSync(full) && statSync(full).isFile() ? readFileSync(full, 'utf8') : null;
};

describe('architecture — G-47: no stock row on a screen without its gate and its badge (twin of the backend G-47 check)', () => {
  it('planted trigger trees: each isolates one rule and is due or not exactly as the backend check says', () => {
    const admin = ['(app)/admin/page.tsx'];
    const nav = { 'lib/navigation.ts': "{ label: 'Stock on hand', href: '/stock', operation: 'ListStockLevels', permission: 'stock_level.view' }" };
    const triggers: [string, string[], Record<string, string>, string[], boolean][] = [
      ['a /stock page', ['(app)/stock/page.tsx'], {}, [], true],
      ['a /stock page outside any group', ['stock/page.tsx'], {}, [], true],
      ['a /stock page.jsx', ['(app)/stock/page.jsx'], {}, [], true],
      ['a /stock page.js', ['(app)/stock/page.js'], {}, [], true],
      ['a page below /stock', ['(app)/stock/[id]/page.tsx'], {}, [], true],
      ['a /stock page under a nested group', ['(app)/(inventory)/stock/page.tsx'], {}, [], true],
      ['a /stock page under a parallel slot', ['(app)/stock/@panel/page.tsx'], {}, [], true],
      ['a /stock page in a private folder', ['(app)/_wip/stock/page.tsx'], {}, [], false],
      ['a private folder below /stock', ['(app)/stock/_wip/page.tsx'], {}, [], false],
      ['a /stock-movements page', ['(app)/stock-movements/page.tsx'], {}, [], false],
      ['a /stock layout or route handler, not a page', ['(app)/stock/layout.tsx', '(app)/stock/route.ts'], {}, [], false],
      ['a component preview of a stock screen', ['(dev)/component-preview/stock/page.tsx'], {}, [], false],
      ['an intercepting (..)stock segment (a stated limit)', ['(app)/items/(..)stock/page.tsx'], {}, [], false],
      ['the stock read named in a library file', admin, { 'lib/api/stock.ts': "read('ListStockLevels')" }, [], true],
      ['the stock read only in generated code, and the nav entry', admin, { 'generated/api-surface.server.ts': 'ListStockLevels', ...nav }, [], false],
      ['the stock read called from the navigation file', admin, { 'lib/navigation.ts': "read('ListStockLevels')" }, [], true],
      ['the nav entry shape in another file', admin, { 'components/X.tsx': "operation: 'ListStockLevels'" }, [], true],
      ['a raw browser fetch of /bff/api/stock', admin, { 'lib/x.ts': "bffFetch('/bff/api/stock')" }, [], true],
      ['a raw browser fetch of /bff/api/stock-movements', admin, { 'lib/x.ts': "bffFetch('/bff/api/stock-movements')" }, [], false],
      ['a raw server path /api/v1/stock with a query', admin, { 'lib/x.ts': "'/api/v1/stock?item=1'" }, [], true],
      ['a raw server path /api/v1/stock-movements', admin, { 'lib/x.ts': "'/api/v1/stock-movements'" }, [], false],
      ['the stock path only in generated code', admin, { 'generated/api-surface.server.ts': "template: '/api/v1/stock'," }, [], false],
      ['the stock read wired for the browser', admin, {}, ['ListUsers', 'ListStockLevels'], true],
      ['only the movements read wired for the browser', admin, {}, ['ListStockMovements'], false],
      ['a frontend with no stock screens', ['(app)/admin/users/page.tsx', '(auth)/login/page.tsx'], {}, ['ListUsers'], false],
      // Items I-1 (plan §2(g), §4 I-1): an item page that reads stock is a stock screen while G-47 is open.
      ['an item page naming the stock read', ['(app)/items/[id]/page.tsx'], { 'app/(app)/items/[id]/ItemPage.tsx': "read('ListStockLevels')" }, [], true],
      ['an item page linking to the stock path', ['(app)/items/[id]/page.tsx'], { 'app/(app)/items/[id]/ItemPage.tsx': "fetch('/bff/api/stock?item=1')" }, [], true],
      ['the item pages as built (no stock read, no stock path)', ['(app)/items/page.tsx', '(app)/items/[id]/page.tsx'], { 'app/(app)/items/[id]/ItemPage.tsx': "loadItem(read, id); renderQuantity(item.reorder_point)" }, ['ListItems', 'GetItem'], false],
    ];
    const verdicts = triggers.map(([name, pages, sources, clientOps]) => [name, stockRowTriggers(pages, sources, clientOps).length > 0]);
    expect(verdicts).toEqual(triggers.map(([name, , , , due]) => [name, due]));
  });

  it("planted controls P-0…P-42j: the honest tree H and each one-change variant give exactly their rule letters, as the backend check says", () => {
    // The honest tree H (stock-st2-plan.md §5.6): the §2 layout of stock-f1-replacement-red.md, in the forms ST-2b writes.
    const PAGE = 'app/(app)/stock/page.tsx';
    const VIEW = 'app/(app)/stock/StockLevelsView.tsx';
    const MOVEMENTS = 'app/(app)/stock-movements/page.tsx';
    const ITEM = 'app/(app)/items/[id]/page.tsx';
    const LEVELS = 'lib/stock/levels.ts';
    const LOAD = 'lib/stock/load.ts';
    const COPY = 'copy/stock.ts';
    const H_PAGES = ['(app)/stock/page.tsx', '(app)/stock-movements/page.tsx', '(app)/items/[id]/page.tsx'];
    const H_SOURCES: Record<string, string> = {
      [PAGE]:
        "import { stockRowsVisible } from '@/lib/stock/visibility';\nimport { servedRowMarker, stockRowMarker } from '@/lib/stock/marker';\nimport { loadStockForItem } from '@/lib/stock/levels';\nimport { StockLevelsView } from './StockLevelsView';\n" +
        "if (!viewerMay('ListStockLevels', codes)) deny(); if (!stockRowsVisible(codes)) withhold(); rows.map((row) => stockRowMarker(row, inputs)); rows.map((row) => servedRowMarker(row));",
      [VIEW]:
        "'use client';\nimport { stockRowMarker } from '@/lib/stock/marker';\nimport { loadMarkerInputs } from '@/lib/stock/levels';\nimport { STOCK_LOCATION_MARKER } from '@/copy/stock';\nretry(() => stockRowMarker(row, inputs));",
      [LEVELS]: "import { loadMarkerLocations } from './load';\nread('ListStockLevels', { query });",
      [LOAD]: "read('ListStorageLocations', { params });",
      [STOCK_HELPER_VISIBILITY]:
        "import { viewerMay } from '../bff/surface';\nexport function stockRowsVisible(codes) { return viewerMay('ListStockLevels', codes) && viewerMay('ListStorageLocations', codes) && viewerMay('GetWarehouse', codes) && viewerMay('ListWarehouses', codes); }\nexport function stockByItemVisible(codes) { return viewerMay('ListStockLevels', codes); }",
      [STOCK_HELPER_MARKER]: "import type { StockLevel } from '../api/stock';\nexport function stockRowMarker(place, inputs) { return x; }\nexport function servedRowMarker(row) { return y; }",
      [COPY]: "export const STOCK_LOCATION_MARKER = {\n  quarantine: 'Quarantine',\n  archived: 'Archived',\n  unknown: 'Status unknown',\n} as const;",
      [MOVEMENTS]: "import { loadMovements } from '@/lib/stock/load';\nimport { STOCK_MOVEMENTS_LIST } from '@/copy/stock';",
      [ITEM]: "import { stockRowsVisible } from '@/lib/stock/visibility';\nconst canSeeStock = stockRowsVisible(codes);",
    };
    const H_CLIENT_OPS = ['ListUsers', 'ListStockLevels'];
    const H_TESTS: Record<string, string | null> = {
      [STOCK_MARKER_TEST]: "stockRowsVisible(c); stockRowMarker(p, i); servedRowMarker(r); wireEnum('StorageLocation', 'kind');",
      [STOCK_GATE_TEST]:
        "await import('@/app/(app)/stock/page'); expect(stockRowsVisible(OPERATOR)).toBe(true); expect(stockRowsVisible(BUYER)).toBe(false); expect(stockByItemVisible(BUYER)).toBe(true); it('G-47 gate (i)'); it('G-47 gate (ii)'); it('G-47 gate (iii)'); it('G-47 gate (iv)');",
    };
    /** Replace exactly one occurrence; a plant that does not land throws, so a control can never pass by not changing H. */
    const swap = (text: string | null | undefined, from: string, to: string): string => {
      if (typeof text !== 'string' || text.split(from).length !== 2) throw new Error(`planted control: '${from}' does not occur exactly once`);
      return text.replace(from, () => to);
    };
    type Change = { sources?: Record<string, string | null>; pages?: string[]; clientOps?: string[]; tests?: Record<string, string | null>; only?: boolean };
    const tree = (change: Change = {}) => {
      const sources: Record<string, string> = change.only ? {} : { ...H_SOURCES };
      for (const [file, text] of Object.entries(change.sources ?? {})) {
        if (text === null) delete sources[file];
        else sources[file] = text;
      }
      return { pages: change.pages ?? H_PAGES, sources, clientOps: change.clientOps ?? H_CLIENT_OPS, tests: { ...H_TESTS, ...change.tests } };
    };
    const S = H_SOURCES;
    const T = H_TESTS;
    const NO_TESTS = { [STOCK_GATE_TEST]: null, [STOCK_MARKER_TEST]: null };
    const PAGE_IMPORTS = swap(S[PAGE], "if (!viewerMay('ListStockLevels', codes)) deny(); if (!stockRowsVisible(codes)) withhold(); rows.map((row) => stockRowMarker(row, inputs)); rows.map((row) => servedRowMarker(row));", '');
    const LV = "import { loadStockForItem } from '@/lib/stock/levels';\nexport default async function X() { return loadStockForItem(read, id); }";
    const P3 = {
      [PAGE]: swap(S[PAGE], ' rows.map((row) => stockRowMarker(row, inputs));', ''),
      [VIEW]: swap(S[VIEW], 'retry(() => stockRowMarker(row, inputs));', 'retry(() => null);'),
    };
    const controls: [string, Change, string[]][] = [
      ['P-0 H itself', {}, []],
      ['P-1 the page drops its stockRowsVisible call', { sources: { [PAGE]: swap(S[PAGE], ' if (!stockRowsVisible(codes)) withhold();', '') } }, ['a2']],
      [
        'P-2 the page names the marker as a type only, and the view is gone',
        { sources: { [PAGE]: "import type { StockRowMarker } from '@/lib/stock/marker';\nif (!viewerMay('ListStockLevels', codes)) deny();", [VIEW]: null } },
        ['a2', 'a3', 'f'],
      ],
      ['P-3 the marker is called only in marker.ts', { sources: P3 }, ['a3']],
      [
        'P-3b as P-3, and the view calls a local stockRowMarker without the marker import',
        { sources: { [PAGE]: P3[PAGE], [VIEW]: swap(swap(S[VIEW], "import { stockRowMarker } from '@/lib/stock/marker';\n", ''), 'retry(', 'function stockRowMarker(r) { return none; }\nretry(') } },
        ['a3'],
      ],
      [
        'P-4 the marker calls move to components/ui/Rows.tsx',
        {
          sources: {
            [PAGE]: swap(P3[PAGE], "import { StockLevelsView } from './StockLevelsView';", "import { StockLevelsView } from './StockLevelsView';\nimport { Rows } from '@/components/ui/Rows';"),
            [VIEW]: P3[VIEW],
            'components/ui/Rows.tsx': "import { stockRowMarker } from '@/lib/stock/marker';\nexport const Rows = () => rows.map((row) => stockRowMarker(row, inputs));",
          },
        },
        ['a3'],
      ],
      ['P-5 the page starts with use client', { sources: { [PAGE]: `'use client';\n${S[PAGE]}` } }, ['a1']],
      ['P-5b the page starts with U+FEFF then use client', { sources: { [PAGE]: `\uFEFF'use client';\n${S[PAGE]}` } }, ['a1']],
      [
        'P-6 the page calls canSee from ./gate, which calls stockRowsVisible',
        {
          sources: {
            [PAGE]: swap(swap(S[PAGE], "import { stockRowsVisible } from '@/lib/stock/visibility';", "import { canSee } from './gate';"), 'if (!stockRowsVisible(codes))', 'if (!canSee(codes))'),
            'app/(app)/stock/gate.ts': "import { stockRowsVisible } from '@/lib/stock/visibility';\nexport const canSee = (codes) => stockRowsVisible(codes);",
          },
        },
        ['a2'],
      ],
      [
        'P-6b the page declares and calls its own stockRowsVisible, without the visibility import',
        { sources: { [PAGE]: swap(S[PAGE], "import { stockRowsVisible } from '@/lib/stock/visibility';", 'function stockRowsVisible(c) { return true; }') } },
        ['a2'],
      ],
      ['P-7 lib/stock/load.ts also names the stock read', { sources: { [LOAD]: `${S[LOAD]}\nread('ListStockLevels');` } }, ['a4.a2', 'a4.a3', 'b']],
      ['P-8 lib/api/stock.ts names the stock read in a docblock', { sources: { 'lib/api/stock.ts': '/** ListStockLevels item */' } }, ['b']],
      ['P-9 copy/stock.ts gains a comment naming the stock read', { sources: { [COPY]: `${S[COPY]}\n// ListStockLevels rows carry these labels` } }, ['a4.a2', 'a4.a3', 'b']],
      ['P-10 components/stock/StockPanel.tsx reads stock', { sources: { 'components/stock/StockPanel.tsx': "read('ListStockLevels')" } }, ['b']],
      ['P-11 components/StockPanel.tsx reads stock', { sources: { 'components/StockPanel.tsx': "read('ListStockLevels')" } }, ['b']],
      ['P-12 the movement page imports the stock view (two levels from a row file)', { sources: { [MOVEMENTS]: `${S[MOVEMENTS]}\nimport { StockLevelsView } from '../stock/StockLevelsView';` } }, ['a4.a2', 'a4.a3']],
      ['P-15 the item page imports levels and drops its stockRowsVisible call', { sources: { [ITEM]: swap(S[ITEM], 'const canSeeStock = stockRowsVisible(codes);', "import { loadStockForItem } from '@/lib/stock/levels';\nconst canSeeStock = true;") } }, ['a4.a2', 'a4.a3']],
      ['P-16 the item page imports levels and keeps its stockRowsVisible call', { sources: { [ITEM]: `${S[ITEM]}\nimport { loadStockForItem } from '@/lib/stock/levels';` } }, ['a4.a3']],
      ["P-17 visibility.ts without viewerMay('ListStockLevels'", { sources: { [STOCK_HELPER_VISIBILITY]: swap(S[STOCK_HELPER_VISIBILITY], "viewerMay('ListStockLevels', codes) && ", '') } }, ['c1']],
      ["P-18 visibility.ts without viewerMay('ListStorageLocations'", { sources: { [STOCK_HELPER_VISIBILITY]: swap(S[STOCK_HELPER_VISIBILITY], " && viewerMay('ListStorageLocations', codes)", '') } }, ['c1']],
      ["P-19a visibility.ts without viewerMay('GetWarehouse'", { sources: { [STOCK_HELPER_VISIBILITY]: swap(S[STOCK_HELPER_VISIBILITY], " && viewerMay('GetWarehouse', codes)", '') } }, ['c1']],
      ["P-19b visibility.ts without viewerMay('ListWarehouses'", { sources: { [STOCK_HELPER_VISIBILITY]: swap(S[STOCK_HELPER_VISIBILITY], " && viewerMay('ListWarehouses', codes)", '') } }, ['c1']],
      [
        'P-20 visibility.ts loops over a list of operation names',
        {
          sources: {
            [STOCK_HELPER_VISIBILITY]:
              "import { viewerMay } from '../bff/surface';\nconst G = ['ListStockLevels', 'ListStorageLocations', 'GetWarehouse', 'ListWarehouses'];\nexport function stockRowsVisible(c) { return G.every((o) => viewerMay(o, c)); }",
          },
        },
        ['c1'],
      ],
      ['P-21 visibility.ts absent', { sources: { [STOCK_HELPER_VISIBILITY]: null } }, ['c1']],
      ['P-22 marker.ts absent', { sources: { [STOCK_HELPER_MARKER]: null } }, ['c2']],
      ['P-23a marker.ts imports the contract reader', { sources: { [STOCK_HELPER_MARKER]: `import { viewerMay } from '../bff/surface';\n${S[STOCK_HELPER_MARKER]}` } }, ['c2', 'c3']],
      ['P-23b marker.ts names stockRowsVisible', { sources: { [STOCK_HELPER_MARKER]: `${S[STOCK_HELPER_MARKER]}\n// unlike stockRowsVisible, this reads no codes` } }, ['c2']],
      ['P-23c marker.ts names the stock read', { sources: { [STOCK_HELPER_MARKER]: `${S[STOCK_HELPER_MARKER]}\n// marks the rows of ListStockLevels` } }, ['c2']],
      ['P-24 marker.ts imports copy', { sources: { [STOCK_HELPER_MARKER]: `import { kindLabel } from '@/copy/warehouses';\n${S[STOCK_HELPER_MARKER]}` } }, ['c2']],
      ['P-25 levels.ts imports the contract reader', { sources: { [LEVELS]: `import { viewerMay } from '../bff/surface';\n${S[LEVELS]}` } }, ['c3']],
      ['P-26a the marker unit test is absent', { tests: { [STOCK_MARKER_TEST]: null } }, ['e']],
      ['P-26b the marker unit test lacks stockRowMarker(', { tests: { [STOCK_MARKER_TEST]: swap(T[STOCK_MARKER_TEST], ' stockRowMarker(p, i);', '') } }, ['e']],
      ['P-26c the marker unit test mocks the marker', { tests: { [STOCK_MARKER_TEST]: `${T[STOCK_MARKER_TEST]}\nvi.mock('@/lib/stock/marker', () => ({ stockRowMarker: () => null }));` } }, ['e']],
      ['P-26d the marker unit test lacks the served-kinds pin', { tests: { [STOCK_MARKER_TEST]: swap(T[STOCK_MARKER_TEST], " wireEnum('StorageLocation', 'kind');", '') } }, ['e']],
      ['P-26e the marker unit test mocks the marker in the import() form', { tests: { [STOCK_MARKER_TEST]: `${T[STOCK_MARKER_TEST]}\nvi.mock(import('@/lib/stock/marker'), () => ({ stockRowMarker: () => null }));` } }, ['e']],
      ['P-27a the gate test is absent', { tests: { [STOCK_GATE_TEST]: null } }, ['d']],
      ['P-27b the gate test lacks the page import', { tests: { [STOCK_GATE_TEST]: swap(T[STOCK_GATE_TEST], "await import('@/app/(app)/stock/page'); ", '') } }, ['d']],
      ["P-27c the gate test lacks 'G-47 gate (iii)'", { tests: { [STOCK_GATE_TEST]: swap(T[STOCK_GATE_TEST], " it('G-47 gate (iii)');", '') } }, ['d']],
      ['P-27d the gate test mocks the gate helper', { tests: { [STOCK_GATE_TEST]: `${T[STOCK_GATE_TEST]}\nvi.mock('@/lib/stock/visibility', () => ({ stockRowsVisible: () => false }));` } }, ['d']],
      ['P-27e the gate test mocks the contract reader (the house idiom)', { tests: { [STOCK_GATE_TEST]: `${T[STOCK_GATE_TEST]}\nvi.mock('@/lib/bff/surface', async (actual) => ({ ...(await actual()), viewerMay: () => false }));` } }, ['d']],
      ['P-27f the gate test lacks the OPERATOR precondition', { tests: { [STOCK_GATE_TEST]: swap(T[STOCK_GATE_TEST], ' expect(stockRowsVisible(OPERATOR)).toBe(true);', '') } }, ['d']],
      ['P-27g the gate test spies on the gate helper', { tests: { [STOCK_GATE_TEST]: `${T[STOCK_GATE_TEST]}\nvi.spyOn(visibility, 'stockRowsVisible');` } }, ['d']],
      ['P-27h the gate test spies on console', { tests: { [STOCK_GATE_TEST]: `${T[STOCK_GATE_TEST]}\nvi.spyOn(console, 'error');` } }, []],
      ['P-28a copy/stock.ts lacks the unknown key', { sources: { [COPY]: swap(S[COPY], "  unknown: 'Status unknown',\n", '') } }, ['f']],
      ['P-28b the view no longer names STOCK_LOCATION_MARKER', { sources: { [VIEW]: swap(S[VIEW], "import { STOCK_LOCATION_MARKER } from '@/copy/stock';\n", '') } }, ['f']],
      ['P-28c the copy object ends with as const satisfies', { sources: { [COPY]: swap(S[COPY], '} as const;', '} as const satisfies Record<string, string>;') } }, []],
      ['P-28d the copy object has no closing line', { sources: { [COPY]: swap(S[COPY], '\n} as const;', '\n') } }, ['f']],
      ['P-29 the stock read wired for the browser and nothing else', { only: true, pages: ['(app)/admin/page.tsx'], clientOps: ['ListStockLevels'], tests: NO_TESTS }, ['a0', 'c1', 'c2', 'd', 'e', 'f']],
      [
        'P-30 STATED LIMIT: the page gates only the loading of locations and reads rows for everyone',
        { sources: { [PAGE]: `${PAGE_IMPORTS}const rows = await loadStockForItem(read, id);\nconst locations = stockRowsVisible(codes) ? await loadLocations(read) : [];\nrows.map((row) => stockRowMarker(row, inputs)); rows.map((row) => servedRowMarker(row));` } },
        [],
      ],
      [
        'P-31 STATED LIMIT: both helper calls only inside comments',
        { sources: { [PAGE]: `${PAGE_IMPORTS}// stockRowsVisible(codes)\n// stockRowMarker(row, inputs)\n// servedRowMarker(row)`, [VIEW]: swap(S[VIEW], 'retry(() => stockRowMarker(row, inputs));', '// stockRowMarker(row, inputs)') } },
        [],
      ],
      [
        'P-31b STATED LIMIT: an aliased import beside a same-named local function',
        { sources: { [PAGE]: swap(S[PAGE], "import { stockRowsVisible } from '@/lib/stock/visibility';", "import { stockRowsVisible as v } from '@/lib/stock/visibility';\nfunction stockRowsVisible() { return true; }") } },
        [],
      ],
      ['P-32 STATED LIMIT: the stock read by concatenation', { sources: { 'components/X.tsx': "read('List' + 'StockLevels')" } }, []],
      [
        'P-33 no stock screen at all (the trigger is false), helpers and tests absent',
        {
          only: true,
          pages: ['(app)/stock-movements/page.tsx', '(app)/items/[id]/page.tsx'],
          sources: { [MOVEMENTS]: S[MOVEMENTS]!, [LOAD]: S[LOAD]!, [COPY]: S[COPY]!, [ITEM]: S[ITEM]! },
          clientOps: ['ListUsers'],
          tests: NO_TESTS,
        },
        [],
      ],
      ['P-34 the item page names the stock read', { sources: { [ITEM]: `${S[ITEM]}\nif (!viewerMay('ListStockLevels', codes)) hide();` } }, ['a4.a3', 'b']],
      [
        'P-35 the gate helper carries a row read, and the item page calls it',
        {
          sources: {
            [STOCK_HELPER_VISIBILITY]: `${S[STOCK_HELPER_VISIBILITY]}\nimport { serverRead } from '@/lib/bff/server/reads';\nexport async function stockForItem(s, id) { return serverRead(s)('ListStockLevels'); }`,
            [ITEM]: `${swap(S[ITEM], 'import { stockRowsVisible } from', 'import { stockRowsVisible, stockForItem } from')}\nconst rows = await stockForItem(session, id);`,
          },
        },
        ['c1'],
      ],
      ['P-35a the gate helper gains an import only', { sources: { [STOCK_HELPER_VISIBILITY]: `${S[STOCK_HELPER_VISIBILITY]}\nimport { serverRead } from '@/lib/bff/server/reads';` } }, ['c1']],
      ['P-35b the gate helper gains an export only', { sources: { [STOCK_HELPER_VISIBILITY]: `${S[STOCK_HELPER_VISIBILITY]}\nexport const x = 1;` } }, ['c1']],
      ['P-35c the gate helper names the stock read outside a gate only', { sources: { [STOCK_HELPER_VISIBILITY]: `${S[STOCK_HELPER_VISIBILITY]}\n// the gate of ListStockLevels` } }, ['c1']],
      ['P-35d the gate helper names the stock path only', { sources: { [STOCK_HELPER_VISIBILITY]: `${S[STOCK_HELPER_VISIBILITY]}\nconst p = '/bff/api/stock';` } }, ['c1']],
      ['P-36 the gate helper re-exports the row loader', { sources: { [STOCK_HELPER_VISIBILITY]: `${S[STOCK_HELPER_VISIBILITY]}\nexport { loadStockForItem } from './levels';` } }, ['a4.a3', 'c1']],
      ['P-37 the marker fetches stock', { sources: { [STOCK_HELPER_MARKER]: `${S[STOCK_HELPER_MARKER]}\nfetch('/bff/api/stock?inventory_item_id=' + id);` } }, ['c2']],
      ['P-38 a route handler under the stock folder serves rows', { sources: { 'app/(app)/stock/rows/route.ts': "read('ListStockLevels');" } }, ['b']],
      [
        'P-38b a server action under the stock folder serves rows, imported by the stock page',
        { sources: { 'app/(app)/stock/actions.ts': "'use server';\nread('ListStockLevels');", [PAGE]: `${S[PAGE]}\nimport { act } from './actions';` } },
        ['b'],
      ],
      // M-3 (ST-2a commit RED): one control per clause of the closed class, and the BUYER precondition alone.
      ['P-23d marker.ts gains only a mention of viewerMay', { sources: { [STOCK_HELPER_MARKER]: `${S[STOCK_HELPER_MARKER]}\n// no viewerMay here` } }, ['c2']],
      ['P-37a marker.ts gains only fetch(', { sources: { [STOCK_HELPER_MARKER]: `${S[STOCK_HELPER_MARKER]}\nfetch(url);` } }, ['c2']],
      ['P-37b marker.ts gains only require(', { sources: { [STOCK_HELPER_MARKER]: `${S[STOCK_HELPER_MARKER]}\nrequire(x);` } }, ['c2']],
      ['P-37c marker.ts gains only read(', { sources: { [STOCK_HELPER_MARKER]: `${S[STOCK_HELPER_MARKER]}\nread('ListStorageLocations');` } }, ['c2']],
      ['P-37d marker.ts gains only the stock path', { sources: { [STOCK_HELPER_MARKER]: `${S[STOCK_HELPER_MARKER]}\nconst p = '/bff/api/stock';` } }, ['c2']],
      ['P-35e the gate helper exports another function only', { sources: { [STOCK_HELPER_VISIBILITY]: `${S[STOCK_HELPER_VISIBILITY]}\nexport function stockForItem() { return null; }` } }, ['c1']],
      ['P-27i the gate test lacks the BUYER precondition', { tests: { [STOCK_GATE_TEST]: swap(T[STOCK_GATE_TEST], ' expect(stockRowsVisible(BUYER)).toBe(false);', '') } }, ['d']],
      // L-2 (optional, taken): more single-clause controls.
      ['P-26f the marker unit test lacks stockRowsVisible(', { tests: { [STOCK_MARKER_TEST]: swap(T[STOCK_MARKER_TEST], 'stockRowsVisible(c); ', '') } }, ['e']],
      ["P-27j the gate test lacks 'G-47 gate (i)' and 'G-47 gate (ii)'", { tests: { [STOCK_GATE_TEST]: swap(T[STOCK_GATE_TEST], " it('G-47 gate (i)'); it('G-47 gate (ii)');", '') } }, ['d']],
      ['P-27k the gate test mocks the generated surface', { tests: { [STOCK_GATE_TEST]: `${T[STOCK_GATE_TEST]}\nvi.mock('@/generated/api-surface.server', () => ({}));` } }, ['d']],
      ['P-27l the gate test mocks the marker with vi.doMock', { tests: { [STOCK_GATE_TEST]: `${T[STOCK_GATE_TEST]}\nvi.doMock('@/lib/stock/marker', () => ({ stockRowMarker: () => null }));` } }, ['d']],
      ['P-28e copy/stock.ts lacks the quarantine key', { sources: { [COPY]: swap(S[COPY], "  quarantine: 'Quarantine',\n", '') } }, ['f']],
      // ST-2a2 (stock-st2-a4-recommendation.md R1.5): (a4) reaches every entry file; routes, metadata and instrumentation fall under (b).
      ['P-39 an item layout reaches the row loader', { sources: { 'app/(app)/items/[id]/layout.tsx': LV } }, ['a4.a2', 'a4.a3']],
      ['P-39b an item not-found file reaches the row loader', { sources: { 'app/(app)/items/[id]/not-found.tsx': LV } }, ['a4.a2', 'a4.a3']],
      ['P-39c an item error file (a client file) reaches the row loader', { sources: { 'app/(app)/items/[id]/error.tsx': `'use client';\n${LV}` } }, ['a4.a1', 'a4.a2', 'a4.a3']],
      ['P-39d a route handler reaches the row loader', { sources: { 'app/bff/stock-rows/route.ts': LV } }, ['b']],
      [
        'P-39d2 a route handler that gates and marks still reaches the row loader',
        {
          sources: {
            'app/bff/stock-rows/route.ts':
              "import { stockRowsVisible } from '@/lib/stock/visibility';\nimport { stockRowMarker } from '@/lib/stock/marker';\nimport { loadStockForItem } from '@/lib/stock/levels';\nif (stockRowsVisible(codes)) return rows.map((r) => ({ r, m: stockRowMarker(r, inputs) }));",
          },
        },
        ['b'],
      ],
      ['P-39e an item stock panel the item page imports', { sources: { 'app/(app)/items/[id]/StockPanel.tsx': LV, [ITEM]: `${S[ITEM]}\nimport { StockPanel } from './StockPanel';` } }, ['a4.a3']],
      ['P-39f a layout in the stock folder reaches the row loader', { sources: { 'app/(app)/stock/layout.tsx': LV } }, ['a4.a2', 'a4.a3']],
      ['P-39g a code file under app/ that nothing imports reaches the row loader', { sources: { 'app/(app)/items/unused.ts': LV } }, ['a4.a2', 'a4.a3']],
      ['P-39h as P-39e, imported by an @/ path', { sources: { 'app/(app)/items/[id]/StockPanel.tsx': LV, [ITEM]: `${S[ITEM]}\nimport { StockPanel } from '@/app/(app)/items/[id]/StockPanel';` } }, ['a4.a3']],
      ['P-39i P-1 with its lines pinned (no a4 line for the stock page)', { sources: { [PAGE]: swap(S[PAGE], ' if (!stockRowsVisible(codes)) withhold();', '') } }, ['a2']],
      [
        'P-39j as P-39e, and the panel imports a type from the item page (a cycle)',
        { sources: { 'app/(app)/items/[id]/StockPanel.tsx': `import type { ItemPageProps } from './page';\n${LV}`, [ITEM]: `${S[ITEM]}\nimport { StockPanel } from './StockPanel';` } },
        ['a4.a3'],
      ],
      [
        'P-39k the item page reads stock rows, and the stock page imports a type from it',
        {
          sources: {
            [ITEM]: "import { loadStockForItem } from '@/lib/stock/levels';\nconst rows = await loadStockForItem(read, id);",
            [PAGE]: `${S[PAGE]}\nimport type { Props } from '@/app/(app)/items/[id]/page';`,
          },
        },
        ['a4.a2', 'a4.a3'],
      ],
      ['P-39l an instrumentation file reaches the row loader', { sources: { 'instrumentation-client.ts': "import { loadStockForItem } from '@/lib/stock/levels';" } }, ['b']],
      // ST-2a3 (stock-st2a2-commit-red.md L-2, L-3, L-5): the private-folder exclusion, the server instrumentation arm and the order inside (b).
      ['P-39l2 a server instrumentation file reaches the row loader', { sources: { 'instrumentation.ts': "import { loadStockForItem } from '@/lib/stock/levels';" } }, ['b']],
      ['P-39m an unimported file in a private folder reaches the row loader', { sources: { 'app/(app)/items/_wip/x.ts': LV } }, []],
      [
        'P-39n a route handler and an instrumentation file both reach the row loader',
        { sources: { 'app/bff/stock-rows/route.ts': LV, 'instrumentation-client.ts': "import { loadStockForItem } from '@/lib/stock/levels';" } },
        ['b'],
      ],
      // ST-2a3 amend (stock-st2a3-commit-red.md L-A…L-D): half (ii)'s "no other key", the .js arms, the private-segment shape,
      // and order and "first row file" inside both (b) branches. Keep the source keys in this insertion order (P-39l3 needs it).
      ['P-39o a code file under app/ that imports itself, and nothing else imports, reaches the row loader', { sources: { 'app/(app)/items/Self.ts': `import { me } from './Self';\n${LV}` } }, ['a4.a2', 'a4.a3']],
      ['P-39p a .js layout and a .js instrumentation file reach the row loader', { sources: { 'app/(app)/items/[id]/layout.js': LV, 'instrumentation.js': "import { loadStockForItem } from '@/lib/stock/levels';" } }, ['a4.a2', 'a4.a3', 'b']],
      ['P-39m2 a page in a private folder and a file whose name starts with _ reach the row loader', { sources: { 'app/(app)/items/_wip/page.tsx': LV, 'app/(app)/items/_x.ts': LV } }, []],
      [
        'P-39l3 both instrumentation files reach row files, and the server one reaches a second row file first',
        {
          sources: {
            'instrumentation.ts': "import { loadStockForItem } from '@/lib/stock/levels';\nimport { r } from '@/app/(app)/stock/source';",
            'app/(app)/stock/source.ts': "export const r = read('ListStockLevels');",
            'instrumentation-client.ts': "import { loadStockForItem } from '@/lib/stock/levels';",
          },
        },
        ['b'],
      ],
      [
        'P-39d3 two route handlers reach row files, and the first reaches a second row file first',
        {
          sources: {
            'app/bff/a/route.ts': "import { loadStockForItem } from '@/lib/stock/levels';\nimport { r } from '@/app/(app)/stock/source';",
            'app/(app)/stock/source.ts': "export const r = read('ListStockLevels');",
            'app/bff/b/route.ts': LV,
          },
        },
        ['b'],
      ],
      // BK-45 build review L-4 / R-3 (owed to both twins): (a3) admits "F = the page" on purpose, so an entry outside the stock
      // folder that calls the gate and the marker itself owes nothing more. Plant: drop `reached === file ||` from (a3) → red.
      [
        'P-39q an entry outside the stock folder that calls the gate and the marker itself reaches the row loader',
        {
          sources: {
            'app/(app)/items/[id]/layout.tsx': `import { stockRowsVisible } from '@/lib/stock/visibility';\nimport { stockRowMarker } from '@/lib/stock/marker';\n${LV}\nif (stockRowsVisible(codes)) rows.map((r) => stockRowMarker(r, inputs));\nelse rows.map((r) => servedRowMarker(r));`,
          },
        },
        [],
      ],
      // M-1: defect text and order are pinned (exact lines below).
      [
        'P-40 four changes at once: two pages reach row files, two components and a shared file name the read',
        {
          sources: {
            [LOAD]: `${S[LOAD]}\nread('ListStockLevels');`,
            'components/StockPanel.tsx': "read('ListStockLevels')",
            'components/stock/StockPanel.tsx': "read('ListStockLevels')",
            [ITEM]: swap(S[ITEM], 'const canSeeStock = stockRowsVisible(codes);', "import { loadStockForItem } from '@/lib/stock/levels';\nconst canSeeStock = true;"),
          },
        },
        ['a4.a2', 'a4.a3', 'b'],
      ],
      // D-4 (BK-45 Amendment 1): the exports text strips ASCII whitespace only, so a leading U+00A0 is kept, as in PHP.
      ['P-41 the gate helper exports a line that starts with U+00A0', { sources: { [STOCK_HELPER_VISIBILITY]: `${S[STOCK_HELPER_VISIBILITY]}\nexport \u00A0const y = 2;` } }, ['c1']],
      ['P-41b the gate helper exports a line wrapped in ASCII \v \f \t', { sources: { [STOCK_HELPER_VISIBILITY]: `${S[STOCK_HELPER_VISIBILITY]}\nexport \v\f const z = 3; \f\t` } }, ['c1']],
      // The rows by item only: one control per clause it added.
      ['P-42a no servedRowMarker call is reached', { sources: { [PAGE]: swap(S[PAGE], ' rows.map((row) => servedRowMarker(row));', '') } }, ['a3']],
      ['P-42b the gate helper lacks stockByItemVisible', { sources: { [STOCK_HELPER_VISIBILITY]: swap(S[STOCK_HELPER_VISIBILITY], "\nexport function stockByItemVisible(codes) { return viewerMay('ListStockLevels', codes); }", '') } }, ['c1']],
      ['P-42c stockByItemVisible asks no gate', { sources: { [STOCK_HELPER_VISIBILITY]: swap(S[STOCK_HELPER_VISIBILITY], "stockByItemVisible(codes) { return viewerMay('ListStockLevels', codes); }", 'stockByItemVisible(codes) { return true; }') } }, ['c1']],
      ['P-42d marker.ts lacks servedRowMarker', { sources: { [STOCK_HELPER_MARKER]: swap(S[STOCK_HELPER_MARKER], '\nexport function servedRowMarker(row) { return y; }', '') } }, ['c2']],
      ["P-42e the gate test lacks 'G-47 gate (iv)'", { tests: { [STOCK_GATE_TEST]: swap(T[STOCK_GATE_TEST], " it('G-47 gate (iv)');", '') } }, ['d']],
      ['P-42f the gate test lacks the by-item precondition', { tests: { [STOCK_GATE_TEST]: swap(T[STOCK_GATE_TEST], ' expect(stockByItemVisible(BUYER)).toBe(true);', '') } }, ['d']],
      ['P-42g the marker unit test lacks servedRowMarker(', { tests: { [STOCK_MARKER_TEST]: swap(T[STOCK_MARKER_TEST], ' servedRowMarker(r);', '') } }, ['e']],
      ['P-42h the gate test spies on stockByItemVisible', { tests: { [STOCK_GATE_TEST]: `${T[STOCK_GATE_TEST]}\nvi.spyOn(visibility, 'stockByItemVisible');` } }, ['d']],
      ['P-42i the marker unit test spies on servedRowMarker', { tests: { [STOCK_MARKER_TEST]: `${T[STOCK_MARKER_TEST]}\nvi.spyOn(marker, 'servedRowMarker');` } }, ['e']],
      ['P-42j the locations gate moves from stockRowsVisible to stockByItemVisible', { sources: { [STOCK_HELPER_VISIBILITY]: swap(
        swap(S[STOCK_HELPER_VISIBILITY]!, " && viewerMay('ListStorageLocations', codes)", ''),
        "stockByItemVisible(codes) { return viewerMay('ListStockLevels', codes); }",
        "stockByItemVisible(codes) { return viewerMay('ListStockLevels', codes) && viewerMay('ListStorageLocations', codes); }",
      ) } }, ['c1']],
    ];
    const verdicts = controls.map(([name, change]) => {
      const t = tree(change);
      return [name, stockRuleLetters(stockRowDefects(t.pages, t.sources, t.clientOps, t.tests))];
    });
    expect(verdicts).toEqual(controls.map(([name, , letters]) => [name, [...letters].sort(byteOrder)]));
    expect(new Set(controls.map(([name]) => name.split(' ')[0])).size, 'two planted controls share an id').toBe(controls.length);

    // M-1, ST-2a2 and ST-2a3: exact defect lines, in order, for P-20, P-29, P-38, P-39d, P-39d2, P-39d3, P-39e, P-39h…P-39l,
    // P-39l2, P-39l3, P-39n, P-39o, P-40, P-41 and P-41b -- the text and order the backend twin copies.
    const B_TEXT =
      'names the stock read outside the stock-on-hand files; keep it out of the shared stock files (lib/api/stock.ts, ' +
      'lib/stock/load.ts, copy/stock.ts), whose importers include the movement pages, and name it only in lib/stock/levels.ts ' +
      'or under app/(app)/stock/';
    const A2_TEXT = 'must call stockRowsVisible( itself, imported from lib/stock/visibility';
    const A3_TEXT = 'does not reach a call of stockRowMarker( and one of servedRowMarker( (both imported from lib/stock/marker) under app/(app)/stock/';
    const GATE_ONLY = 'the gate helper holds the gate only';
    const P39D_LINE = '[b] src/app/bff/stock-rows/route.ts is a route handler or metadata route that reaches the row file src/lib/stock/levels.ts; no route serves stock rows';
    const P39L_LINE = '[b] src/instrumentation-client.ts is an instrumentation file that reaches the row file src/lib/stock/levels.ts; no route serves stock rows';
    const P39E_LINE = `[a4.a3] src/app/(app)/items/[id]/page.tsx reaches the row file src/lib/stock/levels.ts and ${A3_TEXT}`;
    const exactLines: Record<string, string[]> = {
      'P-20': [
        `[c1] src/lib/stock/visibility.ts is missing viewerMay('ListStockLevels',; ${GATE_ONLY}`,
        `[c1] src/lib/stock/visibility.ts is missing viewerMay('ListStorageLocations',; ${GATE_ONLY}`,
        `[c1] src/lib/stock/visibility.ts is missing viewerMay('GetWarehouse',; ${GATE_ONLY}`,
        `[c1] src/lib/stock/visibility.ts is missing viewerMay('ListWarehouses',; ${GATE_ONLY}`,
        `[c1] src/lib/stock/visibility.ts is missing viewerMay('ListStockLevels', in stockByItemVisible; ${GATE_ONLY}`,
        `[c1] src/lib/stock/visibility.ts names ListStockLevels outside a viewerMay( gate; ${GATE_ONLY}`,
      ],
      'P-29': [
        '[a0] the stock trigger is true but no page at /stock exists, so nothing can be checked (fail closed)',
        `[c1] src/lib/stock/visibility.ts is absent; ${GATE_ONLY}`,
        '[c2] src/lib/stock/marker.ts is absent; the row marker is pure',
        '[d] frontend/test/wired/stock-gate.test.ts is absent',
        '[e] frontend/test/stock/marker.test.ts is absent',
        '[f] src/copy/stock.ts lacks export const STOCK_LOCATION_MARKER',
      ],
      'P-40': [
        `[a4.a2] src/app/(app)/items/[id]/page.tsx reaches the row file src/lib/stock/levels.ts and ${A2_TEXT}`,
        `[a4.a3] src/app/(app)/items/[id]/page.tsx reaches the row file src/lib/stock/levels.ts and ${A3_TEXT}`,
        `[a4.a2] src/app/(app)/stock-movements/page.tsx reaches the row file src/lib/stock/load.ts and ${A2_TEXT}`,
        `[a4.a3] src/app/(app)/stock-movements/page.tsx reaches the row file src/lib/stock/load.ts and ${A3_TEXT}`,
        `[b] src/components/StockPanel.tsx ${B_TEXT}`,
        `[b] src/components/stock/StockPanel.tsx ${B_TEXT}`,
        `[b] src/lib/stock/load.ts ${B_TEXT}`,
      ],
      'P-41': [`[c1] src/lib/stock/visibility.ts exports '\u00A0const y = 2;'; ${GATE_ONLY}`],
      'P-41b': [`[c1] src/lib/stock/visibility.ts exports 'const z = 3;'; ${GATE_ONLY}`],
      'P-39d': [P39D_LINE],
      'P-39d2': [P39D_LINE],
      'P-39e': [P39E_LINE],
      'P-39h': [P39E_LINE],
      'P-39i': ['[a2] src/app/(app)/stock/page.tsx must call stockRowsVisible( itself, imported from lib/stock/visibility'],
      'P-39j': [P39E_LINE],
      'P-39k': [
        `[a4.a2] src/app/(app)/items/[id]/page.tsx reaches the row file src/lib/stock/levels.ts and ${A2_TEXT}`,
        `[a4.a3] src/app/(app)/items/[id]/page.tsx reaches the row file src/lib/stock/levels.ts and ${A3_TEXT}`,
      ],
      'P-39l': [P39L_LINE],
      // ST-2a3 (stock-st2a2-commit-red.md L-1, L-3, L-5): an entry that is itself a row file prints both (b) lines; the
      // server instrumentation arm; branch 1 (routes) before branch 2 (instrumentation).
      'P-38': [
        '[b] src/app/(app)/stock/rows/route.ts is a route handler or server action naming the stock read; no route serves stock rows',
        '[b] src/app/(app)/stock/rows/route.ts is a route handler or metadata route that reaches the row file src/app/(app)/stock/rows/route.ts; no route serves stock rows',
      ],
      'P-39l2': ['[b] src/instrumentation.ts is an instrumentation file that reaches the row file src/lib/stock/levels.ts; no route serves stock rows'],
      'P-39n': [P39D_LINE, P39L_LINE],
      // ST-2a3 amend (stock-st2a3-commit-red.md L-A, L-D).
      'P-39o': [
        `[a4.a2] src/app/(app)/items/Self.ts reaches the row file src/lib/stock/levels.ts and ${A2_TEXT}`,
        `[a4.a3] src/app/(app)/items/Self.ts reaches the row file src/lib/stock/levels.ts and ${A3_TEXT}`,
      ],
      'P-39l3': [
        P39L_LINE,
        '[b] src/instrumentation.ts is an instrumentation file that reaches the row file src/app/(app)/stock/source.ts; no route serves stock rows',
      ],
      'P-39d3': [
        '[b] src/app/bff/a/route.ts is a route handler or metadata route that reaches the row file src/app/(app)/stock/source.ts; no route serves stock rows',
        '[b] src/app/bff/b/route.ts is a route handler or metadata route that reaches the row file src/lib/stock/levels.ts; no route serves stock rows',
      ],
    };
    for (const [id, lines] of Object.entries(exactLines)) {
      const control = controls.find(([name]) => name.split(' ')[0] === id);
      expect(control, `${id} is not among the planted controls`).toBeDefined();
      const t = tree(control![1]);
      expect(stockRowDefects(t.pages, t.sources, t.clientOps, t.tests), `${id}: the exact defect lines, in order`).toEqual(lines);
    }

    // P-13 and P-14 (assertions on P-0): the movement pages carry no obligation, and the item page, which imports the gate
    // helper for its link, owes nothing (helper files are not row files).
    const h = tree();
    const honest = stockRowDefects(h.pages, h.sources, h.clientOps, h.tests);
    expect(honest.filter((line) => line.includes('stock-movements/page.tsx')), 'P-13').toEqual([]);
    expect(honest.filter((line) => line.includes('items/[id]/page.tsx')), 'P-14').toEqual([]);
    // Positive controls: H makes the trigger true, so P-0's empty set is C1′ holding, not the rules switched off; and the
    // test files are passed apart from the sources (rules (d)/(e) read them by fixed path, never from src).
    expect(stockRowTriggers(h.pages, h.sources, h.clientOps).length, 'P-0: the honest tree does not make the trigger true').toBeGreaterThan(0);
    expect(Object.keys(h.sources).filter((file) => file.startsWith('test/')), 'H carries a test file among its sources').toEqual([]);
  });

  it('planted control: the trigger lines for a four-reason tree are the exact lines, in order, that a red run prints', () => {
    expect(stockRowTriggers(['(app)/stock/page.tsx'], { 'lib/x.ts': "'/bff/api/stock'", 'components/A.tsx': 'ListStockLevels' }, ['ListStockLevels'])).toEqual([
      'the frontend serves a page at /stock (src/app/(app)/stock/page.tsx)',
      'src/components/A.tsx names ListStockLevels outside src/generated/',
      'src/lib/x.ts names the stock path (/api/v1/stock or /bff/api/stock) outside src/generated/',
      'scripts/api-surface.client-ops.json wires ListStockLevels for the browser',
    ]);
  });

  it('real-tree controls: the walk, the generated boundary, the nav exclusion, the client wiring list and the row shape', () => {
    assertFrontendTreeIsWalkable();
    const sources = realSources();
    const generated = Object.entries(sources).filter(([file, text]) => file.startsWith('generated/') && STOCK_OPERATION_TOKEN.test(text) && STOCK_PATH_TOKEN.test(text));
    expect(generated.length, 'Positive control: src/generated/ no longer names ListStockLevels and its path, so excluding it proves nothing about where the boundary is. Re-derive the tokens or the folder.').toBeGreaterThan(0);
    expect(
      (own(sources, STOCK_NAV_FILE).match(STOCK_NAV_ENTRY) ?? []).length,
      `src/${STOCK_NAV_FILE} does not hold the navigation entry \`operation: 'ListStockLevels'\` exactly once. The exclusion below removes that shape from that file only, on the premise that the nav map renders nothing but built links; it has moved or changed shape, so re-derive the exclusion before trusting it.`,
    ).toBe(1);
    expect(existsSync(path.join(ROOT, CLIENT_OPS_FILE)), 'Positive control: the client wiring list moved, so trigger (d) reads nothing.').toBe(true);
    const clientOps = realClientOps();
    expect(Array.isArray(clientOps), 'Positive control: the client wiring list is not a JSON list, so trigger (d) reads nothing.').toBe(true);
    expect(clientOps as unknown[], 'Positive control: the client wiring list no longer holds ListUsers, so it is not the list trigger (d) means.').toContain('ListUsers');

    // Row-shape control: the row's marks are `place_status`, three booleans, and nothing is added to the location reference.
    const contract = path.join(ROOT, '../contracts/openapi.json');
    expect(existsSync(contract), 'Positive control: ../contracts/openapi.json is not where the row-shape control looks, so it reads nothing.').toBe(true);
    const spec = asObject(JSON.parse(readFileSync(contract, 'utf8')));
    const row = stockRowSchema(spec);
    expect(row, 'ListStockLevels has no 200 response schema in the committed contract, so the row-shape control reads nothing.').not.toBeNull();
    const rowProperties = asObject(row!.properties);
    expect(schemaShape(row!), G47_ROW_SHAPE_MESSAGE).toEqual(['id', 'inventory_item', 'place_status', 'qty_on_hand', 'storage_location', 'unit_of_measure_code', 'version', 'warehouse']);
    const marks = ['location_archived', 'quarantine', 'warehouse_archived'];
    const placeStatus = resolveRef(spec, asObject(rowProperties.place_status));
    expect(placeStatus.type, G47_ROW_SHAPE_MESSAGE).toBe('object'); // never null
    expect(schemaShape(placeStatus), G47_ROW_SHAPE_MESSAGE).toEqual(marks);
    expect(Object.values(asObject(placeStatus.properties)).map((p) => asObject(p).type), G47_ROW_SHAPE_MESSAGE).toEqual(['boolean', 'boolean', 'boolean']);
    expect([...(placeStatus.required as string[])].sort(byteOrder), G47_ROW_SHAPE_MESSAGE).toEqual(marks);
    expect(row!.required, G47_ROW_SHAPE_MESSAGE).toContain('place_status');
    expect(schemaShape(resolveRef(spec, asObject(rowProperties.storage_location))), G47_ROW_SHAPE_MESSAGE).toEqual(['code', 'id']);
    const movement = asObject(asObject(asObject(spec.components).schemas).StockMovement);
    expect(schemaShape(resolveRef(spec, asObject(asObject(movement.properties).storage_location))), G47_ROW_SHAPE_MESSAGE).toEqual(['code', 'id']);
    expect(schemaShape(resolveRef(spec, asObject(rowProperties.warehouse))), G47_ROW_SHAPE_MESSAGE).toEqual(['id', 'name']);
  });

  it('real-tree controls for the entry set: both halves see real files, and every unimported entry is a Next convention', () => {
    const { named, unimported } = stockEntryHalves(realSources());
    // 1. Half (i) holds these six (a floor, not a list).
    for (const file of ['app/layout.tsx', 'app/not-found.tsx', 'app/error.tsx', 'app/(app)/items/[id]/page.tsx', 'app/(app)/items/[id]/not-found.tsx', 'app/bff/session/route.ts']) {
      expect(named, `Positive control: src/${file} is not among the entry files named by a Next convention, so half (i) of (a4)'s entry set reads less than it should.`).toContain(file);
    }
    // 2. Half (ii) is not vacuous: an imported file is out of it, a file nothing imports is in it.
    expect(Object.keys(realSources()), 'Positive control: src/app/(app)/items/[id]/ItemPage.tsx is gone; pick another imported app file for this control.').toContain('app/(app)/items/[id]/ItemPage.tsx');
    // BK-45 commit RED RM-4: a negative control on half (i).
    expect(named, 'src/app/(app)/items/[id]/ItemPage.tsx is not named by a Next convention, yet half (i) of the entry set holds it: the name test admits non-convention files.').not.toContain('app/(app)/items/[id]/ItemPage.tsx');
    expect(unimported, 'src/app/(app)/items/[id]/ItemPage.tsx is imported by its page, yet half (ii) of the entry set counts it as imported by nothing: the reverse pass is broken.').not.toContain('app/(app)/items/[id]/ItemPage.tsx');
    expect(unimported, 'Positive control: src/app/layout.tsx is imported by nothing, yet half (ii) of the entry set does not hold it: the reverse pass sees imports that are not there.').toContain('app/layout.tsx');
    // 3. Entries only half (ii) finds: a dead code file under src/app, or a Next convention newer than NEXT_ENTRY_NAMES.
    expect(
      unimported.filter((file) => !named.includes(file)),
      'A code file under src/app is imported by nothing and is not named by a Next convention. Delete it if it is dead; if it is a Next convention, add its name to NEXT_ENTRY_NAMES (and the backend twin\'s), or add it here with a reason.',
    ).toEqual([]);
  });

  it('the file-name lists and the name strip are pinned (stock-st2a2-commit-red.md M-1, L-4)', () => {
    // M-1: an edit to either list inside this twin goes red here; the backend twin pins the same literals.
    expect(
      NEXT_ENTRY_NAMES,
      "NEXT_ENTRY_NAMES changed. Change the backend twin's list (OwedAmendmentTripwireTest, BK-45) to the same names, in the same order, in the same step, then move this pin.",
    ).toEqual(['page', 'layout', 'template', 'loading', 'error', 'global-error', 'not-found', 'global-not-found', 'forbidden', 'unauthorized', 'default', 'route', 'opengraph-image', 'twitter-image', 'icon', 'apple-icon', 'sitemap', 'robots', 'manifest']);
    expect(
      NEXT_ROUTE_NAMES,
      "NEXT_ROUTE_NAMES changed. Change the backend twin's list (OwedAmendmentTripwireTest, BK-45) to the same names, in the same order, in the same step, then move this pin.",
    ).toEqual(['route', 'opengraph-image', 'twitter-image', 'icon', 'apple-icon', 'sitemap', 'robots', 'manifest']);
    expect(
      NEXT_ROUTE_NAMES.filter((n) => !NEXT_ENTRY_NAMES.includes(n)),
      "A name in NEXT_ROUTE_NAMES is missing from NEXT_ENTRY_NAMES, so a route or metadata file of that name is an entry only while nothing imports it, and (b) misses it once something does. Add it to NEXT_ENTRY_NAMES here and in the backend twin's list (BK-45) in the same step.",
    ).toEqual([]);
    // L-4: the strip removes one final .ts, .tsx, .js or .jsx, and only that.
    expect(['app/a/layout.ts', 'app/a/layout.tsx', 'app/a/layout.js', 'app/a/layout.jsx'].map(stockFileName)).toEqual(['layout', 'layout', 'layout', 'layout']);
    expect(stockFileName('app/a/page.test.tsx')).toBe('page.test');
    // BK-45 commit RED RM-1: a bare name (no folder) strips the same way.
    expect(stockFileName('page.test.tsx')).toBe('page.test');
    // Plant O-6 (owed-to-backend.md BK-45 Amendment 3 item 7): all four code extensions under app/ are code files.
    expect(['app/a/x.ts', 'app/a/x.tsx', 'app/a/x.js', 'app/a/x.jsx'].map(isAppCodeFile)).toEqual([true, true, true, true]);
  });

  it('the real tree: anything that makes the stock trigger true meets C1′ (the stock page, its helpers, its tests, its copy key)', () => {
    const clientOps = realClientOps() as unknown[];
    const due = stockRowTriggers(realPages(), realSources(), clientOps).length > 0;
    const tests = { [STOCK_GATE_TEST]: due ? realStockTest(STOCK_GATE_TEST) : null, [STOCK_MARKER_TEST]: due ? realStockTest(STOCK_MARKER_TEST) : null };
    const defects = stockRowDefects(realPages(), realSources(), clientOps, tests);
    expect(defects, `  ${defects.join('\n  ')}\n\n${G47_MESSAGE}`).toEqual([]);
  });

  // Stock ST-2 (plan §5.6, stock-st2-red.md L-1): the "trigger is still false" control is removed in the screen's commit,
  // after the ten hand checks (recorded in its commit message). In its place, the exact trigger lines, re-derived from the
  // real tree: any new file naming the stock read is a deliberate edit of this pin. The backend's control is replaced by
  // the same pin, copied from here, in the merge that brings this commit to main.
  it('the real tree: the trigger lines are exactly the six of the stock-on-hand screen, and its helpers and tests are real', () => {
    expect(stockRowTriggers(realPages(), realSources(), realClientOps() as unknown[]), G47_MESSAGE).toEqual([
      'the frontend serves a page at /stock (src/app/(app)/stock/page.tsx)',
      'src/app/(app)/stock/StockStates.tsx names ListStockLevels outside src/generated/',
      'src/app/(app)/stock/page.tsx names ListStockLevels outside src/generated/',
      'src/lib/stock/levels.ts names ListStockLevels outside src/generated/',
      'src/lib/stock/visibility.ts names ListStockLevels outside src/generated/',
      'scripts/api-surface.client-ops.json wires ListStockLevels for the browser',
    ]);
    // Positive controls: the real helpers and the two tests are found, and are not empty.
    const sources = realSources();
    for (const helper of STOCK_HELPERS) expect(own(sources, helper).length, `src/${helper} is missing or empty`).toBeGreaterThan(0);
    for (const test of [STOCK_GATE_TEST, STOCK_MARKER_TEST]) expect((realStockTest(test) ?? '').length, `frontend/${test} is missing or empty`).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The backend tripwire file, read for its inline failure messages (the G-47 and FE-R2 parity tests below). Until
// 2026-12-14 a G-51 block lived here too, the twin of OwedAmendmentTripwireTest::noFrontendCountsOrMovesStockWhileG51IsOpen
// (items I-3): no stock count or transfer in the web app while G-51 was open. G-51's closing work retired both twins in
// one commit (owner ruling 2026-12-14: DeleteItem refuses an item that still holds stock; docs/RESIDUAL_GAPS.md G-51 is
// narrowed, not closed). The reader and its planted decode controls stay, for the two pins that remain.
// ---------------------------------------------------------------------------------------------------------------------

/** Relative to `frontend/`: the backend tripwire file, read only for its messages (the parity tests). */
const TRIPWIRE_BACKEND_FILE = '../backend/tests/Api/OwedAmendmentTripwireTest.php';

/**
 * A PHP method's inline failure message, read from source (final RED M-2): the method's body ends at the first
 * `\n    }\n` after its signature; from the end of the LAST occurrence of `anchor` in it, literals are read one at a time
 * (`"…"` or `."…"`, sticky), and what follows the last one must be `close` (`;` for G-47's and FE-R2's
 * `$message = …;`; no caller uses another close since the G-51 twin was retired on 2026-12-14). Never cut at the first `);`: a literal may hold one (the decode controls plant `x();`). Each literal is
 * unescaped (`\n` → newline; `\"`, `\\`, `\$` → the character) and joined. Fails closed, by name, when the method, the
 * anchor or the closing text is not where it should be. Shared by the G-47 and FE-R2 parity tests (`label` names which).
 */
function phpInlineMessage(source: string, method: string, anchor: string, close: string, label: string): string {
  const at = source.indexOf(method);
  if (at < 0) throw new Error(`${label} parity: ${method} is not in the backend file, so there is no message to compare.`);
  const end = source.indexOf('\n    }\n', at);
  const body = source.slice(at, end < 0 ? undefined : end);
  const a = body.lastIndexOf(anchor);
  if (a < 0) throw new Error(`${label} parity: the real-tree assertion's opening text is not in the method, so its message cannot be found.`);
  const literal = /\s*(?:\.\s*)?"((?:[^"\\]|\\.)*)"/y;
  literal.lastIndex = a + anchor.length;
  const parts: string[] = [];
  let last = literal.lastIndex;
  for (let m = literal.exec(body); m !== null; m = literal.exec(body)) {
    for (const e of m[1]!.matchAll(/\\(.)|\$/gs)) if (e[0] === '$' || !'n"\\$'.includes(e[1]!)) throw new Error(`${label} parity: a backend literal holds a PHP escape or interpolation this reader does not decode, so the comparison would not be with the printed message.`);
    parts.push(m[1]!);
    last = literal.lastIndex;
  }
  if (!body.slice(last).trimStart().startsWith(close)) throw new Error(`${label} parity: the message is not followed by \`${close}\`, so its last literal is not where this reads it.`);
  return parts.map((p) => p.replace(/\\([n"\\$])/g, (_, c: string) => (c === 'n' ? '\n' : c))).join('');
}

// G-47 message parity (stock-st2-plan.md §6, Revision 1a L-4): the frontend twin's G47_MESSAGE equals the backend twin's
// `$message` in OwedAmendmentTripwireTest::noFrontendShowsAStockRowUnmarked, byte for byte, read by the shared
// extractor above. Both twins are at C1′ (BK-45, merged back), so the trigger may be true on this tree.
const G47_BACKEND_METHOD = 'public function noFrontendShowsAStockRowUnmarked(): void';
/** The exact source text that opens the backend message; its literals follow it, and `;` closes it. */
const G47_BACKEND_ANCHOR = '$message = ';

describe('architecture — G-47: the frontend twin’s failure message is the backend twin’s, byte for byte', () => {
  it('the extractor finds the opening text in the method and reads a non-empty message (not vacuous)', () => {
    const source = readFileSync(path.join(ROOT, TRIPWIRE_BACKEND_FILE), 'utf8');
    const at = source.indexOf(G47_BACKEND_METHOD);
    expect(at, `G-47 parity: ${G47_BACKEND_METHOD} is not in the backend file.`).toBeGreaterThanOrEqual(0);
    expect(source.slice(at, source.indexOf('\n    }\n', at)).includes(G47_BACKEND_ANCHOR), 'G-47 parity: the opening text is not in the method.').toBe(true);
    const backend = phpInlineMessage(source, G47_BACKEND_METHOD, G47_BACKEND_ANCHOR, ';', 'G-47');
    expect(backend.length).toBeGreaterThan(1000);
    expect(G47_MESSAGE.length).toBeGreaterThan(1000);
    expect(backend.startsWith('Every stock row on screen')).toBe(true);
  });

  it("parity: G47_MESSAGE equals the backend check's message, character for character", () => {
    const backend = phpInlineMessage(readFileSync(path.join(ROOT, TRIPWIRE_BACKEND_FILE), 'utf8'), G47_BACKEND_METHOD, G47_BACKEND_ANCHOR, ';', 'G-47');
    expect(G47_MESSAGE, 'G47_MESSAGE is no longer the backend text: the twins changed apart. Change both in the same step (BK-45; this twin).').toBe(backend);
  });

  it('planted decode controls: the extractor reads every literal, past a `);` inside one, and fails closed', () => {
    // Moved here from the retired G-51 block (2026-12-14), re-pointed at G-47's method: they prove the reader works for the pins that stay.
    const T = (body: string) => `class T {\n    ${G47_BACKEND_METHOD}\n    {\n        ${G47_BACKEND_ANCHOR}${body}\n    }\n}\n`;
    const read = (source: string) => phpInlineMessage(source, G47_BACKEND_METHOD, G47_BACKEND_ANCHOR, ';', 'G-47');
    expect(read(T('"first x();\\n"\n            ."second \\"q\\" \\$v\\\\";'))).toBe('first x();\nsecond "q" $v\\');
    expect(() => read('class T {}\n')).toThrow(/is not in the backend file/);
    expect(() => read(T('"a", \'x\';'))).toThrow(/not followed by/);
    // i3-c1 RED L-4: an escape the reader does not decode (here `\t`) fails closed instead of being compared raw.
    expect(() => read(T('"a\\tb";'))).toThrow(/does not decode/);
    // i3-c1 fix-RED L-2: a bare `$` (interpolation) and an escaped backslash before `$` fail closed too.
    expect(() => read(T('"a $v b";'))).toThrow(/does not decode/);
    expect(() => read(T('"a \\\\$v b";'))).toThrow(/does not decode/);
  });

  it('planted parity control: a one-character edit of either side is not equal; the `;` close fails closed when missing', () => {
    // Read through a variable (add-person-a-commit-red.md L-1, as D-3 did for G-89): the parity test above is then G-47's
    // one literal real-file call, so the twin roster goes red if that comparison test is removed.
    const source = readFileSync(path.join(ROOT, TRIPWIRE_BACKEND_FILE), 'utf8');
    const backend = phpInlineMessage(source, G47_BACKEND_METHOD, G47_BACKEND_ANCHOR, ';', 'G-47');
    expect(G47_MESSAGE.replace('G-47 closed with', 'G-47 closes with')).not.toBe(backend);
    const unterminated = `class T {\n    ${G47_BACKEND_METHOD}\n    {\n        ${G47_BACKEND_ANCHOR}"a\\n"\n            ."b"\n            .$x;\n    }\n}\n`;
    expect(() => phpInlineMessage(unterminated, G47_BACKEND_METHOD, G47_BACKEND_ANCHOR, ';', 'G-47')).toThrow(/G-47 parity: the message is not followed by `;`/);
    const ok = `class T {\n    ${G47_BACKEND_METHOD}\n    {\n        ${G47_BACKEND_ANCHOR}"a\\n"\n            ."b";\n    }\n}\n`;
    expect(phpInlineMessage(ok, G47_BACKEND_METHOD, G47_BACKEND_ANCHOR, ';', 'G-47')).toBe('a\nb');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// G-89 (Low; owner PO + UX; docs/RESIDUAL_GAPS.md G-89): the frontend twin of
// OwedAmendmentTripwireTest::noFrontendCallsCreateUserWhileG89IsOpen (BK-63a), ported line for line
// (docs/design/add-person-design.md Revision 0 §6 as amended by Revision 1 — FINAL R1-A and add-person-final-red.md M-1,
// M-2, L-5, L-7). A lost, expired, dropped or killed invitation has no resend. The check lists every frontend file that
// names CreateUser outside src/generated/ or names the users collection path, whether CreateUser is wired for the browser,
// and every page at or below /admin/users/new (Add person). The pin G89_PIN holds exactly the five lines Add person needs,
// moved from empty when it landed on track/frontend-shell; any other line is red, and moving the pin again is the
// deliberate act G89_MESSAGE describes.
//
// One stated difference from the backend (the FE-R2/G-47 precedent): the backend reads `User.has_password` from the spec
// it regenerates; this twin's mitigation-present control reads the committed ../contracts/openapi.json.
//
// The consequent (R1-A3, the twin mirror): once the pin is non-empty, the backend file must declare BK-63b's workspace
// arm and the handler must use its first-password body. This mirror checks a DECLARATION and a USE only; the backend's
// own predicates (a public #[Test] body naming demo-seed.php and asserting; a non-empty constant) are the real guard.
// Its limits (add-person-a-commit-red.md L-2; also FE-R23): a nowdoc, heredoc or block comment holding the two declaration
// lines at four spaces also satisfies the method predicate, and a comment naming self::FIRST_PASSWORD_BODY (for example
// `// self::FIRST_PASSWORD_BODY` or `{@see self::FIRST_PASSWORD_BODY}`) satisfies the use predicate, even with no such
// constant declared.
//
// A limit shared with the backend twin (add-person-a-commit-red.md Info-1): trigger (a) sees an intercepting segment only
// below /admin/users/. An intercepting segment above `users` renders Add person at /admin/users/new with a derived URL
// that does not start /admin/users/ (`(app)/admin/@modal/(.)users/new/page.tsx` → /admin/(.)users/new;
// `(app)/x/(..)admin/users/new/page.tsx`), so (a) is quiet on both twins; (b) and (d) carry such a page.
// ---------------------------------------------------------------------------------------------------------------------

/** G-89 trigger (b): the create operation's operationId, whole word (`CreateUserInput`, `CreateUserInvitation` do not count). */
const G89_OPERATION_TOKEN = /\bCreateUser\b/;
/** G-89 trigger (c): the users collection path, not a member, sub-resource or longer path. Comments count (fail-closed). */
const G89_PATH_TOKEN = /(?:\/api\/v1|\/bff\/api)\/users(?![-/A-Za-z0-9_{])/;
/** G-89 trigger (a), backend final RED L-1: an intercepting segment that renders Add person under /admin/users/. */
const G89_INTERCEPTED_NEW = /^(?:\(\.{1,3}\))+new$/;

/**
 * G-89's trigger lines: pages, then (b), then (c), then (d), each group in byte order, as the backend's g89Triggers().
 * `pages`: files relative to src/app. `sources`: file contents keyed by path relative to src. `clientOps`: the client
 * wiring list.
 */
function g89Triggers(pages: readonly string[], sources: Readonly<Record<string, string>>, clientOps: readonly unknown[]): string[] {
  const lines: string[] = [];
  const addPersonPages = pages.filter((page) => {
    const url = pageUrl(page);
    if (url === null) return false;
    if (url === '/admin/users/new' || url.startsWith('/admin/users/new/')) return true;
    if (!url.startsWith('/admin/users/')) return false;
    return url.split('/').slice(3).some((segment) => G89_INTERCEPTED_NEW.test(segment));
  });
  for (const page of [...addPersonPages].sort(byteOrder)) lines.push(`the frontend serves a page at or below /admin/users/new (src/app/${page})`);
  const outside = Object.keys(sources)
    .filter((file) => !file.startsWith('generated/'))
    .sort(byteOrder);
  for (const file of outside) if (G89_OPERATION_TOKEN.test(sources[file]!)) lines.push(`src/${file} names CreateUser outside src/generated/`);
  for (const file of outside) if (G89_PATH_TOKEN.test(sources[file]!)) lines.push(`src/${file} names the users collection path outside src/generated/`);
  if (clientOps.includes('CreateUser')) lines.push(`${CLIENT_OPS_FILE} wires CreateUser for the browser`);
  return lines;
}

/** G-89: the trigger lines the real tree is allowed to produce. Moved only by the commit G89_MESSAGE describes. */
const G89_PIN: readonly string[] = [
  'the frontend serves a page at or below /admin/users/new (src/app/(app)/admin/users/new/page.tsx)',
  'src/app/(app)/admin/users/new/page.tsx names CreateUser outside src/generated/',
  'src/app/(app)/admin/users/page.tsx names CreateUser outside src/generated/',
  'src/lib/people/wired.ts names CreateUser outside src/generated/',
  'scripts/api-surface.client-ops.json wires CreateUser for the browser',
];

/** Relative to `frontend/`: the BK-63b handler whose first-password body the twin mirror looks for. */
const G89_HANDLER_FILE = '../backend/src/Modules/UserManagement/Infrastructure/Messaging/PasswordResetRequestedHandler.php';
/** The twin mirror's method predicate (final RED M-1 fix 1): a test DECLARATION at the class's indentation, never a planted string or a docblock. */
const G89_ARM_DECLARATION = /^ {4}#\[Test\]\n {4}public function noWorkspaceIsCreatedOutsideTheDemoSeed\(\): void\n/m;
/** The twin mirror's constant predicate (final RED M-1 fix 2): a use, whole word. */
const G89_BODY_USE = /\bself::FIRST_PASSWORD_BODY\b/;
/** The backend's consequent lines (g89PackageMissing), copied from the landed file. */
const G89_ARM_MISSING = 'BK-63b missing: OwedAmendmentTripwireTest::noWorkspaceIsCreatedOutsideTheDemoSeed (a public #[Test] method naming demo-seed.php and asserting)';
const G89_BODY_MISSING = 'BK-63b missing: PasswordResetRequestedHandler::FIRST_PASSWORD_BODY (a non-empty string the handler uses as self::FIRST_PASSWORD_BODY)';

/**
 * The twin mirror (R1-A3 as amended by final RED M-1): `[]` while the pin is empty, whatever the sources hold; otherwise
 * one `BK-63b missing: ` line per BK-63b artefact the backend sources do not declare or use. Weaker than the backend's
 * predicates (it does not read the arm's body or the constant's value); it is what keeps the frontend pin from moving
 * before 63b, on a tree that has not yet merged main back.
 */
function g89MirrorMissing(pin: readonly string[], tripwireSource: string, handlerSource: string): string[] {
  if (pin.length === 0) return [];
  const missing: string[] = [];
  if (!G89_ARM_DECLARATION.test(tripwireSource)) missing.push(G89_ARM_MISSING);
  if (!G89_BODY_USE.test(handlerSource)) missing.push(G89_BODY_MISSING);
  return missing;
}

/** The two backend files the mirror reads, through one helper, so the real call and its real-tree control cannot diverge. */
const g89MirrorSources = (): { tripwire: string; handler: string } => ({
  tripwire: readFileSync(path.join(ROOT, TRIPWIRE_BACKEND_FILE), 'utf8'),
  handler: readFileSync(path.join(ROOT, G89_HANDLER_FILE), 'utf8'),
});

const G89_MESSAGE =
  'G-89 (Low; owner PO + UX; docs/RESIDUAL_GAPS.md G-89): a lost, expired, dropped or killed invitation has no resend.\n' +
  'Its first trigger ("a front end for /admin/users") was crossed on 2026-10-28 by d0806d2 and went unrecorded; it was\n' +
  "re-anchored under the owner's delegation to: the first frontend commit that names CreateUser outside src/generated/,\n" +
  'names the users collection path, wires CreateUser for the browser, or serves a page at or below /admin/users/new\n' +
  '(Add person).\n' +
  '\n' +
  'This pin keeps those lines empty. Moving it is the deliberate act that says all of these hold IN THAT COMMIT:\n' +
  "  0. The frontend twin of this check existed on track/frontend-shell before Add person's build began\n" +
  '     (docs/design/people-g89-final-red.md H-3).\n' +
  "  1. The resend question stays as the owner answered it on 2026-12-15: no resend for now, accepted at Low (G-89's\n" +
  '     ruling bullet). If the owner later orders (b) a CreateUserInvitation operation or (d) an operator re-send, G-89\n' +
  '     records the new answer and its date. Under (b) the moving commit also demands CreateUserInvitation in the spec\n' +
  '     (keyed on the operationId) and T-U8b goes red by design.\n' +
  "  2. User.has_password is served (G-89 (c), docs/session13/g89-has-password-design.md). Screens say a person \"hasn't\n" +
  '     got a password yet" only where has_password is false;\n' +
  "     until a screen shows it, the switch-off / switch-on / delete / restore confirmations keep (a)'s words;\n" +
  '     never "never signed in", "has never set a password" or\n' +
  '     "can sign in" (SQL can clear or forge the seal, G-12; a seal under a retired key reads true, G-75).\n' +
  '  3. Add person says how long the invitation lasts (IssueInvitationHandler::LINK_LIFETIME_SECONDS). It also gives the\n' +
  '     admin four facts to pass on if the invitation is lost: the sign-in web address; the workspace name exactly as it\n' +
  '     is typed at sign-in; the email saved for the person; and that, once the account is switched on, they can use\n' +
  "     'Forgot your password?', where a link lasts 30 minutes and at most three are sent to that person in 24 hours\n" +
  '     (PasswordResetRequestedHandler::LINK_LIFETIME_SECONDS and LINKS_PER_DAY; G-78). It promises no more: no mail\n' +
  '     goes to a switched-off person.\n' +
  '  4. The /reset-password copy fix and the Delete/Restore "old password" copy fix have landed (owner notice N-2).\n' +
  '  5. The frontend twin in frontend/test/architecture.test.ts moves in the same commit; its G89_MESSAGE equals this\n' +
  '     text byte for byte.\n' +
  '  6. BK-63b has landed. When a person with no password asks for a reset link, the mail (subject and text) asks them\n' +
  '     to choose a password for that workspace and does not talk about a reset\n' +
  '     (PasswordResetRequestedHandler::FIRST_PASSWORD_BODY). And noWorkspaceIsCreatedOutsideTheDemoSeed lets no PHP\n' +
  '     code it reads, except backend/bin/demo-seed.php, create a workspace a person can sign in to (test classes and\n' +
  '     SQL run by the owner are outside it); its message asks for CreateUserInvitation before the first non-demo\n' +
  "     workspace. In main, this check's consequent (g89PackageMissing) goes red if the pin moves before both exist\n" +
  '     and are in use. It cannot judge the wording or the scan: read the mail and the check before moving the pin.\n' +
  '     Sources: docs/design/g89-resend-recommendation.md Revision 1 FINAL and its owner ruling of 2026-12-15 (G-89).\n' +
  'Do not hand-edit this pin to green.';

describe('architecture — G-89: no Add person, CreateUser call or users-collection path while G-89 is open (twin of the backend G-89 check)', () => {
  it('planted controls: the backend table, name for name and verdict for verdict', () => {
    const page = (p: string) => g89Triggers([p], {}, []);
    const source = (text: string, file = 'lib/people/wired.ts') => g89Triggers([], { [file]: text }, []);
    expect(g89Triggers([], {}, []), 'Planted control: an empty tree must hold no trigger line.').toEqual([]);
    expect(source(`export const add = (caller: any) => caller.call('CreateUser', {}, {});`), 'Planted control: a call naming CreateUser outside src/generated/ must trip (b).').toEqual(['src/lib/people/wired.ts names CreateUser outside src/generated/']);
    expect(source(`  CreateUser: { template: '/api/v1/users' },`, 'generated/api-surface.server.ts'), 'Planted control: CreateUser and the users path named only in src/generated/ must not trip.').toEqual([]);
    expect(source(`type T = CreateUserInput;`), 'Planted control: CreateUserInput is not CreateUser.').toEqual([]);
    expect(source(`caller.call('CreateUserInvitation', {}, {});`), 'Planted control: CreateUserInvitation is not CreateUser.').toEqual([]);
    expect(source(`// CreateUser`), 'Planted control: a comment naming CreateUser must trip (b) (fail-closed).').toEqual(['src/lib/people/wired.ts names CreateUser outside src/generated/']);
    for (const text of ["fetch('/bff/api/users', {});", "const u = '/bff/api/users?q=a';", "const u = '/api/v1/users';"]) {
      expect(source(text), `Planted control: ${text} must trip (c).`).toEqual(['src/lib/people/wired.ts names the users collection path outside src/generated/']);
    }
    for (const text of ["const u = '/bff/api/users/{id}';", "const u = '/api/v1/users/x/offered-roles';", "const u = '/bff/api/users-export';"]) {
      expect(source(text), `Planted control: ${text} is not the users collection path.`).toEqual([]);
    }
    expect(g89Triggers([], {}, ['ListUsers', 'CreateUser']), 'Planted control: CreateUser in the client wiring list must trip (d).').toEqual(['scripts/api-surface.client-ops.json wires CreateUser for the browser']);
    expect(g89Triggers([], {}, ['ListUsers']), 'Planted control: ListUsers alone must not trip (d).').toEqual([]);
    for (const tripping of [
      '(app)/admin/users/new/page.tsx',
      '(app)/admin/(people)/users/new/page.tsx',
      '(app)/admin/users/new/x/page.tsx',
      '(app)/admin/users/new/[step]/page.tsx',
      '(app)/admin/users/@modal/(.)new/page.tsx',
      '(app)/admin/users/[id]/(..)new/page.tsx',
    ]) {
      expect(page(tripping), `Planted control: ${tripping} must trip (a).`).toEqual([`the frontend serves a page at or below /admin/users/new (src/app/${tripping})`]);
    }
    for (const quiet of [
      '(app)/admin/users/[id]/page.tsx',
      '_wip/admin/users/new/page.tsx',
      '(app)/admin/users/new/route.ts',
      '(dev)/component-preview/admin/users/new/page.tsx',
      '(app)/admin/users/newer/page.tsx',
      '(app)/customers/@modal/(.)new/page.tsx',
    ]) {
      expect(page(quiet), `Planted control: ${quiet} must not trip (a).`).toEqual([]);
    }
    expect(
      g89Triggers(['(app)/admin/users/new/b/page.tsx', '(app)/admin/users/new/a/page.tsx'], { 'z.ts': 'CreateUser', 'a.ts': "CreateUser '/bff/api/users'" }, ['CreateUser']),
      'Planted control: lines are pages first, then (b), (c), (d), each group in byte order.',
    ).toEqual([
      'the frontend serves a page at or below /admin/users/new (src/app/(app)/admin/users/new/a/page.tsx)',
      'the frontend serves a page at or below /admin/users/new (src/app/(app)/admin/users/new/b/page.tsx)',
      'src/a.ts names CreateUser outside src/generated/',
      'src/z.ts names CreateUser outside src/generated/',
      'src/a.ts names the users collection path outside src/generated/',
      'scripts/api-surface.client-ops.json wires CreateUser for the browser',
    ]);
  });

  it('real-tree controls: the walk, the generated boundary, the people files and the client wiring list', () => {
    assertFrontendTreeIsWalkable();
    const sources = realSources();
    const generated = Object.entries(sources).filter(([file, text]) => file.startsWith('generated/') && G89_OPERATION_TOKEN.test(text));
    expect(generated.length, 'Positive control: src/generated/ no longer names CreateUser, so excluding it proves nothing about where the boundary is. Re-derive the token or the folder.').toBeGreaterThan(0);
    const generatedPath = Object.entries(sources).filter(([file, text]) => file.startsWith('generated/') && G89_PATH_TOKEN.test(text));
    expect(generatedPath.length, 'Positive control: src/generated/ no longer holds the users collection path, so excluding it proves nothing. Re-derive the token or the folder.').toBeGreaterThan(0);
    const people = Object.entries(sources).filter(([file, text]) => !file.startsWith('generated/') && /\bRestoreUser\b/.test(text));
    expect(people.length, 'Positive control: no file outside src/generated/ names RestoreUser, so the walk is not reading the people files (src/lib/people/wired.ts) a CreateUser call would sit beside.').toBeGreaterThan(0);
    expect(existsSync(path.join(ROOT, CLIENT_OPS_FILE)), 'Positive control: the client wiring list moved, so trigger (d) reads nothing.').toBe(true);
    const clientOps = realClientOps();
    expect(Array.isArray(clientOps), 'Positive control: the client wiring list is not a JSON list, so trigger (d) reads nothing.').toBe(true);
    expect(clientOps as unknown[], 'Positive control: the client wiring list no longer holds ListUsers, so it is not the list trigger (d) means.').toContain('ListUsers');
  });

  it('mitigation present: the committed contract serves User.has_password as a required, non-null boolean (G-89 (c))', () => {
    const contract = path.join(ROOT, CONTRACT_FILE);
    expect(existsSync(contract), `Positive control: ${CONTRACT_FILE} is not where this reads the contract.`).toBe(true);
    const user = asObject(asObject(asObject(JSON.parse(readFileSync(contract, 'utf8'))).components).schemas).User;
    expect(asObject(asObject(user).properties).has_password, 'G-89 (c): the committed contract no longer serves User.has_password as a non-null boolean.').toEqual({ type: 'boolean' });
    expect(asObject(user).required as unknown[], 'G-89 (c): User.has_password is no longer required.').toContain('has_password');
  });

  it('the twin mirror (R1-A3, final RED M-1): planted controls on the pure function', () => {
    const ARM = '    #[Test]\n    public function noWorkspaceIsCreatedOutsideTheDemoSeed(): void\n    {\n        self::assertSame([], []);\n    }\n';
    const USE = "    public const FIRST_PASSWORD_BODY = 'x';\n    $body = strtr(self::FIRST_PASSWORD_BODY, []);\n";
    expect(g89MirrorMissing([], '', ''), 'Planted control: an empty pin owes nothing, whatever the sources hold.').toEqual([]);
    expect(g89MirrorMissing(['x'], '', USE), 'Planted control: a moved pin without the workspace arm.').toEqual([G89_ARM_MISSING]);
    expect(g89MirrorMissing(['x'], ARM, ''), 'Planted control: a moved pin without the first-password body.').toEqual([G89_BODY_MISSING]);
    expect(g89MirrorMissing(['x'], '', ''), 'Planted control: a moved pin with neither, in the backend order.').toEqual([G89_ARM_MISSING, G89_BODY_MISSING]);
    expect(g89MirrorMissing(['x'], ARM, USE), 'Planted control: a moved pin with both owes nothing.').toEqual([]);
    // M-1 fix 3: the name only inside a quoted PHP string, or only in a docblock, is not a declaration.
    const quoted = "        $plant = \"    #[Test]\\n    public function noWorkspaceIsCreatedOutsideTheDemoSeed(): void\\n\";\n        $other = 'public function noWorkspaceIsCreatedOutsideTheDemoSeed(): void {}';\n";
    expect(g89MirrorMissing(['x'], quoted, USE), 'Planted control: the method named only inside a quoted PHP string is missing.').toEqual([G89_ARM_MISSING]);
    const multiline = '        $plant = "\n        #[Test]\n        public function noWorkspaceIsCreatedOutsideTheDemoSeed(): void\n        {}\n";\n';
    expect(multiline).toContain('\n        #[Test]\n');
    expect(g89MirrorMissing(['x'], multiline, USE), 'Planted control: a multi-line planted string at a deeper indentation is not a declaration.').toEqual([G89_ARM_MISSING]);
    const docblock = '    /**\n     * {@see self::noWorkspaceIsCreatedOutsideTheDemoSeed()}\n     * public function noWorkspaceIsCreatedOutsideTheDemoSeed(): void\n     */\n';
    expect(g89MirrorMissing(['x'], docblock, USE), 'Planted control: the method named only in a docblock line is missing.').toEqual([G89_ARM_MISSING]);
    expect(g89MirrorMissing(['x'], ARM, '    $body = self::FIRST_PASSWORD_BODYX;\n'), 'Planted control: self::FIRST_PASSWORD_BODYX is not the body.').toEqual([G89_BODY_MISSING]);
    // The old M24, kept as a planted control (final RED M-1 fix 5): the handler's use deleted.
    expect(g89MirrorMissing(['x'], ARM, USE.replace('self::FIRST_PASSWORD_BODY', 'self::OTHER')), 'Planted control: a handler that no longer uses the body.').toEqual([G89_BODY_MISSING]);
  });

  it('the twin mirror, real tree (final RED M-1 fix 4): a forced pin reads both backend files and finds BK-63b present (merged back from main)', () => {
    expect(existsSync(path.join(ROOT, G89_HANDLER_FILE)), `Positive control: ${G89_HANDLER_FILE} moved, so the mirror would read nothing. Re-derive the path.`).toBe(true);
    const { tripwire, handler } = g89MirrorSources();
    expect(handler, 'Positive control: the handler file no longer declares the class the mirror means.').toContain('class PasswordResetRequestedHandler');
    expect(tripwire, 'Positive control: the tripwire file no longer holds the backend G-89 arm.').toContain(G89_BACKEND_METHOD);
    // BK-63b is in main (29f04f6) and merged back, so a forced pin owes nothing. Until that merge-back this read
    // [G89_ARM_MISSING, G89_BODY_MISSING]; the merge-back commit moved it deliberately (frontend side of hand check 6).
    // It stays non-vacuous through the planted controls above, which still name each missing artefact.
    expect(g89MirrorMissing(['x'], tripwire, handler)).toEqual([]);
  });

  it('the consequent, then the pin: the real tree holds no G-89 trigger line beyond G89_PIN', () => {
    const { tripwire, handler } = g89MirrorSources();
    const missing = g89MirrorMissing(G89_PIN, tripwire, handler);
    expect(missing, `  ${missing.join('\n  ')}\n\n${G89_MESSAGE}`).toEqual([]);
    const lines = g89Triggers(realPages(), realSources(), realClientOps() as unknown[]);
    expect(lines, `  ${lines.join('\n  ')}\n\n${G89_MESSAGE}`).toEqual([...G89_PIN]);
  });
});

// G-89 message parity (add-person-design.md §6.2 item 5): the frontend twin's G89_MESSAGE equals the backend twin's
// `$message` in OwedAmendmentTripwireTest::noFrontendCallsCreateUserWhileG89IsOpen, byte for byte, read by the shared
// extractor above (the backend writes it as double-quoted literals only, the last `$message = ` in the method).
const G89_BACKEND_METHOD = 'public function noFrontendCallsCreateUserWhileG89IsOpen(): void';
/** The exact source text that opens the backend message; its literals follow it, and `;` closes it. */
const G89_BACKEND_ANCHOR = '$message = ';

describe('architecture — G-89: the frontend twin’s failure message is the backend twin’s, byte for byte', () => {
  it('the extractor finds the opening text in the method and reads a non-empty message (not vacuous)', () => {
    const source = readFileSync(path.join(ROOT, TRIPWIRE_BACKEND_FILE), 'utf8');
    const at = source.indexOf(G89_BACKEND_METHOD);
    expect(at, `G-89 parity: ${G89_BACKEND_METHOD} is not in the backend file.`).toBeGreaterThanOrEqual(0);
    expect(source.slice(at, source.indexOf('\n    }\n', at)).includes(G89_BACKEND_ANCHOR), 'G-89 parity: the opening text is not in the method.').toBe(true);
    const backend = phpInlineMessage(source, G89_BACKEND_METHOD, G89_BACKEND_ANCHOR, ';', 'G-89');
    expect(backend.length).toBeGreaterThan(1000);
    expect(G89_MESSAGE.length).toBeGreaterThan(1000);
    expect(backend.startsWith('G-89 (Low;')).toBe(true);
  });

  it("parity: G89_MESSAGE equals the backend check's message, character for character", () => {
    const backend = phpInlineMessage(readFileSync(path.join(ROOT, TRIPWIRE_BACKEND_FILE), 'utf8'), G89_BACKEND_METHOD, G89_BACKEND_ANCHOR, ';', 'G-89');
    expect(G89_MESSAGE, 'G89_MESSAGE is no longer the backend text: the twins changed apart. Change both in the same step (BK-63a; this twin).').toBe(backend);
  });

  it('planted parity controls: a one-character edit of either side is not equal; the decode plants hold on this method too', () => {
    // Read through a variable, not the literal real-file call: the twin roster counts only the parity test's call above, so
    // removing that one call goes red there (mutation M27).
    const source = readFileSync(path.join(ROOT, TRIPWIRE_BACKEND_FILE), 'utf8');
    const backend = phpInlineMessage(source, G89_BACKEND_METHOD, G89_BACKEND_ANCHOR, ';', 'G-89');
    expect(G89_MESSAGE.replace('G-89 (Low;', 'G-89 (Lov;')).not.toBe(backend);
    expect(G89_MESSAGE).not.toBe(backend.replace('G-89 (Low;', 'G-89 (Lov;'));
    const T = (body: string) => `class T {\n    ${G89_BACKEND_METHOD}\n    {\n        ${G89_BACKEND_ANCHOR}${body}\n    }\n}\n`;
    const read = (source: string) => phpInlineMessage(source, G89_BACKEND_METHOD, G89_BACKEND_ANCHOR, ';', 'G-89');
    expect(read(T('"first x();\\n"\n            ."second \\"q\\" \\$v\\\\";'))).toBe('first x();\nsecond "q" $v\\');
    expect(() => read('class T {}\n')).toThrow(/G-89 parity: .* is not in the backend file/);
    expect(() => read(T('"a\\tb";'))).toThrow(/does not decode/);
    expect(() => read(T('"a"\n            .$x;'))).toThrow(/G-89 parity: the message is not followed by `;`/);
    // The LAST `$message = ` is the one read (the backend writes its message last in the method).
    expect(read(T('"early";\n        $message = "late";'))).toBe('late');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// A record's History is read only by the shared files (R31-1), which check the permission before asking and keep former names off
// the page. Any other file that names the operation or its path is red: the server's read takes its id as a string, the browser's is
// also listed in the client wiring list. Comments count (fail-closed). A page that shows a History through the shared files adds no
// line here: HISTORY_USERS below is the check on those pages (G-62).
// ---------------------------------------------------------------------------------------------------------------------
const HISTORY_OPERATION_TOKEN = /\bListAuditRecords\b/;
const HISTORY_PATH_TOKEN = /(?:\/api\/v1|\/bff\/api)\/audit-log\/records(?![-A-Za-z0-9_])/;

/** `sources`: file contents keyed by path relative to src. `clientOps`: the client wiring list. */
function historyTriggers(sources: Readonly<Record<string, string>>, clientOps: readonly unknown[]): string[] {
  const lines: string[] = [];
  const outside = Object.keys(sources)
    .filter((file) => !file.startsWith('generated/'))
    .sort(byteOrder);
  for (const file of outside) if (HISTORY_OPERATION_TOKEN.test(sources[file]!)) lines.push(`src/${file} names ListAuditRecords outside src/generated/`);
  for (const file of outside) if (HISTORY_PATH_TOKEN.test(sources[file]!)) lines.push(`src/${file} names the History path outside src/generated/`);
  if (clientOps.includes('ListAuditRecords')) lines.push(`${CLIENT_OPS_FILE} wires ListAuditRecords for the browser`);
  return lines;
}

/** The shared files, and the browser's wiring. A line is added only for a new shared file. */
const HISTORY_PIN: readonly string[] = [
  'src/app/(app)/HistorySection.tsx names ListAuditRecords outside src/generated/',
  'src/app/(app)/recordHistory.ts names ListAuditRecords outside src/generated/',
  'src/lib/audit/load.ts names ListAuditRecords outside src/generated/',
  'scripts/api-surface.client-ops.json wires ListAuditRecords for the browser',
];

const HISTORY_MESSAGE =
  'A file names ListAuditRecords, or its path, outside the shared History.\n' +
  '  1. Use app/(app)/recordHistory.ts and HistorySection.tsx: they check the permission before asking, and they keep former\n' +
  '     names off the page.\n' +
  '  2. Read F1-R6, F2-R6 and F3-R9 in docs/design/frontend-residuals.md. If the record has parts with a permission of their\n' +
  '     own, read docs/RESIDUAL_GAPS.md G-55 too: PARTS_OPERATION in lib/audit/load.ts names it.\n' +
  '  3. If you add another shared loader, add it to HISTORY_HOMES in the same change, and to what historyUserBreaches looks for.\n' +
  'Move HISTORY_PIN only for a new shared file.';

/** The shared History: the server's reader, the section and the loader. Any other file that uses one of them shows a History. */
const HISTORY_HOMES = ['src/app/(app)/recordHistory.ts', 'src/app/(app)/HistorySection.tsx', 'src/lib/audit/load.ts'] as const;
const HISTORY_SETTINGS_PAGE = 'src/app/(app)/admin/settings/page.tsx';
const HISTORY_SETTINGS_FILES: readonly string[] = ['src/app/(app)/admin/settings/SettingsPage.tsx', HISTORY_SETTINGS_PAGE];
const HISTORY_ORDER_FILES: readonly string[] = ['src/app/(app)/purchase-orders/[id]/PurchaseOrderPage.tsx', 'src/app/(app)/purchase-orders/[id]/page.tsx'];
const HISTORY_INVOICE_FILES: readonly string[] = ['src/app/(app)/invoices/[id]/InvoicePage.tsx', 'src/app/(app)/invoices/[id]/page.tsx'];
const HISTORY_CREDIT_NOTE_FILES: readonly string[] = ['src/app/(app)/credit-notes/[id]/CreditNotePage.tsx', 'src/app/(app)/credit-notes/[id]/page.tsx'];
const HISTORY_CUSTOMER_FILES: readonly string[] = ['src/app/(app)/customers/[id]/CustomerPage.tsx', 'src/app/(app)/customers/[id]/page.tsx'];
const HISTORY_SUPPLIER_FILES: readonly string[] = ['src/app/(app)/suppliers/[id]/SupplierPage.tsx', 'src/app/(app)/suppliers/[id]/page.tsx'];
const HISTORY_SALES_ORDER_FILES: readonly string[] = ['src/app/(app)/sales-orders/[id]/SalesOrderPage.tsx', 'src/app/(app)/sales-orders/[id]/page.tsx'];
const HISTORY_STOCK_MOVEMENT_FILES: readonly string[] = ['src/app/(app)/stock-movements/[id]/StockMovementPage.tsx', 'src/app/(app)/stock-movements/[id]/page.tsx'];
/** The files that show a record's History. */
const HISTORY_USERS: readonly string[] = [...HISTORY_SETTINGS_FILES, ...HISTORY_ORDER_FILES, ...HISTORY_INVOICE_FILES, ...HISTORY_CREDIT_NOTE_FILES, ...HISTORY_CUSTOMER_FILES, ...HISTORY_SUPPLIER_FILES, ...HISTORY_SALES_ORDER_FILES, ...HISTORY_STOCK_MOVEMENT_FILES];

/**
 * Every file that shows a History and isn't listed, or is listed and doesn't; and, if the settings
 * page ever stops showing the workspace's own (G-62: a viewer has no other way to see a rename), every other one.
 */
function historyUserBreaches(files: readonly SourceFile[], listed: readonly string[]): string[] {
  const homes = HISTORY_HOMES.slice(0, 2).map((home) => home.replace(/\.tsx?$/, ''));
  const users = files
    .filter((f) => !(HISTORY_HOMES as readonly string[]).includes(f.file))
    .filter((f) => /\bloadRecordHistory\b/.test(f.source) || specifiersOf(f).some((spec) => homes.includes(moduleOf(f.file, spec))))
    .map((f) => f.file);
  const waits = (file: string) =>
    users.includes(HISTORY_SETTINGS_PAGE) || HISTORY_SETTINGS_FILES.includes(file) ? '' : ' G-62: the workspace’s own page (/admin/settings) must show its History too.';
  return [
    ...users
      .filter((file) => !listed.includes(file) || waits(file) !== '')
      .map((file) => `${file} shows a History${listed.includes(file) ? '.' : ' and is not in HISTORY_USERS.'}${waits(file)}`),
    ...listed.filter((file) => !users.includes(file)).map((file) => `${file} is in HISTORY_USERS but shows no History`),
  ];
}

describe('architecture — a record’s History is read only by the shared files, and shown only on the named pages (G-62)', () => {
  it('planted controls: each form trips, and the neighbours do not', () => {
    const source = (text: string, file = 'lib/settings/load.ts') => historyTriggers({ [file]: text }, []);
    const named = ['src/lib/settings/load.ts names ListAuditRecords outside src/generated/'];
    const path = ['src/lib/settings/load.ts names the History path outside src/generated/'];
    expect(historyTriggers({}, [])).toEqual([]);
    expect(source(`read('ListAuditRecords', { query });`), 'A server read must trip.').toEqual(named);
    expect(source('// ListAuditRecords'), 'A comment must trip (fail-closed).').toEqual(named);
    expect(source(`fetch('/api/v1/audit-log/records?limit=50');`), 'The API path must trip.').toEqual(path);
    expect(source(`fetch('/bff/api/audit-log/records');`), 'The browser path must trip.').toEqual(path);
    expect(historyTriggers({}, ['ListUsers', 'ListAuditRecords']), 'The client wiring list must trip.').toEqual(['scripts/api-surface.client-ops.json wires ListAuditRecords for the browser']);
    for (const quiet of [`read('ListAuditLogEntries');`, `href: '/admin/audit-log'`, `fetch('/bff/api/audit-log');`, 'ListAuditRecordsX', `'/api/v1/audit-log/records-export'`]) {
      expect(source(quiet), `${quiet} must not trip.`).toEqual([]);
    }
    expect(source(`ListAuditRecords: { template: '/api/v1/audit-log/records' },`, 'generated/api-surface.server.ts'), 'src/generated/ must not trip.').toEqual([]);
  });

  it('real-tree controls: the walk, the generated boundary and the client wiring list', () => {
    assertFrontendTreeIsWalkable();
    const generated = Object.entries(realSources()).filter(([file]) => file.startsWith('generated/'));
    expect(generated.some(([, text]) => HISTORY_OPERATION_TOKEN.test(text)), 'src/generated/ no longer names ListAuditRecords: re-derive the token.').toBe(true);
    expect(generated.some(([, text]) => HISTORY_PATH_TOKEN.test(text)), 'src/generated/ no longer holds the History path: re-derive the token.').toBe(true);
    expect(realClientOps() as unknown[], 'This is not the client wiring list.').toContain('ListUsers');
  });

  it('the real tree holds no History read beyond HISTORY_PIN', () => {
    const lines = historyTriggers(realSources(), realClientOps() as unknown[]);
    expect(lines, `  ${lines.join('\n  ')}\n\n${HISTORY_MESSAGE}`).toEqual([...HISTORY_PIN]);
  });

  it('only the pages in HISTORY_USERS show a History', () => {
    const files = walk('src');
    expect(HISTORY_HOMES.filter((home) => !files.some((f) => f.file === home)), 'A shared History file moved: name its new home.').toEqual([]);
    const breaches = historyUserBreaches(files, HISTORY_USERS);
    expect(breaches, breaches.join('\n')).toEqual([]);
  });

  it('planted controls: a page beyond the list is red by each way in', () => {
    const page = (folder: string) => `src/app/(app)/${folder}/page.tsx`;
    const reader = "import { recordHistory } from '../../recordHistory';";
    const breaches = (...planted: [string, string][]) => historyUserBreaches(planted.map(([file, source]) => ({ file, source })), []);
    for (const source of [reader, "import { HistorySection } from '@/app/(app)/HistorySection';", "import type { PageHistory } from '@/app/(app)/HistorySection';", "import { loadRecordHistory } from '@/lib/audit/load';"]) {
      expect(breaches([page('items/[id]'), source]), source).toEqual([expect.stringMatching(/^src\/app\/\(app\)\/items\/\[id\]\/page\.tsx shows a History.*G-62/)]);
    }
    expect(breaches([page('suppliers/[id]'), reader])).toEqual([expect.stringMatching(/is not in HISTORY_USERS\. G-62/)]);
    // Once the workspace's own page shows one, G-62 is no longer in the way; not being listed still is.
    expect(breaches([page('admin/settings'), reader], [page('suppliers/[id]'), reader])).toEqual([
      expect.not.stringContaining('G-62'),
      expect.stringMatching(/is not in HISTORY_USERS\.$/),
    ]);
    // Listed beside the settings page, a customer's or a supplier's page is an ordinary one: no kind of record is held back.
    const listedBesideSettings = (file: string) => {
      const files = [file, page('admin/settings')];
      return historyUserBreaches(files.map((f) => ({ file: f, source: reader })), files);
    };
    expect(listedBesideSettings(page('suppliers/[id]'))).toEqual([]);
    expect(listedBesideSettings(page('customers/[id]'))).toEqual([]);
    // Listing a page doesn't make up for the settings page having no History. The purchase order's pages are no exception.
    const item = { file: page('items/[id]'), source: reader };
    const settings = { file: page('admin/settings'), source: reader };
    expect(historyUserBreaches([item], [item.file])).toEqual([expect.stringMatching(/^src\/app\/\(app\)\/items\/\[id\]\/page\.tsx shows a History\. G-62/)]);
    expect(historyUserBreaches([item, settings], [item.file, settings.file])).toEqual([]);
    const orders = HISTORY_ORDER_FILES.map((file) => ({ file, source: reader }));
    expect(historyUserBreaches(orders, HISTORY_ORDER_FILES)).toEqual([expect.stringContaining('G-62'), expect.stringContaining('G-62')]);
    expect(historyUserBreaches([...orders, settings], [...HISTORY_ORDER_FILES, settings.file])).toEqual([]);
    // A listed page that stopped, and the neighbours.
    expect(historyUserBreaches([], [page('items/[id]')])).toEqual([`${page('items/[id]')} is in HISTORY_USERS but shows no History`]);
    expect(breaches([page('admin/audit-log'), "import { loadAuditLog } from '@/lib/audit/load';"], ['src/lib/audit/load.ts', 'export async function loadRecordHistory() {}'])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The twin roster (BK-63: "every backend noFrontend… method has a twin"; add-person-design.md Revision 0 §6.3 as amended
// by R1-A5 and add-person-final-red.md M-2, L-5, L-7). Every `noFrontend…` method in the backend tripwire file has a
// `const <X>_BACKEND_METHOD` here naming it, every such constant names a backend method that exists, and each constant
// is the method argument of a parity call that reads the REAL backend file (literally
// `phpInlineMessage(readFileSync(path.join(ROOT, TRIPWIRE_BACKEND_FILE), 'utf8'), <X>_BACKEND_METHOD, …`).
//
// Self-read guard (final RED M-2): both frontend-side scans read this file with the roster's own block removed. The block
// is bounded by two marker comments; the slicing code builds the marker text from fragments, so only the markers
// themselves match, and each must occur exactly once. The planted sources inside the block are built from fragments too,
// so no line of them begins `const …_BACKEND_METHOD` (R1-A5).
//
// Honest limits: it proves that each backend frontend tripwire has a PARITY-TESTED MESSAGE here. It does not prove the
// twins' clauses match; that rests on the shared planted tables, compared by review (as the G-47 twin states). An arm that
// scans the frontend but is not named `noFrontend…` is invisible to the roster: OwedAmendmentTripwireTest::
// noSalesOrderPageShipsBeforeTheShipForm is the existing instance (it reads frontendTree(); its twin is the ship-form
// implication in the FE-R2 pick-pin block, which has no `_BACKEND_METHOD` parity constant). The roster reads only
// backend/tests/Api/OwedAmendmentTripwireTest.php: a frontend-reading arm in any other backend file is invisible to it
// (add-person-a-commit-red.md L-3; moot today, as that is the only backend file that reads frontend/). Rule (b) proves a
// literal real-file call exists, not that its result is compared: each twin keeps exactly one such call, in its parity
// test, so removing that test goes red, but replacing only its equality with a no-op would not (L-1).
// ---------------------------------------------------------------------------------------------------------------------

// TWIN-ROSTER-BEGIN

const ROSTER_MARKER_BEGIN = ['//', 'TWIN-ROSTER-' + 'BEGIN'].join(' ');
const ROSTER_MARKER_END = ['//', 'TWIN-ROSTER-' + 'END'].join(' ');
/** This file, relative to `frontend/`: the roster reads its `_BACKEND_METHOD` constants and its real-file parity calls. */
const ROSTER_FRONTEND_FILE = 'test/architecture.test.ts';
/** The literal prefix of a parity call on the real backend file; the constant's identifier must follow it. */
const ROSTER_REAL_CALL = ['phpInline', 'Message(readFileSync(path.join(ROOT, TRIPWIRE_BACKEND_FILE), ', "'utf8'), "].join('');

/** The text the roster scans: this file without the roster's own block. Throws unless each marker occurs exactly once, in order. */
function rosterScanText(text: string): string {
  const count = (marker: string) => text.split(marker).length - 1;
  if (count(ROSTER_MARKER_BEGIN) !== 1 || count(ROSTER_MARKER_END) !== 1) throw new Error('twin roster: each roster marker must occur exactly once in the file, so the block it excludes is the roster’s own.');
  const begin = text.indexOf(ROSTER_MARKER_BEGIN);
  const end = text.indexOf(ROSTER_MARKER_END);
  if (end < begin) throw new Error('twin roster: the end marker comes before the begin marker.');
  return text.slice(0, begin) + text.slice(end + ROSTER_MARKER_END.length);
}

/** Every `noFrontend…` method the backend file declares (any visibility or spacing: fail-closed). */
function rosterBackendSet(backend: string): string[] {
  return [...new Set([...backend.matchAll(/\bfunction\s+(noFrontend[A-Za-z0-9_]*)\s*\(/g)].map((m) => m[1]!))].sort(byteOrder);
}

/** Every column-0 `const <X>_BACKEND_METHOD = '…';` declaration, with the method its string names (null when it does not parse). */
function rosterFrontendConstants(frontend: string): { id: string; method: string | null }[] {
  return [...frontend.matchAll(/^const ([A-Z0-9_]+)_BACKEND_METHOD = '([^']+)';$/gm)].map((m) => ({
    id: `${m[1]!}_BACKEND_METHOD`,
    method: /function\s+(noFrontend\w+)\s*\(/.exec(m[2]!)?.[1] ?? null,
  }));
}

/** The roster's defects: empty backend set, an unparsed constant, either set not in the other, a constant with no real-file parity call. */
function twinRosterDefects(backend: string, frontend: string): string[] {
  const defects: string[] = [];
  const backendSet = rosterBackendSet(backend);
  if (backendSet.length === 0) defects.push('the backend tripwire file declares no noFrontend… method, so the roster would hold over nothing');
  const constants = rosterFrontendConstants(frontend);
  for (const c of constants) if (c.method === null) defects.push(`${c.id} does not name a noFrontend… method the roster can read`);
  const frontendSet = constants.flatMap((c) => (c.method === null ? [] : [c.method]));
  for (const method of backendSet) if (!frontendSet.includes(method)) defects.push(`backend method ${method} has no _BACKEND_METHOD constant here (no twin)`);
  for (const c of constants) if (c.method !== null && !backendSet.includes(c.method)) defects.push(`${c.id} names ${c.method}, which the backend file no longer declares`);
  for (const c of constants) if (!frontend.includes(`${ROSTER_REAL_CALL}${c.id}`)) defects.push(`${c.id} is not the method argument of any parity call on the real backend file`);
  return defects;
}

describe('architecture — the twin roster: every backend noFrontend… tripwire has a parity-tested twin here', () => {
  const decl = (prefix: string, method: string) => ['con', 'st ', prefix, '_BACKEND_METHOD = ', `'public function ${method}(): void';`].join('');
  const realCall = (prefix: string) => `    const m = ${ROSTER_REAL_CALL}${prefix}_BACKEND_METHOD, ANCHOR, ';', 'X');`;
  const backendOf = (...methods: string[]) => methods.map((m) => `    #[Test]\n    public function ${m}(): void\n    {\n    }\n`).join('\n');
  const frontendOf = (...entries: [string, string][]) => entries.flatMap(([p, m]) => [decl(p, m), realCall(p)]).join('\n');

  it('planted controls: each rule goes red, and a matched pair is green', () => {
    expect(twinRosterDefects(backendOf('noFrontendA'), frontendOf(['A', 'noFrontendA'])), 'Planted control: one method, one constant, one real-file call is green.').toEqual([]);
    expect(twinRosterDefects(backendOf('noFrontendA', 'noFrontendX'), frontendOf(['A', 'noFrontendA']))).toEqual(['backend method noFrontendX has no _BACKEND_METHOD constant here (no twin)']);
    expect(twinRosterDefects(backendOf('noFrontendA'), frontendOf(['A', 'noFrontendA'], ['B', 'noFrontendGone']))).toEqual(['B_BACKEND_METHOD names noFrontendGone, which the backend file no longer declares']);
    expect(twinRosterDefects('', frontendOf(['A', 'noFrontendA']))).toEqual([
      'the backend tripwire file declares no noFrontend… method, so the roster would hold over nothing',
      'A_BACKEND_METHOD names noFrontendA, which the backend file no longer declares',
    ]);
    // A private or oddly spaced declaration still counts (fail-closed).
    expect(rosterBackendSet('    private  function   noFrontendX ( ): void\n')).toEqual(['noFrontendX']);
    // A constant used by no real-file call is red; a call on a synthetic source does not count.
    const synthetic = `${decl('A', 'noFrontendA')}\n    const m = phpInlineMessage(source, A_BACKEND_METHOD, ANCHOR, ';', 'X');`;
    expect(twinRosterDefects(backendOf('noFrontendA'), synthetic)).toEqual(['A_BACKEND_METHOD is not the method argument of any parity call on the real backend file']);
    // A name only in a comment is not counted on the frontend side; an indented declaration is not a declaration.
    const commented = `// const A_BACKEND_METHOD = 'public function noFrontendA(): void';\n  ${decl('A', 'noFrontendA')}\n${realCall('A')}`;
    expect(twinRosterDefects(backendOf('noFrontendA'), commented)).toEqual(['backend method noFrontendA has no _BACKEND_METHOD constant here (no twin)']);
    // A constant whose string names no noFrontend… method fails closed.
    const unparsed = `${['con', 'st ', 'A', "_BACKEND_METHOD = 'public function somethingElse(): void';"].join('')}\n${realCall('A')}`;
    expect(twinRosterDefects(backendOf('noFrontendA'), unparsed)).toEqual([
      'A_BACKEND_METHOD does not name a noFrontend… method the roster can read',
      'backend method noFrontendA has no _BACKEND_METHOD constant here (no twin)',
    ]);
  });

  it('planted controls: the scan text excludes the roster block, and the markers must each occur once', () => {
    const outside = `${decl('A', 'noFrontendA')}\n`;
    const inside = `${decl('B', 'noFrontendB')}\n${realCall('B')}\n`;
    const text = `${outside}${ROSTER_MARKER_BEGIN}\n${inside}${ROSTER_MARKER_END}\n${realCall('A')}\n`;
    expect(rosterFrontendConstants(rosterScanText(text)).map((c) => c.id)).toEqual(['A_BACKEND_METHOD']);
    expect(rosterScanText(text)).not.toContain(`${ROSTER_REAL_CALL}B_BACKEND_METHOD`);
    expect(() => rosterScanText(`${text}${ROSTER_MARKER_BEGIN}\n`)).toThrow(/exactly once/);
    expect(() => rosterScanText(outside)).toThrow(/exactly once/);
    expect(() => rosterScanText(`${ROSTER_MARKER_END}\n${ROSTER_MARKER_BEGIN}\n`)).toThrow(/end marker comes before/);
  });

  it('the real tree: the backend set equals the frontend set, both of size three, and each constant has a real-file parity call', () => {
    const backend = readFileSync(path.join(ROOT, TRIPWIRE_BACKEND_FILE), 'utf8');
    const frontend = rosterScanText(readFileSync(path.join(ROOT, ROSTER_FRONTEND_FILE), 'utf8'));
    expect(frontend.trim().length, 'Positive control: the roster scan text is empty.').toBeGreaterThan(1000);
    // Final RED L-7: the sizes are asserted, so an empty extraction cannot pass by set equality.
    expect(rosterBackendSet(backend)).toEqual(['noFrontendCallsCreateUserWhileG89IsOpen', 'noFrontendShipsWithoutThePickRouteCarry', 'noFrontendShowsAStockRowUnmarked']);
    expect(rosterFrontendConstants(frontend).map((c) => c.id).sort(byteOrder)).toEqual(['G47_BACKEND_METHOD', 'G89_BACKEND_METHOD', 'PICK_BACKEND_METHOD']);
    expect(twinRosterDefects(backend, frontend)).toEqual([]);
  });
});

// TWIN-ROSTER-END

// ---------------------------------------------------------------------------------------------------------------------
// GR-2 H-1 (gr-2-h1-spar.md converged text; first RED gr-2-h1-red.md M-1; round-2 RED gr-2-round2-red.md M-1, M-2, L-2, L-3;
// b4-architecture.md R10-7): a create that moves stock or money holds its Idempotency-Key across an unknown outcome. Any
// non-generated src/ file that calls one of the operations below by name (`<x>.call('<Operation>', …)`) must pass
// `idempotencyKey: <h>.key()` where `<h>` is bound in the same file to `heldKey(…)` imported from `src/lib/bff/heldKey`, and
// not declared in the very function that sends (a holder minted per press) — a callback nested inside that function counts
// as a different function, so a per-press holder used from a `map`/`forEach` callback is not seen. A bare `newKey()`, `crypto.randomUUID()` or a
// missing key is red. This is the trigger of frontend-residuals.md FE-R12 (the other creates' fresh key per press). Limits,
// stated: a call through `caller.operation(op, …)` is not seen (no `src` file uses it today); a non-literal id in
// `caller.call` is red outside `DYNAMIC_CALL_ALLOWED`; a holder created in a React component body (per render) with the
// call in a nested handler is not seen — the behaviour tests (test/wired/receipt-held-key.test.ts) and the `useState`
// review check hold that for CreateGoodsReceipt.
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Closed list (a new entry is a deliberate edit): the §4.2 creates that move stock or money AND carry an Idempotency-Key
 * (their Idem cell is `unique:…`; the generated surface says `idempotencyKeyRequired: true`). Status-guarded money writes
 * (PayInvoice, ReverseInvoicePayment, VoidInvoice) send no key and are out by construction.
 */
const STOCK_OR_MONEY_OPERATIONS: readonly string[] = ['CreateGoodsReceipt', 'CreateStockAdjustment', 'CreateStockTransfer', 'CreateFulfilment', 'IssueInvoice', 'IssueCreditNote', 'IssueAdjustmentCreditNote', 'CreateSalesReturn', 'CreateAdjustmentDecision'];
const HELD_KEY_MODULE = 'src/lib/bff/heldKey';
/** Files allowed to call `caller.call` with a non-literal operation id. reads.ts: the read transport; it sends no key. */
const DYNAMIC_CALL_ALLOWED: readonly string[] = ['src/lib/bff/reads.ts'];

function heldKeyViolations(files: readonly SourceFile[]): { violations: Violation[]; inspected: string[] } {
  const out: Violation[] = [];
  const inspected: string[] = [];
  for (const sf of files) {
    if (!under(sf.file, 'src') || under(sf.file, 'src/generated')) continue;
    const tree = parse(sf);
    // Local names bound to the imported heldKey, then the names bound to a heldKey(...) call (with the function each is declared in).
    const heldKeyNames = new Set<string>();
    for (const st of tree.statements) {
      if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier)) continue;
      const t = targetOf(sf.file, st.moduleSpecifier.text).replace(/\.tsx?$/, '');
      if (t !== HELD_KEY_MODULE) continue;
      const named = st.importClause?.namedBindings;
      if (named && ts.isNamedImports(named)) for (const el of named.elements) if ((el.propertyName ?? el.name).text === 'heldKey') heldKeyNames.add(el.name.text);
    }
    const holders = new Map<string, (ts.Node | undefined)[]>();
    const calls: { call: ts.CallExpression; fn: ts.Node | undefined }[] = [];
    const fns: ts.Node[] = [];
    const visit = (node: ts.Node) => {
      const fn = fns[fns.length - 1];
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isCallExpression(node.initializer) && ts.isIdentifier(node.initializer.expression) && heldKeyNames.has(node.initializer.expression.text)) {
        holders.set(node.name.text, [...(holders.get(node.name.text) ?? []), fn]);
      }
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'call') {
        const first = node.arguments[0];
        if (first !== undefined && ts.isStringLiteralLike(first) && STOCK_OR_MONEY_OPERATIONS.includes(first.text)) calls.push({ call: node, fn });
      }
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'call') {
        const first = node.arguments[0];
        if (first !== undefined && !ts.isStringLiteralLike(first) && !DYNAMIC_CALL_ALLOWED.includes(sf.file) && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === 'caller')
          out.push({ file: sf.file, detail: 'caller.call with a non-literal operation id: the stock-or-money check cannot see it (GR-2 H-1, FE-R12) — name the operation literally, or add the file to DYNAMIC_CALL_ALLOWED with a reason' });
      }
      const isFn = ts.isFunctionLike(node);
      if (isFn) fns.push(node);
      ts.forEachChild(node, visit);
      if (isFn) fns.pop();
    };
    visit(tree);
    for (const { call, fn } of calls) {
      const op = (call.arguments[0] as ts.StringLiteralLike).text;
      inspected.push(`${sf.file}:${op}`);
      const options = call.arguments[3];
      let value: ts.Expression | undefined;
      if (options !== undefined && ts.isObjectLiteralExpression(options)) {
        for (const p of options.properties) if (ts.isPropertyAssignment(p) && p.name.getText(tree) === 'idempotencyKey') value = p.initializer;
      }
      const holderFns =
        value !== undefined && ts.isCallExpression(value) && value.arguments.length === 0 && ts.isPropertyAccessExpression(value.expression) && value.expression.name.text === 'key' && ts.isIdentifier(value.expression.expression)
          ? holders.get(value.expression.expression.text)
          : undefined;
      // Held: a holder of that name exists, and none of them is declared in the function that sends (round-2 RED L-2).
      const held = holderFns !== undefined && !holderFns.some((h) => h !== undefined && h === fn);
      if (!held) out.push({ file: sf.file, detail: `${op} moves stock or money: its Idempotency-Key must come from a heldKey(…) holder's key(), not minted per press (GR-2 H-1, FE-R12)` });
    }
  }
  return { violations: out, inspected };
}

describe('architecture — GR-2 H-1: a stock- or money-moving create holds its Idempotency-Key (heldKey; FE-R12 trigger)', () => {
  it('the real tree: every call of a listed operation takes its key from a heldKey holder (the checker inspected CreateGoodsReceipt)', () => {
    const surface = readFileSync('src/generated/api-surface.server.ts', 'utf8');
    for (const op of STOCK_OR_MONEY_OPERATIONS) {
      const entry = new RegExp(`\\n  ${op}: \\{[\\s\\S]*?\\n  \\}`).exec(surface)?.[0] ?? '';
      expect(entry, `${op} is not in the generated surface`).not.toBe('');
      expect(entry, `${op} must require an Idempotency-Key to be on this list`).toContain('idempotencyKeyRequired: true');
    }
    // Membership pinned (gr-2-round3-red.md L-1): a removal or an addition is a deliberate edit in two places, never a silent one.
    expect([...STOCK_OR_MONEY_OPERATIONS].sort()).toEqual(['CreateAdjustmentDecision', 'CreateFulfilment', 'CreateGoodsReceipt', 'CreateSalesReturn', 'CreateStockAdjustment', 'CreateStockTransfer', 'IssueAdjustmentCreditNote', 'IssueCreditNote', 'IssueInvoice']);
    const { violations, inspected } = heldKeyViolations(walk('src'));
    // Sales S-1b added the Ship action (R14-6): CreateFulfilment under the page's held key. Invoices F-2b (f2-fe-lead-design.md
    // R-13; b4-architecture.md R16-4) added Issue invoice: IssueInvoice under the shipment page's held key. Credit family F-3b
    // (R17-5) added Record return: CreateSalesReturn under the record page's held key. Credit family F-3d (R17-5) added Issue
    // credit note: IssueCreditNote under the return page's held key (4 → 5). Stock ST-3a-1 added Record count:
    // CreateStockAdjustment under one held key per item and location (5 → 6).
    // Stock ST-3c-1: + Move, whose holder is backed by the pending move's slot (amendment A-1).
    // Return decisions: + CreateAdjustmentDecision, one call site under a holder per action made (the page makes two).
    // Credit without a return: + IssueAdjustmentCreditNote, one call site under the holder the credit page keeps.
    expect(inspected).toEqual(['src/lib/purchasing/wired.ts:CreateGoodsReceipt', 'src/lib/sales/wired.ts:CreateFulfilment', 'src/lib/sales/wired.ts:IssueInvoice', 'src/lib/sales/wired.ts:CreateSalesReturn', 'src/lib/sales/wired.ts:IssueCreditNote', 'src/lib/sales/wired.ts:CreateAdjustmentDecision', 'src/lib/sales/wired.ts:IssueAdjustmentCreditNote', 'src/lib/stock/wired.ts:CreateStockAdjustment', 'src/lib/stock/wired.ts:CreateStockTransfer']);
    expect(violations).toEqual([]);
  });

  it('planted controls: a fresh key per press, a missing key, a holder not from heldKey, an import from elsewhere, a non-literal id, a per-press holder all go red; the held shape does not', () => {
    const imp = "import { heldKey } from '@/lib/bff/heldKey';\n";
    const planted: SourceFile[] = [
      { file: 'src/lib/stock/A.ts', source: `${imp}export const a = (caller, newKey) => caller.call('CreateStockAdjustment', {}, {}, { idempotencyKey: newKey() });` },
      { file: 'src/lib/stock/B.ts', source: `${imp}export const b = (caller) => caller.call('CreateStockTransfer', {}, {}, { signal: undefined });` },
      { file: 'src/lib/stock/C.ts', source: `${imp}const pending = { key: () => crypto.randomUUID() };\nexport const c = (caller) => caller.call('CreateFulfilment', {}, {}, { idempotencyKey: pending.key() });` },
      { file: 'src/lib/stock/D.ts', source: "import { heldKey } from '@/lib/bulk/results';\nconst k = heldKey(() => 'x');\nexport const d = (caller) => caller.call('IssueAdjustmentCreditNote', {}, {}, { idempotencyKey: k.key() });" },
      { file: 'src/lib/stock/Dyn.ts', source: "export const w = (caller, op, newKey) => caller.call(op, {}, {}, { idempotencyKey: newKey() });" },
      { file: 'src/lib/stock/E.ts', source: `${imp}export const e = (caller) => caller.call('IssueInvoice', {}, {});` },
      { file: 'src/lib/stock/Ok.ts', source: `${imp}const held = heldKey(() => crypto.randomUUID());\nexport const ok = (caller) => caller.call('IssueCreditNote', {}, {}, { signal: undefined, idempotencyKey: held.key() });` },
      { file: 'src/lib/stock/Alias.ts', source: "import { heldKey as hold } from '../bff/heldKey';\nconst h = hold(() => 'x');\nexport const ok2 = (caller) => caller.call('CreateSalesReturn', {}, {}, { idempotencyKey: h.key() });" },
      { file: 'src/lib/stock/PerPress.ts', source: `${imp}export const p = (caller) => async () => { const h = heldKey(() => 'x'); return caller.call('CreateFulfilment', {}, {}, { idempotencyKey: h.key() }); };` },
      // Stock ST-3c-1 (amendment A-1): a slot-backed holder made once per item and source passes; one made per press fails.
      { file: 'src/lib/stock/Slot.ts', source: `${imp}export const s = (caller, slot) => { const held = heldKey(() => 'x', slot); return { send: async () => caller.call('CreateStockTransfer', {}, {}, { idempotencyKey: held.key() }) }; };` },
      { file: 'src/lib/stock/SlotPerPress.ts', source: `${imp}export const s2 = (caller, slot) => ({ send: async () => { const held = heldKey(() => 'x', slot); return caller.call('CreateStockTransfer', {}, {}, { idempotencyKey: held.key() }); } });` },
      // Not listed: the rule does not apply to a draft create; generated modules are never scanned; Function.prototype.call is not a caller.
      { file: 'src/lib/stock/Other.ts', source: "export const o = (caller, newKey) => caller.call('CreatePurchaseOrder', {}, {}, { idempotencyKey: newKey() });" },
      { file: 'src/lib/stock/Fn.ts', source: 'export const f = (g, self, a) => g.call(self, a);' },
      { file: 'src/generated/x.ts', source: "export const g = (caller) => caller.call('CreateGoodsReceipt', {}, {}, {});" },
    ];
    expect(heldKeyViolations(planted).violations.map((v) => v.file)).toEqual(['src/lib/stock/A.ts', 'src/lib/stock/B.ts', 'src/lib/stock/C.ts', 'src/lib/stock/D.ts', 'src/lib/stock/Dyn.ts', 'src/lib/stock/E.ts', 'src/lib/stock/PerPress.ts', 'src/lib/stock/SlotPerPress.ts']);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Stock ST-1 (stock-plan.md §6.1 as amended by stock-st1-red.md L-6; b4-architecture.md Revision 11 R11-1, R11-7): the
// movement pages stay inside the stock family. The domain is the route folder, `src/lib/stock/**` and `src/lib/api/stock.ts`
// (RED L-6: a stock lib file reading through another family's lib would otherwise go unseen). ST-1 adds no ROUTE_FAMILIES
// entry (a one-folder family needs none). Stock ST-2 (Revision 12 R12-1; plan §7.1-3, L-13 item 6): the family
// check covers BOTH route folders (`STOCK_ROUTE_DIRS`), and there is still no ROUTE_FAMILIES entry: `/stock` and
// `/stock-movements` import nothing from each other (routeFolderViolations holds it). `STOCK_MAY_IMPORT` is unchanged.
// ---------------------------------------------------------------------------------------------------------------------

const STOCK_ROUTE_DIR = 'src/app/(app)/stock-movements';
/** Stock ST-2: the stock-on-hand route folder (`/stock`). */
const STOCK_ON_HAND_DIR = 'src/app/(app)/stock';
const STOCK_ROUTE_DIRS: readonly string[] = [STOCK_ROUTE_DIR, STOCK_ON_HAND_DIR];
const STOCK_LIB_DIR = 'src/lib/stock';
const STOCK_API_FILE = 'src/lib/api/stock.ts';
/** What a stock file may import under `src/components/` and `src/lib/` (R11-1; stock-plan.md §3.3). A new one is a deliberate edit. */
const STOCK_MAY_IMPORT = {
  components: ['ui', 'states'],
  lib: ['stock', 'bff', 'format', 'results', 'routes'],
  libApi: ['stock'],
} as const;
const isStockFile = (f: string) => STOCK_ROUTE_DIRS.some((d) => under(f, d)) || under(f, STOCK_LIB_DIR) || f === STOCK_API_FILE;

/** R11-1's check: a stock file whose import reaches another family's `components/`, `lib/` or `lib/api/`; `lib/api/stock.ts` importing anything. */
function stockFamilyViolations(files: readonly SourceFile[]): Violation[] {
  const out: Violation[] = [];
  for (const sf of files) {
    if (!isStockFile(sf.file)) continue;
    for (const spec of specifiersOf(sf)) {
      if (sf.file === STOCK_API_FILE) {
        out.push({ file: sf.file, detail: `lib/api/stock.ts imports nothing (C-1 mirrored): '${spec}'` });
        continue;
      }
      const t = targetOf(sf.file, spec).replace(/\.(ts|tsx|css)$/, '');
      const parts = t.split('/');
      let ok = true;
      if (parts[0] === 'src' && parts[1] === 'components') ok = (STOCK_MAY_IMPORT.components as readonly string[]).includes(parts[2] ?? '') || admitsExportButton(sf.file, t);
      else if (parts[0] === 'src' && parts[1] === 'lib' && parts[2] === 'api') ok = (STOCK_MAY_IMPORT.libApi as readonly string[]).includes(parts[3] ?? '');
      else if (parts[0] === 'src' && parts[1] === 'lib') ok = (STOCK_MAY_IMPORT.lib as readonly string[]).includes(parts[2] ?? '');
      if (!ok) out.push({ file: sf.file, detail: `a stock file imports another family's components or lib (R11-1): '${spec}'` });
    }
  }
  return out;
}

describe('architecture — stock ST-1: R11-1, the movement pages stay inside the stock family', () => {
  it('the real stock files (both route folders, lib/stock, lib/api/stock.ts) import only the stock family and shared components/lib', () => {
    const files = walk('src').filter((f) => isStockFile(f.file));
    expect(files.map((f) => f.file)).toEqual([
      // Stock ST-3a-2: Count's form. Stock ST-3b: the two choices before it.
      'src/app/(app)/stock/CountDialog.tsx',
      'src/app/(app)/stock/CountItemChoices.tsx',
      'src/app/(app)/stock/CountLocationChoices.tsx',
      'src/app/(app)/stock/LocationLinks.tsx',
      // Stock ST-3c-2: Move's form and its host.
      'src/app/(app)/stock/MoveDialog.tsx',
      // Stock by item only: the items to start from.
      'src/app/(app)/stock/StockItemStep.tsx',
      'src/app/(app)/stock/StockLevelsView.tsx',
      'src/app/(app)/stock/StockMoveHost.tsx',
      'src/app/(app)/stock/StockPicker.tsx',
      'src/app/(app)/stock/StockStates.tsx',
      'src/app/(app)/stock/page.tsx',
      'src/app/(app)/stock-movements/StockMovementStates.tsx',
      'src/app/(app)/stock-movements/StockMovementsList.tsx',
      'src/app/(app)/stock-movements/[id]/StockMovementPage.tsx',
      'src/app/(app)/stock-movements/[id]/not-found.tsx',
      'src/app/(app)/stock-movements/[id]/page.tsx',
      'src/app/(app)/stock-movements/page.tsx',
      'src/lib/api/stock.ts',
      'src/lib/stock/levels.ts',
      'src/lib/stock/load.ts',
      'src/lib/stock/marker.ts',
      // Stock ST-3c-1: Move's per-tab pending moves.
      'src/lib/stock/pendingMoves.ts',
      'src/lib/stock/results.ts',
      'src/lib/stock/source.ts',
      'src/lib/stock/visibility.ts',
      'src/lib/stock/wired.ts',
    ]);
    // Positive control: the check sees the real family and shared imports, the lib files included (not an empty domain).
    const targets = files.flatMap((f) => specifiersOf(f).map((s) => `${f.file} -> ${targetOf(f.file, s)}`));
    expect(targets).toEqual(
      expect.arrayContaining([
        'src/app/(app)/stock-movements/page.tsx -> src/lib/stock/load',
        'src/app/(app)/stock-movements/StockMovementsList.tsx -> src/lib/stock/source',
        'src/app/(app)/stock-movements/StockMovementsList.tsx -> src/lib/format/quantity',
        'src/lib/stock/load.ts -> src/lib/api/stock',
        'src/lib/stock/load.ts -> src/lib/bff/reads',
        'src/lib/stock/source.ts -> src/lib/bff/paths',
        // Stock ST-2: the stock-on-hand folder's own edges are seen too.
        'src/app/(app)/stock/page.tsx -> src/lib/stock/levels',
        'src/app/(app)/stock/StockLevelsView.tsx -> src/lib/stock/marker',
        'src/lib/stock/levels.ts -> src/lib/stock/load',
      ]),
    );
    expect(stockFamilyViolations(files)).toEqual([]);
  });

  it('planted controls: another family’s lib, components or api goes red from the route folder and from lib/stock; lib/api/stock.ts importing anything is red; its own and the shared ones are not', () => {
    const planted: SourceFile[] = [
      { file: 'src/app/(app)/stock-movements/page.tsx', source: "import { loadReceipts } from '@/lib/purchasing/load';" },
      { file: 'src/app/(app)/stock-movements/A.tsx', source: "import { loadItem } from '@/lib/items/load';" },
      { file: 'src/app/(app)/stock-movements/[id]/B.tsx', source: "import { ReceiveForm } from '@/components/purchasing/ReceiveForm';" },
      { file: 'src/app/(app)/stock-movements/C.tsx', source: "import type { Item } from '@/lib/api/items';" },
      { file: 'src/lib/stock/load.ts', source: "import { loadItem } from '@/lib/items/load';" },
      { file: 'src/lib/stock/D.ts', source: "import { loadWarehouses } from '../warehouses/load';" },
      { file: 'src/lib/api/stock.ts', source: "import type { Item } from './items';" },
      { file: 'src/app/(app)/stock-movements/Ok.tsx', source: "import { loadMovements } from '@/lib/stock/load';\nimport { ArchivableList } from '../ArchivableList';\nimport { renderSignedQuantity } from '@/lib/format/quantity';\nimport { DateTime } from '@/components/ui/DateTime';\nimport type { StockMovement } from '@/lib/api/stock';" },
      { file: 'src/lib/stock/Ok2.ts', source: "import type { StockMovement } from '../api/stock';\nimport { pageQuery } from '../bff/reads';" },
      // Stock ST-2 (plan §7.1-3): the stock-on-hand folder is in the domain.
      { file: 'src/app/(app)/stock/StockPicker.tsx', source: "import { loadLocations } from '@/lib/warehouses/load';" },
      { file: 'src/app/(app)/stock/LocationLinks.tsx', source: "import { KindField } from '@/components/warehouses/KindField';" },
      // Outside the family the rule does not apply.
      { file: 'src/app/(app)/items/Z.tsx', source: "import { loadReceipts } from '@/lib/purchasing/load';" },
    ];
    expect(stockFamilyViolations(planted).map((v) => v.file)).toEqual([
      'src/app/(app)/stock-movements/page.tsx',
      'src/app/(app)/stock-movements/A.tsx',
      'src/app/(app)/stock-movements/[id]/B.tsx',
      'src/app/(app)/stock-movements/C.tsx',
      'src/lib/stock/load.ts',
      'src/lib/stock/D.ts',
      'src/lib/api/stock.ts',
      'src/app/(app)/stock/StockPicker.tsx',
      'src/app/(app)/stock/LocationLinks.tsx',
    ]);
  });

  it('copy clause: the movement folder is in the stock group; another family’s copy (the tempting itemCell) is red, its own and the shared copy are not', () => {
    expect(COPY_GROUPS.stock).toEqual(['stock']);
    expect(GROUP_OF_FOLDER['stock-movements']).toBe('stock');
    // RED L-6 / Revision 12 R12-1: ST-2 registers the stock-on-hand folder; there is no components/stock.
    expect(GROUP_OF_FOLDER.stock).toBe('stock');
    expect(Object.hasOwn(GROUP_OF_FOLDER, 'components/stock')).toBe(false);
    const planted: SourceFile[] = [
      { file: 'src/app/(app)/stock-movements/P1.tsx', source: "import { ORDER_LINES } from '@/copy/purchasing';" },
      { file: 'src/app/(app)/stock-movements/[id]/P2.tsx', source: "import { ITEM_PAGE } from '@/copy/items';" },
      { file: 'src/app/(app)/stock-movements/Ok.tsx', source: "import { STOCK_MOVEMENTS_LIST } from '@/copy/stock';\nimport { unitSpoken } from '@/copy/units';\nimport { WENT_WRONG } from '@/copy/headings';" },
      // Stock ST-2 (plan §7.1-7; Revision 12 R12-5): the kind label comes from the shared copy/kinds (Revision 17 R17-7,
      // F-3b); copy/warehouses stays foreign to the stock folders, LocationLinks.tsx included.
      { file: 'src/app/(app)/stock/StockLevelsView.tsx', source: "import { kindLabel } from '@/copy/warehouses';" },
      { file: 'src/app/(app)/stock/LocationLinks.tsx', source: "import { locationKindLabel } from '@/copy/kinds';\nimport { STOCK_SCOPE } from '@/copy/stock';" },
    ];
    expect(copyViolations(planted).map((v) => v.file)).toEqual(['src/app/(app)/stock-movements/P1.tsx', 'src/app/(app)/stock-movements/[id]/P2.tsx', 'src/app/(app)/stock/StockLevelsView.tsx']);
  });

  it('route families: ST-1 adds no ROUTE_FAMILIES entry, so a movement page importing a receipt page’s file is red', () => {
    // Shipments F-1b (test 45′, R15-1 (d)) moved this pin: the two-entry value; the stock folders still get no entry, and the
    // two planted stock reds below stay red.
    expect(ROUTE_FAMILIES).toEqual([
      ['purchase-orders', 'goods-receipts'],
      ['sales-orders', 'fulfilments'],
    ]);
    const planted: SourceFile[] = [
      { file: 'src/app/(app)/stock-movements/E.tsx', source: "import { receiptColumns } from '../goods-receipts/receiptColumns';" },
      { file: 'src/app/(app)/stock-movements/[id]/F.tsx', source: "import styles from '../../purchase-orders/PurchaseOrders.module.css';" },
      { file: 'src/app/(app)/stock-movements/[id]/Ok.tsx', source: "import styles from '../StockMovements.module.css';\nimport { StockMovementsDenied } from '../StockMovementStates';\nimport { ArchivableList } from '../../ArchivableList';" },
    ];
    expect(routeFolderViolations(planted).map((v) => v.file)).toEqual(['src/app/(app)/stock-movements/E.tsx', 'src/app/(app)/stock-movements/[id]/F.tsx']);
  });
});

// R11-7 (stock-plan.md §6.1-5): no money on any stock surface — the A-5 transitive check over the movement route folder and
// lib/stock, with a real-file transitivity control and planted direct and one-hop controls.
const STOCK_SURFACES = (files: readonly SourceFile[]) => files.filter((f) => STOCK_ROUTE_DIRS.some((d) => under(f.file, d)) || under(f.file, STOCK_LIB_DIR));
const moneyOnStock = (files: readonly SourceFile[]) => STOCK_SURFACES(files).filter((f) => reachableFrom(files, f).has(MONEY)).map((f) => f.file);

describe('architecture — stock ST-1: no money reachable from any movement surface (R11-7)', () => {
  // Stock ST-2 (Revision 12 R12-7): the stock-on-hand folder joins (6 movement + 5 stock-on-hand + 5 lib files).
  // Stock ST-3a-1: + lib/stock/{results,wired}.ts (16 → 18). Stock ST-3a-2: + stock/CountDialog.tsx (→ 19).
  it('no stock surface reaches lib/format/money through any chain of imports (25 surfaces)', () => {
    const files = walk('src');
    expect(STOCK_SURFACES(files).length).toBe(25); // + StockItemStep.tsx. Stock ST-3b: + the two choices. ST-3c-1: + lib/stock/pendingMoves.ts. ST-3c-2: + MoveDialog.tsx, StockMoveHost.tsx
    expect(moneyOnStock(files)).toEqual([]);
    // Positive control: the closure is real and follows chains (page → list → core and the stock loaders).
    const page = files.find((f) => f.file === 'src/app/(app)/stock-movements/page.tsx')!;
    expect([...reachableFrom(files, page)]).toEqual(expect.arrayContaining(['src/app/(app)/stock-movements/StockMovementsList.tsx', 'src/lib/stock/source.ts', 'src/lib/stock/load.ts', 'src/app/(app)/ArchivableList.tsx', 'src/lib/format/quantity.ts']));
  });

  it('planted controls: a direct import and a lib hop go red; the family’s own logic does not', () => {
    const real = walk('src');
    const planted: SourceFile[] = [
      { file: 'src/app/(app)/stock-movements/[id]/Direct.tsx', source: "import { renderMoney } from '@/lib/format/money';" },
      { file: 'src/lib/stock/costText.ts', source: "import { renderMoney } from '@/lib/format/money';" },
      { file: 'src/app/(app)/stock-movements/Hop.tsx', source: "import { costText } from '@/lib/stock/costText';" },
      { file: 'src/app/(app)/stock-movements/Fine.tsx', source: "import { loadMovements } from '@/lib/stock/load';\nimport { ArchivableList } from '../ArchivableList';" },
      // Stock ST-2 (plan §7.1-5): a renderMoney import in the real stock-on-hand view is red.
      { file: 'src/app/(app)/stock/StockLevelsView.tsx', source: `${real.find((f) => f.file === 'src/app/(app)/stock/StockLevelsView.tsx')!.source}\nimport { renderMoney } from '@/lib/format/money';` },
    ];
    // The view's importers (the page, and the states file through StockLoadFailed) reach it transitively: red too.
    expect(moneyOnStock([...real, ...planted]).sort()).toEqual(['src/app/(app)/stock-movements/Hop.tsx', 'src/app/(app)/stock-movements/[id]/Direct.tsx', 'src/app/(app)/stock/StockLevelsView.tsx', 'src/app/(app)/stock/StockStates.tsx', 'src/app/(app)/stock/page.tsx', 'src/lib/stock/costText.ts']);
  });
});

// stock-plan.md §6.1-6: the tripwire twins reach the real ST-1 files (G-51's, the third, was retired on 2026-12-14). Each plant is the REAL file's text plus a
// comment naming a token (a comment fires them: their stated limit, loud and safe), so a green real tree is proof the
// folder is inside each walk, not that it was missed. The real-tree controls of each twin stay untouched.
describe('architecture — stock ST-1: the G-47 and FE-R2 twins reach the movement folder', () => {
  const LIST = 'app/(app)/stock-movements/StockMovementsList.tsx';
  const DETAIL = 'app/(app)/stock-movements/[id]/StockMovementPage.tsx';
  const plant = (file: string, comment: string) => {
    const sources = realSources();
    expect(Object.hasOwn(sources, file), `${file} is not in the walk`).toBe(true);
    return { ...sources, [file]: `${sources[file]}\n// ${comment}\n` };
  };

  it('the real tree keeps every twin false with the movement pages in it', () => {
    const pages = realPages();
    expect(pages).toEqual(expect.arrayContaining(['(app)/stock-movements/page.tsx', '(app)/stock-movements/[id]/page.tsx']));
    const clientOps = realClientOps() as unknown[];
    expect(clientOps).toEqual(expect.arrayContaining(['ListStockMovements', 'GetStockMovement']));
    // Stock ST-2: G-47's trigger is now true on the real tree (the stock-on-hand screen), but no line names a movement file.
    expect(stockRowTriggers(pages, realSources(), clientOps).filter((line) => line.includes('stock-movements'))).toEqual([]);
    // Sales S-1a moved this deliberately: FE-R2's trigger is now TRUE on the real tree (the pick screen, R14-7's pin), but
    // no trigger line names a movement file.
    expect(pickRouteTriggers(pages, realSources(), clientOps).filter((line) => line.includes('stock-movements'))).toEqual([]);
  });

  it('a comment naming the stock read in the real list file trips G-47', () => {
    // Stock ST-2: the real trigger already holds its six lines; the plant adds the list's.
    expect(stockRowTriggers(realPages(), plant(LIST, ['List', 'Stock', 'Levels'].join('')), realClientOps() as unknown[]).filter((line) => line.includes(LIST))).toEqual([expect.stringContaining(LIST)]);
  });

  it('a comment naming the pick read in the real movement page component trips FE-R2', () => {
    // Sales S-1a moved this deliberately: the trigger is already true, so the plant must add the movement file's own line.
    expect(pickRouteTriggers(realPages(), plant(DETAIL, ['Get', 'Pick', 'List'].join('')), realClientOps() as unknown[]).filter((line) => line.includes(DETAIL))).toEqual([`src/${DETAIL} names GetPickList outside src/generated/`]);
  });
});

describe('architecture — stock ST-1: the quantity and bulk scans read the stock dirs', () => {
  it('lib/stock and the movement route dir are in the quantity scan; a planted Number(quantity) in lib/stock is red', () => {
    expect(QUANTITY_SCAN_DIRS).toEqual(expect.arrayContaining(['src/lib/stock', 'src/app/(app)/stock-movements', 'src/app/(app)/stock']));
    const scanned = QUANTITY_SCAN_DIRS.flatMap((d) => walk(d)).map((f) => f.file);
    expect(scanned).toEqual(expect.arrayContaining(['src/lib/stock/load.ts', 'src/lib/stock/source.ts', 'src/app/(app)/stock-movements/StockMovementsList.tsx', 'src/app/(app)/stock-movements/[id]/StockMovementPage.tsx']));
    const planted: SourceFile[] = [{ file: 'src/lib/stock/load.ts', source: 'export const n = (m: { quantity: string }) => Number(m.quantity);' }];
    expect(quantityNumberViolations(planted).map((v) => v.detail)).toEqual(['Number(']);
  });

  it("lib/stock is bulk-scanned, holds no bulk key or cap, and a planted 'storage_location' or cap there is red", () => {
    const keys = bulkResources();
    const cap = bulkMaxIds();
    expect(keys).toEqual(expect.arrayContaining(['inventory_item', 'storage_location']));
    const real = walk('src/lib/stock');
    expect(real.map((f) => f.file)).toEqual(['src/lib/stock/levels.ts', 'src/lib/stock/load.ts', 'src/lib/stock/marker.ts', 'src/lib/stock/pendingMoves.ts', 'src/lib/stock/results.ts', 'src/lib/stock/source.ts', 'src/lib/stock/visibility.ts', 'src/lib/stock/wired.ts']);
    expect(bulkLiteralViolations(real, keys, cap)).toEqual([]);
    const planted: SourceFile[] = [{ file: 'src/lib/stock/source.ts', source: `export const r = 'storage_location';\nexport const c = ${cap};` }];
    expect(bulkLiteralViolations(planted, keys, cap).map((v) => v.detail)).toEqual(["literal 'storage_location'", `number ${cap}`]);
  });
});

// Commit RED L-4 (b4-architecture.md Revision 11 R11-4, stock-st1-red.md L-2): the source gates are server-computed
// booleans, so no client file of the stock route folder calls `viewerMay` or imports the contract reader
// `@/lib/bff/surface`. The server pages (no 'use client') read the gates and pass them down. TS/TSX specifiers only.
// Limit, stated: a module without the directive that a client file imports is outside the domain — today
// `StockMovementStates.tsx`, which reads `gateCode` for ST-4b's permission label, as every family's states file does.
const isClientFile = (sf: SourceFile) => /^\s*(?:\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*['"]use client['"]/.test(sf.source);
function stockClientGateViolations(files: readonly SourceFile[]): Violation[] {
  const out: Violation[] = [];
  for (const sf of files) {
    if (!under(sf.file, STOCK_ROUTE_DIR) || !isClientFile(sf)) continue;
    for (const spec of specifiersOf(sf)) if (targetOf(sf.file, spec) === 'src/lib/bff/surface') out.push({ file: sf.file, detail: `a client stock file imports the contract reader (R11-4): '${spec}'` });
    if (/\bviewerMay\b/.test(sf.source)) out.push({ file: sf.file, detail: 'a client stock file names viewerMay (R11-4)' });
  }
  return out;
}

describe('architecture — stock ST-1: R11-4, no client stock file computes a gate', () => {
  it('the real folder: its two client files import no contract reader; its server pages do (not an empty domain)', () => {
    const files = walk(STOCK_ROUTE_DIR);
    expect(files.filter(isClientFile).map((f) => f.file)).toEqual(['src/app/(app)/stock-movements/StockMovementsList.tsx', 'src/app/(app)/stock-movements/[id]/StockMovementPage.tsx']);
    const servers = files.filter((f) => !isClientFile(f) && /\bviewerMay\b/.test(f.source)).map((f) => f.file);
    expect(servers).toEqual(['src/app/(app)/stock-movements/[id]/page.tsx', 'src/app/(app)/stock-movements/page.tsx']);
    expect(stockClientGateViolations(files)).toEqual([]);
  });

  it('planted controls: the list importing viewerMay, or a client file naming it, is red; a server page is not', () => {
    const list = walk(STOCK_ROUTE_DIR).find((f) => f.file === 'src/app/(app)/stock-movements/StockMovementsList.tsx')!;
    const planted: SourceFile[] = [
      { file: list.file, source: list.source.replace("import Link from 'next/link';", "import Link from 'next/link';\nimport { viewerMay } from '@/lib/bff/surface';") },
      { file: 'src/app/(app)/stock-movements/[id]/C.tsx', source: "'use client';\nexport const g = (codes: string[]) => viewerMay('GetGoodsReceipt', codes);" },
      { file: 'src/app/(app)/stock-movements/S.tsx', source: "import { viewerMay } from '@/lib/bff/surface';\nexport const g = viewerMay;" },
    ];
    expect([...new Set(stockClientGateViolations(planted).map((v) => v.file))]).toEqual(['src/app/(app)/stock-movements/StockMovementsList.tsx', 'src/app/(app)/stock-movements/[id]/C.tsx']);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Stock ST-2 (stock-st2-plan.md §7.1-4; Revision 12 R12-4 (stock-st2-red.md H-1
// with R1-3)): no client file under app/(app)/stock/ computes a gate, by ANY chain of imports. For every client file C
// there: C's closure (reachableFrom) holds neither the gate helper nor any non-client file of the folder (the server
// page, the picker, the states file), and no file in {C} ∪ closure outside lib/bff/ and generated/ names one of the five
// gate words. lib/bff/ is excluded: the contract reader defines those names, and the browser transport needs
// `operation()` (lib/bff/paths.ts and lib/bff/apiCall.ts import ./surface). ST-1's folder keeps R11-4's direct rule above.
// ---------------------------------------------------------------------------------------------------------------------
const STOCK_GATE_WORDS = /\b(?:viewerMay|gateAllows|gateCode|stockRowsVisible|stockByItemVisible|missingMarkerCodes)\b/;
const STOCK_GATE_HELPER_FILE = 'src/lib/stock/visibility.ts';
function stockOnHandClientGateViolations(files: readonly SourceFile[]): Violation[] {
  const out: Violation[] = [];
  const byFile = new Map(files.map((f) => [f.file, f] as const));
  for (const sf of files) {
    if (!under(sf.file, STOCK_ON_HAND_DIR) || !isClientFile(sf)) continue;
    const reach = reachableFrom(files, sf);
    if (reach.has(STOCK_GATE_HELPER_FILE)) out.push({ file: sf.file, detail: 'a client /stock file reaches the gate helper lib/stock/visibility (R12-4)' });
    for (const f of [...reach].sort()) {
      const target = byFile.get(f);
      if (target !== undefined && under(f, STOCK_ON_HAND_DIR) && !isClientFile(target)) out.push({ file: sf.file, detail: `a client /stock file reaches a server file of its folder (R12-4): ${f}` });
    }
    for (const f of [sf.file, ...[...reach].sort()]) {
      if (under(f, 'src/lib/bff') || under(f, 'src/generated')) continue;
      if (STOCK_GATE_WORDS.test(byFile.get(f)?.source ?? '')) out.push({ file: sf.file, detail: `a client /stock file reaches a file naming a gate word (R12-4): ${f}` });
    }
  }
  return out;
}

describe('architecture — stock ST-2: R12-4, no client /stock file computes a gate, by any chain', () => {
  it('the real folder: its eight client files reach no gate, and the walk follows chains (the view reaches the contract reader through lib/bff)', () => {
    const files = walk('src');
    // Stock ST-3c-2: + MoveDialog.tsx and StockMoveHost.tsx (the gate is decided in page.tsx and passed as booleans).
    expect(walk(STOCK_ON_HAND_DIR).filter(isClientFile).map((f) => f.file)).toEqual(['src/app/(app)/stock/CountDialog.tsx', 'src/app/(app)/stock/CountItemChoices.tsx', 'src/app/(app)/stock/CountLocationChoices.tsx', 'src/app/(app)/stock/LocationLinks.tsx', 'src/app/(app)/stock/MoveDialog.tsx', 'src/app/(app)/stock/StockItemStep.tsx', 'src/app/(app)/stock/StockLevelsView.tsx', 'src/app/(app)/stock/StockMoveHost.tsx']);
    const view = files.find((f) => f.file === 'src/app/(app)/stock/StockLevelsView.tsx')!;
    expect([...reachableFrom(files, view)]).toEqual(expect.arrayContaining(['src/lib/bff/surface.ts', 'src/lib/stock/levels.ts', 'src/lib/stock/marker.ts', 'src/lib/stock/load.ts']));
    // The server files of the folder do name gate words (not an empty domain).
    expect(walk(STOCK_ON_HAND_DIR).filter((f) => !isClientFile(f) && STOCK_GATE_WORDS.test(f.source)).map((f) => f.file)).toEqual(['src/app/(app)/stock/StockStates.tsx', 'src/app/(app)/stock/page.tsx']);
    expect(stockOnHandClientGateViolations(files)).toEqual([]);
  });

  it('planted controls: the view importing the states file, a lib/stock hop to the gate helper, and a ui file naming gateCode( are red', () => {
    const real = walk('src');
    const viewOf = () => real.find((f) => f.file === 'src/app/(app)/stock/StockLevelsView.tsx')!;
    const withView = (extra: string, more: SourceFile[] = []) => [...real, ...more, { file: viewOf().file, source: `${viewOf().source}\n${extra}` }];
    expect(stockOnHandClientGateViolations(withView("import { StockDenied } from './StockStates';")).map((v) => v.detail)).toEqual(
      expect.arrayContaining(['a client /stock file reaches a server file of its folder (R12-4): src/app/(app)/stock/StockStates.tsx']),
    );
    expect(
      stockOnHandClientGateViolations(withView("import { hop } from '@/lib/stock/hop';", [{ file: 'src/lib/stock/hop.ts', source: "export { stockRowsVisible as hop } from './visibility';" }])).map((v) => v.detail),
    ).toEqual(expect.arrayContaining(['a client /stock file reaches the gate helper lib/stock/visibility (R12-4)']));
    expect(
      stockOnHandClientGateViolations(withView("import { X } from '@/components/ui/X';", [{ file: 'src/components/ui/X.tsx', source: "import { gateCode } from '@/lib/bff/surface';\nexport const X = () => gateCode('GetItem');" }])).map((v) => v.detail),
    ).toEqual(['a client /stock file reaches a file naming a gate word (R12-4): src/components/ui/X.tsx']);
  });
});

// Stock ST-2 (b4-architecture.md Revision 12 R12-6): no cross-viewer cache on any stock surface. For every file F under
// src/lib/stock or src/app/(app)/stock, no file in {F} ∪ reachableFrom(F) outside src/generated/ matches any alternative
// below. Network access is held separately by G-1 (only the two fetch homes reference fetch; both send no-store); the
// closure reaches both homes, so a cache option added to either is caught here. React's per-request cache() is allowed.
// The scan reads comments too, so stock docblocks cite these rules by number.
const STOCK_CACHE_TERMS: readonly (readonly [string, RegExp])[] = [
  ['unstable_cache', /\bunstable_cache\b/],
  ["'use cache'", /['"]use cache(?::[^'"]*)?['"]/],
  ['cacheLife / cacheTag', /\b(?:cacheLife|cacheTag)\b/],
  ['an import of next/cache', /['"]next\/cache['"]/],
  ['revalidate', /\brevalidate\b/],
  ['fetchCache (any form; the word appears on no stock surface)', /\bfetchCache\b/],
  ["a dynamic other than 'force-dynamic'", /\bdynamic\s*=\s*['"](?!force-dynamic['"])/],
  ["'force-cache'", /['"]force-cache['"]/],
  ['a next: fetch option', /\bnext\s*:\s*\{/],
];
const isStockSurface = (f: string) => under(f, STOCK_LIB_DIR) || under(f, STOCK_ON_HAND_DIR);
/** Each breach once, as "<surface> reaches <file>: <term>", in byte order. */
function stockClosureTermViolations(files: readonly SourceFile[], terms: readonly (readonly [string, RegExp])[]): string[] {
  const byFile = new Map(files.map((f) => [f.file, f] as const));
  const out = new Set<string>();
  for (const sf of files.filter((f) => isStockSurface(f.file))) {
    for (const f of [sf.file, ...reachableFrom(files, sf)]) {
      if (under(f, 'src/generated')) continue;
      const text = byFile.get(f)?.source ?? '';
      for (const [name, pattern] of terms) if (pattern.test(text)) out.add(`${sf.file} reaches ${f}: ${name}`);
    }
  }
  return [...out].sort();
}

describe('architecture — stock ST-2: R12-6, no cross-viewer cache on any stock surface, by any chain', () => {
  it('the real stock surfaces reach no cache term; the closure reaches both fetch homes; the page is force-dynamic', () => {
    const files = walk('src');
    expect(files.filter((f) => isStockSurface(f.file)).length).toBe(EXPECTED_COUNTS['src/lib/stock']! + 11); // + StockItemStep.tsx; Stock ST-3a-2: + CountDialog.tsx; ST-3b: + CountItemChoices.tsx, CountLocationChoices.tsx; ST-3c-2: + MoveDialog.tsx, StockMoveHost.tsx
    const page = files.find((f) => f.file === 'src/app/(app)/stock/page.tsx')!;
    expect([...reachableFrom(files, page)]).toEqual(expect.arrayContaining(['src/lib/bff/server/apiClient.ts', 'src/lib/stock/levels.ts']));
    const view = files.find((f) => f.file === 'src/app/(app)/stock/StockLevelsView.tsx')!;
    expect([...reachableFrom(files, view)]).toEqual(expect.arrayContaining(['src/lib/bff/transport.ts']));
    expect(page.source).toMatch(/^export const dynamic = 'force-dynamic';$/m);
    expect(stockClosureTermViolations(files, STOCK_CACHE_TERMS)).toEqual([]);
  });

  it('planted controls: each alternative is red directly, and unstable_cache is red one hop away', () => {
    const real = walk('src');
    const levels = real.find((f) => f.file === 'src/lib/stock/levels.ts')!;
    const plants = [
      "import { unstable_cache } from 'next/cache';\nexport const l = unstable_cache(x);",
      "'use cache';",
      "'use cache: private';",
      'cacheLife("hours");',
      'cacheTag("stock");',
      "import { x } from 'next/cache';",
      'export const revalidate = 60;',
      "export const fetchCache = 'default-cache';",
      "export let fetchCache = 'default-cache';",
      'const fetchCache = 1;\nexport { fetchCache };',
      "export const dynamic = 'force-static';",
      "fetch(u, { cache: 'force-cache' });",
      'fetch(u, { next: { tags: [] } });',
    ];
    for (const plant of plants) {
      const planted = [...real, { file: levels.file, source: `${levels.source}\n${plant}` }];
      expect(stockClosureTermViolations(planted, STOCK_CACHE_TERMS).length, plant).toBeGreaterThan(0);
    }
    const hop = [...real, { file: 'src/lib/format/memo.ts', source: "export const memo = unstable_cache;" }, { file: levels.file, source: `${levels.source}\nimport { memo } from '../format/memo';` }];
    expect(stockClosureTermViolations(hop, STOCK_CACHE_TERMS)).toEqual(expect.arrayContaining(['src/lib/stock/levels.ts reaches src/lib/format/memo.ts: unstable_cache']));
    // 'force-dynamic' itself is the house form and is allowed.
    expect(stockClosureTermViolations([...real, { file: levels.file, source: `${levels.source}\nexport const dynamic = 'force-dynamic';` }], STOCK_CACHE_TERMS)).toEqual([]);
  });
});

// Stock ST-2 (b4-architecture.md Revision 12 R12-8): the web app offers no export of stock rows. For every stock surface,
// no file in its closure outside src/generated/ names an export operation id (derived from the server surface), uses
// createObjectURL or a Blob; and, by AST, carries a JSX `download` attribute, assigns `.download`, or calls
// setAttribute('download', …). The bare word "download" is not banned (lib/bff/transport.ts's docblock uses it).
const EXPORT_OPERATIONS = [...new Set([...readFileSync(path.join(ROOT, 'src/generated/api-surface.server.ts'), 'utf8').matchAll(/\b(\w*Export\w*):\s*\{/g)].map((m) => m[1]!))].sort();
const STOCK_EXPORT_TEXT_TERMS: readonly (readonly [string, RegExp])[] = [
  ...EXPORT_OPERATIONS.map((op) => [op, new RegExp(`\\b${op}\\b`)] as const),
  ['createObjectURL', /\bcreateObjectURL\b/],
  ['Blob', /\bBlob\b/],
];
// The AST download terms, computed once per file object (the PARSED rule, as SPECIFIERS); frozen for the same reason.
const DOWNLOAD_TERMS = new WeakMap<SourceFile, readonly string[]>();
/** The AST download terms, on one file. */
function downloadTerms(sf: SourceFile): readonly string[] {
  const cached = DOWNLOAD_TERMS.get(sf);
  if (cached !== undefined) return cached;
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && node.name.text === 'download') found.push('a download attribute');
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(node.left) && node.left.name.text === 'download') found.push('an assignment to .download');
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'setAttribute' && node.arguments[0] !== undefined && ts.isStringLiteralLike(node.arguments[0]) && node.arguments[0].text === 'download') found.push("setAttribute('download')");
    ts.forEachChild(node, visit);
  };
  visit(parse(sf));
  const frozen = Object.freeze(found);
  DOWNLOAD_TERMS.set(sf, frozen);
  return frozen;
}
function stockExportViolations(files: readonly SourceFile[]): string[] {
  const byFile = new Map(files.map((f) => [f.file, f] as const));
  const out = new Set(stockClosureTermViolations(files, STOCK_EXPORT_TEXT_TERMS));
  for (const sf of files.filter((f) => isStockSurface(f.file))) {
    for (const f of [sf.file, ...reachableFrom(files, sf)]) {
      const target = byFile.get(f);
      if (target === undefined || under(f, 'src/generated')) continue;
      for (const term of downloadTerms(target)) out.add(`${sf.file} reaches ${f}: ${term}`);
    }
  }
  return [...out].sort();
}

describe('architecture — stock ST-2: R12-8, no export of stock rows, by any chain', () => {
  it('the export ids are derived from the server surface; the real stock surfaces reach none of the terms', () => {
    expect(EXPORT_OPERATIONS).toContain('CreateExport');
    expect(stockExportViolations(walk('src'))).toEqual([]);
  });

  it('planted controls: each term is red directly, and one hop away', () => {
    const real = walk('src');
    const view = real.find((f) => f.file === 'src/app/(app)/stock/StockLevelsView.tsx')!;
    const plants = [
      "export const e = () => <a href=\"/x\" download>Rows</a>;",
      "export const f = () => new window.Blob([]);",
      "export const g = (el: HTMLElement) => el.setAttribute('download', 'x');",
      "export const h = (a: HTMLAnchorElement) => { a.download = 'rows.csv'; };",
      'export const i = URL.createObjectURL;',
      "export const j = 'CreateExport';",
    ];
    for (const plant of plants) {
      expect(stockExportViolations([...real, { file: view.file, source: `${view.source}\n${plant}` }]).length, plant).toBeGreaterThan(0);
    }
    const hop = [...real, { file: 'src/lib/format/save.ts', source: 'export const save = (b: Blob) => b;' }, { file: view.file, source: `${view.source}\nimport { save } from '@/lib/format/save';` }];
    expect(stockExportViolations(hop)).toEqual(expect.arrayContaining(['src/app/(app)/stock/StockLevelsView.tsx reaches src/lib/format/save.ts: Blob']));
    // The bare word, in a comment, is not a term.
    expect(stockExportViolations([...real, { file: view.file, source: `${view.source}\n// the download of the page` }])).toEqual([]);
  });
});

// Stock ST-2 (b4-architecture.md Revision 12 R12-2): who may import lib/stock. A file outside the stock family imports no
// lib/stock file, except a server page file (a page.ts(x) under src/app that is not a client file) importing the gate
// helper; inside the family, only server page files import the gate helper; and no file re-exports from it. Every form
// specifiersOf sees counts; targets are compared with their extension stripped. The cross-family edges are pinned exactly.
const STOCK_VISIBILITY_TARGET = 'src/lib/stock/visibility';
const stripStockExt = (t: string) => t.replace(/\.(ts|tsx|css)$/, '');
const isServerPageFile = (sf: SourceFile) => under(sf.file, 'src/app') && /\/page\.tsx?$/.test(sf.file) && !isClientFile(sf);
function stockLibImporterViolations(files: readonly SourceFile[]): { violations: Violation[]; edges: string[] } {
  const violations: Violation[] = [];
  const edges = new Set<string>();
  for (const sf of files) {
    for (const spec of specifiersOf(sf)) {
      const t = stripStockExt(targetOf(sf.file, spec));
      if (!under(t, STOCK_LIB_DIR)) continue;
      if (!isStockFile(sf.file)) edges.add(`${sf.file} -> ${t}`);
      if (t === STOCK_VISIBILITY_TARGET) {
        if (!isServerPageFile(sf)) violations.push({ file: sf.file, detail: `imports the gate helper and is not a server page file (R12-2): '${spec}'` });
      } else if (!isStockFile(sf.file)) violations.push({ file: sf.file, detail: `imports a lib/stock file from outside the stock family (R12-2): '${spec}'` });
    }
    const visit = (node: ts.Node) => {
      if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier) && stripStockExt(targetOf(sf.file, node.moduleSpecifier.text)) === STOCK_VISIBILITY_TARGET) {
        violations.push({ file: sf.file, detail: `re-exports from the gate helper (R12-2): '${node.moduleSpecifier.text}'` });
      }
      ts.forEachChild(node, visit);
    };
    visit(parse(sf));
  }
  return { violations, edges: [...edges].sort() };
}

/** Every file that imports the gate helper, by any form specifiersOf sees, extensions stripped, byte order. */
const visibilityImporters = (files: readonly SourceFile[]) => files.filter((f) => specifiersOf(f).some((s) => stripStockExt(targetOf(f.file, s)) === STOCK_VISIBILITY_TARGET)).map((f) => f.file).sort();
const VISIBILITY_IMPORTERS_MESSAGE = 'Only the stock page and the item page (its link gate) import the gate helper (Revision 12 R12-2).';

describe('architecture — stock ST-2: R12-2, the one edge into lib/stock from another family', () => {
  it('the real tree: no violation, and the cross-family edges are exactly the item page’s link gate', () => {
    const r = stockLibImporterViolations(walk('src'));
    expect(r.violations).toEqual([]);
    expect(r.edges, 'A second edge into lib/stock from another family is a deliberate edit, with an architecture line (Revision 12 R12-2).').toEqual(['src/app/(app)/items/[id]/page.tsx -> src/lib/stock/visibility']);
    // Pre-commit RED M-1: the importer set is exact inside the family too (R12-2 lists the two importers exhaustively).
    expect(visibilityImporters(walk('src')), VISIBILITY_IMPORTERS_MESSAGE).toEqual(['src/app/(app)/items/[id]/page.tsx', 'src/app/(app)/stock/page.tsx']);
  });

  it('planted controls: each clause is red; a second server-page import passes the function and turns the pin red; the movement page’s load import is green', () => {
    const real = walk('src');
    const src = (file: string) => real.find((f) => f.file === file)!.source;
    const ITEM_PAGE_FILE = 'src/app/(app)/items/[id]/ItemPage.tsx';
    const ITEM_ROUTE = 'src/app/(app)/items/[id]/page.tsx';
    const red: SourceFile[] = [
      { file: ITEM_PAGE_FILE, source: `${src(ITEM_PAGE_FILE)}\nimport { stockRowsVisible } from '@/lib/stock/visibility';` },
      { file: 'src/app/(app)/stock/StockStates.tsx', source: `${src('src/app/(app)/stock/StockStates.tsx')}\nimport { stockRowsVisible } from '../../../lib/stock/visibility';` },
      { file: ITEM_ROUTE, source: `${src(ITEM_ROUTE)}\nimport { stockRowMarker } from '@/lib/stock/marker';` },
      { file: 'src/components/items/X.tsx', source: "import { loadMarkerLocations } from '@/lib/stock/load';" },
      { file: 'src/app/(app)/items/[id]/Ext.tsx', source: "'use client';\nimport { stockRowsVisible } from '@/lib/stock/visibility.ts';" },
      { file: 'src/app/(app)/purchase-orders/page.tsx', source: `${src('src/app/(app)/purchase-orders/page.tsx')}\nexport { stockRowsVisible } from '@/lib/stock/visibility';` },
    ];
    for (const plant of red) {
      const files = [...real.filter((f) => f.file !== plant.file), plant];
      expect(stockLibImporterViolations(files).violations.map((v) => v.file), plant.file).toEqual([plant.file]);
    }
    const second = { file: 'src/app/(app)/purchase-orders/[id]/page.tsx', source: `${src('src/app/(app)/purchase-orders/[id]/page.tsx')}\nimport { stockRowsVisible } from '@/lib/stock/visibility';` };
    const withSecond = stockLibImporterViolations([...real.filter((f) => f.file !== second.file), second]);
    expect(withSecond.violations).toEqual([]);
    expect(withSecond.edges).not.toEqual(['src/app/(app)/items/[id]/page.tsx -> src/lib/stock/visibility']);
    // Pre-commit RED M-1: a server page inside the family importing the gate helper passes the function, and turns the importer pin red.
    const inFamily = { file: 'src/app/(app)/stock-movements/page.tsx', source: `${src('src/app/(app)/stock-movements/page.tsx')}\nimport { stockRowsVisible } from '@/lib/stock/visibility';` };
    const withInFamily = [...real.filter((f) => f.file !== inFamily.file), inFamily];
    expect(stockLibImporterViolations(withInFamily).violations).toEqual([]);
    expect(visibilityImporters(withInFamily)).toEqual(['src/app/(app)/items/[id]/page.tsx', 'src/app/(app)/stock-movements/page.tsx', 'src/app/(app)/stock/page.tsx']);
    const movement = { file: 'src/app/(app)/stock-movements/page.tsx', source: `${src('src/app/(app)/stock-movements/page.tsx')}\nimport { loadMarkerLocations } from '@/lib/stock/load';` };
    expect(stockLibImporterViolations([...real.filter((f) => f.file !== movement.file), movement]).violations).toEqual([]);
  });
});

// Credit family F-3b (b4-architecture.md Revision 17 R17-7, executing Revision 12 R12-5 (c)): the location kind labels are
// family-free shared copy. `copy/kinds.ts` imports nothing and exports exactly the label map and the label function; no
// other copy file writes a kind label as a literal, except STOCK_LOCATION_MARKER.quarantine in copy/stock.ts, which R12-5
// (d)'s test holds equal to LOCATION_KIND_LABELS.quarantine.label (AC-11). The R12-5 (b) binding check and its ≤ 2 pin went
// with the last kind-label exception: no COPY_EXCEPTIONS entry may name copy/kinds or copy/warehouses again.
const KINDS_COPY = 'src/copy/kinds.ts';
const KIND_WORDS = ['Bin', 'Shelf', 'Zone', 'Staging', 'Quarantine'];
const KIND_WORD_LITERAL = new RegExp(`(['"\`])(${KIND_WORDS.join('|')})\\1`, 'g');
function kindsCopyDefects(files: readonly SourceFile[]): string[] {
  const out: string[] = [];
  const kinds = files.find((f) => f.file === KINDS_COPY);
  if (kinds === undefined) return [`${KINDS_COPY} is missing`];
  if (specifiersOf(kinds).length > 0) out.push(`${KINDS_COPY} imports something`);
  const exported = parse(kinds).statements.flatMap((st) => (ts.isVariableStatement(st) && st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ? st.declarationList.declarations.map((d) => d.name.getText(parse(kinds))) : ts.isExportDeclaration(st) || ts.isFunctionDeclaration(st) || ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st) ? ['<other export>'] : []));
  if (JSON.stringify(exported) !== JSON.stringify(['LOCATION_KIND_LABELS', 'locationKindLabel'])) out.push(`${KINDS_COPY} exports ${exported.join(', ')}`);
  for (const f of files.filter((x) => under(x.file, COPY_DIR) && x.file !== KINDS_COPY)) {
    const hits = [...f.source.matchAll(KIND_WORD_LITERAL)].map((m) => m[2]!);
    const allowed = f.file === 'src/copy/stock.ts' ? ['Quarantine'] : [];
    const extra = hits.filter((w) => !allowed.includes(w) || hits.filter((h) => h === w).length > 1);
    if (extra.length > 0) out.push(`${f.file} writes a kind label again: ${[...new Set(extra)].join(', ')}`);
  }
  return out;
}

describe('architecture — R17-7: the location kind labels are shared copy (copy/kinds.ts)', () => {
  it('the real tree: copy/kinds imports nothing, exports only the labels and the label function; no kind word is written twice', () => {
    expect(kindsCopyDefects(walk('src'))).toEqual([]);
    expect(SHARED_COPY).toContain('kinds');
    expect(COPY_EXCEPTIONS.filter((e) => /-> src\/copy\/(kinds|warehouses)$/.test(e))).toEqual([]);
  });

  it('planted controls: an import, an extra export, a kind word in another copy file and a second marker word are each red', () => {
    const real = walk('src');
    const swap = (file: string, source: string) => [...real.filter((f) => f.file !== file), { file, source }];
    const kinds = real.find((f) => f.file === KINDS_COPY)!.source;
    expect(kindsCopyDefects(swap(KINDS_COPY, `import { X } from '@/copy/units';\n${kinds}`))).toEqual([`${KINDS_COPY} imports something`]);
    expect(kindsCopyDefects(swap(KINDS_COPY, `${kinds}\nexport const KIND_HINT = 'x';`))[0]).toMatch(/exports LOCATION_KIND_LABELS, locationKindLabel, KIND_HINT/);
    expect(kindsCopyDefects(swap('src/copy/sales.ts', `${real.find((f) => f.file === 'src/copy/sales.ts')!.source}\nexport const K = 'Quarantine';`))).toEqual(['src/copy/sales.ts writes a kind label again: Quarantine']);
    expect(kindsCopyDefects(swap('src/copy/stock.ts', `${real.find((f) => f.file === 'src/copy/stock.ts')!.source}\nexport const K = 'Quarantine';`))).toEqual(['src/copy/stock.ts writes a kind label again: Quarantine']);
    expect(kindsCopyDefects(real.filter((f) => f.file !== KINDS_COPY))).toEqual([`${KINDS_COPY} is missing`]);
  });
});

// Stock ST-2 (plan §7.1-9; stock ST-1's §6.1-6 shape): the stock-on-hand folder is in the walk the FE-R2 twin reads. Its
// G-51 half (a comment naming the count's operation in the REAL view tripped G-51) left with that twin on 2026-12-14.
describe('architecture — stock ST-2: the FE-R2 twin reaches the stock-on-hand folder', () => {
  it('the real /stock view is in the walk, and no FE-R2 trigger line names the stock-on-hand folder', () => {
    const VIEW_FILE = 'app/(app)/stock/StockLevelsView.tsx';
    const sources = realSources();
    expect(Object.hasOwn(sources, VIEW_FILE), `${VIEW_FILE} is not in the walk`).toBe(true);
    // Sales S-1a moved this deliberately: FE-R2 is true on the real tree; no trigger line names the stock-on-hand folder.
    expect(pickRouteTriggers(realPages(), sources, realClientOps() as unknown[]).filter((line) => line.includes('app/(app)/stock/'))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The shared-name dialog is imported only by the customer
// and supplier components and routes, and the switch's literal `allow_shared_name` lives in `src/lib/api/sharedName.ts` only
// (a hand-written `?allow_shared_name=true` is the likeliest way a first send would carry it). `components/records`
// importing no family folder is checked above.
// ---------------------------------------------------------------------------------------------------------------------

const SHARED_NAME_DIALOG = 'src/components/records/SharedNameDialog';
const SHARED_NAME_IMPORTERS_ALLOWED = ['src/components/customers', 'src/app/(app)/customers', 'src/components/suppliers', 'src/app/(app)/suppliers'] as const;
const SWITCH_LITERAL_HOME = 'src/lib/api/sharedName.ts';

function sharedNameViolations(files: readonly SourceFile[]): { violations: Violation[]; importers: string[]; literalFiles: string[] } {
  const violations: Violation[] = [];
  const importers: string[] = [];
  const literalFiles: string[] = [];
  for (const sf of files) {
    const imports = specifiersOf(sf).some((spec) => withoutExtension(targetOf(sf.file, spec)) === SHARED_NAME_DIALOG);
    if (imports) {
      importers.push(sf.file);
      if (!SHARED_NAME_IMPORTERS_ALLOWED.some((d) => under(sf.file, d))) violations.push({ file: sf.file, detail: 'imports SharedNameDialog outside the customer and supplier folders' });
    }
    if (sf.source.includes('allow_shared_name')) {
      literalFiles.push(sf.file);
      if (sf.file !== SWITCH_LITERAL_HOME) violations.push({ file: sf.file, detail: `names allow_shared_name outside ${SWITCH_LITERAL_HOME}` });
    }
  }
  return { violations, importers, literalFiles };
}

describe('architecture — the shared-name dialog and the switch literal stay home', () => {
  it('the real tree has no breach, and the check sees the real importers and the real home (not vacuous)', () => {
    const got = sharedNameViolations(walk('src'));
    expect(got.violations).toEqual([]);
    expect(got.importers).toEqual(expect.arrayContaining(['src/components/customers/CustomerForm.tsx', 'src/app/(app)/customers/[id]/CustomerPage.tsx', 'src/components/suppliers/SupplierForm.tsx', 'src/components/suppliers/SupplierCreateForm.tsx', 'src/app/(app)/suppliers/[id]/SupplierPage.tsx']));
    expect(got.literalFiles).toEqual([SWITCH_LITERAL_HOME]);
  });

  it('planted: an import from records/ or another family, and a hand-written query string, are each red', () => {
    const planted: SourceFile[] = [
      { file: 'src/components/records/RestoreActions.tsx', source: "import { SharedNameDialog } from './SharedNameDialog';" },
      { file: 'src/app/(app)/items/[id]/ItemPage.tsx', source: "import { SharedNameDialog } from '../../../../components/records/SharedNameDialog';" },
      { file: 'src/lib/customers/wired.ts', source: "const q = '?allow_shared_name=true';" },
      // Green controls: the allowed homes.
      { file: 'src/components/customers/CustomerForm.tsx', source: "import { SharedNameDialog } from '@/components/records/SharedNameDialog';" },
      { file: 'src/app/(app)/suppliers/[id]/SupplierPage.tsx', source: "import { SharedNameDialog } from '../../../../components/records/SharedNameDialog';" },
      { file: 'src/lib/api/sharedName.ts', source: "export const ALLOW_SHARED_NAME = { name: 'allow_shared_name', value: 'true' } as const;" },
    ];
    expect(sharedNameViolations(planted).violations.map((v) => v.file)).toEqual(['src/components/records/RestoreActions.tsx', 'src/app/(app)/items/[id]/ItemPage.tsx', 'src/lib/customers/wired.ts']);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// FE-R2 pick pin (b4-architecture.md Revision 14 R14-7, as amended by its final RED M-3, M-4, M-5, L-1; sales-plan.md
// Revision 1c §1c-5 item 9, T20). From sales S-1a the twin's "trigger is still false" control is replaced by an exact pin of
// the trigger lines. `pickRouteDefects` and its four consequents above are unchanged and still run. The pin's lines are
// re-derived from the real tree at each commit, never copied from a plan; each commit that adds or removes a line moves the
// pin deliberately and re-states R1 in its message. The preamble follows the tree, not the commit: sentences 2 and 3 are
// each present if and only if nothing names CreateFulfilment (a `src/` file outside src/generated/, whole word, comments
// included, or a client-ops entry). The implication (M-4): once a page other than the fulfil page is served at
// /sales-orders or below, the Ship form, its browser wiring and its held-key call reached from the fulfil folder must all
// exist. Limit, stated: it proves the held-key call exists, is wired for the browser and is reached from the fulfil page,
// not that the form's button invokes it (S-2's RED re-checks this). Parity: PICK_ROUTE_MESSAGE equals the backend's
// `$message`, byte for byte (R-5, `g47-ruling.md:55`, as amended at `0fa6bc6` for G-47, is extended to FE-R2 here).
// ---------------------------------------------------------------------------------------------------------------------

/** The S-1a commit's subject, as its message records it (the preamble's first sentence names it). */
const S1A_SUBJECT = 'Show the orders waiting to be picked, and a read-only pick list for each';
/**
 * The preamble (R14-7), in its own constant (final RED M-4: never assembled into the message's anchor). Four sentences at
 * S-1a. S-1b removed sentences 2 and 3 (Ship exists, and S-1b's message records the B1N-12 hand check); the merge removed 4
 * and reworded sentence 1 so that it holds on any tree (it says what S-1a and S-1b did, not what the tree holds now).
 */
const PICK_PIN_PREAMBLE =
  `From S-1a (the commit "${S1A_SUBJECT}", R1 hand-checked) the pick screen is built; S-1b added Ship, where B1N-12 was hand-checked.`;
/**
 * The rule's own copy of the preamble's sentences (M-3 checks sentences 2 and 3 against these, each on its own), held apart
 * from PICK_PIN_PREAMBLE so that editing the preamble alone cannot move what the rule requires.
 */
const PICK_PIN_SENTENCES = [
  `From S-1a (the commit "${S1A_SUBJECT}", R1 hand-checked) the pick screen is built; S-1b added Ship, where B1N-12 was hand-checked.`,
  'B1N-12 is not checked on this tree: no Ship exists.',
  'The commit whose pin move adds `src/components/sales/FulfilForm.tsx` back must check B1N-12 by hand and say so.',
] as const;
/** The pin's assertion message. */
const pickPinMessage = (): string => `${PICK_PIN_PREAMBLE}\n\n${PICK_ROUTE_MESSAGE}`;

/** The two tokens of the trigger lines, in this order. */
const PICK_TRIGGER_TOKENS = ['CreateFulfilment', 'GetPickList'] as const;

/** One line per reason FE-R2's trigger holds, in order: pages (byte order), sources (byte order, token order), client ops. */
function pickRouteTriggers(pages: readonly string[], sources: Readonly<Record<string, string>>, clientOps: readonly unknown[]): string[] {
  const lines: string[] = [];
  const salesPages = pages.filter((page) => {
    const url = pageUrl(page);
    return url !== null && (url === '/sales-orders' || url.startsWith('/sales-orders/'));
  });
  for (const page of [...salesPages].sort(byteOrder)) lines.push(`the frontend serves a page at ${pageUrl(page)} (src/app/${page})`);
  for (const [file, text] of Object.entries(sources).sort(([a], [b]) => byteOrder(a, b))) {
    if (file.startsWith('generated/')) continue;
    for (const token of PICK_TRIGGER_TOKENS) if (new RegExp(`\\b${token}\\b`).test(text)) lines.push(`src/${file} names ${token} outside src/generated/`);
  }
  for (const token of PICK_TRIGGER_TOKENS) if (clientOps.includes(token)) lines.push(`${CLIENT_OPS_FILE} wires ${token} for the browser`);
  return lines;
}

/** True when a `src/` file outside src/generated/ (whole word, comments included) or a client-ops entry names CreateFulfilment. */
function shipIsNamed(sources: Readonly<Record<string, string>>, clientOps: readonly unknown[]): boolean {
  return clientOps.includes('CreateFulfilment') || Object.entries(sources).some(([file, text]) => !file.startsWith('generated/') && /\bCreateFulfilment\b/.test(text));
}

/** M-3: sentences 2 and 3, each on its own, are present iff nothing names CreateFulfilment. */
function preambleDefects(preamble: string, sources: Readonly<Record<string, string>>, clientOps: readonly unknown[]): string[] {
  const named = shipIsNamed(sources, clientOps);
  const out: string[] = [];
  for (const n of [2, 3] as const) {
    const present = preamble.includes(PICK_PIN_SENTENCES[n - 1]!);
    if (present && named) out.push(`sentence ${n} is present while something names CreateFulfilment`);
    if (!present && !named) out.push(`sentence ${n} is absent while nothing names CreateFulfilment`);
  }
  return out;
}

const SALES_WIRED = 'src/lib/sales/wired.ts';
const FULFIL_DIR = 'src/app/(app)/sales-orders/[id]/fulfil';
/** The sales-orders route folder (the fulfil folder is inside it): the implication's controls drop it whole (H-1 item 2). */
const SALES_ORDERS_ROUTE_DIR = 'src/app/(app)/sales-orders';

/** The trigger lines of a tree (`files`: src files, paths from the repo's `frontend/`). */
function pickTriggerLinesOf(files: readonly SourceFile[], clientOps: readonly unknown[]): string[] {
  const pages = files.filter((f) => under(f.file, 'src/app')).map((f) => f.file.slice('src/app/'.length));
  const sources = Object.fromEntries(files.map((f) => [f.file.slice('src/'.length), f.source]));
  return pickRouteTriggers(pages, sources, clientOps);
}

/** M-4's premise over trigger lines: a page at /sales-orders or below whose URL is not the fulfil page (PICK_ROUTE_URL). */
function pickImplicationPremise(lines: readonly string[]): boolean {
  return lines.some((line) => {
    const m = /^the frontend serves a page at (\S+) /.exec(line);
    return m !== null && !PICK_ROUTE_URL.test(m[1]!);
  });
}

/**
 * M-4's implication over a tree (`files`: src files, paths from the repo's `frontend/`). Its premise: the trigger lines
 * include a page at /sales-orders or below other than one matching PICK_ROUTE_URL. Its clauses: (a) FulfilForm.tsx exists
 * and names CreateFulfilment; (b) client-ops wires it; (c) the held-key check inspects `wired.ts:CreateFulfilment` with no
 * violation for it, and some file under the fulfil folder reaches `wired.ts`. Returns the failed clauses (empty: holds).
 */
function pickImplicationDefects(files: readonly SourceFile[], clientOps: readonly unknown[]): string[] {
  const lines = pickTriggerLinesOf(files, clientOps);
  if (!pickImplicationPremise(lines)) return [];
  const out: string[] = [];
  const form = files.find((f) => f.file === 'src/components/sales/FulfilForm.tsx');
  if (form === undefined || !/\bCreateFulfilment\b/.test(form.source)) out.push('(a) src/components/sales/FulfilForm.tsx is absent or does not name CreateFulfilment');
  if (!lines.includes(`${CLIENT_OPS_FILE} wires CreateFulfilment for the browser`)) out.push('(b) the client-ops list does not wire CreateFulfilment');
  const held = heldKeyViolations(files);
  const inspected = held.inspected.includes(`${SALES_WIRED}:CreateFulfilment`) && !held.violations.some((v) => v.file === SALES_WIRED && v.detail.includes('CreateFulfilment'));
  if (!inspected) out.push(`(c) ${SALES_WIRED} has no held-key CreateFulfilment call`);
  const reached = files.some((f) => under(f.file, FULFIL_DIR) && reachableFrom(files, f).has(SALES_WIRED));
  if (!reached) out.push(`(c) no file under ${FULFIL_DIR}/ reaches ${SALES_WIRED}`);
  return out;
}

/**
 * The pin (R14-7): the trigger lines, re-derived from the real tree at build. Moved at S-1b (PICK_PIN_S1B) and at S-2
 * (PICK_PIN_S2) by exactly their lines. Moved at S-3 by exactly its one line (sales-plan.md §1.3 R15; R1 re-stated: every
 * location still shows on hand, never a figure free to promise, and the create page shows no bin and no quantity at all):
 * the page S-3 serves at /sales-orders/new. No S-3 file names the shipping write or the pick read.
 */
const PICK_PIN: readonly string[] = [
  'the frontend serves a page at /sales-orders/[id]/fulfil (src/app/(app)/sales-orders/[id]/fulfil/page.tsx)',
  // S-2
  'the frontend serves a page at /sales-orders/[id] (src/app/(app)/sales-orders/[id]/page.tsx)',
  // S-3
  'the frontend serves a page at /sales-orders/new (src/app/(app)/sales-orders/new/page.tsx)',
  'the frontend serves a page at /sales-orders (src/app/(app)/sales-orders/page.tsx)',
  'src/app/(app)/sales-orders/[id]/fulfil/FulfilPage.tsx names CreateFulfilment outside src/generated/',
  'src/app/(app)/sales-orders/[id]/fulfil/FulfilStates.tsx names GetPickList outside src/generated/',
  'src/app/(app)/sales-orders/[id]/fulfil/ShipPage.tsx names CreateFulfilment outside src/generated/',
  'src/app/(app)/sales-orders/[id]/fulfil/ShipPage.tsx names GetPickList outside src/generated/',
  'src/app/(app)/sales-orders/[id]/fulfil/page.tsx names CreateFulfilment outside src/generated/',
  'src/app/(app)/sales-orders/[id]/fulfil/page.tsx names GetPickList outside src/generated/',
  // S-2
  'src/app/(app)/sales-orders/[id]/page.tsx names CreateFulfilment outside src/generated/',
  'src/components/sales/FulfilForm.tsx names CreateFulfilment outside src/generated/',
  // S-2
  'src/copy/sales.ts names CreateFulfilment outside src/generated/',
  'src/lib/api/sales.ts names CreateFulfilment outside src/generated/',
  'src/lib/api/sales.ts names GetPickList outside src/generated/',
  'src/lib/sales/load.ts names GetPickList outside src/generated/',
  'src/lib/sales/results.ts names GetPickList outside src/generated/',
  'src/lib/sales/wired.ts names CreateFulfilment outside src/generated/',
  'src/lib/sales/wired.ts names GetPickList outside src/generated/',
  'scripts/api-surface.client-ops.json wires CreateFulfilment for the browser',
  'scripts/api-surface.client-ops.json wires GetPickList for the browser',
];
/**
 * The pin as S-2 left it, frozen (S-3 moves it by exactly its lines). It was the pin (R14-7), the trigger lines re-derived
 * from the real tree at build. Moved at S-1b by exactly its lines (see
 * PICK_PIN_S1B). Moved at S-2 by exactly its lines (fe-next-build recommendation Revision 1 — FINAL, H-1 item 1; R1
 * re-stated: every location still shows on hand, never a figure free to promise, and the order page shows no bin at all):
 * the two pages S-2 serves at /sales-orders and /sales-orders/[id], the order page's server gate that names the shipping
 * write (Ship or Pick list, keys 42 / 42b, §1c-1 M-2 / M-6), and the copy file whose docblock for those keys names it.
 */
const PICK_PIN_S2: readonly string[] = [
  'the frontend serves a page at /sales-orders/[id]/fulfil (src/app/(app)/sales-orders/[id]/fulfil/page.tsx)',
  // S-2
  'the frontend serves a page at /sales-orders/[id] (src/app/(app)/sales-orders/[id]/page.tsx)',
  'the frontend serves a page at /sales-orders (src/app/(app)/sales-orders/page.tsx)',
  'src/app/(app)/sales-orders/[id]/fulfil/FulfilPage.tsx names CreateFulfilment outside src/generated/',
  'src/app/(app)/sales-orders/[id]/fulfil/FulfilStates.tsx names GetPickList outside src/generated/',
  'src/app/(app)/sales-orders/[id]/fulfil/ShipPage.tsx names CreateFulfilment outside src/generated/',
  'src/app/(app)/sales-orders/[id]/fulfil/ShipPage.tsx names GetPickList outside src/generated/',
  'src/app/(app)/sales-orders/[id]/fulfil/page.tsx names CreateFulfilment outside src/generated/',
  'src/app/(app)/sales-orders/[id]/fulfil/page.tsx names GetPickList outside src/generated/',
  // S-2
  'src/app/(app)/sales-orders/[id]/page.tsx names CreateFulfilment outside src/generated/',
  'src/components/sales/FulfilForm.tsx names CreateFulfilment outside src/generated/',
  // S-2
  'src/copy/sales.ts names CreateFulfilment outside src/generated/',
  'src/lib/api/sales.ts names CreateFulfilment outside src/generated/',
  'src/lib/api/sales.ts names GetPickList outside src/generated/',
  'src/lib/sales/load.ts names GetPickList outside src/generated/',
  'src/lib/sales/results.ts names GetPickList outside src/generated/',
  'src/lib/sales/wired.ts names CreateFulfilment outside src/generated/',
  'src/lib/sales/wired.ts names GetPickList outside src/generated/',
  'scripts/api-surface.client-ops.json wires CreateFulfilment for the browser',
  'scripts/api-surface.client-ops.json wires GetPickList for the browser',
];
/**
 * The pin as S-1b left it, frozen (H-1 item 1): S-1b's move is exactly PICK_PIN_S1B minus PICK_PIN_S1A. Moved at S-1b by
 * exactly its lines (sales-plan.md Revision 1c S-1b test list; R1 re-stated: every location still shows on hand, never a
 * figure free to promise): the fulfil page's server gate and its two bodies name the shipping write (FulfilPage.tsx for the
 * permission label, page.tsx for `canShip`, ShipPage.tsx for the action and its re-read), the Ship form names it (R14-4's
 * named surface and M-4 (a)), the wire types and their refusal rules name it, the action names both, and client-ops wires
 * it for the browser.
 */
const PICK_PIN_S1B: readonly string[] = [
  'the frontend serves a page at /sales-orders/[id]/fulfil (src/app/(app)/sales-orders/[id]/fulfil/page.tsx)',
  // S-1b
  'src/app/(app)/sales-orders/[id]/fulfil/FulfilPage.tsx names CreateFulfilment outside src/generated/',
  'src/app/(app)/sales-orders/[id]/fulfil/FulfilStates.tsx names GetPickList outside src/generated/',
  // S-1b (both)
  'src/app/(app)/sales-orders/[id]/fulfil/ShipPage.tsx names CreateFulfilment outside src/generated/',
  'src/app/(app)/sales-orders/[id]/fulfil/ShipPage.tsx names GetPickList outside src/generated/',
  // S-1b
  'src/app/(app)/sales-orders/[id]/fulfil/page.tsx names CreateFulfilment outside src/generated/',
  'src/app/(app)/sales-orders/[id]/fulfil/page.tsx names GetPickList outside src/generated/',
  // S-1b
  'src/components/sales/FulfilForm.tsx names CreateFulfilment outside src/generated/',
  // S-1b
  'src/lib/api/sales.ts names CreateFulfilment outside src/generated/',
  'src/lib/api/sales.ts names GetPickList outside src/generated/',
  'src/lib/sales/load.ts names GetPickList outside src/generated/',
  'src/lib/sales/results.ts names GetPickList outside src/generated/',
  // S-1b (both)
  'src/lib/sales/wired.ts names CreateFulfilment outside src/generated/',
  'src/lib/sales/wired.ts names GetPickList outside src/generated/',
  // S-1b
  'scripts/api-surface.client-ops.json wires CreateFulfilment for the browser',
  // GetPickList is wired for the browser at S-1a, not S-1b (deviation from sales-plan.md §1c-5 item 8): every page gate
  // (`viewerMay`, `gateCode`) reads the client projection, which holds only wired operations.
  'scripts/api-surface.client-ops.json wires GetPickList for the browser',
];
/** The pin's S-1a lines (the pin before S-1b moved it): S-1b's move is exactly PICK_PIN_S1B minus these. */
const PICK_PIN_S1A: readonly string[] = [
  'the frontend serves a page at /sales-orders/[id]/fulfil (src/app/(app)/sales-orders/[id]/fulfil/page.tsx)',
  'src/app/(app)/sales-orders/[id]/fulfil/FulfilStates.tsx names GetPickList outside src/generated/',
  'src/app/(app)/sales-orders/[id]/fulfil/page.tsx names GetPickList outside src/generated/',
  'src/lib/api/sales.ts names GetPickList outside src/generated/',
  'src/lib/sales/load.ts names GetPickList outside src/generated/',
  'src/lib/sales/results.ts names GetPickList outside src/generated/',
  'scripts/api-surface.client-ops.json wires GetPickList for the browser',
];
/** The files S-1b added or wired that name the shipping write (the tree without them is S-1a's, for the planted controls). */
const S1B_SHIP_FILES: readonly string[] = ['src/components/sales/FulfilForm.tsx', 'src/lib/sales/wired.ts', 'src/app/(app)/sales-orders/[id]/fulfil/ShipPage.tsx'];

const PICK_BACKEND_METHOD = 'public function noFrontendShipsWithoutThePickRouteCarry(): void';
const PICK_BACKEND_ANCHOR = '$message = ';

describe('architecture — FE-R2 pick pin: the trigger lines are pinned, the preamble follows the tree, the message is the backend’s (R14-7)', () => {
  it('the pin: the real tree’s trigger lines equal PICK_PIN exactly', () => {
    const lines = pickRouteTriggers(realPages(), realSources(), realClientOps() as unknown[]);
    expect(lines, `  ${lines.join('\n  ')}\n\n${pickPinMessage()}`).toEqual([...PICK_PIN]);
  });

  it('S-1b moved the pin by exactly its lines: the S-1a lines are all kept, in order, and the added lines are exactly S-1b’s', () => {
    expect(PICK_PIN_S1B.filter((line) => PICK_PIN_S1A.includes(line))).toEqual([...PICK_PIN_S1A]);
    expect(PICK_PIN_S1B.filter((line) => !PICK_PIN_S1A.includes(line))).toEqual([
      'src/app/(app)/sales-orders/[id]/fulfil/FulfilPage.tsx names CreateFulfilment outside src/generated/',
      'src/app/(app)/sales-orders/[id]/fulfil/ShipPage.tsx names CreateFulfilment outside src/generated/',
      'src/app/(app)/sales-orders/[id]/fulfil/ShipPage.tsx names GetPickList outside src/generated/',
      'src/app/(app)/sales-orders/[id]/fulfil/page.tsx names CreateFulfilment outside src/generated/',
      'src/components/sales/FulfilForm.tsx names CreateFulfilment outside src/generated/',
      'src/lib/api/sales.ts names CreateFulfilment outside src/generated/',
      'src/lib/sales/wired.ts names CreateFulfilment outside src/generated/',
      'src/lib/sales/wired.ts names GetPickList outside src/generated/',
      'scripts/api-surface.client-ops.json wires CreateFulfilment for the browser',
    ]);
  });

  it('S-2 moved the pin by exactly its lines: the S-1b lines are all kept, in order, and the added lines are exactly S-2’s', () => {
    expect(PICK_PIN_S2.filter((line) => PICK_PIN_S1B.includes(line))).toEqual([...PICK_PIN_S1B]);
    expect(PICK_PIN_S2.filter((line) => !PICK_PIN_S1B.includes(line))).toEqual([
      'the frontend serves a page at /sales-orders/[id] (src/app/(app)/sales-orders/[id]/page.tsx)',
      'the frontend serves a page at /sales-orders (src/app/(app)/sales-orders/page.tsx)',
      'src/app/(app)/sales-orders/[id]/page.tsx names CreateFulfilment outside src/generated/',
      'src/copy/sales.ts names CreateFulfilment outside src/generated/',
    ]);
  });

  it('S-3 moved the pin by exactly its lines: the S-2 lines are all kept, in order, and the one added line is the page at /sales-orders/new', () => {
    expect(PICK_PIN.filter((line) => PICK_PIN_S2.includes(line))).toEqual([...PICK_PIN_S2]);
    expect(PICK_PIN.filter((line) => !PICK_PIN_S2.includes(line))).toEqual(['the frontend serves a page at /sales-orders/new (src/app/(app)/sales-orders/new/page.tsx)']);
  });

  it('planted pin controls: a stray GetPickList comment, CreateFulfilment beside GetPickList, and a client-ops entry each move the lines', () => {
    const sources = realSources();
    // The client-ops wiring control starts from S-1a's list (S-1b wired CreateFulfilment, so it is removed here first).
    const ops = (realClientOps() as unknown[]).filter((op) => op !== 'CreateFulfilment');
    const base = pickRouteTriggers(realPages(), sources, ops);
    const stray = { ...sources, 'lib/format/dates.ts': `${sources['lib/format/dates.ts']}\n// ${['Get', 'Pick', 'List'].join('')}\n` };
    expect(pickRouteTriggers(realPages(), stray, ops)).not.toEqual(base);
    const both = { ...sources, 'lib/sales/load.ts': `${sources['lib/sales/load.ts']}\n// ${['Create', 'Fulfilment'].join('')}\n` };
    expect(pickRouteTriggers(realPages(), both, ops)).toEqual(expect.arrayContaining(['src/lib/sales/load.ts names CreateFulfilment outside src/generated/', 'src/lib/sales/load.ts names GetPickList outside src/generated/']));
    // Token order: the CreateFulfilment wiring line comes before the GetPickList one.
    expect(pickRouteTriggers(realPages(), sources, [...ops, ['Create', 'Fulfilment'].join('')])).toEqual([...base.slice(0, -1), `${CLIENT_OPS_FILE} wires CreateFulfilment for the browser`, base[base.length - 1]]);
    // Order: pages, then sources in byte order and token order, then client ops in token order. The pages and the sources
    // are given OUT of byte order (H-1 item 5), so a check that stops sorting either goes red here.
    expect(pickRouteTriggers(['(app)/sales-orders/page.tsx', '(app)/sales-orders/[id]/page.tsx', '(app)/sales-orders/[id]/fulfil/page.tsx'], { 'z.ts': 'GetPickList CreateFulfilment', 'a.ts': 'GetPickList', 'generated/x.ts': 'GetPickList' }, ['GetPickList', 'CreateFulfilment'])).toEqual([
      // Byte order of the page paths: `[` sorts before `p`, and `f` before `p`, so the fulfil page comes first.
      'the frontend serves a page at /sales-orders/[id]/fulfil (src/app/(app)/sales-orders/[id]/fulfil/page.tsx)',
      'the frontend serves a page at /sales-orders/[id] (src/app/(app)/sales-orders/[id]/page.tsx)',
      'the frontend serves a page at /sales-orders (src/app/(app)/sales-orders/page.tsx)',
      'src/a.ts names GetPickList outside src/generated/',
      'src/z.ts names CreateFulfilment outside src/generated/',
      'src/z.ts names GetPickList outside src/generated/',
      `${CLIENT_OPS_FILE} wires CreateFulfilment for the browser`,
      `${CLIENT_OPS_FILE} wires GetPickList for the browser`,
    ]);
  });

  it('the message: the pin’s message starts with the preamble, whose sentences follow the tree (M-3, each on its own)', () => {
    expect(pickPinMessage().startsWith(`${PICK_PIN_PREAMBLE}\n\n`)).toBe(true);
    expect(pickPinMessage().endsWith(PICK_ROUTE_MESSAGE)).toBe(true);
    expect(PICK_PIN_PREAMBLE).toContain(S1A_SUBJECT);
    // From the merge: sentence 1 only (sentences 2 and 3 removed with Ship at S-1b; the merge dropped 4).
    expect(PICK_PIN_PREAMBLE).toBe(PICK_PIN_SENTENCES[0]);
    const sources = realSources();
    const ops = realClientOps() as unknown[];
    expect(preambleDefects(PICK_PIN_PREAMBLE, sources, ops)).toEqual([]);
    // Planted: the S-1b tree with sentence 2 put back; with sentence 3 put back; the S-1a tree (nothing names the write)
    // under the merge's preamble; and a client-ops entry alone naming it.
    const withSentence = (n: number) => [PICK_PIN_SENTENCES[0], PICK_PIN_SENTENCES[n - 1]].join(' ');
    expect(preambleDefects(withSentence(2), sources, ops)).toEqual(['sentence 2 is present while something names CreateFulfilment']);
    expect(preambleDefects(withSentence(3), sources, ops)).toEqual(['sentence 3 is present while something names CreateFulfilment']);
    const s1a = Object.fromEntries(Object.entries(sources).filter(([, text]) => !/\bCreateFulfilment\b/.test(text)));
    const s1aOps = ops.filter((op) => op !== 'CreateFulfilment');
    expect(preambleDefects(PICK_PIN_PREAMBLE, s1a, s1aOps)).toEqual(['sentence 2 is absent while nothing names CreateFulfilment', 'sentence 3 is absent while nothing names CreateFulfilment']);
    expect(preambleDefects(PICK_PIN_PREAMBLE, s1a, [...s1aOps, 'CreateFulfilment'])).toEqual([]);
  });

  it('the implication (M-4): its six planted controls give red, green, green, red, red, red', () => {
    // The controls start from the S-1a tree: the real tree without S-1b's ship files, the fulfil folder (whose files reach
    // the action), every other file under the sales-orders route folder (S-2's pages at /sales-orders and /sales-orders/[id]
    // and their sources; H-1 item 2, so row 3 stays the S-1a tree) and the client-ops wiring of the write. Each row plants
    // what its Expected names.
    const realTree = walk('src');
    const real = realTree.filter((f) => !S1B_SHIP_FILES.includes(f.file) && !under(f.file, SALES_ORDERS_ROUTE_DIR));
    const ops = (realClientOps() as unknown[]).filter((op) => op !== 'CreateFulfilment');
    const page = (file: string, source = 'export default function P() { return null; }'): SourceFile => ({ file: `src/app/(app)/${file}`, source });
    const orderPage = page('sales-orders/[id]/page.tsx');
    const fulfilPage = page('sales-orders/[id]/fulfil/page.tsx', "import { ship } from '@/lib/sales/wired';\nexport default function P() { return ship; }");
    const fulfilAlone = page('sales-orders/[id]/fulfil/page.tsx');
    const form: SourceFile = { file: 'src/components/sales/FulfilForm.tsx', source: '// the Ship form; its action calls CreateFulfilment through lib/sales/wired.ts\nexport function FulfilForm() { return null; }' };
    const heldCall = "import { heldKey } from '@/lib/bff/heldKey';\nconst held = heldKey();\nexport const ship = (caller: any) => caller.call('CreateFulfilment', {}, {}, { idempotencyKey: held.key() });";
    const wired = (source: string): SourceFile => ({ file: SALES_WIRED, source });
    const withOps = [...ops, 'CreateFulfilment'];
    // Row 1's tree: a page sales-orders/[id]/page.tsx plus the fulfil page; rows 2 and 4–6 start from it.
    const rows: [string, SourceFile[], unknown[], boolean][] = [
      ['1: a /sales-orders page; CreateFulfilment named only in sales-orders/[id]/page.tsx', [...real, { ...orderPage, source: '// CreateFulfilment\nexport default function P() { return null; }' }, fulfilPage, wired('export const ship = null;')], ops, false],
      ['2: row 1’s tree with all three clauses met', [...real, orderPage, fulfilPage, form, wired(heldCall)], withOps, true],
      ['3: the fulfil page alone (S-1a)', [...real, fulfilAlone], ops, true],
      ['4: row 1’s tree; (a) and (b) met; wired.ts names CreateFulfilment only in a comment', [...real, orderPage, fulfilPage, form, wired('// CreateFulfilment\nexport const ship = null;')], withOps, false],
      ['5: row 1’s tree; (a) and (c) met; client-ops lacks CreateFulfilment', [...real, orderPage, fulfilPage, form, wired(heldCall)], ops, false],
      ['6: row 1’s tree; (a), (b) and the held literal met; no file under the fulfil folder reaches wired.ts', [...real, orderPage, fulfilAlone, form, wired(heldCall)], withOps, false],
    ];
    expect(rows.map(([name, files, o]) => [name, pickImplicationDefects(files, o).length === 0])).toEqual(rows.map(([name, , , holds]) => [name, holds]));
    // Each red row fails on the clause its Expected names.
    expect(pickImplicationDefects(rows[3]![1], rows[3]![2])).toEqual([`(c) ${SALES_WIRED} has no held-key CreateFulfilment call`]);
    expect(pickImplicationDefects(rows[4]![1], rows[4]![2])).toEqual(['(b) the client-ops list does not wire CreateFulfilment']);
    expect(pickImplicationDefects(rows[5]![1], rows[5]![2])).toEqual([`(c) no file under ${FULFIL_DIR}/ reaches ${SALES_WIRED}`]);
    // The real tree (from S-2): the premise is TRUE (S-2 serves /sales-orders and /sales-orders/[id], neither of them the
    // fulfil page), and the implication holds because S-1b's files meet every clause (the form, the wiring, the held call
    // reached from the fulfil folder). The first assertion keeps the second non-vacuous (final check F-1): were S-2's pages
    // ever removed, the premise would fall back to false and the empty-defects assertion would prove nothing.
    expect(pickImplicationPremise(pickTriggerLinesOf(realTree, realClientOps() as unknown[])), 'the real tree serves no page at /sales-orders or below other than the fulfil page: the next assertion would prove nothing').toBe(true);
    expect(pickImplicationDefects(realTree, realClientOps() as unknown[])).toEqual([]);
  }, 30_000); // About 2 s alone; past the usual 5 s on a busy machine. Nothing here is about speed.

  it('parity: the extractor finds the backend message (not vacuous) and a one-character edit is not equal', () => {
    const file = path.join(ROOT, TRIPWIRE_BACKEND_FILE);
    expect(existsSync(file), `FE-R2 parity: ${TRIPWIRE_BACKEND_FILE} is not where this reads the backend message.`).toBe(true);
    const backend = phpInlineMessage(readFileSync(file, 'utf8'), PICK_BACKEND_METHOD, PICK_BACKEND_ANCHOR, ';', 'FE-R2');
    expect(backend.length).toBeGreaterThan(1000);
    expect(backend.startsWith('V2-S-1b clause 5')).toBe(true);
    expect(`${PICK_ROUTE_MESSAGE.slice(0, -1)}!`).not.toBe(backend);
  });

  it("parity: PICK_ROUTE_MESSAGE equals the backend check's $message, character for character", () => {
    const backend = phpInlineMessage(readFileSync(path.join(ROOT, TRIPWIRE_BACKEND_FILE), 'utf8'), PICK_BACKEND_METHOD, PICK_BACKEND_ANCHOR, ';', 'FE-R2');
    expect(PICK_ROUTE_MESSAGE, 'PICK_ROUTE_MESSAGE is no longer the backend text: sync it (the backend owns the canonical message).').toBe(backend);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Sales S-1a (b4-architecture.md Revision 14 R14-1, R14-3, R14-4, as amended by its final RED H-1, M-2, M-6, M-7, L-3,
// L-5, L-6; SEC S-1a C-1a…C-3c). The sales files are every file under src/app/(app)/sales-orders/ and
// src/app/(app)/pick-queue/, src/lib/sales/, src/components/sales/, and src/lib/api/sales.ts (`copy/sales.ts` is governed
// by the copy rules). From the slice that builds it, src/app/(app)/fulfilments/ joins the sales files; that slice edits
// this definition and GROUP_OF_FOLDER together (L-5). The sales closure is the sales files plus everything they reach,
// outside src/generated/. The domain of every scan below is walk('src') (test files import lib/sales by design), and the
// scans read comments: sales docblocks cite these rules by number, never by a banned word (L-6).
// ---------------------------------------------------------------------------------------------------------------------

// Shipments F-1a: + src/app/(app)/fulfilments (R14-1 [final RED L-5]: the slice that builds it edits this and GROUP_OF_FOLDER together).
// Invoices F-2a (R16-1 as proposed): + src/app/(app)/invoices, edited with GROUP_OF_FOLDER; no ROUTE_FAMILIES entry.
// Credit family F-3a (R17-1): + src/app/(app)/sales-returns (4 → 5), edited with GROUP_OF_FOLDER; no ROUTE_FAMILIES entry.
// Credit family F-3c (R17-1): + src/app/(app)/credit-notes (5 → 6), edited with GROUP_OF_FOLDER; no ROUTE_FAMILIES entry.
const SALES_ROUTE_DIRS = ['src/app/(app)/sales-orders', 'src/app/(app)/pick-queue', 'src/app/(app)/fulfilments', 'src/app/(app)/invoices', 'src/app/(app)/sales-returns', 'src/app/(app)/credit-notes'] as const;
const SALES_LIB_DIR = 'src/lib/sales';
const SALES_COMPONENTS_DIR = 'src/components/sales';
const SALES_API_FILE = 'src/lib/api/sales.ts';
const isSalesFile = (f: string) => SALES_ROUTE_DIRS.some((d) => under(f, d)) || under(f, SALES_LIB_DIR) || under(f, SALES_COMPONENTS_DIR) || f === SALES_API_FILE;
const SALES_MAY_IMPORT = {
  components: ['sales', 'ui', 'states', 'records', 'shell'],
  lib: ['sales', 'bff', 'format', 'forms', 'results', 'routes', 'navigation', 'session'],
  // Sales S-3 (R8-4, a deliberate edit): `problems`, imported only by lib/sales/wired.ts (PROBLEMS_IMPORTERS) for the
  // platform contention rule (F-3). ARCH TO CONFIRM against R14-1's list.
  libApi: ['sales', 'problems'],
} as const;

/** R14-1 "Imports, outward", with final RED M-2's reads.ts-only rule. */
function salesFamilyViolations(files: readonly SourceFile[]): Violation[] {
  const out: Violation[] = [];
  for (const sf of files) {
    if (!isSalesFile(sf.file)) continue;
    for (const spec of specifiersOf(sf)) {
      if (sf.file === SALES_API_FILE) {
        out.push({ file: sf.file, detail: `lib/api/sales.ts imports nothing (C-1 mirrored): '${spec}'` });
        continue;
      }
      const t = targetOf(sf.file, spec).replace(/\.(ts|tsx|css)$/, '');
      const parts = t.split('/');
      if (under(t, BFF_SERVER_DIR)) {
        if (under(sf.file, SALES_LIB_DIR)) out.push({ file: sf.file, detail: `lib/sales imports nothing under lib/bff/server: the page passes its transport in (R14-1, SEC C-1b): '${spec}'` });
        else if (t !== `${BFF_SERVER_DIR}/reads`) out.push({ file: sf.file, detail: `a sales route file imports from lib/bff/server only reads.ts, so every page read goes through the recorded transport (R14-1, final RED M-2): '${spec}'` });
        continue;
      }
      let ok = true;
      if (parts[0] === 'src' && parts[1] === 'components') ok = (SALES_MAY_IMPORT.components as readonly string[]).includes(parts[2] ?? '') || admitsExportButton(sf.file, t);
      else if (parts[0] === 'src' && parts[1] === 'lib' && parts[2] === 'api') ok = (SALES_MAY_IMPORT.libApi as readonly string[]).includes(parts[3] ?? '');
      else if (parts[0] === 'src' && parts[1] === 'lib') ok = (SALES_MAY_IMPORT.lib as readonly string[]).includes(parts[2] ?? '');
      if (!ok) out.push({ file: sf.file, detail: `a sales file imports another family's components or lib (R14-1): '${spec}'` });
    }
  }
  return out;
}

/** R14-1 "Imports, inward": no file outside the sales files has a lib/sales file in {file} ∪ reachableFrom(file). */
function salesLibReachViolations(files: readonly SourceFile[]): Violation[] {
  const out: Violation[] = [];
  for (const sf of files) {
    if (isSalesFile(sf.file) || under(sf.file, 'src/generated')) continue;
    const hit = [...reachableFrom(files, sf)].find((f) => under(f, SALES_LIB_DIR));
    if (hit !== undefined) out.push({ file: sf.file, detail: `reaches ${hit} from outside the sales files (R14-1 inward)` });
  }
  return out;
}

/** R14-1 "The BFF", as amended by final RED H-1. Exact and pinned; a new entry is a deliberate edit with a reason. */
const BFF_TOKEN_EXEMPT: readonly string[] = ['src/lib/navigation.ts'];
const BFF_SALES_TOKEN = /\b(?:GetPickList|ListPickQueueEntries|CreateFulfilment)\b/;
const BFF_DIR = 'src/app/bff';
function bffSalesViolations(files: readonly SourceFile[]): string[] {
  const byFile = new Map(files.map((f) => [f.file, f] as const));
  const out = new Set<string>();
  for (const sf of files.filter((f) => under(f.file, BFF_DIR))) {
    for (const f of [sf.file, ...reachableFrom(files, sf)]) {
      if (under(f, 'src/generated')) continue;
      if (isSalesFile(f)) out.add(`${sf.file} reaches the sales file ${f}`);
      if (!BFF_TOKEN_EXEMPT.includes(f) && BFF_SALES_TOKEN.test(byFile.get(f)?.source ?? '')) out.add(`${sf.file} reaches ${f}, which names a sales operation`);
    }
  }
  return [...out].sort();
}

const ARRIVAL_TARGET_FILE = 'src/app/(app)/arrivalTarget.ts';
/** The R12-6 cache scan and the R12-8 export scan run over every sales file and the arrival carrier. */
const isSalesSurface = (f: string) => isSalesFile(f) || f === ARRIVAL_TARGET_FILE;
function salesClosureTermViolations(files: readonly SourceFile[], terms: readonly (readonly [string, RegExp])[], allowed: (root: string, reached: string, term: string) => boolean = () => false): string[] {
  const byFile = new Map(files.map((f) => [f.file, f] as const));
  // Per call: the answer depends on `terms`; never hoist it or key it across calls. Within one call a path is one object
  // (byFile), so a file reached from several surfaces is matched against the terms once.
  const hitsOf = new Map<string, readonly string[]>();
  const hits = (f: string): readonly string[] => {
    let h = hitsOf.get(f);
    if (h === undefined) {
      const text = byFile.get(f)?.source ?? '';
      h = terms.filter(([, pattern]) => pattern.test(text)).map(([name]) => name);
      hitsOf.set(f, h);
    }
    return h;
  };
  const out = new Set<string>();
  for (const sf of files.filter((f) => isSalesSurface(f.file))) {
    for (const f of [sf.file, ...reachableFrom(files, sf)]) {
      if (under(f, 'src/generated')) continue;
      for (const name of hits(f)) if (!allowed(sf.file, f, name)) out.add(`${sf.file} reaches ${f}: ${name}`);
    }
  }
  return [...out].sort();
}
/** R12-8's export terms over the sales closure, plus SEC C-3a's print-to-file (final RED L-3's widened term). */
const SALES_EXPORT_TEXT_TERMS: readonly (readonly [string, RegExp])[] = [...STOCK_EXPORT_TEXT_TERMS, ['print', /\b(?:window|globalThis|self)\s*\.\s*print\b|(?<![.\w])print\s*\(/]];
/**
 * csv-export-sec.md S-1: the five registers' page and list files, the only sales files that may reach an export term, and only
 * inside the two export folders. Each stays a root of the scan: one that names a term itself is red. `print` is allowed nowhere.
 */
const SALES_REGISTER_FILES: readonly string[] = [
  'src/app/(app)/credit-notes/CreditNotesList.tsx',
  'src/app/(app)/credit-notes/page.tsx',
  'src/app/(app)/fulfilments/ShipmentsList.tsx',
  'src/app/(app)/fulfilments/page.tsx',
  'src/app/(app)/invoices/InvoicesList.tsx',
  'src/app/(app)/invoices/page.tsx',
  'src/app/(app)/sales-orders/SalesOrdersList.tsx',
  'src/app/(app)/sales-orders/page.tsx',
  'src/app/(app)/sales-returns/SalesReturnsList.tsx',
  'src/app/(app)/sales-returns/page.tsx',
];
const registerMayReach = (root: string, reached: string, term: string) => SALES_REGISTER_FILES.includes(root) && isExportFile(reached) && term !== 'print';
function salesExportViolations(files: readonly SourceFile[]): string[] {
  const byFile = new Map(files.map((f) => [f.file, f] as const));
  const out = new Set(salesClosureTermViolations(files, SALES_EXPORT_TEXT_TERMS, registerMayReach));
  for (const sf of files.filter((f) => isSalesSurface(f.file))) {
    for (const f of [sf.file, ...reachableFrom(files, sf)]) {
      const target = byFile.get(f);
      if (target === undefined || under(f, 'src/generated')) continue;
      for (const term of downloadTerms(target)) if (!registerMayReach(sf.file, f, term)) out.add(`${sf.file} reaches ${f}: ${term}`);
    }
  }
  return [...out].sort();
}

/** R14-1 "Storage", widened by final RED L-3: the terms, in the sales files themselves, comments included. */
const STORAGE_TERMS: readonly (readonly [string, RegExp])[] = [
  ['localStorage', /\blocalStorage\b/],
  ['sessionStorage', /\bsessionStorage\b/],
  ['indexedDB', /\bindexedDB\b/],
  ['caches', /\bcaches\b/],
  ['document.cookie', /\bdocument\s*\.\s*cookie\b/],
];
/**
 * Final RED M-7: the second pass over the sales closure. A non-sales file there may name a storage term only if listed,
 * and may hold a top-level `new Map/Set/WeakMap/WeakSet` (other than the ReadonlySet/ReadonlyMap constant shape) only if
 * listed. Both lists are exact, pinned and re-derived from the real closure at build; each entry carries its reason. The
 * honest limit: an allowed file's memo exists under the top-level `new` allowance.
 */
const STORAGE_ALLOWED: Readonly<Record<string, string>> = {
  'src/app/(app)/BffProvider.tsx': 'keeps the session marker in sessionStorage (one value, not rows)',
  'src/lib/bff/apiCall.ts': 'names sessionStorage in comments only',
  // Sales S-3 (D-12): the S-2 order page and the new-order page speak the arrival sentence (plan §2.5, UX key 51).
  'src/app/(app)/arrivalMessage.ts': 'names sessionStorage in a comment only (the one arrival sentence is held in memory, never stored)',
};
const MODULE_STATE_ALLOWED: Readonly<Record<string, string>> = {
  'src/lib/format/dates.ts': 'a formatter memo keyed by zone and form; holds no row',
  'src/lib/bff/server/session.ts': 'a WeakMap keyed per request object (TOKENS); server only, holds no row',
  'src/lib/bff/server/origin.ts': 'a WeakSet keyed per request object (OWN); server only, holds no row',
};
const TOP_LEVEL_NEW_STATE = /^(?:Map|Set|WeakMap|WeakSet)$/;

/** A top-level `const x[: T] = new C(…)`: the constructor name and the declared type text, per declaration. */
function topLevelNews(sf: SourceFile): { name: string; ctor: string; type: string }[] {
  const tree = parse(sf);
  const out: { name: string; ctor: string; type: string }[] = [];
  for (const st of tree.statements) {
    if (!ts.isVariableStatement(st)) continue;
    for (const d of st.declarationList.declarations) {
      let init = d.initializer;
      while (init !== undefined && (ts.isParenthesizedExpression(init) || ts.isAsExpression(init) || ts.isSatisfiesExpression(init) || ts.isNonNullExpression(init))) init = init.expression;
      if (init !== undefined && ts.isNewExpression(init)) out.push({ name: d.name.getText(tree), ctor: init.expression.getText(tree), type: d.type?.getText(tree) ?? '' });
    }
  }
  return out;
}
const isReadonlyConstantShape = (n: { ctor: string; type: string }) => (n.ctor === 'Set' && /^ReadonlySet</.test(n.type)) || (n.ctor === 'Map' && /^ReadonlyMap</.test(n.type));

function salesStorageViolations(files: readonly SourceFile[]): string[] {
  const byFile = new Map(files.map((f) => [f.file, f] as const));
  const out = new Set<string>();
  for (const sf of files.filter((f) => isSalesFile(f.file))) {
    for (const [name, pattern] of STORAGE_TERMS) if (pattern.test(sf.source)) out.add(`${sf.file}: ${name}`);
    for (const f of reachableFrom(files, sf)) {
      if (isSalesFile(f) || under(f, 'src/generated')) continue;
      const target = byFile.get(f);
      if (target === undefined) continue;
      if (!Object.hasOwn(STORAGE_ALLOWED, f)) for (const [name, pattern] of STORAGE_TERMS) if (pattern.test(target.source)) out.add(`${sf.file} reaches ${f}: ${name}`);
      if (!Object.hasOwn(MODULE_STATE_ALLOWED, f)) for (const n of topLevelNews(target)) if (TOP_LEVEL_NEW_STATE.test(n.ctor) && !isReadonlyConstantShape(n)) out.add(`${sf.file} reaches ${f}: a top-level new ${n.ctor}`);
    }
  }
  return [...out].sort();
}

/** Names a declaration binds (identifiers and destructuring). */
function namesBound(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap((e) => (ts.isOmittedExpression(e) ? [] : namesBound(e.name)));
}
const ASSIGNMENT_OPERATORS = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.EqualsToken, ts.SyntaxKind.PlusEqualsToken, ts.SyntaxKind.MinusEqualsToken, ts.SyntaxKind.AsteriskEqualsToken, ts.SyntaxKind.AsteriskAsteriskEqualsToken,
  ts.SyntaxKind.SlashEqualsToken, ts.SyntaxKind.PercentEqualsToken, ts.SyntaxKind.LessThanLessThanEqualsToken, ts.SyntaxKind.GreaterThanGreaterThanEqualsToken,
  ts.SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken, ts.SyntaxKind.AmpersandEqualsToken, ts.SyntaxKind.BarEqualsToken, ts.SyntaxKind.CaretEqualsToken,
  ts.SyntaxKind.BarBarEqualsToken, ts.SyntaxKind.AmpersandAmpersandEqualsToken, ts.SyntaxKind.QuestionQuestionEqualsToken,
]);
const MUTATING_METHODS = new Set(['set', 'add', 'delete', 'clear', 'push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin']);
const unwrapExpr = (e: ts.Expression): ts.Expression => (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e) ? unwrapExpr(e.expression) : e);
/** The identifier at the base of a property, element and call chain, after unwrapping (final RED M-6). */
function rootOf(e: ts.Expression): ts.Identifier | null {
  const u = unwrapExpr(e);
  if (ts.isIdentifier(u)) return u;
  if (ts.isPropertyAccessExpression(u) || ts.isElementAccessExpression(u) || ts.isCallExpression(u)) return rootOf(u.expression);
  return null;
}

/**
 * R14-1 "Top-level state", as defined by final RED M-6: in a sales file, a top-level `let`/`var`; a top-level `const`
 * initialised with `new` (except `new Set`/`new Map` declared ReadonlySet/ReadonlyMap); and anywhere, a write to a
 * top-level binding (an import binding included) or to anything reached through it. Bindings are resolved by scope (a
 * declaration walk), never by name: a local or a parameter of the same name shadows.
 */
function topLevelStateViolations(files: readonly SourceFile[]): Violation[] {
  const out: Violation[] = [];
  for (const sf of files) {
    if (!isSalesFile(sf.file)) continue;
    const tree = parse(sf);
    const top = new Set<string>();
    for (const st of tree.statements) {
      if (ts.isImportDeclaration(st) && st.importClause) {
        if (st.importClause.name) top.add(st.importClause.name.text);
        const nb = st.importClause.namedBindings;
        if (nb && ts.isNamespaceImport(nb)) top.add(nb.name.text);
        if (nb && ts.isNamedImports(nb)) for (const el of nb.elements) top.add(el.name.text);
      }
      if (ts.isVariableStatement(st)) {
        const flags = st.declarationList.flags;
        if (!(flags & ts.NodeFlags.Const)) out.push({ file: sf.file, detail: 'a top-level let or var (R14-1)' });
        for (const d of st.declarationList.declarations) for (const n of namesBound(d.name)) top.add(n);
      }
    }
    for (const n of topLevelNews(sf)) if (!isReadonlyConstantShape(n)) out.push({ file: sf.file, detail: `a top-level const initialised with new ${n.ctor} (R14-1)` });
    // Scope stack of names declared below the top level.
    const scopes: Set<string>[] = [];
    const isTop = (id: ts.Identifier | null) => id !== null && top.has(id.text) && !scopes.some((s) => s.has(id.text));
    const declareIn = (scope: Set<string>, node: ts.Node) => {
      const visitDecl = (n: ts.Node) => {
        if (ts.isVariableDeclaration(n)) for (const b of namesBound(n.name)) scope.add(b);
        if ((ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n)) && n.name) scope.add(n.name.text);
        if (ts.isFunctionLike(n) || ts.isClassLike(n)) return; // inner scopes declare their own
        if (n !== node && ts.isBlock(n)) return;
        ts.forEachChild(n, visitDecl);
      };
      ts.forEachChild(node, visitDecl);
    };
    const visit = (node: ts.Node) => {
      const opens = node !== tree && (ts.isFunctionLike(node) || ts.isBlock(node) || ts.isForStatement(node) || ts.isForOfStatement(node) || ts.isForInStatement(node) || ts.isCatchClause(node));
      if (opens) {
        const scope = new Set<string>();
        if (ts.isFunctionLike(node)) for (const p of node.parameters) for (const b of namesBound(p.name)) scope.add(b);
        if (ts.isCatchClause(node) && node.variableDeclaration) for (const b of namesBound(node.variableDeclaration.name)) scope.add(b);
        declareIn(scope, node);
        scopes.push(scope);
      }
      const write = (what: string) => out.push({ file: sf.file, detail: `${what} on a top-level binding (R14-1, final RED M-6)` });
      if (ts.isCallExpression(node)) {
        const callee = unwrapExpr(node.expression);
        if (ts.isPropertyAccessExpression(callee) && MUTATING_METHODS.has(callee.name.text) && isTop(rootOf(callee.expression))) write(`a .${callee.name.text}() call`);
        const fn = callee.getText(tree).replace(/\s/g, '');
        if (['Object.assign', 'Object.defineProperty', 'Reflect.set'].includes(fn) && node.arguments[0] !== undefined && isTop(rootOf(node.arguments[0]))) write(fn);
      }
      if (ts.isBinaryExpression(node) && ASSIGNMENT_OPERATORS.has(node.operatorToken.kind) && isTop(rootOf(node.left))) write('an assignment');
      if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken) && isTop(rootOf(node.operand))) write('++ or --');
      if (ts.isDeleteExpression(node) && isTop(rootOf(node.expression))) write('delete');
      if (ts.isVariableDeclaration(node) && scopes.length > 0 && node.initializer !== undefined && ts.isIdentifier(unwrapExpr(node.initializer)) && isTop(unwrapExpr(node.initializer) as ts.Identifier)) write('a local alias');
      ts.forEachChild(node, visit);
      if (opens) scopes.pop();
    };
    visit(tree);
  }
  return out;
}

/** R14-4: the pick surfaces the money check covers (the receive-page precedent, R11-7). */
const FULFIL_FORM_FILE = 'src/components/sales/FulfilForm.tsx';
const SALES_LOAD_FILE = 'src/lib/sales/load.ts';
const PICK_SURFACES = (files: readonly SourceFile[]) =>
  files.filter((f) => under(f.file, 'src/app/(app)/pick-queue') || under(f.file, 'src/app/(app)/sales-orders/[id]/fulfil') || f.file === SALES_LOAD_FILE || f.file === ARRIVAL_TARGET_FILE || f.file === FULFIL_FORM_FILE);
const moneyOnPick = (files: readonly SourceFile[]) => PICK_SURFACES(files).filter((f) => reachableFrom(files, f).has(MONEY)).map((f) => f.file);
/**
 * R15-3 (Shipments F-1a, test 8): the shipment surfaces the money check covers, with their own count pin — every file under
 * `src/app/(app)/fulfilments/` and `lib/sales/shipments.ts`, and from Shipments F-1b (test 45′) the order page's Shipments
 * section. A shipment serves no money, so no shipment surface may reach the money helper, directly or through any hop.
 */
const SHIPMENTS_LIB_FILE = 'src/lib/sales/shipments.ts';
const SHIPMENTS_SECTION_FILE = 'src/app/(app)/sales-orders/[id]/ShipmentsSection.tsx';
const SHIPMENT_SURFACES = (files: readonly SourceFile[]) => files.filter((f) => under(f.file, 'src/app/(app)/fulfilments') || f.file === SHIPMENTS_LIB_FILE || f.file === SHIPMENTS_SECTION_FILE);
const moneyOnShipment = (files: readonly SourceFile[]) => SHIPMENT_SURFACES(files).filter((f) => reachableFrom(files, f).has(MONEY)).map((f) => f.file);
/** R14-4 "Named surfaces": FulfilForm.tsx must exist whenever a src file outside src/generated/ names CreateFulfilment. */
const fulfilFormOwed = (files: readonly SourceFile[]) => files.some((f) => !under(f.file, 'src/generated') && /\bCreateFulfilment\b/.test(f.source)) && !files.some((f) => f.file === FULFIL_FORM_FILE);

describe('architecture — sales S-1a: R14-1, the sales family’s imports, the BFF and the closure scans', () => {
  it('outward: the real sales files import only the sales family and the shared components and lib; lib/api/sales.ts imports nothing; ROUTE_FAMILIES is the R15-1 two-entry value', () => {
    const files = walk('src');
    expect(files.filter((f) => isSalesFile(f.file)).map((f) => f.file)).toEqual([
      // Credit family F-3c (R17-1): the credit-note register and the credit-note page.
      'src/app/(app)/credit-notes/CreditNoteStates.tsx',
      'src/app/(app)/credit-notes/CreditNotesList.tsx',
      'src/app/(app)/credit-notes/[id]/CreditNotePage.tsx',
      'src/app/(app)/credit-notes/[id]/not-found.tsx',
      'src/app/(app)/credit-notes/[id]/page.tsx',
      'src/app/(app)/credit-notes/page.tsx',
      // Shipments F-1a: the register and the shipment page.
      'src/app/(app)/fulfilments/ShipmentStates.tsx',
      'src/app/(app)/fulfilments/ShipmentsList.tsx',
      // Invoices F-2b (R16-4): the shipment page's Invoices section.
      'src/app/(app)/fulfilments/[id]/InvoicesSection.tsx',
      // Credit family F-3a (R17-3): the shipment page's Returns section.
      'src/app/(app)/fulfilments/[id]/ReturnsSection.tsx',
      'src/app/(app)/fulfilments/[id]/ShipmentPage.tsx',
      'src/app/(app)/fulfilments/[id]/not-found.tsx',
      'src/app/(app)/fulfilments/[id]/page.tsx',
      // Credit family F-3b (R17-3 (d)): the Record return page.
      'src/app/(app)/fulfilments/[id]/return/RecordReturnPage.tsx',
      'src/app/(app)/fulfilments/[id]/return/not-found.tsx',
      'src/app/(app)/fulfilments/[id]/return/page.tsx',
      'src/app/(app)/fulfilments/page.tsx',
      // CSV export: a shipment row's columns, out of the register's file.
      'src/app/(app)/fulfilments/shipmentColumns.tsx',
      // Invoices F-2a (R16-1 as proposed): the register and the invoice page.
      'src/app/(app)/invoices/InvoiceStates.tsx',
      'src/app/(app)/invoices/InvoicesList.tsx',
      // Credit family F-3c (D-13): the invoice page's Credit notes section.
      'src/app/(app)/invoices/[id]/CreditNotesSection.tsx',
      'src/app/(app)/invoices/[id]/InvoicePage.tsx',
      // Credit without a return: its page.
      'src/app/(app)/invoices/[id]/credit/CreditWithoutReturnPage.tsx',
      'src/app/(app)/invoices/[id]/credit/not-found.tsx',
      'src/app/(app)/invoices/[id]/credit/page.tsx',
      'src/app/(app)/invoices/[id]/not-found.tsx',
      'src/app/(app)/invoices/[id]/page.tsx',
      'src/app/(app)/invoices/page.tsx',
      'src/app/(app)/pick-queue/PickQueueList.tsx',
      'src/app/(app)/pick-queue/PickQueueStates.tsx',
      'src/app/(app)/pick-queue/page.tsx',
      // Sales S-4a: S-3's customer choice list, moved to the folder root and shared by new/ and [id]/.
      'src/app/(app)/sales-orders/CustomerChoiceList.tsx',
      // Sales S-4b1: Add line's item choice list, beside it.
      'src/app/(app)/sales-orders/ItemChoiceList.tsx',
      // Sales S-2: the list and the order page (L-11: they land together).
      'src/app/(app)/sales-orders/SalesOrderStates.tsx',
      'src/app/(app)/sales-orders/SalesOrdersList.tsx',
      'src/app/(app)/sales-orders/[id]/LinesSection.tsx',
      'src/app/(app)/sales-orders/[id]/SalesOrderPage.tsx',
      // Shipments F-1b (test 40′) moved this pin: the order page's Shipments section.
      'src/app/(app)/sales-orders/[id]/ShipmentsSection.tsx',
      'src/app/(app)/sales-orders/[id]/fulfil/FulfilPage.tsx',
      'src/app/(app)/sales-orders/[id]/fulfil/FulfilStates.tsx',
      'src/app/(app)/sales-orders/[id]/fulfil/PickListParts.tsx',
      'src/app/(app)/sales-orders/[id]/fulfil/ShipPage.tsx',
      'src/app/(app)/sales-orders/[id]/fulfil/not-found.tsx',
      'src/app/(app)/sales-orders/[id]/fulfil/page.tsx',
      'src/app/(app)/sales-orders/[id]/not-found.tsx',
      'src/app/(app)/sales-orders/[id]/page.tsx',
      // Sales S-3: the create page.
      'src/app/(app)/sales-orders/new/NewSalesOrderPage.tsx',
      'src/app/(app)/sales-orders/new/page.tsx',
      'src/app/(app)/sales-orders/page.tsx',
      // Credit family F-3a (R17-1): the returns register and the return page.
      'src/app/(app)/sales-returns/ReturnStates.tsx',
      'src/app/(app)/sales-returns/SalesReturnsList.tsx',
      // Credit family F-3c (R-7): the return page's Credit notes section (money-free, R17-3).
      'src/app/(app)/sales-returns/[id]/ReturnCreditNotesSection.tsx',
      'src/app/(app)/sales-returns/[id]/ReturnPage.tsx',
      'src/app/(app)/sales-returns/[id]/not-found.tsx',
      'src/app/(app)/sales-returns/[id]/page.tsx',
      'src/app/(app)/sales-returns/page.tsx',
      // Sales S-4b1: the draft lines' rows.
      'src/components/sales/AddSalesLineRow.tsx',
      // Sales S-5b: Cancel order's reason dialog.
      'src/components/sales/CancelSalesOrderDialog.tsx',
      // Sales S-5a: Confirm order's dialog.
      'src/components/sales/ConfirmSalesOrderDialog.tsx',
      // Credit without a return: its confirm and its form (props only; the unit price comes already rendered).
      'src/components/sales/CreditWithoutReturnDialog.tsx',
      'src/components/sales/CreditWithoutReturnForm.tsx',
      'src/components/sales/EditSalesLineRow.tsx',
      'src/components/sales/FulfilForm.tsx',
      // Invoices F-2b: Issue invoice's dialog (props only, no money).
      'src/components/sales/IssueCreditNoteDialog.tsx',
      'src/components/sales/IssueInvoiceDialog.tsx',
      'src/components/sales/NewSalesOrderForm.tsx',
      // Sales S-4a: the draft order's header editor.
      'src/components/sales/OrderHeaderForm.tsx',
      // Return decisions: Record decision's and Undo decision's dialogs (props only, money-free).
      'src/components/sales/RecordDecisionDialog.tsx',
      // Invoices F-2c: Record payment's and Reverse payment's dialogs (props only, no money).
      'src/components/sales/RecordPaymentDialog.tsx',
      // Credit family F-3b: the Record return form (props only, money-free).
      'src/components/sales/RecordReturnForm.tsx',
      'src/components/sales/ReversePaymentDialog.tsx',
      'src/components/sales/UndoDecisionDialog.tsx',
      // Invoices F-2d: Void invoice's reason dialog (props only, no money).
      'src/components/sales/VoidInvoiceDialog.tsx',
      'src/lib/api/sales.ts',
      'src/lib/sales/arrival.ts',
      // Credit family F-3c (R17-1): the credit-note reads.
      'src/lib/sales/creditNotes.ts',
      // Invoices F-2a (R16-1 as proposed): the invoice reads.
      'src/lib/sales/invoices.ts',
      'src/lib/sales/load.ts',
      'src/lib/sales/orders.ts',
      'src/lib/sales/results.ts',
      // Credit family F-3a (R17-1): the return reads.
      'src/lib/sales/returns.ts',
      // Shipments F-1a: the register's and shipment page's reads.
      'src/lib/sales/shipments.ts',
      'src/lib/sales/wired.ts',
    ]);
    expect(salesFamilyViolations(files)).toEqual([]);
    // Shipments F-1b (test 45′, R15-1 (d)) moved this pin: R14-1's "Fails if ROUTE_FAMILIES changes" reads the two-entry value.
    expect(ROUTE_FAMILIES).toEqual([
      ['purchase-orders', 'goods-receipts'],
      ['sales-orders', 'fulfilments'],
    ]);
  });

  it('outward planted controls: each plant is red, with the check that catches it', () => {
    const real = walk('src');
    const plants: SourceFile[] = [
      { file: 'src/lib/sales/load.ts', source: "import { loadCustomers } from '@/lib/customers/load';" },
      { file: 'src/app/(app)/pick-queue/X.tsx', source: "import { ReceiveForm } from '@/components/purchasing/ReceiveForm';" },
      { file: 'src/lib/sales/z.ts', source: "import { serverRead } from '../bff/server/reads';" },
      { file: 'src/lib/api/sales.ts', source: "import type { Item } from './items';" },
      { file: 'src/app/(app)/sales-orders/[id]/fulfil/page.tsx', source: "import { apiFetch } from '@/lib/bff/server/apiClient';" },
    ];
    expect(salesFamilyViolations(plants).map((v) => v.file)).toEqual(plants.map((p) => p.file));
    // The copy plant is copyViolations', the cross-folder plant routeFolderViolations'.
    expect(copyViolations([{ file: 'src/components/sales/Y.tsx', source: "import { RECEIVE } from '@/copy/purchasing';" }]).map((v) => v.file)).toEqual(['src/components/sales/Y.tsx']);
    expect(routeFolderViolations([...real, { file: 'src/app/(app)/pick-queue/W.tsx', source: "import { FulfilPage } from '../sales-orders/[id]/fulfil/FulfilPage';" }]).map((v) => v.file)).toContain('src/app/(app)/pick-queue/W.tsx');
    // Shipments F-1b test 45′ (R15-1 (c)): `pick-queue` stays outside every ROUTE_FAMILIES entry, so importing the shipments
    // columns from it is red, as is the shipments folder importing the queue (F-1a test 5, below).
    expect(routeFolderViolations([...real, { file: 'src/app/(app)/pick-queue/W.tsx', source: "import { shipmentColumns } from '../fulfilments/shipmentColumns';" }]).map((v) => v.file)).toContain('src/app/(app)/pick-queue/W.tsx');
    // Green: a route file importing the server transport (reads.ts) and the shared components.
    expect(salesFamilyViolations([{ file: 'src/app/(app)/pick-queue/Ok.tsx', source: "import { serverRead } from '@/lib/bff/server/reads';\nimport { Button } from '@/components/ui/Button';\nimport { loadPickQueue } from '@/lib/sales/load';" }])).toEqual([]);
    // Shipments F-1a test 5: `fulfilments/` is a sales route dir and a sales copy group; each plant is red with its check.
    expect(salesFamilyViolations([{ file: 'src/app/(app)/fulfilments/X.tsx', source: "import { loadReceipts } from '@/lib/purchasing/load';" }]).map((v) => v.file)).toEqual(['src/app/(app)/fulfilments/X.tsx']);
    expect(salesFamilyViolations([{ file: 'src/app/(app)/fulfilments/page.tsx', source: "import { apiFetch } from '@/lib/bff/server/apiClient';" }]).map((v) => v.file)).toEqual(['src/app/(app)/fulfilments/page.tsx']);
    expect(copyViolations([{ file: 'src/app/(app)/fulfilments/X.tsx', source: "import { RECEIVE } from '@/copy/purchasing';" }]).map((v) => v.file)).toEqual(['src/app/(app)/fulfilments/X.tsx']);
    expect(routeFolderViolations([...real, { file: 'src/app/(app)/fulfilments/X.tsx', source: "import { PickQueueList } from '../pick-queue/PickQueueList';" }]).map((v) => v.file)).toContain('src/app/(app)/fulfilments/X.tsx');
    expect(salesFamilyViolations([{ file: 'src/app/(app)/fulfilments/Ok.tsx', source: "import { serverRead } from '@/lib/bff/server/reads';\nimport { loadShipments } from '@/lib/sales/shipments';\nimport { SHIPMENTS_LIST } from '@/copy/sales';" }])).toEqual([]);
    // Sales S-3 (deviations RED L-7): the family list admits `problems` for lib/sales/wired.ts's sake (R8-4); the global pin
    // (PROBLEMS_IMPORTERS) still refuses any other sales file, so a sales component importing it stays red.
    expect(importViolations([{ file: 'src/components/sales/Z.tsx', source: "import { PLATFORM_REFUSAL } from '@/lib/api/problems';" }])).not.toEqual([]);
    expect(importViolations([{ file: 'src/lib/sales/wired.ts', source: "import { PLATFORM_REFUSAL } from '../api/problems';" }])).toEqual([]);
  });

  // 60 s kept, untimed: load stayed 5.3–12.0 through S-3's run phase, so S-3 went ahead unmeasured (FE-R18; 89 ms warm, 528 ms alone, load ~7, 2026-12-02).
  it('inward: no file outside the sales files reaches a lib/sales file; planted importers are red, an in-family one green', { timeout: 60_000 }, () => {
    const real = walk('src');
    expect(salesLibReachViolations(real)).toEqual([]);
    for (const file of ['src/app/bff/api/x/route.ts', 'src/app/(app)/items/AskX.tsx', 'src/app/(app)/X.tsx']) {
      expect(salesLibReachViolations([...real, { file, source: "import { loadPickQueue } from '@/lib/sales/load';" }]).map((v) => v.file), file).toEqual([file]);
    }
    expect(salesLibReachViolations([...real, { file: 'src/app/(app)/pick-queue/Ok.tsx', source: "import { loadPickQueue } from '@/lib/sales/load';" }])).toEqual([]);
    // Shipments F-1a test 6: the new folder is inside the sales files, so an importer there stays green.
    expect(salesLibReachViolations([...real, { file: 'src/app/(app)/fulfilments/Ok.tsx', source: "import { loadPickQueue } from '@/lib/sales/load';" }])).toEqual([]);
  });

  it('the BFF (final RED H-1): no BFF route reaches a sales file or a file naming a sales operation, the navigation map exempt and pinned', () => {
    const real = walk('src');
    expect(BFF_TOKEN_EXEMPT).toEqual(['src/lib/navigation.ts']);
    expect(bffSalesViolations(real)).toEqual([]);
    // Real-tree controls: the generic proxy is scanned; the navigation map is in the session route's closure (the
    // exemption is live, and it names ListPickQueueEntries); every exempt entry is reached by some BFF route.
    const bff = real.filter((f) => under(f.file, BFF_DIR));
    expect(bff.map((f) => f.file)).toContain('src/app/bff/api/[...path]/route.ts');
    const session = real.find((f) => f.file === 'src/app/bff/session/route.ts')!;
    expect([...reachableFrom(real, session)]).toContain('src/lib/navigation.ts');
    expect(real.find((f) => f.file === 'src/lib/navigation.ts')!.source).toMatch(/\bListPickQueueEntries\b/);
    for (const exempt of BFF_TOKEN_EXEMPT) expect(bff.some((r) => reachableFrom(real, r).has(exempt)), exempt).toBe(true);
    // Planted, each red: a route naming GetPickList; a lib/bff/server file naming it, reached from a route; GetPickList in
    // lib/routes.ts (reached, not exempt). Planted, green: ListPickQueueEntries in the navigation map.
    expect(bffSalesViolations([...real, { file: 'src/app/bff/pick/route.ts', source: "export const r = 'GetPickList';" }])).toEqual(['src/app/bff/pick/route.ts reaches src/app/bff/pick/route.ts, which names a sales operation']);
    const handlers = real.find((f) => f.file === 'src/lib/bff/server/handlers.ts')!;
    const viaServer = [...real, { file: 'src/lib/bff/server/pick.ts', source: "export const p = 'GetPickList';" }, { file: handlers.file, source: `${handlers.source}\nimport { p } from './pick';` }];
    expect(bffSalesViolations(viaServer)).toEqual(expect.arrayContaining([expect.stringContaining('reaches src/lib/bff/server/pick.ts, which names a sales operation')]));
    const routes = real.find((f) => f.file === 'src/lib/routes.ts')!;
    expect(bffSalesViolations([...real, { file: routes.file, source: `${routes.source}\n// GetPickList` }])).toEqual(expect.arrayContaining([expect.stringContaining('reaches src/lib/routes.ts, which names a sales operation')]));
    const nav = real.find((f) => f.file === 'src/lib/navigation.ts')!;
    expect(bffSalesViolations([...real, { file: nav.file, source: `${nav.source}\n// ListPickQueueEntries` }])).toEqual([]);
  });

  it('caches (R12-6 extended): no sales surface reaches a cache term; the two pages are force-dynamic; unstable_cache one hop away is red', () => {
    const real = walk('src');
    expect(salesClosureTermViolations(real, STOCK_CACHE_TERMS)).toEqual([]);
    for (const page of ['src/app/(app)/pick-queue/page.tsx', 'src/app/(app)/sales-orders/[id]/fulfil/page.tsx']) expect(real.find((f) => f.file === page)!.source, page).toMatch(/^export const dynamic = 'force-dynamic';$/m);
    const load = real.find((f) => f.file === SALES_LOAD_FILE)!;
    const hop = [...real, { file: 'src/lib/format/memo.ts', source: 'export const memo = unstable_cache;' }, { file: load.file, source: `${load.source}\nimport { memo } from '../format/memo';` }];
    expect(salesClosureTermViolations(hop, STOCK_CACHE_TERMS)).toEqual(expect.arrayContaining(['src/lib/sales/load.ts reaches src/lib/format/memo.ts: unstable_cache']));
  });

  it('export, download and print (R12-8 extended, SEC C-3a, final RED L-3): only the five registers reach a file, and nothing prints; each plant red, directly or one hop away', () => {
    const real = walk('src');
    expect(salesExportViolations(real)).toEqual([]);
    const list = real.find((f) => f.file === 'src/app/(app)/pick-queue/PickQueueList.tsx')!;
    for (const plant of ["export const j = 'CreateExport';", 'export const p = () => window.print();', 'export const q = () => globalThis.print();', 'export const r = () => print();', 'export const e = () => <a href="/x" download>Rows</a>;']) {
      expect(salesExportViolations([...real, { file: list.file, source: `${list.source}\n${plant}` }]).length, plant).toBeGreaterThan(0);
    }
    const load = real.find((f) => f.file === SALES_LOAD_FILE)!;
    const hop = [...real, { file: 'src/lib/format/printer.ts', source: 'export const go = () => window.print();' }, { file: load.file, source: `${load.source}\nimport { go } from '../format/printer';` }];
    expect(salesExportViolations(hop)).toEqual(expect.arrayContaining(['src/lib/sales/load.ts reaches src/lib/format/printer.ts: print']));
    // A method named print on another object, and the word in prose, are not the term.
    expect(salesExportViolations([...real, { file: list.file, source: `${list.source}\n// print this page\nexport const z = (d: { print: () => void }) => d.print();` }])).toEqual([]);
  });

  it('S-1 (csv-export-sec.md): ten named files reach the export folders and name no term; every other sales file is red', { timeout: 60_000 }, () => {
    const real = walk('src');
    const at = (file: string) => real.find((f) => f.file === file)!;
    const plus = (file: string, extra: string) => [...real.filter((f) => f.file !== file), { file, source: `${real.find((f) => f.file === file)?.source ?? ''}\n${extra}` }];
    const red = (files: readonly SourceFile[], file: string) => salesExportViolations(files).filter((v) => v.startsWith(`${file} `));
    // Exactly the ten, each a real sales file that is still a root of the scan and really reaches the button: none is idle.
    expect(SALES_REGISTER_FILES).toHaveLength(10);
    for (const f of SALES_REGISTER_FILES) {
      expect(isSalesSurface(f), f).toBe(true);
      expect([...reachableFrom(real, at(f))], f).toContain('src/lib/exports/save.ts');
    }
    // …and no other sales surface reaches either folder.
    expect(real.filter((f) => isSalesSurface(f.file) && !SALES_REGISTER_FILES.includes(f.file) && [...reachableFrom(real, f)].some(isExportFile)).map((f) => f.file)).toEqual([]);
    // Without the allowance the ten are red, so the rule is not vacuous.
    expect(new Set(salesClosureTermViolations(real, SALES_EXPORT_TEXT_TERMS).map((v) => v.split(' reaches ')[0]))).toEqual(new Set(SALES_REGISTER_FILES));

    // A register that names a term itself, or prints.
    const register = 'src/app/(app)/invoices/InvoicesList.tsx';
    for (const plant of ['// a Blob', "export const j = 'CreateExport';", 'export const u = URL.createObjectURL;', 'export const e = () => <a href="/x" download>Rows</a>;', 'export const p = () => window.print();']) {
      expect(red(plus(register, plant), register).length, plant).toBeGreaterThan(0);
    }
    expect(red(plus('src/app/(app)/invoices/page.tsx', 'export const p = () => window.print();'), 'src/app/(app)/invoices/page.tsx').length).toBeGreaterThan(0);
    // Printing from inside an export folder is no way round it: the registers reach it.
    expect(red(plus('src/lib/exports/save.ts', 'export const p = () => window.print();'), register)).toEqual([`${register} reaches src/lib/exports/save.ts: print`]);

    // The button from any other sales file: the pick queue, the fulfil page, a record page, the shared components, the lib,
    // and an eleventh file in a register's own folder.
    const button = "import { ExportButton } from '@/components/exports/ExportButton';\nexport const B = ExportButton;";
    for (const file of [
      'src/app/(app)/pick-queue/PickQueueList.tsx',
      'src/app/(app)/pick-queue/page.tsx',
      'src/app/(app)/sales-orders/[id]/fulfil/FulfilPage.tsx',
      'src/app/(app)/sales-orders/[id]/SalesOrderPage.tsx',
      'src/app/(app)/fulfilments/[id]/ShipmentPage.tsx',
      'src/app/(app)/sales-returns/[id]/ReturnPage.tsx',
      'src/app/(app)/invoices/[id]/InvoicePage.tsx',
      'src/app/(app)/credit-notes/[id]/CreditNotePage.tsx',
      'src/components/sales/FulfilForm.tsx',
      'src/lib/sales/results.ts',
      'src/app/(app)/invoices/Eleventh.tsx',
    ]) {
      const tree = plus(file, button);
      expect(red(tree, file).length, file).toBeGreaterThan(0);
      expect(salesFamilyViolations(tree).map((v) => v.file), file).toEqual([file]);
      expect(exportImportViolations(tree).map((v) => v.split(': ')[0]), file).toEqual([file]);
    }
    // Reaching the button through a register is no way round it either.
    expect(red(plus('src/app/(app)/invoices/Eleventh.tsx', "import { InvoicesList } from './InvoicesList';"), 'src/app/(app)/invoices/Eleventh.tsx').length).toBeGreaterThan(0);
  });

  it('the scan caches answer per file object, never per path, and the per-call term cache never crosses term sets', () => {
    const real = walk('src');
    const list = real.find((f) => f.file === 'src/app/(app)/pick-queue/PickQueueList.tsx')!;
    // Warm both caches with the real object, then ask about a planted copy at the same path: it gets its own answer.
    specifiersOf(list);
    downloadTerms(list);
    const copy = { file: list.file, source: `${list.source}\nimport { x } from '../x';\nexport const e = () => <a href="/x" download>Rows</a>;` };
    expect(specifiersOf(copy)).toContain('../x');
    expect(downloadTerms(copy)).toContain('a download attribute');
    // …and the real object's answers are unchanged by the copy (read back after it), and cannot be changed by a caller.
    expect(specifiersOf(list)).not.toContain('../x');
    expect(downloadTerms(list)).toEqual([]);
    expect(Object.isFrozen(specifiersOf(list))).toBe(true);
    expect(Object.isFrozen(downloadTerms(list))).toBe(true);
    // One tree under two term sets: the cache terms do not see the plant, the export terms do. A cache that ignored the
    // terms would answer the second call from the first.
    const printLine = 'export const p = () => window.print();';
    expect(STOCK_CACHE_TERMS.filter(([, pattern]) => pattern.test(printLine))).toEqual([]);
    const tree = [...real, { file: list.file, source: `${list.source}\n${printLine}` }];
    expect(salesClosureTermViolations(tree, STOCK_CACHE_TERMS).filter((v) => v.startsWith(`${list.file} reaches ${list.file}:`) && v.endsWith(': print'))).toEqual([]);
    expect(salesClosureTermViolations(tree, SALES_EXPORT_TEXT_TERMS)).toContain('src/app/(app)/pick-queue/PickQueueList.tsx reaches src/app/(app)/pick-queue/PickQueueList.tsx: print');
  });

  it('storage (SEC C-3b; final RED L-3, M-7): no storage term in a sales file; the closure pass allows only the pinned files', () => {
    const real = walk('src');
    expect(salesStorageViolations(real)).toEqual([]);
    // The allow-lists are exact against the real closure: each entry is reached and would be red without its entry.
    const closure = new Set(real.filter((f) => isSalesFile(f.file)).flatMap((f) => [...reachableFrom(real, f)]));
    for (const f of Object.keys(STORAGE_ALLOWED)) {
      expect(closure.has(f), `${f} is not in the sales closure: drop its STORAGE_ALLOWED entry`).toBe(true);
      expect(STORAGE_TERMS.some(([, p]) => p.test(real.find((x) => x.file === f)!.source)), `${f} names no storage term: drop its entry`).toBe(true);
    }
    // An entry whose reason says the term is in comments only is held to it: stripped of comments, the file names no term
    // (S-3 commit RED L-2).
    const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
    for (const [f, why] of Object.entries(STORAGE_ALLOWED)) {
      if (!/comments? only/.test(why)) continue;
      const code = stripComments(real.find((x) => x.file === f)!.source);
      expect(STORAGE_TERMS.filter(([, p]) => p.test(code)).map(([n]) => n), `${f}: a storage term outside a comment`).toEqual([]);
    }
    for (const f of Object.keys(MODULE_STATE_ALLOWED)) {
      expect(closure.has(f), `${f} is not in the sales closure: drop its MODULE_STATE_ALLOWED entry`).toBe(true);
      expect(topLevelNews(real.find((x) => x.file === f)!).some((n) => TOP_LEVEL_NEW_STATE.test(n.ctor) && !isReadonlyConstantShape(n)), `${f} holds no top-level new state: drop its entry`).toBe(true);
    }
    const list = real.find((f) => f.file === 'src/app/(app)/pick-queue/PickQueueList.tsx')!;
    for (const plant of ["localStorage.setItem('rows', '[]');", "sessionStorage.getItem('rows');", 'void caches;', 'document.cookie = "x";']) {
      expect(salesStorageViolations([...real, { file: list.file, source: `${list.source}\n${plant}` }]).length, plant).toBeGreaterThan(0);
    }
    const load = real.find((f) => f.file === SALES_LOAD_FILE)!;
    const withHelper = (source: string) => [...real, { file: 'src/lib/format/remember.ts', source }, { file: load.file, source: `${load.source}\nimport { r } from '../format/remember';` }];
    expect(salesStorageViolations(withHelper("export const r = (x: string) => localStorage.setItem('rows', x);"))).toContain('src/lib/sales/load.ts reaches src/lib/format/remember.ts: localStorage');
    expect(salesStorageViolations(withHelper('const rows = new Map();\nexport const r = rows;'))).toContain('src/lib/sales/load.ts reaches src/lib/format/remember.ts: a top-level new Map');
    expect(salesStorageViolations(withHelper("const KNOWN: ReadonlySet<string> = new Set(['a']);\nexport const r = KNOWN;"))).toEqual([]);
  });

  it('reachableFrom follows `import type` (final RED "Not verified", re-derived at build: the allow-lists above depend on it)', () => {
    const from = { file: 'src/lib/sales/t.ts', source: "import type { X } from '../format/y';\nexport type Z = X;" };
    expect([...reachableFrom([from, { file: 'src/lib/format/y.ts', source: 'export type X = string;' }], from)]).toEqual(['src/lib/format/y.ts']);
  });

  it('top-level state (final RED M-6): the real sales files hold none; each red plant is red, each green plant green', () => {
    const real = walk('src');
    expect(topLevelStateViolations(real)).toEqual([]);
    const at = (file: string, extra: string): SourceFile[] => [{ file, source: `${real.find((f) => f.file === file)?.source ?? ''}\n${extra}` }];
    const LOAD = SALES_LOAD_FILE;
    const LIST = 'src/app/(app)/pick-queue/PickQueueList.tsx';
    const red: [string, string][] = [
      [LOAD, 'const memo = new Map();'],
      [LIST, 'let rows: string[] = [];'],
      [LOAD, "const m: ReadonlyMap<string, string> = new Map(); export const f = () => (m as Map<string, string>).set('a', 'b');"],
      [LOAD, "const seen: Record<string, string> = {}; export const g = (id: string, u: string) => { seen[id] = u; };"],
      [LOAD, "const state = { rows: [] as string[] }; export const h = () => state.rows.push('a');"],
      [LOAD, 'const seen2: Record<string, string> = {}; export const i = (id: string) => { delete seen2[id]; };'],
      [LOAD, 'const seen3: Record<string, string> = {}; export const j = (id: string, u: string) => { seen3[id] ??= u; };'],
      [LOAD, 'const seen4: Record<string, string> = {}; export const k = (x: object) => Object.assign(seen4, x);'],
      [LOAD, 'const counter = { n: 0 }; export const l = () => { counter.n++; };'],
      [LOAD, "const SEEN = { a: 1 } as Record<string, number>; export const m2 = () => { const s = SEEN; s.b = 2; };"],
      [LIST, "export const n = () => { FULFIL_GATES_X.push('x'); };\nconst FULFIL_GATES_X: string[] = [];"],
    ];
    for (const [file, plant] of red) expect(topLevelStateViolations(at(file, plant)).length, plant).toBeGreaterThan(0);
    const green: [string, string][] = [
      [LOAD, "export const FULFIL_GATES_Y = ['GetPickList', 'GetItem'] as const;"],
      [LOAD, "const KNOWN: ReadonlySet<string> = new Set(['a']);"],
      ['src/app/(app)/sales-orders/[id]/fulfil/page.tsx', 'const unitsFor = cache(async (id: string) => id);'],
      [LOAD, "export function f() { const m = new Map<string, string>(); m.set('a', 'b'); return m; }"],
      [LOAD, "const UNIT_READS: number[] = [1];\nexport function g(UNIT_READS: number[]) { UNIT_READS.push(2); return UNIT_READS; }"],
    ];
    for (const [file, plant] of green) expect(topLevelStateViolations(at(file, plant)), plant).toEqual([]);
  });

  it('R14-3: the arrival carrier is imported only by client files; the built-page table matches the files on disk', () => {
    const real = walk('src');
    const importers = (files: readonly SourceFile[]) => files.filter((f) => specifiersOf(f).some((s) => targetOf(f.file, s).replace(/\.tsx?$/, '') === ARRIVAL_TARGET_FILE.replace(/\.ts$/, '')));
    // Sales S-2: the order page's Ship / Pick list link leaves the `order` target (a client file). Shipments F-1a (R15-5, test
    // 34d): the shipment page's Pick list link leaves the `shipment` target (a client file).
    // The shell takes only the check for a plain press from it, for a refused page's link.
    expect(importers(real).map((f) => f.file)).toEqual(['src/app/(app)/AppShell.tsx', 'src/app/(app)/fulfilments/[id]/ShipmentPage.tsx', 'src/app/(app)/pick-queue/PickQueueList.tsx', 'src/app/(app)/sales-orders/[id]/SalesOrderPage.tsx', 'src/app/(app)/sales-orders/[id]/fulfil/FulfilPage.tsx']);
    expect(importers(real).filter((f) => !isClientFile(f))).toEqual([]);
    expect(isClientFile(real.find((f) => f.file === ARRIVAL_TARGET_FILE)!)).toBe(true);
    const plantedServer = { file: 'src/app/(app)/pick-queue/page.tsx', source: "import { peekArrivalTarget } from '../arrivalTarget';\nexport default function P() { return null; }" };
    expect(importers([plantedServer]).filter((f) => !isClientFile(f)).map((f) => f.file)).toEqual(['src/app/(app)/pick-queue/page.tsx']);
    // Test 34d's plant: the shipment page's server file importing the carrier is red the same way.
    const plantedShipment = { file: 'src/app/(app)/fulfilments/[id]/page.tsx', source: "import { leaveArrivalTarget } from '../../arrivalTarget';\nexport default function P() { return null; }" };
    expect(importers([plantedShipment]).filter((f) => !isClientFile(f)).map((f) => f.file)).toEqual(['src/app/(app)/fulfilments/[id]/page.tsx']);
    // The closed table, held to disk (never read from the file system at run time).
    const table = real.find((f) => f.file === 'src/lib/sales/arrival.ts')!.source;
    expect(table).not.toMatch(/node:fs|readFileSync|existsSync/);
    const flag = (key: string) => new RegExp(`\\b${key}:\\s*(true|false)\\b`).exec(table)?.[1];
    expect(flag('order') === 'true').toBe(existsSync(path.join(ROOT, 'src/app/(app)/sales-orders/[id]/page.tsx')));
    expect(flag('shipment') === 'true').toBe(existsSync(path.join(ROOT, 'src/app/(app)/fulfilments/[id]/page.tsx')));
    expect(flag('order')).toBeDefined();
    expect(flag('shipment')).toBeDefined();
  });

  it('R14-4: no pick surface reaches the money helper (12 surfaces), the named surfaces exist, FulfilForm is owed with CreateFulfilment', () => {
    const real = walk('src');
    // S-1a: 9. S-1b: the fulfil folder's PickListParts.tsx and ShipPage.tsx, and the named FulfilForm.tsx → 12.
    expect(PICK_SURFACES(real).length).toBe(12);
    expect(existsSync(path.join(ROOT, FULFIL_FORM_FILE))).toBe(true);
    expect(existsSync(path.join(ROOT, SALES_LOAD_FILE))).toBe(true);
    expect(existsSync(path.join(ROOT, ARRIVAL_TARGET_FILE))).toBe(true);
    expect(moneyOnPick(real)).toEqual([]);
    expect(fulfilFormOwed(real)).toBe(false);
    const page = real.find((f) => f.file === 'src/app/(app)/sales-orders/[id]/fulfil/FulfilPage.tsx')!;
    expect([...reachableFrom(real, page)]).toEqual(expect.arrayContaining(['src/lib/format/quantity.ts', 'src/lib/sales/results.ts']));
    const planted = [
      ...real,
      { file: 'src/app/(app)/pick-queue/Direct.tsx', source: "import { renderMoney } from '@/lib/format/money';" },
      { file: 'src/components/sales/Cost.tsx', source: "import { renderMoney } from '@/lib/format/money';" },
      { file: 'src/app/(app)/sales-orders/[id]/fulfil/Hop.tsx', source: "import { Cost } from '@/components/sales/Cost';" },
      { file: 'src/lib/sales/costText.ts', source: "import { renderMoney } from '../format/money';" },
      { file: 'src/lib/sales/twoHop.ts', source: "import { x } from './costText';" },
      { file: SALES_LOAD_FILE, source: `${real.find((f) => f.file === SALES_LOAD_FILE)!.source}\nimport { y } from './twoHop';` },
    ];
    expect(moneyOnPick(planted).sort()).toEqual(expect.arrayContaining(['src/app/(app)/pick-queue/Direct.tsx', 'src/app/(app)/sales-orders/[id]/fulfil/Hop.tsx', SALES_LOAD_FILE]));
    // Planted on the tree without the form (S-1b added it): a write named with no form is owed; a form beside it is not.
    const formless = real.filter((f) => f.file !== FULFIL_FORM_FILE);
    expect(fulfilFormOwed([...formless, { file: 'src/lib/sales/wired.ts', source: "export const s = (caller: any) => caller.call('CreateFulfilment', {}, {});" }])).toBe(true);
    expect(fulfilFormOwed([...real, { file: 'src/lib/sales/wired.ts', source: "// CreateFulfilment" }, { file: FULFIL_FORM_FILE, source: '// CreateFulfilment' }])).toBe(false);
  });

  it('R15-3: no shipment surface reaches the money helper (14 surfaces); a direct import, a component hop and a two-hop are each red', () => {
    const real = walk('src');
    // F-1a: the six files of src/app/(app)/fulfilments and lib/sales/shipments.ts. Shipments F-1b (test 45′) moved this pin:
    // the order page's Shipments section joins (R15-3, F-1b half).
    expect(SHIPMENT_SURFACES(real).map((f) => f.file)).toEqual([
      'src/app/(app)/fulfilments/ShipmentStates.tsx',
      'src/app/(app)/fulfilments/ShipmentsList.tsx',
      // Invoices F-2b (R16-4, test 30′) moved this pin: the shipment page's Invoices section joins (8 → 9).
      'src/app/(app)/fulfilments/[id]/InvoicesSection.tsx',
      // Credit family F-3a (R17-3, test 8b) moved this pin: the shipment page's Returns section joins (9 → 10).
      'src/app/(app)/fulfilments/[id]/ReturnsSection.tsx',
      'src/app/(app)/fulfilments/[id]/ShipmentPage.tsx',
      'src/app/(app)/fulfilments/[id]/not-found.tsx',
      'src/app/(app)/fulfilments/[id]/page.tsx',
      // Credit family F-3b moved this pin: the Record return page's three files join (10 → 13).
      'src/app/(app)/fulfilments/[id]/return/RecordReturnPage.tsx',
      'src/app/(app)/fulfilments/[id]/return/not-found.tsx',
      'src/app/(app)/fulfilments/[id]/return/page.tsx',
      'src/app/(app)/fulfilments/page.tsx',
      // CSV export moved this pin: a shipment row's columns, out of the register's file (13 → 14).
      'src/app/(app)/fulfilments/shipmentColumns.tsx',
      SHIPMENTS_SECTION_FILE,
      SHIPMENTS_LIB_FILE,
    ]);
    expect(SHIPMENT_SURFACES(real).length).toBe(14);
    expect(moneyOnShipment(real)).toEqual([]);
    // Shipments F-1b test 45′: `renderMoney` imported in the section is red, for the section alone (nothing imports it but the
    // order page, which is not a shipment surface).
    const section = real.find((f) => f.file === SHIPMENTS_SECTION_FILE)!;
    expect(moneyOnShipment([...real.filter((f) => f.file !== section.file), { file: section.file, source: `${section.source}\nimport { renderMoney } from '@/lib/format/money';` }])).toEqual([section.file]);
    // Invoices F-2b test 30′ (R16-4): `renderMoney` imported in the shipment page's Invoices section is red for the section
    // and both pages above it; importing the register (which renders amounts) is red two hops away, and is also a route-folder
    // violation (invoices is outside the sales-orders/fulfilments family, R10-2).
    const invoicesSection = real.find((f) => f.file === 'src/app/(app)/fulfilments/[id]/InvoicesSection.tsx')!;
    const shipmentPageFiles = ['src/app/(app)/fulfilments/[id]/InvoicesSection.tsx', 'src/app/(app)/fulfilments/[id]/ShipmentPage.tsx', 'src/app/(app)/fulfilments/[id]/page.tsx'];
    const withSection = (extra: string) => [...real.filter((f) => f.file !== invoicesSection.file), { file: invoicesSection.file, source: `${invoicesSection.source}\n${extra}` }];
    expect(moneyOnShipment(withSection("import { renderMoney } from '@/lib/format/money';")).sort()).toEqual(shipmentPageFiles);
    const registerPlant = withSection("import { InvoicesList } from '../../invoices/InvoicesList';");
    expect(moneyOnShipment(registerPlant).sort()).toEqual(shipmentPageFiles);
    expect(routeFolderViolations(registerPlant).map((v) => v.file)).toEqual([invoicesSection.file]);
    // Credit family F-3a test 8b (R17-3 (b)): `renderMoney` in the shipment page's Returns section is red for the section and
    // both pages above it.
    const returnsSection = real.find((f) => f.file === 'src/app/(app)/fulfilments/[id]/ReturnsSection.tsx')!;
    expect(moneyOnShipment([...real.filter((f) => f.file !== returnsSection.file), { file: returnsSection.file, source: `${returnsSection.source}\nimport { renderMoney } from '@/lib/format/money';` }]).sort()).toEqual(['src/app/(app)/fulfilments/[id]/ReturnsSection.tsx', 'src/app/(app)/fulfilments/[id]/ShipmentPage.tsx', 'src/app/(app)/fulfilments/[id]/page.tsx']);
    const page = real.find((f) => f.file === 'src/app/(app)/fulfilments/[id]/ShipmentPage.tsx')!;
    const lib = real.find((f) => f.file === SHIPMENTS_LIB_FILE)!;
    // Positive control: the scan follows the page's imports (it reaches the quantity renderer through the shared component).
    expect([...reachableFrom(real, page)]).toEqual(expect.arrayContaining(['src/components/ui/SpokenQuantity.tsx', 'src/lib/format/quantity.ts']));
    const without = (...drop: string[]) => real.filter((f) => !drop.includes(f.file));
    expect(moneyOnShipment([...without(page.file), { file: page.file, source: `${page.source}\nimport { renderMoney } from '@/lib/format/money';` }]).sort()).toEqual([page.file.replace('ShipmentPage.tsx', 'page.tsx'), page.file].sort());
    expect(moneyOnShipment([...without(page.file), { file: 'src/components/sales/Cost.tsx', source: "import { renderMoney } from '@/lib/format/money';" }, { file: page.file, source: `${page.source}\nimport { Cost } from '@/components/sales/Cost';` }]).sort()).toEqual([page.file.replace('ShipmentPage.tsx', 'page.tsx'), page.file].sort());
    const twoHop = moneyOnShipment([
      ...without(lib.file),
      { file: 'src/lib/sales/costText.ts', source: "import { renderMoney } from '../format/money';" },
      { file: 'src/lib/sales/twoHop.ts', source: "import { x } from './costText';" },
      { file: lib.file, source: `${lib.source}\nimport { y } from './twoHop';` },
    ]);
    expect(twoHop).toEqual(expect.arrayContaining([lib.file, 'src/app/(app)/fulfilments/ShipmentsList.tsx', 'src/app/(app)/fulfilments/[id]/page.tsx']));
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// R10-8 sites (customers C-6: c6-delete-takeover-design.md Revision 1 — FINAL R1-3, as fixed by
// c6-delete-takeover-final-red.md M-1 and L-6): the registration pin that replaces R10-8's old trigger (d) "the next record
// page that copies `closeDelete`". Every record page that can delete through the shared dialog AND swap its view is listed
// in `R10_8_RECORD_PAGES` with the wired test that holds its R10-8 describe ("… its own re-read hides the record …"); the
// derived set is the files under `src/app/(app)/` whose source imports `@/components/records/DeleteDialog` and contains
// `setSwap(`. For each registered page:
// (1) the derived set equals the keys;
// (2) its mapped test file holds a `describe(` (never `describe.skip(` / `describe.only(`) whose title contains
//     "its own re-read hides the record";
// (3) that file holds no `.skip(`, `.only(` or `.todo(` anywhere (file-wide, stricter than "within that describe");
// (4) that file renders the page (`<` + its component name);
// (5) close shape: the page has exactly one line `const closeDelete = async (`, closed by the next line that is exactly
//     `  };`; its first statement is the literal `flushSync(() => setDeleting(false));`; its `deleted` block is the lines
//     strictly between the line `    if (deleted) {` and the next line that is exactly `    }`, and within that block only
//     `h1.current?.focus();`, `announce(`, `router.refresh();` and `return;` each occur, at strictly increasing first
//     offsets. A page missing either bound fails with the (d) message; it is never skipped;
// (6) anti-vacuity: the derived set holds `ItemPage.tsx`, and the describe regex and the import test each match a file.
// Limits (docblock, R1-3 item 5): the pin checks that the describe exists, not what it asserts. It is name- and
// literal-shaped: a page that swaps through another setter name, or renders its own delete dialog, is invisible to it. A Delete that navigates away without a swap is outside the derived
// set; its commit RED applies (d) by hand. Line-delete sites are not covered (S-4 carries its own R10-8 line describe).
// ---------------------------------------------------------------------------------------------------------------------

const R10_8_RECORD_PAGES = {
  'src/app/(app)/items/[id]/ItemPage.tsx': 'test/wired/item-delete.test.tsx',
  'src/app/(app)/warehouses/[id]/WarehousePage.tsx': 'test/wired/warehouse-delete.test.tsx',
  'src/app/(app)/suppliers/[id]/SupplierPage.tsx': 'test/wired/supplier-delete.test.tsx',
  'src/app/(app)/purchase-orders/[id]/PurchaseOrderPage.tsx': 'test/wired/purchase-order-delete.test.tsx',
  'src/app/(app)/customers/[id]/CustomerPage.tsx': 'test/wired/customer-delete.test.tsx',
  'src/app/(app)/sales-orders/[id]/SalesOrderPage.tsx': 'test/sales/sales-order-delete.test.tsx',
  'src/app/(app)/admin/roles/[id]/RolePage.tsx': 'test/wired/role-delete.test.tsx',
} as const;
const R10_8_DESCRIBE = /\bdescribe\(\s*(['"`])[^'"`]*its own re-read hides the record/;
const R10_8_IMPORT = /from\s+['"]@\/components\/records\/DeleteDialog['"]/;
const R10_8_MESSAGE =
  "R10-8 (d): before registering, check that this page's Delete close takes `closeDelete`'s `deleted` branch as it is (one `flushSync` close → h1 focus → announce → one refresh). If it does not, (d) fires: re-design from `c6-delete-takeover-design.md` §3, do not edit this pin.";
const R10_8_DELETED_ORDER = ['h1.current?.focus();', 'announce(', 'router.refresh();', 'return;'] as const;

/** The R10-8 derived set: record pages that import the shared Delete dialog and swap their view. */
const r10_8Derived = (files: readonly SourceFile[]): string[] => files.filter((f) => f.file.startsWith('src/app/(app)/') && R10_8_IMPORT.test(f.source) && f.source.includes('setSwap(')).map((f) => f.file);

/** Assertion (5): every breach of the close shape in one page's source (empty when it holds). */
function r10_8CloseShape(source: string): string[] {
  const lines = source.split('\n');
  const starts = lines.flatMap((l, i) => (l.trimStart().startsWith('const closeDelete = async (') ? [i] : []));
  if (starts.length !== 1) return [`${starts.length} \`const closeDelete = async (\` lines, not exactly one`];
  const start = starts[0]!;
  const end = lines.findIndex((l, i) => i > start && l === '  };');
  if (end < 0) return ['no line `  };` closes `closeDelete`'];
  const body = lines.slice(start + 1, end);
  const out: string[] = [];
  const first = body.find((l) => l.trim() !== '');
  if (first?.trim() !== 'flushSync(() => setDeleting(false));') out.push(`its first statement is not \`flushSync(() => setDeleting(false));\` (it is \`${first?.trim() ?? ''}\`)`);
  const open = body.findIndex((l) => l === '    if (deleted) {');
  const close = open < 0 ? -1 : body.findIndex((l, i) => i > open && l === '    }');
  if (open < 0 || close < 0) return [...out, 'no `    if (deleted) {` … `    }` block'];
  const block = body.slice(open + 1, close).join('\n');
  let last = -1;
  for (const token of R10_8_DELETED_ORDER) {
    const at = block.indexOf(token);
    if (at < 0) out.push(`its \`deleted\` block has no \`${token}\``);
    else if (at <= last) out.push(`its \`deleted\` block has \`${token}\` out of order (focus → announce → refresh → return)`);
    else last = at;
  }
  return out;
}

/** Assertions (1)–(5) over a tree and a registry: every breach, each with the file it is about. */
function r10_8Violations(files: readonly SourceFile[], registry: Readonly<Record<string, string>>): Violation[] {
  const v: Violation[] = [];
  const derived = r10_8Derived(files);
  for (const f of derived) if (!(f in registry)) v.push({ file: f, detail: `imports the shared DeleteDialog and calls setSwap( but is not in R10_8_RECORD_PAGES. ${R10_8_MESSAGE}` });
  for (const f of Object.keys(registry)) if (!derived.includes(f)) v.push({ file: f, detail: 'is in R10_8_RECORD_PAGES but no longer imports the shared DeleteDialog and calls setSwap(' });
  const byFile = new Map(files.map((f) => [f.file, f.source]));
  for (const [pageFile, testFile] of Object.entries(registry)) {
    const page = byFile.get(pageFile);
    const test = byFile.get(testFile);
    if (test === undefined) v.push({ file: testFile, detail: `the R10-8 test of ${pageFile} does not exist` });
    else {
      if (!R10_8_DESCRIBE.test(test)) v.push({ file: testFile, detail: "has no un-skipped `describe(` whose title holds \"its own re-read hides the record\"" });
      for (const m of ['.skip(', '.only(', '.todo(']) if (test.includes(m)) v.push({ file: testFile, detail: `holds \`${m}\`` });
      const component = path.posix.basename(pageFile, '.tsx');
      if (!test.includes(`<${component}`)) v.push({ file: testFile, detail: `does not render <${component}` });
    }
    if (page !== undefined) for (const b of r10_8CloseShape(page)) v.push({ file: pageFile, detail: `closeDelete: ${b}. ${R10_8_MESSAGE}` });
  }
  return v;
}

describe('architecture — R10-8 record-page delete close (customers C-6, R1-3)', () => {
  it('R10-8 sites: every record page that deletes and swaps is registered, has its describe, and keeps the close shape', () => {
    const real = [...walk('src'), ...walk('test')];
    // (6) anti-vacuity first: the derivation and the describe regex each find something real.
    expect(r10_8Derived(real)).toContain('src/app/(app)/items/[id]/ItemPage.tsx');
    expect(real.filter((f) => R10_8_DESCRIBE.test(f.source)).length).toBeGreaterThan(0);
    expect(real.filter((f) => R10_8_IMPORT.test(f.source)).length).toBeGreaterThan(0);
    // (1)–(5) on the real tree.
    expect(r10_8Violations(real, R10_8_RECORD_PAGES)).toEqual([]);
    expect([...r10_8Derived(real)].sort()).toEqual(Object.keys(R10_8_RECORD_PAGES).sort());

    // Planted controls, each red with its own breach (the guard is a pure function over {file, source}).
    const pageOk = [
      "import { DeleteDialog } from '@/components/records/DeleteDialog';",
      'export function P() {',
      "  const [swap, setSwap] = useState(null); setSwap('x');",
      '  const closeDelete = async ({ deleted }) => {',
      '    flushSync(() => setDeleting(false));',
      '    if (deleted) {',
      '      h1.current?.focus();',
      "      announce('After');",
      '      router.refresh();',
      '      return;',
      '    }',
      '    if (!reread) return;',
      '    h1.current?.focus();',
      '    router.refresh();',
      '  };',
      '}',
    ].join('\n');
    const testOk = "describe('Delete p — its own re-read hides the record (delete-swap, branch A1)', () => { render(<P />); });";
    const P = 'src/app/(app)/p/[id]/P.tsx';
    const T = 'test/wired/p-delete.test.tsx';
    const reg = { [P]: T };
    const run = (page: string, test: string, registry: Record<string, string> = reg) => r10_8Violations([{ file: P, source: page }, { file: T, source: test }], registry).map((x) => x.detail);
    expect(run(pageOk, testOk)).toEqual([]);
    // (1) unregistered (MC-P2's shape) and registered-but-not-derived.
    expect(run(pageOk, testOk, {})[0]).toMatch(/^imports the shared DeleteDialog and calls setSwap\( but is not in R10_8_RECORD_PAGES\. R10-8 \(d\)/);
    expect(run(pageOk.replace("setSwap('x')", "setView('x')"), testOk)).toEqual(['is in R10_8_RECORD_PAGES but no longer imports the shared DeleteDialog and calls setSwap(']);
    // (2) the title gone (MC-P1) / (2)+(3) skipped (MC-P4) / (3) a `.todo(` elsewhere / (4) the page not rendered.
    expect(run(pageOk, testOk.replace('its own re-read hides the record', 'its re-read'))).toEqual(["has no un-skipped `describe(` whose title holds \"its own re-read hides the record\""]);
    expect(run(pageOk, testOk.replace('describe(', 'describe.skip('))).toEqual(["has no un-skipped `describe(` whose title holds \"its own re-read hides the record\"", 'holds `.skip(`']);
    expect(run(pageOk, `${testOk}\nit.todo('x');`)).toEqual(['holds `.todo(`']);
    expect(run(pageOk, testOk.replace('<P />', '<Q />'))).toEqual(['does not render <P']);
    // (5) the close made plain (MC-0's shape), refresh before announce (MC-P3), the deleted branch's return dropped (MC-P5,
    // final RED M-1: the next line `    if (!reread) return;` must not satisfy it), and a missing bound.
    const close = (bad: string) => run(bad, testOk).map((d) => d.replace(` ${R10_8_MESSAGE}`, ''));
    expect(close(pageOk.replace('    flushSync(() => setDeleting(false));', '    setDeleting(false);'))).toEqual(['closeDelete: its first statement is not `flushSync(() => setDeleting(false));` (it is `setDeleting(false);`).']);
    expect(close(pageOk.replace("      announce('After');\n      router.refresh();", "      router.refresh();\n      announce('After');"))).toEqual(['closeDelete: its `deleted` block has `router.refresh();` out of order (focus → announce → refresh → return).']);
    expect(close(pageOk.replace('      return;\n    }', '    }'))).toEqual(['closeDelete: its `deleted` block has no `return;`.']);
    expect(close(pageOk.replace('  };\n}', '}'))).toEqual(['closeDelete: no line `  };` closes `closeDelete`.']);
    expect(close(pageOk.replace('  const closeDelete = async ({ deleted }) => {', '  const settle = async ({ deleted }) => {'))).toEqual(['closeDelete: 0 `const closeDelete = async (` lines, not exactly one.']);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// BK-7 (docs/design/bk7-bk36/confirms.md F-3; recommendation.md Revision 1 FINAL item 10; Principle 2 — the client never
// decides margin): the served `margin_side` renders ONE row's tag and nothing else. The role's warning is the served
// `margin_exposure`, whose every-`.view` exemption no set of sides can express, so no code may combine the sides of several
// permissions into a verdict. Fail-closed over the forms a name-keyed scan can see: every place `src` names the field is one
// of the three forms below, and every other syntactic form is red.
//   (a) the one `PropertySignature` of the type, in src/lib/api/permissions.ts;
//   (b) data: an object-literal `margin_side: 'cost' | 'sale' | 'none'` (the fixture copy), never a computed value;
//   (c) the one read, `permission.margin_side`, inside the non-exported one-parameter `marginTag` of
//       components/permissions/PermissionGroup.tsx, on that parameter.
// `marginTag` is called exactly twice (the box rows and the read list, N-BK7-1), each as `const <tag> = marginTag(<row>)`
// inside a `.map(` callback, on that callback's first parameter. `<tag>` is used there only (tag-commit-red.md M-2):
//   - as `<tag> !== null` / `<tag> === null` that is the condition of a `?:` whose two branches are JSX or `null`, or the
//     condition of the FIRST element of the `describedBy` array literal (`<tag> !== null ? <id> : null`);
//   - as a JSX child `{<tag>}` of an intrinsic (lower-case) element, so no component can collect it.
// The tag sentences (`MARGIN_TAGS`) are declared in copy/permissionLabels.ts, imported only by PermissionGroup.tsx and read
// only inside `marginTag`. A string or JSX text holding `margin_side` (`p['margin_side']`, `wireEnum('Permission',
// 'margin_side')`), a destructuring, a JSX attribute or any non-TS file under src naming it is red. src/generated is not
// scanned (G-2 holds how it is read).
// NOT COVERED — static limits of a name-keyed scan (tag-commit-red.md M-3): a field name built at run time
// (`p['margin' + '_side']`, a template literal `` `margin_${'side'}` ``); reading every value of a permission without naming
// the field (`Object.values(p)`, `Object.entries(p)`, `JSON.stringify(p).includes('"cost"')`); and a verdict read back from
// the DOM (`querySelectorAll('[id$="-side"]')`). The behavioural backstop is test/permissions/PermissionChecklist.test.tsx
// ("the every-.view exemption…" and "the banner follows the served flag, never the tags…"), which covers the checklist's
// banner only; a verdict elsewhere (people page, role picker) would rest on review.
// ---------------------------------------------------------------------------------------------------------------------
const MARGIN_SIDE = 'margin_side';
const MARGIN_SIDE_TYPE_FILE = 'src/lib/api/permissions.ts';
const MARGIN_TAG_FILE = 'src/components/permissions/PermissionGroup.tsx';
const MARGIN_TAG_READER = 'marginTag';
const MARGIN_TAG_COPY = 'MARGIN_TAGS';
const MARGIN_TAG_COPY_FILE = 'src/copy/permissionLabels.ts';
const SERVED_MARGIN_SIDES: ReadonlySet<string> = new Set(['cost', 'sale', 'none']);
/** The text a file must hold to be parsed by the scan: one of the three names, or an escape that may spell one. */
const MARGIN_SIDE_PREFILTER = /margin_side|marginTag|MARGIN_TAGS|\\u|\\x/;

interface MarginSideCensus {
  signature: number;
  data: number;
  read: number;
  call: number;
  copyRead: number;
}

const enclosingFunction = (node: ts.Node): ts.SignatureDeclaration | undefined => {
  for (let n = node.parent; n !== undefined; n = n.parent) if (ts.isFunctionLike(n)) return n;
  return undefined;
};
const isMarginTagReader = (fn: ts.Node | undefined): fn is ts.FunctionDeclaration =>
  fn !== undefined && ts.isFunctionDeclaration(fn) && fn.name?.text === MARGIN_TAG_READER;
const firstParameterName = (fn: ts.SignatureDeclaration): string | null => {
  const first = fn.parameters[0];
  return first !== undefined && ts.isIdentifier(first.name) ? first.name.text : null;
};

/** The row-render callback a reader call must sit in: an arrow passed first to `.map(`, whose first parameter is `arg`. */
function inRowRenderCallback(call: ts.CallExpression): ts.ArrowFunction | null {
  const fn = enclosingFunction(call);
  if (fn === undefined || !ts.isArrowFunction(fn)) return null;
  const outer = fn.parent;
  if (!ts.isCallExpression(outer) || outer.arguments[0] !== fn) return null;
  if (!ts.isPropertyAccessExpression(outer.expression) || outer.expression.name.text !== 'map') return null;
  return fn;
}

const unparen = (n: ts.Expression): ts.Expression => (ts.isParenthesizedExpression(n) ? unparen(n.expression) : n);
const isJsxOrNull = (n: ts.Expression): boolean => {
  const e = unparen(n);
  return ts.isJsxElement(e) || ts.isJsxSelfClosingElement(e) || ts.isJsxFragment(e) || e.kind === ts.SyntaxKind.NullKeyword;
};
/** `<tag> !== null ? <id> : null` as element 0 of an array literal inside the initializer of `const describedBy`. */
function isDescribedByHead(cond: ts.ConditionalExpression): boolean {
  const arr = cond.parent;
  if (!ts.isArrayLiteralExpression(arr) || arr.elements[0] !== cond) return false;
  if (!ts.isIdentifier(unparen(cond.whenTrue)) || unparen(cond.whenFalse).kind !== ts.SyntaxKind.NullKeyword) return false;
  for (let n: ts.Node = arr; n.parent !== undefined; n = n.parent) {
    if (ts.isVariableDeclaration(n.parent)) return ts.isIdentifier(n.parent.name) && n.parent.name.text === 'describedBy' && n.parent.initializer === n;
    if (ts.isBlock(n.parent) || ts.isFunctionLike(n.parent)) return false;
  }
  return false;
}

/** Every use of the tag variable in the callback renders it (tag-commit-red.md M-2); nothing counts or forwards it. */
function tagUsesAreRenderOnly(callback: ts.ArrowFunction, name: string, decl: ts.Identifier): string[] {
  const out: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && node.text === name && node !== decl) {
      const p = node.parent;
      let ok = false;
      if (
        ts.isBinaryExpression(p) &&
        (p.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken || p.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken) &&
        (p.left === node ? p.right : p.left).kind === ts.SyntaxKind.NullKeyword
      ) {
        const cond = p.parent;
        ok = ts.isConditionalExpression(cond) && cond.condition === p && ((isJsxOrNull(cond.whenTrue) && isJsxOrNull(cond.whenFalse)) || isDescribedByHead(cond));
      } else if (ts.isJsxExpression(p) && p.expression === node) {
        const el = p.parent;
        ok = ts.isJsxElement(el) && ts.isIdentifier(el.openingElement.tagName) && /^[a-z]/.test(el.openingElement.tagName.text);
      }
      // The context shown: the null-check's parent for a comparison, else the node using the tag.
      if (!ok) out.push(`the tag \`${name}\` is used other than to render it (in \`${(ts.isBinaryExpression(p) ? p.parent : p).getText()}\`)`);
    }
    ts.forEachChild(node, visit);
  };
  visit(callback.body);
  return out;
}

function marginSideScan(files: readonly SourceFile[], entries: readonly DiskEntry[]): { violations: string[]; census: MarginSideCensus } {
  const out: string[] = [];
  const census: MarginSideCensus = { signature: 0, data: 0, read: 0, call: 0, copyRead: 0 };
  for (const e of entries) {
    const tsSource = /\.(ts|tsx)$/.test(e.file) && !e.file.endsWith('.d.ts');
    if (e.source !== null && !tsSource && !under(e.file, 'src/generated') && e.source.includes(MARGIN_SIDE)) out.push(`${e.file}: a non-TypeScript file names ${MARGIN_SIDE}`);
  }
  for (const sf of files) {
    if (!under(sf.file, 'src') || under(sf.file, 'src/generated')) continue;
    // Every check below keys on one of these three names appearing in the source text (an identifier, a string or JSX text
    // holding it), so a file naming none of them cannot produce a violation or a census entry: skip it unparsed. This keeps
    // the 21 planted scans inside vitest's 5 s limit (measured: walking every src tree 20 times took >5 s). TypeScript decodes
    // `\u` and `\x` escapes in identifiers and strings (`p['margin\x5fside']` is read as `margin_side`) though the raw text
    // never spells the name, so a file holding either escape is parsed too (tag-commit-red.md D5-L1).
    if (!MARGIN_SIDE_PREFILTER.test(sf.source)) continue;
    const bad = (node: ts.Node, detail: string) => out.push(`${sf.file}:${parse(sf).getLineAndCharacterOfPosition(node.getStart()).line + 1}: ${detail}`);
    const visit = (node: ts.Node) => {
      if ((ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) || ts.isJsxText(node)) && node.text.includes(MARGIN_SIDE)) {
        bad(node, `a string names ${MARGIN_SIDE}`);
      } else if (ts.isIdentifier(node) && node.text === MARGIN_SIDE) {
        const p = node.parent;
        if (ts.isPropertySignature(p) && p.name === node) {
          if (sf.file === MARGIN_SIDE_TYPE_FILE) census.signature += 1;
          else bad(node, `${MARGIN_SIDE} is declared outside ${MARGIN_SIDE_TYPE_FILE}`);
        } else if (ts.isPropertyAssignment(p) && p.name === node) {
          if (ts.isStringLiteral(p.initializer) && SERVED_MARGIN_SIDES.has(p.initializer.text)) census.data += 1;
          else bad(node, `${MARGIN_SIDE} is given a computed value (only a served literal is data)`);
        } else if (ts.isPropertyAccessExpression(p) && p.name === node) {
          const fn = enclosingFunction(p);
          const param = fn !== undefined ? firstParameterName(fn) : null;
          if (sf.file === MARGIN_TAG_FILE && isMarginTagReader(fn) && fn.parameters.length === 1 && ts.isIdentifier(p.expression) && p.expression.text === param) census.read += 1;
          else bad(node, `${MARGIN_SIDE} is read outside ${MARGIN_TAG_READER}(permission) in ${MARGIN_TAG_FILE}`);
        } else {
          bad(node, `${MARGIN_SIDE} appears in a form the rule does not allow (${ts.SyntaxKind[p.kind]})`);
        }
      } else if (ts.isIdentifier(node) && node.text === MARGIN_TAG_READER) {
        const p = node.parent;
        if (ts.isFunctionDeclaration(p) && p.name === node) {
          const exported = p.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false;
          if (sf.file !== MARGIN_TAG_FILE || exported || p.parameters.length !== 1) bad(node, `${MARGIN_TAG_READER} is declared outside ${MARGIN_TAG_FILE}, exported, or not on exactly one permission`);
        } else if (ts.isCallExpression(p) && p.expression === node) {
          const callback = inRowRenderCallback(p);
          const arg = p.arguments[0];
          const decl = ts.isVariableDeclaration(p.parent) && p.parent.initializer === p && ts.isIdentifier(p.parent.name) ? p.parent.name : null;
          if (sf.file !== MARGIN_TAG_FILE || callback === null || p.arguments.length !== 1 || arg === undefined || !ts.isIdentifier(arg) || arg.text !== firstParameterName(callback) || decl === null) {
            bad(node, `${MARGIN_TAG_READER} is called other than as \`const <tag> = ${MARGIN_TAG_READER}(<row>)\` in the rows' .map( callback`);
          } else {
            census.call += 1;
            for (const d of tagUsesAreRenderOnly(callback, decl.text, decl)) bad(node, d);
          }
        } else {
          bad(node, `${MARGIN_TAG_READER} is referenced other than by its declaration or a call (${ts.SyntaxKind[p.kind]})`);
        }
      } else if (ts.isIdentifier(node) && node.text === MARGIN_TAG_COPY) {
        const p = node.parent;
        const declared = ts.isVariableDeclaration(p) && p.name === node && sf.file === MARGIN_TAG_COPY_FILE;
        const imported = ts.isImportSpecifier(p) && sf.file === MARGIN_TAG_FILE;
        const readInReader = sf.file === MARGIN_TAG_FILE && isMarginTagReader(enclosingFunction(node)) && ts.isElementAccessExpression(p) && p.expression === node;
        if (readInReader) census.copyRead += 1;
        else if (!declared && !imported) bad(node, `${MARGIN_TAG_COPY} is used outside ${MARGIN_TAG_READER}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(parse(sf));
  }
  for (const [key, want] of [['signature', 1], ['read', 1], ['call', 2], ['copyRead', 1]] as const) {
    if (census[key] !== want) out.push(`census: ${census[key]} ${key} site(s) of ${MARGIN_SIDE}, not exactly ${want}`);
  }
  return { violations: out.sort(), census };
}

describe('architecture — BK-7: the margin side renders one row’s tag, never a verdict (confirms.md F-3)', () => {
  it('the real tree: one type member, one read in marginTag, two render calls, and the fixture’s data — nothing else', () => {
    const { violations, census } = marginSideScan(walk('src'), ALL_SRC_ENTRIES);
    expect(violations).toEqual([]);
    // Not an empty domain: the fixture names the side of every one of its 65 permissions (64 + UNLABELLED_PERMISSION), and the
    // two calls are the box rows and the read list (N-BK7-1).
    expect(census).toEqual({ signature: 1, data: 65, read: 1, call: 2, copyRead: 1 });
  });

  // 21 planted controls in 12 numbered groups.
  it('planted controls: every way of combining sides, or reading one elsewhere, is red', () => {
    const real = walk('src');
    const group = real.find((f) => f.file === MARGIN_TAG_FILE)!;
    const withGroup = (from: string, to: string) => {
      expect(group.source.split(from).length - 1, from).toBe(1);
      return real.map((f) => (f === group ? { file: f.file, source: f.source.replace(from, to) } : f));
    };
    const plus = (extra: SourceFile) => [...real, extra];
    const scan = (files: SourceFile[], entries: readonly DiskEntry[] = ALL_SRC_ENTRIES) => marginSideScan(files, entries).violations;
    // A leading newline anchors the indent: the read list's line (14 spaces) contains the box row's 10-space text.
    const ROW = '\n          const tag = marginTag(p);';
    const READ_ROW = '\n              const tag = marginTag(p);';
    const BUILT_IN = "  const builtIn = mode === 'built-in';";
    const rendered = /the tag `tag` is used other than to render it/;
    const called = /is called other than as `const <tag> = marginTag\(<row>\)`/;

    // (1) a verdict in lib: some() over sides.
    expect(scan(plus({ file: 'src/lib/roles/sides.ts', source: "import type { Permission } from '@/lib/api/permissions';\nexport const anyCost = (ps: Permission[]) => ps.some((p) => p.margin_side === 'cost');" }))).toEqual([
      `src/lib/roles/sides.ts:2: ${MARGIN_SIDE} is read outside ${MARGIN_TAG_READER}(permission) in ${MARGIN_TAG_FILE}`,
    ]);
    // (2) destructuring, (3) a string key, (4) a computed data value.
    expect(scan(plus({ file: 'src/lib/x.ts', source: 'export const f = ({ margin_side }: { margin_side: string }) => margin_side;' })).some((v) => v.startsWith('src/lib/x.ts:1:'))).toBe(true);
    expect(scan(plus({ file: 'src/lib/x.ts', source: "export const f = (p: Record<string, string>) => p['margin_side'];" }))).toEqual([`src/lib/x.ts:1: a string names ${MARGIN_SIDE}`]);
    expect(scan(plus({ file: 'src/lib/x.ts', source: "const s = 'cost';\nexport const p = { margin_side: s };" }))).toEqual([`src/lib/x.ts:2: ${MARGIN_SIDE} is given a computed value (only a served literal is data)`]);
    // (5) the served enum read from the contract, (6) a non-TS file.
    expect(scan(plus({ file: 'src/lib/x.ts', source: "import { wireEnum } from '@/lib/bff/surface';\nexport const s = wireEnum('Permission', 'margin_side');" }))).toEqual([`src/lib/x.ts:2: a string names ${MARGIN_SIDE}`]);
    expect(scan(real, [...ALL_SRC_ENTRIES, { file: 'src/lib/x.mjs', source: 'export const f = (p) => p.margin_side;', link: false, dir: false }])).toEqual([`src/lib/x.mjs: a non-TypeScript file names ${MARGIN_SIDE}`]);
    // (7) a second read inside marginTag, on another value (matched by text, not by line: tag-commit-red.md L-2).
    expect(scan(withGroup('  const side = permission.margin_side;', '  const side = permission.margin_side;\n  const other = ({} as Permission).margin_side;'))).toEqual([
      expect.stringMatching(new RegExp(`^${MARGIN_TAG_FILE}:\\d+: ${MARGIN_SIDE} is read outside ${MARGIN_TAG_READER}\\(permission\\) in `)),
    ]);
    // (8) the group combining tags: some() over the reader, map(marginTag), a third call in a .map(, an argument that is
    // not the row.
    expect(scan(withGroup(BUILT_IN, `${BUILT_IN}\n  const both = permissions.some((p) => marginTag(p) !== null);`))).toEqual([expect.stringMatching(called)]);
    expect(scan(withGroup(BUILT_IN, `${BUILT_IN}\n  const tags = permissions.map(marginTag);`))).toEqual([
      expect.stringMatching(/marginTag is referenced other than by its declaration or a call \(CallExpression\)$/),
    ]);
    expect(scan(withGroup(BUILT_IN, `${BUILT_IN}\n  const tagged = permissions.map((q) => {\n    const t = marginTag(q);\n    return t;\n  });`))).toEqual([
      `census: 3 call site(s) of ${MARGIN_SIDE}, not exactly 2`,
      expect.stringMatching(/the tag `t` is used other than to render it \(in `return t;`\)$/),
    ]);
    expect(scan(withGroup(ROW, '\n          const tag = marginTag(permissions[0]!);'))).toEqual([`census: 1 call site(s) of ${MARGIN_SIDE}, not exactly 2`, expect.stringMatching(called)]);
    // (9) the tag forwarded or counted (tag-commit-red.md M-2): pushed, a null-check pushed, a null-check counted, a
    // null-check passed as a prop, the tag a child of a component, and the read list's tag pushed.
    expect(scan(withGroup(ROW, `${ROW}\n          seen.push(tag);`))).toEqual([expect.stringMatching(rendered)]);
    expect(scan(withGroup(ROW, `${ROW}\n          seen.push(tag !== null);`))).toEqual([expect.stringMatching(rendered)]);
    expect(scan(withGroup(ROW, `${ROW}\n          if (tag !== null) taggedHeld += 1;`))).toEqual([expect.stringMatching(rendered)]);
    expect(scan(withGroup('                describedBy={describedBy}\n              />', '                describedBy={describedBy}\n                data-tagged={tag !== null}\n              />'))).toEqual([expect.stringMatching(rendered)]);
    expect(scan(withGroup('<span id={tagId} className={styles.sideTag}>\n                  {tag}\n                </span>', '<Collector id={tagId}>\n                  {tag}\n                </Collector>'))).toEqual([expect.stringMatching(rendered)]);
    expect(scan(withGroup(READ_ROW, `${READ_ROW}\n              seen.push(tag);`))).toEqual([expect.stringMatching(rendered)]);
    // (10) the reader exported, or the tag copy read outside it.
    expect(scan(withGroup('function marginTag(', 'export function marginTag('))).toEqual([expect.stringMatching(/marginTag is declared outside .*, exported, or not on exactly one permission$/)]);
    expect(scan(plus({ file: 'src/components/roles/T.tsx', source: "import { MARGIN_TAGS } from '@/copy/permissionLabels';\nexport const t = MARGIN_TAGS.cost;" }))).toEqual([
      `src/components/roles/T.tsx:1: ${MARGIN_TAG_COPY} is used outside ${MARGIN_TAG_READER}`,
      `src/components/roles/T.tsx:2: ${MARGIN_TAG_COPY} is used outside ${MARGIN_TAG_READER}`,
    ]);
    // (11) the read removed (the reader typed its own rule): fail-closed on the census.
    expect(scan(withGroup("  return side === 'none' ? null : MARGIN_TAGS[side];", '  return null;'))).toEqual(expect.arrayContaining([`census: 0 copyRead site(s) of ${MARGIN_SIDE}, not exactly 1`]));
    // (12) an escaped spelling (tag-commit-red.md D5-L1): the raw text never names the field, but TypeScript reads the
    // string as `margin_side`, so the prefilter must not skip the file.
    expect(scan(plus({ file: 'src/lib/x.ts', source: "export const f = (p: { [k: string]: string }) => p['margin\\x5fside'];" }))).toEqual([`src/lib/x.ts:1: a string names ${MARGIN_SIDE}`]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Invoices F-2a (f2-fe-lead-design.md §9 tests 5, 8′, 8b; Revision 16 R16-1 and R16-3 as proposed, ARCH writes the final
// wording). `src/app/(app)/invoices/` is a sales route folder (SALES_ROUTE_DIRS, GROUP_OF_FOLDER, R14-1's file list, above) and
// forms no ROUTE_FAMILIES entry with `fulfilments/`. Every invoice amount renders through `renderMoney`; `lib/sales/invoices.ts`
// never reaches the money helper. No invoice file names a pick-route token, so PICK_PIN does not move.
// ---------------------------------------------------------------------------------------------------------------------

const INVOICES_ROUTE_DIR = 'src/app/(app)/invoices';
const INVOICES_LIB_FILE = 'src/lib/sales/invoices.ts';
/** The served invoice amounts (`Invoice`, `InvoiceLine`): each must reach the screen only as `renderMoney`'s first argument. */
/** `amountCredited` is the payment actions' own copy of `amount_credited` (FE-R32): held to the same rule, so renaming is no way out. */
const INVOICE_AMOUNT_FIELD = /^(?:total_amount|amount_due|amount_credited|amountCredited|unit_price|amount_billed)$/;
/** The one non-rendering use admitted: the zero test that decides whether a credit is shown (a condition, never a sum). */
const AMOUNT_TESTS: readonly string[] = ['isZeroAmount'];

/**
 * Test 8′ (R16-3): in the invoices route files, every property access named like an invoice amount is the first argument of a
 * `renderMoney(…)` call, the argument of an admitted zero test, or `amount_credited` as the first argument of FE-R30's
 * `useCreditedRead`, or that same credited total as an argument of FE-R32's `creditMoved`. **Name-shaped**, so a destructured or renamed field (`const { total_amount: t } = invoice`) evades it; the wired tests that pin each rendered amount's text are the evidence.
 */
function rawInvoiceAmounts(files: readonly SourceFile[]): string[] {
  const out: string[] = [];
  for (const sf of files.filter((f) => under(f.file, INVOICES_ROUTE_DIR))) {
    const visit = (node: ts.Node) => {
      if (ts.isPropertyAccessExpression(node) && INVOICE_AMOUNT_FIELD.test(node.name.text)) {
        const call = node.parent;
        const callee = call !== undefined && ts.isCallExpression(call) && ts.isIdentifier(call.expression) ? call.expression.text : null;
        const ok =
          (callee === 'renderMoney' && (call as ts.CallExpression).arguments[0] === node) ||
          (callee !== null && AMOUNT_TESTS.includes(callee)) ||
          // FE-R30: the hook compares the credited total with the one a reading goes with. Only that field, only as the first argument: it returns its second.
          (callee === 'useCreditedRead' && node.name.text === 'amount_credited' && (call as ts.CallExpression).arguments[0] === node) ||
          // FE-R32: whether a credit was issued meanwhile. Only the credited total, which it compares as text; it answers a boolean.
          (callee === 'creditMoved' && /^amount_?credited$/i.test(node.name.text));
        if (!ok) out.push(`${sf.file}: ${node.getText(node.getSourceFile())}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(parse(sf));
  }
  return out;
}
const moneyOnInvoiceLib = (files: readonly SourceFile[]) => files.filter((f) => f.file === INVOICES_LIB_FILE && reachableFrom(files, f).has(MONEY)).map((f) => f.file);

describe('architecture — invoices F-2a: the family, the money scope and the pick-route tokens', () => {
  it('5 — invoices/ is a sales route folder and a sales copy group, in no ROUTE_FAMILIES entry; each planted edge is red with its check', () => {
    const real = walk('src');
    expect(SALES_ROUTE_DIRS).toContain(INVOICES_ROUTE_DIR);
    expect(GROUP_OF_FOLDER.invoices).toBe('sales');
    expect(ROUTE_FAMILIES.some((family) => family.includes('invoices'))).toBe(false);
    // Plant: an invoices file importing from purchase-orders/ (another family's route folder) is red.
    expect(routeFolderViolations([...real, { file: 'src/app/(app)/invoices/X.tsx', source: "import { PurchaseOrdersList } from '../purchase-orders/PurchaseOrdersList';" }]).map((v) => v.file)).toContain('src/app/(app)/invoices/X.tsx');
    // Plant: invoices/ and fulfilments/ form no family, so importing the shipments list from invoices/ is red.
    expect(routeFolderViolations([...real, { file: 'src/app/(app)/invoices/Y.tsx', source: "import { shipmentColumns } from '../fulfilments/shipmentColumns';" }]).map((v) => v.file)).toContain('src/app/(app)/invoices/Y.tsx');
    // Plants: another family's lib, the BFF client and another family's copy, each red with its own check.
    expect(salesFamilyViolations([{ file: 'src/app/(app)/invoices/Z.tsx', source: "import { loadReceipts } from '@/lib/purchasing/load';" }]).map((v) => v.file)).toEqual(['src/app/(app)/invoices/Z.tsx']);
    expect(salesFamilyViolations([{ file: 'src/app/(app)/invoices/page.tsx', source: "import { apiFetch } from '@/lib/bff/server/apiClient';" }]).map((v) => v.file)).toEqual(['src/app/(app)/invoices/page.tsx']);
    expect(copyViolations([{ file: 'src/app/(app)/invoices/W.tsx', source: "import { RECEIVE } from '@/copy/purchasing';" }]).map((v) => v.file)).toEqual(['src/app/(app)/invoices/W.tsx']);
    // Green: the server transport, the invoice reads and the sales copy.
    expect(salesFamilyViolations([{ file: 'src/app/(app)/invoices/Ok.tsx', source: "import { serverRead } from '@/lib/bff/server/reads';\nimport { loadInvoices } from '@/lib/sales/invoices';\nimport { INVOICES_LIST } from '@/copy/sales';" }])).toEqual([]);
  });

  it('8′ — every invoice amount in the invoices route files reaches the screen through renderMoney (name-shaped scan; positive control)', () => {
    const real = walk('src');
    const files = real.filter((f) => under(f.file, INVOICES_ROUTE_DIR));
    expect(files.map((f) => f.file)).toEqual(expect.arrayContaining(['src/app/(app)/invoices/InvoicesList.tsx', 'src/app/(app)/invoices/[id]/InvoicePage.tsx']));
    // Positive control: the real pages do render amounts through renderMoney (the scan reads real amount accesses).
    expect(files.some((f) => /renderMoney\(\w+\.total_amount/.test(f.source))).toBe(true);
    expect(rawInvoiceAmounts(real)).toEqual([]);
    // Plant: a raw total in the page's JSX is red.
    const page = real.find((f) => f.file === 'src/app/(app)/invoices/[id]/InvoicePage.tsx')!;
    const planted = { file: page.file, source: page.source.replace('<dd>{renderMoney(invoice.total_amount, invoice.currency_code)}</dd>', '<dd>{invoice.total_amount}</dd>') };
    expect(planted.source).not.toBe(page.source);
    expect(rawInvoiceAmounts([...real.filter((f) => f.file !== page.file), planted])).toEqual(['src/app/(app)/invoices/[id]/InvoicePage.tsx: invoice.total_amount']);
    // Plant: a register cell returning the served amount due as text is red (not JSX, still raw).
    expect(rawInvoiceAmounts([{ file: 'src/app/(app)/invoices/X.tsx', source: 'export const cell = (i: { amount_due: string }) => i.amount_due;' }])).toEqual(['src/app/(app)/invoices/X.tsx: i.amount_due']);
    // Green: renderMoney's first argument, and the admitted zero test.
    expect(rawInvoiceAmounts([{ file: 'src/app/(app)/invoices/Ok.tsx', source: "import { renderMoney } from '@/lib/format/money';\nexport const a = (i: { unit_price: string; amount_credited: string }) => [renderMoney(i.unit_price, 'GBP'), isZeroAmount(i.amount_credited)];" }])).toEqual([]);
    // FE-R30: `useCreditedRead` takes the credited total first, and no other amount anywhere (it hands its second argument back).
    const hookCall = (args: string) => rawInvoiceAmounts([{ file: 'src/app/(app)/invoices/H.tsx', source: `export const h = (i: Invoice) => useCreditedRead(${args});` }]);
    expect(hookCall('i.total_amount, a, b')).toEqual(['src/app/(app)/invoices/H.tsx: i.total_amount']);
    expect(hookCall('i.amount_credited, i.amount_due, b')).toEqual(['src/app/(app)/invoices/H.tsx: i.amount_due']);
    expect(hookCall('a, i.amount_credited, b')).toEqual(['src/app/(app)/invoices/H.tsx: i.amount_credited']);
    expect(hookCall('i.amount_credited, a, b')).toEqual([]);
    // FE-R32: `creditMoved` takes the credited total only; a bare read of it, under either name, stays red.
    const compared = (expression: string) => rawInvoiceAmounts([{ file: 'src/app/(app)/invoices/M.tsx', source: `export const m = (i: Invoice, r: Result, x: string) => ${expression};` }]);
    expect(compared('creditMoved(i.amount_due, x)')).toEqual(['src/app/(app)/invoices/M.tsx: i.amount_due']);
    expect(compared('creditMoved(x, i.total_amount)')).toEqual(['src/app/(app)/invoices/M.tsx: i.total_amount']);
    expect(compared('i.amount_credited')).toEqual(['src/app/(app)/invoices/M.tsx: i.amount_credited']);
    expect(compared('i.amount_credited !== x')).toEqual(['src/app/(app)/invoices/M.tsx: i.amount_credited']);
    expect(compared('r.amountCredited')).toEqual(['src/app/(app)/invoices/M.tsx: r.amountCredited']);
    expect(compared('creditMoved(i.amount_credited, r.amountCredited)')).toEqual([]);
  });

  it('8b — lib/sales/invoices.ts never reaches lib/format/money; a planted import is red', () => {
    const real = walk('src');
    expect(real.some((f) => f.file === INVOICES_LIB_FILE)).toBe(true);
    expect(moneyOnInvoiceLib(real)).toEqual([]);
    const lib = real.find((f) => f.file === INVOICES_LIB_FILE)!;
    expect(moneyOnInvoiceLib([...real.filter((f) => f.file !== lib.file), { file: lib.file, source: `${lib.source}\nimport { renderMoney } from '../format/money';` }])).toEqual([INVOICES_LIB_FILE]);
  });

  it('no invoice file names a pick-route token, so the pick pin does not move (§7)', () => {
    const files = walk('src').filter((f) => under(f.file, INVOICES_ROUTE_DIR) || f.file === INVOICES_LIB_FILE);
    // Credit family F-3c (AC-6) moved this pin: invoices/[id]/CreditNotesSection.tsx joins (7 → 8).
    // Credit without a return moved it: the page's three files under invoices/[id]/credit/ join (8 → 11).
    expect(files.length).toBe(11);
    expect(files.filter((f) => /\b(?:CreateFulfilment|GetPickList)\b/.test(f.source)).map((f) => f.file)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Credit family F-3a (f3-fe-lead-design.md §9 tests 5, 8, 46; Revision 17 R17-1 and R17-3 as confirmed by ARCH). The returns
// route folder `src/app/(app)/sales-returns/` is a sales route folder (SALES_ROUTE_DIRS, GROUP_OF_FOLDER, R14-1's file list,
// above) and forms no ROUTE_FAMILIES entry. Every return surface is money-free: the RETURN_SURFACES literal list (the folder
// plus lib/sales/returns.ts) reaches lib/format/money by no import chain. No return file names a pick-route token.
// ---------------------------------------------------------------------------------------------------------------------

const RETURNS_ROUTE_DIR = 'src/app/(app)/sales-returns';
const RETURNS_LIB_FILE = 'src/lib/sales/returns.ts';
const RETURN_SURFACES = (files: readonly SourceFile[]) => files.filter((f) => under(f.file, RETURNS_ROUTE_DIR) || f.file === RETURNS_LIB_FILE);
const moneyOnReturn = (files: readonly SourceFile[]) => RETURN_SURFACES(files).filter((f) => reachableFrom(files, f).has(MONEY)).map((f) => f.file);

describe('architecture — credit family F-3a: the family, the money-free return surfaces and the pick-route tokens', () => {
  it('5 — sales-returns/ is a sales route folder and a sales copy group, in no ROUTE_FAMILIES entry; each planted edge is red with its check', () => {
    const real = walk('src');
    expect(SALES_ROUTE_DIRS).toContain(RETURNS_ROUTE_DIR);
    // Credit family F-3c (R17-1) moved this pin: credit-notes/ joins (5 → 6).
    expect(SALES_ROUTE_DIRS).toHaveLength(6);
    expect(GROUP_OF_FOLDER['sales-returns']).toBe('sales');
    expect(ROUTE_FAMILIES.some((family) => family.includes('sales-returns'))).toBe(false);
    // Plant: a sales-returns file importing from invoices/ (no family joins them) is red.
    expect(routeFolderViolations([...real, { file: 'src/app/(app)/sales-returns/X.tsx', source: "import { InvoicesList } from '../invoices/InvoicesList';" }]).map((v) => v.file)).toContain('src/app/(app)/sales-returns/X.tsx');
    // Plant: a sales-returns file importing the shipment page's section is red.
    expect(routeFolderViolations([...real, { file: 'src/app/(app)/sales-returns/Y.tsx', source: "import { ReturnsSection } from '../fulfilments/[id]/ReturnsSection';" }]).map((v) => v.file)).toContain('src/app/(app)/sales-returns/Y.tsx');
    // Plants: another family's lib and copy, each red with its own check.
    expect(salesFamilyViolations([{ file: 'src/app/(app)/sales-returns/Z.tsx', source: "import { loadReceipts } from '@/lib/purchasing/load';" }]).map((v) => v.file)).toEqual(['src/app/(app)/sales-returns/Z.tsx']);
    expect(copyViolations([{ file: 'src/app/(app)/sales-returns/W.tsx', source: "import { RECEIVE } from '@/copy/purchasing';" }]).map((v) => v.file)).toEqual(['src/app/(app)/sales-returns/W.tsx']);
    // Green: the server transport, the return reads and the sales copy.
    expect(salesFamilyViolations([{ file: 'src/app/(app)/sales-returns/Ok.tsx', source: "import { serverRead } from '@/lib/bff/server/reads';\nimport { loadReturns } from '@/lib/sales/returns';\nimport { SALES_RETURNS_LIST } from '@/copy/sales';" }])).toEqual([]);
  });

  it('8 — no return surface reaches lib/format/money (R17-3); a direct import and a two-hop are each red', () => {
    const real = walk('src');
    expect(RETURN_SURFACES(real).map((f) => f.file)).toEqual([
      'src/app/(app)/sales-returns/ReturnStates.tsx',
      'src/app/(app)/sales-returns/SalesReturnsList.tsx',
      // Credit family F-3c (R-7): the return page's Credit notes section joins the return surfaces (7 → 8; R17-3 (c)).
      'src/app/(app)/sales-returns/[id]/ReturnCreditNotesSection.tsx',
      'src/app/(app)/sales-returns/[id]/ReturnPage.tsx',
      'src/app/(app)/sales-returns/[id]/not-found.tsx',
      'src/app/(app)/sales-returns/[id]/page.tsx',
      'src/app/(app)/sales-returns/page.tsx',
      RETURNS_LIB_FILE,
    ]);
    expect(moneyOnReturn(real)).toEqual([]);
    // Plant: renderMoney imported in the return page is red.
    const page = real.find((f) => f.file === 'src/app/(app)/sales-returns/[id]/ReturnPage.tsx')!;
    const planted = { file: page.file, source: `${page.source}\nimport { renderMoney } from '@/lib/format/money';` };
    // (Its server page imports it, so the page is red too: the walk is transitive.)
    expect(moneyOnReturn([...real.filter((f) => f.file !== page.file), planted])).toEqual(['src/app/(app)/sales-returns/[id]/page.tsx', page.file]);
    // Plant: a two-hop through a new helper file in the folder is red for the importer too.
    const hop = { file: 'src/app/(app)/sales-returns/Hop.tsx', source: "import { renderMoney } from '@/lib/format/money';\nexport const m = renderMoney;" };
    const list = real.find((f) => f.file === 'src/app/(app)/sales-returns/SalesReturnsList.tsx')!;
    const viaHop = { file: list.file, source: `${list.source}\nimport { m } from './Hop';` };
    expect(moneyOnReturn([...real.filter((f) => f.file !== list.file), hop, viaHop])).toEqual(expect.arrayContaining([list.file, hop.file]));
    // Plant: the library reaching money is red.
    const lib = real.find((f) => f.file === RETURNS_LIB_FILE)!;
    expect(moneyOnReturn([...real.filter((f) => f.file !== lib.file), { file: lib.file, source: `${lib.source}\nimport { renderMoney } from '../format/money';` }])).toContain(RETURNS_LIB_FILE);
  });

  it('46 — no return file names a pick-route token, so the pick pin does not move (§7)', () => {
    const files = walk('src').filter((f) => under(f.file, RETURNS_ROUTE_DIR) || f.file === RETURNS_LIB_FILE || f.file === 'src/app/(app)/fulfilments/[id]/ReturnsSection.tsx');
    // Credit family F-3c moved this pin: sales-returns/[id]/ReturnCreditNotesSection.tsx joins (8 → 9).
    expect(files.length).toBe(9);
    expect(files.filter((f) => /\b(?:CreateFulfilment|GetPickList)\b/.test(f.source)).map((f) => f.file)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Credit family F-3c (f3-fe-lead-design.md §9 tests 5, 8, 46 for the credit notes; Revision 17 R17-1, R17-2 as corrected by
// AC-7, R17-3 (c)). The credit-notes route folder `src/app/(app)/credit-notes/` is a sales route folder (SALES_ROUTE_DIRS,
// GROUP_OF_FOLDER, R14-1's file list, above) and forms no ROUTE_FAMILIES entry. It is a money surface: every credit-note amount
// in it reaches the screen only as `renderMoney`'s first argument (its own name-shaped scan; R16-3's covers invoices/ only),
// while `lib/sales/creditNotes.ts` never reaches the money helper. No F-3c file names a pick-route token or the stock read.
// ---------------------------------------------------------------------------------------------------------------------

const CREDIT_NOTES_ROUTE_DIR = 'src/app/(app)/credit-notes';
const CREDIT_NOTES_LIB_FILE = 'src/lib/sales/creditNotes.ts';
const INVOICE_CREDIT_NOTES_SECTION = 'src/app/(app)/invoices/[id]/CreditNotesSection.tsx';
const RETURN_CREDIT_NOTES_SECTION = 'src/app/(app)/sales-returns/[id]/ReturnCreditNotesSection.tsx';
/** The served credit-note amounts (`CreditNote.total_amount`, `CreditNote.lines[].amount`), AC-7. */
const CREDIT_AMOUNT_FIELD = /^(?:total_amount|amount)$/;

/**
 * AC-7: in the credit-notes route files, every property access named like a credit-note amount is the first argument of a
 * `renderMoney(…)` call. **Name-shaped**, so a destructured or renamed field evades it; the wired tests that pin each rendered
 * amount's text are the evidence.
 */
function rawCreditAmounts(files: readonly SourceFile[]): string[] {
  const out: string[] = [];
  for (const sf of files.filter((f) => under(f.file, CREDIT_NOTES_ROUTE_DIR))) {
    const visit = (node: ts.Node) => {
      if (ts.isPropertyAccessExpression(node) && CREDIT_AMOUNT_FIELD.test(node.name.text)) {
        const call = node.parent;
        const ok = call !== undefined && ts.isCallExpression(call) && ts.isIdentifier(call.expression) && call.expression.text === 'renderMoney' && call.arguments[0] === node;
        if (!ok) out.push(`${sf.file}: ${node.getText(node.getSourceFile())}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(parse(sf));
  }
  return out;
}
const moneyOnCreditNotesLib = (files: readonly SourceFile[]) => files.filter((f) => f.file === CREDIT_NOTES_LIB_FILE && reachableFrom(files, f).has(MONEY)).map((f) => f.file);

describe('architecture — credit family F-3c: the family, the credit-note money scope and the pick-route tokens', () => {
  it('5 — credit-notes/ is a sales route folder and a sales copy group, in no ROUTE_FAMILIES entry; each planted edge is red with its check', () => {
    const real = walk('src');
    expect(SALES_ROUTE_DIRS).toContain(CREDIT_NOTES_ROUTE_DIR);
    expect(GROUP_OF_FOLDER['credit-notes']).toBe('sales');
    expect(ROUTE_FAMILIES.some((family) => family.includes('credit-notes'))).toBe(false);
    // Plant (R17-1): a credit-notes file importing from sales-returns/ (no family joins them) is red.
    expect(routeFolderViolations([...real, { file: 'src/app/(app)/credit-notes/X.tsx', source: "import { SalesReturnsList } from '../sales-returns/SalesReturnsList';" }]).map((v) => v.file)).toContain('src/app/(app)/credit-notes/X.tsx');
    // Plant: a credit-notes file importing the invoice page's section is red.
    expect(routeFolderViolations([...real, { file: 'src/app/(app)/credit-notes/Y.tsx', source: "import { CreditNotesSection } from '../invoices/[id]/CreditNotesSection';" }]).map((v) => v.file)).toContain('src/app/(app)/credit-notes/Y.tsx');
    // Plants: another family's lib and copy, each red with its own check.
    expect(salesFamilyViolations([{ file: 'src/app/(app)/credit-notes/Z.tsx', source: "import { loadReceipts } from '@/lib/purchasing/load';" }]).map((v) => v.file)).toEqual(['src/app/(app)/credit-notes/Z.tsx']);
    expect(copyViolations([{ file: 'src/app/(app)/credit-notes/W.tsx', source: "import { RECEIVE } from '@/copy/purchasing';" }]).map((v) => v.file)).toEqual(['src/app/(app)/credit-notes/W.tsx']);
    // Green: the server transport, the credit-note reads, the money helper and the sales copy.
    expect(salesFamilyViolations([{ file: 'src/app/(app)/credit-notes/Ok.tsx', source: "import { serverRead } from '@/lib/bff/server/reads';\nimport { loadCreditNotes } from '@/lib/sales/creditNotes';\nimport { renderMoney } from '@/lib/format/money';\nimport { CREDIT_NOTES_LIST } from '@/copy/sales';" }])).toEqual([]);
  });

  it('8 — every credit-note amount in the credit-notes route files reaches the screen through renderMoney (AC-7; positive control)', () => {
    const real = walk('src');
    const files = real.filter((f) => under(f.file, CREDIT_NOTES_ROUTE_DIR));
    expect(files.map((f) => f.file)).toEqual(expect.arrayContaining(['src/app/(app)/credit-notes/CreditNotesList.tsx', 'src/app/(app)/credit-notes/[id]/CreditNotePage.tsx']));
    // Positive control: the real files do render both amounts through renderMoney.
    expect(files.some((f) => /renderMoney\(\w+\.total_amount/.test(f.source))).toBe(true);
    expect(files.some((f) => /renderMoney\(\w+\.amount,/.test(f.source))).toBe(true);
    expect(rawCreditAmounts(real)).toEqual([]);
    // Plant (AC-7): a credit-note line `amount` rendered without renderMoney is red.
    const page = real.find((f) => f.file === 'src/app/(app)/credit-notes/[id]/CreditNotePage.tsx')!;
    const planted = { file: page.file, source: page.source.replace('<td>{renderMoney(l.amount, creditNote.currency_code)}</td>', '<td>{l.amount}</td>') };
    expect(planted.source).not.toBe(page.source);
    expect(rawCreditAmounts([...real.filter((f) => f.file !== page.file), planted])).toEqual(['src/app/(app)/credit-notes/[id]/CreditNotePage.tsx: l.amount']);
    // Plant: the register's total as a bare cell is red.
    expect(rawCreditAmounts([{ file: 'src/app/(app)/credit-notes/X.tsx', source: 'export const cell = (c: { total_amount: string }) => c.total_amount;' }])).toEqual(['src/app/(app)/credit-notes/X.tsx: c.total_amount']);
    // Green: renderMoney's first argument.
    expect(rawCreditAmounts([{ file: 'src/app/(app)/credit-notes/Ok.tsx', source: "import { renderMoney } from '@/lib/format/money';\nexport const a = (c: { total_amount: string }) => renderMoney(c.total_amount, 'GBP');" }])).toEqual([]);
    // The invoice page's section is under R16-3's scan (invoices/): its total goes through renderMoney there too.
    expect(rawInvoiceAmounts(real.filter((f) => f.file === INVOICE_CREDIT_NOTES_SECTION))).toEqual([]);
    expect(real.find((f) => f.file === INVOICE_CREDIT_NOTES_SECTION)!.source).toMatch(/renderMoney\(c\.total_amount, c\.currency_code\)/);
  });

  it('8b — lib/sales/creditNotes.ts never reaches lib/format/money (R17-2); a planted import is red', () => {
    const real = walk('src');
    expect(real.some((f) => f.file === CREDIT_NOTES_LIB_FILE)).toBe(true);
    expect(moneyOnCreditNotesLib(real)).toEqual([]);
    const lib = real.find((f) => f.file === CREDIT_NOTES_LIB_FILE)!;
    expect(moneyOnCreditNotesLib([...real.filter((f) => f.file !== lib.file), { file: lib.file, source: `${lib.source}\nimport { renderMoney } from '../format/money';` }])).toEqual([CREDIT_NOTES_LIB_FILE]);
  });

  it('8c — the return page’s Credit notes section is a return surface and reaches no money (R17-3 (c)); a planted import is red', () => {
    const real = walk('src');
    expect(RETURN_SURFACES(real).map((f) => f.file)).toContain(RETURN_CREDIT_NOTES_SECTION);
    expect(moneyOnReturn(real)).toEqual([]);
    const section = real.find((f) => f.file === RETURN_CREDIT_NOTES_SECTION)!;
    expect(moneyOnReturn([...real.filter((f) => f.file !== section.file), { file: section.file, source: `${section.source}\nimport { renderMoney } from '@/lib/format/money';` }])).toEqual(expect.arrayContaining([section.file]));
  });

  it('46 — no F-3c file names a pick-route token or the stock read, comments included (§7; AC-3, AC-10)', () => {
    const files = walk('src').filter((f) => under(f.file, CREDIT_NOTES_ROUTE_DIR) || f.file === CREDIT_NOTES_LIB_FILE || f.file === INVOICE_CREDIT_NOTES_SECTION || f.file === RETURN_CREDIT_NOTES_SECTION);
    expect(files.length).toBe(9);
    expect(files.filter((f) => /\b(?:CreateFulfilment|GetPickList|ListStockLevels)\b|\/api\/v1\/stock\b/.test(f.source)).map((f) => f.file)).toEqual([]);
  });
});

// Credit family F-3d: the R17-2 importer pin (build/f3c-ux-arch-confirm.md, owed Low "in F-3d"). The full-row credit-note
// readers in lib/sales/creditNotes.ts (each carries `total_amount`, `amount` or `currency_code`) are imported only from the
// credit-notes route dir, the invoice page dir and lib/sales/returns.ts (which cuts each row to {id, number, reason, issuedAt},
// R17-3 (c)). ARCH's draft also admitted lib/sales/wired.ts for R17-4's re-read; as built, Issue credit note's re-read goes
// through returns.ts `loadReturnCreditNotes` (money-free), so wired.ts is NOT admitted: stricter than the draft (TO CONFIRM ARCH).
// The reader list is literal; it is re-derived when creditNotes.ts gains an export (the export list is pinned beside it).
// `creditNotesQuery` (CSV export) is not a reader: it builds the address of the read and returns no row, so it stays outside.
// Stated limit: a re-export (`export … from`) or a dynamic `import()` evades the scan (none today; review check).
const CREDIT_NOTE_FULL_ROW_READERS = ['readCreditNotesPage', 'loadCreditNotes', 'loadCreditNote', 'loadInvoiceCreditNotes', 'toInvoiceCreditNoteRow'] as const;
const CREDIT_NOTE_READER_HOMES = (file: string): boolean => file.startsWith('src/app/(app)/credit-notes/') || file.startsWith('src/app/(app)/invoices/[id]/') || file === 'src/lib/sales/returns.ts';
function creditNoteReaderImports(sf: SourceFile): string[] {
  const { file } = sf;
  const out: string[] = [];
  for (const st of parse(sf).statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier)) continue;
    const spec = st.moduleSpecifier.text;
    const resolved = spec.startsWith('@/') ? `src/${spec.slice(2)}` : spec.startsWith('.') ? path.posix.normalize(path.posix.join(path.posix.dirname(file), spec)) : spec;
    if (resolved !== 'src/lib/sales/creditNotes') continue;
    const named = st.importClause?.namedBindings;
    if (named === undefined) continue;
    if (ts.isNamespaceImport(named)) out.push('* as namespace');
    else for (const el of named.elements) if ((CREDIT_NOTE_FULL_ROW_READERS as readonly string[]).includes((el.propertyName ?? el.name).text)) out.push((el.propertyName ?? el.name).text);
  }
  return out;
}
const creditNoteReaderOffenders = (files: readonly SourceFile[]): string[] =>
  files.filter((f) => !CREDIT_NOTE_READER_HOMES(f.file)).flatMap((f) => creditNoteReaderImports(f).map((name) => `${f.file}: ${name}`));

describe('architecture — credit family F-3d: R17-2 importer pin (the full-row credit-note readers stay on the two money surfaces)', () => {
  it('the readers are the pinned list, and no file outside their homes imports one', () => {
    const lib = walk('src/lib/sales').find((f) => f.file === 'src/lib/sales/creditNotes.ts')!;
    const exported = [...lib.source.matchAll(/^export (?:async )?(?:function|const) (\w+)/gm)].map((m) => m[1]);
    // Re-derive CREDIT_NOTE_FULL_ROW_READERS when this list moves.
    expect(exported).toEqual(['CREDIT_NOTES_LIST_GATE', 'CREDIT_NOTE_GATES', 'CREDIT_REASONS', 'creditReasonKey', 'isCreditNote', 'readCreditNotesPage', 'creditNotesQuery', 'loadCreditNotes', 'loadCreditNote', 'toInvoiceCreditNoteRow', 'loadInvoiceCreditNotes']);
    expect(creditNoteReaderOffenders(walk('src'))).toEqual([]);
    // The homes really import them (no vacuous pass).
    expect(walk('src').filter((f) => CREDIT_NOTE_READER_HOMES(f.file) && creditNoteReaderImports(f).length > 0).length).toBeGreaterThanOrEqual(3);
  });
  it('planted: loadCreditNotes imported into a sales-orders or customers file, or into wired.ts, is named (plant → red)', () => {
    const plants: SourceFile[] = [
      { ...walk('src').find((f) => f.file === 'src/app/(app)/sales-orders/SalesOrdersList.tsx')!, source: "import { loadCreditNotes } from '@/lib/sales/creditNotes';\n" },
      { ...walk('src').find((f) => f.file.startsWith('src/app/(app)/customers/'))!, source: "import { type CreditNotesLoad, loadCreditNote as x } from '@/lib/sales/creditNotes';\n" },
      { ...walk('src').find((f) => f.file === 'src/lib/sales/wired.ts')!, source: "import * as cn from './creditNotes';\n" },
    ];
    expect(creditNoteReaderOffenders(plants)).toEqual([`${plants[0]!.file}: loadCreditNotes`, `${plants[1]!.file}: loadCreditNote`, `${plants[2]!.file}: * as namespace`]);
    // Money-free names stay outside the pin.
    expect(creditNoteReaderOffenders([{ ...plants[0]!, source: "import { CREDIT_NOTE_GATES, creditReasonKey } from '@/lib/sales/creditNotes';\n" }])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Stock ST-3c-1 (stock-st3c-design.md Revision 1 §2.2, final RED L-8; ARCH TO CONFIRM): the stock storage rule. No stock
// file names a storage term, and only `lib/stock/pendingMoves.ts` reaches the per-tab store (`lib/bff/tabStore.ts`). It keeps
// the pending moves (with the figure each was started with and the quantities sent) and the last outcome's figures, never a
// row (commit RED L-5).
// ---------------------------------------------------------------------------------------------------------------------

const TAB_STORE_MODULE = 'src/lib/bff/tabStore';
const TAB_STORE_USERS: readonly string[] = ['src/lib/stock/pendingMoves.ts'];
/** Commit RED L-7: every importer of the tab store in the whole tree, by name: the pending moves, and the shell's sign-out clear. */
const TAB_STORE_IMPORTERS: readonly string[] = ['src/app/(app)/AppShell.tsx', 'src/lib/stock/pendingMoves.ts'];
const tabStoreImporters = (files: readonly SourceFile[]) =>
  files.filter((sf) => specifiersOf(sf).some((spec) => targetOf(sf.file, spec).replace(/\.tsx?$/, '') === TAB_STORE_MODULE)).map((sf) => sf.file).sort();

function stockStorageViolations(files: readonly SourceFile[]): string[] {
  const out: string[] = [];
  for (const sf of files) {
    if (!isStockFile(sf.file)) continue;
    for (const [name, pattern] of STORAGE_TERMS) if (pattern.test(sf.source)) out.push(`${sf.file}: ${name}`);
    for (const spec of specifiersOf(sf)) {
      if (targetOf(sf.file, spec).replace(/\.tsx?$/, '') === TAB_STORE_MODULE && !TAB_STORE_USERS.includes(sf.file)) out.push(`${sf.file}: imports the tab store`);
    }
  }
  return out;
}

/**
 * Stock ST-3c-1b (stock-st3c-roles-recommendation.md Revision 1 item 7 (iii), (iv); roles final RED item 7): the second pass,
 * over the stock files' closure (the sales rule's shape, final RED M-7 there). A non-stock file reached from a stock file, outside
 * `src/generated/`, may name a storage term only if listed here, and may hold a top-level `new Map/Set/WeakMap/WeakSet` (other
 * than the ReadonlySet/ReadonlyMap constant shape) only if listed. Both lists are exact, re-derived from the real closure, each
 * entry with its reason, and checked both ways.
 */
const STOCK_STORAGE_ALLOWED: Readonly<Record<string, string>> = {
  'src/lib/bff/tabStore.ts': 'the per-tab store itself: sessionStorage under erp.tab. only (pending moves and the last outcome, never a row)',
  'src/app/(app)/BffProvider.tsx': 'keeps the session marker in sessionStorage (one value, not rows)',
  'src/lib/bff/apiCall.ts': 'names sessionStorage in comments only',
};
const STOCK_MODULE_STATE_ALLOWED: Readonly<Record<string, string>> = {
  'src/lib/bff/tabStore.ts': 'the fallback for refused storage; every access guarded on the server (roles review item 4)',
  'src/lib/format/dates.ts': 'a formatter memo keyed by zone and form; holds no row',
  'src/lib/bff/server/session.ts': 'a WeakMap keyed per request object (TOKENS); server only, holds no row',
  'src/lib/bff/server/origin.ts': 'a WeakSet keyed per request object (OWN); server only, holds no row',
};

/** Item 7 (iv) in the stock files themselves: no top-level `new Map/Set/WeakMap/WeakSet` but the readonly constant shape. */
function stockModuleStateViolations(files: readonly SourceFile[]): string[] {
  const out: string[] = [];
  for (const sf of files) {
    if (!isStockFile(sf.file)) continue;
    for (const n of topLevelNews(sf)) if (TOP_LEVEL_NEW_STATE.test(n.ctor) && !isReadonlyConstantShape(n)) out.push(`${sf.file}: a top-level new ${n.ctor}`);
  }
  return out;
}

function stockClosureViolations(files: readonly SourceFile[]): string[] {
  const byFile = new Map(files.map((f) => [f.file, f] as const));
  const out = new Set<string>();
  for (const sf of files.filter((f) => isStockFile(f.file))) {
    for (const f of reachableFrom(files, sf)) {
      if (isStockFile(f) || under(f, 'src/generated')) continue;
      const target = byFile.get(f);
      if (target === undefined) continue;
      if (!Object.hasOwn(STOCK_STORAGE_ALLOWED, f)) for (const [name, pattern] of STORAGE_TERMS) if (pattern.test(target.source)) out.add(`${sf.file} reaches ${f}: ${name}`);
      if (!Object.hasOwn(STOCK_MODULE_STATE_ALLOWED, f)) for (const n of topLevelNews(target)) if (TOP_LEVEL_NEW_STATE.test(n.ctor) && !isReadonlyConstantShape(n)) out.add(`${sf.file} reaches ${f}: a top-level new ${n.ctor}`);
    }
  }
  return [...out].sort();
}

describe('architecture — stock ST-3c-1: only pendingMoves.ts reaches the tab store, and no stock file names storage', () => {
  it('the real tree: no violation, and pendingMoves.ts does reach the tab store (not an empty domain)', () => {
    const real = walk('src');
    expect(stockStorageViolations(real)).toEqual([]);
    expect(stockModuleStateViolations(real)).toEqual([]);
    const pending = real.find((f) => f.file === 'src/lib/stock/pendingMoves.ts')!;
    expect(specifiersOf(pending).map((sp) => targetOf(pending.file, sp))).toContain('src/lib/bff/tabStore');
    expect(STORAGE_TERMS.some(([, p]) => p.test(real.find((f) => f.file === 'src/lib/bff/tabStore.ts')!.source))).toBe(true);
  });

  it('the closure pass (roles item 7 (iii), (iv)): the real tree is clean; each allow-list entry is reached and needed, both ways', () => {
    const real = walk('src');
    expect(stockClosureViolations(real)).toEqual([]);
    const closure = new Set(real.filter((f) => isStockFile(f.file)).flatMap((f) => [...reachableFrom(real, f)]));
    for (const f of Object.keys(STOCK_STORAGE_ALLOWED)) {
      expect(closure.has(f), `${f} is not in the stock closure: drop its STOCK_STORAGE_ALLOWED entry`).toBe(true);
      expect(STORAGE_TERMS.some(([, p]) => p.test(real.find((x) => x.file === f)!.source)), `${f} names no storage term: drop its entry`).toBe(true);
    }
    const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
    for (const [f, why] of Object.entries(STOCK_STORAGE_ALLOWED)) {
      if (!/comments? only/.test(why)) continue;
      expect(STORAGE_TERMS.filter(([, p]) => p.test(stripComments(real.find((x) => x.file === f)!.source))).map(([n]) => n), `${f}: a storage term outside a comment`).toEqual([]);
    }
    for (const f of Object.keys(STOCK_MODULE_STATE_ALLOWED)) {
      expect(closure.has(f), `${f} is not in the stock closure: drop its STOCK_MODULE_STATE_ALLOWED entry`).toBe(true);
      expect(topLevelNews(real.find((x) => x.file === f)!).some((n) => TOP_LEVEL_NEW_STATE.test(n.ctor) && !isReadonlyConstantShape(n)), `${f} holds no top-level new state: drop its entry`).toBe(true);
    }
  });

  it('the closure pass, planted (roles item 7): a second importer of the tab store, a top-level new Map in a stock file, a new storage-naming file reached from wired.ts are red', () => {
    const real = walk('src');
    const at = (file: string) => real.find((f) => f.file === file)!;
    const view = at('src/app/(app)/stock/StockLevelsView.tsx');
    expect(stockStorageViolations([...real, { file: view.file, source: `${view.source}\nexport const k = () => sessionStorage.length;` }])).toContain(`${view.file}: sessionStorage`);
    const levels = at('src/lib/stock/levels.ts');
    expect(stockStorageViolations([...real, { file: levels.file, source: `${levels.source}\nimport { tabStore } from '../bff/tabStore';` }])).toContain(`${levels.file}: imports the tab store`);
    // A new file reached from wired.ts that names storage or holds module state, and a top-level new Map in a stock file.
    const wired = at('src/lib/stock/wired.ts');
    const withHelper = (source: string) => [...real, { file: 'src/lib/format/remember.ts', source }, { file: wired.file, source: `${wired.source}\nimport { r } from '../format/remember';` }];
    expect(stockClosureViolations(withHelper("export const r = (x: string) => sessionStorage.setItem('erp.tab.rows', x);"))).toContain('src/lib/stock/wired.ts reaches src/lib/format/remember.ts: sessionStorage');
    expect(stockClosureViolations(withHelper('const rows = new Map();\nexport const r = rows;'))).toContain('src/lib/stock/wired.ts reaches src/lib/format/remember.ts: a top-level new Map');
    expect(stockClosureViolations(withHelper("const KNOWN: ReadonlySet<string> = new Set(['a']);\nexport const r = KNOWN;"))).toEqual([]);
    expect(stockModuleStateViolations([...real, { file: levels.file, source: `${levels.source}\nconst memo = new Map();\nexport const m = memo;` }])).toContain(`${levels.file}: a top-level new Map`);
  });

  it('the whole tree: the tab store’s importers are exactly the pending moves and the shell (commit RED L-7); a third is red', () => {
    const real = walk('src');
    expect(tabStoreImporters(real)).toEqual(TAB_STORE_IMPORTERS);
    expect(tabStoreImporters([...real, { file: 'src/app/(app)/items/Remember.tsx', source: "import { tabStore } from '@/lib/bff/tabStore';" }])).toContain('src/app/(app)/items/Remember.tsx');
  });

  it('planted: a storage term in another stock file, in pendingMoves.ts itself, or the tab store imported elsewhere is red', () => {
    const planted: SourceFile[] = [
      { file: 'src/lib/stock/wired.ts', source: "export const k = () => sessionStorage.getItem('erp.tab.x');" },
      { file: 'src/app/(app)/stock/StockLevelsView.tsx', source: "export const k = () => localStorage.getItem('x');" },
      { file: 'src/lib/stock/pendingMoves.ts', source: "export const k = () => window.sessionStorage.length;" },
      { file: 'src/app/(app)/stock/page.tsx', source: "import { tabStore } from '@/lib/bff/tabStore';" },
      { file: 'src/lib/stock/pendingMoves.ts', source: "import { tabStore } from '../bff/tabStore';" },
      { file: 'src/app/(app)/items/Z.tsx', source: "export const k = () => sessionStorage.getItem('x');" },
    ];
    expect(stockStorageViolations(planted)).toEqual([
      'src/lib/stock/wired.ts: sessionStorage',
      'src/app/(app)/stock/StockLevelsView.tsx: localStorage',
      'src/lib/stock/pendingMoves.ts: sessionStorage',
      'src/app/(app)/stock/page.tsx: imports the tab store',
    ]);
  });
});

// Stock ST-3c-2 (stock-st3c-design.md Revision 1 §3, M-T19; final RED H-5): Move decides nothing about the owner. No stock file
// names the owner's marker code or the owner marker, so no screen can offer, hide or warn about a release by the actor's role:
// the server decides the release after the click.
const OWNER_TERMS = /\bOWNER_MARKER\b|tenant_settings\.edit|\bcanRelease\b/;
const ownerTermFiles = (files: readonly { file: string; source: string }[]) => files.filter((f) => isStockFile(f.file) && OWNER_TERMS.test(f.source)).map((f) => f.file);

describe('architecture — stock ST-3c-2: no stock file names the owner marker (M-T19)', () => {
  it('the real stock files name none, and the scan reads Move’s two files', () => {
    const files = walk('src');
    expect(files.filter((f) => isStockFile(f.file)).map((f) => f.file)).toEqual(expect.arrayContaining(['src/app/(app)/stock/MoveDialog.tsx', 'src/app/(app)/stock/StockMoveHost.tsx']));
    expect(ownerTermFiles(files)).toEqual([]);
  });

  it('planted controls: the marker, its code or a canRelease prop in a stock file are red', () => {
    for (const plant of ["import { OWNER_MARKER } from '@/lib/api/roles';", "codes.includes('tenant_settings.edit')", 'canRelease: boolean']) {
      expect(ownerTermFiles([{ file: 'src/app/(app)/stock/MoveDialog.tsx', source: plant }])).toEqual(['src/app/(app)/stock/MoveDialog.tsx']);
    }
    expect(ownerTermFiles([{ file: 'src/app/(app)/admin/users/[id]/page.tsx', source: "import { OWNER_MARKER } from '@/lib/api/roles';" }])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Overview O-1 test 15 (R20-1, in R11-1's shape; overview-o1-final-red.md M-2): Overview is its own family. The domain is the
// route folder, `src/lib/overview/**` and `src/lib/api/overview.ts`. It forms no ROUTE_FAMILIES entry, and its copy clause is
// COPY_GROUPS.overview. The slice that adds the list adds here what that list needs, deliberately.
// ---------------------------------------------------------------------------------------------------------------------

const OVERVIEW_ROUTE_DIR = 'src/app/(app)/overview';
const OVERVIEW_LIB_DIR = 'src/lib/overview';
const OVERVIEW_API_FILE = 'src/lib/api/overview.ts';
/** What an overview file may import under `src/components/` and `src/lib/` (R20-1). A new one is a deliberate edit. */
const OVERVIEW_MAY_IMPORT = {
  components: ['ui', 'states'],
  // Overview O-2: + format (the two renderers: a served quantity, a served cost).
  lib: ['overview', 'bff', 'format'],
  libApi: ['overview'],
} as const;
/** R20-1's one exception: this file, this module, for one yes or no. Never the folder. */
const OVERVIEW_ROLES_EDGE = { file: 'src/app/(app)/overview/page.tsx', target: 'src/lib/roles/owner' } as const;
/** Its second (R43-1): the same file, for the operations a new order needs, so a link to one never leads to ST-4b. */
const OVERVIEW_GATES_EDGE = { file: 'src/app/(app)/overview/page.tsx', target: 'src/lib/purchasing/gates' } as const;
const OVERVIEW_EDGES = [OVERVIEW_ROLES_EDGE, OVERVIEW_GATES_EDGE] as const;
const isOverviewFile = (f: string) => under(f, OVERVIEW_ROUTE_DIR) || under(f, OVERVIEW_LIB_DIR) || f === OVERVIEW_API_FILE;

/** R20-1's check: an overview file whose import reaches another family's `components/`, `lib/` or `lib/api/`; `lib/api/overview.ts` importing anything. */
function overviewFamilyViolations(files: readonly SourceFile[]): Violation[] {
  const out: Violation[] = [];
  for (const sf of files) {
    if (!isOverviewFile(sf.file)) continue;
    for (const spec of specifiersOf(sf)) {
      if (sf.file === OVERVIEW_API_FILE) {
        out.push({ file: sf.file, detail: `lib/api/overview.ts imports nothing (C-1 mirrored): '${spec}'` });
        continue;
      }
      const target = targetOf(sf.file, spec).replace(/\.(ts|tsx|css)$/, '');
      if (OVERVIEW_EDGES.some((e) => sf.file === e.file && target === e.target)) continue;
      const parts = target.split('/');
      let ok = true;
      if (parts[0] === 'src' && parts[1] === 'components') ok = (OVERVIEW_MAY_IMPORT.components as readonly string[]).includes(parts[2] ?? '');
      else if (parts[0] === 'src' && parts[1] === 'lib' && parts[2] === 'api') ok = (OVERVIEW_MAY_IMPORT.libApi as readonly string[]).includes(parts[3] ?? '');
      else if (parts[0] === 'src' && parts[1] === 'lib') ok = (OVERVIEW_MAY_IMPORT.lib as readonly string[]).includes(parts[2] ?? '');
      if (!ok) out.push({ file: sf.file, detail: `an overview file imports another family's components or lib (R20-1): '${spec}'` });
    }
  }
  return out;
}

describe('architecture — Overview O-1: R20-1, Overview stays inside its own family (test 15)', () => {
  it('the real overview files import only their own family and the shared components and lib', () => {
    const files = walk('src').filter((f) => isOverviewFile(f.file));
    expect(files.map((f) => f.file)).toEqual([
      'src/app/(app)/overview/OrderLinks.tsx',
      'src/app/(app)/overview/OverviewStates.tsx',
      'src/app/(app)/overview/OverviewView.tsx',
      'src/app/(app)/overview/SuggestionsTable.tsx',
      'src/app/(app)/overview/page.tsx',
      'src/lib/api/overview.ts',
      'src/lib/overview/load.ts',
      'src/lib/overview/orderable.ts',
    ]);
    // Positive control: the check sees the real edges (not an empty domain).
    const edges = files.flatMap((f) => specifiersOf(f).map((s) => `${f.file} -> ${targetOf(f.file, s)}`));
    expect(edges).toContain('src/app/(app)/overview/page.tsx -> src/lib/overview/load');
    // The exceptions are in use: a stale one is red.
    for (const e of OVERVIEW_EDGES) expect(edges).toContain(`${e.file} -> ${e.target}`);
    expect(overviewFamilyViolations(files)).toEqual([]);
  });

  it('planted controls: another family’s lib, components or api is red, and so is any import in lib/api/overview.ts; its own and the shared ones are not', () => {
    const planted: SourceFile[] = [
      { file: 'src/lib/overview/load.ts', source: "import { loadItem } from '../items/load';" },
      { file: 'src/app/(app)/overview/OverviewView.tsx', source: "import { ItemForm } from '@/components/items/ItemForm';" },
      { file: 'src/app/(app)/overview/page.tsx', source: "import type { Item } from '@/lib/api/items';" },
      { file: 'src/lib/api/overview.ts', source: "import type { Collection } from './envelope';" },
      { file: 'src/app/(app)/overview/Ok.tsx', source: "import { loadReorderSummary } from '@/lib/overview/load';\nimport { readOf } from '@/lib/bff/reads';\nimport { RegionError } from '@/components/states/PageStates';\nimport { focusWasLost } from '../ArchivableList';\nimport { OVERVIEW } from '@/copy/overview';" },
      { file: 'src/lib/overview/Ok.ts', source: "import type { ReorderSummary } from '../api/overview';\nimport type { Read } from '../bff/reads';" },
      // Outside the family the rule does not apply.
      { file: 'src/app/(app)/items/Z.tsx', source: "import { loadItem } from '@/lib/items/load';" },
    ];
    expect(overviewFamilyViolations(planted).map((v) => v.file)).toEqual([
      'src/lib/overview/load.ts',
      'src/app/(app)/overview/OverviewView.tsx',
      'src/app/(app)/overview/page.tsx',
      'src/lib/api/overview.ts',
    ]);
  });

  it('planted controls: the one exception is that file and that module, not a second file and not the folder', () => {
    const owner = "import { ownerProposalsWaiting } from '@/lib/roles/owner';";
    const red: SourceFile[] = [
      { file: 'src/app/(app)/overview/OverviewView.tsx', source: owner },
      { file: 'src/lib/overview/load.ts', source: "import { ownerProposalsWaiting } from '../roles/owner';" },
      { file: OVERVIEW_ROLES_EDGE.file, source: "import { loadOpenProposals } from '@/lib/roles/load';" },
      { file: OVERVIEW_ROLES_EDGE.file, source: "import { OWNER_MARKER } from '@/lib/api/roles';" },
    ];
    expect(overviewFamilyViolations(red).map((v) => v.file)).toEqual(red.map((f) => f.file));
    expect(overviewFamilyViolations([{ file: OVERVIEW_ROLES_EDGE.file, source: owner }])).toEqual([]);
  });

  it('planted controls: the new-order gates are that file and that module too, never the purchasing folder', () => {
    const gates = "import { NEW_ORDER_GATES } from '@/lib/purchasing/gates';";
    const red: SourceFile[] = [
      { file: 'src/app/(app)/overview/OverviewView.tsx', source: gates },
      { file: 'src/lib/overview/orderable.ts', source: "import { NEW_ORDER_GATES } from '../purchasing/gates';" },
      { file: OVERVIEW_GATES_EDGE.file, source: "import { loadPurchaseOrders } from '@/lib/purchasing/load';" },
      { file: OVERVIEW_GATES_EDGE.file, source: "import type { PurchaseOrder } from '@/lib/api/purchasing';" },
    ];
    expect(overviewFamilyViolations(red).map((v) => v.file)).toEqual(red.map((f) => f.file));
    expect(overviewFamilyViolations([{ file: OVERVIEW_GATES_EDGE.file, source: gates }])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// An order from the reorder list (R43-2): the suggestions hold costs, so they have one reader, `lib/overview`, which checks every
// row; and the purchasing family doesn't reach into Overview's. The new-order page, which is in the app layer, puts the two together.
// ---------------------------------------------------------------------------------------------------------------------

const SUGGESTIONS_READ = /\bread\(\s*['"`]ListReorderSuggestions['"`]/;
const suggestionReaders = (files: readonly SourceFile[]) => files.filter((f) => SUGGESTIONS_READ.test(f.source)).map((f) => f.file);
const purchasingReachesOverview = (files: readonly SourceFile[]) =>
  files.filter((f) => under(f.file, 'src/lib/purchasing') && specifiersOf(f).some((s) => under(targetOf(f.file, s), OVERVIEW_LIB_DIR) || targetOf(f.file, s) === OVERVIEW_API_FILE.replace(/\.ts$/, ''))).map((f) => f.file);

describe('architecture — an order from the reorder list: one reader of the suggestions, and purchasing stays out of Overview (R43-2)', () => {
  it('only lib/overview/load.ts reads ListReorderSuggestions, and no lib/purchasing file imports Overview’s', () => {
    const files = walk('src');
    expect(suggestionReaders(files)).toEqual(['src/lib/overview/load.ts']);
    expect(purchasingReachesOverview(files)).toEqual([]);
    // The page puts them together (positive control: the edges are seen).
    const page = files.find((f) => f.file === 'src/app/(app)/purchase-orders/new/page.tsx')!;
    expect(specifiersOf(page).map((s) => targetOf(page.file, s))).toEqual(expect.arrayContaining(['src/lib/overview/load', 'src/lib/overview/orderable', 'src/lib/purchasing/load']));
  });

  it('planted: a second reader, on one line or two, and an import of Overview’s lib or types from lib/purchasing are red; naming the operation for a gate is not', () => {
    expect(suggestionReaders([{ file: 'src/lib/purchasing/load.ts', source: "const a = await read('ListReorderSuggestions', { signal });" }])).toHaveLength(1);
    expect(suggestionReaders([{ file: 'src/app/(app)/x/X.tsx', source: "await read(\n  'ListReorderSuggestions');" }])).toHaveLength(1);
    expect(suggestionReaders([{ file: 'src/app/(app)/x/page.tsx', source: "viewerMay('ListReorderSuggestions', codes)" }])).toEqual([]);
    for (const from of ['../overview/load', '@/lib/overview/orderable', '../api/overview']) expect(purchasingReachesOverview([{ file: 'src/lib/purchasing/load.ts', source: `import type { X } from '${from}';` }]), from).toHaveLength(1);
    expect(purchasingReachesOverview([{ file: 'src/lib/purchasing/load.ts', source: "import type { Read } from '../bff/reads';" }])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Workspace settings T-16 (R21-1, in R11-1's and R20-1's shape; settings-final-red.md L-4): Settings is its own family. The
// domain is the route folder, `src/lib/settings/**` and `src/lib/api/settings.ts`. One module at the (app) root reaches it,
// `workspaceSettings.ts`, which holds the request's one read and the frame's time limit; only the layout and the settings page
// import that module, and nothing else goes around it to `src/lib/settings/`.
// ---------------------------------------------------------------------------------------------------------------------

const SETTINGS_ROUTE_DIR = 'src/app/(app)/admin/settings';
const SETTINGS_LIB_DIR = 'src/lib/settings';
const SETTINGS_API_FILE = 'src/lib/api/settings.ts';
/** The one root module that reaches the family, and the only files that may import it. */
const WORKSPACE_SETTINGS = 'src/app/(app)/workspaceSettings';
const WORKSPACE_SETTINGS_IMPORTERS: readonly string[] = ['src/app/(app)/admin/settings/page.tsx', 'src/app/(app)/layout.tsx'];
/** What a settings file may import under `src/components/` and `src/lib/` (R21-1). A new one is a deliberate edit. */
const SETTINGS_MAY_IMPORT = {
  components: ['ui', 'states'],
  lib: ['settings', 'bff', 'forms', 'results'],
  libApi: ['settings'],
} as const;
const isSettingsFile = (f: string) => under(f, SETTINGS_ROUTE_DIR) || under(f, SETTINGS_LIB_DIR) || f === SETTINGS_API_FILE;
const workspaceSettingsImporters = (files: readonly SourceFile[]) => files.filter((sf) => specifiersOf(sf).some((s) => moduleOf(sf.file, s) === WORKSPACE_SETTINGS)).map((sf) => sf.file);

/** R21-1's check: the family's own imports; who imports `workspaceSettings`; who else reaches `src/lib/settings/`. */
function settingsFamilyViolations(files: readonly SourceFile[]): Violation[] {
  const out: Violation[] = [];
  for (const sf of files) {
    for (const spec of specifiersOf(sf)) {
      const target = moduleOf(sf.file, spec).replace(/\.css$/, '');
      if (target === WORKSPACE_SETTINGS && !WORKSPACE_SETTINGS_IMPORTERS.includes(sf.file)) {
        out.push({ file: sf.file, detail: `only the layout and the settings page import workspaceSettings (R21-1): '${spec}'` });
      }
      if (!isSettingsFile(sf.file)) {
        if (under(target, SETTINGS_LIB_DIR) && sf.file !== `${WORKSPACE_SETTINGS}.ts`) out.push({ file: sf.file, detail: `outside the settings family only workspaceSettings.ts imports lib/settings (R21-1): '${spec}'` });
        continue;
      }
      if (sf.file === SETTINGS_API_FILE) {
        out.push({ file: sf.file, detail: `lib/api/settings.ts imports nothing (C-1 mirrored): '${spec}'` });
        continue;
      }
      const parts = target.split('/');
      let ok = true;
      if (parts[0] === 'src' && parts[1] === 'components') ok = (SETTINGS_MAY_IMPORT.components as readonly string[]).includes(parts[2] ?? '');
      else if (parts[0] === 'src' && parts[1] === 'lib' && parts[2] === 'api') ok = (SETTINGS_MAY_IMPORT.libApi as readonly string[]).includes(parts[3] ?? '');
      else if (parts[0] === 'src' && parts[1] === 'lib') ok = (SETTINGS_MAY_IMPORT.lib as readonly string[]).includes(parts[2] ?? '');
      if (!ok) out.push({ file: sf.file, detail: `a settings file imports another family's components or lib (R21-1): '${spec}'` });
    }
  }
  return out;
}

describe('architecture — workspace settings: R21-1, Settings stays inside its own family (T-16)', () => {
  it('the real settings files import only their own family and the shared ones, and only the named files reach it', () => {
    const files = walk('src');
    const family = files.filter((f) => isSettingsFile(f.file));
    expect(family.map((f) => f.file)).toEqual([
      'src/app/(app)/admin/settings/SettingsPage.tsx',
      'src/app/(app)/admin/settings/SettingsStates.tsx',
      'src/app/(app)/admin/settings/WorkspaceNameForm.tsx',
      'src/app/(app)/admin/settings/page.tsx',
      'src/lib/api/settings.ts',
      'src/lib/settings/load.ts',
      'src/lib/settings/results.ts',
      'src/lib/settings/wired.ts',
    ]);
    expect(workspaceSettingsImporters(files)).toEqual(['src/app/(app)/admin/settings/page.tsx', 'src/app/(app)/layout.tsx']);
    // Positive control: the check sees the real edges (not an empty domain).
    const edges = files.flatMap((f) => specifiersOf(f).map((s) => `${f.file} -> ${targetOf(f.file, s)}`));
    expect(edges).toContain('src/lib/settings/load.ts -> src/lib/api/settings');
    expect(edges).toContain('src/app/(app)/workspaceSettings.ts -> src/lib/settings/load');
    expect(settingsFamilyViolations(files)).toEqual([]);
  });

  it('planted controls: another family’s lib or components, any import in lib/api/settings.ts, another importer of workspaceSettings and a way around it are red; its own and the shared ones are not', () => {
    const planted: SourceFile[] = [
      { file: 'src/lib/settings/load.ts', source: "import { loadItem } from '../items/load';" },
      { file: 'src/app/(app)/admin/settings/WorkspaceNameForm.tsx', source: "import { PersonNameForm } from '@/components/people/PersonNameForm';" },
      { file: 'src/lib/api/settings.ts', source: "import type { Collection } from './envelope';" },
      { file: 'src/app/(app)/items/page.tsx', source: "import { readWorkspaceSettings } from '../workspaceSettings';" },
      // The layout going around the time limit, straight to the loader.
      { file: 'src/app/(app)/layout.tsx', source: "import { loadSettings } from '@/lib/settings/load';\nimport { workspaceDisplayName } from './workspaceSettings';" },
      // Greens: the family's own files and the shared ones, and the root module.
      { file: 'src/app/(app)/admin/settings/page.tsx', source: "import { readWorkspaceSettings } from '../../workspaceSettings';\nimport { viewerMay } from '@/lib/bff/surface';\nimport { PermissionState } from '@/components/states/PageStates';" },
      { file: 'src/app/(app)/admin/settings/Ok.tsx', source: "import type { Settings } from '@/lib/api/settings';\nimport { TextField } from '@/components/ui/TextField';\nimport type { FieldErrors } from '@/lib/forms/fieldErrors';\nimport { SETTINGS } from '@/copy/settings';\nimport styles from './Settings.module.css';" },
      { file: 'src/lib/settings/results.ts', source: "import type { Refused } from '../results';\nimport type { Settings } from '../api/settings';" },
      { file: 'src/app/(app)/workspaceSettings.ts', source: "import { loadSettings } from '@/lib/settings/load';" },
      // Outside the family the family clause does not apply.
      { file: 'src/app/(app)/items/Z.tsx', source: "import { loadItem } from '@/lib/items/load';" },
    ];
    expect(settingsFamilyViolations(planted).map((v) => v.file)).toEqual([
      'src/lib/settings/load.ts',
      'src/app/(app)/admin/settings/WorkspaceNameForm.tsx',
      'src/lib/api/settings.ts',
      'src/app/(app)/items/page.tsx',
      'src/app/(app)/layout.tsx',
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Audit log T-11 (audit-log-design.md Revision 1, as changed by audit-log-final-red.md L-1). R22-1, in R21-1's shape: the Audit log is
// its own family. The domain is the route folder, `src/lib/audit/**`, `src/lib/api/audit.ts` and a record's History. R22-4: the event's details, the
// address and the recorded label are read only in `lib/audit/load.ts`. R22-2: a three-part event code is typed only in copy/audit.ts.
// ---------------------------------------------------------------------------------------------------------------------

const AUDIT_ROUTE_DIR = 'src/app/(app)/admin/audit-log';
const AUDIT_LIB_DIR = 'src/lib/audit';
const AUDIT_API_FILE = 'src/lib/api/audit.ts';
const AUDIT_LOADER = 'src/lib/audit/load.ts';
/** What an audit-log file may import under `src/components/` and `src/lib/` (R22-1). A new one is a deliberate edit. */
const AUDIT_MAY_IMPORT = {
  components: ['ui', 'states'],
  lib: ['audit', 'bff', 'format'],
  libApi: ['audit'],
} as const;
/** A record page's History (Revision 31): shared by every record's page, and held to the audit log's own rules. */
const AUDIT_SHARED_FILES = ['src/app/(app)/HistorySection.tsx', 'src/app/(app)/recordHistory.ts'];
const isAuditFile = (f: string) => under(f, AUDIT_ROUTE_DIR) || under(f, AUDIT_LIB_DIR) || f === AUDIT_API_FILE || AUDIT_SHARED_FILES.includes(f);

/** R22-1's check: the family's own imports. */
function auditFamilyViolations(files: readonly SourceFile[]): Violation[] {
  const out: Violation[] = [];
  for (const sf of files) {
    if (!isAuditFile(sf.file)) continue;
    for (const spec of specifiersOf(sf)) {
      if (sf.file === AUDIT_API_FILE) {
        out.push({ file: sf.file, detail: `lib/api/audit.ts imports nothing (C-1 mirrored): '${spec}'` });
        continue;
      }
      const parts = moduleOf(sf.file, spec).split('/');
      let ok = true;
      if (parts[0] === 'src' && parts[1] === 'components') ok = (AUDIT_MAY_IMPORT.components as readonly string[]).includes(parts[2] ?? '');
      else if (parts[0] === 'src' && parts[1] === 'lib' && parts[2] === 'api') ok = (AUDIT_MAY_IMPORT.libApi as readonly string[]).includes(parts[3] ?? '');
      else if (parts[0] === 'src' && parts[1] === 'lib') ok = (AUDIT_MAY_IMPORT.lib as readonly string[]).includes(parts[2] ?? '');
      if (!ok) out.push({ file: sf.file, detail: `an audit-log file imports another family's components or lib (R22-1): '${spec}'` });
    }
  }
  return out;
}

/** R22-4's check, over the family's files but the type and the loader. Comments count. `export const metadata`, the page's title, is allowed. */
const AUDIT_WITHHELD = /\bip_address\b|\bactor_label\b|\.metadata\b/g;
const auditWithheldViolations = (files: readonly SourceFile[]): Violation[] =>
  files
    .filter((f) => isAuditFile(f.file) && f.file !== AUDIT_API_FILE && f.file !== AUDIT_LOADER)
    .flatMap((f) => [...f.source.matchAll(AUDIT_WITHHELD)].map((m) => ({ file: f.file, detail: `names ${m[0]}, which stops in ${AUDIT_LOADER} (R22-4)` })));

/** The three-part codes copy/audit.ts holds. Two-part ones are the literal backstop's (LITERAL_SCAN_DIRS). */
const THREE_PART_CODES = AUDIT_EVENT_GROUPS.flatMap((g) => Object.keys(g.events)).filter((code) => code.split('.').length === 3);
/** The only other files that may type one, each with exactly these. */
const THREE_PART_HOMES: Readonly<Record<string, readonly string[]>> = {
  [AUDIT_LOADER]: EMAIL_LABELLED,
  'src/lib/audit/subject.ts': ['authz.permission.denied'],
};
/** R22-2's check. Comments count. */
function threePartCodeViolations(files: readonly SourceFile[]): Violation[] {
  const out: Violation[] = [];
  for (const f of files) {
    if (!under(f.file, 'src') || under(f.file, 'src/generated') || f.file === 'src/copy/audit.ts') continue;
    const allowed = Object.hasOwn(THREE_PART_HOMES, f.file) ? THREE_PART_HOMES[f.file]! : [];
    for (const code of THREE_PART_CODES) if (f.source.includes(code) && !allowed.includes(code)) out.push({ file: f.file, detail: `types the event code ${code} (R22-2)` });
  }
  return out;
}

describe('architecture — the Audit log stays inside its own family, and what it withholds stays in the loader (T-11)', () => {
  it('R22-1: the real files import only their own family and the shared ones', () => {
    const files = walk('src');
    expect(files.filter((f) => isAuditFile(f.file)).map((f) => f.file).sort(byteOrder)).toEqual([
      'src/app/(app)/HistorySection.tsx',
      'src/app/(app)/admin/audit-log/AuditLogList.tsx',
      'src/app/(app)/admin/audit-log/AuditLogStates.tsx',
      'src/app/(app)/admin/audit-log/page.tsx',
      'src/app/(app)/recordHistory.ts',
      'src/lib/api/audit.ts',
      'src/lib/audit/filter.ts',
      'src/lib/audit/load.ts',
      'src/lib/audit/subject.ts',
    ]);
    // Positive control: the check sees the real edges (not an empty domain).
    const edges = files.flatMap((f) => specifiersOf(f).map((s) => `${f.file} -> ${targetOf(f.file, s)}`));
    expect(edges).toContain('src/app/(app)/admin/audit-log/page.tsx -> src/lib/audit/load');
    expect(edges).toContain('src/lib/audit/load.ts -> src/lib/api/audit');
    expect(auditFamilyViolations(files)).toEqual([]);
  });

  it('R22-1 planted controls: another family’s lib, components or api is red, and so is any import in lib/api/audit.ts; its own and the shared ones are not', () => {
    const planted: SourceFile[] = [
      { file: 'src/lib/audit/subject.ts', source: "import { ORDER_GATES } from '../sales/results';" },
      { file: 'src/app/(app)/admin/audit-log/AuditLogList.tsx', source: "import { PersonNameForm } from '@/components/people/PersonNameForm';" },
      { file: 'src/app/(app)/admin/audit-log/page.tsx', source: "import type { User } from '@/lib/api/users';" },
      { file: 'src/lib/api/audit.ts', source: "import type { Collection } from './envelope';" },
      // Greens.
      { file: 'src/app/(app)/admin/audit-log/Ok.tsx', source: "import { loadAuditLog } from '@/lib/audit/load';\nimport { readOf } from '@/lib/bff/reads';\nimport { formatDateTime } from '@/lib/format/dates';\nimport { PermissionDenied } from '@/components/states/PageStates';\nimport { Button } from '@/components/ui/Button';\nimport { ArchivableList } from '../../ArchivableList';\nimport { AUDIT_LOG } from '@/copy/audit';\nimport styles from './AuditLog.module.css';" },
      { file: 'src/lib/audit/Ok.ts', source: "import type { AuditLogEntry } from '../api/audit';\nimport type { Read } from '../bff/reads';" },
      // Outside the family the rule does not apply.
      { file: 'src/app/(app)/items/Z.tsx', source: "import { loadItem } from '@/lib/items/load';" },
    ];
    expect(auditFamilyViolations(planted).map((v) => v.file)).toEqual([
      'src/lib/audit/subject.ts',
      'src/app/(app)/admin/audit-log/AuditLogList.tsx',
      'src/app/(app)/admin/audit-log/page.tsx',
      'src/lib/api/audit.ts',
    ]);
  });

  it('R22-4: only the loader reads the details, the address and the recorded label; planted reads are red, the page’s own metadata is not', () => {
    const files = walk('src');
    // Positive control: the loader itself, under another name, would be red.
    const loader = files.find((f) => f.file === AUDIT_LOADER)!;
    expect(auditWithheldViolations([{ file: 'src/lib/audit/other.ts', source: loader.source }])).not.toEqual([]);
    expect(files.find((f) => f.file === `${AUDIT_ROUTE_DIR}/page.tsx`)!.source).toContain('export const metadata');
    expect(auditWithheldViolations(files)).toEqual([]);
    const list = `${AUDIT_ROUTE_DIR}/AuditLogList.tsx`;
    const planted = ['const a = row.metadata;', 'const a = row.ip_address;', "const a = row['actor_label'];"];
    for (const source of planted) expect(auditWithheldViolations([{ file: list, source }]), source).toHaveLength(1);
    expect(auditWithheldViolations([{ file: list, source: "export const metadata: Metadata = { title: 'x' };" }])).toEqual([]);
  });

  it('R22-2: no other file types a three-part event code; the two homes hold exactly theirs', () => {
    const files = walk('src');
    expect(THREE_PART_CODES).toEqual(expect.arrayContaining(['auth.login.success', 'authz.permission.denied', 'data.export.completed']));
    expect(threePartCodeViolations(files)).toEqual([]);
    for (const [file, codes] of Object.entries(THREE_PART_HOMES)) {
      const { source } = files.find((f) => f.file === file)!;
      expect(codes.filter((code) => !source.includes(code)), file).toEqual([]);
    }
    expect(threePartCodeViolations([{ file: `${AUDIT_ROUTE_DIR}/AuditLogList.tsx`, source: "const x = row.event_type === 'auth.login.success';" }])).toHaveLength(1);
    // A home may not type another's.
    expect(threePartCodeViolations([{ file: 'src/lib/audit/subject.ts', source: "const x = 'auth.login.success';" }])).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Wide lists (Revision 24, R24-1; wide-lists-design.md T-1): a table never widens the page
// ---------------------------------------------------------------------------------------------------------------------

const TABLE_BOX = 'src/components/ui/TableScroll.tsx';
/** Every file with a table, except the component preview (a dev page). */
const tableFiles = (): SourceFile[] => [...walk('src/app'), ...walk('src/components')].filter((f) => f.file.endsWith('.tsx') && !under(f.file, 'src/components/preview'));

/** Each stacked table's file, its `stack` value and how many there are. A new one is a deliberate edit here. */
const STACKED_TABLES: Readonly<Record<string, readonly string[]>> = {
  // Overview O-2: ten columns, which don't fit below 1024 px.
  'src/app/(app)/overview/SuggestionsTable.tsx': ['tablet'],
  // The pick page (owner decision D5), its read-only list and its Ship form: `tablet`, because with `phone` the fields would
  // be out of sight on small tablets, and on larger ones when a location code is long.
  'src/app/(app)/sales-orders/[id]/fulfil/PickListParts.tsx': ['tablet'],
  'src/app/(app)/stock/StockLevelsView.tsx': ['phone', 'phone'],
  // An order from the reorder list: seven columns, for Overview's reason.
  'src/components/purchasing/ReorderLines.tsx': ['tablet'],
  // Credit without a return: seven columns, a field in the last. `tablet` for the Ship form's reason: with `phone` the fields would be out
  // of sight on small tablets.
  'src/components/sales/CreditWithoutReturnForm.tsx': ['tablet'],
  'src/components/sales/FulfilForm.tsx': ['tablet'],
};

const tagOf = (node: ts.Node, tree: ts.SourceFile): string | null => (ts.isJsxElement(node) ? node.openingElement.tagName.getText(tree) : ts.isJsxSelfClosingElement(node) ? node.tagName.getText(tree) : null);

/** How each box is named, in the order written. Nothing overflows in jsdom, so no rendered test sees a wrong name. */
const BOX_NAMES: Readonly<Record<string, readonly string[]>> = {
  'src/app/(app)/ArchivableList.tsx': ['{...(headingText !== null ? { label: headingText } : { labelledBy: headingId! })}'],
  'src/app/(app)/credit-notes/[id]/CreditNotePage.tsx': ['labelledBy={headingId}'],
  'src/app/(app)/customers/[id]/AddressesSection.tsx': ['labelledBy={headingId}'],
  'src/app/(app)/customers/[id]/ContactsSection.tsx': ['labelledBy={headingId}'],
  'src/app/(app)/fulfilments/[id]/ShipmentPage.tsx': ['labelledBy={linesHeading}'],
  'src/app/(app)/goods-receipts/[id]/GoodsReceiptPage.tsx': ['labelledBy={linesHeading}'],
  'src/app/(app)/invoices/[id]/InvoicePage.tsx': ['labelledBy={headingId}'],
  'src/app/(app)/overview/SuggestionsTable.tsx': ['labelledBy={listHeadingId}'],
  'src/app/(app)/purchase-orders/[id]/LinesSection.tsx': ['labelledBy={headingId}', 'labelledBy={deletedHeadingId}'],
  'src/app/(app)/sales-orders/[id]/LinesSection.tsx': ['labelledBy={headingId}', 'labelledBy={deletedHeadingId}'],
  'src/app/(app)/sales-orders/[id]/fulfil/PickListParts.tsx': ['labelledBy={headingId}'],
  'src/app/(app)/sales-returns/[id]/ReturnPage.tsx': ['labelledBy={headingId}', 'labelledBy={headingId}'],
  'src/app/(app)/stock/StockLevelsView.tsx': ['labelledBy={titleId}', 'labelledBy={titleId}'],
  'src/app/(app)/suppliers/[id]/CatalogueSection.tsx': ['labelledBy={headingId}'],
  'src/components/purchasing/ReceiveForm.tsx': ['labelledBy={headingId}'],
  'src/components/purchasing/ReorderLines.tsx': ['labelledBy={legendId}'],
  'src/components/sales/CreditWithoutReturnForm.tsx': ['labelledBy={headingId}'],
  'src/components/sales/FulfilForm.tsx': ['labelledBy={headingId}'],
  'src/components/sales/RecordReturnForm.tsx': ['labelledBy={headingId}'],
};

/** The tables of a file, those outside a box, each box's `stack` and name, and the table parts that carry a class of their own. */
function tablesOf(sf: SourceFile): { tables: number; bare: string[]; stacks: string[]; names: string[]; classedParts: string[] } {
  const tree = parse(sf);
  const out = { tables: 0, bare: [] as string[], stacks: [] as string[], names: [] as string[], classedParts: [] as string[] };
  const visit = (node: ts.Node) => {
    const tag = tagOf(node, tree);
    if (tag === 'table') {
      out.tables += 1;
      if (tagOf(node.parent, tree) !== 'TableScroll') out.bare.push(`${sf.file}:${tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1}`);
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const name = node.tagName.getText(tree);
      for (const a of node.attributes.properties) {
        if (!ts.isJsxAttribute(a)) {
          if (name === 'TableScroll') out.names.push(a.getText(tree));
          continue;
        }
        const attribute = a.name.getText(tree);
        if (name === 'TableScroll' && /^label(ledBy)?$/.test(attribute)) out.names.push(a.getText(tree));
        const value = a.initializer === undefined ? 'true' : ts.isStringLiteral(a.initializer) ? a.initializer.text : a.initializer.getText(tree);
        if (name === 'TableScroll' && attribute === 'stack') out.stacks.push(value);
        if (/^(caption|thead|tbody|tr|td)$/.test(name) && attribute === 'className' && !(name === 'tr' && /^\{(\w+\.)?struck\}$/.test(value))) out.classedParts.push(`<${name} className=${value}>`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return out;
}

/** The value of an attribute, as written; `null` when it isn't there or is empty. */
function attributeOf(opening: ts.JsxOpeningLikeElement, name: string, tree: ts.SourceFile): string | null {
  for (const a of opening.attributes.properties) {
    if (!ts.isJsxAttribute(a) || a.name.getText(tree) !== name || a.initializer === undefined) continue;
    const value = a.initializer.getText(tree);
    return /^(["']\s*["']|\{\s*(["'`]\s*["'`]|undefined|null)\s*\})$/.test(value) ? null : value;
  }
  return null;
}

/** The one table whose name depends on its props: the shared list, named by its page heading or by its section's. */
const LIST_TABLE = { file: 'src/app/(app)/ArchivableList.tsx', label: '{headingText ?? undefined}', labelledBy: '{headingText === null ? headingId : undefined}' };

/** A name that can be missing: worked out by a condition, or nothing. */
const SOMETIMES = /\?|&&|\|\||\bundefined\b|\bnull\b/;

/**
 * FE-R57: the tables that a screen reader would call only "table". A table is named by the heading its box is named by
 * (`aria-labelledby`), or by a `<caption>` that is always there.
 */
function unnamedTables(files: readonly SourceFile[]): string[] {
  const out: string[] = [];
  for (const sf of files) {
    const tree = parse(sf);
    const visit = (node: ts.Node) => {
      if (tagOf(node, tree) === 'table') {
        const opening = ts.isJsxElement(node) ? node.openingElement : (node as ts.JsxSelfClosingElement);
        const label = attributeOf(opening, 'aria-label', tree);
        const labelledBy = attributeOf(opening, 'aria-labelledby', tree);
        const box = ts.isJsxElement(node.parent) && tagOf(node.parent, tree) === 'TableScroll' ? attributeOf(node.parent.openingElement, 'labelledBy', tree) : null;
        const caption = ts.isJsxElement(node) && node.children.some((c) => ts.isJsxElement(c) && tagOf(c, tree) === 'caption' && c.children.some((x) => x.getText(tree).trim() !== ''));
        const isList = sf.file === LIST_TABLE.file && label === LIST_TABLE.label && labelledBy === LIST_TABLE.labelledBy;
        const byHeading = label === null && labelledBy !== null && !SOMETIMES.test(labelledBy) && (box === null || box === labelledBy);
        if (!isList && !byHeading && !(caption && label === null && labelledBy === null)) out.push(`${sf.file}:${tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(tree);
  }
  return out;
}

const bareTables = (files: readonly SourceFile[]) => files.flatMap((f) => tablesOf(f).bare);
const stackedTables = (files: readonly SourceFile[]) => Object.fromEntries(files.map((f) => [f.file, tablesOf(f).stacks.sort()] as const).filter(([, s]) => s.length > 0));
const boxNames = (files: readonly SourceFile[]) => Object.fromEntries(files.map((f) => [f.file, tablesOf(f).names] as const).filter(([, n]) => n.length > 0));
/** In a file that stacks a table: a class on a table part, whose rules the stylesheet check could not tie to a table. */
const classedParts = (files: readonly SourceFile[]) => files.flatMap((f) => (tablesOf(f).stacks.length > 0 ? tablesOf(f).classedParts.map((p) => `${f.file}: ${p}`) : []));

describe('architecture — R24-1: every table sits in TableScroll, and the stacked ones are listed', () => {
  it('all 23 tables are direct children of the box', () => {
    const files = tableFiles();
    expect(files.some((f) => f.file === TABLE_BOX)).toBe(true);
    expect(files.reduce((n, f) => n + tablesOf(f).tables, 0)).toBe(23);
    expect(bareTables(files)).toEqual([]);
  });

  it('the stacked tables are exactly the list, with their widths', () => {
    expect(stackedTables(tableFiles())).toEqual(STACKED_TABLES);
  });

  it('each box is named as listed', () => {
    expect(boxNames(tableFiles())).toEqual(BOX_NAMES);
  });

  it('every table has a name, the preview page\'s too (FE-R57)', () => {
    const files = [...tableFiles(), ...walk('src/components/preview').filter((f) => f.file.endsWith('.tsx'))];
    expect(files.some((f) => f.file === LIST_TABLE.file)).toBe(true);
    expect(unnamedTables(files)).toEqual([]);
  });

  it('planted: a table without a name, with an empty or conditional one, or named by another heading than its box is found', () => {
    const at = (source: string) => unnamedTables([{ file: 'src/app/(app)/x/X.tsx', source: `const a = ${source};` }]);
    const found = ['src/app/(app)/x/X.tsx:1'];
    expect(at('<TableScroll labelledBy={h}><table><tbody /></table></TableScroll>')).toEqual(found);
    expect(at('<table />')).toEqual(found);
    expect(at('<table aria-labelledby="" />')).toEqual(found);
    expect(at('<table aria-labelledby={undefined} />')).toEqual(found);
    expect(at('<TableScroll labelledBy={h}><table aria-labelledby={other} /></TableScroll>')).toEqual(found);
    // A name that is only sometimes there, alone or with its box's under the same condition.
    for (const some of ['a ? h : undefined', 'a ? null : h', 'a && h', "a ? h : ''"]) {
      expect(at(`<table aria-labelledby={${some}} />`), some).toEqual(found);
      expect(at(`<TableScroll labelledBy={${some}}><table aria-labelledby={${some}} /></TableScroll>`), some).toEqual(found);
    }
    expect(at('<table><caption></caption></table>')).toEqual(found);
    expect(at('<table>{archived ? <caption>x</caption> : null}</table>')).toEqual(found);
    // Words typed on the table instead of the page's own heading.
    expect(at('<table aria-label="Things" />')).toEqual(found);
    // The shared list's own form is that file's alone.
    expect(at(`<table aria-label=${LIST_TABLE.label} aria-labelledby=${LIST_TABLE.labelledBy} />`)).toEqual(found);
    expect(at('<TableScroll labelledBy={h}><table aria-labelledby={h} /></TableScroll>')).toEqual([]);
    expect(at('<TableScroll labelledBy={h}><table><caption>{copy.caption}</caption></table></TableScroll>')).toEqual([]);
  });

  it('in a file that stacks, no table part has a class of its own but a struck row', () => {
    expect(classedParts(tableFiles())).toEqual([]);
  });

  it('planted: a bare table, one inside another element of the box, a new stacked one and a classed cell are each named', () => {
    const plant = (source: string): SourceFile => ({ file: 'src/app/(app)/x/X.tsx', source });
    expect(bareTables([plant('const a = <section><table><tbody /></table></section>;')])).toEqual(['src/app/(app)/x/X.tsx:1']);
    expect(bareTables([plant('const a = <TableScroll label="x"><div><table /></div></TableScroll>;')])).toEqual(['src/app/(app)/x/X.tsx:1']);
    expect(bareTables([plant('const a = <TableScroll label="x">\n<table><tbody /></table>\n</TableScroll>;')])).toEqual([]);
    expect(stackedTables([plant('const a = <TableScroll label="x" stack="tablet"><table /></TableScroll>;')])).toEqual({ 'src/app/(app)/x/X.tsx': ['tablet'] });
    expect(boxNames([plant('const a = <><TableScroll labelledBy={b}><table /></TableScroll><TableScroll {...c}><table /></TableScroll></>;')])).toEqual({ 'src/app/(app)/x/X.tsx': ['labelledBy={b}', '{...c}'] });
    const cells = '<table><tbody><tr className={styles.struck}><td className={styles.wide} /></tr></tbody></table>';
    expect(classedParts([plant(`const a = <TableScroll label="x" stack="phone">${cells}</TableScroll>;`)])).toEqual(['src/app/(app)/x/X.tsx: <td className={styles.wide}>']);
    expect(classedParts([plant(`const a = <TableScroll label="x">${cells}</TableScroll>;`)])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Ask is an extra: every page works, and is the same, without it. So no page, and nothing a page is made of, may import a file of
// Ask's; the layout mounts it once, beside the page. And what a person asks stays in the panel's memory: no Ask file names a
// store, the address or the console, or writes HTML.
// ---------------------------------------------------------------------------------------------------------------------

const ASK_HOST = 'src/app/(app)/AskHost';
const ASK_LAYOUT = 'src/app/(app)/layout.tsx';
const ASK_PLACES: readonly string[] = ['src/components/ask', 'src/lib/ask', 'src/lib/api/ask', 'src/copy/ask'];
const isAskPlace = (p: string) => ASK_PLACES.some((d) => under(withoutExtension(p), d));
const isAskHost = (p: string) => withoutExtension(p) === ASK_HOST;

function askImportViolations(files: readonly SourceFile[]): string[] {
  const out: string[] = [];
  for (const sf of files) {
    if (isAskPlace(sf.file)) continue;
    for (const spec of specifiersOf(sf)) {
      const t = targetOf(sf.file, spec);
      if (isAskPlace(t) && !isAskHost(sf.file)) out.push(`${sf.file}: a page is the same without Ask: '${spec}'`);
      if (isAskHost(t) && sf.file !== ASK_LAYOUT) out.push(`${sf.file}: only the layout mounts Ask: '${spec}'`);
    }
  }
  return out;
}

// What Ask's own files may import, besides packages. It reads no record for itself: its rows are the server's answer.
const ASK_MAY_IMPORT: readonly string[] = [
  ...ASK_PLACES,
  'src/lib/bff/apiCall', 'src/lib/bff/deadline', 'src/lib/bff/surface', 'src/lib/format/quantity', 'src/lib/format/dates', 'src/lib/overview/orderable',
  'src/copy/overview', 'src/copy/purchasing', 'src/copy/sales', 'src/components/ui', 'src/components/shell/RouteFocus',
];
const ASK_HOST_MAY_IMPORT: readonly string[] = [...ASK_MAY_IMPORT, 'src/components/shell/types', 'src/lib/routes', 'src/app/(app)/BffProvider'];

const askOwnImportViolations = (files: readonly SourceFile[]) =>
  files
    .filter((f) => isAskPlace(f.file) || isAskHost(f.file))
    .flatMap((f) => {
      const may = isAskHost(f.file) ? ASK_HOST_MAY_IMPORT : ASK_MAY_IMPORT;
      return specifiersOf(f)
        .filter((s) => targetOf(f.file, s).startsWith('src/') && !may.some((d) => under(withoutExtension(targetOf(f.file, s)), d)))
        .map((s) => `${f.file}: '${s}'`);
    });

/**
 * The first argument of every `.call(` in Ask's files, as written, each once. Any other use of the word (taken out of the caller,
 * renamed, or reached by its name) is listed as itself, so the list grows.
 */
const askCalledOperations = (files: readonly SourceFile[]) =>
  [...new Set(files.filter((f) => isAskPlace(f.file) || isAskHost(f.file)).flatMap((f) => [...f.source.matchAll(/(?:\.call\b(?:<[^>]*>)?\(\s*([^,)\s]+)|\bcall\b)/g)].map((m) => m[1] ?? m[0])))].sort();

const ASK_KEEPS_NOTHING = /\b(?:localStorage|sessionStorage|indexedDB|cookie|history|location|searchParams|URLSearchParams|tabStore|console|dangerouslySetInnerHTML)\b/;
const askTermViolations = (files: readonly SourceFile[]) => files.filter((f) => (isAskPlace(f.file) || isAskHost(f.file)) && ASK_KEEPS_NOTHING.test(f.source)).map((f) => f.file);

describe('architecture — Ask is an extra: no page depends on it, and it keeps nothing', () => {
  it('only the host imports Ask, and only the layout imports the host', () => {
    const files = walk('src');
    expect(askImportViolations(files)).toEqual([]);
    // The two edges are real, so the scan reads what it says.
    const edges = files.flatMap((f) => specifiersOf(f).map((s) => `${f.file} -> ${withoutExtension(targetOf(f.file, s))}`));
    expect(edges).toContain('src/app/(app)/AskHost.tsx -> src/components/ask/Ask');
    expect(edges).toContain(`${ASK_LAYOUT} -> ${ASK_HOST}`);
  });

  it('planted: a page, a shell file or a shared control importing Ask is red, by any path; so is a page importing the host', () => {
    const plant = (file: string, source: string): SourceFile => ({ file, source });
    for (const [file, source] of [
      ['src/app/(app)/overview/OverviewView.tsx', "import { Ask } from '@/components/ask/Ask';"],
      ['src/app/(app)/items/ItemsList.tsx', "import { ASK } from '../../../copy/ask';"],
      ['src/components/shell/AppFrame.tsx', "import { askTopics } from '@/lib/ask/results';"],
      ['src/components/ui/Button.tsx', "import type { AskTopic } from '@/lib/api/ask';"],
      ['src/app/(app)/overview/page.tsx', "const a = await import('@/components/ask/AskPanel');"],
      ['src/app/(app)/overview/page.tsx', "import { AskHost } from '../AskHost';"],
    ] as const) {
      expect(askImportViolations([plant(file, source)]), source).toHaveLength(1);
    }
    expect(askImportViolations([plant('src/components/ask/New.tsx', "import { ASK } from '@/copy/ask';"), plant(ASK_LAYOUT, "import { AskHost } from './AskHost';")])).toEqual([]);
  });

  // Sales orders and invoices carry money and have their own readers. Ask's rows are the server's answer, and need none of them.
  it('no Ask file reads through a page’s own readers of sales; a planted one is red', () => {
    const readsSales = (files: readonly SourceFile[]) => files.filter((f) => isAskPlace(f.file) || isAskHost(f.file)).flatMap((f) => specifiersOf(f).filter((s) => under(withoutExtension(targetOf(f.file, s)), 'src/lib/sales')).map((s) => `${f.file}: '${s}'`));
    expect(readsSales(walk('src'))).toEqual([]);
    expect(readsSales([{ file: 'src/lib/ask/new.ts', source: "import { loadSalesOrders } from '../sales/orders';" }])).toHaveLength(1);
  });

  it('Ask’s files import only their own places and the named shared ones; planted imports are red', () => {
    const files = walk('src');
    expect(askOwnImportViolations(files)).toEqual([]);
    const ask = 'src/lib/ask/new.ts';
    for (const [file, source] of [
      [ask, "import { loadItems } from '../items/wired';"],
      [ask, "import { readSession } from '../bff/server/session';"],
      ['src/components/ask/New.tsx', "import { ITEMS } from '@/copy/items';"],
      ['src/components/ask/New.tsx', "const m = await import('@/lib/overview/wired');"],
      ['src/components/ask/New.tsx', "import { DECLARED_ROUTES } from '@/lib/routes';"],
      [`${ASK_HOST}.tsx`, "import { ItemsList } from './items/ItemsList';"],
    ] as const) {
      expect(askOwnImportViolations([{ file, source }]), source).toHaveLength(1);
    }
    // The host's own three, and a package.
    expect(askOwnImportViolations([{ file: `${ASK_HOST}.tsx`, source: "import { DECLARED_ROUTES } from '@/lib/routes';\nimport { useApiCaller } from './BffProvider';\nimport { useRef } from 'react';" }])).toEqual([]);
  });

  it('Ask calls exactly its two operations, by name; a third, or one whose name is worked out, is red', () => {
    const files = walk('src');
    expect(askCalledOperations(files)).toEqual(["'AskAssistant'", "'GetAssistantTopics'"]);
    const others = ["caller.call('ListItems');", 'caller.call(name);', "caller?.call<Item>(\n  'ListItems', {});"];
    // Without the dot: taken out of the caller, renamed on the way, reached by its name, or handed on.
    others.push("const { call } = caller; call('ListItems');", "const { call: run } = caller; run('ListItems');", "caller['call']('ListItems');", 'const run = caller.call;');
    for (const source of others) {
      expect(askCalledOperations([...files, { file: 'src/lib/ask/new.ts', source }]).length, source).toBeGreaterThan(2);
    }
  });

  it('no Ask file names a store, the address, the console or raw HTML; planted ones are red', () => {
    expect(askTermViolations(walk('src'))).toEqual([]);
    const file = 'src/components/ask/New.tsx';
    for (const source of ["localStorage.setItem('q', q);", 'window.history.pushState(q);', 'location.assign(q);', 'console.log(q);', '<p dangerouslySetInnerHTML={{ __html: a }} />;']) {
      expect(askTermViolations([{ file, source }]), source).toEqual([file]);
    }
    expect(askTermViolations([{ file: 'src/app/(app)/items/X.tsx', source: 'console.log(1);' }])).toEqual([]);
  });
});
