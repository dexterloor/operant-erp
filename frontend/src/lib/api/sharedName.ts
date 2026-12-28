/**
 * The "do it anyway" switch: a boolean QUERY parameter declared on exactly the create,
 * update and restore of a customer and of a supplier (`contracts/openapi.json`; `test/contract/sharedNameSwitch.test.ts`).
 * A first send never carries it; only the person's **Create anyway** / **Save anyway** / **Restore anyway** resend does, with
 * the constant value `true`. The literal `allow_shared_name` lives in this file only (architecture.test.ts).
 */
export const ALLOW_SHARED_NAME = { name: 'allow_shared_name', value: 'true' } as const;

/**
 * The switch, as `CallOptions.query`, for a confirmed resend only. A first send passes `undefined`, so it never
 * carries the switch.
 */
export const sharedNameQuery = (allow: boolean): URLSearchParams | undefined => (allow ? new URLSearchParams({ [ALLOW_SHARED_NAME.name]: ALLOW_SHARED_NAME.value }) : undefined);
