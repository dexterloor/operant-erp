// The web app's one rendering of a system-held quantity (STATES.md QR-1/QR-2; b4-architecture.md Revision 8 R8-2;
// items-ux-copy.md R1-18): the second implementation QR-1 allows, which must agree with the backend's
// `QuantityRendering::render()` — on QR-2's table, verbatim, by test (`test/format/quantity.test.ts`), and on its domain
// and its signed-zero rule (items-i1-red.md L-4): the same pattern `QuantityRendering::QUANTITY`
// (`^(-?)(\d{1,13})(?:\.(\d{1,6}))?$`), a string outside it returned as served, and `0`, never `-0`.
//
// It works on the decimal STRING and never converts it to a number: a quantity holds up to 13 integer and 6 fractional
// digits, which a double cannot carry (`1234567890123.123456` would come back altered). Trailing zeros of the fraction are
// trimmed and a bare point is dropped (QR-2); zero is written `0`, never blank (QR-4); nothing is rounded, padded or
// grouped (QR-2, QR-7). This renders, it never validates.

const QUANTITY = /^(-?)(\d{1,13})(?:\.(\d{1,6}))?$/;

export function renderQuantity(served: string): string {
  const parts = QUANTITY.exec(served);
  if (parts === null) return served;
  let sign = parts[1] ?? '';
  const integer = parts[2] ?? '';
  let fraction = parts[3] ?? '';
  while (fraction.endsWith('0')) fraction = fraction.slice(0, -1);
  // A zero is `0`, never `-0` (the backend's rule: `numeric` has no signed zero).
  if (fraction === '' && /^0+$/.test(integer)) sign = '';
  return sign + integer + (fraction === '' ? '' : `.${fraction}`);
}

/**
 * A movement's signed change (UX B-5, proposed STATES.md QR-2a; b4-architecture.md Revision 11 R11-5): `renderQuantity`'s
 * digits, prefixed `+` when stock arrived and U+2212 MINUS SIGN (not a hyphen-minus) when it left. It is the only renderer
 * of a movement's quantity, and it differs from `renderQuantity` / `QuantityRendering::render()` only by the sign glyph
 * (stock-st1-red.md L-9). String work only, as above. Zero cannot be served (`stock_movement_quantity_nonzero`); if it ever
 * is, it is `0` with no sign (QR-4). A string outside the pattern is returned as served, unsigned and untouched.
 */
export function renderSignedQuantity(served: string): string {
  if (!QUANTITY.test(served)) return served;
  const digits = renderQuantity(served);
  if (digits.startsWith('-')) return `\u2212${digits.slice(1)}`;
  return /^0+$/.test(digits) ? digits : `+${digits}`;
}

/**
 * A figure somebody typed, for display only: `renderQuantity` without the leading zeros it keeps (`007` is accepted and
 * recorded as 7). What is sent stays as typed. A string that is not a plain decimal is returned as typed.
 */
export function renderEnteredQuantity(typed: string): string {
  return QUANTITY.test(typed) ? renderQuantity(typed).replace(/^(-?)0+(?=\d)/, '$1') : typed;
}

const DIGITS = '0123456789';

/** A figure of at least zero as its 13 + 6 digits, so two of them compare as text; null for anything else. */
function digitsOf(figure: string): string | null {
  const parts = QUANTITY.exec(figure);
  if (parts === null) return null;
  const digits = (parts[2] ?? '').padStart(13, '0') + (parts[3] ?? '').padEnd(6, '0');
  // The server reads a signed zero as zero; any other negative is no count.
  return parts[1] === '-' && /[1-9]/.test(digits) ? null : digits;
}

/**
 * The change from one figure to another, as a decimal string (`-2.5`; rendered by `renderSignedQuantity`): `0` when they are
 * equal however each is written, and null when either is not a plain figure of at least zero. Subtracted digit by digit on
 * the strings, because a double cannot carry 13 + 6 digits. It previews a count and says whether it matches; the change that
 * was recorded is the server's.
 */
export function quantityChange(from: string, to: string): string | null {
  const before = digitsOf(from);
  const after = digitsOf(to);
  if (before === null || after === null) return null;
  const [larger, smaller] = after >= before ? [after, before] : [before, after];
  let borrow = 0;
  let difference = '';
  for (let i = larger.length - 1; i >= 0; i -= 1) {
    const digit = DIGITS.indexOf(larger.charAt(i)) - DIGITS.indexOf(smaller.charAt(i)) - borrow;
    borrow = digit < 0 ? 1 : 0;
    difference = DIGITS.charAt(digit < 0 ? digit + 10 : digit) + difference;
  }
  return renderEnteredQuantity(`${after < before ? '-' : ''}${difference.slice(0, 13)}.${difference.slice(13)}`);
}

/**
 * The sum of two figures of at least zero, as a decimal string (stock ST-3c: what a move's destination would then hold),
 * rendered as typed figures are; null when either is not a plain figure of at least zero, or the sum needs more than 13
 * digits before the point (no quantity can hold it, and the server decides). Added digit by digit on the strings, as
 * `quantityChange` subtracts. It previews a move; the figure that results is the server's.
 */
export function quantitySum(a: string, b: string): string | null {
  const left = digitsOf(a);
  const right = digitsOf(b);
  if (left === null || right === null) return null;
  let carry = 0;
  let sum = '';
  for (let i = left.length - 1; i >= 0; i -= 1) {
    const digit = DIGITS.indexOf(left.charAt(i)) + DIGITS.indexOf(right.charAt(i)) + carry;
    carry = digit >= 10 ? 1 : 0;
    sum = DIGITS.charAt(digit % 10) + sum;
  }
  if (carry === 1) return null;
  return renderEnteredQuantity(`${sum.slice(0, 13)}.${sum.slice(13)}`);
}
