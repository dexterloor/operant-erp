import type { AskLink, AskTopic } from '../api/ask';
import { isKnownTopic } from './results';

// Where Ask leads. The pages themselves decide who may open them.

/** A link's page. */
export const ASK_PAGES: Readonly<Record<AskLink, string>> = {
  overview: '/overview',
  stock: '/stock',
  items: '/items',
  purchase_orders: '/purchase-orders',
  sales_orders: '/sales-orders',
  pick_queue: '/pick-queue',
};

/**
 * The page that shows a topic's records, offered when Ask can't answer. Every holder of the topic can open it, and isn't
 * kept from its rows by a permission. Stock leads to Items: someone who can't see warehouses and locations has
 * stock on hand by item only, which each item's page links to, and only the server's own link, in an answer, tells them apart.
 */
const PAGE_OF_TOPIC: Readonly<Record<AskTopic, AskLink>> = { items_to_reorder: 'overview', item_stock: 'items', purchases_on_the_way: 'purchase_orders', sales_to_ship: 'sales_orders' };

/** The pages for a person's topics, in that order and once each. A topic this build doesn't know leads nowhere. */
export function pagesInstead(topics: readonly string[]): AskLink[] {
  return [...new Set(topics.filter(isKnownTopic).map((t) => PAGE_OF_TOPIC[t]))];
}
