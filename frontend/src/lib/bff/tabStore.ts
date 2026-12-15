// Stock ST-3c (stock-st3c-design.md Revision 1 §2.2): a small per-tab key-value store. It keeps a value for the life of the
// browser tab (it survives a reload and a page that changes under it) and never beyond: another tab, a closed tab or a new
// browser session sees nothing. It is backed by the tab's sessionStorage, with an in-memory fallback for a browser that
// refuses storage (the BffProvider.tsx pattern); the fallback lasts only for this document, and `persistent()` says which
// one is in use so a screen can warn against a reload. Every key starts `erp.tab.`, so a sign-out can clear them all.
//
// It holds only what a caller puts in it. Today that is the one caller `lib/stock/pendingMoves.ts`: a person's own pending
// stock moves and the last stock outcome, never a row read from the server.

export const TAB_PREFIX = 'erp.tab.';

export interface TabStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
  /** Every key held under the prefix, in no particular order. */
  keys(prefix: string): string[];
  /** True when values survive a reload of this tab; false when only the in-memory fallback holds them. */
  persistent(): boolean;
}

/** The fallback for a browser that refuses storage: this document only. */
const memory: Map<string, string> = new Map();

/**
 * On the server there is no tab (roles review item 4, C-1): every call does nothing and reads nothing, and the module's memory
 * map is never touched there, so one viewer's render can never see what another's put in it.
 */
const onServer = () => typeof window === 'undefined';

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function attempt<T>(f: () => T, fallback: T): T {
  try {
    return f();
  } catch {
    return fallback;
  }
}

const PROBE = `${TAB_PREFIX}probe`;

/** The tab's store. Only keys under `erp.tab.` are accepted. */
export function tabStore(): TabStore {
  const own = (key: string) => {
    if (!key.startsWith(TAB_PREFIX)) throw new Error(`${key} is not a tab-store key.`);
  };
  return {
    get(key) {
      own(key);
      if (onServer()) return null;
      // Memory first (commit RED M-1): it holds only values storage refused, so when it holds one, that one is the newer.
      const held = memory.get(key);
      if (held !== undefined) return held;
      const s = storage();
      return s === null ? null : attempt(() => s.getItem(key), null);
    },
    set(key, value) {
      own(key);
      if (onServer()) return;
      const s = storage();
      const stored =
        s !== null &&
        attempt(() => {
          s.setItem(key, value);
          return true;
        }, false);
      // A value storage accepted is not kept in memory too. A refused one is kept in memory, and the older value storage still
      // holds for the key is removed (commit RED M-1): after a reload the key is then absent (the screen warns of that), never
      // read back as an older copy.
      if (stored) memory.delete(key);
      else {
        memory.set(key, value);
        if (s !== null) attempt(() => s.removeItem(key), undefined);
      }
    },
    remove(key) {
      own(key);
      if (onServer()) return;
      memory.delete(key);
      const s = storage();
      if (s !== null) attempt(() => s.removeItem(key), undefined);
    },
    keys(prefix) {
      own(prefix);
      if (onServer()) return [];
      const found = new Set([...memory.keys()].filter((k) => k.startsWith(prefix)));
      const s = storage();
      if (s !== null) {
        const n = attempt(() => s.length, 0);
        for (let i = 0; i < n; i += 1) {
          const k = attempt(() => s.key(i), null);
          if (k !== null && k.startsWith(prefix)) found.add(k);
        }
      }
      return [...found];
    },
    persistent() {
      if (onServer()) return false;
      // While memory holds any value, a reload would lose it (commit RED M-1; roles final RED L-5: measured on every ask).
      if ([...memory.keys()].some((k) => k.startsWith(TAB_PREFIX))) return false;
      const s = storage();
      if (s === null) return false;
      return attempt(() => {
        s.setItem(PROBE, '1');
        const back = s.getItem(PROBE);
        s.removeItem(PROBE);
        return back === '1';
      }, false);
    },
  };
}

/**
 * Removes every `erp.tab.` value of this tab, everyone's (an explicit sign-out in this tab, AppShell). A sign-out in another
 * tab, or a session that ends, clears nothing here.
 */
export function clearTabStores(): void {
  if (onServer()) return;
  for (const k of [...memory.keys()]) if (k.startsWith(TAB_PREFIX)) memory.delete(k);
  const s = storage();
  if (s === null) return;
  const all: string[] = [];
  const n = attempt(() => s.length, 0);
  for (let i = 0; i < n; i += 1) {
    const k = attempt(() => s.key(i), null);
    if (k !== null && k.startsWith(TAB_PREFIX)) all.push(k);
  }
  for (const k of all) attempt(() => s.removeItem(k), undefined);
}
