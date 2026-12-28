'use client';

import { useEffect, useRef, useState, type FocusEvent, type ReactElement } from 'react';
import styles from './TableScroll.module.css';

type Name = { label: string; labelledBy?: never } | { label?: never; labelledBy: string };

export type TableScrollProps = Name & {
  /** Rows with fields or buttons: each row becomes a labelled block, at 640 px and below (`phone`) or 1023 px (`tablet`). */
  stack?: 'phone' | 'tablet';
  /** One `<table>`. */
  children: ReactElement;
};

/** True while the table is wider than its box and the box can slide. A stacked box doesn't clip, so it never slides. */
const overflows = (box: HTMLElement) => box.scrollWidth > box.clientWidth && getComputedStyle(box).overflowX !== 'visible';

/**
 * The box every table sits in (b4-architecture.md Revision 24): a table wider than the page scrolls in here, so the page
 * never does. The box is a keyboard stop with a name ONLY while it overflows, so a list that fits gains no useless stop;
 * `group`, not `region`, because the section around it is often a region of the same name. Name it by its heading: the
 * heading's text (`label`) or its id (`labelledBy`).
 *
 * The child table is never keyed separately from its box: a replaced table would not be measured.
 */
export function TableScroll({ label, labelledBy, stack, children }: TableScrollProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);

  useEffect(() => {
    const box = ref.current;
    if (box === null || typeof ResizeObserver === 'undefined') return;
    // The observer also calls back when it starts watching, so nothing is measured during render.
    const observer = new ResizeObserver(() => {
      if (overflows(box)) setScrolls(true);
      // A box that has focus stays a stop until focus leaves it: dropping `tabindex` would drop the focus.
      else if (document.activeElement !== box) setScrolls(false);
    });
    observer.observe(box);
    if (box.firstElementChild !== null) observer.observe(box.firstElementChild);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (process.env.NODE_ENV === 'production' || labelledBy === undefined) return;
    if (document.getElementById(labelledBy) === null) throw new Error(`TableScroll's labelledBy must name the table's heading: there is no element with the id "${labelledBy}".`);
  }, [labelledBy]);

  // A number stands at the right of its column (`data-number`), and so must the column's heading.
  useEffect(() => {
    const table = ref.current?.firstElementChild;
    if (process.env.NODE_ENV === 'production' || !(table instanceof HTMLTableElement)) return;
    const heads = [...(table.tHead?.rows[0]?.cells ?? [])];
    for (const row of [...table.tBodies].flatMap((b) => [...b.rows])) {
      if (row.cells.length !== heads.length) continue;
      const wrong = heads.find((th, i) => th.hasAttribute('data-number') !== row.cells[i]!.hasAttribute('data-number'));
      if (wrong !== undefined) throw new Error(`The heading "${wrong.textContent}" and a cell under it must both have data-number, or neither.`);
    }
  });

  const onBlur = (e: FocusEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget && !overflows(e.currentTarget)) setScrolls(false);
  };

  const className = stack === undefined ? styles.scroll : `${styles.scroll} ${styles[stack]}`;
  return (
    <div ref={ref} className={className} onBlur={onBlur} {...(scrolls ? { tabIndex: 0, role: 'group', 'aria-label': label, 'aria-labelledby': labelledBy } : {})}>
      {children}
    </div>
  );
}
