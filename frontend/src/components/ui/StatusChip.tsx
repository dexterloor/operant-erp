import type { ReactNode } from 'react';
import { Chip, type ChipTone } from './Chip';

/**
 * A record's status in the tone the tokens give it. The word is the status, and the tone only repeats it. `of` is the record's
 * list in the tokens (`statusChip`). A status the list doesn't have keeps its word in grey: `test/status-chip.test.tsx` holds the
 * lists to the values the server can send.
 */
export function StatusChip({ of, status, children }: { of: Readonly<Record<string, { tone: ChipTone }>>; status: string; children: ReactNode }) {
  return <Chip tone={Object.hasOwn(of, status) ? of[status]!.tone : 'neutral'}>{children}</Chip>;
}
