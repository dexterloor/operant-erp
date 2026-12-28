import { readdirSync, readFileSync } from 'node:fs';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ComponentPreview } from '@/components/preview/ComponentPreview';
import { TablePreview } from '@/components/preview/TablePreview';
import { TokenSheet } from '@/components/preview/TokenSheet';
import { PURCHASE_ORDER_STATUS } from '@/copy/purchasing';
import { INVOICE_STATUS, SALES_RETURN_CREDIT, SALES_STATUS } from '@/copy/sales';
import { color, elevation, motion, radius, reducedMotion, size, space, type } from '@/styles/tokens';

// The component preview (development only). axe runs on it in a11y.test.tsx; here: the sheet shows every token there is, and the page
// can't reach a production build unseen.

const DIR = `${__dirname}/../src/components/preview`;

describe('the token sheet', () => {
  it('shows every colour once, light beside dark, with the value from the token file', () => {
    render(<TokenSheet />);
    const table = screen.getByRole('table', { name: 'Colours' });
    const rows = Object.entries(color.light).flatMap(([group, names]) => Object.entries(names).map(([name, light]) => [name, light, (color.dark as Record<string, Record<string, string>>)[group]![name]!]));
    expect(rows.length).toBeGreaterThan(50);
    const shown = within(table)
      .getAllByRole('row')
      .map((r) => [...r.children].map((c) => c.textContent))
      .filter((cells) => cells.length === 3 && cells[0] !== 'Name');
    expect(shown).toEqual(rows);
    // Drawn, not only written. jsdom keeps the plain colours; a gradient's drawing is for the eye.
    const drawn = [...table.querySelectorAll<HTMLElement>('td span[aria-hidden]')];
    expect(drawn).toHaveLength(rows.length * 2);
    expect(drawn[0]).toHaveStyle({ background: color.light.bg.canvas });
    expect(drawn[1]).toHaveStyle({ background: color.dark.bg.canvas });
  });

  it('shows every type style, space, corner, shadow, size and time', () => {
    render(<TokenSheet />);
    const list = (name: string) => [...screen.getByRole('list', { name }).children].map((li) => li.textContent);
    expect(list('Type')).toEqual(Object.entries(type).map(([name, t]) => `${name} · ${t.size}/${t.line} · ${t.weight}${t.use}`));
    expect(screen.getByText(type.h1.use)).toHaveStyle({ fontSize: `${type.h1.size}px`, fontWeight: String(type.h1.weight) });
    expect(list('Spacing')).toEqual(space.map((n, i) => `space ${i}${n} px`));
    expect(list('Corners')).toEqual(Object.keys(radius));
    expect(list('Light')).toEqual(Object.keys(elevation.light));
    expect(list('Dark')).toEqual(Object.keys(elevation.dark));
    expect(list('Sizes')).toEqual(Object.entries(size).map(([name, n]) => `${name}${n} px`));
    const terms = [...document.querySelectorAll('dt')].map((d) => d.textContent);
    expect(terms).toEqual([...[motion.duration, motion.exit, motion.special, motion.ease, motion.distance, motion.scale].flatMap((g) => Object.keys(g)), ...Object.keys(reducedMotion)]);
  });
});

describe('the component sheet', () => {
  it('shows every status word the app has for orders, invoices and returns', () => {
    render(<TablePreview />);
    const chips = document.body.textContent;
    for (const words of [PURCHASE_ORDER_STATUS, SALES_STATUS, INVOICE_STATUS, SALES_RETURN_CREDIT]) for (const w of Object.values(words)) expect(chips).toContain(w.label);
  });

  // The page is long, and finding by role walks all of it: buttons are found by their text here.
  it('has a pressed button', () => {
    render(<ComponentPreview />);
    expect(screen.getByText(/^Pressed: /).closest('button')).toHaveAttribute('aria-pressed', 'true');
  });

  it('has a dangerous window: the safe button has the focus, and Escape closes it', async () => {
    const u = userEvent.setup();
    render(<ComponentPreview />);
    await u.click(screen.getByText('Open a dangerous window'));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByText('Cancel').closest('button')).toHaveFocus());
    await u.keyboard('{Escape}');
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
  }, 20_000);

  it('has a refused window: the reason has the focus, and only Close is left', async () => {
    const u = userEvent.setup();
    render(<ComponentPreview />);
    await u.click(screen.getByText('Open a refused window'));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByText('Not deleted')).toHaveFocus());
    expect(within(dialog).getAllByRole('button').map((b) => b.textContent)).toEqual(['Close']);
  }, 20_000);

  it('has a busy window: Escape does nothing', async () => {
    const u = userEvent.setup();
    render(<ComponentPreview />);
    await u.click(screen.getByText('Open a busy window'));
    const dialog = await screen.findByRole('dialog');
    await u.keyboard('{Escape}');
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByText('Delete').closest('button')).toBeInTheDocument();
  }, 20_000);

  it('its headings are plain words, never a build step', () => {
    render(<ComponentPreview />);
    const headings = [...document.querySelectorAll('h1, h2, h3, h4')].map((h) => h.textContent ?? '');
    expect(headings.length).toBeGreaterThan(20);
    expect(headings.filter((h) => /\bB-\d/.test(h))).toEqual([]);
  });
});

describe('the preview stays out of production', () => {
  // The build check looks for the fixtures' marker in the browser files, so a part without it could ship unseen.
  it('every part of the page carries the marker that the build check looks for', () => {
    const parts = readdirSync(DIR).filter((f) => f.endsWith('.tsx'));
    expect(parts.length).toBeGreaterThanOrEqual(5);
    for (const f of parts) {
      const source = readFileSync(`${DIR}/${f}`, 'utf8');
      expect(source, f).toMatch(/import \{[^}]*\bFIXTURE_ONLY\b[^}]*\} from '\.\/fixtures\/people'/);
      expect(source, f).toContain('data-fixture={FIXTURE_ONLY}');
    }
  });
});
