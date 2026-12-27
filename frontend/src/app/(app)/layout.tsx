import type { ReactNode } from 'react';
import { clientSessionView } from '@/lib/bff/server/session';
import { viewerMay } from '@/lib/bff/surface';
import { AppShell } from './AppShell';
import { AskHost } from './AskHost';
import { BffProvider } from './BffProvider';
import { currentViewer, sessionEndedPath, sessionHasEnded } from './currentViewer';
import { SessionEndedReturn } from './SessionEndedReturn';
import { workspaceDisplayName } from './workspaceSettings';

// The authenticated frame (b3b-design.md §3 rule R-TK, M-11): cookie → session → GetCurrentUser → frame. Client
// components receive only clientSessionView(session) = {sid, tz}, the served viewer, the typed workspace sign-in name (the
// one named exception, deviation D-9) and, for people who can view settings, the workspace's display name, which the top bar
// then shows instead (D14). Rendered per request.
//
// The display name is optional. It is asked for only with the permission, and never waited for longer than `LABEL_WAIT_MS`;
// any failure, an ended session included, shows the sign-in name, and the page reports its own failures.
//
// Ask sits beside the page, not in it: no page waits for it or changes without it. It is mounted only with its permission, and
// asks the server from the browser what this person can ask about. Here, and not in the frame, because only what is inside
// BffProvider can call the API.
//
// An ended session renders NO frame and no BffProvider: the session never reaches a client component. The layout cannot
// know the page it wraps (Next layouts get no pathname), so it lets the page answer: every (app) page awaits
// `currentViewer(sessionEndedPath(<its own path and query>))` before anything else, which redirects (HTTP 307) to the
// session-ended notice carrying that page, so sign-in returns there. A page navigated to in the browser is answered the
// same way, because the layout is not re-rendered then. `SessionEndedReturn` is the backstop for a page that rendered
// anyway: it sends the browser to the notice with its own address (fe-session-return-progress.md D-1).
export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: ReactNode }) {
  if (await sessionHasEnded()) {
    return (
      <>
        {children}
        <SessionEndedReturn />
      </>
    );
  }
  const { session, viewer } = await currentViewer(sessionEndedPath('/'));
  const displayName = viewerMay('GetSettings', viewer.permissionCodes) ? await workspaceDisplayName(session) : null;
  return (
    <AppShell viewer={viewer} workspaceSignInName={session.workspaceTyped} workspaceDisplayName={displayName}>
      <BffProvider session={clientSessionView(session)}>
        {viewerMay('GetAssistantTopics', viewer.permissionCodes) ? <AskHost /> : null}
        {children}
      </BffProvider>
    </AppShell>
  );
}
