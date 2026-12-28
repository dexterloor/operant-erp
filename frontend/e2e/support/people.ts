import { randomUUID } from 'node:crypto';
import { WEB, clean, countSignIn, demoPassword, keepSecret } from './stack.ts';

/** The demo's people (`make demo-populate`), and the owner of the second workspace, who has the first owner's address. */
export const PEOPLE = {
  olivia: { workspace: 'demo', email: 'owner@example.com', name: 'Olivia Owner' },
  adam: { workspace: 'demo', email: 'adam.admin@example.com', name: 'Adam Admin' },
  bea: { workspace: 'demo', email: 'bea.buyer@example.com', name: 'Bea Buyer' },
  paul: { workspace: 'demo', email: 'paul.purchasing@example.com', name: 'Paul Purchasing' },
  wes: { workspace: 'demo', email: 'wes.warehouse@example.com', name: 'Wes Warehouse' },
  sara: { workspace: 'demo', email: 'sara.sales@example.com', name: 'Sara Sales' },
  fiona: { workspace: 'demo', email: 'fiona.finance@example.com', name: 'Fiona Finance' },
  vic: { workspace: 'demo', email: 'vic.viewer@example.com', name: 'Vic Viewer' },
  other: { workspace: 'demo-b', email: 'owner@example.com', name: 'the owner of demo-b' },
} as const;
export type Person = keyof typeof PEOPLE;

export const COOKIE = '__Host-erp_session';
export interface Session {
  readonly cookie: string;
  readonly sid: string;
}

// Kept in memory only. After a failed test Playwright starts a new worker, which signs people in again.
const sessions = new Map<Person, Session>();

/** Signs in through the web app's own server, once for each person. One attempt: ten wrong ones lock an account. */
export async function signIn(person: Person): Promise<Session> {
  const known = sessions.get(person);
  if (known) return known;
  const { workspace, email, name } = PEOPLE[person];
  countSignIn();
  const answer = await fetch(`${WEB}/bff/session`, {
    method: 'POST',
    headers: { origin: WEB, 'content-type': 'application/json' },
    body: JSON.stringify({ workspace, email, password: demoPassword(), time_zone: 'Asia/Manila' }),
  });
  const cookie = answer.headers.getSetCookie().find((c) => c.startsWith(`${COOKIE}=`))?.split(';')[0]?.slice(COOKIE.length + 1);
  if (answer.status === 200 && !cookie) throw new Error('Signing in answered 200 but set no session cookie.');
  if (answer.status !== 200 || !cookie) throw new Error(`${name} could not sign in to ${workspace} (${answer.status}). Is this a filled demo, with demo-b beside it? See README, step 7.`);
  keepSecret(cookie);
  // Every page carries the session's id; a request without it is refused.
  const page = await (await fetch(`${WEB}/account/password`, { headers: { cookie: `${COOKIE}=${cookie}` } })).text();
  const sid = /\\?"sid\\?":\\?"([^"\\]+)/.exec(page)?.[1];
  if (!sid) throw new Error(`No session id on ${name}'s page.`);
  const session = { cookie, sid: keepSecret(sid) };
  sessions.set(person, session);
  return session;
}

export type Json = Record<string, unknown>;

/** One request as this person, through the web app's server. Set-up and reading back only: what is tested is done on screen. */
export async function request<T = Json>(person: Person, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: Json): Promise<T> {
  const { cookie, sid } = await signIn(person);
  const answer = await fetch(`${WEB}/bff/api${path}`, {
    method,
    headers: {
      cookie: `${COOKIE}=${cookie}`,
      origin: WEB,
      accept: 'application/json',
      'x-erp-session': sid,
      ...(method === 'GET' ? {} : { 'content-type': 'application/json' }),
      ...(method === 'POST' ? { 'idempotency-key': randomUUID() } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    // A server that hangs must not keep the next undo step from being tried.
    signal: AbortSignal.timeout(30_000),
  });
  const text = await answer.text();
  if (!answer.ok) throw new Error(`${PEOPLE[person].name}: ${method} ${path} answered ${answer.status}. ${clean(text).slice(0, 300)}`);
  // A deletion answers with nothing.
  return (text === '' ? undefined : JSON.parse(text)) as T;
}
