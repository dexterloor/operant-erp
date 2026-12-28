'use client';

import type { CSSProperties } from 'react';
import { TableScroll } from '@/components/ui/TableScroll';
import { color, elevation, font, motion, radius, reducedMotion, size, space, type, type ThemeName } from '@/styles/tokens';
import { FIXTURE_ONLY } from './fixtures/people';
import pageStyles from './ComponentPreview.module.css';
import styles from './TokenSheet.module.css';

// The design tokens, drawn from `styles/tokens.ts`: no name and no value is typed here again, so the sheet can't be out of date.
// Development only, like the page it is on.

const THEMES: readonly ThemeName[] = ['light', 'dark'];
const px = (n: number) => `${n} px`;
const ms = (n: number) => `${n} ms`;

interface TypeStyle {
  size: number;
  line: number;
  weight: number;
  tracking: string;
  use: string;
  family?: 'display';
  transform?: string;
}
const STYLES: readonly (readonly [string, TypeStyle])[] = Object.entries(type);

const typeCss = (t: TypeStyle): CSSProperties => ({
  fontFamily: font[t.family ?? 'sans'],
  fontSize: t.size,
  lineHeight: `${t.line}px`,
  fontWeight: t.weight,
  letterSpacing: t.tracking,
  textTransform: t.transform as CSSProperties['textTransform'],
});

/** Every colour, by group, light beside dark. */
function Colours() {
  return (
    <>
      <h3 id="pv-colours">Colours</h3>
      <TableScroll labelledBy="pv-colours">
        <table className={styles.table} aria-labelledby="pv-colours">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Light</th>
              <th scope="col">Dark</th>
            </tr>
          </thead>
          {Object.entries(color.light).map(([group, names]) => (
            <tbody key={group}>
              <tr>
                <th scope="rowgroup" colSpan={3}>
                  {group}
                </th>
              </tr>
              {Object.keys(names).map((name) => (
                <tr key={name}>
                  <th scope="row">{name}</th>
                  {THEMES.map((theme) => {
                    const value = (color[theme] as Record<string, Record<string, string>>)[group]![name]!;
                    return (
                      <td key={theme}>
                        <span className={styles.value}>
                          <span className={styles.swatch} style={{ background: value }} aria-hidden="true" />
                          {value}
                        </span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </TableScroll>
    </>
  );
}

function Bars({ id, title, entries }: { id: string; title: string; entries: readonly (readonly [string, number])[] }) {
  return (
    <>
      <h3 id={id}>{title}</h3>
      <ul className={styles.list} aria-labelledby={id}>
        {entries.map(([name, n]) => (
          <li key={name}>
            <span className={styles.item}>
              <span className={styles.name}>{name}</span>
              <span>{px(n)}</span>
            </span>
            <div className={styles.bar} style={{ inlineSize: n }} aria-hidden="true" />
          </li>
        ))}
      </ul>
    </>
  );
}

function Values({ id, title, entries }: { id: string; title: string; entries: readonly (readonly [string, string])[] }) {
  return (
    <div>
      <h4 id={id}>{title}</h4>
      <dl className={styles.times} aria-labelledby={id}>
        {entries.map(([name, value]) => (
          <div key={name} style={{ display: 'contents' }}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

const each = (group: Readonly<Record<string, number>>, unit: (n: number) => string) => Object.entries(group).map(([k, n]) => [k, unit(n)] as const);

export function TokenSheet() {
  return (
    <section className={pageStyles.section} aria-labelledby="pv-tokens" data-fixture={FIXTURE_ONLY}>
      <h2 id="pv-tokens">Design tokens</h2>
      <p className={pageStyles.muted}>Read from the app&apos;s own token file. Both themes are shown, whichever one this page is in.</p>

      <Colours />

      <h3 id="pv-type">Type</h3>
      <ul className={styles.list} aria-labelledby="pv-type">
        {STYLES.map(([name, t]) => (
          <li key={name} className={styles.item}>
            <span className={styles.name}>
              {name} · {t.size}/{t.line} · {t.weight}
            </span>
            <span style={typeCss(t)}>{t.use}</span>
          </li>
        ))}
      </ul>

      <Bars id="pv-space" title="Spacing" entries={space.map((n, i) => [`space ${i}`, n] as const)} />

      <h3 id="pv-corners">Corners</h3>
      <ul className={styles.boxes} aria-labelledby="pv-corners">
        {Object.entries(radius).map(([name, r]) => (
          <li key={name} className={styles.corner} style={{ borderRadius: r }}>
            {name}
          </li>
        ))}
      </ul>

      <h3 id="pv-shadows">Shadows</h3>
      {THEMES.map((theme) => (
        <div key={theme} className={styles.theme} data-theme={theme}>
          <h4 id={`pv-shadows-${theme}`}>{theme === 'light' ? 'Light' : 'Dark'}</h4>
          <ul className={styles.boxes} aria-labelledby={`pv-shadows-${theme}`}>
            {Object.entries(elevation[theme]).map(([name, shadow]) => (
              <li key={name}>
                <div className={styles.shadow} style={{ boxShadow: shadow }}>
                  {name}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ))}

      <Bars id="pv-sizes" title="Sizes" entries={Object.entries(size)} />
      <p className={pageStyles.muted}>A bar longer than the page is cut at its edge.</p>

      <h3 id="pv-motion">Motion</h3>
      <div className={styles.boxes}>
        <Values id="pv-motion-in" title="Coming in" entries={each(motion.duration, ms)} />
        <Values id="pv-motion-out" title="Going out" entries={each(motion.exit, ms)} />
        <Values id="pv-motion-special" title="Special" entries={each(motion.special, ms)} />
        <Values id="pv-motion-ease" title="Curves" entries={Object.entries(motion.ease)} />
        <Values id="pv-motion-distance" title="Distances" entries={each(motion.distance, px)} />
        <Values id="pv-motion-scale" title="Press, open and lift" entries={each(motion.scale, String)} />
        <Values id="pv-motion-reduced" title="When less motion is asked for" entries={Object.entries(reducedMotion).map(([k, v]) => [k, String(v)] as const)} />
      </div>
    </section>
  );
}
