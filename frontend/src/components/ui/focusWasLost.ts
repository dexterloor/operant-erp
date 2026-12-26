/**
 * Focus fell out of the page: onto `<body>`, or with an element that has since been removed (M-3). When a focused node is
 * removed, browsers report `<body>`; the null and detached checks are belt-and-braces. A focused row removed by the new
 * view also counts as lost.
 */
export const focusWasLost = () => {
  const el = document.activeElement;
  return el === null || el === document.body || !el.isConnected;
};
