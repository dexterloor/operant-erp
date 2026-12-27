# Questions

Generated from `contracts/openapi.json` and `contracts/api-surface.json` by `make contracts`. Do not edit by hand.

## Ask

`POST /api/v1/ai/ask` · `AskAssistant`

Answers one question in plain words from the workspace's own records. The question is sent to an outside service, which only chooses what to look up; the records and the answer are not.

**Who may call it:** `ai_assistant.use`

**Request body:** [Assistant.AskAssistantInput](schemas.md#assistantaskassistantinput) (`application/json`) — The question.

**Responses**

- **200** One or two answers, in the order they were asked. A topic the caller may not see, or that can't be answered, is said in its own part. [Assistant](schemas.md#assistant) (`application/json`)
- **Refusals** [401](README.md#401) · [403](README.md#403) · [409](README.md#409) · [422](README.md#422) · 429 (A limit on questions was reached. `rule` says which one, and `resets_at` when to ask again.) · [503](README.md#503)

## Get what Ask can answer

`GET /api/v1/ai/topics` · `GetAssistantTopics`

The topics the caller can ask about here and now. Empty when Ask is switched off, the workspace isn't included, or the caller may see none of the records it answers from.

**Who may call it:** `ai_assistant.use`

**Responses**

- **200** The assistant topics. [AssistantTopics](schemas.md#assistanttopics) (`application/json`)
- **Refusals** [401](README.md#401) · [403](README.md#403) · [422](README.md#422)
