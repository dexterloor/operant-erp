'use client';

import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import Link from 'next/link';
import { CustomerForm } from '@/components/customers/CustomerForm';
import { SharedNameDialog } from '@/components/customers/SharedNameDialog';
import { DeleteDialog } from '@/components/records/DeleteDialog';
import { RestoreActions } from '@/components/records/RestoreActions';
import { RegionError } from '@/components/states/PageStates';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { LiveRegion, useLiveRegion } from '@/components/ui/LiveRegion';
import { COULD_NOT_REACH, NOT_SAVED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { CUSTOMER_DOCUMENTS, CUSTOMER_FORBIDDEN, CUSTOMER_PAGE, DELETE_CUSTOMER, RESTORE_CUSTOMER } from '@/copy/customers';
import type { Customer } from '@/lib/api/customers';
import { ACTION_DEADLINES_MS, startDeadline } from '@/lib/bff/deadline';
import { readOf, type ReadFailure } from '@/lib/bff/reads';
import { gateCode } from '@/lib/bff/surface';
import { loadCustomer, type AddressesLoad, type ContactsLoad } from '@/lib/customers/load';
import type { CustomerChange, RestoreCustomerResult, SharedName } from '@/lib/customers/results';
import { customerDelete, customerRestore, customerRestoreResend, customerSave } from '@/lib/customers/wired';
import { useArrivalMessage } from '../../arrivalMessage';
import { useApiCaller, useViewerTimeZone } from '../../BffProvider';
import { HistorySection, type PageHistory } from '../../HistorySection';
import { useCommittedState } from '../../useCommittedState';
import { useStateRefresh } from '../../useStateRefresh';
import listStyles from '../../Lists.module.css';
import styles from '../Customers.module.css';
import { CustomerNotFound, CustomersDenied } from '../CustomerStates';
import { AddressesSection } from './AddressesSection';
import { ContactsSection } from './ContactsSection';

export interface CustomerPageProps {
  /** GetCustomer on first render. */
  customer: Customer;
  /** Holds UpdateCustomer's codes (from the contract): the editor on a live customer (C-2a). Without it the values are plain text. */
  canEdit?: boolean;
  /** Holds RestoreCustomer's codes (from the contract): **Restore customer** in the archived banner (C-2b). */
  canRestore?: boolean;
  /** Holds DeleteCustomer's codes (from the contract): **Delete customer** in the header of a live customer (C-6). */
  canDelete?: boolean;
  /** Holds CreateCustomerContact's codes (from the contract): **Add contact** on a live customer (C-4a). */
  canAddContact?: boolean;
  /** Holds UpdateCustomerContact's codes (from the contract): each contact row's **Edit** on a live customer (C-4a). */
  canEditContact?: boolean;
  /** Holds DeleteCustomerContact's codes (from the contract): each contact row's **Remove** on a live customer (C-4b). */
  canRemoveContact?: boolean;
  /** Holds CreateCustomerAddress's codes (from the contract): **Add address** on a live customer (C-5a). */
  canAddAddress?: boolean;
  /** Holds UpdateCustomerAddress's codes (from the contract): each address row's **Edit** on a live customer (C-5a). */
  canEditAddress?: boolean;
  /** Holds DeleteCustomerAddress's codes (from the contract): each address row's **Remove** on a live customer (C-5b). */
  canRemoveAddress?: boolean;
  /** `ListCustomerContacts` on first render, or null when the viewer does not hold its codes: then absent, not fetched (A-20). */
  contacts?: ContactsLoad | null;
  /** `ListCustomerAddresses` on first render, or null when the viewer does not hold its codes: then absent, not fetched (A-20). */
  addresses?: AddressesLoad | null;
  /** The customer's History with its contacts' and addresses', as the server read it, or null for a viewer who may not read it: then absent. */
  history?: PageHistory | null;
  /** Which registers the viewer may open (each list's codes, from the contract): a link to each, filtered to this customer. None: no block. */
  documents?: { readonly salesOrders: boolean; readonly invoices: boolean; readonly creditNotes: boolean };
}

type Cause = 'unreachable' | 'server-error';

/**
 * `/customers/[id]` (customers-plan.md Revision 1 — FINAL R1-5; IA L-4: the detail page is the editor). From C-2a it is the
 * editor for an UpdateCustomer holder on a live customer: Code, Name, Country, Currency and Payment terms are fields
 * (`components/customers/CustomerForm`); for anyone else, and for an archived customer whatever the viewer
 * holds, C-1's read-only page: the five values as text, no hints, no Save (B-3). An archived customer shows the ST-9 banner
 * with **Restore customer** for a RestoreCustomer holder (C-2b; `RestoreActions` with the shared-name confirm step, R13-1c). The page holds the customer in state and passes
 * the re-read one to the form without a remount (the `SupplierPage` shape). A refused Save whose
 * re-read finds the customer archived turns the page archived and shows **Not saved** + R3 as sent when the refusal was `customer.is_archived`, else K-15 (D-1), above the
 * ST-9 banner, its heading focused, unless a newer live reading was
 * committed first (FE-R7). A failed re-read → the region error (focus on its heading), Retry re-reads; 403 → ST-4b; 404 →
 * ST-5. The four `customer` columns nothing writes (G-36) are not served and are never shown. Below the fields: the
 * Contacts section (Add and Edit contact from C-4a, Remove from C-4b), then the Addresses section (`customers-c1-ux-copy.md` R1-5 L-4; Add and Edit address from C-5a, Remove from C-5b), each
 * for a holder of its read's codes, then, last on the page, its History, live or archived. The page's own status region is in the DOM
 * from first render and empty (History's list brings a second one, for its paging, after the page's in the DOM); every
 * write to it goes through `announce`, which counts it (the page write counter, R1-5; ARCH K-9: one counter for the whole
 * page, both sections included), and a late correction is written through `replaceIfCurrent` only while the write it
 * corrects is still the region's last. A section Retry's count goes through `announceCount`: it is not spoken once the page
 * has said a sentence since the press (FE-R17). After a save's message is on screen the router cache is refreshed once. A contact
 * or address write whose answer says the customer may be stale has the page re-read it (`onParentStale`, stamped, through `commit` /
 * `failed`; it moves no focus); a re-read that commits an archived customer refreshes the router cache (ARCH K9-2).
 *
 * **History** is read by the server, so it is read again with every refresh of the router cache. `useStateRefresh` makes the ones no
 * handler makes: a refused Save or a Retry that finds the customer archived, or live again. A contact or address write refreshes
 * nothing, so it is counted (`onMayHaveChanged`) and the section reads itself again. Known limit: after a Save or a Restore whose
 * answer was lost, the fields and the History both stay as they were until another action or a reload.
 *
 * **Delete customer** (C-6: `c6-delete-takeover-final-red.md` > `c6-delete-takeover-design.md` Revision 1 — FINAL R1-1…R1-2;
 * copy `DELETE_CUSTOMER`; the `SupplierPage` S-7 shape, FE-D1) on a live customer for a DeleteCustomer holder: the shared
 * danger dialog. After a 204 the page stays and turns archived (focus h1, "After" spoken, one refresh), or stays live and
 * says it has since been restored (S-2); a 204 whose own re-read answers 403/404 swaps the page and says nothing (R10-8,
 * Q-UX-A). The 204 is a fact that outranks a stale snapshot (`deletedHere`): until a commit that is not dropped says
 * otherwise, there is no Delete customer, no form (so no shared-name dialog and no **Save anyway** over the delete, final RED
 * H-1), and the two sections have no actions — in the same mount — even when the delete's re-read failed. Any other close
 * after an answer re-reads: an archived answer is committed (focus h1, one refresh); a live one is not committed, so the
 * typed edits stay. The person's own Delete outranks their own Save (the items UX ruling M-3 / T-17 / L-1): a Save sent
 * before the 204 neither speaks "saved", nor shows its refusal, nor commits its answer body, nor puts its failed re-read's
 * region error over the delete (a 403 / 404 swap is still shown); a refusal banner already showing is cleared by the 204.
 * Known limit (the supplier page's): an own delete whose answer was lost (interrupted) raises no 204 floor.
 */
export function CustomerPage({ customer: initial, canEdit = false, canRestore = false, canDelete = false, canAddContact = false, canEditContact = false, canRemoveContact = false, canAddAddress = false, canEditAddress = false, canRemoveAddress = false, contacts = null, addresses = null, history = null, documents }: CustomerPageProps) {
  const caller = useApiCaller();
  const documentsHeading = useId();
  const timeZone = useViewerTimeZone();
  // The page write counter (customers-plan.md Revision 1 — FINAL R1-5; the `SupplierPage` shape): every write to this page's
  // region — Save's sentence and its press's clear, the sections' Retry count and clear — goes through `announce`, which
  // counts it. Decided by the count, never by the text: the same sentence can be written twice.
  const regionWrites = useRef(0);
  const { message: regionMessage, announce: writeRegion } = useLiveRegion();
  // The number of the last write that said something and was not a section's count.
  const lastSentence = useRef(0);
  const announce = useCallback(
    (text: string) => {
      regionWrites.current += 1;
      if (text !== '') lastSentence.current = regionWrites.current;
      writeRegion(text);
      return regionWrites.current;
    },
    [writeRegion],
  );
  // A late correction (a section's list-stale form) is written only while write number `gen` is still the region's last.
  // Decided by the count, never by the text.
  const replaceIfCurrent = useCallback(
    (gen: number, text: string) => {
      if (regionWrites.current === gen) announce(text);
    },
    [announce],
  );
  // A section Retry's count (FE-R17): never after a sentence said since the press. Decided by sentences, not by any write as
  // `replaceIfCurrent` is: the other section's Retry, its clear or its count, takes nothing from this one.
  const announceCount = useCallback(
    (gen: number, text: string) => {
      if (lastSentence.current > gen) return;
      regionWrites.current += 1;
      writeRegion(text);
    },
    [writeRegion],
  );
  const [customer, setCustomer] = useCommittedState(initial);
  // After a create (C-3 D-7, RED M-1): the create page left *"{code} was created."* for this address. Written through the
  // counting `announce` (K-9: one counter for the whole region, never `writeRegion` directly), like Save's sentence.
  useArrivalMessage(`/customers/${initial.id}`, announce);
  const [swap, setSwap] = useState<'forbidden' | 'not-found' | null>(null);
  const [rereadError, setRereadError] = useState<{ gen: number; cause: Cause } | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [staleRefusal, setStaleRefusal] = useState<{ gen: number; message: string | null } | null>(null);
  const [deleting, setDeleting] = useState(false);
  // C-6 (the supplier page's 4.6 RED M-1): a 204 here is a fact that outranks a stale snapshot. If the re-read after it
  // failed, the customer is still treated as archived for the actions until a commit that is not dropped says otherwise.
  const [deletedHere, setDeletedHere] = useState(false);
  // Delete's dialog closed and the customer is being read again, or that reading failed: true until the next reading is committed
  // (Retry's too). A refresh sent while the API can't answer would replace a readable customer with an error page.
  const [awaitingReading, setAwaitingReading] = useState(false);
  // Archived or live again by any path: what only the server reads (History) is read again. Every `router.refresh()` below goes
  // through it, so a handler's own refresh is not followed by a second one.
  const router = useStateRefresh(String(customer.archived_at), deleting || awaitingReading);
  // How many times a contact or address may have changed here. Counted, not compared: two writes are two readings.
  const [partsWritten, setPartsWritten] = useState(0);
  const onMayHaveChanged = useCallback(() => setPartsWritten((n) => n + 1), []);
  // A History from a refresh may have been read before the last contact or address write, and the section always takes it: read again then.
  const historyAsOf = history === null || partsWritten === 0 ? '0' : `${partsWritten} ${history.readId}`;
  const staleHeading = useRef<HTMLHeadingElement>(null);
  const h1 = useRef<HTMLHeadingElement>(null);
  const id = initial.id;

  // The stamp rule (the supplier page's): every commit is stamped with the moment its reading was requested. A page-owned
  // re-read (Retry) takes its stamp when its request is sent; Save takes its stamp when it sends its re-read, after the
  // write's answer has arrived. A commit or failure whose stamp is older than what is on screen is dropped, so an older
  // re-read landing late never undoes a newer one. C-6 (the supplier page's S-7 rule): a 204 raises what is on screen to the
  // delete's re-read stamp, even when that re-read fails, so no reading requested before it can undo the delete; a Save's
  // own answer body, its "saved" sentence, its refusal and its failed re-read's region error are dropped when a 204 arrived
  // after that Save was sent (`sentAsOf`, compared only with the 204 floor, never with the commit stamp). Known limit: the
  // floor is never lowered, so after a Restore a Save sent before the delete is still silenced; safe while such a Save's 200
  // means it was processed before the delete (a PATCH processed after the DELETE is refused archived).
  const stamps = useRef(0);
  const committedAsOf = useRef(0);
  const deletedAsOf = useRef(0);
  // The code last committed, for the "After" sentence: a Save may have renamed it after Delete was pressed. On a failed
  // re-read `commit` never runs, so this initial value is what gets spoken (copy F-3 item 4).
  const committedCode = useRef(initial.code);
  // FE-R7: whether the reading last committed is archived, for the stale-refusal rule.
  const committedArchived = useRef(initial.archived_at !== null);
  const stamp = useCallback(() => ++stamps.current, []);
  const failed = useCallback((f: ReadFailure, asOf?: number, sentAsOf?: number) => {
    if (asOf !== undefined && asOf < committedAsOf.current) return;
    if (f === 'session-ended') return;
    if (f === 'forbidden' || f === 'not-found') {
      setSwap(f);
      return;
    }
    // C-6 (the supplier page's po-6-red.md rule): a Save sent before a 204 of the person's own Delete does not put its
    // failed re-read over what the delete left. Swaps are kept: they say what the viewer may see now.
    if (sentAsOf !== undefined && sentAsOf < deletedAsOf.current) return;
    // After the form's own focus, so the region error's heading takes it.
    setTimeout(() => setRereadError((cur) => ({ gen: (cur?.gen ?? 0) + 1, cause: f })), 0);
  }, []);
  const commit = useCallback(
    async (c: Customer, asOf: number, sentAsOf?: number) => {
      if (asOf < committedAsOf.current) return;
      if (sentAsOf !== undefined && sentAsOf < deletedAsOf.current) return;
      committedAsOf.current = asOf;
      committedCode.current = c.code;
      committedArchived.current = c.archived_at !== null;
      setDeletedHere(false);
      setRereadError(null);
      setAwaitingReading(false);
      // Live by any path (a Retry): the stale Save's sentence describes nothing on screen.
      if (c.archived_at === null) setStaleRefusal(null);
      await setCustomer(c);
    },
    [setCustomer],
  );
  // The wiring is built when the action runs, not during render: `commit` writes the stamp refs (react-hooks/refs).
  // r13-red L-3: the wrapper forwards the switch; an unedited one would compile and resend every Save without it.
  const save = useCallback((changes: CustomerChange, allowSharedName?: boolean) => customerSave({ caller, id, stamp, setCustomer: commit, onRereadFailed: failed })(changes, allowSharedName), [caller, id, stamp, commit, failed]);
  // C-2b Restore customer (the supplier page's shape) with its shared-name confirm step (Revision 13 R13-1c).
  const restore = useCallback(() => customerRestore({ caller, id, stamp, setCustomer: commit, onRereadFailed: failed })(), [caller, id, stamp, commit, failed]);
  const resendRestore = useCallback(() => customerRestoreResend({ caller, id, stamp, setCustomer: commit, onRereadFailed: failed })(), [caller, id, stamp, commit, failed]);
  // The 204 floor (C-6, `SupplierPage.onDeleted`): raised before the delete's re-read is sent, so a reading requested
  // earlier is dropped even when that re-read fails. Without Math (the QR-2 backstop reads app files).
  const onDeleted = useCallback((s: number) => {
    if (s > committedAsOf.current) committedAsOf.current = s;
    deletedAsOf.current = s;
    committedArchived.current = true;
    setDeletedHere(true);
    // T-17: the customer is archived by the person's own act; a stale Save refusal describes an edit they can no longer make.
    setStaleRefusal(null);
  }, []);
  // The page's existing `failed` is the delete's `onRereadFailed`: no new delete callback (design R1-2 item 6).
  const remove = useCallback(() => customerDelete({ caller, id, stamp, setCustomer: commit, onRereadFailed: failed, onDeleted })(), [caller, id, stamp, commit, failed, onDeleted]);
  const onRestored = useCallback(() => router.refresh(), [router]);
  const onSaved = useCallback(() => router.refresh(), [router]);
  // UX M-3 (C-6): a Save's sentence is not spoken over the person's own delete when the 204 came after it was sent.
  const announceSaved = useCallback(
    (text: string, sentAsOf: number) => {
      if (sentAsOf < deletedAsOf.current) return;
      announce(text);
    },
    [announce],
  );
  // Copy R1a-1 (C-4a; addresses from C-5a): a contact or address write's answer says the page's customer may be stale. The page re-reads it under its own
  // stamp (the supplier page's `onParentStale`), so the archived banner, the sections' note and the loss of their actions
  // follow from what is read, not from the refusal. It moves no focus. An archived commit refreshes the router cache (K9-2).
  const onParentStale = useCallback(async () => {
    const mine = ++stamps.current;
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    const r = await loadCustomer(readOf(caller), id, d.signal);
    d.cancel();
    if (committedAsOf.current > mine) return;
    if (r.kind === 'ok') {
      await commit(r.customer, mine);
      if (r.customer.archived_at !== null) router.refresh();
    } else failed(r.kind, mine);
  }, [caller, id, commit, failed, router]);
  const onRefusedArchived = useCallback((message: string | null, sentAsOf: number) => {
    // T-17 (C-6): a Save sent before a 204 of the person's own Delete shows no refusal.
    if (sentAsOf < deletedAsOf.current) return;
    // FE-R7: the page is live (a newer reading committed after this Save's archived reading was asked for): the refusal
    // describes nothing on screen and is not kept for a later archived reading.
    if (!committedArchived.current) return;
    setStaleRefusal((cur) => ({ gen: (cur?.gen ?? 0) + 1, message }));
  }, []);

  // After the commit that renders the banner (focus never runs ahead of what it lands on).
  const staleGen = staleRefusal?.gen ?? null;
  useLayoutEffect(() => {
    if (staleGen !== null) staleHeading.current?.focus();
  }, [staleGen]);

  // A commit that turns the page archived unmounts the form (and its Save) under the person's focus: when focus is then
  // lost, it moves to the h1. Effects that focus something themselves run after this one.
  const archived = customer.archived_at !== null;
  useLayoutEffect(() => {
    if (!archived) return;
    const a = document.activeElement;
    if (a === null || a === document.body || !a.isConnected) h1.current?.focus();
  }, [archived]);

  // C-6 (the `SupplierPage.closeDelete` shape, FE-D1; R10-8: registered in `R10_8_RECORD_PAGES`). After a 204
  // `customerDelete` has already committed (or reported) the re-read: commit the close, focus the h1 (the opener is gone
  // with the live state), speak "After" with the code last committed — or the S-2 sentence when that re-read read the
  // customer live (restored in between) — through the counted `announce`, refresh the router cache once. `deletedHere` was
  // set by `onDeleted`; only a commit that is not dropped clears it. Any other close after an answer re-reads: an archived
  // answer is committed (R7, an interrupted press that committed, a delete elsewhere) and the h1 takes focus; a live one
  // changes nothing — not committed, so the typed edits stay.
  const closeDelete = async ({ deleted, reread }: { deleted: boolean; reread: boolean }) => {
    flushSync(() => setDeleting(false));
    if (deleted) {
      h1.current?.focus();
      announce(committedArchived.current ? DELETE_CUSTOMER.after(committedCode.current) : DELETE_CUSTOMER.afterRestored(committedCode.current));
      router.refresh();
      return;
    }
    if (!reread) return;
    const mine = ++stamps.current;
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    const r = await loadCustomer(readOf(caller), id, d.signal);
    d.cancel();
    if (committedAsOf.current > mine) return;
    if (r.kind === 'ok') {
      if (r.customer.archived_at === null) {
        setAwaitingReading(false);
        return;
      }
      await commit(r.customer, mine);
      h1.current?.focus();
      router.refresh();
    } else failed(r.kind, mine);
  };

  const retry = async () => {
    if (retrying) return;
    setRetrying(true);
    const mine = ++stamps.current;
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    const r = await loadCustomer(readOf(caller), id, d.signal);
    d.cancel();
    setRetrying(false);
    if (committedAsOf.current > mine) return;
    if (r.kind === 'ok') {
      await commit(r.customer, mine);
      setRereadError(null);
      h1.current?.focus();
    } else failed(r.kind, mine);
  };

  if (swap === 'forbidden') return <CustomersDenied />;
  if (swap === 'not-found') return <CustomerNotFound />;

  // Final RED H-1 / R1-2.10: the 204 gates Delete customer, the form (and with it the shared-name dialog) and both sections.
  const actionsArchived = archived || deletedHere;

  return (
    <section className={listStyles.page}>
      <LiveRegion message={regionMessage} visuallyHidden />
      <header className={listStyles.header}>
        <h1 ref={h1} tabIndex={-1}>
          {CUSTOMER_PAGE.title(customer.code, customer.name)}
        </h1>
        {canDelete && !actionsArchived ? (
          <Button variant="destructive" onClick={() => setDeleting(true)}>
            {DELETE_CUSTOMER.action}
          </Button>
        ) : null}
      </header>
      {rereadError ? (
        <RegionError key={`reread-${rereadError.gen}`} heading={rereadError.cause === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG} body={CUSTOMER_PAGE.rereadFailed} retrying={retrying} onRetry={() => void retry()} />
      ) : null}
      {staleRefusal && archived ? (
        <Banner key={`stale-${staleRefusal.gen}`} tone="danger" live="none" heading={NOT_SAVED} ref={staleHeading}>
          <p>{staleRefusal.message === null ? CUSTOMER_PAGE.archivedOnSave : staleRefusal.message !== '' ? staleRefusal.message : REFUSED_WITHOUT_MESSAGE}</p>
        </Banner>
      ) : null}
      {customer.archived_at !== null ? (
        <RestoreActions<{ customer: Customer }, SharedName>
          archivedAt={customer.archived_at}
          copy={{
            archivedBefore: CUSTOMER_PAGE.archivedOn,
            archivedAfter: CUSTOMER_PAGE.archivedAfter,
            action: RESTORE_CUSTOMER.action,
            after: (r) => RESTORE_CUSTOMER.after(r.customer.code),
            alreadyLive: (r) => RESTORE_CUSTOMER.alreadyRestored(r.customer.code),
            interrupted: RESTORE_CUSTOMER.interrupted(customer.code),
            forbidden: CUSTOMER_FORBIDDEN,
          }}
          canRestore={canRestore}
          restore={restore}
          confirm={{
            needs: (r: RestoreCustomerResult): r is SharedName => r.kind === 'shared-name',
            dialog: (step) => <SharedNameDialog open={step.open} name={customer.name} action="restore" busy={step.busy} onConfirm={step.onConfirm} onCancel={step.onCancel} fallbackFocusRef={h1} />,
            resend: resendRestore,
          }}
          restoreCode={gateCode('RestoreCustomer')}
          timeZone={timeZone}
          announce={announce}
          fallbackFocusRef={h1}
          onRestored={onRestored}
        />
      ) : null}
      {canEdit && !actionsArchived ? (
        <CustomerForm customer={customer} save={save} editCode={gateCode('UpdateCustomer')} announce={announceSaved} fallbackFocusRef={h1} onSaved={onSaved} onSaveStarted={() => void announce('')} onRefusedArchived={onRefusedArchived} />
      ) : (
        <dl className={styles.fields}>
          <dt>{CUSTOMER_PAGE.code}</dt>
          <dd>{customer.code}</dd>
          <dt>{CUSTOMER_PAGE.name}</dt>
          <dd>{customer.name}</dd>
          <dt>{CUSTOMER_PAGE.country}</dt>
          <dd>{customer.country_code}</dd>
          <dt>{CUSTOMER_PAGE.currency}</dt>
          <dd>{customer.currency_code}</dd>
          <dt>{CUSTOMER_PAGE.paymentTerms}</dt>
          <dd>{CUSTOMER_PAGE.days(customer.payment_terms_days)}</dd>
        </dl>
      )}
      {documents !== undefined && (documents.salesOrders || documents.invoices || documents.creditNotes) ? (
        <section aria-labelledby={documentsHeading}>
          <h2 id={documentsHeading}>{CUSTOMER_DOCUMENTS.heading}</h2>
          <ul className={listStyles.links}>
            {/* The server refuses to delete a customer with an open order or an unpaid invoice, so both lists' default statuses were empty when they were archived: the links open the shipped orders and the paid invoices. A payment reversed since makes an invoice unpaid again; Unpaid is one press away. */}
            {documents.salesOrders ? (
              <li>
                <Link href={`/sales-orders?customer_id=${id}${actionsArchived ? '&status=fulfilled' : ''}`}>{CUSTOMER_DOCUMENTS.salesOrders}</Link>
              </li>
            ) : null}
            {documents.invoices ? (
              <li>
                <Link href={`/invoices?customer_id=${id}${actionsArchived ? '&status=paid' : ''}`}>{CUSTOMER_DOCUMENTS.invoices}</Link>
              </li>
            ) : null}
            {documents.creditNotes ? (
              <li>
                <Link href={`/credit-notes?customer_id=${id}`}>{CUSTOMER_DOCUMENTS.creditNotes}</Link>
              </li>
            ) : null}
          </ul>
        </section>
      ) : null}
      {contacts !== null ? (
        <ContactsSection
          customerId={id}
          initial={contacts}
          customerArchived={actionsArchived}
          customerCode={customer.code}
          canAdd={canAddContact}
          canEdit={canEditContact}
          canRemove={canRemoveContact}
          announce={announce}
          replaceIfCurrent={replaceIfCurrent}
          announceCount={announceCount}
          onParentStale={() => void onParentStale()}
          onMayHaveChanged={onMayHaveChanged}
        />
      ) : null}
      {addresses !== null ? (
        <AddressesSection
          customerId={id}
          initial={addresses}
          customerArchived={actionsArchived}
          customerCode={customer.code}
          canAdd={canAddAddress}
          canEdit={canEditAddress}
          canRemove={canRemoveAddress}
          announce={announce}
          replaceIfCurrent={replaceIfCurrent}
          announceCount={announceCount}
          onParentStale={() => void onParentStale()}
          onMayHaveChanged={onMayHaveChanged}
        />
      ) : null}
      {history !== null ? <HistorySection history={history} recordRead="GetCustomer" asOf={historyAsOf} /> : null}
      {/* No `deletePresses`: the sections' Add opens without a read (the supplier's D-2 does not apply, final RED L-3). */}
      {deleting ? (
        <DeleteDialog
          copy={{
            title: DELETE_CUSTOMER.title(customer.code, customer.name),
            body: DELETE_CUSTOMER.body,
            confirm: DELETE_CUSTOMER.confirm,
            cancel: DELETE_CUSTOMER.cancel,
            close: DELETE_CUSTOMER.close,
            interrupted: DELETE_CUSTOMER.interrupted(customer.code),
            forbidden: CUSTOMER_FORBIDDEN,
          }}
          run={remove}
          onDeleteStarted={() => void announce('')}
          deleteCode={gateCode('DeleteCustomer')}
          onClose={(o) => {
            // Before the close is committed, so that the refresh never runs between the close and the reading that follows it.
            if (o.reread && !o.deleted) flushSync(() => setAwaitingReading(true));
            void closeDelete(o);
          }}
          fallbackFocusRef={h1}
        />
      ) : null}
    </section>
  );
}
