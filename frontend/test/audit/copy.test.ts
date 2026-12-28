import { describe, expect, it } from 'vitest';
import { AUDIT_EVENT_CODES, AUDIT_EVENT_GROUPS, AUDIT_LOG, AUDIT_LOG_FILTER, auditEventOption, auditEventSentence, auditPageShown, auditRecordWord, HISTORY, HISTORY_COVERS, HISTORY_COVERS_ALONE, writtenTextLabel } from '@/copy/audit';
import { PARTS_OPERATION } from '@/lib/audit/load';

// Audit log T-3 (audit-log-design.md Revision 1, as changed by audit-log-final-red.md M-2, M-3, L-3).

const FALLBACK = 'Something this page has no description for yet';

describe('audit log T-3 — the sentences', () => {
  const all = AUDIT_EVENT_GROUPS.flatMap((g) => Object.entries(g.events));

  it('each is non-empty, differs from every other, and is what its code is read as', () => {
    expect(all.length).toBeGreaterThan(0);
    for (const [code, sentence] of all) {
      expect(sentence.trim(), code).not.toBe('');
      expect(auditEventSentence(code)).toEqual({ sentence, unknownCode: null });
    }
    expect(new Set(all.map(([, sentence]) => sentence)).size).toBe(all.length);
  });

  it.each(['something.new', 'constructor', 'toString', ''])('a code with no sentence (%j) gives the fallback and the code', (code) => {
    expect(auditEventSentence(code)).toEqual({ sentence: FALLBACK, unknownCode: code });
  });

  it('a failed sign-in doesn’t say why, and a return doesn’t claim to undo anything', () => {
    expect(auditEventSentence('auth.login.failure').sentence).not.toMatch(/password/i);
    expect(auditEventSentence('sales_return.created').sentence).not.toMatch(/undid/i);
  });

  it('an unknown kind of record has a word of its own, never its raw type', () => {
    expect(auditRecordWord('fulfilment')).toBe('Shipment');
    expect(auditRecordWord('role_grant_proposal')).toBe('Role proposal');
    expect(auditRecordWord('zzz_internal')).toBe('Another kind of record');
    expect(auditRecordWord('constructor')).toBe('Another kind of record');
  });

  it('every code is one option, in group order, each labelled by its group and sentence (T-15)', () => {
    expect(AUDIT_EVENT_CODES).toEqual(all.map(([code]) => code));
    expect(auditEventOption('role.deleted')).toBe('People and roles: Deleted a role');
    expect(auditEventOption('auth.login.failure')).toBe('Sign-in and passwords: Sign-in failed');
    expect(new Set(AUDIT_EVENT_CODES.map(auditEventOption)).size).toBe(all.length);
  });

  it.each([
    ['Ada Lovelace', "Showing only Ada Lovelace's account."],
    ['Ada L.', "Showing only Ada L.'s account."],
    ['Ada!', "Showing only Ada!'s account."],
    ['James Ross', "Showing only James Ross's account."],
  ])('the filter line for %s names the account and ends with one stop (T-17)', (name, line) => {
    expect(AUDIT_LOG_FILTER.onlyPerson(name)).toBe(line);
  });

  it('the notice names the zone with spaces for underscores', () => {
    expect(AUDIT_LOG.notice('America/Argentina/Buenos_Aires')[0]).toBe('Most recent first. Times use the America/Argentina/Buenos Aires time zone, set when you signed in.');
  });
});

describe('a record’s History — its words', () => {
  it('the order’s note says what is listed, what isn’t, and that a cancellation shows its reason', () => {
    expect(HISTORY_COVERS.purchase_order).toBe(
      "This shows recorded approvals, cancellations, deletions and restores of this order, and changes to its expected delivery after approval, and who made them. A cancellation shows its reason, if one was given. Raising the order, edits to a draft and goods received aren't listed.",
    );
  });

  it('the sales order’s note says what is listed, that a cancellation shows its reason, and what isn’t listed', () => {
    expect(HISTORY_COVERS.sales_order).toBe(
      "This shows recorded confirmations, cancellations, deletions and restores of this order, and who made them. A cancellation shows its reason, if one was given. Raising the order, edits to a draft, shipments and returns aren't listed.",
    );
  });

  it('the stock movement’s note says that what was written is shown', () => {
    expect(HISTORY_COVERS.stock_movement).toBe('This shows who recorded this count or move, and when. It shows their note, if they wrote one.');
  });

  it('what a person wrote is a note on a stock movement and a reason on an order', () => {
    expect(['stock_movement', 'purchase_order', 'sales_order'].map(writtenTextLabel)).toEqual(['Note:', 'Reason:', 'Reason:']);
  });

  it('the workspace’s note says that neither name is shown, nor who set the workspace up', () => {
    expect(HISTORY_COVERS.tenant_settings).toBe(
      "This shows recorded changes to the workspace's display name, and who made them. The old and new names aren't shown, and setting up the workspace isn't listed.",
    );
  });

  // Plant: change one word → red.
  it('the invoice’s note says "recorded", and that credits, returns and reasons are not there', () => {
    expect(HISTORY_COVERS.invoice).toBe(
      "This shows when this invoice was recorded as issued, paid or voided, when a payment was reversed, and who recorded each. Credit notes and returns aren't listed, and reasons aren't shown.",
    );
  });

  // Plant: end it as the invoice's does → red (the credit note's reason is on its page).
  it('the credit note’s note names the decisions, and says what about them is not there', () => {
    expect(HISTORY_COVERS.credit_note).toBe(
      "This shows when this credit note was issued, when a decision about returned goods was recorded or undone, and who recorded each. Which return it was, and what was decided, aren't shown.",
    );
  });

  // Plant: drop the third sentence → red (the page's Documents links would leave a reader to take its orders for listed).
  it('the customer’s note says whose changes it holds, removed contacts and addresses too, and what it leaves out', () => {
    expect(HISTORY_COVERS.customer).toBe(
      "This shows recorded changes to this customer and to its contacts and addresses, including ones since removed, and who made them. It doesn't say which contact or address, or what was changed. Orders, invoices and credit notes aren't listed. Choosing a new primary contact can add a row for the previous one too.",
    );
  });

  it('the supplier’s note says it holds the catalogue’s changes, removed entries too, and what it leaves out', () => {
    expect(HISTORY_COVERS.supplier).toBe(
      "This shows recorded changes to this supplier and to its catalogue, including entries since removed, and who made them. It doesn't say which item, or what was changed. Purchase orders aren't listed.",
    );
  });

  it('without the catalogue it says what isn’t shown and which permission shows it, and nothing about this supplier’s catalogue', () => {
    const words = HISTORY_COVERS_ALONE.supplier!('View supplier catalogues');
    expect(words).toBe(
      'This shows recorded changes to this supplier, and who made them. It doesn\'t say what was changed. Changes to supplier catalogues aren\'t shown here: to see those you need the "View supplier catalogues" permission. Purchase orders aren\'t listed.',
    );
    expect(words).not.toMatch(/its catalogue/i);
    // A kind without this sentence would show a short list under the full one.
    expect(Object.keys(HISTORY_COVERS_ALONE).sort()).toEqual(Object.keys(PARTS_OPERATION).sort());
  });

  it('a lost permission: both it may have been, or all three with a reload when parts were asked for', () => {
    expect(HISTORY.denied('A', 'B')).toBe('You can\'t see this history any more. It needs the "A" and "B" permissions.');
    expect(HISTORY.denied('A', 'B', 'C')).toBe('You can\'t see this history any more. It needs the "A", "B" and "C" permissions. Reload the page to see what you still can.');
  });

  it('people are shown by today’s name, said on every History', () => {
    expect(HISTORY.namesNow).toBe('People are shown by the name they have now.');
  });

  it('nothing in it says the record hasn’t changed or that the list is complete', () => {
    const words = [HISTORY.heading, HISTORY.empty, HISTORY.loadFailed, HISTORY.namesNow, ...Object.values(HISTORY_COVERS), ...Object.values(HISTORY_COVERS_ALONE).map((words) => words('A'))].join(' ');
    expect(words).toContain('Nothing is recorded here yet.');
    expect(words).not.toMatch(/no changes|nothing has happened|full history|complete|every change|all changes/i);
  });

  it('its first line is the audit log’s own', () => {
    expect(AUDIT_LOG.newestFirst('Europe/London')).toBe(AUDIT_LOG.notice('Europe/London')[0]);
  });

  it('what is spoken after a page press: one event, several, and several within a minute', () => {
    expect(auditPageShown(1, 'T1', 'T1', 'S')).toBe('1 event shown, T1, S.');
    expect(auditPageShown(3, 'T2', 'T1', 'S')).toBe('3 events shown, from T2 back to T1, starting with S.');
    expect(auditPageShown(3, 'T1', 'T1', 'S')).toBe('3 events shown, all at T1, starting with S.');
  });
});
