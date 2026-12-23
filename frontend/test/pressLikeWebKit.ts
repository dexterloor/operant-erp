/**
 * Makes a mouse press on a button behave as in WebKit (Safari), which doesn't focus the button: focus goes to the nearest
 * element around it that can take focus (the page's `main`, or an open window), else nowhere. Chromium and Firefox, and
 * user-event, focus the button. It listens at the window, after the page's own handlers. Returns the function that undoes it.
 *
 * It imitates one behaviour only; a change to focus return still needs a check in WebKit itself.
 */
export function pressLikeWebKit(): () => void {
  const onMouseDown = (e: MouseEvent) => {
    const button = e.target instanceof Element ? e.target.closest('button') : null;
    if (button === null || e.defaultPrevented) return;
    e.preventDefault(); // user-event then leaves focus alone, as a browser does
    const around = button.parentElement?.closest<HTMLElement>('[tabindex]') ?? null;
    if (around !== null) around.focus();
    else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  };
  window.addEventListener('mousedown', onMouseDown);
  return () => window.removeEventListener('mousedown', onMouseDown);
}
