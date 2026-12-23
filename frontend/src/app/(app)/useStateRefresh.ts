'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef } from 'react';

/**
 * The page's router refresh, for a record page with parts only the server reads (its History). `state` is what the page shows the
 * record as, from the reading it last committed. Whenever that changes, by whatever path, the server's parts are older than the
 * record, so they are read again from here; no caller has to remember to.
 *
 * `held`: a dialog is open, or the reading that follows its close hasn't succeeded yet. The refresh then waits. A `refresh()` the page makes itself in that same turn (after
 * it has moved focus and spoken, FE-D1) is the refresh, and no second one follows.
 *
 * Limits. It compares what is shown, not what happened: a record deleted and restored elsewhere between two readings looks the
 * same. If the refresh never arrives, the old rows stay until the next load.
 */
export function useStateRefresh(state: string, held: boolean): { readonly refresh: () => void } {
  const router = useRouter();
  const shown = useRef(state);
  /** The state on screen when the server was last asked. */
  const asked = useRef(state);
  useLayoutEffect(() => {
    shown.current = state;
  }, [state]);
  const refresh = useCallback(() => {
    asked.current = shown.current;
    router.refresh();
  }, [router]);
  const refreshIfBehind = useEffectEvent(() => {
    if (asked.current !== shown.current) refresh();
  });
  useEffect(() => {
    if (held) return;
    // After the closing handler has finished: a close is committed with `flushSync`, in the middle of it.
    const t = setTimeout(() => refreshIfBehind(), 0);
    return () => clearTimeout(t);
  }, [state, held]);
  return useMemo(() => ({ refresh }), [refresh]);
}
