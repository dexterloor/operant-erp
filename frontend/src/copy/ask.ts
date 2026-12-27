import type { AskLink, AskTopic } from '@/lib/api/ask';

// Ask's own words. The answer, how the question was read, its note, and the sentence of a limit or a refusal are the server's,
// shown as sent and never stored here.

/** A question to start from. `example` is what a press puts in the field. */
export interface AskTopicWords {
  readonly label: string;
  readonly example: string;
  /** Only when the example isn't a whole question: what its button shows and is called, and what is missing when it is sent as it is. */
  readonly unfinished?: { readonly button: string; readonly name: string; readonly missing: string };
}

/** What this build can say about a topic: its name, and one question to start from. A new topic is one entry. */
export const ASK_TOPICS: Readonly<Record<AskTopic, AskTopicWords>> = {
  items_to_reorder: { label: 'What to reorder', example: 'What needs reordering?' },
  // No item's name is right in every workspace, so the person adds one. The space at the end is where they go on typing.
  item_stock: {
    label: 'Stock',
    example: 'How much do we have of ',
    unfinished: { button: 'How much do we have of…?', name: 'Start a question: How much do we have of…', missing: "Add the item's name or code." },
  },
  purchases_on_the_way: { label: 'Purchases on the way', example: 'What is on the way from our suppliers?' },
  sales_to_ship: { label: 'Sales to ship', example: 'Which sales orders are still to ship?' },
};

/** What is missing from a question that is still only the start of one; undefined for any other. */
export const missingFrom = (question: string): string | undefined => Object.values(ASK_TOPICS).find((t) => t.unfinished !== undefined && t.example.trim() === question.trim())?.unfinished?.missing;

/** A link to the screen that shows more. */
export const ASK_LINKS: Readonly<Record<AskLink, string>> = {
  overview: 'Open Overview',
  stock: 'Open Stock on hand',
  items: 'Open items',
  purchase_orders: 'Open purchase orders',
  sales_orders: 'Open sales orders',
  pick_queue: 'Open Orders to pick',
};

export const ASK = {
  /** The button in the top bar, the panel's title and the button that sends. */
  ask: 'Ask',
  /** The button in the top bar, while an answer that came with the panel closed hasn't been looked at. */
  answerReady: 'Ask, answer ready',
  /** The same, when the question ended without an answer: a limit, a refusal or a lost answer. */
  noAnswer: 'Ask, no answer',
  close: 'Close Ask',
  intro: 'Ask about:',
  /** Above the field, and its description. */
  privacy: "Your question is sent to an outside AI service, which works out what to look up. Your records and the answer aren't sent. Don't include personal details.",
  /** Under the field. */
  kept: "We keep what you type for 30 days. After that, it's cleared the next time someone here asks a question or the server restarts. The audit log keeps that you asked and what about, not your words.",
  field: 'Your question',
  waiting: 'Looking that up.',
  answered: (at: string) => `Answered ${at}`,
  /** Said after the answer, when it has rows. */
  seeList: 'See the list below.',
  notAsked: 'Not asked',
  notAnswered: 'Not answered',
  usedUp: 'Ask has used up its allowance for today. It works again at 00:00 UTC.',
  unavailable: "Ask isn't available right now.",
  yourTime: (at: string) => `That's ${at} your time.`,
  instead: 'You can still open:',
  forbidden: "You can't use Ask any more.",
  lost: "We didn't get an answer",
  lostBody: "Your question may still count as one of today's. You can ask again in a minute, and that counts as another.",
} as const;

/** A row's labels, where no page has the word already. */
export const ASK_ROW = {
  /** Between a code and the name it stands for: an item's, a customer's. */
  between: ' — ',
  /** Of an item to reorder. Overview says "On hand". Here a stock answer beside it may count more than what can be picked. */
  onHand: 'On hand, can be picked',
  /** Of a stock answer: everything in the warehouse. */
  allOnHand: 'On hand',
  stillToCome: 'Still to come',
  expected: 'Expected',
  noExpectedDay: 'No expected day',
  late: 'Late',
  daysLate: (days: number) => (days === 1 ? '1 day late' : `${days} days late`),
  supplier: 'Supplier',
  customer: 'Customer',
  warehouse: 'Warehouse',
  status: 'Status',
} as const;
