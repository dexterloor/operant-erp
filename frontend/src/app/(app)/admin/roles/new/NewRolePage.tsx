'use client';

import { useCallback, useMemo, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { RoleCreateForm } from '@/components/permissions/RoleCreateForm';
import { CHECKLIST } from '@/copy/permissionLabels';
import { NEW_ROLE } from '@/copy/roles';
import type { Permission } from '@/lib/api/permissions';
import type { Role } from '@/lib/api/roles';
import { formatAlternatives } from '@/lib/format/lists';
import { isSameRoleName } from '@/lib/permissions/roleName';
import { roleCreate } from '@/lib/permissions/wired';
import { leaveArrivalMessage } from '../../../arrivalMessage';
import { useApiCaller } from '../../../BffProvider';
import listStyles from '../../../Lists.module.css';

/**
 * The New role page. On `created` it leaves the message for the new role's page, with the SERVED name, and goes there.
 * When an earlier press for another name had no answer, that role may exist as well: the message says so, and the role page
 * also shows that part on screen (RED H-4), because this page and its lost-answer box are gone by then. A name the server
 * counts as the created one's is left out: it would have refused the second. The margin sentence follows only when the
 * served role says so.
 */
export function NewRolePage({ permissions, createCode }: { permissions: readonly Permission[]; createCode: string | null }) {
  const caller = useApiCaller();
  const router = useRouter();
  const h1 = useRef<HTMLHeadingElement>(null);
  const create = useMemo(() => roleCreate(caller), [caller]);
  const onCreated = useCallback(
    (role: Role, unanswered: readonly string[]) => {
      const href = `/admin/roles/${role.id}`;
      const others = unanswered.filter((n) => !isSameRoleName(n, role.name));
      const unsure = others.length > 0 ? NEW_ROLE.alsoUnsure(formatAlternatives(others)) : undefined;
      leaveArrivalMessage(href, [NEW_ROLE.after(role.name), unsure, role.margin_exposure ? CHECKLIST.margin : undefined].filter(Boolean).join(' '), unsure);
      router.push(href);
    },
    [router],
  );
  return (
    <section className={listStyles.page}>
      <header className={listStyles.header}>
        <h1 ref={h1} tabIndex={-1}>
          {NEW_ROLE.heading}
        </h1>
      </header>
      <RoleCreateForm permissions={permissions} create={create} createCode={createCode} onCreated={onCreated} fallbackFocusRef={h1} />
    </section>
  );
}
