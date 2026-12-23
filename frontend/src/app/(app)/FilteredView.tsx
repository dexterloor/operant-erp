'use client';

import { Fragment, useEffect, useRef, type ReactNode } from 'react';
import Link from 'next/link';
import listStyles from './Lists.module.css';

/**
 * Holds what a list page shows for the one filter its address names (the audit log; the registers for one customer or supplier). A new
 * filter changes only the address's query, so `RouteFocus`, which follows the path, stays quiet, and the control the person pressed is
 * replaced. So this wrapper, which the page never keys, starts its content afresh when `filterKey` changes and moves focus to the new
 * `h1`; never on first render. The key is the filter's alone: a status in it would restart the list on every status press.
 */
export function FilteredView({ filterKey, children }: { filterKey: string; children: ReactNode }) {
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

/** A register whose address asks for a customer or supplier the page can't look up. Nothing was read: the heading, why, and the way back to the whole list. */
export function UnknownFilter({ heading, message, showAll, href }: { heading: string; message: string; showAll: string; href: string }) {
  return (
    <section className={listStyles.page}>
      <header className={listStyles.header}>
        <h1 tabIndex={-1}>{heading}</h1>
      </header>
      <div className={listStyles.empty}>
        <p className={listStyles.emptyHeading}>{message}</p>
        <Link href={href}>{showAll}</Link>
      </div>
    </section>
  );
}
