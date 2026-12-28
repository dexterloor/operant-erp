import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), refresh: nav.refresh }), usePathname: () => '/admin/settings' }));
import { SettingsPage } from '@/app/(app)/admin/settings/SettingsPage';
import { BffProvider } from '@/app/(app)/BffProvider';
import type { PageHistory } from '@/app/(app)/HistorySection';
import { TooltipProvider } from '@/components/ui/Tooltip';
import type { AuditRecord } from '@/lib/api/audit';
import type { HistoryRow, RecordHistoryLoad } from '@/lib/audit/load';
import { formatDateTime } from '@/lib/format/dates';
import { SID, TZ, VIEWER_ID, json, page, stubFetch } from './harness';

// The workspace's own History on the settings page, over the real section, list, loader and browser transport: where it stands, what
// it says, and what a save or a colleague's rename does to it.

afterEach(() => {
  vi.unstubAllGlobals();
  nav.refresh.mockClear();
});

const SETTINGS_ID = 'f1b2c3d4-0000-4000-8000-000000000001';
const ADA = { id: '0b7c1f9e-3f4a-4c8e-9d2b-5a6e7f8091a2', display_name: 'Ada Lovelace' };
const ME = { id: VIEWER_ID, display_name: 'Me Myself' };
const RENAMED = "Changed the workspace's display name";
const COVERS =
  "This shows recorded changes to the workspace's display name, and who made them. The old and new names aren't shown, and setting up the workspace isn't listed.";
const NAMES_NOW = 'People are shown by the name they have now.';
const at = (n: number) => `2026-12-${String(n).padStart(2, '0')}T05:30:00Z`;
const idOf = (n: number) => `a1b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`;
const row = (n: number, who = ADA): HistoryRow => ({
  id: idOf(n),
  occurred_at: at(n),
  event_type: 'tenant_settings.updated',
  actor: who,
  who: who.display_name,
  subject_type: 'tenant_settings',
  subject_id: SETTINGS_ID,
  expected_date_change: null,
  note: null,
});
/** As the API serves it, with details it must never show even if it were to send them. */
const served = (n: number) =>
  ({
    id: idOf(n),
    occurred_at: at(n),
    event_type: 'tenant_settings.updated',
    actor: ADA,
    actor_label: 'Ada Byron',
    subject_type: 'tenant_settings',
    subject_id: SETTINGS_ID,
    expected_date_change: null,
    note: null,
    metadata: { fields: ['display_name'], from: 'Planted Old Name', to: 'Planted New Name' },
    ip_address: '203.0.113.9',
  }) as AuditRecord;
const ok = (items: HistoryRow[], nextCursor: string | null = null): RecordHistoryLoad => ({ kind: 'ok', items, nextCursor, previousCursor: null });
let reads = 0;
const historyOf = (load: RecordHistoryLoad): PageHistory => ({ subject: { type: 'tenant_settings', id: null }, load, readId: `read-${(reads += 1)}`, viewerId: VIEWER_ID });

const settingsNamed = (display_name: string) => ({ display_name, workspace: 'acme', default_currency_code: 'PHP' });
const ui = (history: PageHistory | null, { canEdit = false, name = 'Acme' } = {}) => (
  <TooltipProvider delayDuration={0}>
    <BffProvider session={{ sid: SID, tz: TZ }} reload={() => {}}>
      <SettingsPage settings={settingsNamed(name)} canEdit={canEdit} history={history} />
    </BffProvider>
  </TooltipProvider>
);
const heading = () => screen.getByRole('heading', { level: 2, name: 'History' });
const rows = () => screen.getAllByRole('row').slice(1);
const cells = (r: HTMLElement) => within(r).getAllByRole('cell').map((c) => c.textContent);
const field = () => screen.getByRole('textbox', { name: 'Workspace display name' });
/** The page's own status region: the first. The History's stands inside its section. */
const spokenByPage = () => document.querySelectorAll('[role="status"]')[0]!;
const settle = () => act(() => new Promise((r) => setTimeout(r, 30)));

describe('the workspace’s History — on the settings page', () => {
  it.each([[true], [false]])('last on the page (can edit: %j), with its three notes; who and when, and neither name', (canEdit) => {
    render(ui(historyOf(ok([row(9, ME), row(8)])), { canEdit }));
    const before = [screen.getByText('Default currency'), ...(canEdit ? [screen.getByRole('button', { name: 'Save display name' })] : [screen.getByText('Only an owner can change the display name.')])];
    for (const el of before) expect(el.compareDocumentPosition(heading()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText(COVERS)).toBeInTheDocument();
    expect(screen.getByText(NAMES_NOW)).toBeInTheDocument();
    expect(rows().map(cells)).toEqual([
      [formatDateTime(at(9), TZ), RENAMED, 'Me Myself (you)'],
      [formatDateTime(at(8), TZ), RENAMED, 'Ada Lovelace'],
    ]);
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('given none, the page says nothing about it', () => {
    render(ui(null));
    expect(screen.getByText('Only an owner can change the display name.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByText(NAMES_NOW)).toBeNull();
  });

  it('no rename yet: the notes and the empty sentence', () => {
    render(ui(historyOf(ok([]))));
    expect(screen.getByText(COVERS)).toBeInTheDocument();
    expect(screen.getByText('Nothing is recorded here yet.')).toBeInTheDocument();
  });

  it('a first read that failed: the settings stay usable; Retry and Older ask by kind, with no id, and show no name, old name or address', async () => {
    const calls = stubFetch([json(200, page([served(3)], { next_cursor: 'n1' })), json(200, page([served(2)]))]);
    const u = userEvent.setup();
    render(ui(historyOf({ kind: 'server-error' }), { canEdit: true }));
    expect(heading()).toBeInTheDocument();
    expect(field()).toBeEnabled();
    expect(screen.getByText("This history couldn't be loaded.")).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(rows()).toHaveLength(1));
    await u.click(screen.getByRole('button', { name: 'Older' }));
    await waitFor(() => expect(cells(rows()[0]!)).toEqual([formatDateTime(at(2), TZ), RENAMED, 'Ada Lovelace']));
    expect(calls.map((c) => c.url)).toEqual(['/bff/api/audit-log/records?subject_type=tenant_settings', '/bff/api/audit-log/records?after=n1&subject_type=tenant_settings']);
    expect(document.body.textContent).not.toMatch(/Planted|Byron|203\.0\.113/);
  });

  it('a permission lost since the page loaded: both permissions it may have been', () => {
    render(ui(historyOf({ kind: 'forbidden' })));
    expect(
      screen.getByText(
        'You can\'t see this history any more. It needs the "See the history of records they can view, including deleted ones, and who made each change" and "View workspace settings" permissions.',
      ),
    ).toBeInTheDocument();
  });

  it.each<[string, RecordHistoryLoad]>([
    ['rows', ok([row(3), row(2)], 'n1')],
    ['empty', ok([])],
    ['failed', { kind: 'server-error' }],
    ['permission lost', { kind: 'forbidden' }],
  ])('%s: no accessibility violation', async (_, load) => {
    const { container } = render(ui(historyOf(load), { canEdit: true }));
    const results = await axe.run(container, { rules: { region: { enabled: false } } });
    expect(results.violations).toEqual([]);
  });
});

describe('the workspace’s History — after a rename', () => {
  const save = async (u: ReturnType<typeof userEvent.setup>, name: string) => {
    await u.clear(field());
    await u.type(field(), name);
    await u.click(screen.getByRole('button', { name: 'Save display name' }));
  };

  it('the person’s own save refreshes once; the row that comes with it takes no focus, says nothing and leaves new typing alone', async () => {
    stubFetch([json(200, settingsNamed('Beta'))]);
    const u = userEvent.setup();
    const { rerender } = render(ui(historyOf(ok([row(3)])), { canEdit: true }));
    await save(u, 'Beta');
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    const h1 = screen.getByRole('heading', { level: 1, name: 'Settings' });
    expect(h1).toHaveFocus();
    rerender(ui(historyOf(ok([row(4, ME), row(3)])), { canEdit: true, name: 'Beta' }));
    await settle();
    expect(rows().map((r) => cells(r)[2])).toEqual(['Me Myself (you)', 'Ada Lovelace']);
    expect(h1).toHaveFocus();
    expect(spokenByPage()).toHaveTextContent("The workspace's display name is now Beta.");
    expect(within(heading().closest('section')!).getByRole('status')).toBeEmptyDOMElement();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    // Typing begun before another answer arrives is kept.
    await u.type(field(), ' Two');
    rerender(ui(historyOf(ok([row(5), row(4, ME), row(3)])), { canEdit: true, name: 'Gamma' }));
    await settle();
    expect(rows()).toHaveLength(3);
    expect(field()).toHaveValue('Beta Two');
  });

  it('a colleague’s rename arrives with its row, and sends no second refresh', async () => {
    const { rerender } = render(ui(historyOf(ok([row(3)]))));
    rerender(ui(historyOf(ok([row(4), row(3)])), { name: 'Theirs' }));
    await settle();
    expect(screen.getByText('Theirs')).toBeInTheDocument();
    expect(rows()).toHaveLength(2);
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it('a lost answer, then Save again answered with the name already shown: still one refresh, so the earlier rename’s row can come', async () => {
    stubFetch([
      () => {
        throw new TypeError('network');
      },
      json(200, settingsNamed('Acme')),
    ]);
    const u = userEvent.setup();
    render(ui(historyOf(ok([])), { canEdit: true }));
    await save(u, 'Beta');
    await waitFor(() => expect(screen.getByText("We can't tell whether the display name was changed. Press Save display name to try again.")).toBeInTheDocument());
    expect(nav.refresh).not.toHaveBeenCalled();
    await save(u, 'Acme');
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
  });
});
