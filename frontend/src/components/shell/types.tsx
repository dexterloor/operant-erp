'use client';

import { createContext, type ComponentType, type ReactNode } from 'react';

/** The app passes next/link here; tests and the preview use a plain anchor. Keeps shell components free of routing. */
export type LinkComponent = ComponentType<{
  href: string;
  className?: string;
  children?: ReactNode;
  'aria-current'?: 'page';
  'aria-label'?: string;
  onClick?: () => void;
}>;

export const PlainLink: LinkComponent = ({ href, children, ...rest }) => (
  <a href={href} {...rest}>
    {children}
  </a>
);

/** The frame's own link, for what is drawn inside the frame. Outside it, a plain one. */
export const AppLinkContext = createContext<LinkComponent>(PlainLink);

/** The element in the top bar, before the user menu, that a control from below the frame can be put in. */
export const TOP_BAR_SLOT_ID = 'top-bar-slot';
