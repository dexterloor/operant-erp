'use client';

import { Fragment, useEffect, useRef, type ReactNode } from 'react';

/**
 * Holds what `/admin/audit-log` shows for one filter. A new filter changes only the address's query, so `RouteFocus`, which follows
 * the path, stays quiet, and the control the person pressed is replaced. So this wrapper, which the page never keys, starts its
 * content afresh when `filterKey` changes and moves focus to the new `h1`; never on first render.
 */
export function AuditLogView({ filterKey, children }: { filterKey: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  // The previous key, not a "first run" flag: StrictMode runs effects twice on mount (as RouteFocus).
  const previous = useRef(filterKey);
  useEffect(() => {
    if (previous.current === filterKey) return;
    previous.current = filterKey;
    box.current?.querySelector('h1')?.focus();
  }, [filterKey]);
  return (
    <div ref={box}>
      <Fragment key={filterKey}>{children}</Fragment>
    </div>
  );
}
