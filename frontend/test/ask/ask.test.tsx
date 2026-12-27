import { StrictMode, type ReactNode } from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { renderToString } from 'react-dom/server';
import { hydrateRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AskHost } from '@/app/(app)/AskHost';
import { BffProvider } from '@/app/(app)/BffProvider';
import { RouteFocus } from '@/components/shell/RouteFocus';
import { AppFrame } from '@/components/shell/AppFrame';
import { TOP_BAR_SLOT_ID } from '@/components/shell/types';
import { atText, held, json, problem, shownText, SID, stubFetch, textsOf, TZ, type Reply } from '../wired/harness';
import { declined, LATER, part, purchase, reorder, reorderPart, sale, salesPart, stock, STOCK_NOTE, stockPart } from './fixtures';

// The Ask button and its panel, from the topics read to the answer, over the real caller and a recorded fetch. What jsdom can't
// show (layout, the order of focus in a real browser, what a screen reader says) is a browser check.

const nav = vi.hoisted(() => ({ path: '/overview' }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.path }));
vi.mock('next/link', () => import('../wired/linkStub'));

const TOPICS = ['items_to_reorder', 'purchases_on_the_way'];
const topics = (list: unknown = TOPICS) => json(200, { topics: list });
const answer = (...parts: unknown[]) => json(200, { parts });
const LIMIT = 'too-many-attempts';
const PRIVACY = "Your question is sent to an outside AI service, which works out what to look up. Your records and the answer aren't sent. Don't include personal details.";

function Page({ children }: { children?: ReactNode }) {
  return (
    <BffProvider session={{ sid: SID, tz: TZ }} reload={() => {}}>
      <header>
        <div id={TOP_BAR_SLOT_ID} />
      </header>
      <AskHost />
      <main id="main-content" tabIndex={-1}>
        <h1>Page {nav.path}</h1>
        {children}
      </main>
      <RouteFocus routeKey={nav.path} />
    </BffProvider>
  );
}

beforeEach(() => {
  nav.path = '/overview';
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const settle = () => act(() => new Promise((r) => setTimeout(r, 20)));
const askButton = () => screen.findByRole('button', { name: 'Ask' });
const field = () => screen.getByRole('textbox', { name: 'Your question' });
const dialog = () => screen.getByRole('dialog', { name: 'Ask' });
const regions = () => within(dialog()).getAllByRole('status');

/** The page, with the panel open. `replies` answer what comes after the topics. */
async function opened(...replies: Reply[]) {
  const calls = stubFetch([topics(), ...replies]);
  const u = userEvent.setup();
  const view = render(<Page />);
  await u.click(await askButton());
  expect(field()).toHaveFocus();
  return { u, calls, view };
}
const asked = (calls: ReturnType<typeof stubFetch>) => calls.filter((c) => c.method === 'POST');
/** Another page, as the layout sees it: the same host, a new path. */
const goTo = (view: ReturnType<typeof render>, path: string) => {
  nav.path = path;
  view.rerender(<Page />);
};

describe('the button', () => {
  // Fault: a read per render, per refresh or per effect run.
  it('the topics are read once per load: StrictMode, a refresh and other pages send no second read', async () => {
    const calls = stubFetch([topics()]);
    const view = render(<StrictMode><Page /></StrictMode>);
    await askButton();
    view.rerender(<StrictMode><Page /></StrictMode>);
    nav.path = '/items';
    view.rerender(<StrictMode><Page /></StrictMode>);
    await settle();
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(['GET /bff/api/ai/topics']);
  });

  // Fault: a button that is there before anyone knows whether it can answer.
  it.each<[string, Reply]>([
    ['an empty list', topics([])],
    ['a failure', json(500, {})],
    ['no answer yet', 'hang'],
    ['a body that isn’t the list', json(200, { topics: 'all' })],
  ])('%s: no button, and the page is as it was', async (_n, reply) => {
    stubFetch([reply]);
    render(<Page />);
    await settle();
    expect(screen.queryByRole('button')).toBeNull();
    expect(document.getElementById(TOP_BAR_SLOT_ID)).toBeEmptyDOMElement();
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
  });

  it('is on the menu’s pages, and not on a record or a form', async () => {
    stubFetch([topics()]);
    const view = render(<Page />);
    await askButton();
    for (const path of ['/items/0b7c1f9e-3f4a-4c8e-9d2b-5a6e7f8091a2', '/items/new', '/account/password']) {
      goTo(view, path);
      expect(screen.queryByRole('button', { name: 'Ask' }), path).toBeNull();
    }
    goTo(view, '/items');
    expect(screen.getByRole('button', { name: 'Ask' })).toBeInTheDocument();
  });

  // Fault: the button rendered on the server or in the first render, which React reports as a mismatch.
  it('comes after hydration, into the frame’s top bar before the account menu', async () => {
    stubFetch([topics()]);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const frame = (
      <AppFrame permissionCodes={[]} currentPath="/overview" user={{ displayName: 'Sample Person', email: 'p@example.com' }} workspace={{ signInName: 'acme' }} theme="light" onThemeChange={() => {}} onChangePassword={() => {}} onSignOut={() => {}}>
        <BffProvider session={{ sid: SID, tz: TZ }} reload={() => {}}>
          <AskHost />
          <h1>Overview</h1>
        </BffProvider>
      </AppFrame>
    );
    const container = document.createElement('div');
    document.body.append(container);
    container.innerHTML = renderToString(frame);
    expect(container.querySelector(`#${TOP_BAR_SLOT_ID}`)).toBeEmptyDOMElement();
    const recovered = vi.fn();
    const root = await act(async () => hydrateRoot(container, frame, { onRecoverableError: recovered }));
    await askButton();
    const bar = within(within(container).getByRole('banner'));
    expect(bar.getAllByRole('button').map((b) => b.textContent)).toEqual(['Ask', expect.stringContaining('Sample Person')]);
    expect(recovered).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
    act(() => root.unmount());
    container.remove();
    errors.mockRestore();
  });
});

describe('opening it', () => {
  it('two topics with an example each, and the field is described by the first paragraph alone', async () => {
    await opened();
    expect(within(dialog()).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['What to reorderWhat needs reordering?', 'Purchases on the wayWhat is on the way from our suppliers?']);
    expect(field()).toHaveAccessibleDescription(PRIVACY);
    expect(field()).toHaveAttribute('autocomplete', 'off');
    expect(dialog().querySelector('form')).toHaveAttribute('method', 'post');
    // The paragraph comes before the field it describes.
    expect(within(dialog()).getByText(PRIVACY).compareDocumentPosition(field()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(regions().map((r) => r.textContent)).toEqual(['', '']);
  });

  // Fault: "Ask about:" over nothing.
  it('topics this build has no words for get no line; with only those, no "Ask about:"', async () => {
    stubFetch([topics([LATER, 'items_to_reorder'])]);
    const u = userEvent.setup();
    const first = render(<Page />);
    await u.click(await askButton());
    expect(within(dialog()).getAllByRole('listitem')).toHaveLength(1);
    first.unmount();
    stubFetch([topics([LATER])]);
    render(<Page />);
    await u.click(await askButton());
    expect(within(dialog()).queryByText('Ask about:')).toBeNull();
    expect(field()).toBeInTheDocument();
  });

  // Fault: an example that sends, which would use up a question.
  it('an example fills the field and takes focus there; nothing is sent', async () => {
    const { u, calls } = await opened();
    await u.click(within(dialog()).getByRole('button', { name: 'What is on the way from our suppliers?' }));
    expect(field()).toHaveValue('What is on the way from our suppliers?');
    expect(field()).toHaveFocus();
    expect(asked(calls)).toHaveLength(0);
  });

  describe('the example that is only the start of a question', () => {
    const START = 'How much do we have of ';
    async function started(...replies: Reply[]) {
      const calls = stubFetch([topics(['item_stock', 'sales_to_ship']), ...replies]);
      const u = userEvent.setup();
      render(<Page />);
      await u.click(await askButton());
      const example = within(dialog()).getByRole('button', { name: 'Start a question: How much do we have of…' });
      await u.click(example);
      return { u, calls, example, input: field() as HTMLInputElement };
    }

    it('says so by name, and a whole question keeps its own words', async () => {
      const { example } = await started();
      expect(example).toHaveTextContent('How much do we have of…?');
      expect(within(dialog()).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['StockHow much do we have of…?', 'Sales to shipWhich sales orders are still to ship?']);
      expect(within(dialog()).getByRole('button', { name: 'Which sales orders are still to ship?' })).not.toHaveAttribute('aria-label');
    });

    // Fault: the cursor left where it was, so that what is typed lands in front.
    it('fills the field with the cursor at the end, also when the text is already there', async () => {
      const { input, example } = await started();
      expect(input).toHaveFocus();
      expect(input).toHaveValue(START);
      expect(input.selectionStart).toBe(START.length);
      input.setSelectionRange(0, 0);
      act(() => example.click());
      expect([input.selectionStart, input.selectionEnd]).toEqual([START.length, START.length]);
      expect(input).toHaveFocus();
    });

    // Fault: the check removed. It is then sent, and the answer "Which item do you mean?" counts as a question.
    it('sent as it is: nothing goes out, and the field says what is missing', async () => {
      const { u, calls, input } = await started(answer(stockPart([stock()])));
      await u.click(within(dialog()).getByRole('button', { name: 'Ask' }));
      expect(input).toHaveFocus();
      expect(input).toHaveAccessibleDescription(`${PRIVACY} Add the item's name or code.`);
      // Focus moved here from the button, which reads the description: said as well, it would be heard twice.
      expect(regions()[0]).toHaveTextContent('');
      expect(input).not.toHaveAttribute('readonly');
      expect(input).toHaveValue(START);
      await settle();
      expect(asked(calls)).toHaveLength(0);
      // With a name after it, it goes as typed, and the error with it.
      await u.type(input, 'brackets{Enter}');
      await within(dialog()).findByText('20 EA on hand, in 1 warehouse.');
      expect(asked(calls).map((c) => c.body)).toEqual([JSON.stringify({ question: `${START}brackets` })]);
      expect(input).toHaveAccessibleDescription(PRIVACY);
    });

    // Faults: with focus in the field already, nothing is heard; or the same refusal is not said a second time.
    it('Enter in the field: what is missing is said, and said again when it happens again', async () => {
      const { u, calls, example } = await started();
      const { texts, stop } = textsOf(regions()[0]!);
      await u.keyboard('{Enter}');
      expect(regions()[0]).toHaveTextContent("Add the item's name or code.");
      await u.keyboard('b{Backspace}{Enter}');
      expect(regions()[0]).toHaveTextContent("Add the item's name or code.");
      await u.click(example);
      expect(regions()[0]).toHaveTextContent('');
      await u.keyboard('{Enter}');
      await waitFor(() => expect(texts.filter((t) => t !== '')).toHaveLength(3));
      stop();
      expect(asked(calls)).toHaveLength(0);
    });

    // Fault: "Add the item's name or code." left under a question that has one.
    it('one letter more, and the field no longer says that something is missing', async () => {
      const { u, input } = await started();
      await u.keyboard('{Enter}');
      expect(input).toHaveAttribute('aria-invalid', 'true');
      await u.keyboard('b');
      expect(input).toHaveAccessibleDescription(PRIVACY);
      expect(input).not.toHaveAttribute('aria-invalid');
      expect(regions()[0]).toHaveTextContent('');
    });

    // Fault: the answer on screen thrown away for a question that was never sent.
    it('an answer already on screen stays', async () => {
      const { u, calls, input } = await started(answer(stockPart([stock()])));
      await u.type(input, 'brackets{Enter}');
      await within(dialog()).findByText('20 EA on hand, in 1 warehouse.');
      await u.clear(input);
      await u.type(input, `${START}{Enter}`);
      expect(input).toHaveAccessibleDescription(`${PRIVACY} Add the item's name or code.`);
      expect(within(dialog()).getByText('20 EA on hand, in 1 warehouse.')).toBeInTheDocument();
      expect(asked(calls)).toHaveLength(1);
    });
  });

  // Fault: the wrap left to Radix alone, which moves focus without scrolling: the close button has focus, off a low screen.
  it('Tab from the last control goes round to the close button, and brings it onto the screen', async () => {
    const { u } = await opened();
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView');
    await u.tab();
    expect(within(dialog()).getByRole('button', { name: 'Ask' })).toHaveFocus();
    const close = within(dialog()).getByRole('button', { name: 'Close Ask' });
    // jsdom doesn't count a focus moved by script after Tab as the keyboard's; browsers do.
    vi.spyOn(close, 'matches').mockImplementation((s) => s === ':focus-visible');
    await u.tab();
    expect(close).toHaveFocus();
    expect(scrolled.mock.contexts.at(-1)).toBe(close);
    expect(scrolled).toHaveBeenLastCalledWith({ block: 'nearest' });
    scrolled.mockRestore();
  });

  // Fault: scrolling to whatever takes focus. A press gives focus too, and what is pressed must stay under the pointer.
  it('focus from a press of the mouse scrolls nothing', async () => {
    await opened();
    const close = within(dialog()).getByRole('button', { name: 'Close Ask' });
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView');
    scrolled.mockClear();
    const matches = vi.spyOn(close, 'matches').mockImplementation((s) => s !== ':focus-visible');
    act(() => close.focus());
    expect(close).toHaveFocus();
    expect(matches).toHaveBeenCalledWith(':focus-visible');
    expect(scrolled).not.toHaveBeenCalled();
    scrolled.mockRestore();
  });

  it('closing gives focus back to the button', async () => {
    const { u } = await opened();
    await u.click(within(dialog()).getByRole('button', { name: 'Close Ask' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Ask' })).toHaveFocus());
    await u.click(screen.getByRole('button', { name: 'Ask' }));
    await u.keyboard('{Escape}');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Ask' })).toHaveFocus());
  });

  it('axe finds nothing, open and with an answer', async () => {
    const { u } = await opened(answer(reorderPart([reorder()])));
    const check = async () => (await axe.run(document.body, { rules: { 'color-contrast': { enabled: false }, region: { enabled: false } } })).violations.map((v) => v.id);
    expect(await check()).toEqual([]);
    await u.type(field(), 'q{Enter}');
    await within(dialog()).findByText('1 item needs reordering.');
    expect(await check()).toEqual([]);
  });
});

describe('sending', () => {
  // Fault: a second press before React has rendered the first counts as a second question.
  it('two presses in one tick send one question, as typed', async () => {
    const wait = held();
    const { u, calls } = await opened(wait.reply);
    await u.type(field(), ' what needs reordering ');
    const form = dialog().querySelector('form')!;
    act(() => {
      form.requestSubmit();
      form.requestSubmit();
    });
    await u.type(field(), '{Enter}');
    await u.click(within(dialog()).getByRole('button', { name: 'Ask' }));
    expect(asked(calls).map((c) => [c.url, c.body])).toEqual([['/bff/api/ai/ask', JSON.stringify({ question: ' what needs reordering ' })]]);
    expect(field()).toHaveAttribute('readonly');
    expect(within(dialog()).queryByText('Ask about:')).toBeNull();
    expect(within(dialog()).queryByRole('button', { name: 'Stop' })).toBeNull();
    await act(async () => wait.release(answer(reorderPart([reorder()]))));
    expect(field()).not.toHaveAttribute('readonly');
    expect(field()).toHaveValue(' what needs reordering ');
    // The guard lets go: the next press sends.
    await u.click(within(dialog()).getByRole('button', { name: 'Ask' }));
    expect(asked(calls)).toHaveLength(2);
  });

  it('after a while it says that it is looking, in a region of its own, and stops saying it with the answer', async () => {
    const wait = held();
    const { u } = await opened(wait.reply);
    await u.type(field(), 'q{Enter}');
    expect(regions()[1]).toHaveTextContent('');
    await waitFor(() => expect(regions()[1]).toHaveTextContent('Looking that up.'), { timeout: 3000 });
    await act(async () => wait.release(answer(declined())));
    expect(regions()[1]).toHaveTextContent('');
  });

  it('a new question takes the last answer away at once', async () => {
    const wait = held();
    const { u } = await opened(answer(reorderPart([reorder()])), wait.reply);
    await u.type(field(), 'q{Enter}');
    await within(dialog()).findByText('1 item needs reordering.');
    await u.type(field(), '{Enter}');
    expect(within(dialog()).queryByText('1 item needs reordering.')).toBeNull();
    expect(regions()[0]).toHaveTextContent('');
  });

  // Fault: the question kept somewhere it outlives the page, or put in the address.
  it('nothing is stored and the address doesn’t change', async () => {
    const before = window.location.href;
    const { u } = await opened(answer(reorderPart([reorder()])));
    await u.type(field(), 'secret words{Enter}');
    await within(dialog()).findByText('1 item needs reordering.');
    expect(JSON.stringify([{ ...window.localStorage }, { ...window.sessionStorage }])).not.toContain('secret words');
    expect(window.location.href).toBe(before);
  });
});

describe('an answer', () => {
  async function answered(...parts: unknown[]) {
    const got = await opened(answer(...parts));
    await got.u.type(field(), 'what now?{Enter}');
    await within(dialog()).findByRole('heading', { name: 'what now?' });
    return got;
  }
  /** Each value of the first row, label then what is read out. */
  const values = (row = 0) =>
    [...within(dialog()).getAllByRole('listitem')[row]!.querySelectorAll('dl > div')].map((d) => [d.querySelector('dt')!.textContent, atText(d.querySelector('dd')!)]);

  it('items to reorder: the row’s words, each figure with its unit said', async () => {
    await answered(reorderPart([reorder()]));
    expect(shownText(within(dialog()).getAllByRole('listitem')[0]!.querySelector('p')!)).toBe('BRK-10 — Bracket');
    expect(values()).toEqual([
      ['Suggested quantity', '25 each'],
      ['On hand, can be picked', '3 each'],
      ['On order', '0 each'],
      ['Reorder point', '10 each'],
      ['Preferred supplier', 'Bolt & Co'],
    ]);
    expect(within(dialog()).getByText(/^Answered \d+ \w{3} \d{4}, \d\d:\d\d$/)).toBeInTheDocument();
    expect(within(dialog()).getByRole('link', { name: 'Open Overview' })).toHaveAttribute('href', '/overview');
  });

  it('a suggestion of 0 is explained, and no supplier says None', async () => {
    await answered(reorderPart([reorder({ suggested_quantity: '0.000000', preferred_supplier: null })]));
    expect(values()[0]![1]).toBe('0 eachAt its reorder point, with no reorder quantity set.');
    expect(values()[4]).toEqual(['Preferred supplier', 'None']);
  });

  it('purchases: the day, how late, and nothing for what isn’t there', async () => {
    const late = purchase({ days_late: 1, expected_day: '2026-12-26' });
    const bare = purchase({ supplier: null, expected_day: null, days_late: null, status: 'on_hold' });
    await answered(part({ topic: 'purchases_on_the_way', total: 2, link: 'purchase_orders', purchases_on_the_way: [late, bare] }));
    expect(values(0)).toEqual([
      ['Still to come', expect.stringMatching(/^40 box/)],
      ['Expected', '26 Dec 2026'],
      ['Late', '1 day late'],
      ['Supplier', 'Bolt & Co'],
      ['Warehouse', 'Main'],
      ['Status', 'Partly received'],
    ]);
    expect(values(1).map(([label, value]) => (label === 'Still to come' ? label : `${label}: ${value}`))).toEqual(['Still to come', 'Expected: No expected day', 'Warehouse: Main', 'Status: on_hold']);
  });

  // Faults: the server's words turned into HTML or links, or cut; a stored name able to turn the figure beside it around.
  it('the server’s sentences are plain text as sent, each with its own direction; names are isolated', async () => {
    const said = '<b>4</b> lines. See https://example.com **now**';
    await answered(reorderPart([reorder({ item_name: '\u202Eevil' })], { answer: said, note: '<img src=x>' }));
    const line = within(dialog()).getByText(said);
    expect(line).toHaveAttribute('dir', 'auto');
    expect(line.children).toHaveLength(0);
    expect(within(dialog()).getByText('<img src=x>')).toHaveAttribute('dir', 'auto');
    expect(dialog().querySelector('img, b')).toBeNull();
    expect(within(dialog()).getByText('\u202Eevil').tagName).toBe('BDI');
    expect(within(dialog()).getByText('BRK-10').tagName).toBe('BDI');
    expect(within(dialog()).getByText('Bolt & Co').tagName).toBe('BDI');
    // The question is what a person typed, and how it was read repeats their words.
    expect(within(dialog()).getByRole('heading', { name: 'what now?' })).toHaveAttribute('dir', 'auto');
    expect(within(dialog()).getByText(/^I read this as/)).toHaveAttribute('dir', 'auto');
  });

  it('a purchase’s supplier and warehouse are isolated too', async () => {
    await answered(part({ topic: 'purchases_on_the_way', link: null, purchases_on_the_way: [purchase()] }));
    for (const name of ['Bolt & Co', 'Main']) expect(within(dialog()).getByText(name).tagName, name).toBe('BDI');
  });

  // Fault: the note left out, for the second part or for a topic this build doesn't know.
  it('every part’s answer and note are said, then where the rows are; focus stays in the field', async () => {
    const wait = held();
    const { u } = await opened(wait.reply);
    const { texts, stop } = textsOf(regions()[0]!);
    await u.type(field(), 'q{Enter}');
    await act(async () => wait.release(answer(reorderPart([reorder()], { note: 'Note one.' }), declined({ outcome: 'answered', topic: LATER, total: 1, answer: '2 returns to check.', note: 'Note two.' }))));
    await waitFor(() => expect(regions()[0]).toHaveTextContent('1 item needs reordering. Note one. 2 returns to check. Note two. See the list below.'));
    stop();
    expect(texts.filter((t) => t !== '')).toHaveLength(1);
    expect(field()).toHaveFocus();
  });

  // Fault: "See the list below." with no list on screen.
  it('a topic this build doesn’t know: sentences, note and link; no rows, and none promised', async () => {
    await answered(part({ topic: LATER, answer: '2 returns to check.', read_as: 'I read this as: returns.', note: 'Some may be late.', link: 'overview', [LATER]: [{ sku: 'x' }] }));
    for (const text of ['2 returns to check.', 'I read this as: returns.', 'Some may be late.']) expect(within(dialog()).getAllByText(text).length, text).toBeGreaterThan(0);
    expect(within(dialog()).queryAllByRole('listitem')).toHaveLength(0);
    expect(regions()[0]).toHaveTextContent(/^2 returns to check\. Some may be late\.$/);
    expect(within(dialog()).getByRole('link', { name: 'Open Overview' })).toBeInTheDocument();
  });

  it('stock beside a reorder answer: the note is said, and each row names its warehouse first', async () => {
    await answered(stockPart([stock(), stock({ warehouse: 'North', qty_on_hand: '1.500000', unit_of_measure_code: 'KG' })]), reorderPart([reorder()]));
    expect(regions()[0]).toHaveTextContent(`20 EA on hand, in 1 warehouse. ${STOCK_NOTE} 1 item needs reordering. See the list below.`);
    expect(shownText(within(dialog()).getAllByRole('listitem')[0]!.querySelector('p')!)).toBe('BRK-10 — Bracket');
    expect(values(0)).toEqual([['Warehouse', 'Main'], ['On hand', '20 each']]);
    expect(values(1)).toEqual([['Warehouse', 'North'], ['On hand', '1.5 kilograms']]);
    // The two figures can differ for one item, so they don't have the same label.
    expect(values(2)[1]).toEqual(['On hand, can be picked', '3 each']);
    expect(within(dialog()).getByRole('link', { name: 'Open Stock on hand' })).toHaveAttribute('href', '/stock');
  });

  // Fault: the note under the list, where someone who reads the first figure may never get to it.
  it('the stock note stands above the rows', async () => {
    await answered(stockPart([stock()]));
    const note = within(dialog()).getByText(STOCK_NOTE);
    expect(note.compareDocumentPosition(dialog().querySelector('section ul')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  // Fault: "Warehouse" over nothing, or over the word null.
  it('none on hand: a row of 0 with no warehouse; the server’s link to items is followed', async () => {
    await answered(stockPart([stock({ warehouse: null, qty_on_hand: '0.000000' })], { answer: 'None on hand.', note: null, link: 'items' }));
    expect(values()).toEqual([['On hand', '0 each']]);
    expect(within(dialog()).getByRole('link', { name: 'Open items' })).toHaveAttribute('href', '/items');
    expect(within(dialog()).queryByRole('link', { name: 'Open Stock on hand' })).toBeNull();
  });

  it('sales: the order, the item, and the order page’s words', async () => {
    await answered(salesPart([sale(), sale({ customer_code: null, customer: null, status: 'on_hold' })], { note: "Customers aren't shown because you can't see them." }));
    const first = within(dialog()).getAllByRole('listitem')[0]!;
    expect([...first.querySelectorAll(':scope > p')].map(shownText)).toEqual(['SO-000456', 'BRK-10 — Bracket']);
    expect(values(0)).toEqual([
      ['Still to ship', expect.stringMatching(/^40 box/)],
      ['Customer', 'CUST-01 — Acme Ltd'],
      ['Warehouse', 'Main'],
      ['Status', 'Partly shipped'],
    ]);
    // Fault: "Customer" over nothing for someone who can't see customers.
    expect(values(1).slice(1)).toEqual([['Warehouse', 'Main'], ['Status', 'on_hold']]);
    expect(within(dialog()).getByRole('link', { name: 'Open sales orders' })).toHaveAttribute('href', '/sales-orders');
  });

  // Fault: a stored name in a new row able to turn the figure beside it around.
  it('the names in stock and sales rows are isolated', async () => {
    await answered(stockPart([stock({ sku: 'S-1', item_name: 'Hook', warehouse: 'North' })]), salesPart([sale()]));
    for (const name of ['S-1', 'Hook', 'North', 'CUST-01', 'Acme Ltd', 'BRK-10', 'Bracket', 'Main']) expect(within(dialog()).getByText(name).tagName, name).toBe('BDI');
  });

  it('a refused part keeps its link', async () => {
    await answered(declined({ outcome: 'not_allowed', link: 'pick_queue' }));
    expect(within(dialog()).getByRole('link', { name: 'Open Orders to pick' })).toHaveAttribute('href', '/pick-queue');
  });
});

describe('no answer', () => {
  async function failed(reply: Reply) {
    const got = await opened(reply);
    await got.u.type(field(), 'q{Enter}');
    await waitFor(() => expect(field()).not.toHaveAttribute('readonly'));
    return got;
  }
  const AT = '2026-12-28T00:00:00+00:00';

  it('a day’s limit: the server’s sentence, the person’s own time, and where to go; focus on the heading, which is described', async () => {
    await failed(problem(429, LIMIT, { rule: 'ask.person_day', message: 'You have asked 30 questions today.', resets_at: AT, detail: 'planted' }));
    const heading = within(dialog()).getByText('Not asked');
    expect(heading).toHaveFocus();
    expect(heading).toHaveAccessibleDescription("You have asked 30 questions today. That's 28 Dec 2026, 14:00 your time.");
    expect(within(dialog()).getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])).toEqual([['Open Overview', '/overview'], ['Open purchase orders', '/purchase-orders']]);
    expect(within(dialog()).getByText('You have asked 30 questions today.')).toHaveAttribute('dir', 'auto');
    expect(within(dialog()).queryByText(/planted/)).toBeNull();
    expect(regions()[0]).toHaveTextContent('');
  });

  // Fault: Stock on hand offered to someone who would find no rows there.
  it('under a limit stock leads to items and sales to sales orders', async () => {
    stubFetch([topics(['item_stock', 'sales_to_ship']), problem(503, 'ai-unavailable')]);
    const u = userEvent.setup();
    render(<Page />);
    await u.click(await askButton());
    await u.type(field(), 'q{Enter}');
    await within(dialog()).findByText('Not answered');
    expect(within(dialog()).getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])).toEqual([['Open items', '/items'], ['Open sales orders', '/sales-orders']]);
  });

  it('the limit of a minute gives no time', async () => {
    await failed(problem(429, LIMIT, { rule: 'ask.person_minute', message: 'Wait a minute.', resets_at: AT }));
    expect(within(dialog()).getByText('Wait a minute.')).toBeInTheDocument();
    expect(within(dialog()).queryByText(/your time/)).toBeNull();
  });

  it('the allowance: our sentence, with the time and the links', async () => {
    await failed(problem(503, 'ai-capacity-exhausted', { resets_at: AT, detail: 'planted' }));
    expect(within(dialog()).getByText('Not asked')).toHaveAccessibleDescription("Ask has used up its allowance for today. It works again at 00:00 UTC. That's 28 Dec 2026, 14:00 your time.");
    expect(within(dialog()).getAllByRole('link')).toHaveLength(2);
  });

  it('switched off or down: "Not answered", our sentence and the links', async () => {
    await failed(problem(503, 'ai-unavailable', { detail: 'planted' }));
    expect(within(dialog()).getByText('Not answered')).toHaveAccessibleDescription("Ask isn't available right now.");
    expect(within(dialog()).getByText('You can still open:')).toBeInTheDocument();
  });

  // Fault: "You can still open:" over nothing.
  it('no known topic: no "You can still open:"', async () => {
    stubFetch([topics([LATER]), problem(503, 'ai-unavailable')]);
    const u = userEvent.setup();
    render(<Page />);
    await u.click(await askButton());
    await u.type(field(), 'q{Enter}');
    await within(dialog()).findByText('Not answered');
    expect(within(dialog()).queryByText('You can still open:')).toBeNull();
    expect(within(dialog()).queryAllByRole('link')).toHaveLength(0);
  });

  it('refused by a rule: the server’s sentence; access taken away: ours', async () => {
    const { u, calls } = await opened(problem(409, 'business-rule-violated', { rule: 'ask.workspace_not_included', message: 'Ask is not on here.' }), problem(403, 'permission-denied'));
    await u.type(field(), 'q{Enter}');
    expect(await within(dialog()).findByText('Not asked')).toHaveAccessibleDescription('Ask is not on here.');
    expect(within(dialog()).getByText('Ask is not on here.')).toHaveAttribute('dir', 'auto');
    await u.type(field(), '{Enter}');
    await waitFor(() => expect(within(dialog()).getByText('Not asked')).toHaveAccessibleDescription("You can't use Ask any more."));
    expect(asked(calls)).toHaveLength(2);
  });

  it('a question the server won’t take: its sentence on the field, which has focus and keeps its description', async () => {
    await failed(problem(422, 'validation-failed', { errors: [{ pointer: '/question', code: 'too_long', message: 'Use 300 characters or fewer.' }] }));
    expect(field()).toHaveFocus();
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    expect(field()).toHaveAccessibleDescription(`${PRIVACY} Use 300 characters or fewer.`);
    // Focus was there already, so moving it says nothing.
    expect(regions()[0]).toHaveTextContent('Use 300 characters or fewer.');
    expect(within(dialog()).queryByText('Not asked')).toBeNull();
  });

  // Faults: a lost answer said to be "not asked"; the question sent again by itself.
  it.each<[string, Reply]>([
    ['a failure of ours', json(502, {})],
    ['no connection', () => { throw new TypeError('offline'); }],
    ['a reply that contradicts itself', answer(reorderPart([]))],
    ['a reply that isn’t JSON', new Response('<html>', { status: 200 })],
  ])('%s: it may have counted, and is not sent again', async (_n, reply) => {
    const { calls } = await failed(reply);
    await waitFor(() => expect(within(dialog()).getByText("We didn't get an answer")).toHaveFocus());
    expect(within(dialog()).getByText("Your question may still count as one of today's. You can ask again in a minute, and that counts as another.")).toBeInTheDocument();
    await settle();
    expect(asked(calls)).toHaveLength(1);
    expect(within(dialog()).queryAllByRole('link')).toHaveLength(0);
  });
});

describe('closing with a question open', () => {
  // Fault: closing cancels it, so an answer that was counted is thrown away; or its arrival moves focus on the page.
  it('it goes on; the button says when the answer is ready, focus doesn’t move, and opening shows it', async () => {
    const wait = held();
    const { u, calls } = await opened(wait.reply);
    await u.type(field(), 'what now?{Enter}');
    await u.keyboard('{Escape}');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Ask' })).toHaveFocus());
    act(() => screen.getByRole('main').focus());
    await act(async () => wait.release(answer(reorderPart([reorder()]))));
    const ready = await screen.findByRole('button', { name: 'Ask, answer ready' });
    expect(screen.getByRole('main')).toHaveFocus();
    expect(screen.queryByRole('status')).toBeNull();
    await u.click(ready);
    expect(within(dialog()).getByRole('heading', { name: 'what now?' })).toHaveFocus();
    expect(regions()[0]).toHaveTextContent('');
    await u.keyboard('{Escape}');
    // Read now: the plain words again, and the next opening starts in the field with the answer still there.
    await u.click(await screen.findByRole('button', { name: 'Ask' }));
    expect(field()).toHaveFocus();
    expect(within(dialog()).getByText('1 item needs reordering.')).toBeInTheDocument();
    expect(asked(calls)).toHaveLength(1);
  });

  it('opened again while it waits: still waiting, and no second question', async () => {
    const wait = held();
    const { u, calls } = await opened(wait.reply);
    await u.type(field(), 'q{Enter}');
    await u.keyboard('{Escape}');
    await u.click(await screen.findByRole('button', { name: 'Ask' }));
    expect(field()).toHaveAttribute('readonly');
    await u.type(field(), '{Enter}');
    expect(asked(calls)).toHaveLength(1);
  });

  // Faults: nothing said, so the person waits for an answer that won't come; or a failure called an answer.
  const AT = '2026-12-28T00:00:00+00:00';
  it.each<[string, () => Response, string]>([
    ['a lost answer', () => json(502, {}), "We didn't get an answer"],
    ['a limit', () => problem(429, LIMIT, { rule: 'ask.person_day', message: 'You have asked 30 questions today.', resets_at: AT }), 'Not asked'],
    ['the allowance', () => problem(503, 'ai-capacity-exhausted', { resets_at: AT }), 'Not asked'],
    ['Ask switched off', () => problem(503, 'ai-unavailable'), 'Not answered'],
    ['access taken away', () => problem(403, 'permission-denied'), 'Not asked'],
  ])('%s: the button says there is no answer, until the panel is opened on why', async (_n, reply, heading) => {
    const wait = held();
    const { u } = await opened(wait.reply);
    await u.type(field(), 'q{Enter}');
    await u.keyboard('{Escape}');
    await screen.findByRole('button', { name: 'Ask' });
    act(() => screen.getByRole('main').focus());
    await act(async () => wait.release(reply()));
    const unseen = await screen.findByRole('button', { name: 'Ask, no answer' });
    expect(screen.getByRole('main')).toHaveFocus();
    expect(screen.queryByRole('status')).toBeNull();
    await u.click(unseen);
    expect(within(dialog()).getByText(heading)).toHaveFocus();
    await u.keyboard('{Escape}');
    expect(await screen.findByRole('button', { name: 'Ask' })).toBeInTheDocument();
  });

  it('a question the server won’t take: the same words, and opening lands in the field with its sentence', async () => {
    const wait = held();
    const { u } = await opened(wait.reply);
    await u.type(field(), 'q{Enter}');
    await u.keyboard('{Escape}');
    await act(async () => wait.release(problem(422, 'validation-failed', { errors: [{ pointer: '/question', code: 'too_long', message: 'Use 300 characters or fewer.' }] })));
    await u.click(await screen.findByRole('button', { name: 'Ask, no answer' }));
    expect(field()).toHaveFocus();
    expect(field()).toHaveAccessibleDescription(`${PRIVACY} Use 300 characters or fewer.`);
  });

  // Fault: a person who comes back to a question that is still open hears only that the field is read-only.
  it('opened again after a while, the field says that it is looking', async () => {
    const wait = held();
    const { u } = await opened(wait.reply);
    await u.type(field(), 'q{Enter}');
    await waitFor(() => expect(regions()[1]).toHaveTextContent('Looking that up.'), { timeout: 3000 });
    await u.keyboard('{Escape}');
    await u.click(await screen.findByRole('button', { name: 'Ask' }));
    expect(field()).toHaveAccessibleDescription(`${PRIVACY} Looking that up.`);
    await act(async () => wait.release(answer(declined())));
    expect(field()).toHaveAccessibleDescription(PRIVACY);
  });
});

describe('the session ends while a question is open', () => {
  const session = (status: number, type: string) => new Response(JSON.stringify({ type: `urn:erp:bff:${type}`, title: 'x', status }), { status, headers: { 'content-type': 'application/problem+json' } });
  afterEach(() => window.sessionStorage.clear());

  // Fault: the panel, with one person's question in it, left over the page that says someone else has signed in.
  it('someone else signed in: the panel and the question are gone, and focus is on that page’s heading', async () => {
    const wait = held();
    const { u, calls } = await opened(wait.reply);
    await u.type(field(), 'secret words{Enter}');
    // This tab has reloaded for it once already, so now the page says so.
    window.sessionStorage.setItem('erp.session-changed-reload', '1');
    await act(async () => wait.release(session(409, 'session-changed')));
    const heading = await screen.findByRole('heading', { level: 1, name: 'This tab is out of date.' });
    await settle();
    expect(heading).toHaveFocus();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Ask/ })).toBeNull();
    expect(screen.queryByDisplayValue('secret words')).toBeNull();
    expect(document.body.textContent).not.toContain('secret words');
    expect(asked(calls)).toHaveLength(1);
  });

  // Fault: "We didn't get an answer" shown for a moment, on the way to the sign-in page; or the question sent again.
  it('signed out: nothing is said about the question, and it is not sent again', async () => {
    const { u, calls } = await opened(session(401, 'session-ended'));
    await u.type(field(), 'q{Enter}');
    await waitFor(() => expect(field()).not.toHaveAttribute('readonly'));
    await settle();
    expect(within(dialog()).queryByText("We didn't get an answer")).toBeNull();
    expect(within(dialog()).queryByText('Not asked')).toBeNull();
    expect(regions()[0]).toHaveTextContent('');
    expect(asked(calls)).toHaveLength(1);
  });
});

describe('links and other pages', () => {
  const withAnswer = async () => {
    const got = await opened(answer(part({ topic: 'purchases_on_the_way', link: 'purchase_orders', purchases_on_the_way: [purchase()] })));
    await got.u.type(field(), 'q{Enter}');
    await within(dialog()).findByRole('link', { name: 'Open purchase orders' });
    return got;
  };

  it('a press closes the panel, and focus ends on the new page’s heading, not the button', async () => {
    const { u, view } = await withAnswer();
    await u.click(within(dialog()).getByRole('link', { name: 'Open purchase orders' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    goTo(view, '/purchase-orders');
    await settle();
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
  });

  // Fault: the panel closing under a press that opened another tab.
  it('a press that opens a new tab leaves the panel open', async () => {
    const { u } = await withAnswer();
    await u.keyboard('{Meta>}');
    await u.click(within(dialog()).getByRole('link', { name: 'Open purchase orders' }));
    await u.keyboard('{/Meta}');
    expect(dialog()).toBeInTheDocument();
  });

  it('a link to the page already open closes the panel and gives focus back to the button', async () => {
    const { u } = await opened(answer(reorderPart([reorder()])));
    await u.type(field(), 'q{Enter}');
    await u.click(await within(dialog()).findByRole('link', { name: 'Open Overview' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Ask' })).toHaveFocus());
  });

  // Faults: Radix's own return of focus to the button after Back; the panel opening by itself on the way back.
  it('Back closes it with focus on the heading, keeps the answer, and coming back doesn’t open it', async () => {
    const { u, view } = await withAnswer();
    goTo(view, '/items');
    expect(screen.queryByRole('dialog')).toBeNull();
    await settle();
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
    goTo(view, '/overview');
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    await u.click(screen.getByRole('button', { name: 'Ask' }));
    expect(within(dialog()).getByText('PO-000123')).toBeInTheDocument();
  });

  it('a page without the button keeps the answer too', async () => {
    const { u, view } = await withAnswer();
    goTo(view, '/items/new');
    await settle();
    expect(screen.queryByRole('button', { name: 'Ask' })).toBeNull();
    goTo(view, '/items');
    await u.click(screen.getByRole('button', { name: 'Ask' }));
    expect(within(dialog()).getByText('PO-000123')).toBeInTheDocument();
  });
});
