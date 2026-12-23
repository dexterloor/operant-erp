import { useRef, useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { pressLikeWebKit } from './pressLikeWebKit';

// FE-R40: WebKit doesn't focus a button that is clicked, so a window opened by the click gave focus back to the page's
// `main`. `Button` now takes focus on a real click, before the caller's own handler. jsdom can't show WebKit's behaviour:
// `pressLikeWebKit` imitates it, and the change still needs a check in WebKit.

afterEach(() => vi.restoreAllMocks());

/** The app's shape: `main` can take focus, as in AppFrame. `onSubmit` hears a form sent with the button or with Enter. */
function Page({ onSubmit = () => {} }: { onSubmit?: () => void }) {
  const h1 = useRef<HTMLHeadingElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <main tabIndex={-1}>
      <h1 ref={h1} tabIndex={-1}>
        Page
      </h1>
      <Button onClick={() => setOpen(true)}>Open</Button>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
      >
        <input aria-label="Quantity" />
        <Button type="submit">Send</Button>
      </form>
      <Dialog open={open} onOpenChange={setOpen} title="Sure?" description="Text" initialFocusRef={back} fallbackFocusRef={h1}>
        <Button ref={back} onClick={() => setOpen(false)}>
          Go back
        </Button>
      </Dialog>
    </main>
  );
}
const button = (name: string) => screen.getByRole('button', { name });

describe('a clicked button that the browser did not focus (WebKit)', () => {
  let undo = () => {};
  beforeEach(() => {
    undo = pressLikeWebKit();
  });
  afterEach(() => undo());

  it('the imitation is real: a plain button leaves focus on main', async () => {
    render(
      <main tabIndex={-1}>
        <button type="button">Plain</button>
      </main>,
    );
    await userEvent.setup().click(button('Plain'));
    expect(screen.getByRole('main')).toHaveFocus();
  });

  it('a window opened by a click gives focus back to that button, by Go back and by Escape', async () => {
    const user = userEvent.setup();
    render(<Page />);
    await user.click(button('Open'));
    await waitFor(() => expect(button('Go back')).toHaveFocus());
    await user.click(button('Go back'));
    await waitFor(() => expect(button('Open')).toHaveFocus());

    await user.click(button('Open'));
    await waitFor(() => expect(button('Go back')).toHaveFocus());
    await user.keyboard('{Escape}');
    await waitFor(() => expect(button('Open')).toHaveFocus());
  });

  it('focus is on the button before the click handler and before the form is sent, without scrolling', async () => {
    const user = userEvent.setup();
    const at: (string | null | undefined)[] = [];
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    render(<Page onSubmit={() => at.push(document.activeElement?.textContent)} />);
    await user.click(button('Send'));
    expect(at).toEqual(['Send']);
    expect(focus.mock.lastCall).toEqual([{ preventScroll: true }]);

    render(<Button onClick={() => at.push(document.activeElement?.textContent)}>Alone</Button>);
    await user.click(button('Alone'));
    expect(at).toEqual(['Send', 'Alone']);
  });

  it('a button that is busy or unavailable takes focus too, as in the other browsers, and still does nothing', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <main tabIndex={-1}>
        <Button loading onClick={onClick}>
          Busy
        </Button>
        <Button unavailableReason="Not yet" onClick={onClick}>
          Unavailable
        </Button>
      </main>,
    );
    for (const name of ['Busy', 'Unavailable']) {
      await user.click(button(name));
      expect(button(name)).toHaveFocus();
    }
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe('what must not change', () => {
  it('Enter in a text box sends the form and leaves focus in the box', async () => {
    const user = userEvent.setup();
    const sent = vi.fn();
    render(<Page onSubmit={sent} />);
    await user.click(screen.getByRole('textbox', { name: 'Quantity' }));
    await user.keyboard('{Enter}');
    expect(sent).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('textbox', { name: 'Quantity' })).toHaveFocus();
  });

  it('a click made by a script or the keyboard (detail 0) moves no focus', () => {
    render(<Page />);
    screen.getByRole('main').focus();
    fireEvent.click(button('Send'));
    expect(screen.getByRole('main')).toHaveFocus();
  });

  it('where the browser has focused the button already, or the keyboard is used, the button is not focused again', async () => {
    const user = userEvent.setup();
    render(<Button>Plain</Button>);
    const focus = vi.spyOn(button('Plain'), 'focus');
    await user.click(button('Plain'));
    const byBrowser = focus.mock.calls.filter((c) => (c[0] as FocusOptions | undefined)?.preventScroll !== true).length;
    await user.keyboard('{Enter} ');
    expect(button('Plain')).toHaveFocus();
    expect(focus.mock.calls).toHaveLength(byBrowser);
  });
});
