import 'server-only';
import { isLoopbackOrigin } from '../loopback';

// The web app's own public origin, read from the BFF's environment (G-5: only lib/bff/server reads it), and the sign-in
// address built from it (add-person-design.md Revision 1 R1-B2; L-7 moved `publicOrigin` here from `origin.ts`, unchanged,
// so a page can import the address without importing the write gate). Neither function takes a request: the address is
// never derived from `Host` or from the browser's location, so a header cannot put another address on an admin's screen.
// No module state.

/** The sign-in page's path: `app/(auth)/login/page.tsx` (test/bff/publicOrigin.test.ts ties the two). */
export const SIGN_IN_PATH = '/login';

/**
 * The configured public origin, or null when it is missing, not an origin, or (deployment guard, run-time half, code
 * RED M-3) not exact-host loopback: until the deployment commit no write is accepted on any other origin.
 */
export function publicOrigin(): string | null {
  const raw = process.env.APP_PUBLIC_ORIGIN;
  if (typeof raw !== 'string' || raw === '' || !isLoopbackOrigin(raw)) return null;
  try {
    const u = new URL(raw);
    return u.origin === raw.replace(/\/$/, '') ? u.origin : null;
  } catch {
    return null;
  }
}

/**
 * The address a person signs in at, for the person page's "hasn't got a password yet" notice (D-9), or null when the
 * public origin is not configured as above (the notice then says "the web address you use to sign in" instead). Until
 * the deployment commit that is every non-loopback deployment, where `refuseCrossSiteMutation` refuses every write too.
 */
export function signInAddress(): string | null {
  const origin = publicOrigin();
  return origin === null ? null : `${origin}${SIGN_IN_PATH}`;
}
