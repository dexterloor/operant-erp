'use client';

import { useCallback, useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';

/**
 * The address writer of a list with named live segments (b4-architecture.md Revision 10 R10-1; IA TB-9): the
 * `useArchivedAddress` shape, which stays unchanged for every list without segments. Pass the result as
 * `ArchivableList`'s `onViewLoaded`: the core calls it after a load succeeded whenever the loaded (view, segment) pair
 * differs from the last one, a live → live segment switch included. It replaces the address through the App Router
 * (`router.replace`, never `history.replaceState`) with `?archived=true` for the Archived view, `?status=<segment>` for a
 * live segment other than `defaultSegment`, and no `status` for the default one — never both, never a cursor or `q`.
 * `kept` is the one filter the address already holds (one customer or supplier): it is written back first, unchanged, on every
 * write, or a status press would drop it while the rows stay filtered. This hook never adds, changes or removes one.
 * A failed switch never reaches here, so it leaves the address alone. An answer that arrives after the list has gone writes
 * nothing: the person has left, and a write would take them back.
 */
export function useSegmentAddress(defaultSegment: string, kept?: { readonly name: string; readonly value: string }): (archived: boolean, segment?: string) => void {
  const router = useRouter();
  const pathname = usePathname();
  const keptName = kept?.name;
  const keptValue = kept?.value;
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
      const query = new URLSearchParams();
      if (keptName !== undefined && keptValue !== undefined) query.set(keptName, keptValue);
      if (archived) query.set('archived', 'true');
      else if (segment !== undefined && segment !== defaultSegment) query.set('status', segment);
      const search = query.toString();
      router.replace(search === '' ? pathname : `${pathname}?${search}`, { scroll: false });
    },
    [router, pathname, defaultSegment, keptName, keptValue],
  );
}

/**
 * `useSegmentAddress` for a list opened for one customer or supplier, whose header holds a link out of the filter. Pass `onLeave` as
 * that link's `onNavigate`: from the press on, a status answer that arrives before the next page writes nothing. Without it the write
 * would replace the navigation, and the person would be put back on the filter they had just left.
 */
export function useFilteredAddress(defaultSegment: string, kept: { readonly name: string; readonly value: string } | undefined): { onViewLoaded: (archived: boolean, segment?: string) => void; onLeave: () => void } {
  const write = useSegmentAddress(defaultSegment, kept);
  const leaving = useRef(false);
  const onViewLoaded = useCallback(
    (archived: boolean, segment?: string) => {
      if (!leaving.current) write(archived, segment);
    },
    [write],
  );
  const onLeave = useCallback(() => {
    leaving.current = true;
  }, []);
  return { onViewLoaded, onLeave };
}
