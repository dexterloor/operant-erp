'use client';

import { useCallback, useMemo, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { CustomerCreateForm } from '@/components/customers/CustomerCreateForm';
import { NEW_CUSTOMER } from '@/copy/customers';
import type { Customer } from '@/lib/api/customers';
import { gateCode } from '@/lib/bff/surface';
import { customerCreate, customerCreateResend } from '@/lib/customers/wired';
import { leaveArrivalMessage } from '../../arrivalMessage';
import { useApiCaller } from '../../BffProvider';
import listStyles from '../../Lists.module.css';

/**
 * The create page (Customers C-3, D-7; the `NewSupplierPage` shape). On `created` it leaves *"{code} was created."* (the
 * 201's code) for the new customer's page and navigates there with `router.push`; that page speaks it after `RouteFocus`
 * has moved focus to its `h1` (RED M-1: `CustomerPage` takes the arrival message).
 */
export function NewCustomerPage() {
  const caller = useApiCaller();
  const router = useRouter();
  const h1 = useRef<HTMLHeadingElement>(null);
  const create = useMemo(() => customerCreate(caller), [caller]);
  const createAnyway = useMemo(() => customerCreateResend(caller), [caller]);
  const onCreated = useCallback(
    (c: Customer) => {
      const href = `/customers/${c.id}`;
      leaveArrivalMessage(href, NEW_CUSTOMER.after(c.code));
      router.push(href);
    },
    [router],
  );
  return (
    <section className={listStyles.page}>
      <header className={listStyles.header}>
        <h1 ref={h1} tabIndex={-1}>
          {NEW_CUSTOMER.heading}
        </h1>
      </header>
      <CustomerCreateForm create={create} createAnyway={createAnyway} createCode={gateCode('CreateCustomer')} onCreated={onCreated} fallbackFocusRef={h1} />
    </section>
  );
}
