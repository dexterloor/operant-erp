// Typed results of the customer page's injected actions (Revision 8 R8-2; the `lib/suppliers/results.ts` shape), on the
// shared kinds in `lib/results.ts`. Framework-free (architecture.test.ts). A thrown action is treated as `unreachable`.

import type { CreateCustomerAddressInput, CreateCustomerContactInput, CreateCustomerInput, Customer, CustomerAddress, CustomerContact, UpdateCustomerAddressInput, UpdateCustomerContactInput, UpdateCustomerInput } from '../api/customers';
import type { Contention, DeleteResult, FieldErrors, Forbidden, NotFound, Refused, RestoreResult, ServerError, SessionEnded, Unreachable } from '../results';

/**
 * The customer page's editable fields, in screen order (the first field with a sentence takes focus, and `fieldErrorsFrom`
 * maps a 422's pointers onto them): Code, Name, Country, Currency, Payment terms. `name` joins at C-2b, second, after Code
 * (r13-red L-4), with the shared-name dialog (b4-architecture.md Revision 13 R13-1). A name the mirrored input lacks is a
 * type error.
 */
export const CUSTOMER_FIELDS = ['code', 'name', 'country_code', 'currency_code', 'payment_terms_days'] as const satisfies readonly (keyof UpdateCustomerInput & string)[];
export type CustomerField = (typeof CUSTOMER_FIELDS)[number];
/**
 * The body Save sends: the changed members only (never empty: Save is unavailable while nothing changed). The form gives
 * Payment terms as typed text; `customerSave` turns it into a JSON number through `wholeNumberOrText` (R9-2).
 */
export type CustomerChange = Partial<Pick<UpdateCustomerInput, CustomerField>>;

/**
 * `PATCH /customers/{id}`. `saved` carries the 200 body. `invalid` is a 422 mapped onto the form. A refusal without field
 * violations re-reads the customer (customers-plan.md Revision 1c R1c-3 test 5), and the re-read decides:
 * - `refused-archived`: the re-read found the customer archived, after ANY refusal (`customer.is_archived`, R2, P1, …).
 *   The re-read customer is already committed (the page is archived and read-only) and the page shows **Not saved** +
 *   the served sentence as sent (R3, …) above the ST-9 banner. C-2b narrowed K-15 (D-1): the own rule
 *   (`customer.is_archived`) shows R3 as sent; another rule's archived re-read keeps K-15 (`message: null`).
 * - `archived-then-restored`: refused `customer.is_archived`, and the re-read found the customer live: **Not saved** +
 *   `archivedThenRestored` (K-16). Not committed, so the person's edits stay (the supplier shape).
 * - `archived-at-save`: refused `customer.is_archived`, and the re-read failed: **Not saved** + `archivedAtSave` (K-17);
 *   the page shows its region error with Retry; the edits stay.
 * - `refused`: any other refusal whose re-read is live or failed, shown as sent (or `REFUSED_WITHOUT_MESSAGE`).
 * `sentAsOf` (C-6, `c6-delete-takeover-design.md` R1-1 item 3, the `SaveSupplierResult` shape) is the stamp taken when the
 * PATCH was sent: the page drops `saved`'s sentence and `refused-archived`'s banner when a 204 of the person's own Delete
 * customer arrived after it (the items UX ruling M-3 / T-17).
 */
export type SaveCustomerResult =
  | { kind: 'saved'; customer: Customer; sentAsOf: number }
  | SharedName
  | { kind: 'invalid'; fieldErrors: FieldErrors<CustomerField>; formErrors: string[] }
  | { kind: 'refused-archived'; message: string | null; sentAsOf: number }
  | { kind: 'archived-then-restored' }
  | { kind: 'archived-at-save' }
  | Refused
  | Forbidden
  | NotFound
  | SessionEnded
  | Unreachable
  | ServerError;

/*
 * C-2b, every `refused-archived` below: `message` is the server's sentence when the refused rule was the action's own
 * archived constant (shown as sent, R1c-4 / R1c-2), else `null` (another rule, P1 included: the narrowed interim client
 * sentence stays, because the served one may name an action the archived page lacks; D-1, UX TO CONFIRM).
 */

/**
 * Customers C-2b (BK-47, Revision 13 R13-1): a FIRST send (no switch) refused `customer.name_is_shared`. No re-read (D-1:
 * the customer was live, or archived for Restore, when refused); the screen opens the ST-9a dialog. Never returned for a
 * send that carried the switch (r13-red L-2): that answer takes the ordinary path.
 */
export interface SharedName {
  kind: 'shared-name';
}

/**
 * The form's Save: only the changed fields are sent (the form builds the body with `changedFields`). `allowSharedName`
 * (default false) is set ONLY by the dialog's **Save anyway**, which resends the refused body unchanged (r13-red M-1).
 */
export type SaveCustomerAction = (changes: CustomerChange, allowSharedName?: boolean) => Promise<SaveCustomerResult>;

/**
 * `POST /customers/{id}/restoration` (Customers C-2b; the supplier restore shape): the shared `RestoreResult` with the
 * re-read customer, plus `shared-name` on a first send. `ResendCustomerRestore` cannot return `shared-name` (R13-1c: the
 * dialog cannot reopen from a resend).
 */
export type RestoreCustomerResult = RestoreResult<{ customer: Customer }> | SharedName;
export type RestoreCustomerAction = () => Promise<RestoreCustomerResult>;
export type ResendCustomerRestore = () => Promise<RestoreResult<{ customer: Customer }>>;

/**
 * `DELETE /customers/{id}` (Customers C-6; the `DeleteSupplierAction` shape): the shared `DeleteResult`. `deleted` resolves
 * after the re-read has been committed, or reported to the page. P1 is `contention` (Delete customer stays); any other 409
 * (BK-46's four open-work sentences, R7 already archived) is `refused` as sent, Close only.
 */
export type DeleteCustomerAction = () => Promise<DeleteResult>;

/**
 * `/customers/new`'s fields, in screen order (Customers C-3, D-11: the record page's order; the first field with a 422
 * sentence takes focus). A name the mirrored create input lacks is a type error.
 */
export const CREATE_CUSTOMER_FIELDS = ['code', 'name', 'country_code', 'currency_code', 'payment_terms_days'] as const satisfies readonly (keyof CreateCustomerInput & string)[];
export type CreateCustomerField = (typeof CREATE_CUSTOMER_FIELDS)[number];
/**
 * What New customer hands its action: every field as typed (Payment terms as text). The form captures these at the press
 * (`sent`), and **Create anyway** hands the same object back, so the resend's body is the first send's byte for byte
 * (customers-c3-design.md D-3).
 */
export type CreateCustomerValues = Record<CreateCustomerField, string>;

/**
 * `POST /customers` (Customers C-3; the `CreateSupplierResult` shape plus `shared-name`). `created` carries the 201 body;
 * `invalid` a 422 mapped onto the form; `refused` a 409 (R1 code taken, P1), shown under **Not created** as sent;
 * `shared-name` only on a first send (the ST-9a dialog). No re-read: the page navigates to the new customer.
 */
export type CreateCustomerResult =
  | { kind: 'created'; customer: Customer }
  | { kind: 'invalid'; fieldErrors: FieldErrors<CreateCustomerField>; formErrors: string[] }
  | SharedName
  | Refused
  | Forbidden
  | NotFound
  | SessionEnded
  | Unreachable
  | ServerError;

/** New customer's first send: never carries the switch; a fresh Idempotency-Key per call. */
export type CreateCustomerAction = (values: CreateCustomerValues) => Promise<CreateCustomerResult>;
/**
 * **Create anyway**: the first send's values again, with the switch and a fresh key. Its type cannot return `shared-name`
 * (R13-1c: the dialog cannot reopen from a resend).
 */
export type ResendCustomerCreate = (values: CreateCustomerValues) => Promise<Exclude<CreateCustomerResult, SharedName>>;

/**
 * A contact's fields in screen order (the first field with a sentence takes focus, and `fieldErrorsFrom` maps a 422's
 * pointers onto them): Name, Email, Phone, Primary contact (customers-plan-c4c5.md Revision 0 I-9).
 */
export const CONTACT_FIELDS = ['name', 'email', 'phone', 'is_primary'] as const satisfies readonly (keyof CreateCustomerContactInput & keyof UpdateCustomerContactInput & string)[];
export type ContactField = (typeof CONTACT_FIELDS)[number];

/** What Add contact hands its action: the fields as typed and the box's state. The action builds the body. */
export interface ContactValues {
  name: string;
  email: string;
  phone: string;
  is_primary: boolean;
}

/**
 * `POST /customers/{id}/contacts`. `created` carries the 201 body. `invalid` is a 422 mapped onto the form. A refusal
 * without field violations re-reads the customer inside the action, and the re-read decides (copy D-15, R1a-1):
 * - `refused-archived`: the re-read found the customer archived, after ANY refusal. **Not added** + the served
 *   sentence as sent when the rule is the action's own archived rule; for another rule (P1, …) the interim client
 *   sentence (`message: null`; D-1), Close only; nothing is committed here (the page re-reads when the dialog goes).
 * - `archived-then-restored`: refused `customer.is_archived`, re-read live: **Not added** + `archivedThenRestored`.
 * - `archived-at-add`: refused `customer.is_archived`, re-read failed: **Not added** + `archivedAtAdd`.
 * - `refused`: any other refusal whose re-read is live or failed, shown as sent (or `REFUSED_WITHOUT_MESSAGE`).
 */
export type CreateContactResult =
  | { kind: 'created'; contact: CustomerContact }
  | { kind: 'invalid'; fieldErrors: FieldErrors<ContactField>; formErrors: string[] }
  | { kind: 'refused-archived'; message: string | null }
  | { kind: 'archived-then-restored' }
  | { kind: 'archived-at-add' }
  | Refused
  | Forbidden
  | NotFound
  | SessionEnded
  | Unreachable
  | ServerError;

/** Add contact: a fresh Idempotency-Key per call (the create does not replay on it). */
export type CreateContactAction = (values: ContactValues) => Promise<CreateContactResult>;

/** The changed members only (Edit's changed-only merge patch); a cleared Email or Phone is `null`. */
export type ContactChange = Partial<Pick<UpdateCustomerContactInput, ContactField>>;

/** `PATCH /customers/{id}/contacts/{contactId}`: the Add result's shape with `saved` and `archived-at-save`. */
export type SaveContactResult =
  | { kind: 'saved'; contact: CustomerContact }
  | { kind: 'invalid'; fieldErrors: FieldErrors<ContactField>; formErrors: string[] }
  | { kind: 'refused-archived'; message: string | null }
  | { kind: 'archived-then-restored' }
  | { kind: 'archived-at-save' }
  | Refused
  | Forbidden
  | NotFound
  | SessionEnded
  | Unreachable
  | ServerError;

/** Edit contact: no Idempotency-Key (a merge patch). */
export type SaveContactAction = (contactId: string, changes: ContactChange) => Promise<SaveContactResult>;

/**
 * `DELETE /customers/{id}/contacts/{contactId}` (customers-plan-c4c5.md Revision 1 R1-3 I-9b; no body, no key). `deleted` is
 * the 204. Any refusal re-reads the customer inside the action FIRST, and the re-read decides (copy D-15, R1a-1):
 * - `refused-archived`: the re-read found the customer archived, after ANY refusal (P1 included): **Not removed** + the
 *   served sentence as sent when the rule is the action's own archived rule; for another rule (P1, …) the interim
 *   client sentence (`message: null`; D-1), Close only.
 * - `archived-then-restored`: refused `customer.is_archived`, re-read live: **Not removed** + `archivedThenRestored`, Close
 *   only (D-2: the shared Delete dialog's `refused` leaves Close).
 * - `archived-at-remove`: refused `customer.is_archived`, re-read failed: **Not removed** + `archivedAtRemove`, Close only.
 * - `contention`: P1, decided only after a live or failed re-read (K-1 (a′)): shown as sent, Remove stays.
 * - `refused`: any other refusal whose re-read is live or failed, shown as sent (or `REFUSED_WITHOUT_MESSAGE`), Close only.
 * **A deviation from F-9's union (final RED L-2):** the three archived kinds carry the served `rule`, so the section can hand
 * the shared dialog a whole `Refused` without importing a refusal constant (P-1); the dialog never reads it.
 */
export type RemoveContactResult =
  | { kind: 'deleted' }
  | Contention
  | { kind: 'refused-archived'; rule: string; message: string | null }
  | { kind: 'archived-then-restored'; rule: string }
  | { kind: 'archived-at-remove'; rule: string }
  | Refused
  | Forbidden
  | NotFound
  | SessionEnded
  | Unreachable
  | ServerError;

/** Remove contact: no body, no Idempotency-Key (a repeat after a removal answers 404). */
export type RemoveContactAction = (contactId: string) => Promise<RemoveContactResult>;

/**
 * An address's fields in screen order (the first field with a sentence takes focus, and `fieldErrorsFrom` maps a 422's
 * pointers onto them): Kind, Address line, City, Postal code, Country (customers-plan-c4c5.md Revision 0 J-7).
 */
export const ADDRESS_FIELDS = ['kind', 'line', 'city', 'postal_code', 'country_code'] as const satisfies readonly (keyof CreateCustomerAddressInput & keyof UpdateCustomerAddressInput & string)[];
export type AddressField = (typeof ADDRESS_FIELDS)[number];

/**
 * What Add address hands its action: a chosen served kind and the fields as typed (the Country already upper-cased). The
 * form sends nothing until every field holds something, so the action builds a whole body.
 */
export type AddressValues = CreateCustomerAddressInput;

/**
 * `POST /customers/{id}/addresses`: the Add contact result's shape (copy D-15, R1a-1), `created` carrying the 201 body.
 * `refused-archived` (any refusal, archived re-read), `archived-then-restored` (refused `customer.is_archived`, live
 * re-read), `archived-at-add` (the same, failed re-read); `refused` is any other refusal whose re-read is live or failed.
 */
export type CreateAddressResult =
  | { kind: 'created'; address: CustomerAddress }
  | { kind: 'invalid'; fieldErrors: FieldErrors<AddressField>; formErrors: string[] }
  | { kind: 'refused-archived'; message: string | null }
  | { kind: 'archived-then-restored' }
  | { kind: 'archived-at-add' }
  | Refused
  | Forbidden
  | NotFound
  | SessionEnded
  | Unreachable
  | ServerError;

/** Add address: a fresh Idempotency-Key per call (the create does not replay on it). */
export type CreateAddressAction = (values: AddressValues) => Promise<CreateAddressResult>;

/** The changed members only (Edit's changed-only merge patch); never `null` (every address field is required). */
export type AddressChange = Partial<Pick<UpdateCustomerAddressInput, AddressField>>;

/** `PATCH /customers/{id}/addresses/{addressId}`: the Add result's shape with `saved` and `archived-at-save`. */
export type SaveAddressResult =
  | { kind: 'saved'; address: CustomerAddress }
  | { kind: 'invalid'; fieldErrors: FieldErrors<AddressField>; formErrors: string[] }
  | { kind: 'refused-archived'; message: string | null }
  | { kind: 'archived-then-restored' }
  | { kind: 'archived-at-save' }
  | Refused
  | Forbidden
  | NotFound
  | SessionEnded
  | Unreachable
  | ServerError;

/** Edit address: no Idempotency-Key (a merge patch). */
export type SaveAddressAction = (addressId: string, changes: AddressChange) => Promise<SaveAddressResult>;

/**
 * `DELETE /customers/{id}/addresses/{addressId}` (customers-plan-c4c5.md Revision 0 J-7, the `RemoveContactResult` shape;
 * no body, no key). `deleted` is the 204. Any refusal re-reads the customer inside the action FIRST, and the re-read decides
 * (copy D-15, R1a-1): `refused-archived` (archived, after ANY refusal, P1 included), `archived-then-restored` /
 * `archived-at-remove` (refused `customer.is_archived`, re-read live / failed), each Close only; `contention` (P1, decided
 * only after a live or failed re-read, K-1 (a′)): Remove stays; `refused`: any other refusal, shown as sent, Close only.
 * **A deviation from F-9's union (final RED L-2, C-5b's J-7):** the three archived kinds carry the served `rule`, so the
 * section can hand the shared dialog a whole `Refused` without importing a refusal constant (P-1); the dialog never reads it.
 */
export type RemoveAddressResult =
  | { kind: 'deleted' }
  | Contention
  | { kind: 'refused-archived'; rule: string; message: string | null }
  | { kind: 'archived-then-restored'; rule: string }
  | { kind: 'archived-at-remove'; rule: string }
  | Refused
  | Forbidden
  | NotFound
  | SessionEnded
  | Unreachable
  | ServerError;

/** Remove address: no body, no Idempotency-Key (a repeat after a removal answers 404). */
export type RemoveAddressAction = (addressId: string) => Promise<RemoveAddressResult>;
