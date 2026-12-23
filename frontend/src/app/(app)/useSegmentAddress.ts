'use client';

import { useCallback, useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';

/**
 * The address writer of a list with named live segments (b4-architecture.md Revision 10 R10-1; IA TB-9): the
 * `useArchivedAddress` shape, which stays unchanged for every list without segments. Pass the result as
 * `ArchivableList`'s `onViewLoaded`: the core calls it after a load succeeded whenever the loaded (view, segment) pair
 * differs from the last one, a live → live segment switch included. It replaces the address through the App Router
 * (`router.replace`, never `history.replaceState`) with `?archived=true` for the Archived view, `?status=<segment>` for a
 * live segment other than `defaultSegment`, and no parameter for the default one — never both, never a cursor or `q`.
 * A failed switch never reaches here, so it leaves the address alone. An answer that arrives after the list has gone writes
 * nothing: the person has left, and a write would take them back.
 */
export function useSegmentAddress(defaultSegment: string): (archived: boolean, segment?: string) => void {
  const router = useRouter();
  const pathname = usePathname();
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return useCallback(
    (archived: boolean, segment?: string) => {
      if (!mounted.current) return;
      const query = archived ? '?archived=true' : segment !== undefined && segment !== defaultSegment ? `?status=${encodeURIComponent(segment)}` : '';
      router.replace(pathname + query, { scroll: false });
    },
    [router, pathname, defaultSegment],
  );
}
