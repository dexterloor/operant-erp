'use client';

import { useMemo } from 'react';
import { CHECKLIST, MODULE_HEADINGS, PERMISSION_LABELS } from '@/copy/permissionLabels';
import type { Permission } from '@/lib/api/permissions';
import { formatList } from '@/lib/format/lists';
import { groupPermissions, toggleGroup } from '@/lib/permissions/checklist';
import { PermissionGroup, type GroupMode } from './PermissionGroup';
import styles from './PermissionChecklist.module.css';

export interface PermissionBoxesProps {
  /** `ListPermissions`' items, the whole served catalogue. */
  permissions: readonly Permission[];
  ticked: ReadonlySet<string>;
  mode: GroupMode;
  /** A request is being sent: a tick changes nothing. */
  busy: boolean;
  /** The id of the built-in line (built-in mode). */
  builtInLineId?: string;
  /** Each module's "Left out" line. The caller keeps it, so it can clear it (Discard, a save, new codes). */
  leftOut: Readonly<Record<string, string>>;
  /** Every tick: the new set, and the lines that go with it (empty unless a group tick left something out). */
  onChange: (next: Set<string>, leftOut: Record<string, string>) => void;
}

const MODULE_ORDER = MODULE_HEADINGS.map((m) => m.module);
const CODE_ORDER = Object.keys(PERMISSION_LABELS);
const headingOf = (module: string) => MODULE_HEADINGS.find((m) => m.module === module)?.heading ?? module;

/**
 * The permission boxes, grouped by module in the sidebar's order: controlled and props-only. Shared by the role page's
 * checklist and New role's form.
 *
 * The served catalogue goes UNCHANGED to grouping, the group tick and every box (b4-step4-gaps.md Revision 2, G-c):
 * behaviour follows served `sod_rows`, never whether `copy/sod.ts` has a clause. An id with no clause still refuses its
 * box, keeps its marker and is left out by a group tick; only its reason line's wording falls back (PermissionGroup).
 */
export function PermissionBoxes({ permissions, ticked, mode, busy, builtInLineId, leftOut, onChange }: PermissionBoxesProps) {
  const groups = useMemo(() => groupPermissions(permissions, MODULE_ORDER, CODE_ORDER), [permissions]);
  const descriptions = useMemo(() => new Map(permissions.map((p) => [p.code, p.description])), [permissions]);
  const labelOf = (code: string) => PERMISSION_LABELS[code]?.label ?? descriptions.get(code) ?? code;
  const locked = mode !== 'edit' || busy;

  const onToggle = (code: string, next: boolean) => {
    if (locked) return;
    const out = new Set(ticked);
    if (next) out.add(code);
    else out.delete(code);
    onChange(out, {});
  };
  const onToggleGroup = (module: string, codes: readonly string[], next: boolean) => {
    if (locked) return;
    const result = toggleGroup(codes, next, ticked, permissions);
    onChange(result.ticked, result.leftOut.length > 0 ? { [module]: CHECKLIST.leftOut(formatList(result.leftOut.map(labelOf))) } : {});
  };

  return (
    <div className={styles.groups}>
      {groups.map((g) => (
        <PermissionGroup
          key={g.module}
          heading={headingOf(g.module)}
          permissions={g.permissions}
          catalogue={permissions}
          ticked={ticked}
          mode={mode}
          builtInLineId={builtInLineId}
          labelOf={labelOf}
          onToggle={onToggle}
          onToggleGroup={(next) => onToggleGroup(g.module, g.permissions.map((p) => p.code), next)}
          leftOutMessage={leftOut[g.module] ?? ''}
        />
      ))}
    </div>
  );
}
