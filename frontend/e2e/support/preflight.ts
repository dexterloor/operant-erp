import { spawnSync } from 'node:child_process';
import { signIn } from './people.ts';
import { WEB, clean, privateFolder, signInsLeft } from './stack.ts';

/**
 * Refuses to start when the result could not be trusted. `make e2e-run` has already checked that this checkout's database
 * is a demo one. Signing in to both workspaces shows that the running API uses such a database: `make demo-seed` makes
 * them nowhere else.
 */
export default async function preflight(): Promise<void> {
  privateFolder();
  if (process.platform === 'darwin' && process.env.E2E_ANY_POWER !== '1') {
    const power = spawnSync('pmset', ['-g', 'batt'], { encoding: 'utf8' });
    if (!power.stdout.includes("'AC Power'")) throw new Error('Plug the laptop in first: on battery, slowness looks like failure. E2E_ANY_POWER=1 runs anyway.');
  }
  // An exit code only, so no command line is ever printed. It misses a gate that is resetting its database.
  const phpunit = spawnSync('pgrep', ['-f', 'bin/phpunit'], { stdio: 'ignore' }).status;
  if (phpunit === 0) throw new Error('A backend test run seems to be in progress (something here mentions bin/phpunit). Run these tests when it has finished.');
  // 1 means that nothing matched. Anything else is no answer.
  if (phpunit !== 1) throw new Error('Could not check whether a backend test run is in progress: pgrep is missing or failed.');
  const { used, enough } = signInsLeft();
  if (!enough) throw new Error(`${used} sign-ins in the last 15 minutes. Wait a few minutes: the API limits them.`);
  const up = await fetch(`${WEB}/login`).then((r) => r.ok, () => false);
  if (!up) throw new Error(`The web app does not answer at ${WEB}. Start it first (README, step 6).`);
  try {
    await signIn('vic');
    await signIn('other');
  } catch (e) {
    throw new Error(clean(e instanceof Error ? e.message : String(e)));
  }
}
