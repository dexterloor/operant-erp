// The audit log's wire shape, hand-written and held equal to the served schema by test/contract/wireParity.test.ts (C-1).
// This file imports nothing.

/** Who did it, as they are today: `display_name` follows a rename. */
export interface AuditLogActor {
  id: string;
  display_name: string;
}

/** One row of `GET /api/v1/audit-log` (`audit_log.view`). */
export interface AuditLogEntry {
  id: string;
  occurred_at: string;
  /** One of the codes the contract lists; `copy/audit.ts` holds a sentence for each. */
  event_type: string;
  /** Null when nobody signed in did it. */
  actor: AuditLogActor | null;
  /** What was recorded at the time: the person's name then, or the account's email on the sign-in and password-link events. */
  actor_label: string;
  subject_type: string | null;
  subject_id: string | null;
  /** Differs per event. Not read by the web app. */
  metadata: unknown;
  /** Not read by the web app. */
  ip_address: string | null;
}

/** The day before and the day after; null where none was set. */
export interface ExpectedDateChange {
  old_expected_at: string | null;
  new_expected_at: string | null;
}

/** One row of a record's own History (`audit_log.view_record`, and the record's own read permission). */
export interface AuditRecord {
  id: string;
  occurred_at: string;
  event_type: string;
  /** Null when nobody signed in did it. */
  actor: AuditLogActor | null;
  /** The person's name at the time. */
  actor_label: string;
  subject_type: string;
  subject_id: string;
  /** Set only on the event that changes a purchase order's expected delivery after approval. */
  expected_date_change: ExpectedDateChange | null;
  /** What the person wrote: a cancelled order's reason, or a count's or a move's note. Null on every other event, and when nothing was written. */
  note: string | null;
}
