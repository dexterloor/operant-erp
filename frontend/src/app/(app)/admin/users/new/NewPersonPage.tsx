'use client';

import { useCallback, useMemo, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { PersonCreateForm } from '@/components/people/PersonCreateForm';
import { NEW_PERSON } from '@/copy/people';
import type { User } from '@/lib/api/users';
import { personCreate } from '@/lib/people/wired';
import { leaveArrivalMessage } from '../../../arrivalMessage';
import { useApiCaller } from '../../../BffProvider';
import listStyles from '../../../Lists.module.css';

/**
 * The Add person page (add-person-design.md D-1, D-7; the `NewCustomerPage` shape). On `created` it leaves *"{name} was
 * added."*, with the SERVED name, for the new person's page and navigates there with `router.push`; that page speaks it
 * after `RouteFocus` has moved focus to its `h1`. The person page is where the facts to tell them live (its no-password
 * notice), because the stored email exists only after the 201 and this in-memory message does not survive a reload.
 */
export function NewPersonPage({ createCode }: { createCode: string | null }) {
  const caller = useApiCaller();
  const router = useRouter();
  const h1 = useRef<HTMLHeadingElement>(null);
  const create = useMemo(() => personCreate(caller), [caller]);
  const onCreated = useCallback(
    (person: User) => {
      const href = `/admin/users/${person.id}`;
      leaveArrivalMessage(href, NEW_PERSON.after(person.display_name));
      router.push(href);
    },
    [router],
  );
  return (
    <section className={listStyles.page}>
      <header className={listStyles.header}>
        <h1 ref={h1} tabIndex={-1}>
          {NEW_PERSON.heading}
        </h1>
      </header>
      <PersonCreateForm create={create} createCode={createCode} onCreated={onCreated} fallbackFocusRef={h1} />
    </section>
  );
}
