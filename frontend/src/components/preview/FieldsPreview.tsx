'use client';

import { useState } from 'react';
import { Download, Pencil, X } from 'lucide-react';
import { IconButton } from '@/components/ui/IconButton';
import { SelectField } from '@/components/ui/SelectField';
import { Spinner } from '@/components/ui/Spinner';
import { TextField } from '@/components/ui/TextField';
import { Tooltip } from '@/components/ui/Tooltip';
import { Button } from '@/components/ui/Button';
import { FIXTURE_ONLY } from './fixtures/people';
import { SAMPLE_UNIT } from './fixtures/stock';
import styles from './ComponentPreview.module.css';

const COLOURS = ['Red', 'Green', 'Blue'] as const;
const ICON = { 'aria-hidden': true, width: 16, height: 16, strokeWidth: 1.5 } as const;

function Choice({ id, label, first = 'Red', ...rest }: { id: string; label: string; first?: string; hints?: readonly string[]; error?: string; prompt?: string; unavailable?: boolean }) {
  const [value, setValue] = useState(first);
  return <SelectField id={id} name={id} label={label} options={COLOURS} labelOf={(v) => v} value={value} onChange={setValue} hints={[]} {...rest} />;
}

/** The text field, the select list and the icon button in every form they have. */
export function FieldsPreview() {
  return (
    <section className={styles.section} aria-labelledby="pv-fields" data-fixture={FIXTURE_ONLY}>
      <h2 id="pv-fields">Fields, icon buttons and small parts</h2>

      <h3>Text field</h3>
      <div className={styles.grid}>
        <TextField id="pv-text" label="Plain" />
        <TextField id="pv-text-hint" label="With a hint" hint="The hint stays while you type." />
        <TextField id="pv-text-error" label="With an error" defaultValue="Wrong" error="Say what is wrong and what to enter." />
        <TextField id="pv-text-both" label="With a hint and an error" hint="Up to 40 characters." error="Enter a name." />
        <TextField id="pv-text-unit" label="With a unit" defaultValue="36" inputMode="decimal" suffix={SAMPLE_UNIT} />
        <TextField id="pv-text-read" label="Read-only" defaultValue="Can be read and copied, not changed" readOnly />
      </div>

      <h3>Select list</h3>
      <div className={styles.grid}>
        <Choice id="pv-select" label="Plain" />
        <Choice id="pv-select-prompt" label="With a prompt" first="" prompt="Choose a colour" />
        <Choice id="pv-select-hint" label="With a hint" hints={['The hint stays under the list.']} />
        <Choice id="pv-select-error" label="With an error" first="" prompt="Choose a colour" error="Choose a colour." />
        <Choice id="pv-select-gone" label="With a value no longer offered" first="Purple" />
        <Choice id="pv-select-off" label="Unavailable" hints={['Preview reason: why the choice is fixed.']} unavailable />
      </div>

      <h3>Icon button</h3>
      <div className={styles.row}>
        <IconButton size="sm" label="Edit, small" icon={<Pencil {...ICON} />} />
        <IconButton size="md" label="Edit, medium" icon={<Pencil {...ICON} />} />
        <span className={styles.shellPatch}>
          <IconButton size="md" tone="shell" label="Close, on the sidebar" icon={<X {...ICON} />} />
        </span>
      </div>

      <h3>Tooltip</h3>
      <div className={styles.row}>
        <Tooltip content="A tooltip repeats or adds to what is on the page." side="bottom">
          <Button icon={<Download {...ICON} />}>Point here, or press Tab to it</Button>
        </Tooltip>
      </div>

      <h3>Spinner</h3>
      <div className={styles.row}>
        {([12, 14, 16] as const).map((n) => (
          <span key={n}>
            <Spinner size={n} /> Loading, {n} px
          </span>
        ))}
        <Spinner variant="region" />
      </div>
    </section>
  );
}
