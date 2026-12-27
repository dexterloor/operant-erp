import type { AnchorHTMLAttributes, MouseEvent } from 'react';

/**
 * `next/link` for a test that presses a link. The real one does nothing on a press without Next's router, which jsdom doesn't have. This
 * one keeps the rule that matters here (next/dist/client/app-dir/link.js, `linkClicked`): `onNavigate` runs on a plain press, and never
 * on one the browser handles itself (Command, Control, Shift or Alt: a new tab or window, or a download). The link's own `onClick` runs
 * on every press, as the real one's does.
 */
export default function LinkStub({ onNavigate, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { onNavigate?: () => void }) {
  return (
    <a
      {...rest}
      onClick={(e: MouseEvent<HTMLAnchorElement>) => {
        rest.onClick?.(e);
        const newTab = e.metaKey || e.ctrlKey || e.shiftKey || e.altKey;
        e.preventDefault();
        if (!newTab) onNavigate?.();
      }}
    />
  );
}
