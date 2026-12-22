import { act, fireEvent, render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TableScroll } from '@/components/ui/TableScroll';

// T-3 (wide-lists-design.md Revision 1): the box is a keyboard stop with a name only while its table is wider than it is.
// jsdom has no layout, so the widths and the observer are this file's own, put back afterwards.

class Observer {
  static all: Observer[] = [];
  watched: Element[] = [];
  disconnected = false;
  constructor(readonly tell: () => void) {
    Observer.all.push(this);
  }
  observe(e: Element) {
    this.watched.push(e);
  }
  unobserve() {}
  disconnect() {
    this.disconnected = true;
  }
}

let tableWidth = 300;
const BOX = 343;

beforeEach(() => {
  Observer.all = [];
  tableWidth = 300;
  vi.stubGlobal('ResizeObserver', Observer);
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(BOX);
  vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockImplementation(() => Math.max(BOX, tableWidth));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const table = (
  <table>
    <thead>
      <tr>
        <th scope="col">Name</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>Ada</td>
      </tr>
    </tbody>
  </table>
);
const box = () => screen.getByRole('table').parentElement!;
const resizeTo = (width: number) =>
  act(() => {
    tableWidth = width;
    for (const o of Observer.all) o.tell();
  });
const attributes = () => ({ tabIndex: box().getAttribute('tabindex'), role: box().getAttribute('role'), label: box().getAttribute('aria-label'), labelledBy: box().getAttribute('aria-labelledby') });
const NONE = { tabIndex: null, role: null, label: null, labelledBy: null };

describe('T-3 — TableScroll', () => {
  it('watches the box and its table; while the table fits, the box is no stop and has no role or name', () => {
    render(<TableScroll label="Users">{table}</TableScroll>);
    expect(Observer.all).toHaveLength(1);
    expect(Observer.all[0]!.watched).toEqual([box(), screen.getByRole('table')]);
    expect(attributes()).toEqual(NONE);
    resizeTo(BOX);
    expect(attributes()).toEqual(NONE);
  });

  it('while the table is wider: a stop, a group, named by its label or its heading', () => {
    const { unmount } = render(<TableScroll label="Users">{table}</TableScroll>);
    resizeTo(524);
    expect(attributes()).toEqual({ tabIndex: '0', role: 'group', label: 'Users', labelledBy: null });
    resizeTo(300);
    expect(attributes()).toEqual(NONE);
    unmount();

    render(
      <>
        <h2 id="lines">Lines</h2>
        <TableScroll labelledBy="lines">{table}</TableScroll>
      </>,
    );
    resizeTo(524);
    expect(attributes()).toEqual({ tabIndex: '0', role: 'group', label: null, labelledBy: 'lines' });
    expect(screen.getByRole('group', { name: 'Lines' })).toBe(box());
  });

  it('keeps all three while it has focus, though the table now fits, until focus leaves', () => {
    render(<TableScroll label="Users">{table}</TableScroll>);
    resizeTo(524);
    act(() => box().focus());
    expect(box()).toHaveFocus();
    resizeTo(300);
    expect(attributes()).toMatchObject({ tabIndex: '0', role: 'group', label: 'Users' });
    expect(box()).toHaveFocus();
    act(() => box().blur());
    expect(attributes()).toEqual(NONE);
  });

  it('losing focus while the table is still wider changes nothing, and nor does a control inside losing it', () => {
    render(
      <TableScroll label="Users">
        <table>
          <tbody>
            <tr>
              <td>
                <button>Edit</button>
              </td>
            </tr>
          </tbody>
        </table>
      </TableScroll>,
    );
    resizeTo(524);
    act(() => box().focus());
    act(() => box().blur());
    expect(attributes()).toMatchObject({ tabIndex: '0', role: 'group' });
    fireEvent.blur(screen.getByRole('button'));
    expect(attributes()).toMatchObject({ tabIndex: '0', role: 'group' });
  });

  it('a box that does not clip (its rows stacked) is no stop, however wide its table', () => {
    render(<TableScroll label="Users">{table}</TableScroll>);
    box().style.setProperty('overflow-x', 'visible');
    resizeTo(524);
    expect(attributes()).toEqual(NONE);
    box().style.setProperty('overflow-x', 'auto');
    resizeTo(524);
    expect(attributes()).toMatchObject({ tabIndex: '0', role: 'group' });
  });

  it('renders without an observer in the browser', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    tableWidth = 524;
    render(<TableScroll label="Users">{table}</TableScroll>);
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(attributes()).toEqual(NONE);
  });

  it('stops watching when it leaves the page', () => {
    const { unmount } = render(<TableScroll label="Users">{table}</TableScroll>);
    expect(Observer.all[0]!.disconnected).toBe(false);
    unmount();
    expect(Observer.all[0]!.disconnected).toBe(true);
  });

  it('outside production, throws when `labelledBy` names nothing', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<TableScroll labelledBy="gone">{table}</TableScroll>)).toThrow('labelledBy');
    vi.stubEnv('NODE_ENV', 'production');
    expect(() => render(<TableScroll labelledBy="gone">{table}</TableScroll>)).not.toThrow();
    vi.unstubAllEnvs();
  });

  it('T-5: axe finds nothing on an overflowing list', async () => {
    const { container } = render(<TableScroll label="Users">{table}</TableScroll>);
    resizeTo(524);
    expect(screen.getByRole('group', { name: 'Users' })).toBe(box());
    const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false }, region: { enabled: false } } });
    expect(result.violations.map((v) => v.id)).toEqual([]);
  });
});
