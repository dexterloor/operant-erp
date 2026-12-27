'use client';

import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Ask } from '@/components/ask/Ask';
import { TOP_BAR_SLOT_ID } from '@/components/shell/types';
import { askResult, askTopics } from '@/lib/ask/results';
import { askCalls } from '@/lib/ask/wired';
import { BUILT_PAGE_HREFS } from '@/lib/routes';
import { useApiCaller, useViewerTimeZone } from './BffProvider';

/**
 * Ask, beside every signed-in page. What this person can ask about is read once, after the page has loaded, and kept until the
 * next load; the page never waits for it, and a failure or an empty list means no button. The layout keeps this mounted from page
 * to page and through a refresh, so an answer stays until the page is loaded again.
 *
 * The button shows on Overview, the lists and the other menu pages, not on a record or a form. It is put into the top bar only
 * after the read, in the browser, so the server's page and the browser's first render are the same.
 */
export function AskHost() {
  const caller = useApiCaller();
  const timeZone = useViewerTimeZone();
  const path = usePathname();
  const [offer, setOffer] = useState<{ topics: readonly string[]; slot: HTMLElement } | null>(null);
  // One read per load: React may run an effect twice in development, and `caller` is one per document.
  const asked = useRef(false);

  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    const read = async () => {
      const topics = askTopics(await askCalls(caller).topics());
      const slot = document.getElementById(TOP_BAR_SLOT_ID);
      if (topics.length > 0 && slot !== null) setOffer({ topics, slot });
    };
    // A fault here costs the button, never the page.
    read().catch(() => {});
  }, [caller]);

  const ask = useCallback(async (question: string) => askResult(await askCalls(caller).ask(question)), [caller]);

  if (offer === null) return null;
  return <Ask topics={offer.topics} slot={offer.slot} path={path} offered={BUILT_PAGE_HREFS.includes(path)} timeZone={timeZone} ask={ask} />;
}
