// Administration > Audit log (audit-log-design.md Revision 1, as changed by audit-log-final-red.md). UX TO CONFIRM all of it; SEC also
// the first two groups; PO also `sales_return.created` and `credit_note.return_decided`. This is the one place an event code is typed
// (R22-2): test/contract/auditEvents.test.ts holds the codes equal to the contract's list, so a new event is red until it has a sentence.

/** Every event's sentence, in groups, in the order a person would look for them. */
export const AUDIT_EVENT_GROUPS: readonly { readonly name: string; readonly events: Readonly<Record<string, string>> }[] = [
  {
    name: 'Sign-in and passwords',
    events: {
      'auth.login.success': 'Signed in',
      'auth.login.failure': 'Sign-in failed',
      'auth.login.tenant_inactive': "Sign-in refused: the workspace wasn't active",
      'auth.login.credential_mismatch': "Sign-in refused: the saved password record didn't pass its check",
      'auth.password_reset.issued': 'A link to set a password was sent',
      'auth.credential.identity_mismatch': "No password link was sent: the saved email record didn't pass its check",
      'auth.password.reset': 'Password set from an emailed link',
      'auth.password.changed': 'Changed their own password',
      'auth.password.guess_limit': 'Was signed out everywhere: too many wrong current passwords',
    },
  },
  {
    name: 'Access and exports',
    events: {
      'authz.permission.denied': "Was refused: they didn't have the permission",
      'data.export.completed': 'Ran an export of a list',
      'ai.question.asked': 'Asked a question in Ask',
    },
  },
  {
    name: 'People and roles',
    events: {
      'user.created': 'Added a person',
      'user.updated': "Changed a person's name",
      'user.deactivated': "Switched off a person's account",
      'user.reactivated': "Switched on a person's account",
      'user.deleted': 'Deleted a person',
      'user.restored': 'Restored a person',
      'role.assigned': 'Gave a person a role',
      'role.revoked': 'Took a role away from a person',
      'role.assignment_proposed': 'Proposed giving a person a role',
      'role.assignment_rejected': 'Rejected a role proposal',
      'role.assignment_cancelled': 'Withdrew a role proposal',
      'role.assignment_lapsed': 'A role proposal ended without a decision',
      'role.permissions_changed': 'Created a role or changed its permissions',
      'role.updated': "Changed a role's name or description",
      'role.deleted': 'Deleted a role',
      'role.restored': 'Restored a role',
    },
  },
  {
    name: 'Purchasing',
    events: {
      'purchase_order.placed': 'Approved a purchase order',
      'purchase_order.expected_date_changed': 'Changed the expected delivery of a purchase order',
      'purchase_order.cancelled': 'Cancelled a purchase order',
      'purchase_order.deleted': 'Deleted a draft purchase order',
      'purchase_order.restored': 'Restored a draft purchase order',
      'goods_receipt.created': 'Recorded a goods receipt',
      'supplier.created': 'Added a supplier',
      'supplier.updated': 'Changed a supplier',
      'supplier.deleted': 'Deleted a supplier',
      'supplier.restored': 'Restored a supplier',
      'supplier_product.created': "Added an item to a supplier's catalogue",
      'supplier_product.updated': "Changed an item in a supplier's catalogue",
      'supplier_product.deleted': "Removed an item from a supplier's catalogue",
    },
  },
  {
    name: 'Sales',
    events: {
      'sales_order.confirmed': 'Confirmed a sales order',
      'sales_order.cancelled': 'Cancelled a sales order',
      'sales_order.deleted': 'Deleted a draft sales order',
      'sales_order.restored': 'Restored a draft sales order',
      'fulfilment.created': 'Recorded a shipment',
      'invoice.issued': 'Issued an invoice',
      'invoice.paid': 'Recorded a payment',
      'invoice.payment_reversed': 'Reversed a payment',
      'invoice.voided': 'Voided an invoice',
      'sales_return.created': 'Recorded a return',
      'credit_note.issued': 'Issued a credit note',
      'credit_note.return_decided': "Recorded or undid a decision on whether a return's goods were units already credited without a return",
      'customer.created': 'Added a customer',
      'customer.updated': 'Changed a customer',
      'customer.deleted': 'Deleted a customer',
      'customer.restored': 'Restored a customer',
      'customer_contact.created': 'Added a customer contact',
      'customer_contact.updated': 'Changed a customer contact',
      'customer_contact.deleted': 'Removed a customer contact',
      'customer_address.created': 'Added a customer address',
      'customer_address.updated': 'Changed a customer address',
      'customer_address.deleted': 'Removed a customer address',
    },
  },
  {
    name: 'Inventory',
    events: {
      'stock_movement.adjusted': 'Counted or moved stock',
      'inventory_item.updated': 'Changed an item',
      'inventory_item.deleted': 'Deleted an item',
      'inventory_item.restored': 'Restored an item',
      'warehouse.created': 'Added a warehouse',
      'warehouse.updated': 'Changed a warehouse',
      'warehouse.deleted': 'Deleted a warehouse',
      'warehouse.restored': 'Restored a warehouse',
      'storage_location.created': 'Added a location',
      'storage_location.updated': 'Changed a location',
      'storage_location.deleted': 'Deleted a location',
      'storage_location.restored': 'Restored a location',
    },
  },
  {
    name: 'Workspace',
    events: {
      'tenant_settings.updated': "Changed the workspace's display name",
    },
  },
];

/** Every code, in the groups' order: the filter's choices, and the only kinds its address may name. */
export const AUDIT_EVENT_CODES: readonly string[] = AUDIT_EVENT_GROUPS.flatMap(({ events }) => Object.keys(events));

/** One of the filter's choices: "People and roles: Deleted a role". */
export function auditEventOption(code: string): string {
  const group = AUDIT_EVENT_GROUPS.find(({ events }) => Object.hasOwn(events, code));
  return group === undefined ? code : `${group.name}: ${group.events[code]}`;
}

const NO_DESCRIPTION = 'Something this page has no description for yet';

/** An event's sentence. For a code with none, the fallback and the code itself, which the page shows after it. */
export function auditEventSentence(code: string): { readonly sentence: string; readonly unknownCode: string | null } {
  for (const { events } of AUDIT_EVENT_GROUPS) if (Object.hasOwn(events, code)) return { sentence: events[code]!, unknownCode: null };
  return { sentence: NO_DESCRIPTION, unknownCode: code };
}

/**
 * What an order's own History says of a changed expected delivery, where the days are served. `before` and `after` are days as they are
 * written, or null for none; never both null.
 */
export function expectedDateSentence(before: string | null, after: string | null): string {
  if (before === null) return `Set the expected delivery to ${after}`;
  if (after === null) return `Cleared the expected delivery, which was ${before}`;
  return before === after ? `Changed the expected delivery, which is still ${after}` : `Changed the expected delivery from ${before} to ${after}`;
}

const RECORD_WORDS: Readonly<Record<string, string>> = {
  app_user: 'Person',
  role: 'Role',
  purchase_order: 'Purchase order',
  goods_receipt: 'Goods receipt',
  sales_order: 'Sales order',
  fulfilment: 'Shipment',
  invoice: 'Invoice',
  sales_return: 'Return',
  credit_note: 'Credit note',
  customer: 'Customer',
  customer_contact: 'Customer contact',
  customer_address: 'Customer address',
  supplier: 'Supplier',
  supplier_product: 'Supplier catalogue entry',
  inventory_item: 'Item',
  warehouse: 'Warehouse',
  storage_location: 'Location',
  stock_movement: 'Stock movement',
  tenant_settings: 'Workspace settings',
  /** Only ever on a refused action: the role-proposal events are about a person. */
  role_grant_proposal: 'Role proposal',
};

/** The kind of record a row is about. */
export const auditRecordWord = (type: string): string => (Object.hasOwn(RECORD_WORDS, type) ? RECORD_WORDS[type]! : 'Another kind of record');

/** Above every list of events. The zone is the one the browser reported at sign-in (UTC when it reported none). */
const newestFirst = (timeZone: string) => `Most recent first. Times use the ${timeZone.replaceAll('_', ' ')} time zone, set when you signed in.`;

export const AUDIT_LOG = {
  heading: 'Audit log',
  /** "You don't have access to the audit log." */
  resourcePlural: 'the audit log',
  when: 'When',
  whatHappened: 'What happened',
  who: 'Who',
  newestFirst,
  /** Always above the rows. */
  notice: (timeZone: string): readonly string[] => [
    newestFirst(timeZone),
    'For sign-ins and password links, Who is the account, not necessarily the person using it.',
    "Some failed sign-ins and refused actions aren't recorded, so there may have been more than you see here.",
    "Reasons, notes and the values that changed aren't shown here.",
  ],
  /** Under today's name, when the person had another name at the time. */
  recordedAs: (name: string) => `Recorded as ${name}`,
  /** The record link's accessible name: many rows say "Person". Starts with the visible word. */
  recordLinkName: (record: string, sentence: string, when: string) => `${record}, ${sentence}, ${when}`,
  loadFailed: "The audit log couldn't be loaded.",
  noneYet: 'Nothing has been recorded yet.',
  /** The rows on this page, never a total (TB-2b). */
  footer: (n: number) => `${n} shown`,
  shown: (n: number) => (n === 1 ? '1 event shown.' : `${n} events shown.`),
} as const;

/** One kind of event, or one person (Commit A-2). */
export const AUDIT_LOG_FILTER = {
  label: 'Kind of event',
  everyKind: 'Every kind of event',
  apply: 'Show',
  onlyEvent: (sentence: string) => `Showing only: ${sentence}.`,
  /** "Account", as the link on the person's page says: someone else may have tried to sign in to it. */
  onlyPerson: (name: string) => `Showing only ${name}'s account.`,
  /** The page has no row to take the name from. */
  onlyUnnamedPerson: "Showing only one person's account.",
  clear: 'Show everything',
  noneOfEvent: 'No events of this kind.',
  noneForPerson: 'No events for this account.',
  unknown: "This link asks for a filter we don't recognise.",
} as const;

/** Served newest first, so Older sends the next cursor. A page's sentence ends with its first event. */
export const AUDIT_LOG_PAGING = {
  pager: { previous: 'Newer', next: 'Older' },
  liveRange: (n: number, newest: string, oldest: string, sentence: string) => `${n} events shown, from ${newest} back to ${oldest}, starting with ${sentence}.`,
  liveRangeSameTime: (n: number, when: string, sentence: string) => `${n} events shown, all at ${when}, starting with ${sentence}.`,
  liveOne: (when: string, sentence: string) => `1 event shown, ${when}, ${sentence}.`,
  noMore: {
    heading: 'There are no more events here.',
    body: 'The page you asked for came back empty.',
    action: 'Back to the first page',
  },
} as const;

/** What is spoken after a page press: `n` rows, their newest and oldest times as shown (no seconds), and the first one's sentence. */
export function auditPageShown(n: number, newest: string, oldest: string, sentence: string): string {
  if (n === 1) return AUDIT_LOG_PAGING.liveOne(newest, sentence);
  return newest === oldest ? AUDIT_LOG_PAGING.liveRangeSameTime(n, newest, sentence) : AUDIT_LOG_PAGING.liveRange(n, newest, oldest, sentence);
}

/**
 * What each kind of record's History lists and leaves out, always shown with it. Never "complete", never "no changes": much of what
 * people do to a record isn't recorded. A page can't show a History whose record has no sentence here.
 */
export const HISTORY_COVERS = {
  purchase_order:
    "This shows recorded approvals, cancellations, deletions and restores of this order, and changes to its expected delivery after approval, and who made them. A cancellation shows its reason, if one was given. Raising the order, edits to a draft and goods received aren't listed.",
  // UX to confirm, with the reason sentence above.
  sales_order:
    "This shows recorded confirmations, cancellations, deletions and restores of this order, and who made them. A cancellation shows its reason, if one was given. Raising the order, edits to a draft, shipments and returns aren't listed.",
  // UX to confirm. Only a count and a move have a History: any other movement's facts stand on the document it came from.
  stock_movement: 'This shows who recorded this count or move, and when. It shows their note, if they wrote one.',
  tenant_settings:
    "This shows recorded changes to the workspace's display name, and who made them. The old and new names aren't shown, and setting up the workspace isn't listed.",
  // UX to confirm. "Recorded": the time is when it was recorded, not when the money arrived, and "who" isn't who paid.
  invoice:
    "This shows when this invoice was recorded as issued, paid or voided, when a payment was reversed, and who recorded each. Credit notes and returns aren't listed, and reasons aren't shown.",
  // UX to confirm. Only a credit note made without a return has a History; the reason stands in the page's own facts.
  credit_note:
    "This shows when this credit note was issued, when a decision about returned goods was recorded or undone, and who recorded each. Which return it was, and what was decided, aren't shown.",
  // UX confirmed. It covers the contacts' and addresses' events too: they have no sentence of their own. It doesn't say the list is
  // complete: some addresses added in October 2026 may have no event.
  customer:
    "This shows recorded changes to this customer and to its contacts and addresses, including ones since removed, and who made them. It doesn't say which contact or address, or what was changed. Orders, invoices and credit notes aren't listed. Choosing a new primary contact can add a row for the previous one too.",
  // UX confirmed, with the sentence below. This one is for a viewer who may see the catalogue. "Recorded": changes to entries made
  // from 12 to 22 October 2026 have no event.
  supplier:
    "This shows recorded changes to this supplier and to its catalogue, including entries since removed, and who made them. It doesn't say which item, or what was changed. Purchase orders aren't listed.",
} as const satisfies Readonly<Record<string, string>>;

/**
 * The sentence of a kind whose parts need a permission of their own, for a viewer without it. It is the same whatever the record holds:
 * "supplier catalogues", never "its catalogue", so it can't suggest that this supplier has one.
 */
export const HISTORY_COVERS_ALONE: Readonly<Partial<Record<keyof typeof HISTORY_COVERS, (permission: string) => string>>> = {
  supplier: (permission) =>
    `This shows recorded changes to this supplier, and who made them. It doesn't say what was changed. Changes to supplier catalogues aren't shown here: to see those you need the "${permission}" permission. Purchase orders aren't listed.`,
};

/** Before what a person wrote: an order's cancellation has a reason, a stock movement a note. UX to confirm. */
export const writtenTextLabel = (subjectType: string | null): string => (subjectType === 'stock_movement' ? 'Note:' : 'Reason:');

/** A record's own History, on its page. The columns and the paging are the audit log's. */
export const HISTORY = {
  heading: 'History',
  /** The signed-in person's own rows. */
  you: (name: string) => `${name} (you)`,
  /** On every History, whether or not anyone was renamed: shown only then, it would say so. */
  namesNow: 'People are shown by the name they have now.',
  empty: 'Nothing is recorded here yet.',
  loadFailed: "This history couldn't be loaded.",
  /**
   * Any of the permissions may be the one that was lost: the answer doesn't say which. `parts` is named only when they were asked for.
   * If only that one went, a reload shows the shorter History.
   */
  denied: (history: string, record: string, parts: string | null = null) =>
    parts === null
      ? `You can't see this history any more. It needs the "${history}" and "${record}" permissions.`
      : `You can't see this history any more. It needs the "${history}", "${record}" and "${parts}" permissions. Reload the page to see what you still can.`,
} as const;
