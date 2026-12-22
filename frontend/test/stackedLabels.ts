// T-4 (Revision 24): in a stacked table the column headings are out of sight, so each cell says its own.

/**
 * Every body cell of `table` that breaks the rule. A cell must carry `data-label` equal to its column's heading, or hold a
 * field with its own visible label, or span columns, or be empty.
 */
export function unlabelledCells(table: HTMLElement): string[] {
  const headings = [...table.querySelectorAll('thead th')].map((th) => th.textContent);
  const out: string[] = [];
  for (const [r, row] of [...table.querySelectorAll('tbody tr')].entries()) {
    const cells = [...row.querySelectorAll<HTMLTableCellElement>(':scope > td')];
    const columns = cells.reduce((n, c) => n + c.colSpan, 0);
    if (columns !== headings.length) out.push(`row ${r + 1}: ${columns} columns under ${headings.length} headings`);
    let next = 0;
    for (const cell of cells) {
      const c = next;
      next += cell.colSpan;
      if (cell.colSpan > 1) continue;
      const label = cell.dataset.label;
      const own = [...cell.querySelectorAll('input, select, textarea')].some((f) => [...((f as HTMLInputElement).labels ?? [])].some((l) => l.textContent !== '' && !l.classList.contains('visually-hidden')));
      if (label !== undefined ? label !== headings[c] || own : !own && cell.childNodes.length > 0) out.push(`row ${r + 1}, "${headings[c]}": ${label === undefined ? 'no label' : own ? 'labelled twice' : `"${label}"`}`);
    }
  }
  return out;
}
