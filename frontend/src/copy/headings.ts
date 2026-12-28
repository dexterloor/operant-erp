// "Not {participle}" banner headings (ux-copy-frontend.md §3 heading rule; Rev 3 item 2). A refused single-request
// action takes the bare heading; the body is the server's sentence, never stored here. Only the headings B-4 step 2
// uses are here; later steps add theirs.

/** §2.2 Refusals: "business-rule banner, heading 'Not deleted'". RULED. */
export const NOT_DELETED = 'Not deleted';
/** §2.3 Refusals: "heading 'Not restored'". RULED. */
export const NOT_RESTORED = 'Not restored';
/** warehouses-ux-copy.md B-4 refusal heading (RULED, the heading rule): the create page's banner. */
export const NOT_CREATED = 'Not created';
/** B-5 Add location's refusal heading (the button is Add; warehouses-ux-copy.md, NEW). */
export const NOT_ADDED = 'Not added';
/** suppliers-ux-copy.md Revision 1 — FINAL S-6 `NOT_REMOVED` (the heading rule: the catalogue's button is Remove, §B-9). */
export const NOT_REMOVED = 'Not removed';
/** purchase-orders-ux-copy.md B-7 / `:166` (CONFIRMS the heading rule, `ux-copy-frontend.md` §3: Cancel → Not cancelled): Cancel order's refusal heading (PO-7). */
export const NOT_CANCELLED = 'Not cancelled';
/** purchase-orders-ux-copy.md B-6 (the heading rule, `ux-copy-frontend.md` §3: the button says Approve → Not approved): Approve's refusal heading (PO-8). */
export const NOT_APPROVED = 'Not approved';
/** GR-2: Record receipt refused (UX B-0 heading rule: Record/Receive → Not recorded; purchase-orders-ux-copy.md :168). */
export const NOT_RECORDED = 'Not recorded';
/** Stock ST-3c-2: a refused stock move (stock-st3c-ux-copy.md §0; the heading rule: Move → Not moved). */
export const NOT_MOVED = 'Not moved';
/** Sales S-1b: Ship refused (s1b-ux-copy.md key 31; the heading rule: Ship → Not shipped). */
export const NOT_SHIPPED = 'Not shipped';
/** Invoices F-2b: Issue invoice refused (f2-ux-copy.md key 86; the heading rule: Issue → Not issued). */
export const NOT_ISSUED = 'Not issued';
/** Credit without a return refused (the heading rule: Credit → Not credited). */
export const NOT_CREDITED = 'Not credited';
/** Invoices F-2c: Reverse payment refused (f2-ux-copy.md key 86; the heading rule: Reverse → Not reversed). Record payment reuses NOT_RECORDED. */
export const NOT_REVERSED = 'Not reversed';
/** A decision on a return that couldn't be undone (the heading rule: Undo → Not undone). */
export const NOT_UNDONE = 'Not undone';
/** Invoices F-2d: Void invoice refused (f2-ux-copy.md key 86; the heading rule: Void → Not voided). */
export const NOT_VOIDED = 'Not voided';
/** FE-R42: a 403 on an invoice action after an earlier press lost its answer: that press may have landed, so no "Not …" heading. UX TO CONFIRM. */
export const PERMISSION_NEEDED = 'Permission needed';
/** FE-R89: no access, or not found, on an order's Cancel, Delete or Restore after an earlier press lost its answer: that press may have landed, so no "Not …" heading. UX TO CONFIRM. */
export const CANT_TELL = "We can't tell whether this was done.";
/** FE-R42: a repeated Reverse payment that wasn't sent, because the invoice now carries another payment. UX TO CONFIRM. */
export const ANOTHER_PAYMENT = 'Another payment was recorded';
/** BK-69: a repeated payment or reversal refused because the invoice changed: the first press may have landed, so no "Not …" heading. UX TO CONFIRM. */
export const INVOICE_CHANGED = 'Invoice changed';
/** Switching a person's account off refused (person-switch-design.md C-13; the heading rule: Switch off → Not switched off). UX TO CONFIRM. */
export const NOT_SWITCHED_OFF = 'Not switched off';
/** Switching a person's account on refused (person-switch-design.md C-13; the heading rule: Switch on → Not switched on). UX TO CONFIRM. */
export const NOT_SWITCHED_ON = 'Not switched on';

/**
 * b4-owed-copy.md Rev 2 R1-1; the B-3a fallback phrasing, F16, confirmed by ux-confirm-b4.md: where the client cannot know whether the
 * request committed (lost connection, 5xx), the heading names the failure instead of "Not {participle}". The one home
 * of these two headings for every B-4 surface (person dialogs, bulk, checklist, picker, Waiting group; b4-final-red F).
 */
export const COULD_NOT_REACH = "We couldn't reach the server.";
export const WENT_WRONG = 'Something went wrong on our side.';

/**
 * b4-owed-copy.md Rev 2 R1-7 step 5, confirmed by ux-confirm-b4.md: a 409/422 refusal that carries no `message` (incl.
 * `idempotency-key-conflict`, step 2). Steps 3–4: any other refusal renders the server's `message`. Surface-neutral, so
 * it lives here with the headings (b4-final-red F).
 */
export const REFUSED_WITHOUT_MESSAGE = "This change wasn't made. Reload the page to see where things stand, then try again.";

/**
 * items-i3-ux.md Revision 1 FINAL F-5 #1 (NEW, L-9): the last paragraph of a form's banner when the same 422 carries an
 * out-of-form sentence AND at least one field sentence (the item, warehouse and location create and edit forms). Never
 * on any other banner. Home ARCH TO CONFIRM (items-i3-design.md Revision 1 FINAL §2).
 */
export const MIXED_FIELDS_TOO = 'Check the marked fields below too.';

/** Round-6 §3.10 / ux-copy-frontend.md §3: the checklist's Save changes (B-4 step 4; R1-5 and R1-6 use it too). */
export const NOT_SAVED = 'Not saved';

/**
 * The picker (B-4 step 5): R4-1 headings carry the role, because one Save sends several requests and banners stack
 * (review L-4). Bodies are the server's sentences. RULED/NEW per ux-copy-frontend.md R4-1.
 */
export const notGiven = (role: string) => `Not given: ${role}`;
export const notProposed = (role: string) => `Not proposed: ${role}`;
export const notTakenAway = (role: string) => `Not taken away: ${role}`;
/** R4-1: the Waiting group's action headings (house heading rule). */
export const NOT_CONFIRMED = 'Not confirmed';
export const NOT_REJECTED = 'Not rejected';
export const NOT_WITHDRAWN = 'Not withdrawn';
