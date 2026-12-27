// Ask's wire shapes, hand-written and held equal to the served schemas by test/contract/wireParity.test.ts (C-1), and the two
// limits the panel adds a time to. This file imports nothing.

/** What a question can be about, of what this build can show. The server may know more: those arrive as plain text. */
export type AskTopic = 'items_to_reorder' | 'item_stock' | 'purchases_on_the_way' | 'sales_to_ship';

/** The screen a part leads to, of those this build knows. */
export type AskLink = 'overview' | 'stock' | 'items' | 'purchase_orders' | 'sales_orders' | 'pick_queue';

/** How one part of a question ended. All of them are answers, none a failure. */
export type AskOutcome = 'answered' | 'nothing_found' | 'not_allowed' | 'not_covered' | 'unclear';

/** `GET /api/v1/ai/topics` (`ai_assistant.use`). An empty list also means that Ask is off. */
export interface AssistantTopics {
  topics: string[];
}

/** The body of `POST /api/v1/ai/ask`. */
export interface AskAssistantInput {
  question: string;
}

/** An item to reorder. Quantities are decimal strings, and stay strings. No ids are served. */
export interface AskReorderRow {
  sku: string;
  item_name: string;
  unit_of_measure_code: string;
  qty_on_hand_total: string;
  qty_on_order: string;
  reorder_point: string;
  reorder_quantity: string;
  suggested_quantity: string;
  /** Null: none is set, or it is archived. */
  preferred_supplier: string | null;
  lead_time_days: number | null;
}

/** What is on hand of one item in one warehouse, the stock that can't be picked included. */
export interface AskStockRow {
  sku: string;
  item_name: string;
  unit_of_measure_code: string;
  /** Null: none of the item is on hand anywhere, and the figure is 0. */
  warehouse: string | null;
  qty_on_hand: string;
}

/** A purchase order line still to come. */
export interface AskPurchaseRow {
  order_number: string;
  status: string;
  /** Null: this person can't see suppliers. The part's note says so. */
  supplier: string | null;
  warehouse: string;
  ordered_day: string;
  expected_day: string | null;
  days_late: number | null;
  sku: string;
  item_name: string;
  quantity_outstanding: string;
  unit_of_measure_code: string;
}

/** A sales order line still to ship. */
export interface AskSalesRow {
  order_number: string;
  status: string;
  /** The code and the name are null together: this person can't see customers. The part's note says so. */
  customer_code: string | null;
  customer: string | null;
  warehouse: string;
  sku: string;
  item_name: string;
  quantity_outstanding: string;
  unit_of_measure_code: string;
}

/** One part of an answer: one of the one or two things a question asked. */
export interface AssistantPart {
  outcome: AskOutcome;
  topic: AskTopic | null;
  /** The answer, how the question was read, and what to know about it: the server's sentences, shown as sent. */
  answer: string;
  read_as: string | null;
  note: string | null;
  total: number | null;
  cut_off: boolean;
  link: AskLink | null;
  items_to_reorder: AskReorderRow[] | null;
  item_stock: AskStockRow[] | null;
  purchases_on_the_way: AskPurchaseRow[] | null;
  sales_to_ship: AskSalesRow[] | null;
}

export interface Assistant {
  parts: AssistantPart[];
}

/** The limits that end at a set time, which the panel also gives in the person's own zone. Compared in lib/ask/results.ts only. */
export const ASK_DAY_LIMIT = { person: 'ask.person_day', workspace: 'ask.workspace_day' } as const;
