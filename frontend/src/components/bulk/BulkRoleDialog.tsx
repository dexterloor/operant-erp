'use client';

import { useEffect, useEffectEvent, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { CircleAlert } from 'lucide-react';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { LiveRegion } from '@/components/ui/LiveRegion';
import { BULK_ROLE } from '@/copy/bulk';
import { COULD_NOT_REACH, notGiven, PERMISSION_NEEDED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { REFUSAL_COPY, ROLES_FORBIDDEN_SENTENCE } from '@/copy/roles';
import { PAGE_STATES } from '@/copy/shell';
import type { OfferedRole } from '@/lib/api/roles';
import type { BulkRoleResult, BulkRoleRun, RolesGiven } from '@/lib/bulk/roles';
import { blockedBy, eligible, someCouldSeeMargin, someMayBeLeftOut, type Candidate, type RoleBlock } from '@/lib/roles/bulkOffer';
import type { Load } from '@/lib/roles/load';
import styles from './Bulk.module.css';

/**
 * Everything the dialog goes by, fixed when **Give a role** is pressed: a reading of the list that lands behind it changes
 * nothing it says or sends.
 */
export interface RoleRequest {
  /** The people ticked, in the order they were ticked: what is sent. */
  readonly ids: readonly string[];
  readonly people: readonly Candidate[];
  readonly viewerId: string;
  /** Whom to ask about the roles, best first (`askOrder`). Never empty. */
  readonly askAbout: readonly string[];
  /** This dialog's own run: its keys go with it. */
  readonly run: BulkRoleRun;
}

export interface BulkRoleDialogProps {
  request: RoleRequest;
  /** The live roles as offered to one person. */
  loadRoles: (personId: string) => Promise<Load<OfferedRole[]>>;
  onGiven: (result: RolesGiven, role: string) => void;
  onAlreadySent: () => void;
  /** Cancel, Escape or a press outside. `unsure`: a try had no answer and none has come since. */
  onCancel: (unsure: { heading: string; role: string } | null) => void;
  fallbackFocusRef: RefObject<HTMLElement | null>;
}

type Roles = { readonly kind: 'loading' } | { readonly kind: 'ready'; readonly roles: readonly OfferedRole[] } | { readonly kind: 'failed'; readonly forbidden: boolean; readonly askAnother: boolean };

interface Notice {
  id: number;
  heading: string;
  body: ReactNode;
}

/** The lines under a role that can't be given this way. */
function reasonLines(block: RoleBlock): string[] {
  if (block === 'needs-confirmation') return [BULK_ROLE.needsConfirmation];
  const c: { reason: string; help?: string } = REFUSAL_COPY[block];
  return c.help === undefined ? [c.reason] : [c.reason, c.help];
}

/**
 * Give one role to the people ticked. It is the confirmation too, so it names them for as long as it is open, focus starts on
 * Cancel and no role is chosen. Every role is
 * listed; one that can't be given this way can't be chosen and says why. What is only about some of the people (they have the
 * role, or one that conflicts) is said and blocks nothing: the server decides for each.
 *
 * Once a try has had no answer (`lost`), the role may have been given. Only a result or Cancel ends that: the roles go, so the
 * next press repeats the same request, and no later failure is headed "Not given", because the server can refuse the repeat
 * before it looks for the first result.
 */
export function BulkRoleDialog({ request, loadRoles, onGiven, onAlreadySent, onCancel, fallbackFocusRef }: BulkRoleDialogProps) {
  const id = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLParagraphElement>(null);
  const list = useRef<HTMLFieldSetElement>(null);
  const [attempt, setAttempt] = useState({ n: 0, at: 0 });
  const [reading, setReading] = useState(true);
  const [roles, setRoles] = useState<Roles>({ kind: 'loading' });
  const [chosen, setChosen] = useState<OfferedRole | null>(null);
  const [choiceError, setChoiceError] = useState(false);
  const [busy, setBusy] = useState(false);
  /** The heading of the last try that had no answer; null while none has. */
  const [lost, setLost] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const people = eligible(request.people, request.viewerId);
  const leftOut = request.people.length - people.length;

  const show = (heading: string, body: ReactNode) => setNotice((prev) => ({ id: (prev?.id ?? 0) + 1, heading, body }));

  const read = useEffectEvent((personId: string) => loadRoles(personId));
  const loaded = useEffectEvent((r: Load<OfferedRole[]>) => {
    if (r.kind === 'session-ended') return;
    if (r.kind !== 'ok') {
      setReading(false);
      setRoles({ kind: 'failed', forbidden: r.kind === 'forbidden', askAnother: r.kind === 'not-found' });
      if (r.kind === 'forbidden') show(PERMISSION_NEEDED, <p>{ROLES_FORBIDDEN_SENTENCE}</p>);
      else show(r.kind === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG, <p>{BULK_ROLE.loadFailed}</p>);
      return;
    }
    flushSync(() => {
      setReading(false);
      setRoles({ kind: 'ready', roles: r.value });
      setNotice(null);
    });
    // After a retry, focus was in the message that has just gone.
    if (attempt.n > 0) cancel.current?.focus();
  });
  useEffect(() => {
    let open = true;
    const personId = request.askAbout[attempt.at % request.askAbout.length]!;
    void read(personId)
      .catch((): Load<OfferedRole[]> => ({ kind: 'unreachable' }))
      .then((r) => {
        if (open) loaded(r);
      });
    return () => {
      open = false;
    };
  }, [attempt, request]);

  const retry = () => {
    setReading(true);
    setAttempt((a) => ({ n: a.n + 1, at: roles.kind === 'failed' && roles.askAnother ? a.at + 1 : a.at }));
  };

  const pick = (role: OfferedRole) => {
    if (busy || blockedBy(role) !== null) return;
    setChosen(role);
    setChoiceError(false);
  };

  const give = async () => {
    if (busy) return;
    if (chosen === null) {
      setChoiceError(true);
      list.current?.querySelector<HTMLElement>('input:not([aria-disabled])')?.focus();
      return;
    }
    setNotice(null);
    setBusy(true);
    let r: BulkRoleResult;
    try {
      r = await request.run(chosen.id, request.ids);
    } catch {
      r = { kind: 'unreachable' };
    }
    if (r.kind === 'done') return onGiven(r, chosen.name);
    if (r.kind === 'key-expired') return onAlreadySent();
    setBusy(false);
    if (r.kind === 'session-ended') return;
    if (r.kind === 'unreachable' || r.kind === 'server-error') {
      const why = r.kind === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG;
      setLost(why);
      show(why, <p>{BULK_ROLE.interrupted(chosen.name)}</p>);
      return;
    }
    const said = r.kind === 'forbidden' ? ROLES_FORBIDDEN_SENTENCE : r.message !== '' ? r.message : lost === null ? REFUSED_WITHOUT_MESSAGE : BULK_ROLE.laterTry;
    if (lost === null) show(notGiven(chosen.name), <p>{said}</p>);
    else
      show(
        BULK_ROLE.cantTellHeading(chosen.name),
        <>
          {/* First, because the server's own sentence can say that nothing was done, which is about the later try only. */}
          <p>{BULK_ROLE.earlierTry}</p>
          <p>{said}</p>
        </>,
      );
  };

  const dismiss = () => onCancel(lost !== null && chosen !== null ? { heading: lost, role: chosen.name } : null);

  const warnings =
    chosen === null ? [] : [someMayBeLeftOut(chosen, people) ? BULK_ROLE.mayBeLeftOut(chosen.name) : '', someCouldSeeMargin(chosen, people) ? BULK_ROLE.marginBefore(chosen.name) : ''].filter((s) => s !== '');
  const someToChoose = roles.kind === 'ready' && roles.roles.some((role) => blockedBy(role) === null);
  const canGive = lost !== null || roles.kind === 'loading' || someToChoose;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) dismiss();
      }}
      title={BULK_ROLE.title(request.ids.length)}
      description={
        lost !== null ? null : (
          <>
            <p>{BULK_ROLE.body}</p>
            {leftOut > 0 ? <p>{BULK_ROLE.leftOut(leftOut)}</p> : null}
          </>
        )
      }
      initialFocusRef={cancel}
      busy={busy}
      fallbackFocusRef={fallbackFocusRef}
      refusal={
        notice
          ? {
              id: String(notice.id),
              headingRef: heading,
              content: (
                <Banner
                  tone="danger"
                  live="none"
                  heading={notice.heading}
                  ref={heading}
                  action={
                    roles.kind === 'failed' && !roles.forbidden ? (
                      <Button size="sm" loading={reading} onClick={retry}>
                        {BULK_ROLE.tryAgain}
                      </Button>
                    ) : undefined
                  }
                >
                  {notice.body}
                </Banner>
              ),
            }
          : null
      }
    >
      <div className={styles.people}>
        <p id={`${id}-people`}>{BULK_ROLE.people}</p>
        {/* A keyboard stop, because up to 50 people scroll in here. */}
        <div className={styles.peopleList} role="group" aria-labelledby={`${id}-people`} tabIndex={0}>
          <ul>
            {request.people.map((p) => (
              <li key={p.id}>{(people.includes(p) ? BULK_ROLE.person : BULK_ROLE.personLeftOut)(p.display_name, p.email)}</li>
            ))}
          </ul>
        </div>
      </div>
      {lost !== null || roles.kind === 'failed' ? null : (
        <div className={styles.roleArea}>
          {roles.kind === 'loading' ? (
            <p>{PAGE_STATES.loading}</p>
          ) : roles.roles.length === 0 ? (
            <p>{BULK_ROLE.none}</p>
          ) : (
            <fieldset ref={list} className={styles.roleChoices} aria-describedby={choiceError ? `${id}-error` : undefined}>
              <legend>{BULK_ROLE.legend}</legend>
              {roles.roles.map((role) => {
                const block = blockedBy(role);
                const describedBy = [choiceError ? `${id}-error` : '', block !== null ? `${id}-${role.id}-why` : ''].filter((s) => s !== '').join(' ');
                return (
                  <div key={role.id}>
                    <input
                      type="radio"
                      id={`${id}-${role.id}`}
                      name={`${id}-role`}
                      value={role.id}
                      checked={chosen?.id === role.id}
                      aria-disabled={block !== null || undefined}
                      aria-describedby={describedBy !== '' ? describedBy : undefined}
                      onChange={() => pick(role)}
                    />
                    <label htmlFor={`${id}-${role.id}`} className={block !== null ? styles.roleUnavailable : undefined}>{role.name}</label>
                    {block !== null ? (
                      <div id={`${id}-${role.id}-why`} className={styles.roleReason}>
                        {reasonLines(block).map((line) => (
                          <p key={line}>{line}</p>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })}
              {choiceError ? (
                <span id={`${id}-error`} className={styles.roleError}>
                  <CircleAlert aria-hidden="true" width={16} height={16} strokeWidth={1.5} />
                  <span>{BULK_ROLE.choose}</span>
                </span>
              ) : null}
            </fieldset>
          )}
          {/* What the chosen role would do, said as it is chosen. Until then it only says, unseen, that the roles are there. */}
          <LiveRegion visuallyHidden={chosen === null} message={chosen === null && someToChoose ? BULK_ROLE.choose : warnings.join(' ')} />
        </div>
      )}
      {busy ? null : (
        <Button ref={cancel} onClick={dismiss}>
          {BULK_ROLE.cancel}
        </Button>
      )}
      {canGive ? (
        <Button variant="primary" loading={busy || (lost === null && roles.kind === 'loading')} onClick={() => void give()}>
          {BULK_ROLE.confirm}
        </Button>
      ) : null}
    </Dialog>
  );
}
