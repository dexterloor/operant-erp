import { ADDRESS_ADD_REFUSAL, ADDRESS_REMOVE_REFUSAL, ADDRESS_SAVE_REFUSAL, ALLOW_SHARED_NAME, CONTACT_ADD_REFUSAL, CONTACT_REMOVE_REFUSAL, CONTACT_SAVE_REFUSAL, CUSTOMER_CREATE_REFUSAL, CUSTOMER_RESTORE_REFUSAL, CUSTOMER_SAVE_REFUSAL, type CreateCustomerAddressInput, type CreateCustomerContactInput, type CreateCustomerInput, type Customer } from '../api/customers';
import { PLATFORM_REFUSAL } from '../api/problems';
import type { ApiCaller } from '../bff/apiCall';
import { ACTION_DEADLINES_MS, startDeadline } from '../bff/deadline';
import { readOf, type ReadFailure } from '../bff/reads';
import { fieldErrorsFrom } from '../forms/fieldErrors';
import { wholeNumberOrText } from '../forms/wholeNumberOrText';
import { isCustomer, isCustomerAddress, isCustomerContact, loadCustomer } from './load';
import { ADDRESS_FIELDS, CONTACT_FIELDS, CREATE_CUSTOMER_FIELDS, CUSTOMER_FIELDS, type AddressChange, type ContactChange, type CreateAddressAction, type CreateContactAction, type CreateCustomerAction, type CreateCustomerResult, type CreateCustomerValues, type CustomerChange, type DeleteCustomerAction, type RemoveAddressAction, type RemoveContactAction, type ResendCustomerCreate, type ResendCustomerRestore, type RestoreCustomerAction, type SaveAddressAction, type SaveContactAction, type SaveCustomerAction } from './results';

// The customer page's Save over the BFF (customers-plan.md Revision 1 — FINAL R1-5 C-2a + Revision 1c; the
// `lib/suppliers/wired.ts` `supplierSave` shape, with one deliberate departure below). No Idempotency-Key: the update is a
// merge patch (a repeat finds nothing to change). One deadline covers the request AND its GetCustomer re-read.
//
// The body: the changed members only, copied by name from `CUSTOMER_FIELDS` (never a spread), so `name` — not a member of
// that list — is never sent (C-2a: Name is read-only text). Payment terms becomes a JSON number through
// `wholeNumberOrText` only, when it is 1–15 digits, and is otherwise sent as typed so the server's own sentence shows beside
// the field (R9-2). No other customer file converts a typed number.
//
// A refusal with field violations goes beside its fields with no re-read. Any other refusal re-reads the customer, and
// what the re-read shows decides (copy Revision 1a R1a-2, D-6):
// - archived (after ANY refusal, P1 included) → the re-read is committed (the page turns archived and read-only) and the
//   result is `refused-archived`. From C-2b (Restore ships, R1c-4) it carries the served sentence when the rule was the
//   archived one (R3, shown as sent above the ST-9 banner), else `null` and the page keeps K-15 (D-1, UX TO CONFIRM). **The departure from the supplier shape:** `supplierSave` returns P1 ("try again") as sent here; on a read-only page "try again" names an action that
//   cannot be taken (H-1, customers-plan.md Revision 1c R1c-5), so no platform rule is compared in `customerSave`,
//   `contactCreate`, `contactSave`, `addressCreate` or `addressSave`; the Remove actions (`contactDelete`, `addressDelete`)
//   compare P1 after the customer re-read (K-1 (a′), pinned by `CUSTOMER_P1_ACTIONS`), and Delete customer
//   (`customerDelete`, C-6) compares it on the DELETE's own answer, as `supplierDelete` does.
// - live → not committed, so the person's edits stay: `archived-then-restored` (K-16) when the rule was the archived one,
//   else the refusal as sent (R2, P1, …).
// - failed → the page is told (its region error) and the edits stay: `archived-at-save` (K-17) when the rule was the
//   archived one, else the refusal as sent.
// The ONE rule compared is `CUSTOMER_SAVE_REFUSAL.archived`, and only here.
//
// Stamps (the supplier page's rule): the action takes its stamp from `stamp()` immediately before it sends its re-read,
// after the write's answer has arrived, and passes it to every commit or failure that follows, the 200-body fallback
// included. The page drops anything older than what it shows. C-6 (`c6-delete-takeover-design.md` R1-1 item 3, the
// `supplierSave` shape): Save also takes a stamp when it sends its PATCH (`sent`; the shared-name resend is a new send and
// takes its own). It goes back with `saved` and `refused-archived` (`sentAsOf`), with the 200-body fallback commit and
// with BOTH failed re-reads, so the page can drop what a Save sent before a 204 of the person's own Delete customer would
// say, show or commit (the items UX ruling M-3 / T-17). Restore and Delete pass none: they describe the present.

export interface CustomerWiring {
  readonly caller: ApiCaller;
  readonly id: string;
  /** The page's next stamp: taken when a re-read is sent. */
  readonly stamp: () => number;
  /**
   * Sets the re-read customer (under the stamp of the re-read) and resolves after the commit that shows it. `sentAsOf`,
   * given only with Save's own answer body, is the stamp taken when that PATCH was sent (C-6).
   */
  readonly setCustomer: (customer: Customer, asOf: number, sentAsOf?: number) => Promise<void>;
  /**
   * A re-read after a write did not answer a customer: the page shows its region error, or swaps (ST-4b / ST-5). `sentAsOf`,
   * given only by Save: the page drops the region error — never the swap — when a 204 of the person's own Delete arrived
   * after it (C-6).
   */
  readonly onRereadFailed: (failure: ReadFailure, asOf: number, sentAsOf?: number) => void;
  /** After a 204, before the delete's re-read: the page raises what it shows to that re-read's stamp (the 204 floor, C-6). */
  readonly onDeleted?: (asOf: number) => void;
}

/**
 * The switch, as `CallOptions.query`, for a confirmed resend only (Revision 13 R13-1). A first send passes `undefined`, so
 * it never carries the switch (Fails-if 1).
 */
const sharedNameQuery = (allow: boolean): URLSearchParams | undefined => (allow ? new URLSearchParams({ [ALLOW_SHARED_NAME.name]: ALLOW_SHARED_NAME.value }) : undefined);

// C-2b (BK-47, b4-architecture.md Revision 13 R13-1, r13-red L-2): a FIRST send (no switch) refused
// `customer.name_is_shared` returns `shared-name` with NO re-read (D-1: the customer was live when refused, F-6); the
// screen opens the ST-9a dialog. A send that carried the switch never returns `shared-name`: its refusal takes the
// ordinary path below (re-read, then as sent), so the dialog cannot open twice. `changes` is the body the form captured
// when the refused request was sent; **Save anyway** hands the same object back with `allowSharedName = true` (M-1).
export function customerSave(w: CustomerWiring): SaveCustomerAction {
  return async (changes, allowSharedName = false) => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.customerSave);
    try {
      // The changed members only, copied by name from the editable fields, never from a spread: nothing else is sent.
      const body: CustomerChange = {};
      const copy = <K extends (typeof CUSTOMER_FIELDS)[number]>(k: K) => {
        if (changes[k] !== undefined) body[k] = changes[k];
      };
      for (const f of CUSTOMER_FIELDS) copy(f);
      if (typeof body.payment_terms_days === 'string') body.payment_terms_days = wholeNumberOrText(body.payment_terms_days);
      const sent = w.stamp();
      const r = await w.caller.call('UpdateCustomer', { id: w.id }, body, { signal: deadline.signal, query: sharedNameQuery(allowSharedName) });
      if (r.kind !== 'ok') {
        switch (r.kind) {
          case 'refused': {
            if (r.violations !== undefined && r.violations.length > 0) return { kind: 'invalid', ...fieldErrorsFrom(r.violations, CUSTOMER_FIELDS) };
            if (!allowSharedName && r.rule === CUSTOMER_SAVE_REFUSAL.sharedName) return { kind: 'shared-name' };
            const archivedRule = r.rule === CUSTOMER_SAVE_REFUSAL.archived;
            const s = w.stamp();
            const again = await loadCustomer(readOf(w.caller), w.id, deadline.signal);
            if (again.kind === 'ok' && again.customer.archived_at !== null) {
              await w.setCustomer(again.customer, s);
              // C-2b (K-15 narrowed, D-1): the own rule's served sentence (R3) as sent; another rule → `null` (K-15).
              return { kind: 'refused-archived', message: archivedRule ? r.message : null, sentAsOf: sent };
            }
            if (again.kind === 'ok') return archivedRule ? { kind: 'archived-then-restored' } : r;
            w.onRereadFailed(again.kind, s, sent);
            return archivedRule ? { kind: 'archived-at-save' } : r;
          }
          case 'not-found':
          case 'forbidden':
          case 'session-ended':
          case 'unreachable':
          case 'server-error':
            return r;
          default:
            return { kind: 'server-error' };
        }
      }
      if (!isCustomer(r.body)) return { kind: 'server-error' };
      const s = w.stamp();
      const again = await loadCustomer(readOf(w.caller), w.id, deadline.signal);
      if (again.kind === 'ok') await w.setCustomer(again.customer, s);
      else {
        // The 200 body is the server's new state: commit it, so the page shows what was saved, unless a 204 arrived after
        // this Save was sent (the body is then the customer before the delete).
        await w.setCustomer(r.body, s, sent);
        w.onRereadFailed(again.kind, s, sent);
      }
      return { kind: 'saved', customer: r.body, sentAsOf: sent };
    } finally {
      deadline.cancel();
    }
  };
}

// Restore customer over the BFF (Customers C-2b; the `supplierRestore` shape). `RestoreCustomer` takes no body and no key.
// A first send refused `customer.name_is_shared` returns `shared-name` with no re-read (D-1: the customer was archived when
// refused); the page's `RestoreActions` shows the ST-9a dialog through its `confirm` prop (R13-1c), and **Restore anyway**
// calls `customerRestoreResend`, the same request with the switch, whose type cannot return `shared-name`. After any other
// refusal the customer is re-read; one that reads live was restored already (`already-live`); otherwise the refusal is
// returned as sent and Restore stays. `allowSharedName` is true only from `customerRestoreResend`.
export function customerRestore(w: CustomerWiring, allowSharedName = false): RestoreCustomerAction {
  return async () => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.customerRestore);
    try {
      const r = await w.caller.call('RestoreCustomer', { id: w.id }, undefined, { signal: deadline.signal, query: sharedNameQuery(allowSharedName) });
      if (r.kind !== 'ok') {
        switch (r.kind) {
          case 'refused': {
            if (!allowSharedName && r.rule === CUSTOMER_RESTORE_REFUSAL.sharedName) return { kind: 'shared-name' };
            const s = w.stamp();
            const again = await loadCustomer(readOf(w.caller), w.id, deadline.signal);
            if (again.kind === 'ok' && again.customer.archived_at === null) {
              await w.setCustomer(again.customer, s);
              return { kind: 'already-live', customer: again.customer, message: r.message };
            }
            if (again.kind !== 'ok') w.onRereadFailed(again.kind, s);
            return r;
          }
          case 'not-found':
          case 'forbidden':
          case 'session-ended':
          case 'unreachable':
          case 'server-error':
            return r;
          default:
            return { kind: 'server-error' };
        }
      }
      if (!isCustomer(r.body)) return { kind: 'server-error' };
      const s = w.stamp();
      const again = await loadCustomer(readOf(w.caller), w.id, deadline.signal);
      if (again.kind === 'ok') await w.setCustomer(again.customer, s);
      else {
        // The 200 body is the server's new state: commit it, so the page never says "restored" over the archived banner.
        await w.setCustomer(r.body, s);
        w.onRereadFailed(again.kind, s);
      }
      return { kind: 'restored', customer: r.body };
    } finally {
      deadline.cancel();
    }
  };
}

/**
 * Delete customer over the BFF (Customers C-6; `c6-delete-takeover-design.md` R1-1 item 2, the `supplierDelete` shape).
 * `DeleteCustomer` takes no body and no key; a repeat of a committed delete is refused R7 ("already archived"). P1 is the
 * one refusal compared (`CUSTOMER_P1_ACTIONS`, P-2: C-6 adds this action, customers-plan-c4c5.md R1-1): it is returned as
 * `contention`, which keeps Delete customer (its sentence says "try again"); any other 409 (BK-46's four open-work
 * sentences, R7) is `refused`, shown as sent, Close only. After a 204 the stamp of the re-read is taken, the page raises its
 * 204 floor to it (`onDeleted`) BEFORE the re-read is sent, and the re-read customer is committed — archived, or live if
 * someone restored it in between (S-2); a failed re-read is told to the page. One deadline covers the request and the
 * re-read. Nothing else is awaited between `onRereadFailed` and the return (no `setTimeout`): the page's `closeDelete`
 * `flushSync` must find the swap still pending (R10-8 limit 1).
 */
export function customerDelete(w: CustomerWiring): DeleteCustomerAction {
  return async () => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.customerDelete);
    try {
      const r = await w.caller.call('DeleteCustomer', { id: w.id }, undefined, { signal: deadline.signal });
      if (r.kind !== 'ok') {
        switch (r.kind) {
          case 'refused':
            return r.rule === PLATFORM_REFUSAL.contention ? { kind: 'contention', message: r.message } : r;
          case 'not-found':
          case 'forbidden':
          case 'session-ended':
          case 'unreachable':
          case 'server-error':
            return r;
          default:
            return { kind: 'server-error' };
        }
      }
      const s = w.stamp();
      w.onDeleted?.(s);
      const again = await loadCustomer(readOf(w.caller), w.id, deadline.signal);
      if (again.kind === 'ok') await w.setCustomer(again.customer, s);
      else w.onRereadFailed(again.kind, s);
      return { kind: 'deleted' };
    } finally {
      deadline.cancel();
    }
  };
}

/** **Restore anyway**: the same request once more with the switch. Its answer is never `shared-name` (r13-red §3). */
export function customerRestoreResend(w: CustomerWiring): ResendCustomerRestore {
  return async () => {
    const r = await customerRestore(w, true)();
    // Unreachable by construction (the switch is on, so the rule takes the ordinary path); kept so the type excludes the
    // dialog kind.
    return r.kind === 'shared-name' ? { kind: 'server-error' } : r;
  };
}

// New customer over the BFF (Customers C-3; the `supplierCreate` shape, customers-c3-design.md D-2, D-3, D-5, D-12, U-1,
// U-4). `CreateCustomer` requires an Idempotency-Key but does not replay on it (idempotency is the live code unique), so a
// fresh key is minted for EVERY send, the confirmed resend included, and never stored. The body is the five fields copied
// by name (never a spread): Code and Name as typed, Country and Currency as the form gives them, and Payment terms OMITTED
// when the field is exactly empty (the column default is stored), otherwise a JSON number through `wholeNumberOrText` only.
// A first send refused `customer.name_is_shared` returns `shared-name` (no re-read); a send that carried the switch never
// does: see `customerCreateResend`. No re-read after a 201: the page navigates to the new customer, which reads it.
function createCustomerBody(values: CreateCustomerValues): CreateCustomerInput {
  const body: CreateCustomerInput = {
    code: values.code,
    name: values.name,
    country_code: values.country_code,
    currency_code: values.currency_code,
  };
  if (values.payment_terms_days !== '') body.payment_terms_days = wholeNumberOrText(values.payment_terms_days);
  return body;
}

/**
 * New customer's **Create customer** (`allowSharedName` false: never with the switch), and, from `customerCreateResend`
 * only, **Create anyway** (true). A switched send answered `customer.name_is_shared` (reachable only if the query is lost in
 * transport) is never shown as sent: the served sentence tells an API caller to send the switch, which fails H-1 here
 * (U-4). It becomes a refusal with no message, so the form shows **Not created** + `REFUSED_WITHOUT_MESSAGE`. The rule is
 * compared here only (architecture.test.ts P-1).
 */
export function customerCreate(caller: ApiCaller, newKey: () => string = () => crypto.randomUUID(), allowSharedName = false): CreateCustomerAction {
  return async (values) => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.customerCreate);
    try {
      const r = await caller.call('CreateCustomer', {}, createCustomerBody(values), {
        signal: deadline.signal,
        idempotencyKey: newKey(),
        query: sharedNameQuery(allowSharedName),
      });
      if (r.kind !== 'ok') {
        switch (r.kind) {
          case 'refused':
            if (r.violations !== undefined && r.violations.length > 0) return { kind: 'invalid', ...fieldErrorsFrom(r.violations, CREATE_CUSTOMER_FIELDS) };
            if (r.rule === CUSTOMER_CREATE_REFUSAL.sharedName) return allowSharedName ? { ...r, message: '' } : { kind: 'shared-name' };
            return r;
          case 'not-found':
          case 'forbidden':
          case 'session-ended':
          case 'unreachable':
          case 'server-error':
            return r;
          default:
            return { kind: 'server-error' };
        }
      }
      return isCustomer(r.body) ? { kind: 'created', customer: r.body } : { kind: 'server-error' };
    } finally {
      deadline.cancel();
    }
  };
}

/**
 * **Create anyway**: the first send's values once more, with the switch and a fresh key. Its type cannot return
 * `shared-name` (R13-1c: the dialog cannot reopen from a resend).
 */
export function customerCreateResend(caller: ApiCaller, newKey: () => string = () => crypto.randomUUID()): ResendCustomerCreate {
  const send = customerCreate(caller, newKey, true);
  return async (values) => {
    const r: CreateCustomerResult = await send(values);
    // Unreachable by construction (a switched send maps the rule above); kept so the type excludes the dialog kind.
    return r.kind === 'shared-name' ? { kind: 'server-error' } : r;
  };
}

// The contact actions (customers-plan-c4c5.md Revision 1 R1-2 I-10a over Revision 0 F-1, F-9, F-10; the
// `entryCreate` / `entrySave` shape, with one departure). No P1 short-circuit in any action. Remove alone compares P1, and
// only after a live or failed customer re-read (K-1 (a′)). A refusal with field violations goes beside its fields with no
// re-read. **The departure:** in the Add and Save actions, after ANY other refusal (P1 included) the CUSTOMER is
// re-read under the action's own deadline, and what it shows decides (copy D-15, R1a-1): archived (any rule) →
// `refused-archived` (from C-2b the served sentence as sent when the rule is the action's own, else null → the
// narrowed interim client sentence; Close only); live → `archived-then-restored` when the rule is the
// action's own constant, else the refusal as sent; failed → `archived-at-add` / `archived-at-save` when the rule is the
// action's own constant, else the refusal as sent. Nothing is committed here and no re-read failure is reported to the
// page (the supplier entry shape): the page re-reads the customer itself when the dialog goes (`onParentStale`).
// `not-found`, `forbidden`, `unreachable`, `server-error` and `session-ended` never re-read. A 201/200 body that is not
// a whole contact is `server-error`. The section re-reads its contacts after the dialog closes, under `reread`. Each
// action compares only its own constant (`CONTACT_ADD_REFUSAL` / `CONTACT_SAVE_REFUSAL` / `CONTACT_REMOVE_REFUSAL`),
// inline, and nowhere else (P-1).

/**
 * Add contact over the BFF. `CreateCustomerContact` requires an Idempotency-Key but does not replay on it in any way the
 * page relies on, so a fresh key is minted for EVERY submit (`newKey`) and never stored. The body is copied by name (never
 * a spread): `name` as typed (spaces too: the server's S-6 shows beside the field), an empty Email or Phone OMITTED
 * (`minLength: 1`), `is_primary` always, as a JSON boolean (F-10).
 */
export function contactCreate(caller: ApiCaller, customerId: string, newKey: () => string = () => crypto.randomUUID()): CreateContactAction {
  return async (values) => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.contactCreate);
    try {
      const body: CreateCustomerContactInput = { name: values.name };
      if (values.email !== '') body.email = values.email;
      if (values.phone !== '') body.phone = values.phone;
      body.is_primary = values.is_primary;
      const r = await caller.call('CreateCustomerContact', { id: customerId }, body, { signal: deadline.signal, idempotencyKey: newKey() });
      if (r.kind !== 'ok') {
        switch (r.kind) {
          case 'refused': {
            if (r.violations !== undefined && r.violations.length > 0) return { kind: 'invalid', ...fieldErrorsFrom(r.violations, CONTACT_FIELDS) };
            const archivedRule = r.rule === CONTACT_ADD_REFUSAL.archived;
            const again = await loadCustomer(readOf(caller), customerId, deadline.signal);
            if (again.kind === 'ok' && again.customer.archived_at !== null) return { kind: 'refused-archived', message: archivedRule ? r.message : null };
            if (again.kind === 'ok') return archivedRule ? { kind: 'archived-then-restored' } : r;
            return archivedRule ? { kind: 'archived-at-add' } : r;
          }
          case 'not-found':
          case 'forbidden':
          case 'session-ended':
          case 'unreachable':
          case 'server-error':
            return r;
          default:
            return { kind: 'server-error' };
        }
      }
      return isCustomerContact(r.body) ? { kind: 'created', contact: r.body } : { kind: 'server-error' };
    } finally {
      deadline.cancel();
    }
  };
}

/**
 * Edit contact over the BFF. No Idempotency-Key: the update is a merge patch. The body is the changed members only, copied
 * by name from `CONTACT_FIELDS` (never a spread); a cleared Email or Phone arrives as `null` and is sent as `null`.
 */
export function contactSave(caller: ApiCaller, customerId: string): SaveContactAction {
  return async (contactId, changes) => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.contactSave);
    try {
      const body: ContactChange = {};
      const copy = <K extends (typeof CONTACT_FIELDS)[number]>(k: K) => {
        if (changes[k] !== undefined) body[k] = changes[k];
      };
      for (const f of CONTACT_FIELDS) copy(f);
      const r = await caller.call('UpdateCustomerContact', { id: customerId, contactId }, body, { signal: deadline.signal });
      if (r.kind !== 'ok') {
        switch (r.kind) {
          case 'refused': {
            if (r.violations !== undefined && r.violations.length > 0) return { kind: 'invalid', ...fieldErrorsFrom(r.violations, CONTACT_FIELDS) };
            const archivedRule = r.rule === CONTACT_SAVE_REFUSAL.archived;
            const again = await loadCustomer(readOf(caller), customerId, deadline.signal);
            if (again.kind === 'ok' && again.customer.archived_at !== null) return { kind: 'refused-archived', message: archivedRule ? r.message : null };
            if (again.kind === 'ok') return archivedRule ? { kind: 'archived-then-restored' } : r;
            return archivedRule ? { kind: 'archived-at-save' } : r;
          }
          case 'not-found':
          case 'forbidden':
          case 'session-ended':
          case 'unreachable':
          case 'server-error':
            return r;
          default:
            return { kind: 'server-error' };
        }
      }
      return isCustomerContact(r.body) ? { kind: 'saved', contact: r.body } : { kind: 'server-error' };
    } finally {
      deadline.cancel();
    }
  };
}

/**
 * Remove contact over the BFF (customers-plan-c4c5.md Revision 1 R1-3 I-10b; the `entryDelete` shape, with its order
 * reversed). No body and no Idempotency-Key. After ANY refusal the customer is re-read FIRST, under the action's own
 * deadline: archived (any rule, P1 included) → `refused-archived`; the rule is `CONTACT_REMOVE_REFUSAL.archived` → live
 * `archived-then-restored`, failed `archived-at-remove`; otherwise, **only now**, P1 → `contention` (Remove stays), else the
 * refusal as sent. Each archived kind carries the served rule (final RED L-2). `not-found`, `forbidden`, `unreachable`,
 * `server-error` and `session-ended` never re-read. P1 is compared here and in `addressDelete` only (P-2, `CUSTOMER_P1_ACTIONS`).
 */
export function contactDelete(caller: ApiCaller, customerId: string): RemoveContactAction {
  return async (contactId) => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.contactDelete);
    try {
      const r = await caller.call('DeleteCustomerContact', { id: customerId, contactId }, undefined, { signal: deadline.signal });
      if (r.kind === 'ok') return { kind: 'deleted' };
      switch (r.kind) {
        case 'refused': {
          const archivedRule = r.rule === CONTACT_REMOVE_REFUSAL.archived;
          const again = await loadCustomer(readOf(caller), customerId, deadline.signal);
          if (again.kind === 'ok' && again.customer.archived_at !== null) return { kind: 'refused-archived', rule: r.rule, message: archivedRule ? r.message : null };
          if (archivedRule) return again.kind === 'ok' ? { kind: 'archived-then-restored', rule: r.rule } : { kind: 'archived-at-remove', rule: r.rule };
          if (r.rule === PLATFORM_REFUSAL.contention) return { kind: 'contention', message: r.message };
          return r;
        }
        case 'not-found':
        case 'forbidden':
        case 'session-ended':
        case 'unreachable':
        case 'server-error':
          return r;
        default:
          return { kind: 'server-error' };
      }
    } finally {
      deadline.cancel();
    }
  };
}

// The address actions (customers-plan-c4c5.md Revision 1 R1-4 over Revision 0 J-7, F-1, F-9; the `contactCreate` /
// `contactSave` shape exactly). No platform rule is compared in `addressCreate` or `addressSave`; `addressDelete`
// compares P1 after the customer re-read (below). A refusal with field violations goes beside its fields with no
// re-read. In the Add and Save actions, after ANY other refusal (P1 included) the CUSTOMER is re-read under the
// action's own deadline, and what it shows decides (copy D-15, R1a-1): archived (any rule) → `refused-archived`; live →
// `archived-then-restored` when the rule is the action's own constant, else the refusal as sent; failed →
// `archived-at-add` / `archived-at-save` when the rule is the action's own constant, else the refusal as sent. Nothing
// is committed here; the page re-reads the customer itself when the dialog goes (`onParentStale`). `not-found`,
// `forbidden`, `unreachable`, `server-error` and `session-ended` never re-read. A 201/200 body that is not a whole
// address is `server-error`. The section re-reads its addresses after the dialog closes, under `reread`. Each action
// compares only its own constant (`ADDRESS_ADD_REFUSAL` / `ADDRESS_SAVE_REFUSAL` / `ADDRESS_REMOVE_REFUSAL`), inline,
// and nowhere else (P-1).

/**
 * Add address over the BFF. `CreateCustomerAddress` requires an Idempotency-Key but does not replay on it in any way the
 * page relies on, so a fresh key is minted for EVERY submit (`newKey`) and never stored. The body is copied by name (never
 * a spread): the chosen kind, each text as typed, the Country as the form upper-cased it.
 */
export function addressCreate(caller: ApiCaller, customerId: string, newKey: () => string = () => crypto.randomUUID()): CreateAddressAction {
  return async (values) => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.addressCreate);
    try {
      const body: CreateCustomerAddressInput = { kind: values.kind, line: values.line, city: values.city, postal_code: values.postal_code, country_code: values.country_code };
      const r = await caller.call('CreateCustomerAddress', { id: customerId }, body, { signal: deadline.signal, idempotencyKey: newKey() });
      if (r.kind !== 'ok') {
        switch (r.kind) {
          case 'refused': {
            if (r.violations !== undefined && r.violations.length > 0) return { kind: 'invalid', ...fieldErrorsFrom(r.violations, ADDRESS_FIELDS) };
            const archivedRule = r.rule === ADDRESS_ADD_REFUSAL.archived;
            const again = await loadCustomer(readOf(caller), customerId, deadline.signal);
            if (again.kind === 'ok' && again.customer.archived_at !== null) return { kind: 'refused-archived', message: archivedRule ? r.message : null };
            if (again.kind === 'ok') return archivedRule ? { kind: 'archived-then-restored' } : r;
            return archivedRule ? { kind: 'archived-at-add' } : r;
          }
          case 'not-found':
          case 'forbidden':
          case 'session-ended':
          case 'unreachable':
          case 'server-error':
            return r;
          default:
            return { kind: 'server-error' };
        }
      }
      return isCustomerAddress(r.body) ? { kind: 'created', address: r.body } : { kind: 'server-error' };
    } finally {
      deadline.cancel();
    }
  };
}

/**
 * Edit address over the BFF. No Idempotency-Key: the update is a merge patch. The body is the changed members only, copied
 * by name from `ADDRESS_FIELDS` (never a spread).
 */
export function addressSave(caller: ApiCaller, customerId: string): SaveAddressAction {
  return async (addressId, changes) => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.addressSave);
    try {
      const body: AddressChange = {};
      const copy = <K extends (typeof ADDRESS_FIELDS)[number]>(k: K) => {
        if (changes[k] !== undefined) body[k] = changes[k];
      };
      for (const f of ADDRESS_FIELDS) copy(f);
      const r = await caller.call('UpdateCustomerAddress', { id: customerId, addressId }, body, { signal: deadline.signal });
      if (r.kind !== 'ok') {
        switch (r.kind) {
          case 'refused': {
            if (r.violations !== undefined && r.violations.length > 0) return { kind: 'invalid', ...fieldErrorsFrom(r.violations, ADDRESS_FIELDS) };
            const archivedRule = r.rule === ADDRESS_SAVE_REFUSAL.archived;
            const again = await loadCustomer(readOf(caller), customerId, deadline.signal);
            if (again.kind === 'ok' && again.customer.archived_at !== null) return { kind: 'refused-archived', message: archivedRule ? r.message : null };
            if (again.kind === 'ok') return archivedRule ? { kind: 'archived-then-restored' } : r;
            return archivedRule ? { kind: 'archived-at-save' } : r;
          }
          case 'not-found':
          case 'forbidden':
          case 'session-ended':
          case 'unreachable':
          case 'server-error':
            return r;
          default:
            return { kind: 'server-error' };
        }
      }
      return isCustomerAddress(r.body) ? { kind: 'saved', address: r.body } : { kind: 'server-error' };
    } finally {
      deadline.cancel();
    }
  };
}

/**
 * Remove address over the BFF (customers-plan-c4c5.md Revision 0 J-7, Revision 1 R1-4: `contactDelete`'s I-10b order). No
 * body and no Idempotency-Key. After ANY refusal the customer is re-read FIRST, under the action's own deadline: archived
 * (any rule, P1 included) → `refused-archived`; the rule is `ADDRESS_REMOVE_REFUSAL.archived` → live
 * `archived-then-restored`, failed `archived-at-remove`; otherwise, **only now**, P1 → `contention` (Remove stays), else the
 * refusal as sent. Each archived kind carries the served rule (final RED L-2). `not-found`, `forbidden`, `unreachable`,
 * `server-error` and `session-ended` never re-read. P1 is compared here and in `contactDelete` only (P-2,
 * `CUSTOMER_P1_ACTIONS`).
 */
export function addressDelete(caller: ApiCaller, customerId: string): RemoveAddressAction {
  return async (addressId) => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.addressDelete);
    try {
      const r = await caller.call('DeleteCustomerAddress', { id: customerId, addressId }, undefined, { signal: deadline.signal });
      if (r.kind === 'ok') return { kind: 'deleted' };
      switch (r.kind) {
        case 'refused': {
          const archivedRule = r.rule === ADDRESS_REMOVE_REFUSAL.archived;
          const again = await loadCustomer(readOf(caller), customerId, deadline.signal);
          if (again.kind === 'ok' && again.customer.archived_at !== null) return { kind: 'refused-archived', rule: r.rule, message: archivedRule ? r.message : null };
          if (archivedRule) return again.kind === 'ok' ? { kind: 'archived-then-restored', rule: r.rule } : { kind: 'archived-at-remove', rule: r.rule };
          if (r.rule === PLATFORM_REFUSAL.contention) return { kind: 'contention', message: r.message };
          return r;
        }
        case 'not-found':
        case 'forbidden':
        case 'session-ended':
        case 'unreachable':
        case 'server-error':
          return r;
        default:
          return { kind: 'server-error' };
      }
    } finally {
      deadline.cancel();
    }
  };
}
