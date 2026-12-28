'use client';

import { forwardRef, useId, useMemo, useRef, type ReactNode, type RefObject } from 'react';
import { CircleAlert } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { ITEM_PAGE, ITEM_SUPPLIER_CHOICES } from '@/copy/items';
import type { ItemSupplierChoice, ItemSupplierChoicesLoad } from '@/lib/items/load';
import styles from './Items.module.css';

/** What the page supplies for the choice: a component imports nothing from `app/`. */
export interface SupplierChoice {
  /** Reads the first page of live suppliers, afresh on every opening. */
  readonly read: () => Promise<ItemSupplierChoicesLoad>;
  /** The list for that answer, shown inside the dialog. */
  readonly list: (load: ItemSupplierChoicesLoad, onChoose: (s: ItemSupplierChoice) => void) => ReactNode;
}

export interface PreferredSupplierFieldProps {
  /** The supplier shown, or null for none. */
  name: string | null;
  /** The list is being read; the dialog opens when it answers. */
  opening: boolean;
  error?: string | undefined;
  onOpen: () => void;
  onRemove: () => void;
}

/**
 * The item's preferred supplier in edit, props-only: its name with **Change** and **Remove**, or "No preferred supplier" with
 * **Choose a supplier**. Choose and Change are one button that changes its words, so focus stays on it. The supplier, the hint and
 * the error are read with it: after a choice, or Go back, that says which supplier is set. `ref` is that button. Nothing is sent from here: the choice is saved with the rest of the form.
 */
export const PreferredSupplierField = forwardRef<HTMLButtonElement, PreferredSupplierFieldProps>(function PreferredSupplierField({ name, opening, error, onOpen, onRemove }, ref) {
  const nameId = useId();
  const hintId = useId();
  const errorId = useId();
  return (
    <fieldset className={styles.choiceField}>
      <legend>{ITEM_PAGE.supplier}</legend>
      <p id={nameId}>{name ?? ITEM_PAGE.supplierNone}</p>
      <div className={styles.actions}>
        <Button ref={ref} size="sm" loading={opening} aria-label={name !== null ? ITEM_PAGE.supplierChangeName : undefined} aria-describedby={error ? `${nameId} ${hintId} ${errorId}` : `${nameId} ${hintId}`} onClick={onOpen}>
          {name !== null ? ITEM_PAGE.supplierChange : ITEM_PAGE.supplierChoose}
        </Button>
        {name !== null ? (
          <Button size="sm" aria-label={ITEM_PAGE.supplierRemoveName} onClick={onRemove}>
            {ITEM_PAGE.supplierRemove}
          </Button>
        ) : null}
      </div>
      <span id={hintId} className={styles.note}>
        {ITEM_PAGE.supplierHint}
      </span>
      {error ? (
        <span id={errorId} className={styles.error}>
          <CircleAlert aria-hidden="true" width={16} height={16} strokeWidth={1.5} />
          <span>{error}</span>
        </span>
      ) : null}
    </fieldset>
  );
});

export interface SupplierChoiceDialogProps {
  load: ItemSupplierChoicesLoad;
  list: SupplierChoice['list'];
  onChoose: (s: ItemSupplierChoice) => void;
  /** Go back, or Escape. */
  onClose: () => void;
  fallbackFocusRef: RefObject<HTMLElement | null>;
}

/**
 * The supplier list in a dialog, drawn by the form's owner AFTER the form. It opens on whatever the read answered: focus goes
 * to the search box, to Retry when the read failed, or to **Go back** when the viewer has lost the permission.
 */
export function SupplierChoiceDialog({ load, list, onChoose, onClose, fallbackFocusRef }: SupplierChoiceDialogProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const dismissRef = useRef<HTMLButtonElement>(null);
  const answered = load.kind;
  // Found when the dialog asks for it: its content isn't in the document before that.
  const initialFocus = useMemo<RefObject<HTMLElement | null>>(
    () => ({
      get current() {
        if (answered === 'forbidden') return dismissRef.current;
        return listRef.current?.querySelector<HTMLElement>(answered === 'ok' ? 'input[type="search"]' : 'button') ?? null;
      },
    }),
    [answered],
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={ITEM_SUPPLIER_CHOICES.title}
      description={null}
      initialFocusRef={initialFocus}
      fallbackFocusRef={fallbackFocusRef}
    >
      <div ref={listRef} className={styles.choices}>
        {list(load, onChoose)}
      </div>
      <Button ref={dismissRef} onClick={onClose}>
        {ITEM_SUPPLIER_CHOICES.dismiss}
      </Button>
    </Dialog>
  );
}
