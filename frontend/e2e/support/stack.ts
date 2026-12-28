import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const WEB = 'http://localhost:3000';

/** This machine's private folder for the tests: the sign-in count and what a failed run leaves behind. */
const HOME = path.join(os.homedir(), '.cache', 'erp-e2e');
export const OUTPUT = path.join(HOME, 'last-run');
const SIGN_INS = path.join(HOME, 'sign-ins.json');

export const privateFolder = () => {
  fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
  fs.chmodSync(HOME, 0o700);
};

const secrets = new Set<string>();
export const keepSecret = (s: string): string => {
  secrets.add(s);
  return s;
};
/** `text` with every secret this process knows, and anything shaped like a long token, taken out. */
export const clean = (text: string): string => {
  let t = text;
  for (const s of secrets) t = t.split(s).join('[hidden]');
  return t.replace(/\b[A-Za-z0-9_-]{60,}(\.[A-Za-z0-9_-]+)*/g, '[hidden]');
};

/** The one demo password, from the gitignored .env.demo of this checkout. Never put in the environment or a message. */
export const demoPassword = (): string => {
  const file = path.resolve(import.meta.dirname, '../../../.env.demo');
  if (!fs.existsSync(file)) throw new Error('.env.demo is missing: bring the demo up first (README, step 5).');
  const line = fs.readFileSync(file, 'utf8').split('\n').findLast((l) => l.startsWith('DEMO_PASSWORD='));
  const value = line?.slice('DEMO_PASSWORD='.length).trim().replace(/^(['"])(.*)\1$/, '$2') ?? '';
  if (value === '') throw new Error('DEMO_PASSWORD is not set in .env.demo.');
  return keepSecret(value);
};

// The API allows 100 sign-ins to one workspace and address in 15 minutes, and a run uses about a dozen, more if a test fails.
const WINDOW_MS = 15 * 60_000;
const MOST = 80;
const A_RUN = 20;
const NEAR_THE_LIMIT = 90;
const recent = (): number[] => {
  if (!fs.existsSync(SIGN_INS)) return [];
  const all = JSON.parse(fs.readFileSync(SIGN_INS, 'utf8')) as number[];
  return all.filter((at) => Date.now() - at < WINDOW_MS);
};
/** Counts one sign-in, or stops: past the limit every later test would fail, and for a reason of its own. */
export const countSignIn = () => {
  const before = recent();
  if (before.length >= NEAR_THE_LIMIT) throw new Error(`${before.length} sign-ins in the last 15 minutes, close to the API's limit. Many failed tests use them up. Wait, then run fewer tests.`);
  fs.writeFileSync(SIGN_INS, JSON.stringify([...before, Date.now()]), { mode: 0o600 });
};
export const signInsLeft = () => ({ used: recent().length, enough: recent().length + A_RUN <= MOST });
