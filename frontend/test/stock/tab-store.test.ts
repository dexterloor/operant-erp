import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearTabStores, tabStore } from '@/lib/bff/tabStore';

// Stock ST-3c-1 (stock-st3c-design.md Revision 1 §2.2; final RED L-6): the per-tab store under pending stock moves.

afterEach(() => {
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
