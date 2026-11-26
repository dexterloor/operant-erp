// Hand-mirrored from `backend/src/Modules/Customers/ApiResource/CustomerResource.php` (served schema `Customer` in
// `contracts/openapi.json`). Checked both ways by C-1 (`test/contract/wireParity.test.ts`; names only). This file imports
// nothing (A-18). Wire field names stay snake_case, as served. Customers C-1 mirrors the read shapes the list, the
// read-only page and its Contacts and Addresses sections show (customers-plan.md Revision 1 R1-8): `Customer`,
// `CustomerContact`, `CustomerAddress` (served schemas of the same names, from `CustomerContactResource.php` and
// `CustomerAddressResource.php`). The four `customer` columns nothing writes (`email`, `phone`,
// `credit_limit`, `is_active`, RESIDUAL_GAPS.md G-36) are not served and are never mirrored here. Customers C-2a adds
// `UpdateCustomerInput` (served `Customer.UpdateCustomerInput.jsonMergePatch`), and, from C-2a, the one Save refusal code
// the family branches on (`CUSTOMER_SAVE_REFUSAL`). Customers C-4a adds the contact write bodies
// (`CreateCustomerContactInput`, `UpdateCustomerContactInput`) and, from C-4a, the two contact refusal codes the family
// branches on (`CONTACT_ADD_REFUSAL`, `CONTACT_SAVE_REFUSAL`). Customers C-4b adds Remove contact's refusal code
// (`CONTACT_REMOVE_REFUSAL`); `DeleteCustomerContact` has no body to mirror. Customers C-5a adds the address write bodies
// (`CreateCustomerAddressInput`, `UpdateCustomerAddressInput`) and the two address refusal codes the family branches on
// (`ADDRESS_ADD_REFUSAL`, `ADDRESS_SAVE_REFUSAL`). Customers C-5b adds Remove address's refusal code
// (`ADDRESS_REMOVE_REFUSAL`); `DeleteCustomerAddress` has no body to mirror. Customers C-2b (BK-47) adds the shared-name
// rule to `CUSTOMER_SAVE_REFUSAL`, its Restore twin `CUSTOMER_RESTORE_REFUSAL`, and the query switch `ALLOW_SHARED_NAME`
// (b4-architecture.md Revision 13 R13-1); `RestoreCustomer` has no body.

/** `GetCustomer` / `ListCustomers` item. */
export interface Customer {
  id: string;
  code: string;
  name: string;
  country_code: string;
  currency_code: string;
  /** A whole number of days (served `integer`). Shown as `{n} days` / `1 day` / `0 days`. */
  payment_terms_days: number;
  archived_at: string | null;
}

/** `ListCustomerContacts` item (served order: primary first, then oldest first). */
export interface CustomerContact {
  id: string;
  name: string;
  /** The contact's, never the customer's (G-36). Null when not given. */
  email: string | null;
  phone: string | null;
  is_primary: boolean;
}

/** `ListCustomerAddresses` item (served order: `kind, created_at, id`; the page re-orders it, see `orderAddresses`). */
export interface CustomerAddress {
  id: string;
  /** Served as a plain string: `shipping` and `billing` today; any other value is shown as sent. */
  kind: string;
  line: string;
  city: string;
  postal_code: string;
  country_code: string;
}

/**
 * `CreateCustomer`'s body (served `Customer.CreateCustomerInput`; Customers C-3, customers-c3-design.md D-12). New customer
 * copies the five members by name, never by spread: Code and Name as typed, Country and Currency upper-cased as typed, and
 * `payment_terms_days` omitted when the field is exactly empty (Revision 1 U-1: the column default is stored). Nothing from
 * G-36 (`email`, `phone`, `credit_limit`, `is_active`) is ever sent.
 */
export interface CreateCustomerInput {
  code?: string;
  name?: string;
  country_code?: string;
  currency_code?: string;
  /**
   * A typed non-integer is sent as typed so the server's own sentence shows (Revision 9 R9-2); the served schema says
   * integer. Omitted when the field is empty.
   */
  payment_terms_days?: number | string;
}

/**
 * `UpdateCustomer`'s merge-patch body (served `Customer.UpdateCustomerInput.jsonMergePatch`). Every member is optional.
 * `name` is mirrored because the served schema has it, but C-2a never sends it: the editor's fields are Code, Country,
 * Currency and Payment terms (customers-plan.md Revision 1 — FINAL R1-5; a rename ships at C-2b with the shared-name
 * dialog). The customer page sends only the changed ones and never `null`.
 */
export interface UpdateCustomerInput {
  code?: string;
  name?: string;
  country_code?: string;
  currency_code?: string;
  /**
   * A typed non-integer is sent as typed so the server's own sentence shows (Revision 9 R9-2); the served schema says
   * integer.
   */
  payment_terms_days?: number | string;
}

/**
 * The one `UpdateCustomer` refusal code the customer page branches on (customers-c2a-ux-copy.md Revision 1a D-6; the
 * `ROLE_RESTORE_REFUSAL` shape). A Save refused `customer.is_archived` re-reads the customer, and the re-read decides which
 * client sentence shows: archived → R3 as sent (C-2b; another rule keeps K-15, D-1), live → `archivedThenRestored` (K-16),
 * failed → `archivedAtSave` (K-17). In C-2a, the server's own sentence (R3, "…until it's restored.") named a restore no web
 * surface offered, so it was never rendered. At C-2b, which ships Restore customer, only K-15's branch is removed (an archived
 * re-read then renders R3 as sent); K-16 and K-17 stay while a Save can meet a customer that is no longer, or not provably,
 * archived. Only the Save result branches on it, compared in `lib/customers/wired.ts` only: `DeleteCustomer` (C-6) raises
 * the same rule with another sentence (R7), so no operation-independent rule→copy table may hold this key. Not pinned
 * against other importers (customers-plan.md Revision 1c R1c-2 item 5; ARCH decides whether to pin it).
 */
export const CUSTOMER_SAVE_REFUSAL = {
  archived: 'customer.is_archived',
  /**
   * Customers C-2b (BK-47, b4-architecture.md Revision 13 R13-1): a Save that renames the customer to a name another customer,
   * live or archived, already has is refused 409 with this rule. Mapped to the `shared-name` kind (the ST-9a dialog) only when the
   * Save was sent WITHOUT `ALLOW_SHARED_NAME`; a confirmed resend's answer takes the ordinary path.
   */
  sharedName: 'customer.name_is_shared',
} as const;

/**
 * The one `RestoreCustomer` refusal code the customer page branches on (Customers C-2b, BK-47; the `ROLE_RESTORE_REFUSAL`
 * shape): a restore whose name another customer, live or archived, already has is refused 409 with it. Mapped to `shared-name` only
 * when the restore was sent without `ALLOW_SHARED_NAME`, compared in `lib/customers/wired.ts` only.
 */
export const CUSTOMER_RESTORE_REFUSAL = {
  sharedName: 'customer.name_is_shared',
} as const;

/**
 * The one `CreateCustomer` refusal code New customer branches on (Customers C-3, BK-47; one constant per operation, the
 * file's rule — ARCH TO CONFIRM against reusing `CUSTOMER_SAVE_REFUSAL.sharedName`): a create whose name another customer,
 * live or archived, already has is refused 409 with it. Mapped to `shared-name` only when the create was sent without
 * `ALLOW_SHARED_NAME`, compared in `lib/customers/wired.ts` only. A code collision (R1) is never this rule: the server checks
 * the code first.
 */
export const CUSTOMER_CREATE_REFUSAL = {
  sharedName: 'customer.name_is_shared',
} as const;

/**
 * The "do it anyway" switch (BK-47, R13-1): a boolean QUERY parameter declared on exactly `CreateCustomer`,
 * `UpdateCustomer` and `RestoreCustomer` (`contracts/openapi.json`; contract test `test/contract/sharedNameSwitch.test.ts`).
 * A first send never carries it; only the person's **Save anyway** / **Restore anyway** resend does, with the constant
 * value `true`. The literal `allow_shared_name` lives in this file only (architecture.test.ts).
 */
export const ALLOW_SHARED_NAME = { name: 'allow_shared_name', value: 'true' } as const;

/**
 * `CreateCustomerContact`'s body (served `CustomerContact.CreateCustomerContactInput`). Add contact sends `name` as typed,
 * `is_primary` always (a JSON boolean, `false` when unchecked), and omits an empty Email or Phone (`minLength: 1`).
 */
export interface CreateCustomerContactInput {
  name: string;
  email?: string | null;
  phone?: string | null;
  is_primary?: boolean;
}

/**
 * `UpdateCustomerContact`'s merge-patch body (served `CustomerContact.UpdateCustomerContactInput.jsonMergePatch`). Every
 * member is optional; Edit sends the changed ones only, a cleared Email or Phone as `null`.
 */
export interface UpdateCustomerContactInput {
  name?: string;
  email?: string | null;
  phone?: string | null;
  is_primary?: boolean;
}

/**
 * The one `CreateCustomerContact` refusal code Add contact branches on (customers-plan-c4c5.md Revision 0 F-1; the
 * `CUSTOMER_SAVE_REFUSAL` shape). Any refusal without field errors re-reads the customer inside the action; when the rule
 * is this one, a live re-read shows `ADD_CONTACT.archivedThenRestored` and a failed one `archivedAtAdd`. An archived
 * re-read shows the interim `ADD_CONTACT.archived` whatever the rule (copy D-15). At C-2b, which ships Restore customer,
 * the interim `archived` branch goes (an archived re-read then renders S-1 as sent); `archivedThenRestored` and
 * `archivedAtAdd` stay (copy D-1). Compared only inside `contactCreate` in `lib/customers/wired.ts` (P-1).
 */
export const CONTACT_ADD_REFUSAL = {
  archived: 'customer.is_archived',
} as const;

/**
 * The one `UpdateCustomerContact` refusal code Edit contact branches on (the `CONTACT_ADD_REFUSAL` shape): a live re-read
 * → `EDIT_CONTACT.archivedThenRestored`, a failed one → `archivedAtSave`, an archived one → the interim
 * `EDIT_CONTACT.archived` whatever the rule. At C-2b only the interim `archived` branch goes (copy D-1). Compared only
 * inside `contactSave` in `lib/customers/wired.ts` (P-1).
 */
export const CONTACT_SAVE_REFUSAL = {
  archived: 'customer.is_archived',
} as const;

/**
 * The one `DeleteCustomerContact` refusal code Remove contact branches on (customers-plan-c4c5.md Revision 1 R1-3 I-8b; the
 * `CONTACT_SAVE_REFUSAL` shape). Any refusal re-reads the customer inside the action; an archived re-read shows the interim
 * `REMOVE_CONTACT.archived` whatever the rule; when the rule is this one, a live re-read shows
 * `REMOVE_CONTACT.archivedThenRestored` and a failed one `archivedAtRemove`, each Close only. At C-2b only the interim
 * `archived` branch goes (copy D-1). Compared only inside `contactDelete` in `lib/customers/wired.ts` (P-1).
 */
export const CONTACT_REMOVE_REFUSAL = {
  archived: 'customer.is_archived',
} as const;

/**
 * `CreateCustomerAddress`'s body (served `CustomerAddress.CreateCustomerAddressInput`): all five members required. `kind`
 * is one of the served enum's values (`billing`, `shipping`); Add address sends each text as typed (spaces too: the
 * server's S-11 shows beside the field) and the Country upper-cased as typed.
 */
export interface CreateCustomerAddressInput {
  kind: 'billing' | 'shipping';
  line: string;
  city: string;
  postal_code: string;
  country_code: string;
}

/**
 * `UpdateCustomerAddress`'s merge-patch body (served `CustomerAddress.UpdateCustomerAddressInput.jsonMergePatch`). Every
 * member is optional; Edit sends the changed ones only, never `null` (each is required on the row).
 */
export interface UpdateCustomerAddressInput {
  kind?: 'billing' | 'shipping';
  line?: string;
  city?: string;
  postal_code?: string;
  country_code?: string;
}

/**
 * The one `CreateCustomerAddress` refusal code Add address branches on (customers-plan-c4c5.md Revision 0 J-6; the
 * `CONTACT_ADD_REFUSAL` shape). Any refusal without field errors re-reads the customer inside the action; when the rule is
 * this one, a live re-read shows `ADD_ADDRESS.archivedThenRestored` and a failed one `archivedAtAdd`. An archived re-read
 * shows the interim `ADD_ADDRESS.archived` whatever the rule (copy D-15). At C-2b only the interim `archived` branch goes
 * (copy D-1). Compared only inside `addressCreate` in `lib/customers/wired.ts` (P-1).
 */
export const ADDRESS_ADD_REFUSAL = {
  archived: 'customer.is_archived',
} as const;

/**
 * The one `UpdateCustomerAddress` refusal code Edit address branches on (the `CONTACT_SAVE_REFUSAL` shape): a live re-read
 * → `EDIT_ADDRESS.archivedThenRestored`, a failed one → `archivedAtSave`, an archived one → the interim
 * `EDIT_ADDRESS.archived` whatever the rule. At C-2b only the interim `archived` branch goes (copy D-1). Compared only
 * inside `addressSave` in `lib/customers/wired.ts` (P-1).
 */
export const ADDRESS_SAVE_REFUSAL = {
  archived: 'customer.is_archived',
} as const;

/**
 * The one `DeleteCustomerAddress` refusal code Remove address branches on (customers-plan-c4c5.md Revision 0 J-6; the
 * `CONTACT_REMOVE_REFUSAL` shape). Any refusal re-reads the customer inside the action; an archived re-read shows the
 * interim `REMOVE_ADDRESS.archived` whatever the rule; when the rule is this one, a live re-read shows
 * `REMOVE_ADDRESS.archivedThenRestored` and a failed one `archivedAtRemove`, each Close only. At C-2b only the interim
 * `archived` branch goes (copy D-1). Compared only inside `addressDelete` in `lib/customers/wired.ts` (P-1).
 */
export const ADDRESS_REMOVE_REFUSAL = {
  archived: 'customer.is_archived',
} as const;
