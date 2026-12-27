import type { ApiCaller, ApiResult } from '../bff/apiCall';
import { ACTION_DEADLINES_MS } from '../bff/deadline';

// Ask's two calls over the BFF. Each sends once and hands back the caller's result as it came. A question carries no
// Idempotency-Key and counts against the person's day every time it is sent, so nothing here may send one again.

export interface AskCalls {
  /** What this person can ask about here. A hint for the screen: an empty list also means that Ask is off. */
  topics(): Promise<ApiResult>;
  /** One question, as typed. A lost answer may still have been counted. */
  ask(question: string): Promise<ApiResult>;
}

export function askCalls(caller: ApiCaller): AskCalls {
  return {
    topics: () => caller.call('GetAssistantTopics'),
    ask: (question) => caller.call('AskAssistant', {}, { question }, { limitMs: ACTION_DEADLINES_MS.ask }),
  };
}
