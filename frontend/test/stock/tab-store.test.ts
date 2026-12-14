import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiCaller } from '@/lib/bff/apiCall';
import { clearTabStores, tabStore } from '@/lib/bff/tabStore';
import { pendingMoves } from '@/lib/stock/pendingMoves';
import { stockMoves } from '@/lib/stock/wired';

// Stock ST-3c-1 (stock-st3c-design.md Revision 1 §2.2; final RED L-6): the per-tab store under pending stock moves.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  clearTabStores();
  window.sessionStorage.clear();
});

describe('tabStore', () => {
  it('keeps values in the tab’s sessionStorage under erp.tab. only, lists them by prefix, and is persistent', () => {
    const s = tabStore();
    s.set('erp.tab.a.1', 'x');
    s.set('erp.tab.a.2', 'y');
    s.set('erp.tab.b.1', 'z');
    expect(window.sessionStorage.getItem('erp.tab.a.1')).toBe('x');
    expect(s.keys('erp.tab.a.').sort()).toEqual(['erp.tab.a.1', 'erp.tab.a.2']);
    s.remove('erp.tab.a.1');
    expect(s.get('erp.tab.a.1')).toBeNull();
    expect(s.persistent()).toBe(true);
    expect(() => s.set('other.key', 'v')).toThrow();
  });

  it('a browser that refuses storage: values live in memory for this document, and it is not persistent', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    const s = tabStore();
    s.set('erp.tab.k', 'v');
    expect(s.get('erp.tab.k')).toBe('v');
    expect(tabStore().get('erp.tab.k')).toBe('v');
    expect(s.keys('erp.tab.')).toEqual(['erp.tab.k']);
    expect(s.persistent()).toBe(false);
  });

  it('clearTabStores removes every erp.tab. value, stored or in memory, and nothing else', () => {
    window.sessionStorage.setItem('erp.bff.marker', 'kept');
    tabStore().set('erp.tab.one', '1');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new Error('refused');
    });
    tabStore().set('erp.tab.two', '2');
    clearTabStores();
    expect(tabStore().get('erp.tab.one')).toBeNull();
    expect(tabStore().get('erp.tab.two')).toBeNull();
    expect(window.sessionStorage.getItem('erp.bff.marker')).toBe('kept');
  });
});

/** Runs `f` as on the server: no window (roles review item 4; roles final RED M-4 F-4). */
function onServer(f: () => void) {
  vi.stubGlobal('window', undefined);
  try {
    expect(typeof window).toBe('undefined');
    f();
  } finally {
    vi.unstubAllGlobals();
  }
  expect(typeof window).toBe('object');
}

/** Storage refused for the rest of the test, so values go to the module's memory map. */
const refuseStorage = () =>
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('QuotaExceededError');
  });

describe('tabStore on the server (ST-3c-1b, roles review item 4)', () => {
  it('a write on the server reaches nothing: back in the browser, it is not there, not even in memory', () => {
    refuseStorage();
    onServer(() => {
      const s = tabStore();
      s.set('erp.tab.t', '1');
      expect(s.get('erp.tab.t')).toBeNull();
      expect(s.keys('erp.tab.')).toEqual([]);
      expect(s.persistent()).toBe(false);
    });
    expect(tabStore().get('erp.tab.t')).toBeNull();
    expect(tabStore().keys('erp.tab.')).toEqual([]);
  });

  it('a value held in memory is not read, listed, removed or cleared on the server', () => {
    refuseStorage();
    tabStore().set('erp.tab.m', 'kept');
    onServer(() => {
      const s = tabStore();
      expect(s.get('erp.tab.m')).toBeNull();
      expect(s.keys('erp.tab.')).toEqual([]);
      s.remove('erp.tab.m');
      clearTabStores();
    });
    expect(tabStore().get('erp.tab.m')).toBe('kept');
  });
});

describe('Move in a browser that refuses storage (M-T13; moved here in ST-3c-1b)', () => {
  it('the key holds within the document, in memory, and kept is false', async () => {
    refuseStorage();
    const store = pendingMoves('e1b2c3d4-0000-4000-8000-0000000000a1');
    expect(store.kept).toBe(false);
    const keys: (string | undefined)[] = [];
    const answers = [{ kind: 'unreachable' as const }, { kind: 'unreachable' as const }];
    const caller: ApiCaller = {
      async call(_op, _params, _body, options) {
        keys.push(options?.idempotencyKey);
        return answers.shift()!;
      },
      operation() {
        throw new Error('not used');
      },
    };
    const action = stockMoves(caller, store)('a1b2c3d4-0000-4000-8000-000000000001', '91b2c3d4-0000-4000-8000-0000000000d1');
    const entry = {
      destination: { id: '91b2c3d4-0000-4000-8000-0000000000e1', code: 'B-02', warehouseId: '81b2c3d4-0000-4000-8000-0000000000c1', warehouseName: 'Main', kind: 'bin' },
      quantity: '5',
      note: '',
      shown: { sku: 'WIDGET-1', sourceCode: 'A-01', sourceWarehouse: 'Main', unit: 'box', figureAtOpen: '12.000000' },
      rowsReadId: null,
    };
    await action.send(entry);
    await action.send(entry);
    expect(keys[0]).toBeDefined();
    expect(keys[0]).toBe(keys[1]);
    expect(window.sessionStorage.length).toBe(0);
  });
});
