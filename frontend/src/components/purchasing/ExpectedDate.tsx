'use client';

import { forwardRef } from 'react';
import { TextField } from '@/components/ui/TextField';
import { EXPECTED_DATE, PURCHASE_ORDER_PAGE } from '@/copy/purchasing';
import { dayOf, formatDay, isWorkingDay, WORKING_DAYS } from '@/lib/format/dates';

/**
 * An order's expected delivery as a person reads it: a calendar day, the same for every viewer, or the words for none. No
 * time and no tooltip: the stored time only marks the day (`lib/format/dates.ts`), so showing it would invent an hour.
 */
export function ExpectedDay({ value }: { value: string | null }) {
  if (value === null) return PURCHASE_ORDER_PAGE.notSet;
  const day = dayOf(value);
  return <time dateTime={day}>{formatDay(day)}</time>;
}

export interface ExpectedDateFieldProps {
  /** The chosen day (`2026-12-28`), or '' for none. */
  day: string;
  /** The field holds part of a date, or a day that doesn't exist: its value is then '' and looks the same as no date. */
  half: boolean;
  /** The order's own day, which an API caller may have set outside the years offered here: it is still shown as a day. */
  served?: string;
  /** What follows the line about the day held. Absent: a draft's. */
  hint?: string;
  error?: string | undefined;
  /** While what it holds is being sent. */
  readOnly?: boolean;
  /** Called with both, whenever either may have changed. A repeat of what is already known is possible. */
  onRead: (day: string, half: boolean) => void;
  /** Called when the field takes the focus and when it is left. */
  onInside?: (inside: boolean) => void;
}

/**
 * The browser's own date field. Its value is '' both for no date and for half of one, and typing half a date sends no change
 * event in any browser, so `validity.badInput` is also read when a key is released and when the field is left. The line below it
 * always says what the field holds, because Safari's engine draws an empty one as today's date in grey.
 */
export const ExpectedDateField = forwardRef<HTMLInputElement, ExpectedDateFieldProps>(function ExpectedDateField({ day, half, served = '', hint = EXPECTED_DATE.hint, error, readOnly = false, onRead, onInside }, ref) {
  const read = (el: HTMLInputElement) => onRead(el.value, el.validity.badInput);
  // A year of five digits can be typed too, and can't be written as a day.
  const state = half ? EXPECTED_DATE.notYet : day === '' ? EXPECTED_DATE.none : isWorkingDay(day) || day === served ? EXPECTED_DATE.chosen(formatDay(day)) : EXPECTED_DATE.wrongYear;
  return (
    <TextField
      ref={ref}
      id="order-expected"
      name="expected_at"
      type="date"
      min={WORKING_DAYS.first}
      max={WORKING_DAYS.last}
      label={EXPECTED_DATE.label}
      hint={`${state} ${hint}`}
      error={error}
      readOnly={readOnly}
      value={day}
      onChange={(e) => read(e.currentTarget)}
      onKeyUp={(e) => read(e.currentTarget)}
      onFocus={() => onInside?.(true)}
      onBlur={(e) => {
        onInside?.(false);
        read(e.currentTarget);
      }}
    />
  );
});
