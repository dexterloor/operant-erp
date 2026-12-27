import { fireEvent } from '@testing-library/react';

/**
 * A whole press on the page outside an open dialog, as a mouse sends it. The press alone closes nothing: for the main button the
 * dialog waits for the click, so a test that sent only `pointerdown` would see a dialog stay open whether or not it is busy.
 */
export function pressOutside() {
  fireEvent.pointerDown(document.body);
  fireEvent.mouseDown(document.body);
  fireEvent.pointerUp(document.body);
  fireEvent.mouseUp(document.body);
  fireEvent.click(document.body);
}

/**
 * The account button's name: the person's name, then " · Account". The space before the dot is optional here because
 * dom-accessibility-api trims each inline element's text before joining it, which no browser does.
 */
export const ACCOUNT_BUTTON = /^Sample Person ?· Account$/;
